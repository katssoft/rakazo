import { useLingui } from "@lingui/react/macro";
import { formatSpeechRate, SPEECH_RATES } from "@rakazo/core";
import {
  BotAvatar,
  Button,
  cn,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
} from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Mic, MicOff, PhoneOff, Play, Settings } from "lucide-react";
import { useId, useState } from "react";
import { callAutoLanguage } from "../../lib/calls/call-language-preference";
import type { CallState } from "../../lib/calls/call-session";
import { endCall, toggleMute, toggleTranscript } from "../../lib/calls/call-session";
import { speechRate } from "../../lib/calls/speech-rate-preference";
import { speaker } from "../../lib/calls/tts";
import { useSpaceQueries } from "../../lib/query/query";
import { useSpaceRpc } from "../../lib/query/space-rpc";

const DOTS = 14;

/**
 * Voice chat on wider screens: a slim bar over the chat, so the conversation stays in view
 * and keeps flowing below it.
 */
export function VoiceBar({ call }: { call: CallState }) {
  const { t } = useLingui();
  const connecting = call.phase === "ringing";
  const speaking = call.phase === "speaking";
  const lastBot = [...call.exchanges].reverse().find((exchange) => exchange.role === "bot");
  const status = connecting
    ? t`Connecting…`
    : speaking
      ? t`Speaking`
      : call.phase === "thinking"
        ? t`Thinking`
        : call.muted
          ? t`Muted`
          : t`Listening`;
  return (
    <div
      data-testid="call-view"
      role="dialog"
      aria-label={t`Voice chat with ${call.botName}`}
      className="fixed top-3 start-1/2 z-50 w-[min(420px,calc(100vw-2rem))] -translate-x-1/2 rounded-[28px] border border-border bg-card shadow-lg rtl:translate-x-1/2"
    >
      <div className="flex items-center gap-2 px-3 py-2.5">
        <span className={cn("shrink-0 rounded-full", speaking && "animate-pulse")}>
          <BotAvatar
            avatarSet={call.botAvatarSet}
            color={call.botColor}
            identity={call.botId}
            size={36}
          />
        </span>
        <span className="sr-only" aria-live="polite">
          {status}
        </span>
        <span
          aria-hidden="true"
          title={status}
          className="flex min-w-0 flex-1 items-center gap-[5px] overflow-hidden px-1"
        >
          {Array.from({ length: DOTS }, (_, index) => (
            <span
              key={`dot-${index + 1}`}
              className={cn(
                "size-[3px] shrink-0 rounded-full",
                speaking ? "animate-pulse bg-foreground/70" : "bg-muted-foreground/35",
              )}
              style={{ animationDelay: `${index * 70}ms`, animationDuration: "700ms" }}
            />
          ))}
        </span>
        <VoiceSettingsButton botId={call.botId} />
        <Button
          variant="secondary"
          size="icon-lg"
          className="size-10 shrink-0 rounded-full"
          aria-label={call.transcriptOpen ? t`Hide what the bot said` : t`Show what the bot said`}
          aria-pressed={call.transcriptOpen}
          onClick={toggleTranscript}
        >
          <MessageCircle className="size-[18px]" strokeWidth={1.8} />
        </Button>
        <Button
          variant="secondary"
          size="icon-lg"
          className="size-10 shrink-0 rounded-full"
          aria-label={call.muted ? t`Unmute` : t`Mute`}
          aria-pressed={call.muted}
          onClick={toggleMute}
        >
          {call.muted ? (
            <MicOff className="size-[18px]" strokeWidth={1.8} />
          ) : (
            <Mic className="size-[18px]" strokeWidth={1.8} />
          )}
        </Button>
        <Button
          variant="destructive"
          size="icon-lg"
          className="size-10 shrink-0 rounded-full"
          aria-label={t`End voice chat`}
          onClick={endCall}
        >
          <PhoneOff className="size-[18px]" strokeWidth={1.8} />
        </Button>
      </div>
      {call.transcriptOpen && (lastBot || call.heard) ? (
        <div className="flex flex-col gap-1.5 border-t border-border px-4 py-3">
          {lastBot ? (
            <p
              className="max-h-40 overflow-y-auto rounded-2xl bg-muted px-3.5 py-2.5 text-body text-foreground"
              dir="auto"
            >
              {lastBot.text}
            </p>
          ) : null}
          {call.heard ? (
            <p className="truncate px-1 text-body-sm text-muted-foreground" dir="auto">
              {call.heard}
            </p>
          ) : null}
        </div>
      ) : null}
      {call.caption && !speaking ? (
        <p
          className="border-t border-border px-4 py-2.5 text-center text-body-sm text-muted-foreground"
          dir="auto"
        >
          {call.caption}
        </p>
      ) : null}
    </div>
  );
}

/** Speed, the bot's voice and the listening language, without leaving the chat. */
function VoiceSettingsButton({ botId }: { botId: string }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const rpc = useSpaceRpc();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const languageId = useId();
  const rate = speechRate.use();
  const autoLanguage = callAutoLanguage.use();
  const voices = useQuery({
    ...queries.voice.voices.queryOptions({ input: {} }),
    enabled: open,
  }).data;
  const bot = useQuery({
    ...queries.bots.get.queryOptions({ input: { botId } }),
    enabled: open,
  }).data;
  const [chosen, setChosen] = useState<string | null>(null);
  const selected = chosen ?? bot?.voiceId ?? "";
  const [previewing, setPreviewing] = useState<string | null>(null);

  async function choose(voiceId: string) {
    setChosen(voiceId);
    try {
      await rpc.bots.update({ botId, voiceId: voiceId || null });
      void queryClient.invalidateQueries({ queryKey: queries.bots.get.key() });
    } catch {
      setChosen(null);
    }
  }

  async function preview(voiceId: string) {
    setPreviewing(voiceId);
    try {
      await speaker.speak(t`Hi, this is how I sound.`, { voiceId });
    } catch {
      // The bar's caption reports speech errors.
    } finally {
      setPreviewing((current) => (current === voiceId ? null : current));
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={t`Voice settings`}
        render={
          <Button variant="secondary" size="icon-lg" className="size-10 shrink-0 rounded-full" />
        }
      >
        <Settings className="size-[18px]" strokeWidth={1.8} />
      </PopoverTrigger>
      <PopoverContent
        align="center"
        sideOffset={10}
        className="flex w-[min(400px,calc(100vw-2rem))] flex-col gap-0 rounded-3xl p-0"
      >
        <div className="flex items-center gap-3 px-5 pt-4 pb-3">
          <span className="text-body text-foreground">{t`Speed`}</span>
          <div className="flex flex-1 gap-1 rounded-full bg-muted p-1">
            {SPEECH_RATES.map((step) => (
              <button
                key={step}
                type="button"
                aria-pressed={rate === step}
                onClick={() => speechRate.set(step)}
                className={cn(
                  "flex-1 rounded-full px-2 py-1 text-body-sm tabular-nums",
                  rate === step
                    ? "bg-background font-medium text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {formatSpeechRate(step)}
              </button>
            ))}
          </div>
        </div>
        {voices?.length ? (
          <fieldset
            aria-label={t`Voice`}
            className="m-0 grid max-h-72 min-w-0 border-0 grid-cols-2 gap-2 overflow-y-auto px-5 pb-3"
          >
            {[{ id: "", label: t`Default`, description: undefined }, ...voices].map((voice) => (
              <div
                key={voice.id || "default"}
                className={cn(
                  "flex items-center gap-1 rounded-2xl border px-3 py-2.5",
                  selected === voice.id
                    ? "border-foreground/60 bg-accent"
                    : "border-border hover:bg-accent/60",
                )}
              >
                <button
                  type="button"
                  aria-pressed={selected === voice.id}
                  onClick={() => void choose(voice.id)}
                  className="flex min-w-0 flex-1 flex-col text-start"
                  dir="auto"
                >
                  <span className="truncate text-body text-foreground">{voice.label}</span>
                  {voice.description ? (
                    <span className="truncate text-label text-muted-foreground">
                      {voice.description}
                    </span>
                  ) : null}
                </button>
                {voice.id ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="shrink-0 rounded-full text-muted-foreground"
                    aria-label={t`Hear ${voice.label}`}
                    disabled={previewing !== null}
                    onClick={() => void preview(voice.id)}
                  >
                    <Play className="size-3.5" />
                  </Button>
                ) : null}
              </div>
            ))}
          </fieldset>
        ) : null}
        <div className="flex items-center justify-between gap-3 border-t border-border px-5 py-3.5">
          <label htmlFor={languageId} className="text-body text-foreground">
            {t`Detect my language automatically`}
          </label>
          <Switch
            id={languageId}
            checked={autoLanguage}
            onCheckedChange={(checked) => callAutoLanguage.set(checked)}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
