import { t } from "@lingui/core/macro";
import type { Bot, VoiceStatus } from "@rakazo/contracts";
import { setCallMinimized, startCall, useCallSession } from "../../lib/calls/call-session";
import { ensureVoiceConsent } from "../../lib/calls/voice-consent";
import { selectedSpaceId } from "../../lib/query/rpc";

/** The call in progress, and calling a bot from the chat. */
export function useBotCall({
  phoneCallsEnabled,
  voiceStatus,
  openVoiceSettings,
}: {
  phoneCallsEnabled: boolean;
  voiceStatus: VoiceStatus | null;
  openVoiceSettings: () => void;
}) {
  const call = useCallSession();
  /** Starts a voice chat, or opens voice settings first when no voice is connected. */
  async function callBot(bot: Bot) {
    if (!phoneCallsEnabled) return;
    if (!voiceStatus?.ready) {
      openVoiceSettings();
      return;
    }
    // Ask to share voice with the provider before the chat opens, not in the middle of it.
    try {
      await ensureVoiceConsent(selectedSpaceId());
    } catch {
      return;
    }
    startCall({
      quiet: true,
      botId: bot.id,
      botName: bot.name,
      botColor: bot.color,
      botAvatarSet: bot.avatarSet,
      transcribe: voiceStatus ? Boolean(voiceStatus.transcribe) : undefined,
      threadId: bot.threadId,
      opening: t`Hi, I'm ${bot.name}. What do you need to work on?`,
    });
  }
  /** Returns to the call with this bot when there is one, or starts it. */
  function openCall(bot: Bot) {
    if (call?.botId === bot.id) {
      setCallMinimized(false);
      return;
    }
    void callBot(bot);
  }
  return { call, callBot, openCall };
}
