import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type {
  AdapterContext,
  CommandRequest,
  ComputerFileEntry,
  ComputerRef,
  PortableFile,
  ProcessEvent,
  SandboxProvider,
  UnreferencedMachine,
  UnreferencedMachineRecords,
  WorkspaceExportLimits,
} from "@rakazo/adapter-kit";
import {
  SandboxFileTooLargeError,
  SandboxRateLimitError,
  WorkspaceTooLargeError,
} from "@rakazo/adapter-kit";
import { anySignal, cancelResponseBody, parseRetryAfter } from "@rakazo/core";
import { COMPUTER_CACHE_ENV } from "@rakazo/core/node/desktop-runtime";
import { boundedSandboxCommandTimeoutMs } from "@rakazo/core/node/sandbox-command";
import type * as Railway from "railway";
import type { ConnectOptions, Sandbox, SandboxStatus, SandboxTemplate } from "railway";
import WebSocket from "ws";
import { z } from "zod";
import { computerIdleSleepEnabled, sandboxIdleMs } from "../../../computers/computer-idle.js";
import { batchesOf } from "../../../computers/computer-workspace.js";
import { encodeTarEntry, TAR_END } from "../../../computers/sandbox/exec-computer.js";
import {
  deleteUnreferencedMachine,
  recordUnreferencedMachine,
} from "../../../computers/sandbox/sandbox-cleanup.js";
import { sandboxCommandArgv } from "../../../computers/sandbox/sandbox-command-environment.js";
import { abortedCommandEvents } from "../../../computers/sandbox/sandbox-command-events.js";
import {
  computerProxyPrepareEnv,
  PREPARE_COMPUTER_PROXY,
} from "../../../computers/screens/computer-proxy.js";
import {
  normalizeWorkspacePath,
  shellQuote,
  workspaceCwd,
  workspacePath,
  workspaceRelativePath,
} from "../../../computers/screens/computer-support.js";
import {
  INSTALL_LINUX_BROWSER,
  LinuxDesktop,
  LinuxDesktopSandbox,
  onBotScreen,
  PREPARE_LINUX_DESKTOP,
} from "../../../computers/screens/linux-desktop.js";
import {
  shouldSkipPortableWorkspaceFile,
  workspaceSaveFindCommand,
} from "../../../storage/workspace-save-policy.js";
import { readBodyCapped } from "../../../web/web-ssrf.js";

const DISPLAY_START = 1;
const WORKSPACE = "/home/rakazo";
const SCREEN_PORT = 6080;
const RAILWAY_API = "https://backboard.railway.com/graphql/v2";
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
/**
 * Railway's exec server closes the connection (1009, "read limited at 32769 bytes") when a command
 * is too long, and it fails well below 32 KiB of our own message (a 27 KB screen command fails,
 * a 7 KB one runs). A longer command is uploaded in base64 pieces first.
 */
const INLINE_MESSAGE_BYTES = 8 * 1024;
/** A cached template build answers at once; a new one takes a few minutes. */
const TEMPLATE_WAIT_MS = 90_000;
const COMMAND_PIECE_CHARS = 12 * 1024;
const GONE_STATUSES = new Set<SandboxStatus>(["DESTROYED", "DESTROYING", "FAILED"]);
// The SDK waits five minutes for RUNNING; a record still creating well past that is stuck.
const CREATING_STALE_MS = 10 * 60_000;
// Railway's longest finite idle timeout on any plan.
const MAX_IDLE_TIMEOUT_MINUTES = 120;

export interface RailwaySandboxOptions {
  token: string;
  environmentId: string;
  maxWorkspaceFileBytes?: string;
  region?: string;
  unreferencedMachines?: UnreferencedMachineRecords;
  /** Longest exec message sent in one piece; longer commands are uploaded first. */
  inlineCommandBytes?: number;
  /**
   * Boot computers from a Railway template with the desktop tools and Chrome already installed,
   * so a wake does not reinstall them (minutes) on a bare sandbox.
   */
  desktopTemplate?: boolean;
  /** How long a wake waits for a desktop template build in progress before booting bare. */
  templateWaitMs?: number;
}

export class RailwaySandboxProvider extends LinuxDesktopSandbox implements SandboxProvider {
  billsWhileRunning(): boolean {
    return true;
  }

  protected readonly desktops = new LinuxDesktop({
    environment: async () => ({
      homeDir: WORKSPACE,
      workspaceDir: WORKSPACE,
      browserProfilesDir: `${WORKSPACE}/.browser-profiles`,
      displayStart: DISPLAY_START,
      portStart: SCREEN_PORT,
      // The provider port proxy reaches the isolated sandbox through its network interface.
      bindHost: "0.0.0.0",
    }),
    run: async (computer, command, context) => {
      const result = await this.run(computer, command, context);
      return { code: result.timedOut ? 124 : (result.exitCode ?? 1), ...result };
    },
    screenUrl: async (computer, port, context) => {
      const sandbox = await this.connect(computer, context);
      const domain = sandbox.domains.find((entry) => entry.port === port);
      if (!domain) throw new Error("Railway computer has no screen domain");
      if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.up\.railway\.app$/i.test(domain.domain))
        throw new Error("Invalid Railway screen domain");
      return `https://${domain.domain}/vnc.html`;
    },
  });

  private readonly options: ConnectOptions;

  private readonly maxWorkspaceFileBytes: number;

  private readonly region: string | undefined;

  private readonly inlineCommandBytes: number;

  private readonly desktopTemplate: boolean;

  /** The built desktop template, once ready; undefined while building or after it failed. */
  private builtTemplate: SandboxTemplate | undefined;

  private templateBuild: Promise<void> | undefined;

  private readonly templateWaitMs: number;

  private readonly machines: UnreferencedMachineRecords | undefined;

  constructor({
    maxWorkspaceFileBytes,
    region,
    unreferencedMachines,
    inlineCommandBytes = INLINE_MESSAGE_BYTES,
    desktopTemplate = false,
    templateWaitMs = TEMPLATE_WAIT_MS,
    ...options
  }: RailwaySandboxOptions) {
    super();
    this.desktopTemplate = desktopTemplate;
    this.templateWaitMs = templateWaitMs;
    this.inlineCommandBytes = inlineCommandBytes;
    this.machines = unreferencedMachines;
    this.maxWorkspaceFileBytes = z.coerce
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER - 1)
      .default(64 * 1024 * 1024)
      .parse(maxWorkspaceFileBytes);
    this.region = region;
    // Node's native WebSocket can recurse when the SDK closes a failed handshake.
    this.options = {
      ...options,
      endpoint: RAILWAY_API,
      tcpProxyWsEndpoint: "wss://ssh.railway.com:2226/ws/exec",
      verbose: false,
      fetch: railwayFetch,
      webSocketImpl: RailwayWebSocket,
    };
  }

  describe() {
    return {
      id: "railway",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: {
        graphical: true,
        pty: false,
        snapshots: true,
        takeover: true,
        persistentHome: false,
        multiScreen: true,
      },
    };
  }

  async provision(
    request: {
      botId: string;
      homePath: string;
      providerRef?: string;
      providerKind?: ComputerRef["kind"];
    },
    context: AdapterContext,
  ): Promise<ComputerRef> {
    const railway = await loadRailway();
    context.signal.throwIfAborted();
    if (request.providerRef && request.providerKind === "railway") {
      try {
        const sandbox = await this.lookup(
          this.ref(request.providerRef, request.botId, false),
          context,
        );
        if (sandbox.status === "RUNNING" && sandbox.networkIsolation === "PRIVATE")
          return this.ref(sandbox.id, request.botId, false);
        if (
          sandbox.status === "CREATING" &&
          Date.now() - Date.parse(sandbox.createdAt) < CREATING_STALE_MS
        )
          throw new Error("Railway computer is still starting");
        // Replace stuck, ended, and non-PRIVATE sandboxes; the portable home restores the workspace.
        await remove(railway, sandbox);
      } catch (error) {
        if (!(error instanceof railway.SandboxNotFoundError)) throw error;
      }
    }
    let sandbox: Sandbox;
    let createdId: string | undefined;
    const template = await this.readyTemplate(railway, context.signal);
    context.signal.throwIfAborted();
    const create = (idleTimeoutMinutes?: number) =>
      createSandbox(railway, template, {
        ...this.options,
        fetch: async (input, init) => {
          // Finish the bounded request so cancellation cannot hide a created sandbox's ID.
          let learned: string | undefined;
          const response = await railwayFetch(input, init, (id) => {
            createdId = learned = id;
          });
          // Before the SDK waits for the sandbox to start, which can fail or outlive this process.
          if (learned) {
            await recordUnreferencedMachine(this.machines, {
              provider: "railway",
              machineId: learned,
              homeKey: request.botId,
            });
          }
          context.signal.throwIfAborted();
          return response;
        },
        ...(idleTimeoutMinutes !== undefined && { idleTimeoutMinutes }),
        // Railway public domains require the sandbox to join the private network.
        networkIsolation: "PRIVATE",
        domains: [{ port: SCREEN_PORT }],
        ...(this.region && { region: this.region }),
      });
    try {
      try {
        sandbox = await create(railwayIdleTimeoutMinutes());
      } catch (error) {
        // Trial and Free plans allow 1-5 minutes and never 0, and Railway does not document how
        // it words that rejection. Retry with the plan default unless a retry cannot help.
        if (createdId || context.signal.aborted || !retriesWithoutIdleTimeout(railway, error))
          throw error;
        sandbox = await create();
        // biome-ignore lint/suspicious/noConsole: Operators need to know idle work can be lost.
        console.warn(
          "[railway] created the sandbox with the plan's idle timeout, which can destroy idle computers before they are saved",
        );
      }
      createdId = sandbox.id;
      assertPrivateNetwork(sandbox);
    } catch (error) {
      if (
        error instanceof railway.SandboxFailedError ||
        (error instanceof railway.SandboxTimeoutError && error.resource === "sandbox")
      ) {
        createdId = error.id;
      }
      if (createdId) await this.deleteUnreferenced(createdId, request.botId);
      if (hasRailwayErrorCode(railway, error, "LIMIT_EXCEEDED"))
        throw new SandboxRateLimitError({ cause: error });
      throw error;
    }
    if (context.signal.aborted) {
      await this.deleteUnreferenced(sandbox.id, request.botId);
      context.signal.throwIfAborted();
    }
    return this.ref(sandbox.id, request.botId, true);
  }

  async isRunning(computer: ComputerRef, context: AdapterContext): Promise<boolean> {
    const { SandboxNotFoundError } = await loadRailway();
    try {
      const sandbox = await this.lookup(computer, context);
      // Provisioning replaces a sandbox without PRIVATE networking.
      return sandbox.status === "RUNNING" && sandbox.networkIsolation === "PRIVATE";
    } catch (error) {
      if (error instanceof SandboxNotFoundError) return false;
      throw error;
    }
  }

  async prepare(computer: ComputerRef, context: AdapterContext): Promise<void> {
    // The proxy config travels in the environment so credentials never reach a command line.
    await this.checked(
      computer,
      PREPARE_RAILWAY_DESKTOP,
      context,
      300_000,
      computerProxyPrepareEnv(),
    );
  }

  async *execute(
    computer: ComputerRef,
    requested: CommandRequest,
    context: AdapterContext,
  ): AsyncIterable<ProcessEvent> {
    const request = onBotScreen(requested, context, DISPLAY_START);
    try {
      const sandbox = await this.connect(computer, context);
      const result = await execCommand(
        sandbox,
        sandboxCommandArgv(request).map(shellQuote).join(" "),
        this.inlineCommandBytes,
        {
          cwd: workspaceCwd(WORKSPACE, request.cwd),
          env: { ...COMPUTER_CACHE_ENV, ...request.env },
          timeoutSec: boundedSandboxCommandTimeoutMs(request.timeoutMs) / 1_000,
          maxOutputBytes: MAX_RESPONSE_BYTES,
          signal: context.signal,
        },
      );
      if (result.truncated)
        throw new Error(`Railway command output exceeds ${MAX_RESPONSE_BYTES} bytes`);
      if (result.stdout) yield { type: "stdout", data: result.stdout };
      if (result.stderr) yield { type: "stderr", data: result.stderr };
      yield { type: "exit", code: result.timedOut ? 124 : (result.exitCode ?? 1) };
    } catch (error) {
      if (!context.signal.aborted) throw error;
      yield* abortedCommandEvents();
    }
  }

  async listFiles(
    computer: ComputerRef,
    directory: string,
    context: AdapterContext,
  ): Promise<ComputerFileEntry[]> {
    const sandbox = await this.connect(computer, context);
    const relative = workspaceRelativePath(WORKSPACE, directory);
    const entries = await sandbox.files.list(workspacePath(WORKSPACE, relative));
    return entries.map((entry) => ({
      path: normalizeWorkspacePath(path.posix.join(relative, entry.name)),
      kind: entry.isDir ? "dir" : "file",
      size: entry.size,
      ...(!entry.isDir && (entry.mode & 0o111) !== 0 ? { executable: true } : {}),
    }));
  }

  async readFile(
    computer: ComputerRef,
    filePath: string,
    context: AdapterContext,
    options?: { maxBytes?: number },
  ): Promise<Uint8Array> {
    const sandbox = await this.connect(computer, context);
    const content = await sandbox.files.read(workspacePath(WORKSPACE, filePath), {
      format: "bytes",
      length: (options?.maxBytes ?? this.maxWorkspaceFileBytes) + 1,
    });
    const maxBytes = options?.maxBytes ?? this.maxWorkspaceFileBytes;
    if (content.byteLength > maxBytes) {
      throw new SandboxFileTooLargeError(maxBytes);
    }
    return content;
  }

  async writeFile(computer: ComputerRef, file: PortableFile, context: AdapterContext) {
    const sandbox = await this.connect(computer, context);
    await sandbox.files.write(workspacePath(WORKSPACE, file.path), file.content, {
      mode: file.executable ? 0o700 : 0o600,
    });
  }

  async *exportWorkspace(
    computer: ComputerRef,
    context: AdapterContext,
    limits?: WorkspaceExportLimits,
  ) {
    await this.desktops.stopBrowsers(computer, context);
    const result = await this.run(
      computer,
      [
        "set -euo pipefail",
        `cd ${shellQuote(WORKSPACE)}`,
        `${workspaceSaveFindCommand()} -print0 | while IFS= read -r -d "" entry; do`,
        '  if [ -x "$entry" ]; then mode=700; else mode=600; fi',
        `  printf '%s\\0%s\\0%s\\0' "\${entry#./}" "$mode" "$(wc -c < "$entry")"`,
        "done",
      ].join("\n"),
      context,
    );
    if (result.exitCode !== 0 || result.timedOut || result.truncated)
      throw new Error("could not list Railway workspace");
    const entries = result.stdout.split("\0");
    const sandbox = await this.connect(computer, context);
    const { SandboxFileNotFoundError } = await loadRailway();
    type ExportFile = { path: string; executable: boolean; size: number };
    const listed: ExportFile[] = [];
    let listedBytes = 0;
    for (let index = 0; index + 2 < entries.length; index += 3) {
      const filePath = entries[index];
      const mode = entries[index + 1];
      if (!filePath || !mode || shouldSkipPortableWorkspaceFile(filePath)) continue;
      const size = Number(entries[index + 2]);
      if (!Number.isSafeInteger(size) || size < 0)
        throw new Error("Railway workspace file has an invalid size");
      // The listing sizes every file, so the save's limits are checked before any file is read.
      if (size > this.maxWorkspaceFileBytes) throw new WorkspaceTooLargeError("bytes");
      listed.push({ path: filePath, size, executable: (Number.parseInt(mode, 8) & 0o111) !== 0 });
      listedBytes += size;
      if (limits && listed.length > limits.maxFiles) throw new WorkspaceTooLargeError("files");
      if (limits && listedBytes > limits.maxBytes) throw new WorkspaceTooLargeError("bytes");
    }
    const growing: Array<{ path: string; executable: boolean }> = [];
    for (const files of batchesOf(listed, 4, (file) => file.size)) {
      context.signal.throwIfAborted();
      const batch = await Promise.all(
        files.map(async (file) => {
          try {
            const content = await sandbox.files.read(workspacePath(WORKSPACE, file.path), {
              format: "bytes",
              length: file.size + 1,
            });
            if (content.byteLength > this.maxWorkspaceFileBytes)
              throw new WorkspaceTooLargeError("bytes");
            if (content.byteLength > file.size) {
              growing.push({ path: file.path, executable: file.executable });
              return undefined;
            }
            return { path: file.path, executable: file.executable, content };
          } catch (error) {
            if (error instanceof SandboxFileNotFoundError) return undefined;
            throw error;
          }
        }),
      );
      for (const file of batch) if (file) yield file;
    }
    // Changed files no longer fit their reserved batch; read them one at a time.
    for (const file of growing) {
      context.signal.throwIfAborted();
      try {
        const content = await sandbox.files.read(workspacePath(WORKSPACE, file.path), {
          format: "bytes",
          length: this.maxWorkspaceFileBytes + 1,
        });
        if (content.byteLength > this.maxWorkspaceFileBytes)
          throw new WorkspaceTooLargeError("bytes");
        yield { ...file, content };
      } catch (error) {
        if (!(error instanceof SandboxFileNotFoundError)) throw error;
      }
    }
  }

  async importWorkspace(
    computer: ComputerRef,
    files: AsyncIterable<PortableFile>,
    context: AdapterContext,
  ) {
    await this.desktops.stopBrowsers(computer, context);
    const sandbox = await this.connect(computer, context);
    // The private parent also protects interrupted restores.
    const privacy = await sandbox.exec(`chmod 700 -- ${shellQuote(WORKSPACE)}`, {
      timeoutSec: 30,
      signal: context.signal,
    });
    if (privacy.exitCode !== 0 || privacy.timedOut)
      throw new Error("could not protect Railway workspace permissions");
    // One upload and one extract: per-file uploads each open a connection, which made a large
    // home take minutes to restore and woken computers miss Railway's five-minute request limit.
    const directory = await mkdtemp(path.join(tmpdir(), "rakazo-restore-"));
    const archive = path.join(directory, "home.tar");
    const remote = `/tmp/rakazo-restore-${randomUUID()}.tar`;
    try {
      await pipeline(
        Readable.from(workspaceArchive(files, context.signal)),
        createWriteStream(archive),
        {
          signal: context.signal,
        },
      );
      context.signal.throwIfAborted();
      // A factory lets the SDK retry the upload after a dropped connection.
      await sandbox.files.write(remote, () => createReadStream(archive));
      const result = await sandbox.exec(
        `tar -x -p --no-same-owner -C ${shellQuote(WORKSPACE)} -f ${shellQuote(remote)}; s=$?; rm -f -- ${shellQuote(remote)}; exit $s`,
        { timeoutSec: RESTORE_EXTRACT_TIMEOUT_SEC, signal: context.signal },
      );
      if (result.exitCode !== 0 || result.timedOut)
        throw new Error(result.stderr || "could not restore Railway workspace files");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  async keepAlive(computer: ComputerRef) {
    const railway = await loadRailway();
    const sandbox = usable(
      railway,
      await connectSandbox(railway, computer.providerRef, this.options),
    );
    try {
      await sandbox.heartbeat();
    } catch (error) {
      throw goneError(railway, error, sandbox.id, sandbox.environmentId);
    }
  }

  async stop(computer: ComputerRef, context: AdapterContext) {
    // Railway has no suspend operation. Core checkpoints the portable home before stopping.
    await this.destroy(computer, context);
  }

  async destroy(computer: ComputerRef, _context: AdapterContext) {
    await this.delete(computer.providerRef);
  }

  private async delete(id: string, signal?: AbortSignal) {
    const railway = await loadRailway();
    const options = signal ? { ...this.options, fetch: fetchUntil(signal) } : this.options;
    try {
      // Cleanup must still run when provisioning or preparation was canceled.
      await remove(railway, await connectSandbox(railway, id, options));
    } catch (error) {
      if (!(error instanceof railway.SandboxNotFoundError)) throw error;
    }
  }

  async deleteMachine(machine: UnreferencedMachine, signal: AbortSignal): Promise<void> {
    await this.delete(machine.machineId, signal);
  }

  private deleteUnreferenced(id: string, homeKey: string): Promise<void> {
    return deleteUnreferencedMachine(
      this.machines,
      { provider: "railway", machineId: id, homeKey },
      (signal) => this.delete(id, signal),
    );
  }

  /**
   * Starts building the desktop template in the background, so the first wake after a server
   * restart finds it ready. Railway caches the build, so a known template is ready at once.
   */
  warmDesktopTemplate(): void {
    if (!this.desktopTemplate || this.builtTemplate) return;
    void loadRailway().then((railway) => this.startTemplateBuild(railway));
  }

  /**
   * The desktop template once it is built. A build in progress is awaited for a while, since a
   * bare sandbox installs its tools on every wake and can miss the request limit; after that the
   * sandbox boots bare and a failed build is retried by a later call.
   */
  private async readyTemplate(
    railway: typeof Railway,
    signal: AbortSignal,
  ): Promise<SandboxTemplate | undefined> {
    if (!this.desktopTemplate) return undefined;
    if (this.builtTemplate) return this.builtTemplate;
    const build = this.startTemplateBuild(railway);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        build,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, this.templateWaitMs);
        }),
        new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        ),
      ]);
    } finally {
      clearTimeout(timer);
    }
    return this.builtTemplate;
  }

  private startTemplateBuild(railway: typeof Railway): Promise<void> {
    this.templateBuild ??= railway.Sandbox.template()
      .run(`bash -c ${shellQuote(DESKTOP_TEMPLATE_SETUP)}`)
      .build({ ...this.options, ...(this.region && { region: this.region }) })
      .then((built) => {
        this.builtTemplate = built;
      })
      .catch((error: unknown) => {
        // biome-ignore lint/suspicious/noConsole: Operators need to know wakes stay slow.
        console.warn(
          "[railway] could not build the desktop template; computers install their tools on wake",
          error,
        );
      })
      .finally(() => {
        this.templateBuild = undefined;
      });
    return this.templateBuild;
  }

  private async connect(computer: ComputerRef, context: AdapterContext) {
    const sandbox = await this.lookup(computer, context);
    return usable(await loadRailway(), sandbox);
  }

  private async lookup(computer: ComputerRef, context: AdapterContext) {
    context.signal.throwIfAborted();
    return connectSandbox(await loadRailway(), computer.providerRef, {
      ...this.options,
      fetch: (input, init) =>
        railwayFetch(input, {
          ...init,
          signal: init?.signal ? AbortSignal.any([init.signal, context.signal]) : context.signal,
        }),
    });
  }

  private async run(
    computer: ComputerRef,
    command: string,
    context: AdapterContext,
    timeoutMs = 120_000,
    env: Record<string, string> = {},
  ) {
    const sandbox = await this.connect(computer, context);
    return execCommand(sandbox, `bash -c ${shellQuote(command)}`, this.inlineCommandBytes, {
      env: { ...COMPUTER_CACHE_ENV, ...env },
      timeoutSec: timeoutMs / 1_000,
      maxOutputBytes: MAX_RESPONSE_BYTES,
      signal: context.signal,
    });
  }

  private async checked(
    computer: ComputerRef,
    command: string,
    context: AdapterContext,
    timeoutMs: number,
    env: Record<string, string> = {},
  ) {
    const result = await this.run(computer, command, context, timeoutMs, env);
    if (result.exitCode !== 0 || result.timedOut || result.truncated) {
      throw new Error(result.stderr || "could not prepare Railway computer");
    }
  }

  private ref(id: string, botId: string, fresh: boolean): ComputerRef {
    return { id, botId, kind: "railway", providerRef: id, fresh };
  }
}

/**
 * Railway destroys an idle sandbox, so it must outlast the checkpointing idle sleep. When no
 * finite timeout can, Railway never idles it out and Canopy Bots's own idle sleep stops it.
 */
function railwayIdleTimeoutMinutes() {
  if (!computerIdleSleepEnabled()) return 0;
  const minutes = Math.ceil((sandboxIdleMs() * 1.5) / 60_000);
  return minutes <= MAX_IDLE_TIMEOUT_MINUTES ? minutes : 0;
}

const RESTORE_EXTRACT_TIMEOUT_SEC = 300;

/** The saved home as one tar stream, without the files a save leaves out. */
async function* workspaceArchive(
  files: AsyncIterable<PortableFile>,
  signal: AbortSignal,
): AsyncIterable<Buffer> {
  for await (const file of files) {
    if (shouldSkipPortableWorkspaceFile(file.path)) continue;
    signal.throwIfAborted();
    workspacePath(WORKSPACE, file.path);
    yield* encodeTarEntry(normalizeWorkspacePath(file.path), file.content, file.executable);
  }
  yield TAR_END;
}

type ExecOptions = NonNullable<Parameters<Sandbox["exec"]>[1]>;
type CreateOptions = Exclude<
  Parameters<typeof Sandbox.create>[0],
  string | SandboxTemplate | Sandbox | undefined
>;

function createSandbox(
  railway: typeof Railway,
  template: SandboxTemplate | undefined,
  options: CreateOptions,
) {
  return template ? railway.Sandbox.create(template, options) : railway.Sandbox.create(options);
}

/** Runs a command, uploading a long one in pieces so each message fits Railway's limit. */
export async function execCommand(
  sandbox: Sandbox,
  command: string,
  inlineBytes: number,
  options: ExecOptions,
) {
  const message = JSON.stringify({ command, cwd: options.cwd, env: options.env });
  if (Buffer.byteLength(message) <= inlineBytes) return sandbox.exec(command, options);
  const file = `/tmp/rakazo-command-${randomUUID()}`;
  const encoded = Buffer.from(command).toString("base64");
  for (let offset = 0; offset < encoded.length; offset += COMMAND_PIECE_CHARS) {
    const piece = await sandbox.exec(
      `printf %s ${encoded.slice(offset, offset + COMMAND_PIECE_CHARS)} >>${file}.b64`,
      { timeoutSec: 30, signal: options.signal },
    );
    if (piece.exitCode !== 0 || piece.timedOut) {
      await sandbox.exec(`rm -f -- ${file}.b64`, { timeoutSec: 30 }).catch(() => undefined);
      throw new Error("could not send the command to the Railway computer");
    }
  }
  return sandbox.exec(
    `base64 -d ${file}.b64 >${file}.sh; rm -f -- ${file}.b64; bash ${file}.sh </dev/null; s=$?; rm -f -- ${file}.sh; exit $s`,
    options,
  );
}

let railwayModule: Promise<typeof Railway> | undefined;

/** Deferred so deployments that never select this provider do not load the SDK at boot. */
function loadRailway(): Promise<typeof Railway> {
  railwayModule ??= import("railway");
  return railwayModule;
}

async function connectSandbox(railway: typeof Railway, id: string, options: ConnectOptions) {
  try {
    return await railway.Sandbox.connect(id, options);
  } catch (error) {
    throw goneError(railway, error, id, options.environmentId ?? "");
  }
}

/** Ended sandboxes are gone: a heartbeat cannot revive them. */
function usable(railway: typeof Railway, sandbox: Sandbox) {
  if (GONE_STATUSES.has(sandbox.status))
    throw new railway.SandboxNotFoundError({
      id: sandbox.id,
      environmentId: sandbox.environmentId,
    });
  assertPrivateNetwork(sandbox);
  return sandbox;
}

async function remove(railway: typeof Railway, sandbox: Sandbox) {
  // Only CREATING and RUNNING sandboxes count toward Railway's per-environment cap.
  if (GONE_STATUSES.has(sandbox.status)) return;
  try {
    await sandbox.destroy();
  } catch (error) {
    if (
      !(
        goneError(railway, error, sandbox.id, sandbox.environmentId) instanceof
        railway.SandboxNotFoundError
      )
    )
      throw error;
  }
}

function goneError(railway: typeof Railway, error: unknown, id: string, environmentId: string) {
  return hasRailwayErrorCode(railway, error, "NOT_FOUND")
    ? new railway.SandboxNotFoundError({ id, environmentId })
    : error;
}

/**
 * Only a rejection Railway answered proves nothing was created. A lost reply or a server error
 * can hide a created sandbox that a retry would leak, and is not a plan rejecting the timeout.
 */
function retriesWithoutIdleTimeout(railway: typeof Railway, error: unknown) {
  return (
    error instanceof railway.RailwayGraphQLError &&
    error.status < 500 &&
    error.status !== 401 &&
    error.status !== 403 &&
    !hasRailwayErrorCode(railway, error, "LIMIT_EXCEEDED") &&
    !hasRailwayErrorCode(railway, error, "UNAUTHORIZED")
  );
}

function hasRailwayErrorCode(railway: typeof Railway, error: unknown, code: string) {
  return (
    error instanceof railway.RailwayGraphQLError &&
    error.errors.some((item) => item.extensions?.code === code)
  );
}

function assertPrivateNetwork(sandbox: Sandbox) {
  if (sandbox.networkIsolation !== "PRIVATE")
    throw new Error(
      "Railway live screen requires PRIVATE networking; recreate the computer before use",
    );
}

class RailwayWebSocket extends WebSocket {
  constructor(url: string, protocols?: string | string[]) {
    super(url, protocols, { maxPayload: MAX_RESPONSE_BYTES, handshakeTimeout: 30_000 });
  }
}

/** Railway requests that also end when `signal` does. */
function fetchUntil(signal: AbortSignal): typeof railwayFetch {
  return (input, init) =>
    railwayFetch(input, {
      ...init,
      signal: init?.signal ? anySignal([init.signal, signal]) : signal,
    });
}

async function railwayFetch(
  input: Parameters<typeof fetch>[0],
  init?: RequestInit,
  onCreated?: (id: string) => void,
): Promise<Response> {
  if (String(input) !== RAILWAY_API) throw new Error("Invalid Railway API endpoint");
  const deadline = AbortSignal.timeout(30_000);
  const signal = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
  const response = await fetch(input, { ...init, signal, redirect: "error" });
  // Railway's own rate limit is a computer limit, not a server failure. It is checked before the
  // body, so a plain-text 429 is classified too, and it is thrown so the SDK never sees a reply.
  if (response.status === 429) {
    cancelResponseBody(response);
    throw new SandboxRateLimitError({
      retryAfterMs: parseRetryAfter(response.headers.get("retry-after")),
    });
  }
  const bytes = await readBodyCapped(response, MAX_RESPONSE_BYTES, signal);
  let body: { data?: { sandboxCreate?: { id?: unknown } }; errors?: unknown[] };
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
    if (!body || typeof body !== "object") throw new Error();
  } catch {
    throw new Error("Invalid Railway API response");
  }
  // GraphQL can return a created resource alongside errors. Preserve its ID before
  // sanitizing the response so a failed create can still clean it up.
  const createdId = body.data?.sandboxCreate?.id;
  if (typeof createdId === "string") onCreated?.(createdId);
  // Never attach upstream error bodies (which may echo credentials) to SDK errors. Keep only a
  // coarse code so a missing sandbox or a full sandbox cap stays distinguishable.
  const errors = Array.isArray(body.errors) ? body.errors : [];
  const failed = !response.ok || errors.length || !body.data;
  const codes = errors.map(railwayErrorCode);
  const code = failed
    ? codes.includes("LIMIT_EXCEEDED")
      ? "LIMIT_EXCEEDED"
      : (codes[0] ?? "REQUEST_FAILED")
    : undefined;
  return new Response(
    code
      ? JSON.stringify({
          errors: [{ message: `Railway API request failed (${code})`, extensions: { code } }],
        })
      : new Uint8Array(bytes),
    {
      status: response.status,
      headers: { "content-type": "application/json" },
    },
  );
}

const RailwayErrorItem = z
  .object({
    message: z.string().catch(""),
    extensions: z
      .object({
        code: z
          .string()
          .regex(/^[A-Z][A-Z0-9_]{0,63}$/)
          .optional()
          .catch(undefined),
      })
      .optional()
      .catch(undefined),
  })
  .catch({ message: "" });

function railwayErrorCode(error: unknown) {
  const { message, extensions } = RailwayErrorItem.parse(error);
  // An out-of-range idle timeout may name a maximum; keep it from reading as the sandbox cap.
  if (/\bidle\b/i.test(message)) return "IDLE_TIMEOUT_REJECTED";
  if (/\bnot found\b/i.test(message)) return "NOT_FOUND";
  if (/\b(?:not authori[sz]ed|unauthori[sz]ed|forbidden)\b/i.test(message)) return "UNAUTHORIZED";
  if (/\b(?:limit|quota)\b/i.test(message)) return "LIMIT_EXCEEDED";
  if (/\bmaximum\s+(?:sandboxes?|machines?|environments?|concurrent)\b/i.test(message))
    return "LIMIT_EXCEEDED";
  return extensions?.code ?? "REQUEST_FAILED";
}

/** What the desktop template installs ahead of time; the same steps no-op on a template boot. */
const DESKTOP_TEMPLATE_SETUP = [PREPARE_LINUX_DESKTOP, INSTALL_LINUX_BROWSER].join("\n");

const PREPARE_RAILWAY_DESKTOP = [
  "set -eu",
  "exec 9>/tmp/rakazo-prepare.lock; flock -w 300 9",
  PREPARE_LINUX_DESKTOP,
  INSTALL_LINUX_BROWSER,
  PREPARE_COMPUTER_PROXY,
  `mkdir -p ${WORKSPACE}/.browser-profiles`,
].join("\n");
