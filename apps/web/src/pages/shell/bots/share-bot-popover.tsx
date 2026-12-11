import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import { accountDisplay, spaceInvitee } from "@rakazo/core";
import {
  BotAvatar,
  Button,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
  toast,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Globe, Lock, UserRound, Users, X } from "lucide-react";
import { Suspense, useState } from "react";
import { copyBotTemplateLink } from "../../../components/bot-templates/share-bot-template-dialog";
import { lazyOverlay } from "../../../components/ErrorBoundary";
import { spaceQueries, useQueryUserId, useSave } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { useCopyInviteLink } from "../../../lib/spaces/use-copy-invite-link";

const ShareBotTemplateDialog = lazyOverlay(() =>
  import("../../../components/bot-templates/share-bot-template-dialog").then(
    (module) => module.ShareBotTemplateDialog,
  ),
);

const INTRO_DISMISSED_KEY = "canopy.share-bot-intro-dismissed";

function introDismissed(): boolean {
  try {
    return window.localStorage.getItem(INTRO_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

/** The members of the bot's space, and whether the bot is the viewer's alone. */
export function useBotAccess(spaceId: string) {
  const userId = useQueryUserId();
  const options = spaceQueries(userId, spaceId).spaces.members.list.queryOptions({
    input: { spaceId },
  });
  const query = useQuery(options);
  const members = query.data?.members ?? [];
  return { options, query, members, onlyYou: members.length <= 1 };
}

/**
 * The Grok Bot-style sharing pill: "Private" with a lock while only you can use the bot, "Shared"
 * once anyone else is in its space. It opens a "Share this Bot" card to add people and see who has
 * access.
 */
export function ShareBotPopover({
  bot,
}: {
  bot: Pick<Bot, "id" | "name" | "spaceId" | "color" | "avatarSet" | "status" | "ownerId">;
}) {
  const { t } = useLingui();
  const userId = useQueryUserId();
  const { options: membersOptions, query, members, onlyYou } = useBotAccess(bot.spaceId);
  const list = query.data ?? null;
  const [open, setOpen] = useState(false);
  const [showIntro, setShowIntro] = useState(() => !introDismissed());
  const [email, setEmail] = useState("");
  const { copyLink } = useCopyInviteLink();
  const stale = () => [membersOptions.queryKey];
  const scoped = spaceQueries(userId, bot.spaceId);
  const me = useQuery(scoped.me.queryOptions()).data;
  const canPublish = Boolean(me?.templateSharingEnabled && bot.ownerId === me.userId);
  const publishing = useQuery({
    ...scoped.bots.templateSharing.queryOptions({ input: { botId: bot.id } }),
    enabled: canPublish && open,
    staleTime: 0,
  }).data;
  const [publishOpen, setPublishOpen] = useState(false);

  const adding = useSave({
    save: (ask: { spaceId: string; userId: string }, client) => client.spaces.members.add(ask),
    stale,
    onSaved: () => setEmail(""),
  });
  const inviting = useSave({
    save: (ask: { spaceId: string; email: string }, client) => client.spaces.invites.create(ask),
    stale,
    onSaved: async (sent) => {
      setEmail("");
      if (sent.emailed) toast(t`Invitation sent`);
      else await copyLink(sent.url);
    },
  });
  const busy = adding.pending || inviting.pending;
  const invitee = list && email.trim() ? spaceInvitee(list, email) : null;
  const failure = adding.error ?? inviting.error;

  function invite() {
    if (!invitee || busy) return;
    adding.reset();
    inviting.reset();
    if (invitee.kind === "member") {
      toast(t`Already has access`);
      setEmail("");
    } else if (invitee.kind === "addable") {
      adding.run({ spaceId: bot.spaceId, userId: invitee.userId });
    } else {
      inviting.run({ spaceId: bot.spaceId, email: email.trim() });
    }
  }

  function dismissIntro() {
    setShowIntro(false);
    try {
      window.localStorage.setItem(INTRO_DISMISSED_KEY, "1");
    } catch {
      // Private browsing: the card just comes back next time.
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        data-testid="share-bot-trigger"
        render={
          <Button
            variant="floating"
            size="lg"
            className="app-no-drag gap-1.5 px-3.5 text-body font-normal text-foreground"
          />
        }
      >
        {onlyYou ? (
          <Lock aria-hidden="true" className="size-4" strokeWidth={1.75} />
        ) : (
          <Users aria-hidden="true" className="size-4" strokeWidth={1.75} />
        )}
        {onlyYou ? <Trans>Private</Trans> : <Trans>Shared</Trans>}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        data-testid="share-bot-popover"
        className="w-[23rem] max-w-[calc(100vw-1.5rem)] gap-3 rounded-2xl p-4"
      >
        <PopoverTitle className="text-body font-medium">
          <Trans>Share this Bot</Trans>
        </PopoverTitle>
        {showIntro ? (
          <div className="relative flex flex-col items-center rounded-xl bg-muted/70 px-6 pt-5 pb-4 text-center">
            <button
              type="button"
              aria-label={t`Dismiss`}
              onClick={dismissIntro}
              className="absolute end-3 top-3 rounded-full p-1 text-muted-foreground hover:bg-background hover:text-foreground"
            >
              <X className="size-4" strokeWidth={1.75} />
            </button>
            <div aria-hidden="true" className="mb-3 flex items-center">
              <span className="z-10 grid size-9 place-items-center rounded-full border-2 border-muted bg-background text-muted-foreground">
                <UserRound className="size-4.5" strokeWidth={1.75} />
              </span>
              <span className="-ms-2 rounded-full border-2 border-muted">
                <BotAvatar
                  avatarSet={bot.avatarSet}
                  color={bot.color}
                  identity={bot.id}
                  size={32}
                  status={bot.status}
                />
              </span>
            </div>
            <p className="text-body font-medium text-foreground">
              <Trans>Bring your team in</Trans>
            </p>
            <p className="mt-1 text-body-sm text-muted-foreground">
              <Trans>
                Team Bots work alongside your team. Invite teammates to use it, or managers to help
                run it.
              </Trans>
            </p>
          </div>
        ) : null}
        {list?.canManage ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              invite();
            }}
          >
            <input
              type="email"
              autoComplete="off"
              aria-label={t`Add people by email`}
              placeholder={t`Add people by email`}
              value={email}
              disabled={busy}
              onChange={(event) => {
                setEmail(event.target.value);
                adding.reset();
                inviting.reset();
              }}
              className="h-10 w-full rounded-lg border border-border bg-background px-3 text-body text-foreground outline-none placeholder:text-muted-foreground focus:border-ring"
            />
            {email.trim() ? (
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="truncate text-body-sm text-muted-foreground">
                  {invitee?.kind === "outside" && list.organizationName ? (
                    <Trans>Not in {list.organizationName} yet. They get an invite.</Trans>
                  ) : invitee ? null : (
                    <Trans>Type a full email address</Trans>
                  )}
                </span>
                <Button type="submit" size="sm" disabled={!invitee || busy}>
                  <Trans>Invite</Trans>
                </Button>
              </div>
            ) : null}
            {failure ? (
              <p className="mt-1.5 text-body-sm text-destructive">
                {errorText(failure, t`Could not invite`)}
              </p>
            ) : null}
          </form>
        ) : null}
        <div className="text-body-sm text-muted-foreground">
          <Trans>Who has access</Trans>
        </div>
        <div className="-mt-1 flex items-center gap-2 text-body text-foreground">
          {onlyYou ? (
            <Lock aria-hidden="true" className="size-4 text-muted-foreground" strokeWidth={1.75} />
          ) : (
            <Users aria-hidden="true" className="size-4 text-muted-foreground" strokeWidth={1.75} />
          )}
          {!list ? (
            query.error ? (
              errorText(query.error, t`Could not load members`)
            ) : (
              <Trans>Loading…</Trans>
            )
          ) : onlyYou ? (
            <Trans>Only you</Trans>
          ) : (
            <Trans>Everyone in {list.spaceName}</Trans>
          )}
        </div>
        {members.length ? (
          <ul className="-mx-1 max-h-60 overflow-y-auto border-t border-border pt-2">
            {members.map((member) => {
              const display = accountDisplay(member, member.email);
              const you = member.userId === userId;
              return (
                <li key={member.userId} className="flex items-center gap-2.5 px-1 py-1.5">
                  <span
                    aria-hidden="true"
                    className="grid size-6 shrink-0 place-items-center overflow-hidden rounded-full border border-border bg-muted text-[0.7rem] font-medium text-foreground"
                  >
                    {display.image ? (
                      <img src={display.image} alt="" className="size-full object-cover" />
                    ) : (
                      display.initial
                    )}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-body text-foreground">
                    {display.label}
                    {you ? (
                      <span className="text-muted-foreground">
                        {" "}
                        <Trans>(you)</Trans>
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-body-sm text-muted-foreground">
                    {member.role === "owner" ? <Trans>Owner</Trans> : <Trans>Member</Trans>}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}
        {canPublish ? (
          <div className="-mx-4 -mb-4 mt-1 rounded-b-2xl border-t border-border bg-muted/40 px-4 py-3">
            <div className="flex items-center gap-2 text-body text-foreground">
              <Globe
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
              />
              <Trans>Publish a copy</Trans>
              {publishing?.listed ? (
                <span className="ms-auto inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-body-sm text-emerald-700 dark:text-emerald-400">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
                  <Trans>Published</Trans>
                </span>
              ) : publishing?.latest?.status === "pending" ? (
                <span className="ms-auto rounded-full bg-amber-500/10 px-2 py-0.5 text-body-sm text-amber-700 dark:text-amber-400">
                  <Trans>In review</Trans>
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-body-sm text-muted-foreground">
              <Trans>
                Send the link to anyone on Canopy Bots and they get their own copy. Your chats and
                memory stay yours.
              </Trans>
            </p>
            <div className="mt-2.5 flex items-center gap-2">
              {publishing?.listed && publishing.templateId ? (
                <Button
                  size="sm"
                  onClick={() => {
                    const id = publishing.templateId;
                    if (id)
                      void copyBotTemplateLink(id, t`Link copied`, t`Could not copy the link`);
                  }}
                >
                  <Trans>Copy link</Trans>
                </Button>
              ) : null}
              <Button
                size="sm"
                variant={publishing?.listed ? "outline" : "default"}
                onClick={() => {
                  setOpen(false);
                  setPublishOpen(true);
                }}
              >
                {publishing?.listed ? <Trans>Update or stop</Trans> : <Trans>Publish</Trans>}
              </Button>
            </div>
          </div>
        ) : null}
      </PopoverContent>
      {publishOpen ? (
        <Suspense fallback={null}>
          <ShareBotTemplateDialog
            botId={bot.id}
            publishNow={Boolean(me?.templatePublishNow)}
            onClose={() => setPublishOpen(false)}
          />
        </Suspense>
      ) : null}
    </Popover>
  );
}
