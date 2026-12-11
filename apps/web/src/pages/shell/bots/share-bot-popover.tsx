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
import { Lock, UserRound, Users, X } from "lucide-react";
import { useState } from "react";
import { spaceQueries, useQueryUserId, useSave } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { useCopyInviteLink } from "../../../lib/spaces/use-copy-invite-link";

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
  bot: Pick<Bot, "id" | "name" | "spaceId" | "color" | "avatarSet" | "status">;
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
      </PopoverContent>
    </Popover>
  );
}
