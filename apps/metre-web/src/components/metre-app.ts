// Standalone Metre shell: sidebar session tree + wired timeline (K8-3 PR-2b)
// + a11y/offline/shell/telemetry layer wiring (this slice).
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
//    the keystroke silently.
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
//
// FocusManager (a11y/) has no consumer in this slice: nothing in
// metre-app.ts opens a dismissible overlay/popover yet (that lands with
// search/engine-menu/approval-modal wiring), so it is intentionally not
// instantiated here to avoid dead, untestable code.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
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

@customElement("metre-app")
export class MetreApp extends LitElement {
  @property({ attribute: false }) model: MetreAppModel = {
    sessions: [],
    connection: "disconnected",
    selectedKey: null,
  };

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
  `;

  override connectedCallback(): void {
    super.connectedCallback();
    this.unregisterWorkspaceLayer = this.shortcutRouter.registerLayer({
      id: "workspace",
      isActive: () => true,
      handle: (action, event) => this.handleWorkspaceShortcut(action, event),
    });
    window.addEventListener("keydown", this.handleWindowKeydown, true);
  }

  override disconnectedCallback(): void {
    window.removeEventListener("keydown", this.handleWindowKeydown, true);
    this.unregisterWorkspaceLayer?.();
    this.unregisterWorkspaceLayer = null;
    super.disconnectedCallback();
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
