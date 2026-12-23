// Standalone Metre shell: sidebar session tree + wired timeline (K8-3 PR-2b)
// + a11y/offline/shell/telemetry layer wiring (PR-2c) + the K8-3 terminal
// assembly slice (this file): SafetyAndA11yController wiring for real-time
// mode, and a parallel "scenario mode" render path that drives the same
// shell off a static §5.3 scenario snapshot instead of a live gateway, for
// the PR-5 screenshot-acceptance harness (tools/pr-shots/metre-web-suite.mjs).
//
// PR-1 rendered the sidebar only; PR-2 built the pure thread-store
// projection, metre-timeline and metre-turn-item in isolation; PR-2b wired
// the timeline into the main stage with replay + 30s-reconnect
// reconciliation (MetreThreadBridge below, unchanged by this slice).
//
// This slice wires in the four already-merged shell layers named by the
// coordinator dispatch, each via the same "thin Lit view, pure testable
// logic" split MetreThreadBridge already established:
//  - a11y/: ShortcutRouter arbitrates global keydown into layer-agnostic
//    actions; the "workspace" layer here resolves them via the pure
//    `resolveWorkspaceShortcut` (toggle sidebar, jump/cycle session using
//    sidebar/keyboard-nav.ts, and -- as of the Phase 1 terminal shell below --
//    toggling the command palette overlay). Actions with no mounted UI yet
//    (new-session, shortcut-help) correctly resolve to "none" so the router
//    reports them unhandled rather than swallowing the keystroke silently.
//    A second "overlay" layer (priority 3, above
//    "workspace") is registered here too: it is the generic Escape-closes-
//    the-top-overlay wiring that <metre-engine-menu>'s own EngineMenuController
//    relies on (#842) -- the controller only pushes/pops this file's shared
//    FocusManager, it does not touch ShortcutRouter itself (see its header).
//  - offline/: <metre-offline-banner> renders a ConnectionModel derived
//    from the gateway's own GatewayConnectionState via the pure
//    `deriveConnectionModel`; writeGuard(status) is surfaced next to the
//    timeline whenever writes are disabled.
//  - shell/: <metre-home-stage> replaces the old static placeholder for
//    the empty (no session selected) state. <metre-recap-bar> is wired in
//    structurally (import, conditional render, dismiss event) but only
//    renders once a later PR supplies `model.recap` -- there is no
//    `pinkie.recap.month` data source yet, and this file must not
//    fabricate recap content.
//  - telemetry/: a compact usage/latency/context strip renders only when
//    `model.telemetrySummary` is supplied; per-turn usage/latency are not
//    yet extractable from the still-unlocked envelope payload contract
//    (see thread/metre-turn-item.ts), so this file does not attempt to
//    derive them from live events -- same "absent means not wired yet,
//    not zero" contract as `recap`.
//  - controllers/safety-controller.ts: `SafetyAndA11yController` is
//    instantiated here once `model.safety` ports are supplied (same
//    absent-means-not-wired-yet contract as `recap`/`telemetrySummary`).
//    `approvalThreadId` is always overridden with the live `selectedKey`
//    (`?? ""`), and the controller is rebuilt whenever that resolved id or
//    the ports object identity changes -- `ApprovalController`'s threadId
//    is fixed at construction, so there is no setter to update in place.
//    It shares this file's own `ShortcutRouter` (its "lock-or-modal" layer
//    sits above "overlay"/"workspace" in the router's fixed priority list),
//    giving metre-app.ts one unified keydown -> router -> layer stop route.
//
// Scenario mode (PR-5): when `scenarioSnapshot` is set -- either supplied
// directly, or auto-loaded from `?scenario=<id>` in the URL the first time
// this component updates with none supplied -- `render()` takes a fully
// separate path that skips `ensureBridge()`/the gateway entirely and feeds
// `scenarioSnapshot.turnItems` straight into <metre-timeline>, laying the
// one scenario-specific UI slot the loaded fixture exercises on top of the
// same shell. `resolveScenarioFromQuery` is a pure, DOM-free decision
// function (query string in, snapshot or null out) so the URL-sniffing
// itself stays directly unit-testable; only the one-line call into
// `window.location.search` inside `willUpdate()` touches the DOM.
//
// FocusManager (a11y/) now has its first consumer in this slice: the
// engine-menu scenario slot (and any future overlay) pushes/pops it via
// the shared "overlay" ShortcutRouter layer above.
//
// K8-3 live-shell terminal assembly, Phase 1 (this file's own addition):
// the real-time `render()` path -- `scenarioSnapshot === null` -- now
// assembles the already-merged standalone layers (`<metre-live-layout>`,
// `<metre-topbar>`, `<metre-sidebar-panel>`, `<metre-composer-bar>` +
// `<metre-tempo-chip>`, `<metre-telemetry-bar>`, `<metre-ensemble-board>` /
// `<metre-diff-panel>` / `<metre-workbench-pane>`, `<metre-command-palette>`)
// into one real shell, strictly in place of the old PR-2b placeholder
// markup (bare `<aside class="sidebar">` + `<main class="stage">`). The
// `renderScenario*` methods below this slice's `render()` branch, and every
// `.scenario-*` style, are untouched -- scenario mode keeps rendering its
// own, deliberately separate, §5.3 fixture-driven markup. `activePaneMode`
// (which of 总谱/差异/工作台 occupies the right-hand workbench slot) and
// `paletteOpen` are new local `@state()` fields private to this live path.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { keyed } from "lit/directives/keyed.js";
import { live as liveProperty } from "lit/directives/live.js";
import { install as installRecapTelemetry, recapTelemetryStyles } from "../boot/842-recap-telemetry.js";
import {
  FocusManager,
  ShortcutRouter,
  toShortcutKeyEvent,
  deepActiveElement,
  type ShortcutAction,
  type ShortcutKeyEvent,
} from "../a11y/index.js";
import {
  connectionLabel,
  deriveConnectionModel,
  writeGuard,
  INITIAL_CONNECTION_MODEL,
  type ConnectionModel,
} from "../state/connection-state.js";
// Re-exported for existing test imports (`./metre-app.test.ts` imports this
// directly from "./metre-app.js"); the implementation itself now lives in
// state/connection-state.ts alongside the other pure ConnectionModel logic.
export { deriveConnectionModel };
import { buildSessionTree, flattenSessionTree, type SessionFilter } from "../state/session-tree-store.js";
import {
  projectTurnItems,
  ThreadHistoryState,
  type ThreadTurnItem,
} from "../state/thread-store.js";
import type { GatewayConnectionState } from "../transport/gateway-client.js";
import { ChatHistoryLoader } from "../transport/chat-history-client.js";
import type { BackgroundWorkRecord, SessionRow, ThreadEventEnvelope } from "../transport/rpc-types.js";
import { ThreadStreamClient, type ThreadRpc } from "../transport/thread-stream-client.js";
import { SafetyAndA11yController, type SafetyControllerPorts } from "../controllers/safety-controller.js";
import type { ComposerLiveState } from "../controllers/composer-live-wiring.js";
import { INITIAL_ATTACHMENT_MODEL } from "../state/attachment-state.js";
import { NO_QUOTED_REPLY } from "./assist/quote-reply-store.js";
import { nthVisibleSessionKey, stepSessionKey, type StepDirection } from "./sidebar/index.js";
import "./offline/metre-offline-banner.js";
import "./shell/index.js";
import type { HomeStageModel, RecapBarModel } from "./shell/index.js";
import type { ContextCapacity, LatencySummary, UsageTotals } from "./telemetry/index.js";
import "./thread/metre-timeline.js";
import "./compare/metre-compare.js";
import type { CompareModel } from "../state/compare-state.js";
import "./engine-menu/metre-engine-menu.js";
import type { EngineMenuState } from "./engine-menu/engine-menu-state.js";
import "./approval/metre-approval-modal.js";
import type { ApprovalController } from "./approval/approval-controller.js";
import "./approval/metre-lock-gate.js";
import type { MetreLockController, MetreLockStatus } from "./approval/metre-lock-controller.js";
import type { ApprovalQueue } from "./approval/approval-queue-store.js";
import { resolveLivePermChipsProps } from "./permissions/external-perm-wiring.js";
import type { RuntimeModeId } from "./permissions/perm-policy.js";
import "./topbar/metre-topbar.js";
import type { TopbarPaneSelectEvent, TopbarShortcutsHelpEvent } from "./topbar/metre-topbar.js";
import type { PaneMode } from "../controllers/pane-controller.js";
import "./workbench/metre-workbench-pane.js";
import type { WorkbenchTab } from "./workbench/workbench-tabs-store.js";
import "./diff/metre-diff-panel.js";
import "./panes/metre-all-sessions-board.js";
import { AllSessionsUsage } from "../controllers/all-sessions-usage.js";
import type { AllSessionsUsageStat } from "./panes/metre-all-sessions-board.js";
import { buildAllSessionsView } from "./panes/all-sessions-store.js";
import "./shell/metre-live-layout.js";
import { renderScenario } from "./metre-app-scenario.js";
import { LIVE_LAYOUT_BREAKPOINT_PX, type SplitMode } from "./shell/metre-live-layout.js";
import "./sidebar/metre-sidebar-panel.js";
import type {
  SidebarFilterChangeEventDetail,
  SidebarRenameEventDetail,
  SidebarSessionEventDetail,
  SidebarSessionMeta,
} from "./sidebar/metre-sidebar-panel.js";
import "./session-meta/metre-session-meta.js";
import type { SessionMetaModel, SessionMetaRenameDetail } from "./session-meta/metre-session-meta.js";
import "./notifications/metre-notification-center.js";
import type { MetreNotification } from "./notifications/notification-store.js";
import { unreadNotificationCount } from "./notifications/notification-store.js";
import "./composer/metre-composer-bar.js";
import type {
  ComposerInputEventDetail,
  ComposerSubmitEventDetail,
  MetreComposerBar,
} from "./composer/metre-composer-bar.js";
import "./composer/metre-tempo-chip.js";
import { TEMPO_TIER_LABEL, TEMPO_TIER_ORDER, type TempoTier } from "./composer/composer-tempo.js";
import "./composer/metre-draft-stash.js";
import type { DraftStashChangeDetail } from "./composer/metre-draft-stash.js";
import "./telemetry/metre-telemetry-bar.js";
import "./ensemble/metre-ensemble-board.js";
import type {
  EnsembleBoardModel,
  EnsembleBoardOpenPendingDetail,
  EnsembleBoardSelectThreadDetail,
} from "./ensemble/metre-ensemble-board.js";
import type { MetreBoardSnapshotView } from "../controllers/board-controller.js";
import { install as installEnsembleBoard, scoreDetailsStyles } from "../boot/844-ensemble-board.js";
import "./ensemble/metre-program-card.js";
import "./ensemble/metre-waiting-card.js";
import type { WaitingAnswerDetail } from "./ensemble/metre-waiting-card.js";
import "./ensemble/metre-measures-patches-card.js";
import type { MetreBoardOpenPatchDetail } from "./ensemble/metre-measures-patches-card.js";
import "./ensemble/metre-board-controls.js";
import "./ensemble/metre-tuning-rehearsal-card.js";
import {
  buildVoiceTitleMap,
  projectBoardControlVoices,
  projectMeasuresAndPatches,
  projectMemoryEntries,
  projectProgramSteps,
  projectProgramVoiceMetrics,
  projectTuningSummary,
  projectWaitingCardItems,
} from "./ensemble/board-cards-projection.js";
import "./search/metre-command-palette.js";
import type {
  CommandRunEventDetail,
  MetreCommandPaletteCandidate,
} from "./search/metre-command-palette.js";
import "./search/metre-find-bar.js";
import type { MetreFindBar } from "./search/metre-find-bar.js";
import { ThreadFindController } from "./search/thread-find-controller.js";
import "./shortcuts-help/metre-shortcuts-help.js";
import "./settings/metre-settings-panel.js";
import type { MetreSettingsState } from "./settings/settings-store.js";
import "./export/metre-export-dialog.js";
import "./error-boundary/metre-error-card.js";
import type { RawErrorInput } from "./error-boundary/error-zh-mapper.js";
import "./toast/metre-toast.js";
import type { ToastItem } from "./toast/toast-queue-store.js";
import type { ScenarioAppSnapshot } from "../testing/scenario-app-model.js";
// Re-exported for existing test imports (`./metre-app.test.ts` imports these
// directly from "./metre-app.js"); the implementations now live in
// testing/scenario-app-adapter.ts alongside the rest of the framework-free
// scenario<->live glue (W0, K8-3 dispatch 12-07).
import {
  buildScenarioDiffText,
  resolveScenarioFromQuery,
  stripTempoArrow,
  toThreadTurnItem,
} from "../testing/scenario-app-adapter.js";
export {
  buildScenarioDiffText,
  resolveScenarioFromQuery,
  stripTempoArrow,
  toThreadTurnItem,
};
// Re-exported for existing test imports (`./metre-app.test.ts` imports these
// directly from "./metre-app.js"); the implementations now live in their own
// modules alongside the other framework-free logic they belong with (W0,
// K8-3 dispatch 12-07).
import {
  type ActiveLiveOverlay,
  canRenderLiveApprovalModal,
  canRenderLiveLockGate,
  closeLiveOverlay,
  NOTIFICATION_DROPDOWN_FALLBACK,
  type NotificationDropdownAnchor,
  notificationDropdownAnchor,
  toggleLiveOverlay,
} from "./metre-app/live-overlays.js";
import "./memory-editor/metre-memory-editor.js";
import {
  install as installMemoryEditor,
  memoryOverlayStyles,
} from "../boot/843-memory-editor.js";
import type { MemoryEditorBridgeSnapshot } from "../controllers/memory-editor-bridge.js";
import {
  type CommandPaletteSelection,
  resolveCommandPaletteAction,
  PALETTE_ACTION_SHORTCUTS_HELP,
  PALETTE_ACTION_SETTINGS,
  PALETTE_ACTION_EXPORT,
  PALETTE_ACTION_MEMORY,
} from "./search/command-palette-actions.js";
import { projectLiveEnsembleBoardModel } from "./ensemble/board-projection.js";
import { resolveEffectiveSettings } from "./settings/settings-resolve.js";
import { safetyControllerCacheKeyChanged } from "../controllers/safety-controller-cache.js";
import { nextTopbarPaneMode } from "./topbar/topbar-state.js";
import { resolveSessionLabel } from "../state/session-tree-store.js";
export {
  nextTopbarPaneMode,
  resolveSessionLabel,
  type ActiveLiveOverlay,
  canRenderLiveApprovalModal,
  canRenderLiveLockGate,
  closeLiveOverlay,
  toggleLiveOverlay,
  type CommandPaletteSelection,
  resolveCommandPaletteAction,
  projectLiveEnsembleBoardModel,
  resolveEffectiveSettings,
  safetyControllerCacheKeyChanged,
};

export interface MetreTelemetrySummary {
  readonly usage: UsageTotals;
  readonly latency: LatencySummary;
  readonly context: ContextCapacity | null;
}

/** Composer usage-ring fill in [0, 1]: context tokens used / limit, or 0
 * while no context reading has been wired through yet. */
export function composerUsageRatio(summary: MetreTelemetrySummary | null | undefined): number {
  const context = summary?.context;
  if (!context || !(context.limit > 0) || !Number.isFinite(context.used)) {
    return 0;
  }
  return Math.min(1, Math.max(0, context.used / context.limit));
}

/** Composer status dot: the bar only distinguishes online / offline, so a
 * reconnect attempt in progress reads as offline (writes are guarded too). */
export function composerConnectionState(status: ConnectionModel["status"]): "online" | "offline" {
  return status === "online" ? "online" : "offline";
}

export interface MetreAppModel {
  readonly sessions: readonly SessionRow[];
  readonly connection: GatewayConnectionState;
  readonly selectedKey: string | null;
  /** Gateway RPC port used to replay/sync the selected thread. Optional so
   * existing callers/tests that only exercise the read-only sidebar keep
   * working unchanged. */
  readonly rpc?: ThreadRpc | null;
  /** Invoked when the user clicks the offline banner's retry button;
   * forces an immediate reconnect attempt rather than waiting out the
   * gateway's own backoff timer. Optional for the same reason as `rpc`. */
  readonly onManualRetry?: () => void;
  /** Present once a later PR wires up `pinkie.recap.month`; absent/null
   * means "nothing to recap yet", not an error -- never fabricated here. */
  readonly recap?: RecapBarModel | null;
  /** Present once a later PR wires real per-session usage/latency/context
   * data through; same absent-means-not-wired-yet contract as `recap`. */
  readonly telemetrySummary?: MetreTelemetrySummary | null;
  /** Present once a later PR wires real lock/approval/allowlist/runtime-policy
   * ports through; absent/null means "safety layer not wired yet", not an
   * error -- same contract as `recap`/`telemetrySummary`. The `approvalThreadId`
   * inside is ignored: this file always overrides it with the live `selectedKey`. */
  readonly safety?: SafetyControllerPorts | null;
  /** UI theme for the topbar's day/night toggle display. Defaults to "light"
   * when absent so existing callers keep working unchanged. */
  readonly theme?: "light" | "dark";
  /** Present once Metre-lock is engaged; defaults to false (unlocked) when
   * absent, same safe-degrade contract as the other optional fields above. */
  readonly locked?: boolean;
  /** True while the engine is mid-turn for the selected session; toggles the
   * composer's submit button to an explicit "停止". Defaults to false. */
  readonly streaming?: boolean;
  /** Raw unified diff text for the workbench's "差异" pane. Defaults to the
   * empty string (renders an empty diff panel) when absent. */
  readonly diffText?: string;
  /** Optional live side-by-side answer comparison model for `<metre-compare>`. */
  readonly compareModel?: CompareModel | null;
  /** True while an active comparison locks normal message sends and attachments. */
  readonly compareSendLocked?: boolean;
  /** True while a side-by-side comparison run is actively streaming. */
  readonly compareActive?: boolean;
  /** Optional live workbench tabs for `<metre-workbench-pane>`. */
  readonly workbenchTabs?: readonly WorkbenchTab[];
  /** Active tab id inside `<metre-workbench-pane>`. */
  readonly workbenchActiveTabId?: string | null;
  /** Active tab text content rendered inside `<metre-workbench-pane>`'s default slot. */
  readonly workbenchActiveContent?: string | null;
  readonly workbenchActiveError?: string | null;
  /** Optional engine/model picker state for `<metre-engine-menu>` inside the
   * composer leading slot (K8-3 Phase 2). Absent/null keeps it unmounted. */
  readonly engineMenuState?: EngineMenuState | null;
  /** Optional host callback invoked when the user picks an engine or model. */
  readonly onEngineMenuChange?: ((state: EngineMenuState) => void) | null;
  /** Optional selected runtime permission mode for `<metre-perm-chips>`. */
  readonly selectedRuntimeMode?: RuntimeModeId | null;
  /** Optional host callback invoked when the user picks a runtime mode. */
  readonly onRuntimeModeChange?: ((modeId: RuntimeModeId) => void) | null;
  /** Optional live ensemble board data -- accepts either the raw
   * `MetreBoardSnapshotView` from `#342`/`#349` or a pre-built
   * `EnsembleBoardModel`. Absent/null renders the empty board safely. */
  readonly boardSnapshot?: MetreBoardSnapshotView | EnsembleBoardModel | null;
  /** Optional controlled settings snapshot for `<metre-settings-panel>`;
   * falls back to `DEFAULT_METRE_SETTINGS` when the panel is opened. */
  readonly settings?: MetreSettingsState | null;
  /** Optional host callback invoked on `metre-settings-change` or
   * `metre-settings-reset` in addition to the bubbling DOM events. */
  readonly onSettingsChange?: ((settings: MetreSettingsState) => void) | null;
  /** Optional pending approval/question queue for `<metre-approval-modal>`.
   * Only rendered in live mode when paired with `approvalController` so an
   * inoperable approval dialog can never block the user. */
  readonly approvalQueue?: ApprovalQueue | null;
  /** Controller backing live `<metre-approval-modal>` allow/deny/answer actions. */
  readonly approvalController?: ApprovalController | null;
  /** Optional callback invoked after `<metre-approval-modal>` mutates the queue. */
  readonly onApprovalQueueChanged?: (() => void) | null;
  /** Optional Metre lock status for `<metre-lock-gate>`. Rendered on the top
   * overlay layer when `lockStatus.locked` is true and paired with
   * `lockController` so an un-unlockable dead-end curtain can never appear. */
  readonly lockStatus?: MetreLockStatus | null;
  /** Controller backing live `<metre-lock-gate>` unlock submissions. */
  readonly lockController?: MetreLockController | null;
  /** Optional callback invoked once `<metre-lock-gate>` successfully unlocks. */
  readonly onLockUnlocked?: (() => void) | null;
  /** Optional cancel callback for `<metre-lock-gate>`; when omitted the gate
   * is rendered non-dismissible so no dead cancel button is ever shown. */
  readonly onLockCancel?: (() => void) | null;
  /** Optional runtime error surfaced via `<metre-error-card>` in the live stage. */
  readonly runtimeError?: RawErrorInput | null;
  /** Optional transient toast queue surfaced via `<metre-toast>`. */
  readonly toasts?: readonly ToastItem[] | null;
  /** Notification-center queue, already redacted by the host per the current
   * lock state (via `notification-redactor.ts`) -- this component never
   * re-redacts, same caller-must-redact contract as `notification-store.ts`
   * documents. Absent/empty hides the unread badge and shows the center's
   * own empty state. */
  readonly notifications?: readonly MetreNotification[] | null;
  /** Optional live composer snapshot (sendKey/tempo/queue/attachments/quote/slash). */
  readonly composerLive?: ComposerLiveState | null;
  /** Per-session usage stats for the all-sessions board's inline usage
   * expansion (W9-W10-WIRE item ②). Absent/empty means "not loaded yet",
   * matching `recap`/`telemetrySummary`'s own not-wired-yet contract --
   * the board itself already renders a "暂无用量数据" fallback for a
   * missing entry, so an empty map here is never mistaken for zero usage. */
  readonly allSessionsUsageByKey?: ReadonlyMap<string, AllSessionsUsageStat>;
  readonly allSessionsUsageLoadingKeys?: ReadonlySet<string>;
  readonly allSessionsUsageErrorsByKey?: ReadonlyMap<string, string>;
  /** Invoked when the user expands a row's usage panel in the all-sessions
   * board; optional so existing callers/tests that don't wire real
   * `sessions.usage` loading keep working unchanged. */
  readonly onExpandAllSessionsUsage?: ((sessionKey: string) => void) | null;
  /** Optional active background jobs for the selected session (`thread.background.list`). */
  readonly backgroundJobs?: readonly BackgroundWorkRecord[] | null;
  /** Optional live project-memory editor snapshot backed by `pinkie.metre.memory`. */
  readonly memoryEditor?: MemoryEditorBridgeSnapshot | null;
  /** Optional sidebar management actions (pin/archive/rename/delete/filter),
   * backed by `SidebarManagementBridge` (#426, W7-WIRE). Absent/null keeps
   * every row action and the status filter unmounted -- same
   * absent-means-not-wired-yet contract as `recap`/`telemetrySummary`. */
  readonly sidebarActions?: SidebarActionsPort | null;
}

/**
 * Minimal port this file needs from `SidebarManagementBridge` to drive the
 * sidebar's pin/archive/rename/delete/filter actions and reflect their
 * live state (pending keys, per-row error, current filter) back into the
 * panel. Structurally compatible with `SidebarManagementSnapshot` plus the
 * bridge's five mutating methods -- this file never imports the bridge
 * class itself, only this port shape, so main.ts stays the single place
 * that constructs the real bridge.
 */
export interface SidebarActionsPort {
  readonly filter: SessionFilter;
  readonly metaByKey: ReadonlyMap<string, SidebarSessionMeta>;
  readonly pendingKeys: ReadonlySet<string>;
  readonly lastErrorByKey: ReadonlyMap<string, string>;
  setFilter(filter: SessionFilter): void;
  togglePin(key: string): void;
  toggleArchive(key: string): void;
  renameSession(key: string, label: string | null): void;
  deleteSession(key: string): void;
}

/** Static copy for the empty (no session selected) stage. No live data is
 * wired into the cat status / guide text yet -- see file header. */
export const HOME_STAGE_DEFAULT_MODEL: HomeStageModel = {
  catStatus: "idle",
  // Metre has no explanatory copy: the empty stage keeps only its status pills.
  guideText: "",
};

export interface MetreThreadBridgePorts {
  readonly rpc: ThreadRpc;
}

/**
 * Framework-free bridge between the gateway RPC and the timeline projection.
 * Owns a ThreadStreamClient for one wired RPC port and turns its per-thread
 * retained event window into sequence-ordered turn-items on demand.
 *
 * Kept independent of LitElement/DOM so the two properties K8-3 §4 L289
 * requires are directly unit-testable:
 *  - 30s disconnect/reconnect consistency: `sync` always reconciles from the
 *    client's own last-known cursor, so calling it again after a reconnect
 *    (see `handleConnectionRestored`) converges to the same projection a
 *    client that never disconnected would have.
 *  - Dual-client same-session consistency: two independent bridges fed the
 *    same RPC responses and the same live envelopes always converge to an
 *    identical projection, because the projection is a pure function of the
 *    retained event window (see state/thread-store.ts).
 */
export class MetreThreadBridge {
  private readonly stream: ThreadStreamClient;
  private readonly historyLoader: ChatHistoryLoader;
  private readonly history = new ThreadHistoryState();

  constructor(ports: MetreThreadBridgePorts) {
    this.stream = new ThreadStreamClient({ rpc: ports.rpc });
    this.historyLoader = new ChatHistoryLoader(ports.rpc);
  }

  /** Currently retained items (history + live + optimistic echo) for a thread. Never triggers I/O. */
  projectedItems(threadId: string): readonly ThreadTurnItem[] {
    const live = projectTurnItems(this.stream.getState(threadId).events);
    this.history.pruneConfirmed(threadId, live);
    return this.history.project(threadId, live);
  }

  /** Records a local optimistic user message so it appears immediately before the gateway echoes it. */
  recordOptimisticUserMessage(threadId: string, text: string, idempotencyKey?: string): readonly ThreadTurnItem[] {
    this.history.addOptimisticUserMessage(threadId, text, {
      idempotencyKey,
      afterSequence: this.stream.getState(threadId).lastSequence,
    });
    return this.projectedItems(threadId);
  }

  /** Loads persisted `chat.history` first, then reconciles `thread.events.replay`. */
  async sync(threadId: string): Promise<readonly ThreadTurnItem[]> {
    await this.historyLoader.load(threadId, (messages) => this.history.setHistory(threadId, messages));
    await this.stream.sync(threadId);
    // Concurrent syncs coalesce into a trailing replay. Join it before projecting.
    await this.stream.waitForReplayIdle(threadId);
    return this.projectedItems(threadId);
  }

  /**
   * Applies a live envelope. On a detected sequence gap this awaits the
   * ThreadStreamClient's own catch-up replay before returning, so callers
   * always observe a consistent projection rather than a transient hole.
   */
  async ingest(envelope: ThreadEventEnvelope): Promise<readonly ThreadTurnItem[]> {
    const result = this.stream.ingestLive(envelope);
    if (result === "gap") {
      // ingestLive already started reconciliation. Preserve its ordinary trailing
      // pass, then join the actual replays instead of awaiting sync's coalesced null.
      void this.stream.sync(envelope.threadId);
      await this.stream.waitForReplayIdle(envelope.threadId);
    }
    return this.projectedItems(envelope.threadId);
  }

  /**
   * Call once the gateway transitions back to "connected" after a drop.
   * While disconnected no live envelopes can arrive, so the retained window
   * may be missing whatever happened in between; a plain `sync` closes that
   * gap the same way a fresh snapshot or delta replay always does.
   */
  async handleConnectionRestored(threadId: string): Promise<readonly ThreadTurnItem[]> {
    return this.sync(threadId);
  }
}

export type WorkspaceShortcutEffect =
  | { readonly kind: "toggle-sidebar" }
  | { readonly kind: "toggle-palette" }
  | { readonly kind: "toggle-shortcuts-help" }
  | { readonly kind: "new-session" }
  | { readonly kind: "open-find-bar" }
  | { readonly kind: "jump"; readonly key: string }
  | { readonly kind: "none" };

export interface WorkspaceShortcutContext {
  readonly visibleSessionKeys: readonly string[];
  readonly selectedKey: string | null;
}

/**
 * Pure resolution of a classified ShortcutAction into what the workspace
 * layer should do, decoupled from LitElement/DOM so it is directly
 * unit-testable (same rationale as MetreThreadBridge above). "jump-session"
 * and "cycle-session" resolve a target key via the sidebar's own
 * keyboard-nav helpers; "command-palette" and "shortcut-help" toggle their
 * Phase 1/Phase 2 live-mode overlays; actions not claimed by the workspace
 * layer (new-session, escape, submit) resolve to "none" so the router
 * reports them unhandled rather than swallowing the keystroke.
 */
export function resolveWorkspaceShortcut(
  action: ShortcutAction,
  event: Pick<ShortcutKeyEvent, "key" | "shiftKey">,
  context: WorkspaceShortcutContext,
): WorkspaceShortcutEffect {
  switch (action) {
    case "toggle-sidebar":
      return { kind: "toggle-sidebar" };
    case "command-palette":
      return { kind: "toggle-palette" };
    case "shortcut-help":
      return { kind: "toggle-shortcuts-help" };
    case "new-session":
      return { kind: "new-session" };
    case "find-in-thread":
      return context.selectedKey ? { kind: "open-find-bar" } : { kind: "none" };
    case "jump-session": {
      const digit = Number(event.key);
      const key = nthVisibleSessionKey(context.visibleSessionKeys, digit);
      return key ? { kind: "jump", key } : { kind: "none" };
    }
    case "cycle-session": {
      const direction: StepDirection = event.shiftKey ? "previous" : "next";
      const key = stepSessionKey(context.visibleSessionKeys, context.selectedKey, direction);
      return key ? { kind: "jump", key } : { kind: "none" };
    }
    default:
      return { kind: "none" };
  }
}

/** Responsive breakpoint decision driving `<metre-live-layout .splitMode>`. */
export function resolveSplitMode(viewportWidth: number): SplitMode {
  return viewportWidth < LIVE_LAYOUT_BREAKPOINT_PX ? "overlay" : "dock";
}

/** Maps a `(max-width: 919px)` matchMedia boolean onto `<metre-live-layout>`'s `SplitMode`. */
export function resolveSplitModeFromMedia(matchesNarrow: boolean): SplitMode {
  return matchesNarrow ? "overlay" : "dock";
}

/** Whether an open workbench pushes the (non-collapsed) sidebar out of view.
 * Mirrors `<metre-live-layout>`'s overlay rule that hides the sidebar drawer
 * while the workbench drawer is open, so the narrow chat column keeps its
 * width; the topbar's hamburger state and the sidebar toggle follow it. */
export function sidebarYieldsToWorkbench(splitMode: SplitMode, workbenchOpen: boolean): boolean {
  return splitMode === "overlay" && workbenchOpen;
}

/** Next `{ sidebarCollapsed, workbench closed? }` for a sidebar toggle. While the
 * workbench holds the narrow room the sidebar can't be seen (collapsed or
 * not), so the toggle always means "show the sidebar": expand it and close
 * the workbench, which is the "back to the conversation" path. */
export function nextSidebarToggle(
  sidebarCollapsed: boolean,
  splitMode: SplitMode,
  workbenchOpen: boolean,
): { readonly sidebarCollapsed: boolean; readonly closeWorkbench: boolean } {
  if (sidebarYieldsToWorkbench(splitMode, workbenchOpen)) {
    return { sidebarCollapsed: false, closeWorkbench: true };
  }
  return { sidebarCollapsed: !sidebarCollapsed, closeWorkbench: false };
}

@customElement("metre-app")
export class MetreApp extends LitElement {
  private modelValue: MetreAppModel = {
    sessions: [],
    connection: "disconnected",
    selectedKey: null,
  };
  private queueSessionRevision = 0;
  // Only a command staged by the picker is session-bound; ordinary typed drafts are untouched.
  private sessionThinkDraft: { text: string; revision: number } | null = null;
  private queueEditFocus: AbortController | null = null;
  private newSessionFocusIntent: AbortController | null = null;

  @property({ attribute: false, noAccessor: true })
  get model(): MetreAppModel {
    return this.modelValue;
  }

  set model(value: MetreAppModel) {
    const previous = this.modelValue;
    if (value.selectedKey !== previous.selectedKey) {
      // Count even an A → B → A switch coalesced into a single Lit update.
      this.queueSessionRevision++;
      if (this.sessionThinkDraft && this.composerDraft === this.sessionThinkDraft.text) {
        this.composerDraft = "/think ";
      }
      this.queueEditFocus?.abort();
    }
    this.modelValue = value;
    this.requestUpdate("model", previous);
  }

  /** Set directly by a host that already resolved a §5.3 scenario, or
   * auto-populated from `?scenario=<id>` in the URL on first update when
   * left null -- see `resolveScenarioFromQuery` and the file header. */
  @property({ attribute: false }) scenarioSnapshot: ScenarioAppSnapshot | null = null;

  @state() private items: readonly ThreadTurnItem[] = [];
  @state() private sidebarCollapsed = false;
  @state() private connectionModel: ConnectionModel = INITIAL_CONNECTION_MODEL;
  /** Which pane occupies the right-hand workbench slot; null keeps the
   * workbench slot closed. The topbar's own three buttons (总谱/差异/工作台)
   * toggle this via `handleTopbarPaneSelect`; `sessions` (W9-W10-WIRE item
   * ②'s "全部会话" sidebar-footer entry) and `compare` (item ③) are opened
   * directly by their own triggers instead, since neither is part of the
   * topbar's mutually-exclusive three-button group (`topbar-state.ts`'s
   * `TopbarPaneMode` deliberately excludes them -- see that file's header). */
  @state() private activePaneMode: PaneMode | null = null;
  private paneCloseOpener: HTMLButtonElement | null = null;
  private readonly inlineUsage = new AllSessionsUsage();
  /** Local filter pill selection for the all-sessions board (W9-W10-WIRE
   * item ②). Kept here rather than in `MetreAppModel` since it is pure
   * client-side UI state with no gateway round-trip, same as `composerDraft`. */
  @state() private allSessionsFilter: SessionFilter = "all";
  private shortcutsHelpPointerActivation: { readonly opener: HTMLButtonElement } | null = null;
  /** Active mutually-exclusive live-mode overlay (`palette` / `shortcuts-help` /
   * `settings` / `export`), or null when all overlays are closed. */
  @state() private activeOverlay: ActiveLiveOverlay = null;
  /** Where the notification dropdown hangs; measured from the bell on open. */
  @state() private notificationAnchor: NotificationDropdownAnchor = NOTIFICATION_DROPDOWN_FALLBACK;
  private notificationOpener: HTMLButtonElement | null = null;
  /** Responsive layout mode driven by `(max-width: 919px)` matchMedia. */
  @state() private splitMode: SplitMode = "dock";
  /** Tracks which `model.runtimeError` reference the user dismissed locally
   * so dismissing one card hides it while a fresh error still renders. */
  @state() private dismissedErrorRef: RawErrorInput | null = null;
  /** Optimistic local draft for `<metre-settings-panel>` edits/resets until the
   * host supplies an updated `model.settings` reference. */
  @state() private localSettingsDraft: MetreSettingsState | null = null;
  /** Optimistic local draft for `<metre-engine-menu>` selections until the host
   * supplies an updated `model.engineMenuState` reference. */
  @state() private localEngineMenuDraft: EngineMenuState | null = null;
  /** The composer's uncommitted draft text; owned here since
   * `<metre-composer-bar>` never mutates its own `value` property. */
  @state() private composerDraft = "";
  @state() private findBarOpen = false;
  private readonly liveRecap = installRecapTelemetry(this);

  private lastModelSettingsRef: MetreSettingsState | null | undefined = undefined;
  private lastModelEngineMenuRef: EngineMenuState | null | undefined = undefined;

  private readonly ensembleBoardLive = installEnsembleBoard(() => this.requestUpdate());
  private scoreMemorySession: string | null = null;
  private readonly memoryEditorLive = installMemoryEditor({
    target: this,
    getConnectionState: () => this.model.connection,
    onChange: () => this.requestUpdate(),
  });

  private bridge: MetreThreadBridge | null = null;
  private bridgeRpc: ThreadRpc | null = null;
  private syncedKey: string | null = null;
  private threadViewGeneration = 0;
  private wasConnected = false;
  private hasEverConnected = false;
  private readonly shortcutRouter = new ShortcutRouter();
  private unregisterWorkspaceLayer: (() => void) | null = null;
  /** Shared focus-layer stack for dismissible overlays (currently: the
   * engine menu's #842 Escape/focus-return contract). */
  private readonly focusManager = new FocusManager();
  private unregisterOverlayLayer: (() => void) | null = null;
  private readonly findController = new ThreadFindController({
    router: this.shortcutRouter,
    onOpenChange: (open) => {
      this.findBarOpen = open;
    },
    onRefocus: () => {
      this.shadowRoot?.querySelector<MetreFindBar>("metre-find-bar")?.focusInput();
    },
    onFallbackAction: (action, event) => this.handleWorkspaceShortcut(action, event),
  });
  private readonly resolveFindScope = (): Element | null =>
    this.shadowRoot?.querySelector("metre-timeline") ?? null;
  private narrowMediaQuery: MediaQueryList | null = null;
  private safety: SafetyAndA11yController | null = null;
  private safetyCache: { readonly basePorts: SafetyControllerPorts; readonly approvalThreadId: string } | null =
    null;

  private readonly handleNarrowMediaChange = (event: MediaQueryListEvent): void => {
    this.splitMode = resolveSplitModeFromMedia(event.matches);
  };

  private readonly handleOpenSettingsEvent = (): void => {
    this.activeOverlay = "settings";
  };

  private readonly handleOpenExportEvent = (): void => {
    this.activeOverlay = "export";
  };

  private notificationResizeFrame: number | null = null;

  private readonly handleNotificationViewportResize = (): void => {
    const view = this.ownerDocument.defaultView;
    if (!view || this.activeOverlay !== "notifications" || this.notificationResizeFrame !== null) {
      return;
    }
    const frame = view.requestAnimationFrame(() => {
      if (frame !== this.notificationResizeFrame) {
        return;
      }
      this.notificationResizeFrame = null;
      if (!this.isConnected || this.activeOverlay !== "notifications") {
        return;
      }

      // Read the current bell after responsive layout, not the one that
      // opened the tray before this frame's viewport change.
      const bell = this.shadowRoot
        ?.querySelector("metre-topbar")
        ?.shadowRoot?.querySelector<HTMLButtonElement>(".notifications-button");
      const next = notificationDropdownAnchor(bell?.getBoundingClientRect() ?? null, view.innerWidth);
      if (next.top !== this.notificationAnchor.top || next.right !== this.notificationAnchor.right) {
        this.notificationAnchor = next;
      }
    });
    this.notificationResizeFrame = frame;
  };

  private readonly handleWindowKeydown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented) {
      return;
    }
    if (this.shortcutRouter.dispatch(toShortcutKeyEvent(event, this.shadowRoot))) {
      event.preventDefault();
    }
  };

  static override styles = [scoreDetailsStyles, css`
    :host {
      display: flex;
      flex-direction: column;
      min-height: 100vh;
    }
    :host([data-live-dock-viewport]) {
      /* Definite height for the live dock: the panes scroll, not the composer. */
      height: 100vh;
      height: 100dvh;
      min-height: 0;
    }
    .layout {
      display: flex;
      flex: 1 1 auto;
      min-height: 0;
    }
    .live-shell {
      flex: 1 1 auto;
      min-height: 0;
    }
    /* Slotted into <metre-sidebar-panel>'s narrow, overflow-hidden
     * .footer-slot (~59px at the 240px sidebar, shared with the METRE mode
     * switcher, status dot and settings/more actions). Any padding/gap or a
     * visible connection label here squeezes the mode switcher below its
     * content width (its wordmark then slides under the status dot) and clips
     * the 全部会话 button. The connection text stays in this role="status"
     * container for screen readers; visually, the panel's own status dot and
     * <metre-offline-banner> already carry the connection state. */
    .sidebar-footer {
      padding: 0;
      color: var(--metre-sidebar-muted);
      font-size: 12px;
      display: flex;
      align-items: center;
      justify-content: flex-start;
      gap: 0;
    }
    .sidebar-footer-status {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
      white-space: nowrap;
    }
    .sidebar-footer-all-sessions {
      border: none;
      background: transparent;
      color: inherit;
      cursor: pointer;
      border-radius: 6px;
      padding: 2px 4px;
      flex: none;
      white-space: nowrap;
      font: inherit;
      font-size: 12px;
    }
    .sidebar-footer-all-sessions:hover {
      background: var(--metre-sidebar-hover);
    }
    .sidebar-footer-all-sessions[aria-pressed="true"] {
      background: var(--metre-accent-soft);
      color: var(--metre-accent);
      font-weight: 600;
    }
    .composer-dock {
      padding: 10px 14px;
      box-sizing: border-box;
    }
    /* Thread stage: fill .stack-stage so <metre-timeline>'s height: 100% (and
       its centred empty state) resolves against the stage, not a 21px block.
       Bars above/below the timeline keep their natural height. */
    .live-stage--thread {
      height: 100%;
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
    .live-stage--thread > * {
      flex: none;
    }
    .live-stage--thread > metre-timeline {
      flex: 1 1 auto;
      min-height: 0;
    }
    .workbench-slot {
      height: 100%;
      min-height: 0;
      display: flex;
      flex-direction: column;
    }
    .workbench-content {
      margin: 0;
      padding: 12px 14px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12.5px;
      line-height: 1.5;
      white-space: pre-wrap;
      word-break: break-word;
      color: var(--metre-text);
    }
    .overlay-backdrop {
      position: fixed;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: rgba(0, 0, 0, 0.36);
      z-index: 160;
      padding: 16px;
      box-sizing: border-box;
    }
    ${memoryOverlayStyles}
    /* Notification center hangs from the topbar bell (not a centred modal):
       a transparent full-screen layer catches the outside click. */
    .notification-dropdown-layer {
      position: fixed;
      inset: 0;
      z-index: 160;
    }
    .notification-dropdown {
      position: absolute;
      width: min(360px, calc(100vw - 24px));
      max-height: min(480px, calc(100vh - 72px));
      overflow-y: auto;
    }
    .live-error-banner {
      padding: 10px 14px 0;
      box-sizing: border-box;
    }
    ${recapTelemetryStyles}
    .live-compare-dock {
      padding: 10px 14px 0;
      box-sizing: border-box;
    }
    .stage {
      display: flex;
      flex-direction: column;
      min-height: 0;
      min-width: 0;
      flex: 1 1 auto;
      overflow: hidden;
    }
    .write-guard {
      margin: 0;
      padding: 6px 12px;
      font-size: 12.5px;
      color: var(--metre-danger);
    }
    .metre-stage {
      flex: 1 1 auto;
      min-height: 180px;
    }
    .scenario-topbar {
      flex: none;
      height: var(--topbar-h, 48px);
      position: relative;
      z-index: 20;
    }
    .layout--split {
      position: relative;
    }
    .scenario-workbench {
      flex: 0 0 auto;
      width: clamp(320px, 38%, 480px);
      border-left: 1px solid var(--metre-line);
      background: var(--metre-surface);
      min-height: 0;
      overflow: hidden;
    }
    /* 总谱面板正文与 .workbench-content 同一内边距，不贴面板左边框。 */
    .scenario-summary-body {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 8px;
      padding: 12px 14px;
      box-sizing: border-box;
    }
    .scenario-summary-body h3,
    .scenario-summary-body p {
      margin: 0;
    }
    .scenario-summary-nav-toggle {
      background: var(--metre-surface);
      color: var(--metre-text);
      border: 1px solid var(--metre-line-strong);
      border-radius: 6px;
      padding: 4px 10px;
      font-size: 12.5px;
      cursor: pointer;
    }
    @media (max-width: 919px) {
      .scenario-workbench {
        position: absolute;
        inset: 0 0 0 auto;
        width: min(360px, 85vw);
        z-index: 10;
        box-shadow: -8px 0 24px rgba(0, 0, 0, 0.16);
      }
    }
    .scenario-timeline {
      width: 100%;
      max-width: 760px;
      margin: 0 auto;
      padding: 16px 24px;
      box-sizing: border-box;
      flex: 1 1 auto;
      overflow-y: auto;
    }
    .scenario-diff {
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      flex-direction: column;
    }
    .scenario-diff metre-diff-panel {
      flex: 1 1 auto;
      min-height: 0;
    }
    .session-think-draft {
      max-inline-size: 100%;
      align-self: flex-start;
    }
    .session-think-draft,
    .compare-trigger-btn,
    .compare-close-btn {
      background: var(--metre-surface);
      color: var(--metre-text);
      border: 1px solid var(--metre-line-strong);
      border-radius: 999px;
      padding: 3px 10px;
      font-size: 12px;
      line-height: 1.4;
      cursor: pointer;
    }
    .compare-trigger-btn:disabled {
      color: var(--metre-muted);
      cursor: not-allowed;
      opacity: 0.6;
    }
    .live-compare-actions {
      display: flex;
      justify-content: flex-end;
      padding: 6px 0 0;
    }
    .scenario-compare {
      flex: 1 1 auto;
      min-height: 0;
      padding: 16px 24px;
      box-sizing: border-box;
      overflow: auto;
    }
    .scenario-ask {
      width: min(560px, calc(100% - 32px));
      margin: 32px auto;
    }
    .scenario-approval-dock {
      width: min(440px, calc(100% - 32px));
      margin: auto auto 16px;
      border: 1px solid var(--metre-line);
      border-radius: 10px;
      background: var(--metre-surface);
      overflow: hidden;
    }
    .scenario-bar {
      flex: none;
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
      padding: 8px 16px;
      border-top: 1px solid var(--metre-line);
      background: var(--metre-surface);
    }
    .metre-tempo {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex: none;
      padding: 4px 10px;
      border: 1px solid var(--metre-line-strong);
      border-radius: 999px;
      background: var(--metre-surface);
      font-size: 12.5px;
      color: var(--metre-muted);
      overflow: visible;
    }
    .ensemble-board {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 16px 24px;
      flex: 1 1 auto;
      min-height: 0;
      overflow: auto;
    }
    .ensemble-table {
      width: 100%;
      border-collapse: collapse;
    }
    .ensemble-table th,
    .ensemble-table td {
      text-align: left;
      padding: 6px 10px;
      border-bottom: 1px solid var(--metre-line);
      font-size: 13px;
    }
    .offline-write-button {
      margin: 10px 16px 0;
      align-self: flex-start;
      border: 1px solid var(--metre-line-strong);
      background: var(--metre-surface);
      color: var(--metre-text);
      border-radius: 6px;
      padding: 6px 14px;
      cursor: pointer;
    }
    .offline-write-button:disabled {
      cursor: not-allowed;
      color: var(--metre-muted);
      opacity: 0.72;
    }
  `];

  override connectedCallback(): void {
    super.connectedCallback();
    this.syncMemoryEditor();
    this.syncEnsembleBoard();
    this.requestUpdate();
    this.unregisterWorkspaceLayer = this.shortcutRouter.registerLayer({
      id: "workspace",
      isActive: () => true,
      handle: (action, event) => this.handleWorkspaceShortcut(action, event),
    });
    // Generic Escape-closes-the-top-overlay wiring for the shared
    // FocusManager (#842) and Phase 2 live overlays: EngineMenuController
    // pushes/pops layers on focusManager; otherwise Escape closes the active
    // live overlay (palette / shortcuts-help / settings / export).
    this.unregisterOverlayLayer = this.shortcutRouter.registerLayer({
      id: "overlay",
      isActive: () => this.focusManager.depth > 0 || this.activeOverlay !== null,
      handle: (action) => {
        if (action !== "escape") {
          return false;
        }
        if (this.focusManager.popTopLayer()) {
          return true;
        }
        if (this.activeOverlay !== null) {
          this.activeOverlay = null;
          return true;
        }
        return false;
      },
    });
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      this.narrowMediaQuery = window.matchMedia(`(max-width: ${LIVE_LAYOUT_BREAKPOINT_PX - 1}px)`);
      this.splitMode = resolveSplitModeFromMedia(this.narrowMediaQuery.matches);
      if (typeof this.narrowMediaQuery.addEventListener === "function") {
        this.narrowMediaQuery.addEventListener("change", this.handleNarrowMediaChange);
      }
    }
    this.addEventListener("metre-open-settings", this.handleOpenSettingsEvent);
    this.addEventListener("metre-open-export", this.handleOpenExportEvent);
    this.findController.connect();
    window.addEventListener("keydown", this.handleWindowKeydown, true);
    window.addEventListener("resize", this.handleNotificationViewportResize);
    this.maybeLoadScenarioFromUrl();
  }

  override disconnectedCallback(): void {
    this.inlineUsage.sync(null);
    this.threadViewGeneration += 1;
    this.queueEditFocus?.abort();
    this.queueEditFocus = null;
    this.newSessionFocusIntent?.abort();
    this.newSessionFocusIntent = null;
    this.memoryEditorLive.dispose();
    this.ensembleBoardLive.dispose();
    this.scoreMemorySession = null;
    window.removeEventListener("keydown", this.handleWindowKeydown, true);
    window.removeEventListener("resize", this.handleNotificationViewportResize);
    if (this.notificationResizeFrame !== null) {
      this.ownerDocument.defaultView?.cancelAnimationFrame(this.notificationResizeFrame);
      this.notificationResizeFrame = null;
    }
    this.removeEventListener("metre-open-settings", this.handleOpenSettingsEvent);
    this.removeEventListener("metre-open-export", this.handleOpenExportEvent);
    if (this.narrowMediaQuery && typeof this.narrowMediaQuery.removeEventListener === "function") {
      this.narrowMediaQuery.removeEventListener("change", this.handleNarrowMediaChange);
    }
    this.narrowMediaQuery = null;
    this.unregisterWorkspaceLayer?.();
    this.unregisterWorkspaceLayer = null;
    this.unregisterOverlayLayer?.();
    this.unregisterOverlayLayer = null;
    this.findController.disconnect();
    this.safety?.dispose();
    this.safety = null;
    this.safetyCache = null;
    super.disconnectedCallback();
  }

  private syncMemoryEditor(): void {
    this.memoryEditorLive.sync({
      rpc: this.model.rpc ?? null,
      sessionKey: this.model.selectedKey,
      locked: Boolean(this.model.locked || this.model.lockStatus?.locked),
    });
  }

  private syncEnsembleBoard(): void {
    this.ensembleBoardLive.sync({
      rpc: this.model.rpc ?? null,
      sessionKey: this.model.selectedKey,
      connected: this.model.connection === "connected",
      locked: Boolean(this.model.locked || this.model.lockStatus?.locked),
    });
  }

  private loadScoreMemory(): void {
    const session = this.model.selectedKey;
    if (
      this.activePaneMode !== "score" ||
      this.model.connection !== "connected" ||
      this.model.locked ||
      this.model.lockStatus?.locked ||
      !session
    ) {
      this.scoreMemorySession = null;
      return;
    }
    if (this.scoreMemorySession !== session) {
      this.scoreMemorySession = session;
      this.dispatchEvent(new CustomEvent<void>("metre-memory-open", { bubbles: true, composed: true }));
    }
  }

  override willUpdate(changed: PropertyValues): void {
    this.maybeLoadScenarioFromUrl();
    this.toggleAttribute(
      "data-live-dock-viewport",
      this.scenarioSnapshot === null && this.splitMode === "dock",
    );
    if (this.isConnected) {
      if (changed.has("model")) {
        this.inlineUsage.sync(this.model);
        this.syncMemoryEditor();
        this.syncEnsembleBoard();
      }
      if (changed.has("model") || changed.has("activePaneMode")) {
        this.loadScoreMemory();
      }
    }
    if (changed.has("model")) {
      const previous = changed.get("model") as MetreAppModel | undefined;
      if (
        previous?.selectedKey !== this.model.selectedKey ||
        previous?.connection !== this.model.connection ||
        previous?.rpc !== this.model.rpc
      ) {
        this.threadViewGeneration += 1;
      }
      if (this.model.settings !== this.lastModelSettingsRef) {
        this.lastModelSettingsRef = this.model.settings;
        this.localSettingsDraft = null;
      }
      if (this.model.engineMenuState !== this.lastModelEngineMenuRef) {
        this.lastModelEngineMenuRef = this.model.engineMenuState;
        this.localEngineMenuDraft = null;
      }
    }
  }

  private maybeLoadScenarioFromUrl(): void {
    if (this.scenarioSnapshot !== null) {
      return;
    }
    if (typeof window === "undefined" || typeof window.location !== "object" || window.location === null) {
      return;
    }
    const snapshot = resolveScenarioFromQuery(window.location.search);
    if (snapshot) {
      this.scenarioSnapshot = snapshot;
    }
  }

  /** Called by the bootstrap to reflect a newly observed thread event. */
  onThreadEvent(envelope: ThreadEventEnvelope): void {
    this.liveRecap.notifyThreadEvent();
    const bridge = this.ensureBridge();
    if (!bridge) {
      return;
    }
    const generation = this.threadViewGeneration;
    void bridge.ingest(envelope).then(() => {
      if (
        generation === this.threadViewGeneration &&
        this.isConnected &&
        this.model.connection === "connected" &&
        this.bridge === bridge &&
        this.bridgeRpc === this.model.rpc &&
        envelope.threadId === this.model.selectedKey
      ) {
        this.items = bridge.projectedItems(envelope.threadId);
      }
    });
  }

  /** Updates the draft; an edit from a focused row of this composer can also return focus. */
  setComposerDraft(text: string, focusOrigin?: Element): void {
    this.sessionThinkDraft = null;
    this.composerDraft = text;
    if (!focusOrigin) {
      return;
    }
    const doc = this.ownerDocument;
    const composer = this.renderRoot.querySelector<MetreComposerBar>("metre-composer-bar");
    const ownStrip = composer?.shadowRoot?.querySelector("metre-queue-strip");
    const origin = deepActiveElement(doc);
    if (
      origin !== focusOrigin ||
      origin.getRootNode() !== ownStrip?.shadowRoot ||
      !origin.closest(".row")
    ) {
      return;
    }
    this.queueEditFocus?.abort();
    const focusIntent = new AbortController();
    this.queueEditFocus = focusIntent;
    const sessionRevision = this.queueSessionRevision;
    const isUnfocused = (element: Element | null): boolean =>
      element === null || element === doc.body || element === doc.documentElement;
    doc.addEventListener(
      "focusin",
      () => {
        const focused = deepActiveElement(doc);
        if (focused !== origin && !isUnfocused(focused)) {
          focusIntent.abort();
        }
      },
      { capture: true, signal: focusIntent.signal },
    );
    void this.updateComplete
      .then(async () => {
        const bar = this.renderRoot.querySelector<MetreComposerBar>("metre-composer-bar");
        await bar?.updateComplete;
        if (
          focusIntent.signal.aborted ||
          !bar?.isConnected ||
          this.queueSessionRevision !== sessionRevision
        ) {
          return;
        }
        const focused = deepActiveElement(doc);
        if (focused === origin || (!origin.isConnected && isUnfocused(focused))) {
          focusIntent.abort();
          bar.focusInput();
        }
      })
      .finally(() => {
        focusIntent.abort();
        if (this.queueEditFocus === focusIntent) {
          this.queueEditFocus = null;
        }
      });
  }

  /** Called by the bootstrap right before `chat.send` to echo the user message optimistically. */
  recordOptimisticUserMessage(threadId: string, text: string, idempotencyKey?: string): void {
    const bridge = this.ensureBridge();
    if (!bridge) {
      return;
    }
    const items = bridge.recordOptimisticUserMessage(threadId, text, idempotencyKey);
    if (threadId === this.model.selectedKey) {
      this.items = items;
    }
  }

  /** Reconciles a single thread (used by multi-session reconnect catch-up for primary & watched threads). */
  async syncThread(threadId: string): Promise<readonly ThreadTurnItem[]> {
    const bridge = this.ensureBridge();
    if (!bridge) {
      return [];
    }
    const items = await bridge.handleConnectionRestored(threadId);
    if (threadId === this.model.selectedKey) {
      this.items = items;
    }
    return items;
  }

  override updated(changed: PropertyValues): void {
    if (!changed.has("model")) {
      return;
    }
    this.ensureSafety();

    const connectionStep = deriveConnectionModel(
      this.connectionModel,
      this.model.connection,
      this.hasEverConnected,
    );
    this.connectionModel = connectionStep.model;
    this.hasEverConnected = connectionStep.hasEverConnected;

    const bridge = this.ensureBridge();
    const key = this.model.selectedKey;
    const isConnected = this.model.connection === "connected";
    const justReconnected = isConnected && !this.wasConnected;
    this.wasConnected = isConnected;

    if (!key) {
      this.syncedKey = null;
      this.findController.close(false);
      if (this.items.length > 0) {
        this.items = [];
      }
      return;
    }
    if (!bridge) {
      return;
    }
    if (key !== this.syncedKey) {
      this.syncedKey = key;
      this.items = bridge.projectedItems(key);
      void bridge.sync(key).then((items) => {
        if (key === this.model.selectedKey) {
          this.items = items;
        }
      });
      return;
    }
    if (justReconnected) {
      void bridge.handleConnectionRestored(key).then((items) => {
        if (key === this.model.selectedKey) {
          this.items = items;
        }
      });
    }
  }

  override render(): TemplateResult {
    if (this.scenarioSnapshot) {
      return renderScenario(this.scenarioSnapshot, this.focusManager, HOME_STAGE_DEFAULT_MODEL, this.splitMode);
    }
    return this.renderLive();
  }

  /** The real-time shell: assembles the already-merged standalone layers
   * into `<metre-live-layout>`'s six named slots -- see the file header. */
  private renderLive(): TemplateResult {
    const roots = buildSessionTree(this.model.sessions);
    const guard = writeGuard(this.connectionModel.status);
    const compareModels = this.resolveCompareModels();
    const selectedKey = this.model.selectedKey;
    // Choosing inherit can leave the effective browser tier unchanged. Compare with
    // the chip's live value, not Lit's previous binding, after it commits the choice.
    const tempoTier = this.model.composerLive?.tempoTier ?? "off";
    const runningCount = this.model.sessions.filter((session) => session.hasActiveRun === true).length;

    return html`
      <metre-offline-banner
        .model=${this.connectionModel}
        @retry-requested=${() => this.model.onManualRetry?.()}
      ></metre-offline-banner>
      <metre-live-layout
        class="live-shell"
        .splitMode=${this.splitMode}
        ?sidebar-open=${!this.sidebarCollapsed}
        ?workbench-open=${this.activePaneMode !== null}
      >
        <metre-topbar
          slot="topbar"
          .sessionLabel=${this.currentSessionLabel()}
          .runningCount=${runningCount}
          .activePaneMode=${this.activePaneMode}
          .locked=${Boolean(this.model.locked || this.model.lockStatus?.locked)}
          .theme=${this.model.theme ?? "light"}
          ?sidebar-expanded=${!this.sidebarCollapsed &&
          !sidebarYieldsToWorkbench(this.splitMode, this.activePaneMode !== null)}
          @metre-topbar-sidebar-toggle=${() => this.toggleSidebar()}
          @metre-topbar-pane-select=${(event: TopbarPaneSelectEvent) => this.handleTopbarPaneSelect(event)}
          @metre-topbar-shortcuts-help=${(event: TopbarShortcutsHelpEvent) => {
            this.toggleShortcutsHelp(event.detail?.pointerOpener);
          }}
          @metre-topbar-notifications=${(event: Event) => this.toggleNotificationTray(event)}
          .unreadCount=${unreadNotificationCount({ items: this.model.notifications ?? [] })}
          .notificationsExpanded=${this.activeOverlay === "notifications"}
        ></metre-topbar>
        <metre-sidebar-panel
          slot="sidebar"
          .roots=${roots}
          .selectedKey=${selectedKey}
          .filter=${this.model.sidebarActions?.filter ?? "all"}
          .metaByKey=${this.model.sidebarActions?.metaByKey ?? new Map()}
          .pendingSessionKeys=${this.model.sidebarActions?.pendingKeys ?? new Set()}
          .lastErrorByKey=${this.model.sidebarActions?.lastErrorByKey ?? new Map()}
          @metre-sidebar-select=${(event: CustomEvent<SidebarSessionEventDetail>) =>
            this.emitSessionJump(event.detail.key)}
          @metre-sidebar-new=${() =>
            this.dispatchEvent(new CustomEvent("metre-new-session", { bubbles: true, composed: true }))}
          @metre-sidebar-close=${() => this.setSidebarCollapsed(true)}
          @metre-sidebar-toggle-pin=${(event: CustomEvent<SidebarSessionEventDetail>) =>
            this.model.sidebarActions?.togglePin(event.detail.key)}
          @metre-sidebar-toggle-archive=${(event: CustomEvent<SidebarSessionEventDetail>) =>
            this.model.sidebarActions?.toggleArchive(event.detail.key)}
          @metre-sidebar-rename=${(event: CustomEvent<SidebarRenameEventDetail>) =>
            this.model.sidebarActions?.renameSession(event.detail.key, event.detail.label)}
          @metre-sidebar-delete=${(event: CustomEvent<SidebarSessionEventDetail>) =>
            this.model.sidebarActions?.deleteSession(event.detail.key)}
          @metre-sidebar-filter-change=${(event: CustomEvent<SidebarFilterChangeEventDetail>) =>
            this.model.sidebarActions?.setFilter(event.detail.filter)}
        >
          <div class="sidebar-footer" slot="footer" role="status">
            <span class="sidebar-footer-status">${connectionLabel(this.model.connection)}</span>
            <button
              type="button"
              class="sidebar-footer-all-sessions"
              aria-pressed=${this.activePaneMode === "sessions"}
              @click=${this.toggleAllSessionsBoard}
            >
              全部会话
            </button>
          </div>
        </metre-sidebar-panel>
        <div slot="stage" class=${selectedKey ? "live-stage live-stage--thread" : "live-stage"}>
          ${this.renderLiveStage(selectedKey, guard)}
        </div>
        <div slot="composer" class="composer-dock">
          <metre-composer-bar
            .value=${this.composerDraft}
            .sendKey=${this.localSettingsDraft?.sendKey ?? this.model.composerLive?.sendKey ?? this.model.settings?.sendKey ?? "enter"}
            .queuedItems=${this.model.composerLive?.queuedItems ?? []}
            .queueSessionRevision=${this.queueSessionRevision}
            .queuePaused=${this.model.composerLive?.queuePaused ?? false}
            .attachments=${this.model.composerLive?.attachments ?? INITIAL_ATTACHMENT_MODEL}
            .quotedReply=${this.model.composerLive?.quotedReply ?? NO_QUOTED_REPLY}
            .slashCommands=${this.model.composerLive?.slashCommands ?? []}
            ?streaming=${Boolean(this.model.streaming)}
            ?disabled=${guard.disabled || Boolean(this.model.compareSendLocked)}
            usage-ratio=${composerUsageRatio(this.model.telemetrySummary ?? this.liveRecap.fields()?.telemetrySummary)}
            connection-state=${composerConnectionState(this.connectionModel.status)}
            @metre-composer-input=${(event: CustomEvent<ComposerInputEventDetail>) => {
              this.sessionThinkDraft = null;
              this.composerDraft = event.detail.value;
            }}
            @metre-composer-submit=${(event: CustomEvent<ComposerSubmitEventDetail>) =>
              this.handleComposerSubmit(event)}
            @metre-composer-abort=${() => this.handleComposerAbort()}
          >
            ${this.model.engineMenuState
              ? html`<metre-engine-menu
                  slot="leading"
                  .focusManager=${this.focusManager}
                  .menuState=${this.localEngineMenuDraft ?? this.model.engineMenuState}
                  @engine-select=${(event: CustomEvent<{ state: EngineMenuState }>) =>
                    this.handleEngineMenuUpdate(event.detail.state)}
                  @engine-model-select=${(event: CustomEvent<{ state: EngineMenuState }>) =>
                    this.handleEngineMenuUpdate(event.detail.state)}
                ></metre-engine-menu>`
              : nothing}
            ${selectedKey && !this.model.compareModel && !this.model.compareActive
              ? html`<button
                  type="button"
                  slot="leading"
                  class="compare-trigger-btn"
                  data-testid="compare-start-btn"
                  ?disabled=${guard.disabled ||
                  this.composerDraft.trim().length === 0 ||
                  compareModels === null}
                  title=${compareModels === null
                    ? "需要至少两个可用模型才能并排对比"
                    : "用两个模型并排对比回答"}
                  @click=${() => this.handleCompareStart(selectedKey)}
                >并排答</button>`
              : nothing}
            ${this.model.compareActive
              ? html`<button
                  type="button"
                  slot="leading"
                  class="compare-trigger-btn"
                  data-testid="compare-abort-btn"
                  @click=${() =>
                    this.dispatchEvent(
                      new CustomEvent("metre-compare-abort", { bubbles: true, composed: true, detail: {} }),
                    )}
                >停止对比</button>`
              : nothing}
            ${this.renderSessionThinkDraftPicker()}
            <metre-tempo-chip
              slot="tempo"
              .tier=${liveProperty(tempoTier)}
            ></metre-tempo-chip>
            <metre-draft-stash
              slot="stash"
              .draft=${this.composerDraft}
              .sessionKey=${selectedKey ?? ""}
              @metre-draft-stash-change=${(event: CustomEvent<DraftStashChangeDetail>) =>
                this.handleDraftStashChange(event.detail.value)}
            ></metre-draft-stash>
            ${this.model.safety
              ? ((safety) => {
                  const permProps = resolveLivePermChipsProps({
                    selectedEngineId: this.model.engineMenuState?.selectedEngineId,
                    shellDisabled:
                      guard.disabled || this.model.locked || this.model.lockStatus?.locked !== false,
                    safetyRuntimePolicy: safety.runtimePolicy,
                    execApprovalsGateway: safety.execApprovalsGateway,
                    selectedRuntimeMode: this.model.selectedRuntimeMode,
                  });
                  return html`<metre-perm-chips
                    slot="leading"
                    .gateway=${permProps.gateway}
                    .runtimePolicy=${permProps.runtimePolicy}
                    .externalOnly=${permProps.externalOnly}
                    .runtimeMode=${permProps.runtimeMode}
                    .disabled=${permProps.disabled}
                    @metre-runtime-mode-change=${(event: CustomEvent<{ modeId: RuntimeModeId }>) =>
                      this.model.onRuntimeModeChange?.(event.detail.modeId)}
                  ></metre-perm-chips>`;
                })(this.model.safety)
              : nothing}
          </metre-composer-bar>
        </div>
        ${this.activePaneMode !== null
          ? html`<div
              slot="workbench"
              class="workbench-slot"
              @workbench-close=${(event: Event) => this.closeLivePane(event)}
            >
              ${this.renderWorkbenchSlot()}
            </div>`
          : nothing}
        ${this.renderLiveOverlays(selectedKey)}
      </metre-live-layout>
    `;
  }

  private renderLiveOverlays(selectedKey: string | null): TemplateResult {
    const memoryEditor = this.model.memoryEditor ?? this.memoryEditorLive.getSnapshot();
    const approvalQueue = this.model.approvalQueue ?? null;
    const approvalController = this.model.approvalController ?? null;
    const lockStatus = this.model.lockStatus ?? null;
    const lockController = this.model.lockController ?? null;
    const toasts = this.model.toasts ?? [];

    return html`
      ${this.activeOverlay === "palette"
        ? html`<metre-command-palette
            slot="overlay"
            open
            .candidates=${this.commandPaletteCandidates()}
            @metre-command-run=${(event: CustomEvent<CommandRunEventDetail>) =>
              this.handleCommandRun(event)}
            @metre-command-close=${() => {
              this.activeOverlay = closeLiveOverlay(this.activeOverlay, "palette");
            }}
          ></metre-command-palette>`
        : nothing}
      ${this.activeOverlay === "shortcuts-help"
        ? html`<metre-shortcuts-help
            slot="overlay"
            open
            .pointerOpener=${this.shortcutsHelpPointerActivation?.opener ?? null}
            @close-requested=${() => {
              this.activeOverlay = closeLiveOverlay(this.activeOverlay, "shortcuts-help");
            }}
          ></metre-shortcuts-help>`
        : nothing}
      ${this.activeOverlay === "notifications"
        ? html`<div
            slot="overlay"
            class="notification-dropdown-layer"
            @click=${(event: MouseEvent) => {
              if (event.target === event.currentTarget) {
                this.activeOverlay = closeLiveOverlay(this.activeOverlay, "notifications");
              }
            }}
          >
            <metre-notification-center
              class="notification-dropdown"
              style=${`top:${this.notificationAnchor.top}px;right:${this.notificationAnchor.right}px`}
              .returnFocusTo=${this.notificationOpener}
              .items=${this.model.notifications ?? []}
              @notification-mark-read=${(event: CustomEvent<{ id: string }>) =>
                this.emitNotificationAction("metre-notification-mark-read", event.detail)}
              @notification-mark-all-read=${() =>
                this.emitNotificationAction("metre-notification-mark-all-read")}
              @notification-clear=${(event: CustomEvent<{ id: string }>) =>
                this.emitNotificationAction("metre-notification-clear", event.detail)}
              @notification-clear-all=${() =>
                this.emitNotificationAction("metre-notification-clear-all")}
            ></metre-notification-center>
          </div>`
        : nothing}
      ${this.activeOverlay === "settings"
        ? html`<div
            slot="overlay"
            class="overlay-backdrop"
            @click=${(event: MouseEvent) => {
              if (event.target === event.currentTarget) {
                this.activeOverlay = closeLiveOverlay(this.activeOverlay, "settings");
              }
            }}
          >
            <metre-settings-panel
              .model=${resolveEffectiveSettings(this.model.settings, this.localSettingsDraft)}
              @metre-settings-change=${(event: CustomEvent<{ settings: MetreSettingsState }>) =>
                this.handleSettingsUpdate(event.detail.settings)}
              @metre-settings-reset=${(event: CustomEvent<{ settings: MetreSettingsState }>) =>
                this.handleSettingsUpdate(event.detail.settings)}
              @metre-settings-close=${() => {
                this.activeOverlay = closeLiveOverlay(this.activeOverlay, "settings");
              }}
            ></metre-settings-panel>
          </div>`
        : nothing}
      ${this.activeOverlay === "export"
        ? html`<metre-export-dialog
            slot="overlay"
            open
            .sessionTitle=${this.currentSessionLabel() ?? "会话"}
            .threadId=${selectedKey ?? ""}
            .items=${this.items}
            @metre-export-close=${() => {
              this.activeOverlay = closeLiveOverlay(this.activeOverlay, "export");
            }}
            @metre-export-confirm=${() => {
              this.activeOverlay = closeLiveOverlay(this.activeOverlay, "export");
            }}
          ></metre-export-dialog>`
        : nothing}
      ${this.activeOverlay === "memory"
        ? html`<div
            slot="overlay"
            class="overlay-backdrop"
            @click=${(event: Event) => {
              if (event.target === event.currentTarget) {
                this.activeOverlay = closeLiveOverlay(this.activeOverlay, "memory");
              }
            }}
          >
            <section class="memory-overlay-card" role="dialog" aria-label="项目记忆">
              <header class="memory-overlay-head">
                <strong>项目记忆</strong>
                <button
                  type="button"
                  aria-label="关闭项目记忆"
                  @click=${() => {
                    this.activeOverlay = closeLiveOverlay(this.activeOverlay, "memory");
                  }}
                >
                  关闭
                </button>
              </header>
              ${memoryEditor?.supported === false
                ? html`<p class="memory-overlay-error" role="alert">记忆服务未启用</p>`
                : html`
                    ${memoryEditor?.loading
                      ? html`<p class="memory-overlay-status" role="status">正在加载项目记忆…</p>`
                      : nothing}
                    ${memoryEditor?.error
                      ? html`<p class="memory-overlay-error" role="alert">${memoryEditor.error}</p>`
                      : nothing}
                    ${keyed(
                      this.model.selectedKey,
                      html`<metre-memory-editor .items=${memoryEditor?.items ?? []}></metre-memory-editor>`,
                    )}
                  `}
            </section>
          </div>`
        : nothing}
      ${canRenderLiveApprovalModal(approvalQueue, approvalController)
        ? html`<metre-approval-modal
            slot="overlay"
            .queue=${approvalQueue!}
            .controller=${approvalController}
            .onQueueChanged=${this.model.onApprovalQueueChanged ?? null}
          ></metre-approval-modal>`
        : nothing}
      ${canRenderLiveLockGate(lockStatus, lockController)
        ? html`<metre-lock-gate
            slot="overlay"
            .status=${lockStatus}
            .controller=${lockController}
            .onUnlocked=${this.model.onLockUnlocked ?? null}
            .onCancel=${this.model.onLockCancel ?? null}
            .dismissible=${Boolean(this.model.onLockCancel)}
          ></metre-lock-gate>`
        : nothing}
      ${toasts.length > 0
        ? html`<metre-toast
            slot="overlay"
            .items=${toasts}
            .onDismiss=${(id: string) =>
              this.dispatchEvent(
                new CustomEvent<{ id: string }>("metre-toast-dismiss", {
                  detail: { id },
                  bubbles: true,
                  composed: true,
                }),
              )}
            .onAction=${(id: string, actionId: string) =>
              this.dispatchEvent(
                new CustomEvent<{ id: string; actionId: string }>("metre-toast-action", {
                  detail: { id, actionId },
                  bubbles: true,
                  composed: true,
                }),
              )}
            .onPauseRequested=${(id: string) =>
              this.dispatchEvent(
                new CustomEvent<{ id: string }>("metre-toast-pause", {
                  detail: { id },
                  bubbles: true,
                  composed: true,
                }),
              )}
            .onResumeRequested=${(id: string) =>
              this.dispatchEvent(
                new CustomEvent<{ id: string }>("metre-toast-resume", {
                  detail: { id },
                  bubbles: true,
                  composed: true,
                }),
              )}
          ></metre-toast>`
        : nothing}
    `;
  }

  private renderLiveStage(
    selectedKey: string | null,
    guard: { readonly disabled: boolean; readonly reason: string | null },
  ): TemplateResult {
    const liveSummary = this.liveRecap.fields();
    const recap = this.model.recap ?? liveSummary?.recap;
    const telemetry = this.model.telemetrySummary ?? liveSummary?.telemetrySummary;
    const runtimeError =
      this.model.runtimeError && this.model.runtimeError !== this.dismissedErrorRef
        ? this.model.runtimeError
        : null;
    const errorBanner = runtimeError
      ? html`<div class="live-error-banner">
          <metre-error-card
            .error=${runtimeError}
            retryable
            @metre-error-retry=${() => this.model.onManualRetry?.()}
            @metre-error-home=${() =>
              this.dispatchEvent(new CustomEvent("metre-new-session", { bubbles: true, composed: true }))}
            @metre-error-dismiss=${() => {
              this.dismissedErrorRef = runtimeError;
            }}
          ></metre-error-card>
        </div>`
      : nothing;

    if (!selectedKey) {
      const homeStage = html`<metre-home-stage .model=${HOME_STAGE_DEFAULT_MODEL}></metre-home-stage>`;
      if (!recap) {
        return html`
          ${errorBanner}
          ${homeStage}
        `;
      }
      return html`
        ${errorBanner}
        <div class="live-home-recap">
          <metre-recap-bar
            .model=${recap}
            @metre-recap-close=${() => this.handleRecapClose()}
          ></metre-recap-bar>
        </div>
        <div class="live-home-stage">${homeStage}</div>
      `;
    }
    const sessionMeta = this.currentSessionMeta();
    return html`
      ${errorBanner}
      ${sessionMeta
        ? keyed(
            selectedKey,
            html`<metre-session-meta
              .model=${sessionMeta}
              @metre-session-meta-rename=${(event: CustomEvent<SessionMetaRenameDetail>) =>
                this.emitSessionRename(selectedKey, event.detail)}
            ></metre-session-meta>`,
          )
        : nothing}
      ${telemetry
        ? html`<metre-telemetry-bar
            .context=${telemetry.context}
            .latency=${telemetry.latency}
            .usage=${telemetry.usage}
          ></metre-telemetry-bar>`
        : nothing}
      ${this.findBarOpen
        ? html`<metre-find-bar
            open
            .theme=${this.model.theme ?? "light"}
            .scopeResolver=${this.resolveFindScope}
            .refreshKey=${this.items}
            @metre-find-close=${() => this.findController.close(true)}
          ></metre-find-bar>`
        : nothing}
      <metre-timeline
        .items=${this.items}
        .backgroundJobs=${this.model.backgroundJobs ?? []}
        .sessionKey=${selectedKey}
      ></metre-timeline>
      ${this.model.compareModel
        ? html`<div class="live-compare-dock">
            <metre-compare .model=${this.model.compareModel}></metre-compare>
            ${!this.model.compareActive
              ? html`<div class="live-compare-actions">
                  <button
                    type="button"
                    class="compare-close-btn"
                    data-testid="compare-reset-btn"
                    @click=${() =>
                      this.dispatchEvent(new CustomEvent("metre-compare-reset", { bubbles: true, composed: true }))}
                  >关闭对比</button>
                </div>`
              : nothing}
          </div>`
        : nothing}
      ${guard.disabled ? html`<p class="write-guard" role="status">${guard.reason}</p>` : nothing}
      ${!guard.disabled && this.model.compareSendLocked
        ? html`<p class="write-guard" role="status">并排对比进行中，暂不可发送普通消息或附件</p>`
        : nothing}
    `;
  }

  private renderWorkbenchSlot(): TemplateResult | typeof nothing {
    switch (this.activePaneMode) {
      case "sessions":
        return html`<metre-all-sessions-board
          .view=${buildAllSessionsView(this.model.sessions, this.allSessionsFilter)}
          .filter=${this.allSessionsFilter}
          .selectedKey=${this.model.selectedKey}
          .usageByKey=${this.model.allSessionsUsageByKey ?? this.inlineUsage.rows}
          .usageLoadingKeys=${this.model.allSessionsUsageLoadingKeys ?? this.inlineUsage.loading}
          .usageErrorsByKey=${this.model.allSessionsUsageErrorsByKey ?? this.inlineUsage.errors}
          @metre-all-sessions-filter=${(event: CustomEvent<{ filter: SessionFilter }>) => {
            this.allSessionsFilter = event.detail.filter;
          }}
          @metre-all-sessions-select=${(event: CustomEvent<{ sessionKey: string }>) =>
            this.emitSessionJump(event.detail.sessionKey)}
          @metre-all-sessions-expand-usage=${(event: CustomEvent<{ sessionKey: string; expanded: boolean }>) => {
            if (event.detail.expanded) {
              const { sessionKey } = event.detail;
              if (this.model.onExpandAllSessionsUsage) {
                this.model.onExpandAllSessionsUsage(sessionKey);
              } else if (this.isConnected) {
                void this.inlineUsage.expand(this.model, sessionKey, () => this.requestUpdate());
              }
            }
          }}
        ></metre-all-sessions-board>`;
      case "diff":
        return html`<metre-diff-panel .diffText=${this.model.diffText ?? ""}></metre-diff-panel>`;
      case "workbench":
        return html`<metre-workbench-pane
          .tabs=${this.model.workbenchTabs ?? []}
          .activeTabId=${this.model.workbenchActiveTabId ?? null}
        >${this.model.workbenchActiveError
          ? html`<p role="alert">${this.model.workbenchActiveError}</p>`
          : this.model.workbenchActiveContent != null
            ? html`<pre class="workbench-content">${this.model.workbenchActiveContent}</pre>`
            : nothing}</metre-workbench-pane>`;
      case "score":
        return this.renderScoreSlot();
      default:
        return nothing;
    }
  }

  private ensembleBoardModel(): EnsembleBoardModel {
    return projectLiveEnsembleBoardModel(this.model.boardSnapshot);
  }

  private renderScoreSlot(): TemplateResult {
    const locked = Boolean(this.model.locked || this.model.lockStatus?.locked);
    const boardState = this.ensembleBoardLive.getState();
    const supplied = this.model.boardSnapshot;
    const raw = supplied && "plan" in supplied ? supplied : null;
    // Consumers with only the existing thin/legacy projection retain its
    // pending filter and controls. The genuine facade and full snapshot
    // callers get the single detailed pane in place of those placeholders.
    const useLiveDetails = locked || Boolean(boardState || raw || !supplied);
    const snapshot = locked ? null : (boardState?.snapshot ?? raw);
    const loading = !locked && (boardState?.status === "loading" || (!boardState && !snapshot));
    const actions = this.ensembleBoardLive.getActions();
    const memory = locked ? null : (this.model.memoryEditor ?? this.memoryEditorLive.getSnapshot());
    const change = projectMeasuresAndPatches(snapshot);
    return html`
      <metre-ensemble-board
        .model=${locked ? projectLiveEnsembleBoardModel(null) : this.ensembleBoardModel()}
        .useLiveDetails=${useLiveDetails}
        @metre-board-select-thread=${(event: CustomEvent<EnsembleBoardSelectThreadDetail>) =>
          this.emitSessionJump(event.detail.threadId)}
        @metre-board-open-pending=${(event: CustomEvent<EnsembleBoardOpenPendingDetail>) =>
          this.emitSessionJump(event.detail.threadId)}
      >
        ${useLiveDetails
          ? html`
              <div slot="live-details" class="score-live-details">
                ${actions
                  ? html`<metre-board-controls
                      .controller=${actions}
                      .voices=${projectBoardControlVoices(snapshot)}
                      @metre-board-open-voice=${(event: CustomEvent<{ threadId: string }>) =>
                        this.emitSessionJump(event.detail.threadId)}
                    ></metre-board-controls>`
                  : nothing}
                <metre-program-card
                  .steps=${projectProgramSteps(snapshot)}
                  .voices=${projectProgramVoiceMetrics(snapshot)}
                  ?loading=${loading}
                ></metre-program-card>
                <metre-waiting-card
                  .items=${projectWaitingCardItems(snapshot)}
                  ?loading=${loading}
                  ?disabled=${locked}
                  .disabledReason=${locked ? "已锁定" : ""}
                  @metre-waiting-answer=${(event: CustomEvent<WaitingAnswerDetail>) =>
                    this.emitSessionJump(event.detail.threadId)}
                ></metre-waiting-card>
                <metre-measures-patches-card
                  .measures=${change.measures}
                  .changes=${change.changes}
                  .voiceTitles=${buildVoiceTitleMap(snapshot)}
                  ?loading=${loading}
                  @metre-board-open-patch=${(event: CustomEvent<MetreBoardOpenPatchDetail>) => {
                    if (!locked) {
                      this.emitSessionJump(event.detail.threadId);
                      this.paneCloseOpener = null;
                      this.activePaneMode = "workbench";
                    }
                  }}
                ></metre-measures-patches-card>
                <metre-tuning-rehearsal-card
                  .tuning=${projectTuningSummary(snapshot, this.model.selectedKey, actions?.getSnapshot().paused)}
                  .memoryEntries=${projectMemoryEntries(memory?.items ?? [])}
                  .memoryError=${memory?.error ?? null}
                  ?loading=${loading}
                  @metre-board-open-memory=${() => {
                    if (!locked) {
                      this.activeOverlay = "memory";
                      this.dispatchEvent(new CustomEvent<void>("metre-memory-open", { bubbles: true, composed: true }));
                    }
                  }}
                ></metre-tuning-rehearsal-card>
              </div>
            `
          : nothing}
      </metre-ensemble-board>
    `;
  }

  private commandPaletteCandidates(): readonly MetreCommandPaletteCandidate[] {
    const sessions: MetreCommandPaletteCandidate[] = this.visibleSessionKeys().map((key) => ({
      id: key,
      kind: "session" as const,
      label: resolveSessionLabel(this.model.sessions, key),
    }));
    const actions: MetreCommandPaletteCandidate[] = [
      { id: PALETTE_ACTION_SHORTCUTS_HELP, kind: "action", label: "快捷键一览" },
      { id: PALETTE_ACTION_SETTINGS, kind: "action", label: "偏好设置" },
      { id: PALETTE_ACTION_EXPORT, kind: "action", label: "导出当前会话" },
      { id: PALETTE_ACTION_MEMORY, kind: "action", label: "项目记忆" },
    ];
    return [...sessions, ...actions];
  }

  private currentSessionLabel(): string | undefined {
    const key = this.model.selectedKey;
    return key ? resolveSessionLabel(this.model.sessions, key) : undefined;
  }

  /** `<metre-session-meta>`'s model for the selected session -- `null` when
   * no session is selected (the card is not rendered at all, see
   * `renderLiveStage`). Chips are left empty: `SessionRow` has no
   * workdir/branch/worktree fields on the wire yet, so this never fabricates
   * them -- same absent-means-not-wired-yet contract as `recap`/`telemetrySummary`. */
  private currentSessionMeta(): SessionMetaModel | null {
    const key = this.model.selectedKey;
    if (!key) {
      return null;
    }
    return {
      title: resolveSessionLabel(this.model.sessions, key),
      pinnedSummary: "",
      locked: Boolean(this.model.locked || this.model.lockStatus?.locked),
    };
  }

  /** Forwards `<metre-session-meta>`'s commit as a rename intent for the
   * selected session; the host decides how to persist it (same forwarding
   * contract as `emitSessionJump`/`handleRecapClose`). */
  private emitSessionRename(key: string | null, detail: SessionMetaRenameDetail): void {
    // Blur can commit the old editor after selection changes but before Lit renders.
    if (!key || key !== this.model.selectedKey) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent<{ key: string; title: string }>("metre-session-rename", {
        detail: { key, title: detail.title },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private toggleNotificationTray(event: Event): void {
    const topbar = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    const bell = topbar?.shadowRoot?.querySelector<HTMLButtonElement>(".notifications-button") ?? null;
    const next = toggleLiveOverlay(this.activeOverlay, "notifications");
    // A pointer click can open the tray without focusing the button (e.g. Safari).
    // Use the actual event's bell, not the previously focused unrelated control.
    this.notificationOpener = next === "notifications" ? bell : null;
    this.notificationAnchor = notificationDropdownAnchor(
      bell ? bell.getBoundingClientRect() : null,
      window.innerWidth,
    );
    this.activeOverlay = next;
  }

  /** Forwards one of `<metre-notification-center>`'s four state-transition
   * intents to the host under its own `metre-notification-*` event name; this
   * component owns no notification state itself, same forwarding contract as
   * `emitSessionRename`/`emitSessionJump`. */
  private emitNotificationAction(eventName: string, detail?: { readonly id: string }): void {
    this.dispatchEvent(
      new CustomEvent<{ id: string } | undefined>(eventName, {
        detail,
        bubbles: true,
        composed: true,
      }),
    );
  }

  private toggleSidebar(): void {
    const next = nextSidebarToggle(this.sidebarCollapsed, this.splitMode, this.activePaneMode !== null);
    this.sidebarCollapsed = next.sidebarCollapsed;
    if (next.closeWorkbench) {
      this.activePaneMode = null;
    }
  }

  private setSidebarCollapsed(collapsed: boolean): void {
    this.sidebarCollapsed = collapsed;
  }

  private toggleShortcutsHelp(pointerOpener: HTMLButtonElement | null = null): void {
    const next = toggleLiveOverlay(this.activeOverlay, "shortcuts-help");
    const activation = next === "shortcuts-help" && pointerOpener ? { opener: pointerOpener } : null;
    this.shortcutsHelpPointerActivation = activation;
    this.activeOverlay = next;
    if (activation) {
      // Once passed to this Help instance, never reuse it for another opener.
      void this.updateComplete.then(() => {
        if (this.shortcutsHelpPointerActivation === activation) {
          this.shortcutsHelpPointerActivation = null;
        }
      });
    }
  }

  private handleTopbarPaneSelect(event: TopbarPaneSelectEvent): void {
    // Inlines `nextTopbarPaneMode`'s own toggle rule (same-pane re-select
    // closes the slot) rather than calling it directly: that helper's
    // signature only accepts `TopbarPaneMode`, but `activePaneMode` is now
    // the wider `PaneMode` so it can also hold `sessions`/`compare` --
    // `nextTopbarPaneMode` itself stays unchanged (and still exported/tested
    // on its own `TopbarPaneMode` contract) for `topbar-state.ts`'s own callers.
    const { mode } = event.detail;
    const next = this.activePaneMode === mode ? null : mode;
    let opener = event.opener;
    if (next === "score" && !opener) {
      const topbar = this.renderRoot.querySelector("metre-topbar");
      const focused = deepActiveElement(this.ownerDocument);
      opener =
        focused instanceof HTMLButtonElement &&
        topbar?.shadowRoot?.contains(focused) &&
        (focused.matches(".running-pill") || focused.textContent?.trim() === "总谱")
          ? focused
          : ([
              ...(topbar?.shadowRoot?.querySelectorAll<HTMLButtonElement>(".pane-button") ?? []),
            ].find((button) => button.textContent?.trim() === "总谱") ?? null);
    }
    this.paneCloseOpener =
      next === "workbench" || next === "diff" || next === "score" ? opener : null;
    this.activePaneMode = next;
    if (next === "score") {
      const doc = this.ownerDocument;
      const session = this.model.selectedKey;
      const isUnfocused = (element: Element | null) =>
        element === null || element === doc.body || element === doc.documentElement;
      const startedUnfocused = isUnfocused(deepActiveElement(doc));
      // The scope of this key listener is the panel itself: nested widgets
      // can consume Escape before it reaches the score.
      void this.updateComplete.then(async () => {
        const pane = this.renderRoot.querySelector("metre-ensemble-board");
        if (!pane || this.activePaneMode !== "score" || this.paneCloseOpener !== opener) {
          return;
        }
        pane.addEventListener("keydown", (key) => {
          if (
            key.key === "Escape" &&
            !key.defaultPrevented &&
            !key.isComposing &&
            this.activePaneMode === "score" &&
            this.activeOverlay === null &&
            this.focusManager.depth === 0
          ) {
            key.preventDefault();
            key.stopPropagation();
            pane.dispatchEvent(
              new CustomEvent("workbench-close", { bubbles: true, composed: true }),
            );
          }
        });
        await pane.updateComplete;
        const focused = deepActiveElement(doc);
        if (
          pane.isConnected &&
          this.activePaneMode === "score" &&
          this.activeOverlay === null &&
          this.paneCloseOpener === opener &&
          this.model.selectedKey === session &&
          (focused === opener || (startedUnfocused && isUnfocused(focused)))
        ) {
          pane.shadowRoot
            ?.querySelector<HTMLButtonElement>(".close-btn")
            ?.focus({ preventScroll: true });
        }
      });
    }
  }

  private closeLivePane(event: Event): void {
    const mode = this.activePaneMode;
    const pane =
      mode === "workbench"
        ? this.renderRoot.querySelector("metre-workbench-pane")
        : mode === "diff"
          ? this.renderRoot.querySelector("metre-diff-panel")
          : mode === "sessions"
            ? this.renderRoot.querySelector("metre-all-sessions-board")
            : mode === "score"
              ? this.renderRoot.querySelector("metre-ensemble-board")
              : null;
    const opener = this.paneCloseOpener;
    this.paneCloseOpener = null;
    this.activePaneMode = null;
    if (!pane || event.target !== pane || !opener) {
      return;
    }

    const doc = this.ownerDocument;
    const origin = deepActiveElement(doc);
    const isUnfocused = (element: Element | null): boolean =>
      element === null || element === doc.body || element === doc.documentElement;
    let focusInPane = Boolean(pane.shadowRoot?.contains(origin));
    if (mode === "score") {
      // Live score controls can be slotted and have their own shadow roots.
      for (let element = origin; element && !focusInPane; ) {
        focusInPane = pane.contains(element) || Boolean(pane.shadowRoot?.contains(element));
        const root = element.getRootNode();
        element = root instanceof ShadowRoot ? root.host : null;
      }
    }
    if ((mode === "sessions" || !isUnfocused(origin)) && !focusInPane) {
      return;
    }

    const intent = new AbortController();
    const session = this.model.selectedKey;
    const sessionsGeneration = mode === "sessions" ? this.threadViewGeneration : null;
    const stopOnFocusMove = () => {
      const focused = deepActiveElement(doc);
      if (focused !== origin && !isUnfocused(focused)) {
        intent.abort();
      }
    };
    const focusOptions = { capture: true, signal: intent.signal };
    // Moves between descendants of this shadow root can be retargeted away at the document.
    this.renderRoot.addEventListener("focusin", stopOnFocusMove, focusOptions);
    doc.addEventListener("focusin", stopOnFocusMove, focusOptions);
    void this.updateComplete
      .then(() => {
        if (
          !intent.signal.aborted &&
          this.isConnected &&
          !pane.isConnected &&
          opener.isConnected &&
          !opener.disabled &&
          this.activePaneMode === null &&
          this.activeOverlay === null &&
          this.model.selectedKey === session &&
          (sessionsGeneration === null ||
            (sessionsGeneration === this.threadViewGeneration && !this.sidebarCollapsed)) &&
          isUnfocused(deepActiveElement(doc))
        ) {
          intent.abort();
          opener.focus({ preventScroll: true });
        }
      })
      .finally(() => intent.abort());
  }

  /** Opens the all-sessions board (W9-W10-WIRE item ②'s sidebar-footer entry).
   * Re-selecting it while already open closes the workbench slot, matching
   * the topbar's own three-button toggle rule in `handleTopbarPaneSelect`. */
  private toggleAllSessionsBoard(event: MouseEvent): void {
    const next = this.activePaneMode === "sessions" ? null : "sessions";
    this.paneCloseOpener = next === "sessions" && event.currentTarget instanceof HTMLButtonElement
      ? event.currentTarget
      : null;
    this.activePaneMode = next;
  }

  private resolveCompareModels(): readonly [
    { model: string; label: string },
    { model: string; label: string },
  ] | null {
    const menu = this.localEngineMenuDraft ?? this.model.engineMenuState;
    let first: { model: string; label: string } | null = null;
    for (const engine of menu?.engines ?? []) {
      if (!engine.available) {
        continue;
      }
      for (const option of engine.models) {
        if (!option.id) {
          continue;
        }
        const entry = { model: option.id, label: option.label };
        if (first === null) {
          first = entry;
        } else if (entry.model !== first.model) {
          return [first, entry];
        }
      }
    }
    return null;
  }

  private handleCompareStart(sessionKey: string): void {
    const prompt = this.composerDraft.trim();
    if (!prompt) {
      return;
    }
    const pair = this.resolveCompareModels();
    if (!pair) {
      return;
    }
    const [sideA, sideB] = pair;
    this.composerDraft = "";
    this.dispatchEvent(
      new CustomEvent("metre-compare-start", {
        bubbles: true,
        composed: true,
        detail: { sessionKey, prompt, sideA, sideB },
      }),
    );
  }

  private hasSessionThinkExtras(): boolean {
    const live = this.model.composerLive;
    return Boolean(live?.quotedReply || live?.attachments.entries.length);
  }

  private sessionThinkDraftOptions() {
    const { composerLive, selectedKey } = this.model;
    if (
      this.composerDraft !== "/think " || !selectedKey || this.model.connection !== "connected" ||
      this.model.locked || this.model.lockStatus?.locked || this.model.compareActive ||
      this.model.compareSendLocked || !composerLive || this.hasSessionThinkExtras() ||
      !composerLive.slashCommands.some(cmd => cmd.id === "think")
    ) {
      return null;
    }
    const row = this.model.sessions.find(session => session.key === selectedKey);
    if (!row || !Array.isArray(row.thinkingLevels)) {
      return null;
    }
    const supported = new Set(row.thinkingLevels.map(option => option?.id));
    const tiers = TEMPO_TIER_ORDER.filter(tier => supported.has(tier));
    if (!tiers.length) {
      return null;
    }
    const label = (value: string | undefined) =>
      TEMPO_TIER_ORDER.includes(value as TempoTier) ? TEMPO_TIER_LABEL[value as TempoTier] : undefined;
    const confirmed = row.thinkingLevel === undefined
      ? (label(row.thinkingDefault) ? `默认（${label(row.thinkingDefault)}）` : "默认")
      : label(row.thinkingLevel) ?? "其他";
    return { tiers, confirmed };
  }

  // Available only inside the explicitly typed/selected /think command. Choosing an option
  // edits the ordinary draft; only a separate Send invokes gateway command authorization.
  private renderSessionThinkDraftPicker() {
    if (this.sessionThinkDraft?.text === this.composerDraft &&
      this.sessionThinkDraft.revision === this.queueSessionRevision && this.hasSessionThinkExtras()) {
      return html`<span slot="command-args" role="status">移除附件和引用后再发送会话档位命令。</span>`;
    }
    const options = this.sessionThinkDraftOptions();
    if (!options) {
      return nothing;
    }
    const revision = this.queueSessionRevision;
    return html`<select slot="command-args" class="session-think-draft" aria-label="会话思考档位"
      @change=${(event: Event) => {
        const control = event.currentTarget as HTMLSelectElement;
        const value = control.value;
        control.value = "";
        const live = this.sessionThinkDraftOptions();
        if (!live || revision !== this.queueSessionRevision ||
          (value !== "default" && !live.tiers.includes(value as TempoTier))) {
          return;
        }
        const text = `/think ${value}`;
        this.composerDraft = text;
        if (control.matches(":focus")) {
          this.renderRoot.querySelector<MetreComposerBar>("metre-composer-bar")?.focusInput();
        }
        this.sessionThinkDraft = { text, revision };
      }}>
      <option value="" disabled selected>会话：${options.confirmed}</option>
      <option value="default">沿用默认</option>
      ${options.tiers.map(tier => html`<option value=${tier}>${TEMPO_TIER_LABEL[tier]}</option>`)}
    </select>`;
  }

  private handleComposerSubmit(event: CustomEvent<ComposerSubmitEventDetail>): void {
    const text = event.detail.value;
    if (this.sessionThinkDraft?.text === text && (
      this.sessionThinkDraft.revision !== this.queueSessionRevision || this.hasSessionThinkExtras()
    )) {
      return;
    }
    this.sessionThinkDraft = null;
    this.composerDraft = "";
    this.dispatchEvent(
      new CustomEvent<{ key: string | null; text: string }>("metre-send-message", {
        detail: { key: this.model.selectedKey, text },
        bubbles: true,
        composed: true,
      }),
    );
  }

  /** Draft-stash stash/restore: replace the draft, then put the caret back in the composer. */
  private handleDraftStashChange(value: string): void {
    this.sessionThinkDraft = null;
    this.composerDraft = value;
    void this.updateComplete.then(async () => {
      const bar = this.renderRoot.querySelector<MetreComposerBar>("metre-composer-bar");
      await bar?.updateComplete;
      bar?.focusInput();
    });
  }

  private handleComposerAbort(): void {
    this.dispatchEvent(
      new CustomEvent<{ key: string | null }>("metre-abort-turn", {
        detail: { key: this.model.selectedKey },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private handleCommandRun(event: CustomEvent<CommandRunEventDetail>): void {
    const selection = resolveCommandPaletteAction(event.detail.commandId);
    if (selection.kind === "open-overlay") {
      this.activeOverlay = selection.overlay;
      if (selection.overlay === "memory") {
        this.dispatchEvent(new CustomEvent<void>("metre-memory-open", { bubbles: true, composed: true }));
      }
      return;
    }
    this.activeOverlay = null;
    this.emitSessionJump(selection.key);
  }

  private requestNewSessionFromKeyboard(): void {
    this.newSessionFocusIntent?.abort();
    const doc = this.ownerDocument;
    const origin = this.shadowRoot?.activeElement;
    const focusedBefore = deepActiveElement(doc);
    const revision = this.queueSessionRevision;
    const canFocusComposer = () => !this.model.locked && !this.model.lockStatus?.locked &&
      !this.model.compareSendLocked && !writeGuard(this.connectionModel.status).disabled;
    // Only transfer focus from a control in the disappearing thread, not a
    // persistent control outside the stage (including the composer itself).
    const intent = !this.scenarioSnapshot && this.model.selectedKey && origin?.closest(".live-stage--thread") &&
      this.activeOverlay === null && canFocusComposer() ? new AbortController() : null;
    this.newSessionFocusIntent = intent;
    const isUnfocused = (element: Element | null): boolean =>
      element === null || element === doc.body || element === doc.documentElement;
    if (intent) {
      const stopOnFocusMove = () => {
        const focused = deepActiveElement(doc);
        if (focused !== focusedBefore && !isUnfocused(focused)) {
          intent.abort();
        }
      };
      const options = { capture: true, signal: intent.signal };
      this.renderRoot.addEventListener("focusin", stopOnFocusMove, options);
      doc.addEventListener("focusin", stopOnFocusMove, options);
    }

    this.findController.close(false);
    this.dispatchEvent(new CustomEvent("metre-new-session", { bubbles: true, composed: true }));
    if (!intent) {
      return;
    }

    // Give the host's selection a microtask, then check the rendered result.
    // Do not retain an intention for a later, unrelated navigation.
    void Promise.resolve()
      .then(() => this.updateComplete)
      .then(() => {
        if (
          intent.signal.aborted ||
          this.newSessionFocusIntent !== intent ||
          !this.isConnected ||
          this.scenarioSnapshot !== null ||
          origin?.isConnected ||
          this.model.selectedKey !== null ||
          this.queueSessionRevision !== revision + 1 ||
          this.activeOverlay !== null ||
          !canFocusComposer() ||
          !isUnfocused(deepActiveElement(doc))
        ) {
          return;
        }
        const composer = this.shadowRoot?.querySelector<MetreComposerBar>("metre-composer-bar");
        if (composer && !composer.disabled) {
          intent.abort();
          composer.focusInput();
        }
      })
      .finally(() => {
        intent.abort();
        if (this.newSessionFocusIntent === intent) {
          this.newSessionFocusIntent = null;
        }
      });
  }

  private handleWorkspaceShortcut(action: ShortcutAction, event: ShortcutKeyEvent): boolean {
    const effect = resolveWorkspaceShortcut(action, event, {
      visibleSessionKeys: this.visibleSessionKeys(),
      selectedKey: this.model.selectedKey,
    });
    switch (effect.kind) {
      case "toggle-sidebar":
        this.toggleSidebar();
        return true;
      case "toggle-palette":
        this.activeOverlay = toggleLiveOverlay(this.activeOverlay, "palette");
        return true;
      case "toggle-shortcuts-help":
        this.activeOverlay = toggleLiveOverlay(this.activeOverlay, "shortcuts-help");
        return true;
      case "new-session":
        this.requestNewSessionFromKeyboard();
        return true;
      case "open-find-bar":
        this.findController.open();
        return true;
      case "jump":
        this.emitSessionJump(effect.key);
        return true;
      case "none":
        return false;
    }
  }

  private visibleSessionKeys(): readonly string[] {
    const roots = buildSessionTree(this.model.sessions);
    return flattenSessionTree(roots).map((node) => node.session.key);
  }

  /** Bubbles a request to change the selected session up to the host
   * (bootstrap owns URL/selection state); mirrors how `retry-requested`
   * and the recap dismiss event are forwarded rather than handled locally. */
  private emitSessionJump(key: string): void {
    this.dispatchEvent(
      new CustomEvent<{ key: string }>("metre-session-jump", {
        detail: { key },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private handleRecapClose(): void {
    this.dispatchEvent(new CustomEvent("metre-recap-dismissed", { bubbles: true, composed: true }));
  }

  private handleSettingsUpdate(next: MetreSettingsState): void {
    this.localSettingsDraft = next;
    this.model.onSettingsChange?.(next);
  }

  private handleEngineMenuUpdate(next: EngineMenuState): void {
    this.localEngineMenuDraft = next;
    this.model.onEngineMenuChange?.(next);
  }

  /** (Re)builds the bridge when the gateway RPC port appears or is swapped. */
  private ensureBridge(): MetreThreadBridge | null {
    const rpc = this.model.rpc ?? null;
    if (!rpc) {
      return null;
    }
    if (this.bridge && this.bridgeRpc === rpc) {
      return this.bridge;
    }
    this.bridge = new MetreThreadBridge({ rpc });
    this.bridgeRpc = rpc;
    this.syncedKey = null;
    return this.bridge;
  }

  /** (Re)builds the safety/a11y controller whenever the caller-supplied ports
   * object changes or the resolved approvalThreadId (`selectedKey ?? ""`)
   * changes -- see `safetyControllerCacheKeyChanged`. Disposes the previous
   * instance first so its lock-layer registration is never left dangling. */
  private ensureSafety(): SafetyAndA11yController | null {
    const basePorts = this.model.safety ?? null;
    if (!safetyControllerCacheKeyChanged(this.safetyCache, basePorts, this.model.selectedKey)) {
      return this.safety;
    }
    this.safety?.dispose();
    if (!basePorts) {
      this.safety = null;
      this.safetyCache = null;
      return null;
    }
    const approvalThreadId = this.model.selectedKey ?? "";
    this.safety = new SafetyAndA11yController({ ...basePorts, approvalThreadId }, this.shortcutRouter);
    this.safetyCache = { basePorts, approvalThreadId };
    return this.safety;
  }

}
