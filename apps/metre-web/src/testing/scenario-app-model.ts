// Projects a loaded §5.3 scenario (`scenario-loader.ts`'s `ScenarioSnapshot`)
// into a deterministic, top-level application snapshot a preview/capture
// harness can render directly: the session list, selection, connection
// state, and chat timeline every scenario needs, plus the one per-scenario
// UI slot that scenario exercises (the other fourteen stay `null`).
//
// Consumes only the already-merged `./scenario-loader.ts` and
// `./scenarios.ts` -- defines no new fixture data and no new clock.
//
// Pure TS module: no DOM, no gateway access, no `window`/`document` reads,
// no `Date.now()`/`Math.random()`. Every value is derived deterministically
// from the loaded scenario's own fixture content, so calling this twice for
// the same scenario id/options always yields a deep-equal result.

import type { ScenarioSnapshot } from "./scenario-loader.js";
import type { ScenarioFixture, ScenarioId } from "./scenarios.js";
import { FROZEN_TIME_MS, frozenTimeOffsetMs } from "./frozen-clock.js";

/** One row in the always-present session list every scenario snapshot carries. */
export interface AppSessionSummary {
  readonly key: string;
  readonly labelZh: string;
  readonly statusZh: string;
  /** The all-sessions fixture supplies its own display label per row. */
  readonly usageLabelZh?: string;
}

export type AppConnectionState = "online" | "offline" | "reconnecting";

/** One entry in the always-present chat timeline every scenario snapshot carries. */
export interface AppTurnItem {
  readonly id: string;
  readonly kind: "message" | "user-message" | "thinking" | "tool-call" | "command-output" | "session-divider";
  readonly atMs: number;
  readonly summaryZh: string;
}

/** `mw-home-recap`: the 52px recap bar's collapsed/expanded models plus the stage it must never cover. */
export interface RecapBarModel {
  readonly collapsedHeightPx: number;
  readonly collapsedLabelZh: string;
  readonly expandedLabelZh: string;
  readonly emptyStateHintZh: string;
  readonly stageMinHeightPx: number;
  readonly stageOverlapPx: number;
}

/** `mw-tempo-chip`: the bottom-bar tempo chip's three states plus its thinking-tier popover. */
export interface TempoChipModel {
  readonly quietLabelZh: string;
  readonly hoverLabelZh: string;
  readonly expandedLabelZh: string;
  readonly expandedDetailZh: string;
  readonly popoverAnchorLabelZh: string;
  readonly thinkingSlotLabelZh: string;
  readonly arrowLeftEdgeGreaterThanTextRightEdge: boolean;
  readonly clipPx: number;
}

/** `mw-engine-menu-esc`: the engine menu's open/closed states and the Esc focus contract. */
export interface EngineMenuModel {
  readonly itemsZh: readonly string[];
  readonly open: boolean;
  readonly focusReturnsToLabelZh: string;
  readonly rewarmDelayMs: number;
}

/** `mw-split-board` (open) and `mw-engine-menu-esc` (closed): the summary workbench's docked/floating state. */
export interface WorkbenchModel {
  readonly open: boolean;
  readonly mainDialogTitleZh: string;
  readonly dockedLabelZh: string;
  readonly floatingLabelZh: string;
  readonly navToggleLabelZh: string;
  readonly navToggleHittable: boolean;
  readonly usesRealData: boolean;
  readonly usesPlaceholderImage: boolean;
  /** Deterministic tab labels for the open workbench; empty when closed. */
  readonly tabsZh: readonly string[];
}

/** `mw-approval-queue`: the approval modal's main/queued cards plus the permission tray. */
export interface ApprovalQueueModel {
  readonly mainCardTitleZh: string;
  readonly mainCardBodyZh: string;
  readonly queuedCardTitlesZh: readonly string[];
  readonly childSessionBadgeLabelZh: string;
  readonly permissionTrayLabelZh: string;
  readonly pixelPerfectCenter: boolean;
  readonly buttonOverlapPx: number;
}

/** `mw-ask-user`: the three ask_user input shapes plus the deferred-answer state. */
export interface AskUserModel {
  readonly singleChoiceQuestionZh: string;
  readonly singleChoiceOptionsZh: readonly string[];
  readonly multiChoiceQuestionZh: string;
  readonly multiChoiceOptionsZh: readonly string[];
  readonly freeTextPlaceholderZh: string;
  readonly answerLaterLabelZh: string;
  readonly skipLabelZh: string;
}

/** `mw-ensemble-all`: the all-sessions board's columns and its > 12-row expanded list. */
export interface EnsembleModel {
  readonly columnsZh: readonly string[];
  readonly rowCount: number;
  readonly columnAlignmentStable: boolean;
}

/** `mw-side-by-side`: the two-column streaming completion plus its keep-one-side action bar. */
export interface CompareModel {
  readonly leftColumnLabelZh: string;
  readonly rightColumnLabelZh: string;
  readonly keepThisSideLabelZh: string;
  readonly keepNeitherLabelZh: string;
  readonly completionStateZh: string;
}

/** `mw-diff-panel`: the file tree plus unified-diff hunks for the review panel. */
export interface DiffModel {
  readonly fileCount: number;
  readonly fileTreeStatusesZh: readonly string[];
  readonly hunkCount: number;
}

/** `mw-offline-recover`: the offline banner, write-lock, and last-online timestamp. */
export interface OfflineModel {
  readonly bannerLabelZh: string;
  readonly voiceHintZh: string;
  readonly writeButtonDisabled: boolean;
  readonly writeButtonLabelZh: string;
  readonly lastOnlineAtMs: number;
}

/** `mw-lock-curtain`: the lock screen, password prompt, and cooldown hint. */
export interface LockCurtainModel {
  readonly curtainTitleZh: string;
  readonly passwordPlaceholderZh: string;
  readonly cooldownHintZh: string;
  readonly cooldownRemainingSeconds: number;
}

/**
 * The top-level application snapshot a given §5.3 scenario projects to.
 * `sessions`/`selectedKey`/`connectionState`/`turnItems` are populated for
 * every scenario (every scenario's app has a session list and a timeline);
 * exactly one of the named UI slots below is non-`null` for the scenario it
 * belongs to -- except `workbench`, which both `mw-split-board` (open) and
 * `mw-engine-menu-esc` (closed) populate.
 */
export interface ScenarioAppSnapshot {
  readonly sessions: readonly AppSessionSummary[];
  readonly selectedKey: string;
  readonly connectionState: AppConnectionState;
  readonly turnItems: readonly AppTurnItem[];
  readonly recapBar: RecapBarModel | null;
  readonly tempoChip: TempoChipModel | null;
  readonly engineMenu: EngineMenuModel | null;
  readonly workbench: WorkbenchModel | null;
  readonly approvalQueue: ApprovalQueueModel | null;
  readonly askUser: AskUserModel | null;
  readonly ensemble: EnsembleModel | null;
  readonly compare: CompareModel | null;
  readonly diff: DiffModel | null;
  readonly offline: OfflineModel | null;
  readonly lockCurtain: LockCurtainModel | null;
  /** `mw-split-board` only: real sidebar rows + a short timeline exchange +
   * composer draft, for assembling the genuine three-column `<metre-live-layout>`
   * shell instead of the separate `.scenario-*` markup every other scenario
   * still uses. `null` for every other scenario. */
  readonly fullShell: FullShellModel | null;
}

// Narrowed shapes of each scenario's own `content` (mirrors `scenarios.ts`
// literally). `ScenarioFixture`'s `content` is generically typed as
// `Readonly<Record<string, unknown>>`, so each builder below casts to the
// shape its own scenario id is known to carry.

interface HomeRecapContent {
  readonly emptyStateHint: string;
  readonly recapBar: {
    readonly collapsed: { readonly heightPx: number; readonly label: string };
    readonly expanded: { readonly heightPx: number; readonly label: string; readonly days: number };
  };
  readonly stageTitle: string;
  readonly stageMinHeightPx: number;
  readonly recapOverlapPx: number;
}

interface TimelineStreamContent {
  readonly messages: ReadonlyArray<{
    readonly id: string;
    readonly role: string;
    readonly text: string;
    readonly atMs: number;
  }>;
  readonly thinkingBlock: { readonly id: string; readonly summaryZh: string; readonly atMs: number };
  readonly toolCall: {
    readonly id: string;
    readonly nameZh: string;
    readonly argsSummaryZh: string;
    readonly atMs: number;
  };
  readonly commandOutput: {
    readonly id: string;
    readonly commandZh: string;
    readonly outputLines: readonly string[];
    readonly atMs: number;
  };
  readonly sessionReplacedDivider: {
    readonly fromSessionLabelZh: string;
    readonly toSessionLabelZh: string;
    readonly atMs: number;
  };
  readonly scrollBackBubble: { readonly labelZh: string };
}

interface TempoChipContent {
  readonly states: {
    readonly quiet: { readonly labelZh: string };
    readonly hover: { readonly labelZh: string; readonly highlighted: boolean };
    readonly expanded: { readonly labelZh: string; readonly detailZh: string };
  };
  readonly popover: { readonly anchorLabelZh: string; readonly thinkingSlotLabelZh: string };
  readonly arrowLeftEdgeGreaterThanTextRightEdge: boolean;
  readonly clipPx: number;
}

interface EngineMenuEscContent {
  readonly menuOpen: { readonly itemsZh: readonly string[] };
  readonly menuClosed: { readonly focusReturnsToLabelZh: string };
  readonly rewarmDelayMs: number;
  readonly opensDrawer: boolean;
  readonly opensGlobalMenu: boolean;
}

interface ApprovalQueueContent {
  readonly mainCard: { readonly titleZh: string; readonly bodyZh: string };
  readonly queuedCards: ReadonlyArray<{ readonly id: string; readonly titleZh: string }>;
  readonly childSessionBadge: { readonly labelZh: string };
  readonly permissionTray: { readonly labelZh: string };
  readonly pixelPerfectCenter: boolean;
  readonly buttonOverlapPx: number;
}

interface AskUserContent {
  readonly singleChoice: { readonly questionZh: string; readonly optionsZh: readonly string[] };
  readonly multiChoice: { readonly questionZh: string; readonly optionsZh: readonly string[] };
  readonly freeTextPlaceholderZh: string;
  readonly deferredState: { readonly answerLaterLabelZh: string; readonly skipLabelZh: string };
}

interface SplitBoardContent {
  readonly mainDialogTitleZh: string;
  readonly summaryPanel: { readonly dockedLabelZh: string; readonly floatingLabelZh: string };
  readonly navToggleLabelZh: string;
  readonly navToggleHittable: boolean;
  readonly summaryUsesRealData: boolean;
  readonly summaryUsesPlaceholderImage: boolean;
  readonly sidebarSessions: ReadonlyArray<{
    readonly key: string;
    readonly labelZh: string;
    readonly updatedAtOffset: number;
    readonly hasActiveRun?: boolean;
    readonly parentSessionKey?: string;
  }>;
  readonly composerDraftZh: string;
  readonly composerEngine?: FullShellComposerEngine;
  readonly composerUsageRatio?: number;
}

/** One sidebar row for {@link FullShellModel} -- a minimal, DOM-free mirror
 * of the real `SessionRow` shape (`transport/rpc-types.ts`) that `metre-app.ts`
 * maps onto it, kept local here so this pure module never imports from
 * `transport/` (see file header: only `./scenario-loader.ts`/`./scenarios.ts`). */
export interface FullShellSessionRow {
  readonly key: string;
  readonly labelZh: string;
  readonly parentKey: string | null;
  readonly hasActiveRun: boolean;
}

/** `mw-split-board`'s complete-shell data: real multi-session sidebar rows,
 * a short timeline exchange for the stage, and a non-empty composer draft --
 * everything `renderScenario` needs to assemble the *real* `<metre-live-layout>`
 * three-column shell (sidebar/stage/composer/workbench) instead of the
 * separate `.scenario-*` markup every other scenario still uses. */
export interface FullShellModel {
  readonly sidebarRows: readonly FullShellSessionRow[];
  readonly selectedKey: string;
  readonly turnItems: readonly AppTurnItem[];
  readonly composerDraftZh: string;
  /** Engine + model shown in the composer's engine menu; null = not shown. */
  readonly composerEngine: FullShellComposerEngine | null;
  /** Composer usage-ring fill in [0, 1]; 0 = no reading. */
  readonly composerUsageRatio: number;
}

/** The composer engine/model pick a full-shell scenario displays. */
export interface FullShellComposerEngine {
  readonly engineId: string;
  readonly engineLabel: string;
  readonly modelId: string;
  readonly modelLabel: string;
}

interface EnsembleAllContent {
  readonly columnsZh: readonly string[];
  readonly rows: ReadonlyArray<{
    readonly id: string;
    readonly sessionLabelZh: string;
    readonly statusZh: string;
    readonly usageLabelZh: string;
    readonly atMs: number;
  }>;
  readonly columnAlignmentStable: boolean;
}

interface SideBySideContent {
  readonly leftColumnLabelZh: string;
  readonly rightColumnLabelZh: string;
  readonly keepThisSideLabelZh: string;
  readonly keepNeitherLabelZh: string;
  readonly completionStateZh: string;
}

interface DiffPanelContent {
  readonly fileTree: ReadonlyArray<{ readonly path: string; readonly statusZh: string }>;
  readonly diffHunks: ReadonlyArray<{
    readonly file: string;
    readonly hunkHeader: string;
    readonly lines: ReadonlyArray<{ readonly kind: string; readonly text: string }>;
  }>;
}

interface OfflineRecoverContent {
  readonly bannerLabelZh: string;
  readonly voiceHintZh: string;
  readonly writeButtonDisabled: boolean;
  readonly writeButtonLabelZh: string;
  readonly lastOnlineAtMs: number;
}

interface LockCurtainContent {
  readonly curtainTitleZh: string;
  readonly passwordPlaceholderZh: string;
  readonly cooldownHintZh: string;
  readonly cooldownRemainingSeconds: number;
}

const DEFAULT_SESSION: AppSessionSummary = {
  key: "session-1",
  labelZh: "会话一",
  statusZh: "进行中",
};

function buildTimelineTurnItems(content: TimelineStreamContent): readonly AppTurnItem[] {
  const items: AppTurnItem[] = [
    ...content.messages.map((message) => ({
      id: message.id,
      kind: message.role === "user" ? ("user-message" as const) : ("message" as const),
      atMs: message.atMs,
      summaryZh: message.text,
    })),
    {
      id: content.thinkingBlock.id,
      kind: "thinking" as const,
      atMs: content.thinkingBlock.atMs,
      summaryZh: content.thinkingBlock.summaryZh,
    },
    {
      id: content.toolCall.id,
      kind: "tool-call" as const,
      atMs: content.toolCall.atMs,
      summaryZh: `${content.toolCall.nameZh}：${content.toolCall.argsSummaryZh}`,
    },
    {
      id: content.commandOutput.id,
      kind: "command-output" as const,
      atMs: content.commandOutput.atMs,
      summaryZh: content.commandOutput.commandZh,
    },
    {
      id: "session-divider-1",
      kind: "session-divider" as const,
      atMs: content.sessionReplacedDivider.atMs,
      summaryZh: `${content.sessionReplacedDivider.fromSessionLabelZh} → ${content.sessionReplacedDivider.toSessionLabelZh}`,
    },
  ];
  return items.toSorted((a, b) => a.atMs - b.atMs);
}

function buildSessionsAndTimeline(
  fixture: ScenarioFixture,
): Pick<ScenarioAppSnapshot, "sessions" | "selectedKey" | "connectionState" | "turnItems"> {
  switch (fixture.id) {
    case "mw-ensemble-all": {
      const content = fixture.content as unknown as EnsembleAllContent;
      const sessions = content.rows.map((row) => ({
        key: row.id,
        labelZh: row.sessionLabelZh,
        statusZh: row.statusZh,
        usageLabelZh: row.usageLabelZh,
      }));
      return {
        sessions,
        selectedKey: sessions[0]?.key ?? DEFAULT_SESSION.key,
        connectionState: "online",
        turnItems: [],
      };
    }
    case "mw-timeline-stream": {
      const content = fixture.content as unknown as TimelineStreamContent;
      return {
        sessions: [DEFAULT_SESSION],
        selectedKey: DEFAULT_SESSION.key,
        connectionState: "online",
        turnItems: buildTimelineTurnItems(content),
      };
    }
    case "mw-offline-recover":
      return {
        sessions: [DEFAULT_SESSION],
        selectedKey: DEFAULT_SESSION.key,
        connectionState: "reconnecting",
        turnItems: [],
      };
    default:
      return {
        sessions: [DEFAULT_SESSION],
        selectedKey: DEFAULT_SESSION.key,
        connectionState: "online",
        turnItems: [],
      };
  }
}

function buildRecapBar(fixture: ScenarioFixture): RecapBarModel {
  const content = fixture.content as unknown as HomeRecapContent;
  return {
    collapsedHeightPx: content.recapBar.collapsed.heightPx,
    collapsedLabelZh: content.recapBar.collapsed.label,
    expandedLabelZh: content.recapBar.expanded.label,
    emptyStateHintZh: content.emptyStateHint,
    stageMinHeightPx: content.stageMinHeightPx,
    stageOverlapPx: content.recapOverlapPx,
  };
}

function buildTempoChip(fixture: ScenarioFixture): TempoChipModel {
  const content = fixture.content as unknown as TempoChipContent;
  return {
    quietLabelZh: content.states.quiet.labelZh,
    hoverLabelZh: content.states.hover.labelZh,
    expandedLabelZh: content.states.expanded.labelZh,
    expandedDetailZh: content.states.expanded.detailZh,
    popoverAnchorLabelZh: content.popover.anchorLabelZh,
    thinkingSlotLabelZh: content.popover.thinkingSlotLabelZh,
    arrowLeftEdgeGreaterThanTextRightEdge: content.arrowLeftEdgeGreaterThanTextRightEdge,
    clipPx: content.clipPx,
  };
}

function buildEngineMenu(fixture: ScenarioFixture): EngineMenuModel {
  const content = fixture.content as unknown as EngineMenuEscContent;
  return {
    itemsZh: content.menuOpen.itemsZh,
    open: false,
    focusReturnsToLabelZh: content.menuClosed.focusReturnsToLabelZh,
    rewarmDelayMs: content.rewarmDelayMs,
  };
}

function buildWorkbench(fixture: ScenarioFixture): WorkbenchModel {
  if (fixture.id === "mw-split-board") {
    const content = fixture.content as unknown as SplitBoardContent;
    return {
      open: true,
      mainDialogTitleZh: content.mainDialogTitleZh,
      dockedLabelZh: content.summaryPanel.dockedLabelZh,
      floatingLabelZh: content.summaryPanel.floatingLabelZh,
      navToggleLabelZh: content.navToggleLabelZh,
      navToggleHittable: content.navToggleHittable,
      usesRealData: content.summaryUsesRealData,
      usesPlaceholderImage: content.summaryUsesPlaceholderImage,
      tabsZh: [content.mainDialogTitleZh, content.summaryPanel.dockedLabelZh],
    };
  }
  // mw-engine-menu-esc: explicitly closed -- neither the drawer nor the
  // summary board opens when the engine menu itself is dismissed via Esc.
  const content = fixture.content as unknown as EngineMenuEscContent;
  return {
    open: content.opensDrawer || content.opensGlobalMenu,
    mainDialogTitleZh: "",
    dockedLabelZh: "",
    floatingLabelZh: "",
    navToggleLabelZh: "",
    navToggleHittable: false,
    usesRealData: false,
    usesPlaceholderImage: false,
    tabsZh: [],
  };
}

function buildApprovalQueue(fixture: ScenarioFixture): ApprovalQueueModel {
  const content = fixture.content as unknown as ApprovalQueueContent;
  return {
    mainCardTitleZh: content.mainCard.titleZh,
    mainCardBodyZh: content.mainCard.bodyZh,
    queuedCardTitlesZh: content.queuedCards.map((card) => card.titleZh),
    childSessionBadgeLabelZh: content.childSessionBadge.labelZh,
    permissionTrayLabelZh: content.permissionTray.labelZh,
    pixelPerfectCenter: content.pixelPerfectCenter,
    buttonOverlapPx: content.buttonOverlapPx,
  };
}

function buildAskUser(fixture: ScenarioFixture): AskUserModel {
  const content = fixture.content as unknown as AskUserContent;
  return {
    singleChoiceQuestionZh: content.singleChoice.questionZh,
    singleChoiceOptionsZh: content.singleChoice.optionsZh,
    multiChoiceQuestionZh: content.multiChoice.questionZh,
    multiChoiceOptionsZh: content.multiChoice.optionsZh,
    freeTextPlaceholderZh: content.freeTextPlaceholderZh,
    answerLaterLabelZh: content.deferredState.answerLaterLabelZh,
    skipLabelZh: content.deferredState.skipLabelZh,
  };
}

function buildEnsemble(fixture: ScenarioFixture): EnsembleModel {
  const content = fixture.content as unknown as EnsembleAllContent;
  return {
    columnsZh: content.columnsZh,
    rowCount: content.rows.length,
    columnAlignmentStable: content.columnAlignmentStable,
  };
}

function buildCompare(fixture: ScenarioFixture): CompareModel {
  const content = fixture.content as unknown as SideBySideContent;
  return {
    leftColumnLabelZh: content.leftColumnLabelZh,
    rightColumnLabelZh: content.rightColumnLabelZh,
    keepThisSideLabelZh: content.keepThisSideLabelZh,
    keepNeitherLabelZh: content.keepNeitherLabelZh,
    completionStateZh: content.completionStateZh,
  };
}

function buildDiff(fixture: ScenarioFixture): DiffModel {
  const content = fixture.content as unknown as DiffPanelContent;
  return {
    fileCount: content.fileTree.length,
    fileTreeStatusesZh: content.fileTree.map((entry) => entry.statusZh),
    hunkCount: content.diffHunks.length,
  };
}

function buildOffline(fixture: ScenarioFixture): OfflineModel {
  const content = fixture.content as unknown as OfflineRecoverContent;
  return {
    bannerLabelZh: content.bannerLabelZh,
    voiceHintZh: content.voiceHintZh,
    writeButtonDisabled: content.writeButtonDisabled,
    writeButtonLabelZh: content.writeButtonLabelZh,
    lastOnlineAtMs: content.lastOnlineAtMs,
  };
}

function buildLockCurtain(fixture: ScenarioFixture): LockCurtainModel {
  const content = fixture.content as unknown as LockCurtainContent;
  return {
    curtainTitleZh: content.curtainTitleZh,
    passwordPlaceholderZh: content.passwordPlaceholderZh,
    cooldownHintZh: content.cooldownHintZh,
    cooldownRemainingSeconds: content.cooldownRemainingSeconds,
  };
}

/**
 * Projects a loaded scenario snapshot into the top-level application state
 * a preview/capture harness renders: the always-present session list,
 * selection, connection state, and timeline, plus the one (or, for
 * `workbench`, up to two) per-scenario UI slot the loaded scenario
 * exercises. Every other slot is `null`. Pure function of `loaded` --
 * reads no clock, no DOM, no global state.
 */
export function buildScenarioAppSnapshot(loaded: ScenarioSnapshot): ScenarioAppSnapshot {
  const { fixture } = loaded;
  const id: ScenarioId = fixture.id;
  const base = buildSessionsAndTimeline(fixture);

  return {
    ...base,
    recapBar: id === "mw-home-recap" ? buildRecapBar(fixture) : null,
    tempoChip: id === "mw-tempo-chip" ? buildTempoChip(fixture) : null,
    engineMenu: id === "mw-engine-menu-esc" ? buildEngineMenu(fixture) : null,
    workbench:
      id === "mw-split-board" || id === "mw-engine-menu-esc" ? buildWorkbench(fixture) : null,
    approvalQueue: id === "mw-approval-queue" ? buildApprovalQueue(fixture) : null,
    askUser: id === "mw-ask-user" ? buildAskUser(fixture) : null,
    ensemble: id === "mw-ensemble-all" ? buildEnsemble(fixture) : null,
    compare: id === "mw-side-by-side" ? buildCompare(fixture) : null,
    diff: id === "mw-diff-panel" ? buildDiff(fixture) : null,
    offline: id === "mw-offline-recover" ? buildOffline(fixture) : null,
    lockCurtain: id === "mw-lock-curtain" ? buildLockCurtain(fixture) : null,
    fullShell: id === "mw-split-board" ? buildFullShell(fixture) : null,
  };
}

function buildFullShell(fixture: ScenarioFixture): FullShellModel {
  const content = fixture.content as unknown as SplitBoardContent;
  const sidebarRows: FullShellSessionRow[] = content.sidebarSessions.map((row) => ({
    key: row.key,
    labelZh: row.labelZh,
    parentKey: row.parentSessionKey ?? null,
    hasActiveRun: row.hasActiveRun ?? false,
  }));
  const selectedKey = sidebarRows[0]?.key ?? DEFAULT_SESSION.key;
  const turnItems: AppTurnItem[] = [
    {
      id: "split-turn-1",
      kind: "user-message",
      atMs: FROZEN_TIME_MS,
      summaryZh: "这周的总谱标注有没有遗漏？",
    },
    {
      id: "split-turn-2",
      kind: "message",
      atMs: frozenTimeOffsetMs(1),
      summaryZh: "已核对完毕，声部标注与原稿一致。",
    },
  ];
  return {
    sidebarRows,
    selectedKey,
    turnItems,
    composerDraftZh: content.composerDraftZh,
    composerEngine: content.composerEngine ?? null,
    composerUsageRatio: content.composerUsageRatio ?? 0,
  };
}
