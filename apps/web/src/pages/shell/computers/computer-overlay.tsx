import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type { Bot, ComputerReleaseReason, ComputerStatus, TaughtSkill } from "@rakazo/contracts";
import { computerPreviewPlaceholder } from "@rakazo/i18n/computer-preview";
import { computerLabel } from "@rakazo/i18n/computer-usage";
import { BotAvatar, Button } from "@rakazo/ui-web";
import { Monitor, MousePointer2, X } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { SaveScreenshotButton } from "../../../components/computers/SaveScreenshotButton";
import { TeachCaptureOverlay } from "../../../components/teach/TeachCaptureOverlay";
import { TeachComputerOverlayControl } from "../../../components/teach/TeachComputerOverlay";
import {
  TeachRecordingChrome,
  TeachStopButton,
} from "../../../components/teach/TeachRecordingChrome";
import { runsOnUserMachine } from "../../../lib/computers/computer-sandbox";
import { screenFrames, screenIframeSandbox } from "../../../lib/computers/computer-screen";
import {
  DARWIN_WINDOW_CONTROLS_WIDTH_PX,
  desktopBridge,
  windowChromeKind,
} from "../../../lib/platform/desktop";
import { ComputerReleaseActions } from "./computer-release-actions";
import { DesktopKindEmptyState } from "./computer-view";

type ComputerOverlayProps = {
  bot: Bot;
  computer: ComputerStatus | null;
  computerViewport: { height: number; offsetTop: number } | null;
  recordingSkill: TaughtSkill | null;
  teachBusy: boolean;
  hasControl: boolean;
  composerRunning: boolean;
  sending: boolean;
  booting: boolean;
  sendError: string | null;
  embeddedScreenUrl: string | null;
  /** Changes to load the screen again in a new frame. */
  screenFrameKey?: string;
  heldScreen?: { url: string; key: string } | null;
  screenFrameRef: (frame: HTMLIFrameElement | null) => void;
  computerScreenError: ReactNode;
  computerBooting: ReactNode;
  onStopTeaching: () => void | Promise<void>;
  onStopRun: () => void;
  onRelease: (reason?: ComputerReleaseReason) => Promise<void>;
  onTakeControl: () => void;
  onStart: () => void;
  onRefreshTeaching: () => Promise<void>;
  onClose: () => void;
};

export function ComputerOverlay({
  bot,
  computer,
  computerViewport,
  recordingSkill,
  teachBusy,
  hasControl,
  composerRunning,
  sending,
  booting,
  sendError,
  embeddedScreenUrl,
  screenFrameKey,
  heldScreen,
  screenFrameRef,
  computerScreenError,
  computerBooting,
  onStopTeaching,
  onStopRun,
  onRelease,
  onTakeControl,
  onStart,
  onRefreshTeaching,
  onClose,
}: ComputerOverlayProps) {
  // The picture is taken on the server from the running computer, so it does not wait for the frame
  // to connect; a user's own machine has no screen here to take.
  const canSaveScreenshot = !runsOnUserMachine(computer) && computer?.state === "running";
  const running = computer?.state === "running";
  const screenWidth = computer?.screenWidth ?? 1280;
  const screenHeight = computer?.screenHeight ?? 800;
  const viewportHeight = computerViewport ? `${computerViewport.height}px` : "100dvh";
  // The window is sized to the screen's own shape and kept off the edges, so it reads as one
  // bot's computer floating over the chat rather than a page that replaced it.
  const windowStyle = {
    "--computer-ratio": `${screenWidth} / ${screenHeight}`,
    "--computer-fit-w": `min(1040px, 100%, calc((${viewportHeight} - 300px) * ${screenWidth / screenHeight}))`,
  } as CSSProperties;
  const computerName = computerLabel(computer?.mode, bot.name);
  const sharedComputer = computer?.mode !== "dedicated";
  return (
    <div className="fixed inset-0 z-30 bg-black/70 backdrop-blur-[3px]">
      <div
        data-testid="computer-viewport"
        className="fixed inset-x-0 top-0 flex flex-col items-center justify-center pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] sm:px-8 sm:py-6"
        style={{
          height: computerViewport ? `${computerViewport.height}px` : "100dvh",
          top: computerViewport ? `${computerViewport.offsetTop}px` : undefined,
        }}
      >
        <section
          data-testid="computer-chrome"
          aria-label={computerName}
          className="app-no-drag flex min-h-0 w-full flex-1 flex-col items-center sm:w-(--computer-fit-w) sm:flex-none sm:gap-4"
          style={windowStyle}
        >
          <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-background sm:flex-none sm:rounded-2xl sm:border sm:border-sidebar-border sm:shadow-[0_24px_80px_rgba(0,0,0,0.55)]">
            <header
              className="flex items-center justify-between gap-4 border-b border-sidebar-border bg-sidebar px-4 py-3"
              style={
                windowChromeKind(desktopBridge()) === "darwin"
                  ? { paddingLeft: DARWIN_WINDOW_CONTROLS_WIDTH_PX + 16 }
                  : undefined
              }
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <BotAvatar
                  avatarSet={bot.avatarSet}
                  color={bot.color}
                  identity={bot.id}
                  size={32}
                  status={bot.status}
                />
                {recordingSkill ? (
                  <TeachRecordingChrome
                    recording={recordingSkill}
                    botId={bot.id}
                    busy={teachBusy}
                    onStop={onStopTeaching}
                    variant="overlay"
                  />
                ) : (
                  <div className="flex min-w-0 flex-col">
                    <span
                      className="truncate text-body-lg font-semibold text-foreground"
                      dir="auto"
                    >
                      {sharedComputer ? (
                        <Trans>{bot.name}’s screen</Trans>
                      ) : (
                        <Trans>{bot.name}’s computer</Trans>
                      )}
                    </span>
                    <span
                      className="flex min-w-0 items-center gap-1.5 text-body-sm text-muted-foreground"
                      dir="auto"
                    >
                      <Monitor size={14} strokeWidth={1.8} className="shrink-0" aria-hidden />
                      <span className="truncate">
                        {sharedComputer ? (
                          <Trans>On the Team Computer</Trans>
                        ) : (
                          <Trans>Its own computer</Trans>
                        )}
                      </span>
                    </span>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {recordingSkill ? (
                  <TeachStopButton busy={teachBusy} onStop={onStopTeaching} />
                ) : (
                  <TeachComputerOverlayControl
                    key={bot.id}
                    botId={bot.id}
                    computer={computer}
                    busy={teachBusy}
                    onRefresh={onRefreshTeaching}
                  />
                )}
                {canSaveScreenshot ? (
                  <SaveScreenshotButton key={`screenshot-${bot.id}`} botId={bot.id} />
                ) : null}
                <Button
                  variant="outline"
                  size="sm"
                  className="ml-1 gap-1.5"
                  data-computer-close=""
                  aria-label={t`Close computer`}
                  onClick={() => onClose()}
                >
                  <X size={15} strokeWidth={2} aria-hidden />
                  <span className="max-sm:hidden">
                    <Trans>Close computer</Trans>
                  </span>
                </Button>
              </div>
            </header>
            {sendError ? (
              <div
                role="alert"
                className="border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-body-sm text-destructive"
              >
                {sendError}
              </div>
            ) : null}
            <div className="relative min-h-0 w-full flex-1 bg-black sm:flex-none sm:aspect-(--computer-ratio)">
              {runsOnUserMachine(computer) ? (
                <DesktopKindEmptyState className="grid h-full place-items-center px-8 text-center text-body text-muted-foreground/80" />
              ) : computer?.state === "running" && embeddedScreenUrl && !computerScreenError ? (
                <>
                  {screenFrames(screenFrameKey, embeddedScreenUrl, heldScreen).map((frame) => (
                    <iframe
                      key={frame.key}
                      title={frame.held ? undefined : t`Bot screen`}
                      aria-hidden={frame.held || undefined}
                      tabIndex={frame.held ? -1 : undefined}
                      ref={frame.held ? undefined : screenFrameRef}
                      src={frame.url}
                      sandbox={screenIframeSandbox(frame.url)}
                      className={`h-full w-full border-0 bg-black${frame.held ? " absolute inset-0" : ""}`}
                      allow="clipboard-read; clipboard-write; fullscreen"
                      style={{
                        pointerEvents:
                          frame.held || recordingSkill || !hasControl ? "none" : "auto",
                      }}
                    />
                  ))}
                  {bot ? (
                    <TeachCaptureOverlay
                      botId={bot.id}
                      skill={recordingSkill}
                      enabled={Boolean(recordingSkill)}
                      screenWidth={computer?.screenWidth}
                      screenHeight={computer?.screenHeight}
                    />
                  ) : null}
                </>
              ) : (
                <div className="grid h-full place-items-center text-body text-muted-foreground/80">
                  {computerScreenError ??
                    computerBooting ??
                    (computer?.state === "stopped" || computer?.state === "suspended" ? (
                      <div className="flex flex-col items-center gap-3">
                        <p>
                          {computer.state === "suspended"
                            ? t`Computer is asleep`
                            : t`Computer is stopped`}
                        </p>
                        <Button variant="outline" size="sm" onClick={onStart}>
                          <Trans>Start</Trans>
                        </Button>
                      </div>
                    ) : (
                      computerPreviewPlaceholder(computer?.state, false)
                    ))}
                </div>
              )}
            </div>
          </div>
          {!recordingSkill && !runsOnUserMachine(computer) && running ? (
            <footer
              data-testid="computer-dock"
              className="flex w-full flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-sidebar-border bg-sidebar px-4 py-3 sm:w-auto sm:max-w-full sm:rounded-full sm:border sm:py-2.5 sm:pr-2.5 sm:pl-5 sm:shadow-[0_12px_40px_rgba(0,0,0,0.5)]"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span
                  aria-hidden
                  className={`relative flex size-2.5 shrink-0 rounded-full ${
                    hasControl
                      ? "bg-success"
                      : computer?.controlledByOther
                        ? "bg-warning"
                        : "bg-status-working"
                  }`}
                >
                  {hasControl || composerRunning ? (
                    <span className="absolute inset-0 animate-ping rounded-full bg-inherit opacity-60 motion-reduce:hidden" />
                  ) : null}
                </span>
                <div className="flex min-w-0 flex-col">
                  <span
                    role="status"
                    data-testid="computer-control-status"
                    className="truncate text-body font-semibold text-foreground"
                    dir="auto"
                  >
                    {hasControl ? (
                      <Trans>You’re in control</Trans>
                    ) : computer?.controlledByOther ? (
                      <Trans>Someone else is in control</Trans>
                    ) : composerRunning ? (
                      <Trans>{bot.name} is working</Trans>
                    ) : (
                      <Trans>{bot.name} is in control</Trans>
                    )}
                  </span>
                  <span className="text-body-sm text-muted-foreground" dir="auto">
                    {hasControl ? (
                      computer?.takeoverRequested ? (
                        <Trans>
                          {bot.name} needs you for this step. Finish it, then press I’m done.
                        </Trans>
                      ) : (
                        <Trans>
                          Click and type on the screen. Press I’m done to give it back to {bot.name}
                          .
                        </Trans>
                      )
                    ) : (
                      <Trans>You’re watching. Press Take control to click and type yourself.</Trans>
                    )}
                  </span>
                  {hasControl && computer?.shared ? (
                    <span
                      data-testid="computer-shared-browser"
                      className="text-body-sm text-muted-foreground"
                    >
                      <Trans>Sites you sign in to stay signed in for everyone in this space</Trans>
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {composerRunning ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={t`Stop`}
                    data-testid="computer-overlay-stop"
                    onClick={() => void onStopRun()}
                    disabled={sending}
                  >
                    <Trans>Stop</Trans>
                  </Button>
                ) : null}
                {hasControl ? (
                  <ComputerReleaseActions
                    takeoverRequested={Boolean(computer?.takeoverRequested)}
                    onRelease={onRelease}
                  />
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    className="gap-1.5"
                    disabled={booting}
                    onClick={() => void onTakeControl()}
                  >
                    <MousePointer2 size={15} strokeWidth={2} aria-hidden />
                    <Trans>Take control</Trans>
                  </Button>
                )}
              </div>
            </footer>
          ) : null}
        </section>
      </div>
    </div>
  );
}
