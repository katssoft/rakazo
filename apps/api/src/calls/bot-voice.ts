import type { Actor } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging";
import type { VoiceDeps } from "./voice.js";
import {
  loadDefaultVoiceCredential,
  voiceContext,
  voiceProviderFor,
  withVoiceConnection,
} from "./voice.js";

/**
 * Gives a new bot its own voice: the provider voice fewest of the Space's bots already use,
 * with the account default counted for bots that have none. Best effort, so a provider
 * outage or no voice connection leaves the bot on the default.
 */
export async function assignDistinctVoice(
  deps: VoiceDeps,
  actor: Pick<Actor, "userId" | "spaceId">,
  botId: string,
): Promise<string | null> {
  return (await bestEffort("bot voice assignment", pickVoice(deps, actor, botId))) ?? null;
}

async function pickVoice(
  deps: VoiceDeps,
  actor: Pick<Actor, "userId" | "spaceId">,
  botId: string,
): Promise<string | null> {
  const row = await loadDefaultVoiceCredential(deps, actor);
  if (!row) return null;
  const provider = await voiceProviderFor(deps, row.cred.provider);
  const voices = await withVoiceConnection(row.cred.provider, row.linked, () =>
    provider.listVoices(row.apiKey, voiceContext(actor, AbortSignal.timeout(20_000)), {
      model: row.cred.speechModel || undefined,
    }),
  );
  const bots = await deps.prisma.bot.findMany({
    where: { spaceId: actor.spaceId, archivedAt: null, NOT: { id: botId } },
    select: { voiceId: true },
  });
  const uses = new Map<string, number>();
  for (const bot of bots) {
    const id = bot.voiceId || row.cred.voiceId;
    uses.set(id, (uses.get(id) ?? 0) + 1);
  }
  let pick = voices[0];
  if (!pick) return null;
  for (const voice of voices) {
    if ((uses.get(voice.id) ?? 0) < (uses.get(pick.id) ?? 0)) pick = voice;
  }
  const updated = await deps.prisma.bot.updateMany({
    where: { id: botId, spaceId: actor.spaceId, voiceId: null },
    data: { voiceId: pick.id },
  });
  return updated.count > 0 ? pick.id : null;
}

/** The bot as created, with the voice it was just given. */
export async function withDistinctVoice<T extends { id: string; voiceId: string | null }>(
  deps: VoiceDeps,
  actor: Pick<Actor, "userId" | "spaceId">,
  bot: T,
): Promise<T> {
  if (bot.voiceId) return bot;
  const voiceId = await assignDistinctVoice(deps, actor, bot.id);
  return voiceId ? { ...bot, voiceId } : bot;
}
