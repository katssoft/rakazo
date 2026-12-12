import { execFileSync } from "node:child_process";
import type { Sandbox } from "railway";
import { describe, expect, it } from "vitest";
import { execCommand } from "./railway-sandbox.js";

/** A sandbox whose exec runs the command in a local shell and refuses messages over 32 KiB. */
function localSandbox() {
  const messages: number[] = [];
  const sandbox = {
    exec: async (command: string, options?: { cwd?: string; env?: Record<string, string> }) => {
      const size = Buffer.byteLength(
        JSON.stringify({ type: "init_exec", data: { command, ...options } }),
      );
      messages.push(size);
      if (size > 17 * 1024) throw new Error("code 1009: read limited at 32769 bytes");
      try {
        const stdout = execFileSync("bash", ["-c", command], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        });
        return { exitCode: 0, stdout, stderr: "", truncated: false, timedOut: false };
      } catch (error) {
        const failed = error as { status?: number; stdout?: string };
        return {
          exitCode: failed.status ?? 1,
          stdout: failed.stdout ?? "",
          stderr: "",
          truncated: false,
          timedOut: false,
        };
      }
    },
  };
  return { sandbox: sandbox as unknown as Sandbox, messages };
}

describe("execCommand", () => {
  it("sends a short command as it is", async () => {
    const { sandbox, messages } = localSandbox();
    const result = await execCommand(sandbox, "echo hi", 8 * 1024, {});
    expect(result.stdout).toBe("hi\n");
    expect(messages).toHaveLength(1);
  });

  it("uploads a command too long for one Railway message and runs it", async () => {
    const { sandbox, messages } = localSandbox();
    const filler = "# x'\"\n".repeat(8_000);
    const command = `${filler}bash -c 'printf "%s\\n" "it ran"; exit 3'`;
    const result = await execCommand(sandbox, command, 8 * 1024, {});
    expect(result.stdout).toBe("it ran\n");
    expect(result.exitCode).toBe(3);
    expect(Math.max(...messages)).toBeLessThanOrEqual(17 * 1024);
    expect(messages.length).toBeGreaterThan(2);
  });
});
