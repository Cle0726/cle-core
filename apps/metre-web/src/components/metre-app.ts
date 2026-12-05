// Standalone Metre shell: sidebar session tree + wired timeline (K8-3 PR-2b).
//
// PR-1 rendered the sidebar only; PR-2 built the pure thread-store
// projection, metre-timeline and metre-turn-item in isolation. This slice
// wires them together: the main stage now renders <metre-timeline> for the
// selected session, backed by a per-thread replay+live reconciliation
// (ThreadStreamClient) driven off the gateway RPC port the bootstrap hands
// in via model.rpc.
//
// The reconciliation/projection logic that matters for the 30s-reconnect
// and dual-client consistency properties is kept in MetreThreadBridge below,
// deliberately decoupled from LitElement so it can be unit tested without
// mounting the component (see metre-app.test.ts).

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  buildSessionTree,
  filterSessionTree,
  type SessionFilter,
  type SessionTreeNode,
} from "../state/session-tree-store.js";
import { projectTurnItems, type ThreadTurnItem } from "../state/thread-store.js";
import type { GatewayConnectionState } from "../transport/gateway-client.js";
import type { SessionRow, ThreadEventEnvelope } from "../transport/rpc-types.js";
import { ThreadStreamClient, type ThreadRpc } from "../transport/thread-stream-client.js";
import "./thread/metre-timeline.js";

export interface MetreAppModel {
  readonly sessions: readonly SessionRow[];
  readonly connection: GatewayConnectionState;
  readonly selectedKey: string | null;
  /** Gateway RPC port used to replay/sync the selected thread. Optional so
   * existing callers/tests that only exercise the read-only sidebar keep
   * working unchanged. */
  readonly rpc?: ThreadRpc | null;
}

const FILTERS: ReadonlyArray<{ readonly id: SessionFilter; readonly label: string }> = [
  { id: "all", label: "全部" },
  { id: "running", label: "在跑" },
  { id: "waiting", label: "等你" },
  { id: "unread", label: "未读" },
  { id: "error", label: "出错" },
];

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

@customElement("metre-app")
export class MetreApp extends LitElement {
  @property({ attribute: false }) model: MetreAppModel = {
    sessions: [],
    connection: "disconnected",
    selectedKey: null,
  };

  @state() private filter: SessionFilter = "all";
  @state() private items: readonly ThreadTurnItem[] = [];

  private bridge: MetreThreadBridge | null = null;
  private bridgeRpc: ThreadRpc | null = null;
  private syncedKey: string | null = null;
  private wasConnected = false;

  static override styles = css`
    :host {
      display: grid;
      grid-template-columns: 260px 1fr;
      min-height: 100vh;
    }
    .sidebar {
      background: var(--metre-sidebar);
      border-right: 1px solid var(--metre-line);
      display: flex;
      flex-direction: column;
      overflow: auto;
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
      overflow: hidden;
    }
    .placeholder {
      display: grid;
      place-items: center;
      height: 100%;
      color: var(--metre-muted);
      padding: 24px;
    }
  `;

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
    return html`
      <aside class="sidebar" aria-label="会话列表">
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
          ? html`<metre-timeline .items=${this.items}></metre-timeline>`
          : html`<p class="placeholder">选一条会话开始阅读。</p>`}
      </main>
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
        >
          ${label}
        </button>
        ${node.children.length > 0
          ? html`<ul>${node.children.map((child) => this.renderNode(child))}</ul>`
          : nothing}
      </li>
    `;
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
