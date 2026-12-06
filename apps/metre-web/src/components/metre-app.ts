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
//    sidebar/keyboard-nav.ts). Actions with no mounted UI yet
//    (command-palette, new-session, shortcut-help) correctly resolve to
//    "none" so the router reports them unhandled rather than swallowing
//    the keystroke silently. A second "overlay" layer (priority 3, above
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
import {
  buildSessionTree,
  filterSessionTree,
  flattenSessionTree,
  type SessionFilter,
  type SessionTreeNode,
} from "../state/session-tree-store.js";
import { projectTurnItems, type ThreadTurnItem } from "../state/thread-store.js";
import type { GatewayConnectionState } from "../transport/gateway-client.js";
import type { SessionRow, ThreadEventEnvelope } from "../transport/rpc-types.js";
import { ThreadStreamClient, type ThreadRpc } from "../transport/thread-stream-client.js";
import { SafetyAndA11yController, type SafetyControllerPorts } from "../controllers/safety-controller.js";
import { nthVisibleSessionKey, stepSessionKey, type StepDirection } from "./sidebar/index.js";
import "./offline/metre-offline-banner.js";
import "./shell/index.js";
import type { HomeStageModel, RecapBarModel } from "./shell/index.js";
import {
  cacheHitRatePercent,
  contextUsedPercent,
  contextWatermark,
  formatCostUsd,
  formatLatencyMs,
  formatTokenCount,
  type ContextCapacity,
  type LatencySummary,
  type UsageTotals,
} from "./telemetry/index.js";
import "./thread/metre-timeline.js";
import "./engine-menu/metre-engine-menu.js";
import type { EngineMenuState } from "./engine-menu/engine-menu-state.js";
import "./approval/metre-approval-modal.js";
import "./approval/metre-ask-card.js";
import "./approval/metre-lock-gate.js";
import type { MetreLockStatus } from "./approval/metre-lock-controller.js";
import type { ApprovalQueue, ApprovalQueueItem } from "./approval/approval-queue-store.js";
import "./permissions/metre-perm-chips.js";
import "./topbar/metre-topbar.js";
import "./workbench/metre-workbench-pane.js";
import "./usage-popover/metre-usage-popover.js";
import "./compare/metre-compare.js";
import type { CompareModel as RealCompareModel } from "../state/compare-state.js";
import "./diff/metre-diff-panel.js";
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
}

const FILTERS: ReadonlyArray<{ readonly id: SessionFilter; readonly label: string }> = [
  { id: "all", label: "全部" },
  { id: "running", label: "在跑" },
  { id: "waiting", label: "等你" },
  { id: "unread", label: "未读" },
  { id: "error", label: "出错" },
];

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

  constructor(ports: MetreThreadBridgePorts) {
    this.stream = new ThreadStreamClient({ rpc: ports.rpc });
  }

  /** Currently retained items for a thread. Never triggers network I/O. */
  projectedItems(threadId: string): readonly ThreadTurnItem[] {
    return projectTurnItems(this.stream.getState(threadId).events);
  }

  /** Full reconciliation for a thread -- used on selection and on reconnect. */
  async sync(threadId: string): Promise<readonly ThreadTurnItem[]> {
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
 * keyboard-nav helpers; actions with no mounted UI yet in metre-app.ts
 * (command-palette, new-session, shortcut-help, escape, submit) correctly
 * resolve to "none" so the router reports them unhandled rather than
 * silently swallowing the keystroke.
 */
export function resolveWorkspaceShortcut(
  action: ShortcutAction,
  event: Pick<ShortcutKeyEvent, "key" | "shiftKey">,
  context: WorkspaceShortcutContext,
): WorkspaceShortcutEffect {
  switch (action) {
    case "toggle-sidebar":
      return { kind: "toggle-sidebar" };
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

  @state() private filter: SessionFilter = "all";
  @state() private items: readonly ThreadTurnItem[] = [];
  @state() private sidebarCollapsed = false;
  @state() private connectionModel: ConnectionModel = INITIAL_CONNECTION_MODEL;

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
  private safety: SafetyAndA11yController | null = null;
  private safetyCache: { readonly basePorts: SafetyControllerPorts; readonly approvalThreadId: string } | null =
    null;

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
    .sidebar {
      background: var(--metre-sidebar);
      border-right: 1px solid var(--metre-line);
      display: flex;
      flex-direction: column;
      overflow-y: auto;
      overflow-x: hidden;
      flex-shrink: 0;
      transition: width var(--motion-base, 220ms) ease;
    }
    .brand {
      font-family: var(--metre-serif);
      padding: 16px;
      border-bottom: 1px solid var(--metre-line);
    }
    .filters {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      padding: 8px 12px;
      border-bottom: 1px solid var(--metre-line);
    }
    .filters button {
      border: 1px solid var(--metre-line-strong);
      background: var(--metre-surface);
      border-radius: 4px;
      padding: 2px 8px;
      cursor: pointer;
    }
    .filters button[aria-pressed="true"] {
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 4px 0;
    }
    li button {
      display: block;
      width: 100%;
      border: 0;
      background: transparent;
      text-align: left;
      padding: 6px 12px;
      cursor: pointer;
      color: var(--metre-text);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    li button:hover {
      background: var(--metre-sidebar-hover);
    }
    li button[aria-current="true"] {
      background: var(--metre-sidebar-active);
    }
    .connection {
      padding: 6px 12px;
      color: var(--metre-sidebar-muted);
      font-size: 12px;
      border-top: 1px solid var(--metre-line);
    }
    .stage {
      display: flex;
      flex-direction: column;
      min-height: 0;
      min-width: 0;
      flex: 1 1 auto;
      overflow: hidden;
    }
    .telemetry {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      padding: 6px 12px;
      font-size: 12px;
      color: var(--metre-muted);
      border-bottom: 1px solid var(--metre-line);
    }
    .telemetry [data-watermark="high"] {
      color: var(--metre-danger);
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
    // FocusManager (#842): EngineMenuController only pushes/pops layers on
    // it, it never listens for Escape itself (see engine-menu-controller.ts).
    this.unregisterOverlayLayer = this.shortcutRouter.registerLayer({
      id: "overlay",
      isActive: () => this.focusManager.depth > 0,
      handle: (action) => (action === "escape" ? this.focusManager.popTopLayer() : false),
    });
    window.addEventListener("keydown", this.handleWindowKeydown, true);
    this.maybeLoadScenarioFromUrl();
  }

  override disconnectedCallback(): void {
    window.removeEventListener("keydown", this.handleWindowKeydown, true);
    this.unregisterWorkspaceLayer?.();
    this.unregisterWorkspaceLayer = null;
    this.unregisterOverlayLayer?.();
    this.unregisterOverlayLayer = null;
    this.safety?.dispose();
    this.safety = null;
    this.safetyCache = null;
    super.disconnectedCallback();
  }

  override willUpdate(_changed: PropertyValues): void {
    this.maybeLoadScenarioFromUrl();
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
    const roots = buildSessionTree(this.model.sessions);
    const visible = filterSessionTree(roots, this.filter);
    const guard = writeGuard(this.connectionModel.status);
    return html`
      <metre-offline-banner
        .model=${this.connectionModel}
        @retry-requested=${() => this.model.onManualRetry?.()}
      ></metre-offline-banner>
      <div class="layout">
        <aside
          class="sidebar"
          aria-label="会话列表"
          aria-hidden=${this.sidebarCollapsed}
          style="width: ${this.sidebarCollapsed ? "0" : "260"}px"
        >
          <div class="brand">总谱</div>
          <div class="filters" role="group" aria-label="会话筛选">
            ${FILTERS.map(
              (item) => html`
                <button
                  type="button"
                  aria-pressed=${this.filter === item.id}
                  @click=${() => this.setFilter(item.id)}
                >
                  ${item.label}
                </button>
              `,
            )}
          </div>
          <ul>
            ${visible.map((node) => this.renderNode(node))}
          </ul>
          <div class="connection" role="status">${connectionLabel(this.model.connection)}</div>
        </aside>
        <main class="stage">
          ${this.model.selectedKey
            ? html`
                ${this.renderTelemetry()}
                <metre-timeline .items=${this.items}></metre-timeline>
                ${guard.disabled
                  ? html`<p class="write-guard" role="status">${guard.reason}</p>`
                  : nothing}
              `
            : html`
                ${this.model.recap
                  ? html`<metre-recap-bar
                      .model=${this.model.recap}
                      @metre-recap-close=${() => this.handleRecapClose()}
                    ></metre-recap-bar>`
                  : nothing}
                <metre-home-stage .model=${HOME_STAGE_DEFAULT_MODEL}></metre-home-stage>
              `}
        </main>
      </div>
    `;
  }

  private renderTelemetry(): TemplateResult | typeof nothing {
    const summary = this.model.telemetrySummary;
    if (!summary) {
      return nothing;
    }
    const { usage, latency, context } = summary;
    const hitRate = cacheHitRatePercent(usage.cacheRead, usage.input);
    return html`
      <div class="telemetry" role="status" aria-label="用量与上下文摘要">
        <span>${formatTokenCount(usage.input + usage.output)} tok</span>
        <span>${formatCostUsd(usage.costUsd)}</span>
        ${hitRate !== null ? html`<span>缓存命中 ${hitRate}%</span>` : nothing}
        ${context
          ? html`<span data-watermark=${contextWatermark(context)}
              >${contextUsedPercent(context)}%</span
            >`
          : nothing}
        ${latency.avgTotalMs !== null
          ? html`<span
              >首字 ${formatLatencyMs(latency.avgFirstTokenMs)} · 总时
              ${formatLatencyMs(latency.avgTotalMs)}</span
            >`
          : nothing}
      </div>
    `;
  }

  private setFilter(filter: SessionFilter): void {
    this.filter = filter;
  }

  private renderNode(node: SessionTreeNode): TemplateResult {
    const label = node.session.label || node.session.key;
    return html`
      <li>
        <button
          type="button"
          aria-current=${this.model.selectedKey === node.session.key}
          style=${`padding-left: ${12 + node.depth * 14}px`}
          title=${node.session.key}
          @click=${() => this.emitSessionJump(node.session.key)}
        >
          ${label}
        </button>
        ${node.children.length > 0
          ? html`<ul>${node.children.map((child) => this.renderNode(child))}</ul>`
          : nothing}
      </li>
    `;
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
      case "jump":
        this.emitSessionJump(effect.key);
        return true;
      case "none":
        return false;
    }
  }

  private visibleSessionKeys(): readonly string[] {
    const roots = buildSessionTree(this.model.sessions);
    const visible = filterSessionTree(roots, this.filter);
    return flattenSessionTree(visible).map((node) => node.session.key);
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
