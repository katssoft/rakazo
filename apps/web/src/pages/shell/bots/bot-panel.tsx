import { Trans, useLingui } from "@lingui/react/macro";
import type {
  Bot,
  BotAvatarSet,
  ComputerMode,
  ConversationMode,
  ModelCatalogEntry,
  ReplyMode,
  ThinkingLevel,
} from "@rakazo/contracts";
import {
  BOT_DESCRIPTION_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
  isBuiltinToolName,
  resolveBotAvatarSet,
} from "@rakazo/contracts";
import { botModelKey, botModelState, composerDraftKey } from "@rakazo/core";
import { localizeModelEntry } from "@rakazo/i18n/model-provider";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  SectionHeading,
  Textarea,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Lock,
  MoreHorizontal,
  Plus,
  Settings,
  Users,
  X,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Suspense, useEffect, useId, useRef, useState } from "react";
import { BotEmailAddressField } from "../../../components/BotEmailAddressField";
import { ComputerHomeVersions } from "../../../components/computers/ComputerHomeVersions";
import { ErrorBoundary, lazyOverlay, SectionLoadFailed } from "../../../components/ErrorBoundary";
import { PagesList } from "../../../components/pages/PagesList";
import { botProfilePatch } from "../../../lib/bots/bot-profile-patch";
import { offerComposerText } from "../../../lib/composer/composer-draft";
import { lazyComponent } from "../../../lib/platform/preload-recovery";
import { useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { useMemberLimits } from "../../../lib/spaces/space-policy";
import { useLab } from "../../../lib/use-lab";
import { ROUTINE_PREVIEW_COUNT, RoutineList } from "../../routines/RoutineList";
import { PanelHeader } from "../panel-header";
import { AvatarStudioPopover } from "./avatar-studio-popover";
import {
  ConversationModeRow,
  ModelRow,
  PanelSection,
  SettingsCard,
  SwitchRow,
  ToolsGroup,
  VoiceRow,
} from "./bot-settings-sections";
import { BrowserRoutingSetting } from "./browser-routing-setting";
import { InstructionSettings } from "./instruction-settings";
import { MemorySuggestionsSection } from "./memory-suggestions-section";

const ScratchpadSection = lazyComponent(() =>
  import("../../space/ScratchpadSection").then((module) => module.ScratchpadSection),
);

const KnowledgeSection = lazyComponent(() =>
  import("../../space/KnowledgeSection").then((module) => module.KnowledgeSection),
);
const AgentSkills = lazyComponent(() =>
  import("../../space/KnowledgeSection").then((module) => module.AgentSkills),
);
const ShareBotTemplateDialog = lazyOverlay(() =>
  import("../../../components/bot-templates/share-bot-template-dialog").then(
    (module) => module.ShareBotTemplateDialog,
  ),
);

/** The fields saved together as soon as one changes, in the order their saved snapshot keeps them. */
function advancedValues(bot: Bot) {
  return [
    botModelKey(bot),
    bot.thinkingLevel ?? "",
    bot.computerMode,
    bot.autoSpeak,
    bot.voiceId ?? "",
  ] as const;
}

/** The panel itself, or one of its whole lists. */
export type BotPanelView = "settings" | "routines" | "pages";

/** The profile's tabs: the bot itself, and what it knows. */
type ProfileTab = "general" | "knowledge";

/**
 * A bot's panel: its profile, then its computer, routines and pages, then its settings, with the
 * rarely changed ones folded away.
 */
export function BotSettings({
  bot,
  view = "settings",
  onViewChange,
  onClose,
  computer,
  routines,
  onSave,
  onExport,
  onClear,
  onOpenSkills,
  onOpenIntegrations,
  onOpenVault,
  onFullPageChange,
  focusModel = 0,
}: {
  bot: Bot;
  view?: BotPanelView;
  onViewChange?: (view: BotPanelView) => void;
  onClose?: () => void;
  computer?: ReactNode;
  routines?: Omit<ComponentProps<typeof RoutineList>, "preview">;
  focusModel?: number;
  onSave: (patch: {
    name?: string;
    description?: string;
    instructions?: string;
    color?: string;
    avatarSet?: BotAvatarSet;
    notifyOnFinish?: boolean;
    computerMode?: ComputerMode;
    autoSpeak?: boolean;
    fleetManagement?: boolean;
    crossSpaceCommunication?: boolean;
    dailyCheckIns?: boolean;
    replyMode?: ReplyMode;
    conversationMode?: ConversationMode;
    voiceId?: string | null;
    modelProvider?: string | null;
    modelId?: string | null;
    thinkingLevel?: ThinkingLevel | null;
    disabledBuiltinTools?: string[];
  }) => Promise<void>;
  onExport: () => Promise<void>;
  onClear: () => void;
  /** Opens the skills library, to browse packs or add from GitHub. */
  onOpenSkills?: () => void;
  onOpenIntegrations?: () => void;
  onOpenVault?: () => void;
  /** Tells the panel host when the settings page should cover the chat. */
  onFullPageChange?: (open: boolean) => void;
}) {
  const { t } = useLingui();
  const ids = useId();
  const modelRef = useRef<HTMLDivElement>(null);
  // A model deep link opens Settings, then focuses the model once Settings is shown: a control
  // inside a hidden section cannot take focus.
  const modelFocusPending = useRef(false);
  useEffect(() => {
    if (focusModel && view === "settings") {
      modelFocusPending.current = true;
      setTab("general");
      setPage(true);
    }
  }, [view, focusModel]);
  const [name, setName] = useState(bot.name);
  const savedNameRef = useRef(bot.name);
  const [description, setDescription] = useState(bot.description);
  // A roster refresh can skip replacing bots while a reorder is in flight, so
  // this prop keeps the description from when the panel opened. Later saves
  // compare against the description last saved here; otherwise a model or
  // voice change treats that stale text as an edit and overwrites instructions.
  const savedDescriptionRef = useRef(bot.description ?? "");
  const [color, setColor] = useState(bot.color);
  const [avatarSet, setAvatarSet] = useState(() => resolveBotAvatarSet(bot.avatarSet));
  const [notifyOnFinish, setNotifyOnFinish] = useState(bot.notifyOnFinish ?? true);
  const acceptedAutomatic = useRef({
    color: bot.color,
    avatarSet: resolveBotAvatarSet(bot.avatarSet),
    notifyOnFinish: bot.notifyOnFinish ?? true,
  });
  const automaticRevision = useRef({ color: 0, avatarSet: 0, notifyOnFinish: 0 });
  const [computerMode, setComputerMode] = useState(bot.computerMode);
  const [autoSpeak, setAutoSpeak] = useState(bot.autoSpeak);
  const [crossSpaceCommunication, setCrossSpaceCommunication] = useState(
    bot.crossSpaceCommunication ?? true,
  );
  useEffect(
    () => setCrossSpaceCommunication(bot.crossSpaceCommunication ?? true),
    [bot.crossSpaceCommunication],
  );
  const [dailyCheckIns, setDailyCheckIns] = useState(bot.dailyCheckIns ?? true);
  useEffect(() => setDailyCheckIns(bot.dailyCheckIns ?? true), [bot.dailyCheckIns]);
  const [fleetManagement, setFleetManagement] = useState(bot.fleetManagement);
  useEffect(() => setFleetManagement(bot.fleetManagement), [bot.fleetManagement]);
  const briefUpdatesLab = useLab("brief_updates");
  const [replyMode, setReplyMode] = useState(bot.replyMode);
  useEffect(() => setReplyMode(bot.replyMode), [bot.replyMode]);
  const [conversationMode, setConversationMode] = useState(bot.conversationMode);
  useEffect(() => setConversationMode(bot.conversationMode), [bot.conversationMode]);
  // A setting this panel no longer offers still shows while the bot has it changed from the
  // default, so it can be put back. Decided once, so the row stays to undo a change.
  const changedNow = {
    readAloud: bot.autoSpeak || Boolean(bot.voiceId),
    dailyCheckIns: bot.dailyCheckIns === false,
    crossSpaceCommunication: bot.crossSpaceCommunication === false,
    fleetManagement: !bot.fleetManagement,
    tools: (bot.disabledBuiltinTools ?? []).length > 0,
    replyMode: bot.replyMode === "messages",
  };
  // Once shown, a row stays, so newer bot data can reveal one but never hide one mid-edit.
  const [changedBefore, setChangedBefore] = useState(changedNow);
  const changed = {
    readAloud: changedBefore.readAloud || changedNow.readAloud,
    dailyCheckIns: changedBefore.dailyCheckIns || changedNow.dailyCheckIns,
    crossSpaceCommunication:
      changedBefore.crossSpaceCommunication || changedNow.crossSpaceCommunication,
    fleetManagement: changedBefore.fleetManagement || changedNow.fleetManagement,
    tools: changedBefore.tools || changedNow.tools,
    replyMode: changedBefore.replyMode || changedNow.replyMode,
  };
  if (
    Object.entries(changed).some(([key, on]) => on !== changedBefore[key as keyof typeof changed])
  )
    setChangedBefore(changed);
  // The gear opens the bot's settings as a full page over the chat; the panel shows its activity.
  const [page, setPageState] = useState(false);
  const setPage = (open: boolean) => {
    setPageState(open);
    onFullPageChange?.(open);
  };
  useEffect(() => () => onFullPageChange?.(false), []);
  const settingsOpen = page;
  const [tab, setTab] = useState<ProfileTab>("general");
  const [sideTab, setSideTab] = useState<"activity" | "library">("activity");
  const [skillCreateRequest, setSkillCreateRequest] = useState(0);
  const [sharing, setSharing] = useState(false);
  useEffect(() => {
    if (!settingsOpen || !modelFocusPending.current) return;
    modelFocusPending.current = false;
    modelRef.current?.scrollIntoView?.({ block: "nearest" });
    modelRef.current?.querySelector<HTMLElement>('[id$="-model"]')?.focus();
  }, [settingsOpen, view, focusModel]);
  const [claimingEmail, setClaimingEmail] = useState(false);
  const [voiceId, setVoiceId] = useState(bot.voiceId ?? "");
  const [modelKey, setModelKey] = useState(botModelKey(bot));
  const [thinkingLevel, setThinkingLevel] = useState(bot.thinkingLevel ?? "");
  const [disabledBuiltinTools, setDisabledBuiltinTools] = useState<string[]>(
    bot.disabledBuiltinTools ?? [],
  );
  // The list on screen is updated before the save returns. This stays on the
  // last list the server accepted so a rejection can undo that preview.
  const persistedDisabledToolsRef = useRef(disabledBuiltinTools);
  const serverDisabledToolsRef = useRef(disabledBuiltinTools);
  const pendingSavesRef = useRef(0);
  useEffect(() => {
    const next = bot.disabledBuiltinTools ?? [];
    if (serverDisabledToolsRef.current === next) return;
    serverDisabledToolsRef.current = next;
    persistedDisabledToolsRef.current = next;
    if (pendingSavesRef.current === 0) setDisabledBuiltinTools(next);
  }, [bot.disabledBuiltinTools]);
  // Shared with the model and voice settings, so a revisit paints at once and refreshes behind.
  const queries = useSpaceQueries();
  const refresh = { refetchOnMount: "always" } as const;
  const voices = useQuery({ ...queries.voice.voices.queryOptions({ input: {} }), ...refresh }).data;
  const credentialsQuery = useQuery({ ...queries.models.credentials.queryOptions(), ...refresh });
  const catalogQuery = useQuery({ ...queries.models.list.queryOptions(), ...refresh });
  const meQuery = useQuery({ ...queries.me.queryOptions(), ...refresh });
  const credentials = credentialsQuery.data ?? NO_CREDENTIALS;
  const catalog = catalogQuery.data ?? NO_CATALOG;
  const me = meQuery.data ?? null;
  // A failed catalog load must not clear an existing thinkingLevel override on save.
  const modelMetaReady =
    credentialsQuery.data !== undefined &&
    catalogQuery.data !== undefined &&
    meQuery.data !== undefined;
  const [saving, setSaving] = useState(false);
  const [savedAdvanced, setSavedAdvanced] = useState(() => JSON.stringify(advancedValues(bot)));
  const advancedSnapshot = JSON.stringify([
    modelKey,
    thinkingLevel,
    computerMode,
    autoSpeak,
    voiceId,
  ]);
  const [error, setError] = useState<string | null>(null);
  const saveQueueRef = useRef(Promise.resolve());
  const executeSaveRef = useRef<
    (
      patchOverrides?: {
        name?: string;
        description?: string;
        color?: string;
        avatarSet?: BotAvatarSet;
        notifyOnFinish?: boolean;
        fleetManagement?: boolean;
        crossSpaceCommunication?: boolean;
        dailyCheckIns?: boolean;
        replyMode?: ReplyMode;
        disabledBuiltinTools?: string[];
        baseDisabledBuiltinTools?: string[];
      },
      revisions?: { color: number; avatarSet: number; notifyOnFinish: number },
    ) => Promise<void>
  >(async () => undefined);
  // The panel can open on a cached bot. When a newer copy arrives, every field not edited since
  // follows it, so a later save does not send the cached values back over it. A copy that is not
  // newer (a roster read from before a save) is ignored.
  const shownBotRef = useRef(bot);
  useEffect(() => {
    if (bot.updatedAt <= shownBotRef.current.updatedAt) return;
    shownBotRef.current = bot;
    if (name.trim() === savedNameRef.current.trim()) setName(bot.name);
    savedNameRef.current = bot.name;
    if (description.trim() === savedDescriptionRef.current) setDescription(bot.description);
    savedDescriptionRef.current = bot.description ?? "";
    const accepted = acceptedAutomatic.current;
    const nextNotify = bot.notifyOnFinish ?? true;
    if (color === accepted.color) setColor(bot.color);
    const nextAvatarSet = resolveBotAvatarSet(bot.avatarSet);
    if (avatarSet === accepted.avatarSet) setAvatarSet(nextAvatarSet);
    if (notifyOnFinish === accepted.notifyOnFinish) setNotifyOnFinish(nextNotify);
    acceptedAutomatic.current = {
      color: bot.color,
      avatarSet: nextAvatarSet,
      notifyOnFinish: nextNotify,
    };
    const saved = JSON.parse(savedAdvanced) as unknown[];
    const next = advancedValues(bot);
    if (modelKey === saved[0]) setModelKey(next[0]);
    if (thinkingLevel === saved[1]) setThinkingLevel(next[1]);
    if (computerMode === saved[2]) setComputerMode(next[2]);
    if (autoSpeak === saved[3]) setAutoSpeak(next[3]);
    if (voiceId === saved[4]) setVoiceId(next[4]);
    setSavedAdvanced(JSON.stringify(next));
  }, [bot]);

  const {
    selectedModel,
    shownKey,
    choices: modelChoices,
    thinkingLevels: thinkingOptions,
    defaultThinkingLevel,
    pickedModelKey,
    savedThinkingLevel,
  } = botModelState({
    credentials,
    catalog: catalog.map(localizeModelEntry),
    me,
    modelKey,
  });
  const lockedModel = useMemberLimits().model;
  const lockedModelLabel = lockedModel
    ? (catalog
        .map(localizeModelEntry)
        .find(
          (entry) => entry.provider === lockedModel.provider && entry.id === lockedModel.modelId,
        )?.label ?? lockedModel.modelId)
    : undefined;

  async function executeSave(
    patchOverrides?: {
      name?: string;
      description?: string;
      color?: string;
      avatarSet?: BotAvatarSet;
      notifyOnFinish?: boolean;
      fleetManagement?: boolean;
      crossSpaceCommunication?: boolean;
      dailyCheckIns?: boolean;
      replyMode?: ReplyMode;
      conversationMode?: ConversationMode;
      disabledBuiltinTools?: string[];
      baseDisabledBuiltinTools?: string[];
    },
    revisions?: { color: number; avatarSet: number; notifyOnFinish: number },
  ) {
    try {
      setSaving(true);
      setError(null);
      if (patchOverrides?.crossSpaceCommunication !== undefined) {
        await onSave({ crossSpaceCommunication: patchOverrides.crossSpaceCommunication });
        return;
      }
      if (patchOverrides?.dailyCheckIns !== undefined) {
        await onSave({ dailyCheckIns: patchOverrides.dailyCheckIns });
        return;
      }
      if (patchOverrides?.fleetManagement !== undefined) {
        await onSave({ fleetManagement: patchOverrides.fleetManagement });
        return;
      }
      if (patchOverrides?.replyMode !== undefined) {
        await onSave({ replyMode: patchOverrides.replyMode });
        return;
      }
      if (patchOverrides?.conversationMode !== undefined) {
        await onSave({ conversationMode: patchOverrides.conversationMode });
        return;
      }
      const selected = selectedModel;
      const nextName = (patchOverrides?.name !== undefined ? patchOverrides.name : name).trim();
      const nextDescription = (
        patchOverrides?.description !== undefined ? patchOverrides.description : description
      ).trim();
      const nextColor = patchOverrides?.color !== undefined ? patchOverrides.color : color;
      const nextAvatarSet = patchOverrides?.avatarSet ?? avatarSet;
      const nextNotify =
        patchOverrides?.notifyOnFinish !== undefined
          ? patchOverrides.notifyOnFinish
          : notifyOnFinish;

      if (nextName) setName(nextName);
      setDescription(nextDescription);
      const patch = {
        ...(nextName && nextName !== savedNameRef.current.trim() ? { name: nextName } : {}),
        // Keep untouched profile fields off the wire.
        ...botProfilePatch(savedDescriptionRef.current, nextDescription),
        // Unchanged color stays off the wire so a legacy named value cannot fail a name save.
        ...(nextColor !== acceptedAutomatic.current.color ? { color: nextColor } : {}),
        ...(patchOverrides?.avatarSet !== undefined ||
        nextAvatarSet !== acceptedAutomatic.current.avatarSet
          ? { avatarSet: nextAvatarSet }
          : {}),
        notifyOnFinish: nextNotify,
        computerMode,
        autoSpeak,
        voiceId: voiceId || null,
        // A model the Space locks is not the bot's to change.
        ...(lockedModel
          ? {}
          : {
              modelProvider: selected?.provider ?? null,
              modelId: selected?.modelId ?? null,
              modelCredentialId: selected?.credentialId ?? null,
              ...(modelMetaReady &&
              (thinkingOptions.length > 0 ||
                (selected?.provider ?? null) !== bot.modelProvider ||
                (selected?.modelId ?? null) !== bot.modelId ||
                (selected?.credentialId ?? null) !== (bot.modelCredentialId ?? null))
                ? {
                    thinkingLevel: thinkingOptions.length
                      ? ((thinkingLevel || null) as ThinkingLevel | null)
                      : null,
                  }
                : {}),
            }),
      };
      const requestedTools = patchOverrides?.disabledBuiltinTools;
      const baseTools = patchOverrides?.baseDisabledBuiltinTools ?? [];
      // Preserve this edit's additions/removals against any refreshed server list.
      // Retry if a refresh arrives while the request is in flight.
      for (;;) {
        const serverTools = serverDisabledToolsRef.current;
        const nextTools =
          requestedTools === undefined
            ? undefined
            : [
                ...persistedDisabledToolsRef.current.filter(
                  (name) => !baseTools.includes(name) || requestedTools.includes(name),
                ),
                ...requestedTools.filter(
                  (name) =>
                    !baseTools.includes(name) && !persistedDisabledToolsRef.current.includes(name),
                ),
              ];
        // Unrelated saves omit the list, preserving changes from other sessions.
        await onSave({
          ...patch,
          ...(nextTools !== undefined ? { disabledBuiltinTools: nextTools } : {}),
        });
        if (nextTools === undefined) break;
        if (
          serverTools !== serverDisabledToolsRef.current &&
          !sameStringList(nextTools, serverDisabledToolsRef.current)
        )
          continue;
        persistedDisabledToolsRef.current = nextTools;
        break;
      }
      acceptedAutomatic.current = {
        color: nextColor,
        avatarSet: nextAvatarSet,
        notifyOnFinish: nextNotify,
      };
      if (nextName) savedNameRef.current = nextName;
      savedDescriptionRef.current = nextDescription;
      setSavedAdvanced(JSON.stringify([modelKey, thinkingLevel, computerMode, autoSpeak, voiceId]));
    } catch (err) {
      if (
        patchOverrides?.color !== undefined &&
        revisions?.color === automaticRevision.current.color
      )
        setColor(acceptedAutomatic.current.color);
      if (
        patchOverrides?.avatarSet !== undefined &&
        revisions?.avatarSet === automaticRevision.current.avatarSet
      )
        setAvatarSet(acceptedAutomatic.current.avatarSet);
      if (
        patchOverrides?.notifyOnFinish !== undefined &&
        revisions?.notifyOnFinish === automaticRevision.current.notifyOnFinish
      )
        setNotifyOnFinish(acceptedAutomatic.current.notifyOnFinish);
      if (patchOverrides?.crossSpaceCommunication !== undefined)
        setCrossSpaceCommunication(!patchOverrides.crossSpaceCommunication);
      if (patchOverrides?.dailyCheckIns !== undefined)
        setDailyCheckIns(!patchOverrides.dailyCheckIns);
      if (patchOverrides?.fleetManagement !== undefined)
        setFleetManagement(!patchOverrides.fleetManagement);
      if (patchOverrides?.replyMode !== undefined)
        setReplyMode(patchOverrides.replyMode === "messages" ? "chat" : "messages");
      if (patchOverrides?.conversationMode !== undefined)
        setConversationMode(patchOverrides.conversationMode === "private" ? "shared" : "private");
      // A refused model, computer or voice change goes back to what the server still holds.
      if (!patchOverrides) {
        const saved = JSON.parse(savedAdvanced) as ReturnType<typeof advancedValues>;
        setModelKey(saved[0]);
        setThinkingLevel(saved[1]);
        setComputerMode(saved[2]);
        setAutoSpeak(saved[3]);
        setVoiceId(saved[4]);
      }
      setError(errorText(err, t`Could not save`));
    } finally {
      pendingSavesRef.current -= 1;
      if (pendingSavesRef.current === 0) {
        setDisabledBuiltinTools([...persistedDisabledToolsRef.current]);
      }
      setSaving(pendingSavesRef.current > 0);
    }
  }
  executeSaveRef.current = executeSave;

  function disableBuiltinTool(raw: string) {
    const name = raw.trim();
    if (!name) return;
    if (!isBuiltinToolName(name)) return;
    setError(null);
    if (disabledBuiltinTools.includes(name)) return;
    const next = [...disabledBuiltinTools, name];
    setDisabledBuiltinTools(next);
    void enqueueSave({ disabledBuiltinTools: next });
  }

  function enqueueSave(patchOverrides?: {
    name?: string;
    description?: string;
    color?: string;
    avatarSet?: BotAvatarSet;
    notifyOnFinish?: boolean;
    fleetManagement?: boolean;
    crossSpaceCommunication?: boolean;
    dailyCheckIns?: boolean;
    replyMode?: ReplyMode;
    conversationMode?: ConversationMode;
    disabledBuiltinTools?: string[];
  }) {
    // Serialize full-object auto-saves so an older in-flight request cannot
    // finish after a newer one and clobber fields. Always call through a ref so
    // queued work reads the latest field values, not a stale render closure.
    pendingSavesRef.current += 1;
    if (patchOverrides?.color !== undefined) automaticRevision.current.color += 1;
    if (patchOverrides?.avatarSet !== undefined) automaticRevision.current.avatarSet += 1;
    if (patchOverrides?.notifyOnFinish !== undefined) automaticRevision.current.notifyOnFinish += 1;
    const revisions = { ...automaticRevision.current };
    const queuedPatch =
      patchOverrides?.disabledBuiltinTools === undefined
        ? patchOverrides
        : {
            ...patchOverrides,
            baseDisabledBuiltinTools: [...persistedDisabledToolsRef.current],
          };
    saveQueueRef.current = saveQueueRef.current
      .catch(() => undefined)
      .then(() => executeSaveRef.current(queuedPatch, revisions));
    return saveQueueRef.current;
  }

  // The model, thinking level, computer and voice save as soon as one of them changes.
  useEffect(() => {
    if (advancedSnapshot !== savedAdvanced) void enqueueSave();
  }, [advancedSnapshot]);

  const email = useQuery(queries.bots.emailAddress.queryOptions({ input: { botId: bot.id } })).data;
  const canGenerateAvatar = useQuery(queries.botAvatars.generation.queryOptions()).data?.available;
  const askForPictures = () => {
    offerComposerText(
      composerDraftKey({ botId: bot.id }),
      t`Make four options for your profile picture, all at once, and show them to me. Base them on what you do. When I pick one, set it as your picture.`,
    );
    onClose?.();
  };
  const routineCount = routines?.routines.length ?? 0;
  const headerButtons = (
    <Button variant="floating" size="icon-lg" aria-label={t`Close panel`} onClick={onClose}>
      <X className="size-4.5" strokeWidth={1.75} />
    </Button>
  );

  return (
    <div data-testid="bot-settings">
      {view !== "settings" ? (
        <PanelHeader>
          <Button
            variant="floating"
            size="icon-lg"
            aria-label={t`Back`}
            onClick={() => onViewChange?.("settings")}
          >
            <ChevronLeft className="size-4.5 rtl:rotate-180" strokeWidth={1.75} />
          </Button>
          <div className="text-body-lg font-medium text-foreground">
            {view === "routines" ? <Trans>Routines</Trans> : <Trans>Pages</Trans>}
          </div>
          {headerButtons}
        </PanelHeader>
      ) : null}
      {view === "routines" && routines ? <RoutineList {...routines} /> : null}
      {view === "pages" ? <PagesList botId={bot.id} /> : null}
      {/* Stays mounted so drafts and the open sections survive a visit to a whole list. */}
      <div hidden={view !== "settings"}>
        {/* Both stay mounted so drafts and open sections survive switching between them. */}
        <div hidden={!page} data-testid="bot-settings-page">
          <div
            data-testid="bot-profile-banner"
            className="relative -mx-5 h-28 bg-gradient-to-br from-muted via-muted/70 to-muted/30 md:h-36"
          >
            <div className="absolute end-4 top-3 flex items-center gap-2">
              {bot.canChangeConversationMode || conversationMode === "private" ? (
                <span className="flex h-9 items-center gap-1.5 rounded-full border border-border bg-background px-3.5 text-body text-foreground">
                  {conversationMode === "private" ? (
                    <Lock aria-hidden="true" className="size-4" strokeWidth={1.75} />
                  ) : (
                    <Users aria-hidden="true" className="size-4" strokeWidth={1.75} />
                  )}
                  {conversationMode === "private" ? <Trans>Private</Trans> : <Trans>Shared</Trans>}
                </span>
              ) : null}
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button variant="floating" size="icon-lg" aria-label={t`More actions`} />}
                >
                  <MoreHorizontal className="size-4.5" strokeWidth={1.75} />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  {email && !email.address && !claimingEmail ? (
                    <DropdownMenuItem onClick={() => setClaimingEmail(true)}>
                      <Trans>Get an email address</Trans>
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem
                    onClick={() => {
                      setError(null);
                      onExport().catch((err: unknown) => setError(errorText(err)));
                    }}
                  >
                    <Trans>Export</Trans>
                  </DropdownMenuItem>
                  {me?.templateSharingEnabled && bot.ownerId === me.userId ? (
                    <DropdownMenuItem onClick={() => setSharing(true)}>
                      <Trans>Share as template</Trans>
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem variant="destructive" onClick={onClear}>
                    <Trans>Clear conversation</Trans>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                variant="floating"
                size="icon-lg"
                aria-label={t`Close bot settings`}
                onClick={() => setPage(false)}
              >
                <X className="size-4.5" strokeWidth={1.75} />
              </Button>
            </div>
          </div>
          <div className="mx-auto w-full max-w-[920px] md:px-4">
            <div data-testid="bot-profile-header" className="flex flex-col items-start pb-2">
              <div className="-mt-11 flex pb-3 md:-mt-12">
                <AvatarStudioPopover
                  value={color}
                  identity={bot.id}
                  status={bot.status}
                  size={84}
                  onGenerate={canGenerateAvatar ? askForPictures : undefined}
                  avatarSet={avatarSet}
                  onChange={(newColor, nextAvatarSet) => {
                    setColor(newColor);
                    if (nextAvatarSet !== undefined) setAvatarSet(nextAvatarSet);
                    void enqueueSave({
                      color: newColor,
                      ...(nextAvatarSet !== undefined ? { avatarSet: nextAvatarSet } : {}),
                    });
                  }}
                />
              </div>
              <InlineProfileField
                label={t`Name`}
                editLabel={t`Edit name`}
                value={name}
                maxLength={BOT_NAME_MAX_LENGTH}
                className="-ms-2 text-heading1 font-semibold md:text-heading1"
                onCommit={(value) => {
                  if (!value.trim()) return;
                  setName(value.trim());
                  void enqueueSave({ name: value });
                }}
              />
              <DescriptionLine
                id={`${ids}-description`}
                value={description}
                onChange={setDescription}
                onCommit={() => void enqueueSave()}
              />
              <div
                data-testid="bot-privacy"
                className="mt-2 flex items-center gap-1.5 text-body text-muted-foreground"
              >
                {conversationMode === "private" ? (
                  <>
                    <Lock aria-hidden="true" className="size-4" strokeWidth={1.75} />
                    <Trans>Private to each person</Trans>
                  </>
                ) : (
                  <>
                    <Users aria-hidden="true" className="size-4" strokeWidth={1.75} />
                    <Trans>Shared with your team</Trans>
                  </>
                )}
              </div>
              {email && (email.address || claimingEmail) ? (
                <div data-testid="bot-email" className="mt-3 w-full max-w-sm text-left">
                  <BotEmailAddressField
                    bot={{ id: bot.id, name }}
                    domain={email.domain}
                    address={email.address}
                  />
                </div>
              ) : null}
            </div>
            <div role="tablist" aria-label={t`Bot settings`} className="mt-4 mb-6 flex gap-1">
              <ProfileTabButton selected={tab === "general"} onSelect={() => setTab("general")}>
                <Trans>General</Trans>
              </ProfileTabButton>
              <ProfileTabButton selected={tab === "knowledge"} onSelect={() => setTab("knowledge")}>
                <Trans>Knowledge</Trans>
              </ProfileTabButton>
            </div>
            <div role="tabpanel" hidden={tab !== "general"} className="space-y-8">
              {onOpenIntegrations || onOpenVault ? (
                <section className="space-y-6" data-testid="bot-profile-access">
                  {onOpenIntegrations ? (
                    <ProfileLinkCard
                      label={<Trans>Bot's connectors</Trans>}
                      title={<Trans>Connectors</Trans>}
                      detail={<Trans>Connect an app this bot can use</Trans>}
                      onClick={onOpenIntegrations}
                    />
                  ) : null}
                  {onOpenVault ? (
                    <ProfileLinkCard
                      label={<Trans>Bot's Vault</Trans>}
                      title={<Trans>Vault logins</Trans>}
                      detail={<Trans>Save a username and password</Trans>}
                      onClick={onOpenVault}
                    />
                  ) : null}
                </section>
              ) : null}
              <div data-testid="bot-settings-advanced" className="space-y-3">
                <SectionHeading variant="label">
                  <Trans>Settings</Trans>
                </SectionHeading>
                <div id={`${ids}-settings`} className="space-y-6">
                  <SettingsCard>
                    <ModelRow
                      ids={ids}
                      containerRef={modelRef}
                      locked={lockedModelLabel}
                      choices={modelChoices}
                      value={shownKey}
                      onModelChange={(key) => {
                        const picked = pickedModelKey(key);
                        if (picked === undefined) return;
                        setModelKey(picked);
                        setThinkingLevel("");
                      }}
                      thinkingOptions={thinkingOptions}
                      thinkingLevel={(thinkingLevel || defaultThinkingLevel) as ThinkingLevel}
                      onThinkingLevelChange={(level) =>
                        setThinkingLevel(savedThinkingLevel(level as ThinkingLevel) ?? "")
                      }
                    />
                    <SwitchRow
                      id={`${ids}-notify-finish`}
                      label={<Trans>Notifications</Trans>}
                      checked={notifyOnFinish}
                      onChange={(checked) => {
                        setNotifyOnFinish(checked);
                        void enqueueSave({ notifyOnFinish: checked });
                      }}
                    />
                    <SwitchRow
                      id={`${ids}-own-computer`}
                      label={<Trans>Own computer</Trans>}
                      checked={computerMode === "dedicated"}
                      disabled={saving}
                      onChange={(checked) => setComputerMode(checked ? "dedicated" : "team")}
                    />
                    {/* Read only once the settings are open: listing versions reads object storage. */}
                    {settingsOpen ? <ComputerHomeVersions botId={bot.id} /> : null}
                    {settingsOpen ? <BrowserRoutingSetting key={bot.id} botId={bot.id} /> : null}
                    {changed.readAloud ? (
                      <SwitchRow
                        id={`${ids}-auto-speak`}
                        label={<Trans>Read replies aloud</Trans>}
                        checked={autoSpeak}
                        onChange={setAutoSpeak}
                      />
                    ) : null}
                    {changed.readAloud && voices?.length ? (
                      <VoiceRow
                        ids={ids}
                        voices={voices}
                        voiceId={voiceId}
                        onVoiceIdChange={setVoiceId}
                      />
                    ) : null}
                    {changed.dailyCheckIns ? (
                      <SwitchRow
                        id={`${ids}-daily-check-ins`}
                        label={<Trans>Daily check-ins on unfinished work</Trans>}
                        checked={dailyCheckIns}
                        disabled={saving}
                        onChange={(checked) => {
                          setDailyCheckIns(checked);
                          void enqueueSave({ dailyCheckIns: checked });
                        }}
                      />
                    ) : null}
                    {changed.crossSpaceCommunication ? (
                      <SwitchRow
                        id={`${ids}-cross-space`}
                        label={<Trans>Allow cross-space bot communication</Trans>}
                        checked={crossSpaceCommunication}
                        disabled={saving}
                        onChange={(checked) => {
                          setCrossSpaceCommunication(checked);
                          void enqueueSave({ crossSpaceCommunication: checked });
                        }}
                      />
                    ) : null}
                    {changed.fleetManagement ? (
                      <SwitchRow
                        id={`${ids}-fleet-management`}
                        label={<Trans>Manage other bots</Trans>}
                        checked={fleetManagement}
                        disabled={saving}
                        onChange={(checked) => {
                          setFleetManagement(checked);
                          void enqueueSave({ fleetManagement: checked });
                        }}
                      />
                    ) : null}
                    {changed.replyMode || briefUpdatesLab ? (
                      <SwitchRow
                        id={`${ids}-brief-updates`}
                        label={<Trans>Reply in short texts</Trans>}
                        checked={replyMode === "messages"}
                        disabled={saving}
                        onChange={(checked) => {
                          const next = checked ? "messages" : "chat";
                          setReplyMode(next);
                          void enqueueSave({ replyMode: next });
                        }}
                      />
                    ) : null}
                    {/* Only someone who can switch it sees a shared bot's choice; a private bot always says so. */}
                    {bot.canChangeConversationMode || conversationMode === "private" ? (
                      <ConversationModeRow
                        ids={ids}
                        mode={conversationMode}
                        disabled={saving || !bot.canChangeConversationMode}
                        onModeChange={(next) => {
                          setConversationMode(next);
                          void enqueueSave({ conversationMode: next });
                        }}
                      />
                    ) : null}
                  </SettingsCard>
                  <InstructionSettings key={bot.id} bot={bot} />
                  {changed.tools ? (
                    <ToolsGroup
                      ids={ids}
                      disabledBuiltinTools={disabledBuiltinTools}
                      onDisable={disableBuiltinTool}
                      onEnable={(toolName) => {
                        const next = disabledBuiltinTools.filter((entry) => entry !== toolName);
                        setDisabledBuiltinTools(next);
                        void enqueueSave({ disabledBuiltinTools: next });
                      }}
                    />
                  ) : null}
                </div>
              </div>
            </div>
            <div role="tabpanel" hidden={tab !== "knowledge"} className="space-y-8">
              <section data-testid="bot-profile-skills">
                <div className="mb-3 flex min-h-8 items-center justify-between">
                  <SectionHeading variant="label" className="text-body text-muted-foreground">
                    <Trans>Skills</Trans>
                  </SectionHeading>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="sm"
                          data-testid="bot-skills-add"
                          className="text-body text-foreground"
                        />
                      }
                    >
                      <Trans>Add</Trans>
                      <ChevronDown aria-hidden="true" className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56">
                      <DropdownMenuItem
                        onClick={() => {
                          offerComposerText(
                            composerDraftKey({ botId: bot.id }),
                            t`Help me create a new skill for `,
                          );
                          onClose?.();
                        }}
                      >
                        <Trans>Create in chat</Trans>
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setSkillCreateRequest((count) => count + 1)}>
                        <Trans>Write manually</Trans>
                      </DropdownMenuItem>
                      {onOpenSkills ? (
                        <DropdownMenuItem onClick={onOpenSkills}>
                          <Trans>Browse skills</Trans>
                        </DropdownMenuItem>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                {tab === "knowledge" ? (
                  <ErrorBoundary fallback={<SectionLoadFailed />}>
                    <Suspense fallback={null}>
                      <AgentSkills
                        ownerName={name}
                        hideCreateButton
                        createRequest={skillCreateRequest}
                      />
                    </Suspense>
                  </ErrorBoundary>
                ) : null}
              </section>
              <ErrorBoundary fallback={<SectionLoadFailed />}>
                <Suspense fallback={null}>
                  <KnowledgeSection
                    botId={bot.id}
                    privateChats={bot.conversationMode === "private"}
                    canEditBotMemory={
                      Boolean(bot.canChangeConversationMode) || bot.conversationMode !== "private"
                    }
                  />
                </Suspense>
              </ErrorBoundary>
            </div>
          </div>
        </div>
        <div hidden={page}>
          <PanelHeader>
            <Button
              variant="floating"
              size="icon-lg"
              aria-label={t`Bot settings`}
              data-testid="bot-settings-open"
              onClick={() => setPage(true)}
            >
              <Settings className="size-4.5" strokeWidth={1.75} />
            </Button>
            <div className="flex items-center gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button variant="floating" size="icon-lg" aria-label={t`More actions`} />}
                >
                  <MoreHorizontal className="size-4.5" strokeWidth={1.75} />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  {email && !email.address && !claimingEmail ? (
                    <DropdownMenuItem onClick={() => setClaimingEmail(true)}>
                      <Trans>Get an email address</Trans>
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem
                    onClick={() => {
                      setError(null);
                      onExport().catch((err: unknown) => setError(errorText(err)));
                    }}
                  >
                    <Trans>Export</Trans>
                  </DropdownMenuItem>
                  {me?.templateSharingEnabled && bot.ownerId === me.userId ? (
                    <DropdownMenuItem onClick={() => setSharing(true)}>
                      <Trans>Share as template</Trans>
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem variant="destructive" onClick={onClear}>
                    <Trans>Clear conversation</Trans>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {headerButtons}
            </div>
          </PanelHeader>
          <div
            data-testid="bot-profile-header"
            className="flex flex-col items-center pb-4 text-center"
          >
            <div className="flex justify-center pb-3">
              <AvatarStudioPopover
                value={color}
                identity={bot.id}
                status={bot.status}
                size={76}
                onGenerate={canGenerateAvatar ? askForPictures : undefined}
                avatarSet={avatarSet}
                onChange={(newColor, nextAvatarSet) => {
                  setColor(newColor);
                  if (nextAvatarSet !== undefined) setAvatarSet(nextAvatarSet);
                  void enqueueSave({
                    color: newColor,
                    ...(nextAvatarSet !== undefined ? { avatarSet: nextAvatarSet } : {}),
                  });
                }}
              />
            </div>
            <InlineProfileField
              label={t`Name`}
              editLabel={t`Edit name`}
              value={name}
              maxLength={BOT_NAME_MAX_LENGTH}
              className="text-heading3 font-medium md:text-heading3"
              onCommit={(value) => {
                if (!value.trim()) return;
                setName(value.trim());
                void enqueueSave({ name: value });
              }}
            />
          </div>
          <div role="tablist" aria-label={t`Bot panel`} className="mb-5 flex justify-center gap-1">
            <ProfileTabButton
              selected={sideTab === "activity"}
              onSelect={() => setSideTab("activity")}
            >
              <Trans>Activity</Trans>
            </ProfileTabButton>
            <ProfileTabButton
              selected={sideTab === "library"}
              onSelect={() => setSideTab("library")}
            >
              <Trans>Library</Trans>
            </ProfileTabButton>
          </div>
          <div role="tabpanel" hidden={sideTab !== "activity"} className="space-y-6">
            {routines ? (
              <PanelSection
                label={
                  routineCount > ROUTINE_PREVIEW_COUNT ? (
                    <button
                      type="button"
                      onClick={() => onViewChange?.("routines")}
                      className="flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Trans>Routines</Trans>
                      <ChevronRight aria-hidden="true" className="size-3.5 rtl:rotate-180" />
                    </button>
                  ) : (
                    <Trans>Routines</Trans>
                  )
                }
                action={
                  routineCount > 0 ? (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      data-testid="routine-create-button"
                      aria-label={t`Create routine`}
                      onClick={routines.onCreate}
                    >
                      <Plus className="size-4" />
                    </Button>
                  ) : null
                }
              >
                <div className="rounded-xl border border-border px-1.5 py-1">
                  <RoutineList {...routines} preview />
                </div>
              </PanelSection>
            ) : null}
            {computer ? (
              <PanelSection label={<Trans>Computer</Trans>}>{computer}</PanelSection>
            ) : null}
            {voices?.length ? (
              <PanelSection label={<Trans>Voice chat</Trans>}>
                <div className="rounded-xl border border-border px-4">
                  <VoiceRow
                    ids={ids}
                    voices={voices}
                    voiceId={voiceId}
                    onVoiceIdChange={setVoiceId}
                  />
                </div>
              </PanelSection>
            ) : null}
          </div>
          <div role="tabpanel" hidden={sideTab !== "library"} className="space-y-6">
            <PagesList botId={bot.id} preview={{ onOpenAll: () => onViewChange?.("pages") }} />
            <ErrorBoundary fallback={<SectionLoadFailed />}>
              <Suspense fallback={null}>
                <ScratchpadSection botId={bot.id} conversationMode={bot.conversationMode} />
              </Suspense>
            </ErrorBoundary>
            <MemorySuggestionsSection key={bot.id} botId={bot.id} />
          </div>
        </div>
        {error ? <p className="mt-2 text-body-sm text-destructive">{error}</p> : null}
      </div>

      {sharing ? (
        <Suspense fallback={null}>
          <ShareBotTemplateDialog botId={bot.id} onClose={() => setSharing(false)} />
        </Suspense>
      ) : null}
    </div>
  );
}

const NO_CREDENTIALS: never[] = [];
const NO_CATALOG: ModelCatalogEntry[] = [];

function sameStringList(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

function InlineProfileField({
  label,
  editLabel,
  value,
  maxLength,
  className,
  onCommit,
}: {
  label: string;
  editLabel: string;
  value: string;
  maxLength: number;
  className: string;
  onCommit: (value: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const cancelled = useRef(false);
  function commit() {
    if (cancelled.current) return;
    setEditing(false);
    if (draft.trim() !== value.trim()) onCommit(draft);
  }
  return editing ? (
    <Input
      autoFocus
      aria-label={label}
      value={draft}
      maxLength={maxLength}
      className={`h-auto border-transparent bg-transparent px-2 py-0 shadow-none ${className}`}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) {
          if (event.key === "Escape") event.stopPropagation();
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        }
        if (event.key === "Escape") {
          cancelled.current = true;
          setEditing(false);
        }
      }}
    />
  ) : (
    <button
      type="button"
      aria-label={editLabel}
      className={`min-w-0 max-w-full cursor-text break-words rounded px-2 text-start outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring ${className}`}
      onClick={() => {
        cancelled.current = false;
        setDraft(value);
        setEditing(true);
      }}
    >
      {value}
    </button>
  );
}

/** The one-line description under the name: shown as text, edited in place, saved on blur. */
function DescriptionLine({
  id,
  value,
  onChange,
  onCommit,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onCommit: () => void;
}) {
  const { t } = useLingui();
  const [editing, setEditing] = useState(false);
  const before = useRef(value);
  const className = "-ms-2 mt-1 text-body-lg text-muted-foreground md:text-body-lg";
  return editing ? (
    <Textarea
      id={id}
      autoFocus
      aria-label={t`Description`}
      value={value}
      maxLength={BOT_DESCRIPTION_MAX_LENGTH}
      placeholder={t`Add a one-line description`}
      rows={1}
      className={`min-h-0 w-full resize-none rounded-md border-transparent bg-transparent px-2 py-0 shadow-none field-sizing-content ${className}`}
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => {
        setEditing(false);
        onCommit();
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          event.currentTarget.blur();
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onChange(before.current);
          setEditing(false);
        }
      }}
    />
  ) : (
    <button
      type="button"
      aria-label={t`Edit description`}
      className={`line-clamp-2 min-w-0 max-w-full cursor-text break-words rounded px-2 text-start outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring ${className}`}
      onClick={() => {
        before.current = value;
        setEditing(true);
      }}
    >
      {value.trim() || t`Add a one-line description`}
    </button>
  );
}

function ProfileTabButton({
  selected,
  onSelect,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onSelect}
      className={`h-9 rounded-full px-3.5 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring ${selected ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}
    >
      {children}
    </button>
  );
}

/** A section of the settings page that opens where its items are managed. */
function ProfileLinkCard({
  label,
  title,
  detail,
  onClick,
}: {
  label: ReactNode;
  title: ReactNode;
  detail: ReactNode;
  onClick: () => void;
}) {
  return (
    <div>
      <SectionHeading variant="label" className="mb-2">
        {label}
      </SectionHeading>
      <div className="flex items-center gap-3 rounded-xl border border-border px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-body text-foreground">{title}</div>
          <div className="text-body-sm text-muted-foreground">{detail}</div>
        </div>
        <Button variant="secondary" size="sm" className="rounded-full" onClick={onClick}>
          <Trans>Add</Trans>
        </Button>
      </div>
    </div>
  );
}
