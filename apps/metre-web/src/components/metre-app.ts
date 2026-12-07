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
import {
  FocusManager,
  ShortcutRouter,
  type ShortcutAction,
  type ShortcutKeyEvent,
} from "../a11y/index.js";
import {
  goOffline,
  goOnline,
  startReconnecting,
  writeGuard,
  INITIAL_CONNECTION_MODEL,
  type ConnectionModel,
} from "../state/connection-state.js";
import { buildSessionTree, flattenSessionTree } from "../state/session-tree-store.js";
import {
  projectTurnItems,
  ThreadHistoryState,
  type ThreadTurnItem,
} from "../state/thread-store.js";
import type { GatewayConnectionState } from "../transport/gateway-client.js";
import { ChatHistoryLoader } from "../transport/chat-history-client.js";
import type { SessionRow, ThreadEventEnvelope } from "../transport/rpc-types.js";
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
import "./engine-menu/metre-engine-menu.js";
import type { EngineMenuState } from "./engine-menu/engine-menu-state.js";
import "./approval/metre-approval-modal.js";
import type { ApprovalController } from "./approval/approval-controller.js";
import "./approval/metre-ask-card.js";
import "./approval/metre-lock-gate.js";
import type { MetreLockController, MetreLockStatus } from "./approval/metre-lock-controller.js";
import type { ApprovalQueue, ApprovalQueueItem } from "./approval/approval-queue-store.js";
import "./permissions/metre-perm-chips.js";
import "./topbar/metre-topbar.js";
import type { TopbarPaneSelectEvent } from "./topbar/metre-topbar.js";
import type { TopbarPaneMode } from "./topbar/topbar-state.js";
import "./workbench/metre-workbench-pane.js";
import "./usage-popover/metre-usage-popover.js";
import "./compare/metre-compare.js";
import type { CompareModel as RealCompareModel } from "../state/compare-state.js";
import "./diff/metre-diff-panel.js";
import "./shell/metre-live-layout.js";
import { LIVE_LAYOUT_BREAKPOINT_PX, type SplitMode } from "./shell/metre-live-layout.js";
import "./sidebar/metre-sidebar-panel.js";
import type { SidebarSessionEventDetail } from "./sidebar/metre-sidebar-panel.js";
import "./composer/metre-composer-bar.js";
import type {
  ComposerInputEventDetail,
  ComposerSubmitEventDetail,
} from "./composer/metre-composer-bar.js";
import "./composer/metre-tempo-chip.js";
import "./telemetry/metre-telemetry-bar.js";
import "./ensemble/metre-ensemble-board.js";
import type {
  EnsembleBoardModel,
  EnsembleBoardOpenPendingDetail,
  EnsembleBoardSelectThreadDetail,
} from "./ensemble/metre-ensemble-board.js";
import type { MetreBoardSnapshotView } from "../controllers/board-controller.js";
import "./search/metre-command-palette.js";
import type {
  CommandRunEventDetail,
  MetreCommandPaletteCandidate,
} from "./search/metre-command-palette.js";
import "./shortcuts-help/metre-shortcuts-help.js";
import "./settings/metre-settings-panel.js";
import {
  DEFAULT_METRE_SETTINGS,
  type MetreSettingsState,
} from "./settings/settings-store.js";
import "./export/metre-export-dialog.js";
import "./error-boundary/metre-error-card.js";
import type { RawErrorInput } from "./error-boundary/error-zh-mapper.js";
import "./toast/metre-toast.js";
import type { ToastItem } from "./toast/toast-queue-store.js";
import { parseScenarioQuery, loadScenarioFixture } from "../testing/scenario-loader.js";
import {
  buildScenarioAppSnapshot,
  type AppTurnItem,
  type RecapBarModel as ScenarioRecapBarModel,
  type TempoChipModel,
  type EngineMenuModel,
  type WorkbenchModel,
  type ApprovalQueueModel,
  type AskUserModel,
  type EnsembleModel,
  type CompareModel as ScenarioCompareModel,
  type DiffModel,
  type LockCurtainModel,
  type ScenarioAppSnapshot,
} from "../testing/scenario-app-model.js";

export interface MetreTelemetrySummary {
  readonly usage: UsageTotals;
  readonly latency: LatencySummary;
  readonly context: ContextCapacity | null;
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
  /** Optional engine/model picker state for `<metre-engine-menu>` inside the
   * composer leading slot (K8-3 Phase 2). Absent/null keeps it unmounted. */
  readonly engineMenuState?: EngineMenuState | null;
  /** Optional host callback invoked when the user picks an engine or model. */
  readonly onEngineMenuChange?: ((state: EngineMenuState) => void) | null;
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
  /** Optional live composer snapshot (sendKey/tempo/queue/attachments/quote/slash). */
  readonly composerLive?: ComposerLiveState | null;
}

/** Static copy for the empty (no session selected) stage. No live data is
 * wired into the cat status / guide text yet -- see file header. */
const HOME_STAGE_DEFAULT_MODEL: HomeStageModel = {
  catStatus: "idle",
  guideText: "选择左侧的会话开始阅读，或等待新会话出现。",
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
      await this.stream.sync(envelope.threadId);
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

/** Mutually-exclusive live-mode modal/panel overlays owned by `MetreApp`. */
export type ActiveLiveOverlay = "palette" | "shortcuts-help" | "settings" | "export" | null;

/** Toggles one exclusive live overlay: re-selecting the open one closes it;
 * selecting another switches straight to it without stacking two dialogs. */
export function toggleLiveOverlay(
  current: ActiveLiveOverlay,
  target: Exclude<ActiveLiveOverlay, null>,
): ActiveLiveOverlay {
  return current === target ? null : target;
}

/** Closes either any open live overlay (when `target` is omitted) or only the
 * matching overlay (leaving a different open overlay undisturbed). */
export function closeLiveOverlay(
  current: ActiveLiveOverlay,
  target?: Exclude<ActiveLiveOverlay, null>,
): ActiveLiveOverlay {
  if (!target || current === target) {
    return null;
  }
  return current;
}

const PALETTE_ACTION_SHORTCUTS_HELP = "action:shortcuts-help";
const PALETTE_ACTION_SETTINGS = "action:settings";
const PALETTE_ACTION_EXPORT = "action:export";

export type CommandPaletteSelection =
  | { readonly kind: "open-overlay"; readonly overlay: Exclude<ActiveLiveOverlay, null> }
  | { readonly kind: "jump"; readonly key: string };

/** Routes a `<metre-command-palette>` selection between built-in live overlay
 * actions and session jumps. Pure and directly unit-testable. */
export function resolveCommandPaletteAction(commandId: string): CommandPaletteSelection {
  switch (commandId) {
    case PALETTE_ACTION_SHORTCUTS_HELP:
      return { kind: "open-overlay", overlay: "shortcuts-help" };
    case PALETTE_ACTION_SETTINGS:
      return { kind: "open-overlay", overlay: "settings" };
    case PALETTE_ACTION_EXPORT:
      return { kind: "open-overlay", overlay: "export" };
    default:
      return { kind: "jump", key: commandId };
  }
}

const EMPTY_ENSEMBLE_BOARD_MODEL: EnsembleBoardModel = Object.freeze({
  voices: [],
  pendingCount: 0,
  loading: false,
  stale: false,
});

function isEnsembleBoardModel(
  value: MetreBoardSnapshotView | EnsembleBoardModel,
): value is EnsembleBoardModel {
  return "pendingCount" in value && "loading" in value && "stale" in value;
}

/** Projects either a `#342`/`#349` `MetreBoardSnapshotView` or an already-shaped
 * `EnsembleBoardModel` onto `<metre-ensemble-board>`'s view model; null/undefined
 * cleanly degrades to an empty board without fabricating data. */
export function projectLiveEnsembleBoardModel(
  source: MetreBoardSnapshotView | EnsembleBoardModel | null | undefined,
): EnsembleBoardModel {
  if (!source) {
    return EMPTY_ENSEMBLE_BOARD_MODEL;
  }
  if (isEnsembleBoardModel(source)) {
    return source;
  }
  return {
    voices: source.voices.map((voice) => ({
      threadId: voice.threadId,
      parentThreadId: voice.parentThreadId,
      title: voice.title,
      external: voice.external,
      provider: voice.provider,
      mark: voice.mark,
      endedAt: voice.endedAt,
    })),
    pendingCount: source.pending.length,
    loading: false,
    stale: false,
  };
}

/** Resolves the settings snapshot displayed in `<metre-settings-panel>`: prefers
 * an in-flight local user edit/reset draft over the last host-supplied
 * `model.settings`, falling back to `DEFAULT_METRE_SETTINGS` when neither exists. */
export function resolveEffectiveSettings(
  modelSettings: MetreSettingsState | null | undefined,
  localDraft: MetreSettingsState | null,
): MetreSettingsState {
  return localDraft ?? modelSettings ?? DEFAULT_METRE_SETTINGS;
}

/** Live approval modal gate: requires both a primary pending item AND an active
 * `ApprovalController` so buttons can never degrade to silent no-ops. */
export function canRenderLiveApprovalModal(
  queue: ApprovalQueue | null | undefined,
  controller: ApprovalController | null | undefined,
): boolean {
  return Boolean(queue?.primary && controller);
}

/** Live lock gate guard: requires both `status.locked === true` AND an active
 * `MetreLockController` so an un-unlockable dead-end curtain can never trap input. */
export function canRenderLiveLockGate(
  status: MetreLockStatus | null | undefined,
  controller: MetreLockController | null | undefined,
): boolean {
  return Boolean(status?.locked && controller);
}

/**
 * Pure state-machine step for the offline banner's ConnectionModel, driven
 * off the gateway's own GatewayConnectionState. Deliberately suppresses any
 * transition until the first successful "connected" has been observed, so
 * a brand-new session's initial connect (disconnected -> connecting ->
 * connected) never flashes a misleading "offline" banner -- only a drop
 * *after* a working connection was established is a real recovery scenario
 * (K8-3-FRONTEND-DESIGN.md §5.3 scenario 11 `mw-offline-recover`). The
 * exact retry attempt count / next-retry time live inside GatewayClient and
 * are not (yet) exposed across this boundary, so a reconnecting banner
 * shows no countdown rather than fabricating one.
 */
export function deriveConnectionModel(
  current: ConnectionModel,
  gatewayState: GatewayConnectionState,
  hasEverConnected: boolean,
): { readonly model: ConnectionModel; readonly hasEverConnected: boolean } {
  if (gatewayState === "connected") {
    return {
      model: current.status === "online" ? current : goOnline(),
      hasEverConnected: true,
    };
  }
  if (!hasEverConnected) {
    return { model: current, hasEverConnected: false };
  }
  if (gatewayState === "disconnected") {
    return { model: goOffline(current), hasEverConnected: true };
  }
  // "connecting" or "reconnecting": a retry attempt is underway.
  return {
    model: current.status === "online" ? startReconnecting(1, null) : current,
    hasEverConnected: true,
  };
}

/**
 * Decides whether a cached SafetyAndA11yController must be rebuilt: whenever
 * the caller-supplied ports object identity changes, or the resolved
 * `approvalThreadId` (always `selectedKey ?? ""`, never the value embedded in
 * `basePorts`) changes. Kept as a pure, DOM-free decision so the rebuild
 * policy is directly unit-testable without constructing a real controller --
 * `ApprovalController`'s threadId is fixed at construction time, so there is
 * no in-place setter and a changed id always means a fresh controller.
 */
export function safetyControllerCacheKeyChanged(
  cached: { readonly basePorts: SafetyControllerPorts; readonly approvalThreadId: string } | null,
  basePorts: SafetyControllerPorts | null,
  selectedKey: string | null,
): boolean {
  const approvalThreadId = selectedKey ?? "";
  if (!cached) {
    return basePorts !== null;
  }
  if (basePorts === null) {
    return true;
  }
  return cached.basePorts !== basePorts || cached.approvalThreadId !== approvalThreadId;
}

/**
 * Resolves what this component should load on mount/update when no
 * `scenarioSnapshot` has been supplied yet: parses the given query string
 * once, and builds a snapshot only when it explicitly names a known §5.3
 * scenario id. Returns null for everything else (no `scenario` param, an
 * unrecognized one, or an invalid theme/motion/contrast value) so callers
 * never fabricate a snapshot from a bad or missing query -- the zero-overhead
 * production default. Pure string-in/snapshot-out: no `window`/`location`
 * read happens here, only in the one call site in `willUpdate()` below.
 */
export function resolveScenarioFromQuery(search: string): ScenarioAppSnapshot | null {
  if (!search) {
    return null;
  }
  if (!new URLSearchParams(search).has("scenario")) {
    return null;
  }
  const query = parseScenarioQuery(search);
  if (!query.ok || query.scenarioId === null) {
    return null;
  }
  const loaded = loadScenarioFixture(query.scenarioId, {
    theme: query.theme,
    reducedMotion: query.reducedMotion,
    highContrast: query.highContrast,
    viewportHint: query.viewportHint,
  });
  return buildScenarioAppSnapshot(loaded);
}

const SCENARIO_TURN_KIND_MAP: Readonly<Record<Exclude<AppTurnItem["kind"], "session-divider">, string>> =
  Object.freeze({
    message: "assistant_message",
    thinking: "agent_thinking",
    "tool-call": "tool_call",
    "command-output": "command_output.delta",
  });

/** Maps one scenario-fixture turn-item onto the real thread-store shape
 * <metre-timeline>/<metre-turn-item> render, so scenario mode can feed the
 * exact same component the live gateway path uses and display localized
 * Chinese event-kind labels. `sequence`/`threadId` are irrelevant for a
 * static scenario render (no replay/reconciliation happens in this mode)
 * and are filled with inert placeholders. */
export function toThreadTurnItem(item: AppTurnItem): ThreadTurnItem {
  if (item.kind === "session-divider") {
    return {
      type: "session_replaced",
      id: item.id,
      sequence: 0,
      threadId: "",
      reason: "new_session",
      previousSessionKey: null,
      newSessionKey: null,
      label: "切换记录",
      text: item.summaryZh,
    };
  }
  const mappedKind = SCENARIO_TURN_KIND_MAP[item.kind];
  return {
    type: "event",
    id: item.id,
    sequence: 0,
    threadId: "",
    kind: mappedKind,
    envelope: { sequence: 0, threadId: "", kind: mappedKind, at: item.atMs, payload: item.summaryZh },
  };
}

/** Strips any trailing chevron glyph already baked into a fixture tempo label
 * so the separate `[data-testid="tempo-arrow"]` indicator never renders a
 * duplicate arrow (K8-3 #839). */
export function stripTempoArrow(label: string): string {
  return label.replace(/[\s∨⌄▾▼]+$/u, "");
}

/** Builds deterministic valid unified-diff text from a §5.3 DiffModel so
 * `<metre-diff-panel>` renders real file-tree entries and hunks rather than
 * an empty placeholder. Pure, deterministic, and brand-word-free. */
export function buildScenarioDiffText(model: DiffModel): string {
  const count = Math.max(model.fileCount, model.fileTreeStatusesZh.length);
  if (count <= 0) {
    return "";
  }
  const hunksPerModified = Math.max(1, model.hunkCount);
  const sections: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const letter = String.fromCharCode(97 + (index % 26));
    const suffix = index >= 26 ? `-${index + 1}` : "";
    const filePath = `src/${letter}${suffix}.ts`;
    const status = model.fileTreeStatusesZh[index] ?? "修改";
    if (status.includes("新增")) {
      sections.push(
        [
          `diff --git a/${filePath} b/${filePath}`,
          "new file mode 100644",
          "--- /dev/null",
          `+++ b/${filePath}`,
          "@@ -0,0 +1,2 @@",
          "+export const status = \"新增文件\";",
          "+export const ready = true;",
        ].join("\n"),
      );
    } else if (status.includes("删除")) {
      sections.push(
        [
          `diff --git a/${filePath} b/${filePath}`,
          "deleted file mode 100644",
          `--- a/${filePath}`,
          "+++ /dev/null",
          "@@ -1,2 +0,0 @@",
          "-export const legacy = \"待清理内容\";",
          "-export const enabled = false;",
        ].join("\n"),
      );
    } else {
      const hunkBlocks: string[] = [];
      for (let h = 0; h < hunksPerModified; h += 1) {
        const start = h * 10 + 1;
        hunkBlocks.push(
          [
            `@@ -${start},3 +${start},3 @@`,
            " 未改动行",
            "-旧内容",
            "+新内容",
          ].join("\n"),
        );
      }
      sections.push(
        [
          `diff --git a/${filePath} b/${filePath}`,
          `--- a/${filePath}`,
          `+++ b/${filePath}`,
          ...hunkBlocks,
        ].join("\n"),
      );
    }
  }
  return sections.join("\n");
}

/** Maps the scenario fixture's own recap-bar fields onto the real
 * `shell/metre-recap-bar.ts` model (a different, simpler shape: this file's
 * `RecapBarModel` import is the live one; the fixture's is aliased
 * `ScenarioRecapBarModel` to avoid the name collision). */
function toShellRecapBarModel(bar: ScenarioRecapBarModel): RecapBarModel {
  const lines = [bar.collapsedLabelZh, bar.expandedLabelZh].filter(
    (line, index, all) => line.length > 0 && all.indexOf(line) === index,
  );
  return { month: "", lines, short: lines.length <= 1 };
}

/**
 * Pure toggle for the topbar's own pane-select affordance (总谱/差异/工作台):
 * selecting the pane that is already active closes the workbench slot (the
 * same "click the same nav item again to collapse it" affordance
 * `pane-controller.ts`'s wider six-surface `togglePane` uses); selecting any
 * other pane switches straight to it without passing through a closed
 * intermediate state. Kept pure/DOM-free so it is directly unit-testable,
 * same rationale as `resolveWorkspaceShortcut`/`deriveConnectionModel` above.
 */
export function nextTopbarPaneMode(
  current: TopbarPaneMode | null,
  selected: TopbarPaneMode,
): TopbarPaneMode | null {
  return current === selected ? null : selected;
}

/**
 * Pure session-label lookup shared by the topbar title and the command
 * palette's session candidates: resolves `key`'s label from `sessions`,
 * falling back to the raw key itself when the matching row carries no (or
 * an empty) label, or when no row matches at all -- the key the caller
 * asked about is always a safe, non-empty string to show, never a crash.
 */
export function resolveSessionLabel(sessions: readonly SessionRow[], key: string): string {
  const row = sessions.find((session) => session.key === key);
  return row?.label || key;
}

@customElement("metre-app")
export class MetreApp extends LitElement {
  @property({ attribute: false }) model: MetreAppModel = {
    sessions: [],
    connection: "disconnected",
    selectedKey: null,
  };

  /** Set directly by a host that already resolved a §5.3 scenario, or
   * auto-populated from `?scenario=<id>` in the URL on first update when
   * left null -- see `resolveScenarioFromQuery` and the file header. */
  @property({ attribute: false }) scenarioSnapshot: ScenarioAppSnapshot | null = null;

  @state() private items: readonly ThreadTurnItem[] = [];
  @state() private sidebarCollapsed = false;
  @state() private connectionModel: ConnectionModel = INITIAL_CONNECTION_MODEL;
  /** Which of 总谱/差异/工作台 occupies the right-hand workbench slot; null
   * keeps the workbench slot closed. Toggled by the topbar's pane buttons. */
  @state() private activePaneMode: TopbarPaneMode | null = null;
  /** Active mutually-exclusive live-mode overlay (`palette` / `shortcuts-help` /
   * `settings` / `export`), or null when all overlays are closed. */
  @state() private activeOverlay: ActiveLiveOverlay = null;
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

  private lastModelSettingsRef: MetreSettingsState | null | undefined = undefined;
  private lastModelEngineMenuRef: EngineMenuState | null | undefined = undefined;

  private bridge: MetreThreadBridge | null = null;
  private bridgeRpc: ThreadRpc | null = null;
  private syncedKey: string | null = null;
  private wasConnected = false;
  private hasEverConnected = false;
  private readonly shortcutRouter = new ShortcutRouter();
  private unregisterWorkspaceLayer: (() => void) | null = null;
  /** Shared focus-layer stack for dismissible overlays (currently: the
   * engine menu's #842 Escape/focus-return contract). */
  private readonly focusManager = new FocusManager();
  private unregisterOverlayLayer: (() => void) | null = null;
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

  private readonly handleWindowKeydown = (event: KeyboardEvent): void => {
    const shortcutEvent: ShortcutKeyEvent = {
      key: event.key,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      isComposing: event.isComposing,
      keyCode: event.keyCode,
    };
    if (this.shortcutRouter.dispatch(shortcutEvent)) {
      event.preventDefault();
    }
  };

  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      min-height: 100vh;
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
    .sidebar-footer {
      padding: 4px 10px 8px;
      color: var(--metre-sidebar-muted);
      font-size: 12px;
    }
    .composer-dock {
      padding: 10px 14px;
      box-sizing: border-box;
    }
    .workbench-slot {
      height: 100%;
      min-height: 0;
      display: flex;
      flex-direction: column;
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
    .live-error-banner {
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
  `;

  override connectedCallback(): void {
    super.connectedCallback();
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
    window.addEventListener("keydown", this.handleWindowKeydown, true);
    this.maybeLoadScenarioFromUrl();
  }

  override disconnectedCallback(): void {
    window.removeEventListener("keydown", this.handleWindowKeydown, true);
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
    this.safety?.dispose();
    this.safety = null;
    this.safetyCache = null;
    super.disconnectedCallback();
  }

  override willUpdate(changed: PropertyValues): void {
    this.maybeLoadScenarioFromUrl();
    if (changed.has("model")) {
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
    const bridge = this.ensureBridge();
    if (!bridge) {
      return;
    }
    void bridge.ingest(envelope).then((items) => {
      if (envelope.threadId === this.model.selectedKey) {
        this.items = items;
      }
    });
  }

  /** Restores draft text into the composer (e.g. when editing a queued item). */
  setComposerDraft(text: string): void {
    this.composerDraft = text;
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
      return this.renderScenario(this.scenarioSnapshot);
    }
    return this.renderLive();
  }

  /** The real-time shell: assembles the already-merged standalone layers
   * into `<metre-live-layout>`'s six named slots -- see the file header. */
  private renderLive(): TemplateResult {
    const roots = buildSessionTree(this.model.sessions);
    const guard = writeGuard(this.connectionModel.status);
    const selectedKey = this.model.selectedKey;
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
          ?sidebar-expanded=${!this.sidebarCollapsed}
          @metre-topbar-sidebar-toggle=${() => this.toggleSidebar()}
          @metre-topbar-pane-select=${(event: TopbarPaneSelectEvent) => this.handleTopbarPaneSelect(event)}
          @metre-topbar-shortcuts-help=${() => {
            this.activeOverlay = toggleLiveOverlay(this.activeOverlay, "shortcuts-help");
          }}
        ></metre-topbar>
        <metre-sidebar-panel
          slot="sidebar"
          .roots=${roots}
          .selectedKey=${selectedKey}
          @metre-sidebar-select=${(event: CustomEvent<SidebarSessionEventDetail>) =>
            this.emitSessionJump(event.detail.key)}
          @metre-sidebar-new=${() =>
            this.dispatchEvent(new CustomEvent("metre-new-session", { bubbles: true, composed: true }))}
          @metre-sidebar-close=${() => this.setSidebarCollapsed(true)}
        >
          <div class="sidebar-footer" slot="footer" role="status">
            ${connectionLabel(this.model.connection)}
          </div>
        </metre-sidebar-panel>
        <div slot="stage">${this.renderLiveStage(selectedKey, guard)}</div>
        <div slot="composer" class="composer-dock">
          <metre-composer-bar
            .value=${this.composerDraft}
            .sendKey=${this.localSettingsDraft?.sendKey ?? this.model.composerLive?.sendKey ?? this.model.settings?.sendKey ?? "enter"}
            .queuedItems=${this.model.composerLive?.queuedItems ?? []}
            .attachments=${this.model.composerLive?.attachments ?? INITIAL_ATTACHMENT_MODEL}
            .quotedReply=${this.model.composerLive?.quotedReply ?? NO_QUOTED_REPLY}
            .slashCommands=${this.model.composerLive?.slashCommands ?? []}
            ?streaming=${Boolean(this.model.streaming)}
            ?disabled=${guard.disabled}
            @metre-composer-input=${(event: CustomEvent<ComposerInputEventDetail>) => {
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
            <metre-tempo-chip
              slot="tempo"
              .tier=${this.model.composerLive?.tempoTier ?? "off"}
            ></metre-tempo-chip>
          </metre-composer-bar>
        </div>
        ${this.activePaneMode !== null
          ? html`<div
              slot="workbench"
              class="workbench-slot"
              @workbench-close=${() => {
                this.activePaneMode = null;
              }}
            >
              ${this.renderWorkbenchSlot()}
            </div>`
          : nothing}
        ${this.renderLiveOverlays(selectedKey)}
      </metre-live-layout>
    `;
  }

  private renderLiveOverlays(selectedKey: string | null): TemplateResult {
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
            @close-requested=${() => {
              this.activeOverlay = closeLiveOverlay(this.activeOverlay, "shortcuts-help");
            }}
          ></metre-shortcuts-help>`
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
      return html`
        ${errorBanner}
        ${this.model.recap
          ? html`<metre-recap-bar
              .model=${this.model.recap}
              @metre-recap-close=${() => this.handleRecapClose()}
            ></metre-recap-bar>`
          : nothing}
        <metre-home-stage .model=${HOME_STAGE_DEFAULT_MODEL}></metre-home-stage>
      `;
    }
    return html`
      ${errorBanner}
      ${this.model.telemetrySummary
        ? html`<metre-telemetry-bar
            .context=${this.model.telemetrySummary.context}
            .latency=${this.model.telemetrySummary.latency}
            .usage=${this.model.telemetrySummary.usage}
          ></metre-telemetry-bar>`
        : nothing}
      <metre-timeline .items=${this.items}></metre-timeline>
      ${guard.disabled ? html`<p class="write-guard" role="status">${guard.reason}</p>` : nothing}
    `;
  }

  private renderWorkbenchSlot(): TemplateResult | typeof nothing {
    switch (this.activePaneMode) {
      case "diff":
        return html`<metre-diff-panel .diffText=${this.model.diffText ?? ""}></metre-diff-panel>`;
      case "workbench":
        return html`<metre-workbench-pane .tabs=${[]} .activeTabId=${null}></metre-workbench-pane>`;
      case "score":
        return html`<metre-ensemble-board
          .model=${this.ensembleBoardModel()}
          @metre-board-select-thread=${(event: CustomEvent<EnsembleBoardSelectThreadDetail>) =>
            this.emitSessionJump(event.detail.threadId)}
          @metre-board-open-pending=${(event: CustomEvent<EnsembleBoardOpenPendingDetail>) =>
            this.emitSessionJump(event.detail.threadId)}
        ></metre-ensemble-board>`;
      default:
        return nothing;
    }
  }

  private ensembleBoardModel(): EnsembleBoardModel {
    return projectLiveEnsembleBoardModel(this.model.boardSnapshot);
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
    ];
    return [...sessions, ...actions];
  }

  private currentSessionLabel(): string | undefined {
    const key = this.model.selectedKey;
    return key ? resolveSessionLabel(this.model.sessions, key) : undefined;
  }

  private toggleSidebar(): void {
    this.sidebarCollapsed = !this.sidebarCollapsed;
  }

  private setSidebarCollapsed(collapsed: boolean): void {
    this.sidebarCollapsed = collapsed;
  }

  private handleTopbarPaneSelect(event: TopbarPaneSelectEvent): void {
    this.activePaneMode = nextTopbarPaneMode(this.activePaneMode, event.detail.mode);
  }

  private handleComposerSubmit(event: CustomEvent<ComposerSubmitEventDetail>): void {
    const text = event.detail.value;
    this.composerDraft = "";
    this.dispatchEvent(
      new CustomEvent<{ key: string | null; text: string }>("metre-send-message", {
        detail: { key: this.model.selectedKey, text },
        bubbles: true,
        composed: true,
      }),
    );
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
      return;
    }
    this.activeOverlay = null;
    this.emitSessionJump(selection.key);
  }

  private handleWorkspaceShortcut(action: ShortcutAction, event: ShortcutKeyEvent): boolean {
    const effect = resolveWorkspaceShortcut(action, event, {
      visibleSessionKeys: this.visibleSessionKeys(),
      selectedKey: this.model.selectedKey,
    });
    switch (effect.kind) {
      case "toggle-sidebar":
        this.sidebarCollapsed = !this.sidebarCollapsed;
        return true;
      case "toggle-palette":
        this.activeOverlay = toggleLiveOverlay(this.activeOverlay, "palette");
        return true;
      case "toggle-shortcuts-help":
        this.activeOverlay = toggleLiveOverlay(this.activeOverlay, "shortcuts-help");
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

  // ---------- Scenario mode (PR-5 screenshot acceptance) ----------

  private renderScenario(snapshot: ScenarioAppSnapshot): TemplateResult {
    const connectionModel: ConnectionModel =
      snapshot.connectionState === "offline"
        ? { status: "offline", attempt: 0, nextRetryAt: null }
        : snapshot.connectionState === "reconnecting"
          ? { status: "reconnecting", attempt: 1, nextRetryAt: null }
          : { status: "online", attempt: 0, nextRetryAt: null };
    const voiceParts = snapshot.offline
      ? [
          {
            id: "voice-hint",
            label: snapshot.offline.voiceHintZh,
            playback: "idle",
            wasPlayingBeforeDisconnect: true,
          },
        ]
      : [];
    const openWorkbench = snapshot.workbench?.open ? snapshot.workbench : null;
    const hasBottomBar =
      snapshot.tempoChip !== null || snapshot.engineMenu !== null || snapshot.approvalQueue !== null;

    return html`
      <metre-offline-banner .model=${connectionModel} .voiceParts=${voiceParts}></metre-offline-banner>
      ${openWorkbench
        ? html`<div class="scenario-topbar">
            <metre-topbar
              data-testid="topbar"
              .sessionLabel=${openWorkbench.mainDialogTitleZh}
              sidebar-expanded
            ></metre-topbar>
          </div>`
        : nothing}
      <div class=${openWorkbench ? "layout layout--split" : "layout"}>
        <main class="stage">
          ${snapshot.recapBar
            ? html`<metre-recap-bar
                class="metre-recap"
                data-testid="month-recap"
                .model=${toShellRecapBarModel(snapshot.recapBar)}
              ></metre-recap-bar>`
            : nothing}
          ${this.renderScenarioStageBody(snapshot)}
          ${snapshot.offline
            ? html`<button
                type="button"
                class="offline-write-button"
                data-testid="offline-write-button"
                ?disabled=${snapshot.offline.writeButtonDisabled}
              >
                ${snapshot.offline.writeButtonLabelZh}
              </button>`
            : nothing}
          ${snapshot.approvalQueue ? this.renderScenarioApprovalDock(snapshot.approvalQueue) : nothing}
          ${hasBottomBar
            ? html`<div class="scenario-bar">
                ${this.renderScenarioTempoChip(snapshot.tempoChip)}
                ${this.renderScenarioEngineMenu(snapshot.engineMenu)}
                ${snapshot.approvalQueue
                  ? html`<metre-perm-chips
                      data-testid="perm-tray"
                      .gateway=${null}
                      .runtimePolicy=${null}
                    ></metre-perm-chips>`
                  : nothing}
              </div>`
            : nothing}
        </main>
        ${openWorkbench
          ? html`<aside class="scenario-workbench" aria-label="工作台">
              ${this.renderScenarioWorkbenchPane(openWorkbench)}
            </aside>`
          : nothing}
      </div>
      ${snapshot.lockCurtain ? this.renderScenarioLockCurtain(snapshot.lockCurtain) : nothing}
    `;
  }

  private renderScenarioStageBody(snapshot: ScenarioAppSnapshot): TemplateResult {
    if (snapshot.turnItems.length > 0) {
      return html`<div class="scenario-timeline">
        <metre-timeline .items=${snapshot.turnItems.map(toThreadTurnItem)}></metre-timeline>
      </div>`;
    }
    if (snapshot.diff) {
      return html`<div class="scenario-diff">${this.renderScenarioDiff(snapshot.diff)}</div>`;
    }
    if (snapshot.compare) {
      return html`<div class="scenario-compare">${this.renderScenarioCompare(snapshot.compare)}</div>`;
    }
    if (snapshot.ensemble) {
      return this.renderScenarioEnsemble(snapshot);
    }
    if (snapshot.askUser) {
      return html`<div class="scenario-ask">${this.renderScenarioAskUser(snapshot.askUser)}</div>`;
    }
    return html`<metre-home-stage
      class="metre-stage"
      data-testid="metre-stage"
      .model=${{
        catStatus: "idle",
        guideText: snapshot.recapBar?.emptyStateHintZh ?? HOME_STAGE_DEFAULT_MODEL.guideText,
      }}
    ></metre-home-stage>`;
  }

  private renderScenarioTempoChip(model: TempoChipModel | null): TemplateResult | typeof nothing {
    if (!model) {
      return nothing;
    }
    return html`
      <div class="metre-tempo" data-testid="tempo-chip">
        <span data-testid="tempo-label">${stripTempoArrow(model.quietLabelZh)}</span>
        <span data-testid="tempo-arrow" aria-hidden="true">∨</span>
      </div>
    `;
  }

  private renderScenarioEngineMenu(model: EngineMenuModel | null): TemplateResult | typeof nothing {
    if (!model) {
      return nothing;
    }
    const menuState: EngineMenuState = {
      engines: model.itemsZh.map((label, index) => ({
        id: `engine-${index}`,
        label,
        kind: "built-in",
        available: true,
        models: [],
      })),
      selectedEngineId: null,
      selectedModelId: null,
    };
    // The real clickable trigger button inside <metre-engine-menu>'s shadow
    // root already carries `data-testid="engine-chip"` and handles toggle +
    // #842 focus return. Do not mirror `data-testid="engine-chip"` or attach
    // a forwarding click handler on the host, which would recurse when the
    // inner button's composed click event bubbles back up.
    return html`
      <metre-engine-menu .focusManager=${this.focusManager} .menuState=${menuState}></metre-engine-menu>
    `;
  }

  private renderScenarioWorkbenchPane(model: WorkbenchModel): TemplateResult {
    const tabs = model.tabsZh.map((label, index) => ({
      id: `tab-${index}`,
      label,
      kind: "file" as const,
      dirty: false,
    }));
    return html`
      <metre-workbench-pane .tabs=${tabs} active-tab-id=${tabs[0]?.id ?? null}></metre-workbench-pane>
    `;
  }

  private renderScenarioApprovalDock(model: ApprovalQueueModel): TemplateResult {
    const primary: ApprovalQueueItem = {
      id: "scenario-primary",
      threadId: "",
      source: "exec_approval",
      state: "pending",
      createdAt: 0,
      payload: model.mainCardBodyZh,
      isDescendant: model.childSessionBadgeLabelZh.length > 0,
      childTitle: model.childSessionBadgeLabelZh || undefined,
    };
    const queued: ApprovalQueueItem[] = model.queuedCardTitlesZh.map((title, index) => ({
      id: `scenario-queued-${index}`,
      threadId: "",
      source: "exec_approval",
      state: "pending",
      createdAt: index + 1,
      payload: title,
      isDescendant: false,
    }));
    const queue: ApprovalQueue = { primary, queued };
    return html`
      <div class="scenario-approval-dock">
        <metre-approval-modal .queue=${queue} .controller=${null}></metre-approval-modal>
      </div>
    `;
  }

  private renderScenarioAskUser(model: AskUserModel): TemplateResult {
    return html`
      <metre-ask-card .question=${model.singleChoiceQuestionZh} .options=${model.singleChoiceOptionsZh}></metre-ask-card>
    `;
  }

  private renderScenarioEnsemble(snapshot: ScenarioAppSnapshot): TemplateResult {
    const model = snapshot.ensemble as EnsembleModel;
    const hasUsageColumn = model.columnsZh.length > 2;
    return html`
      <section class="ensemble-board" data-testid="ensemble-board">
        <table class="ensemble-table">
          <thead>
            <tr>
              ${model.columnsZh.map((col) => html`<th>${col}</th>`)}
            </tr>
          </thead>
          <tbody>
            ${snapshot.sessions.map(
              (session, index) => html`
                <tr>
                  <td>${session.labelZh}</td>
                  <td>${session.statusZh}</td>
                  ${hasUsageColumn ? html`<td>${(index + 1) * 120} 词元</td>` : nothing}
                </tr>
              `,
            )}
          </tbody>
        </table>
        <metre-usage-popover .turns=${[]}></metre-usage-popover>
      </section>
    `;
  }

  private renderScenarioCompare(model: ScenarioCompareModel): TemplateResult {
    const compareModel: RealCompareModel = {
      sides: [
        { id: "a", label: model.leftColumnLabelZh, status: "complete", text: model.completionStateZh },
        { id: "b", label: model.rightColumnLabelZh, status: "complete", text: model.completionStateZh },
      ],
      resolution: null,
    };
    return html`<metre-compare .model=${compareModel}></metre-compare>`;
  }

  private renderScenarioDiff(model: DiffModel): TemplateResult {
    return html`<metre-diff-panel
      data-testid="diff-panel"
      .diffText=${buildScenarioDiffText(model)}
    ></metre-diff-panel>`;
  }

  private renderScenarioLockCurtain(model: LockCurtainModel): TemplateResult {
    const status: MetreLockStatus = {
      locked: true,
      required: true,
      unlocked: false,
      lockedUntil: Date.now() + model.cooldownRemainingSeconds * 1000,
      configured: true,
    };
    return html`<metre-lock-gate .status=${status} .controller=${null} .onCancel=${null} ?dismissible=${false}></metre-lock-gate>`;
  }
}

function connectionLabel(value: GatewayConnectionState): string {
  switch (value) {
    case "connected":
      return "已连接";
    case "connecting":
      return "正在连接…";
    case "reconnecting":
      return "断线：正在重连…";
    case "disconnected":
      return "未连接";
  }
}
