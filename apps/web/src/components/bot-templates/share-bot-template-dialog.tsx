import { Trans, useLingui } from "@lingui/react/macro";
import type { BotTemplateSharing } from "@rakazo/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldLabel,
  Spinner,
  Textarea,
  toast,
  writeClipboard,
} from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { useId, useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorCode, errorDetails } from "../../lib/query/user-error";
import { ErrorNotice } from "../ErrorNotice";
import { Notice } from "../Notice";

/** The link that opens a listed bot in Bot templates, where anyone here can make their own copy. */
export function botTemplateLink(templateId: string): string {
  return `${window.location.origin}/app?templates=${encodeURIComponent(templateId)}`;
}

/** Copies a published bot's link and says so. */
export async function copyBotTemplateLink(templateId: string, copied: string, failed: string) {
  const ok = await writeClipboard(botTemplateLink(templateId));
  toast(ok ? copied : failed);
}

/**
 * Lists a bot in Bot templates so others can make their own copy. Only its configuration is
 * shared. An admin's own bot is published at once; anyone else's waits for an admin's review.
 */
export function ShareBotTemplateDialog({
  botId,
  publishNow = false,
  onClose,
}: {
  botId: string;
  /** Whether sending lists it at once (the sender is an admin), so the wording says Publish. */
  publishNow?: boolean;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const sharing = useQuery({
    ...queries.bots.templateSharing.queryOptions({ input: { botId } }),
    staleTime: 0,
  });
  // Someone else's bot, or one deleted since, stays refused however often it is read again.
  const refused = ["FORBIDDEN", "NOT_FOUND"].includes(String(errorCode(sharing.error)));

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent data-testid="share-bot-template-dialog" className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {publishNow ? <Trans>Publish this Bot</Trans> : <Trans>Share as template</Trans>}
          </DialogTitle>
          <DialogDescription>
            {publishNow ? (
              <Trans>
                Anyone on Canopy Bots can open the link and get their own copy. Shares its name,
                description, instructions, routines and skills. Chats, memory, files and connections
                stay private.
              </Trans>
            ) : (
              <Trans>
                Shares its name, description, instructions, routines and skills. Chats, memory,
                files and connections stay private. An admin reviews it first.
              </Trans>
            )}
          </DialogDescription>
        </DialogHeader>
        {sharing.error ? (
          <ErrorNotice error={errorDetails(sharing.error, t`Could not load this bot`)}>
            {refused ? null : (
              <Button variant="outline" size="sm" onClick={() => void sharing.refetch()}>
                <Trans>Retry</Trans>
              </Button>
            )}
          </ErrorNotice>
        ) : !sharing.data ? (
          <div className="grid place-items-center py-10">
            <Spinner className="size-5 text-muted-foreground" aria-label={t`Loading…`} />
          </div>
        ) : (
          <ShareForm
            botId={botId}
            sharing={sharing.data}
            publishNow={publishNow}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ShareForm({
  botId,
  sharing,
  publishNow,
  onClose,
}: {
  botId: string;
  sharing: BotTemplateSharing;
  publishNow: boolean;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const ids = useId();
  const queryClient = useQueryClient();
  const { fingerprint, latest, listed, templateId } = sharing;
  const [summary, setSummary] = useState(latest?.template.summary ?? "");
  const stale = [queries.bots.templateSharing.key(), queries.bots.templates.key()];
  const share = useSave({
    save: (text: string, rpc) => rpc.bots.shareTemplate({ botId, fingerprint, summary: text }),
    stale,
    // The bot may have changed since it was shown; read what it shares now before sending again.
    onFailed: () => queryClient.invalidateQueries({ queryKey: queries.bots.templateSharing.key() }),
  });
  const stop = useSave({
    save: (id: string, rpc) => rpc.bots.unshareTemplate({ botId: id }),
    stale,
  });
  const pending = share.pending || stop.pending;
  const error = share.error ?? stop.error;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!summary.trim()) return;
    share.run(summary);
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      {latest?.status === "pending" ? (
        <Notice tone="warning">
          <Trans>Waiting for an admin to review it.</Trans>
        </Notice>
      ) : latest?.status === "rejected" ? (
        <Notice tone="error">
          <Trans>Not approved: {latest.reason}</Trans>
        </Notice>
      ) : listed ? (
        <Notice tone="success">
          {publishNow ? (
            <Trans>Published. Copy the link and send it to anyone who should get a copy.</Trans>
          ) : (
            <Trans>Listed in Bot templates.</Trans>
          )}
        </Notice>
      ) : null}
      <Field>
        <FieldLabel htmlFor={`${ids}-summary`}>
          <Trans>Summary</Trans>
        </FieldLabel>
        <Textarea
          id={`${ids}-summary`}
          rows={3}
          value={summary}
          maxLength={120}
          required
          placeholder={t`What this bot does`}
          onChange={(event) => setSummary(event.target.value)}
        />
      </Field>
      {error ? <ErrorNotice error={errorDetails(error, t`Could not share this bot`)} /> : null}
      <DialogFooter className="flex-wrap">
        {latest || listed ? (
          <Button
            type="button"
            variant="destructive-secondary"
            className="sm:me-auto"
            disabled={pending}
            onClick={() => stop.run(botId)}
          >
            <Trans>Stop sharing</Trans>
          </Button>
        ) : null}
        <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>
          {listed ? <Trans>Close</Trans> : <Trans>Cancel</Trans>}
        </Button>
        {listed && templateId ? (
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              void copyBotTemplateLink(templateId, t`Link copied`, t`Could not copy the link`)
            }
          >
            <Trans>Copy link</Trans>
          </Button>
        ) : null}
        <Button type="submit" disabled={pending || !summary.trim()}>
          {share.pending ? (
            <Trans>Sending…</Trans>
          ) : publishNow ? (
            listed ? (
              <Trans>Publish update</Trans>
            ) : (
              <Trans>Publish</Trans>
            )
          ) : (
            <Trans>Send for review</Trans>
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}
