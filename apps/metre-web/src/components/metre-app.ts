// Minimal read-only shell: sidebar session tree skeleton.
// PR-1 deliberately renders nothing beyond session names and connection state.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  buildSessionTree,
  filterSessionTree,
  type SessionFilter,
  type SessionTreeNode,
} from "../state/session-tree-store.js";
import type { GatewayConnectionState } from "../transport/gateway-client.js";
import type { SessionRow, ThreadEventEnvelope } from "../transport/rpc-types.js";

export interface MetreAppModel {
  readonly sessions: readonly SessionRow[];
  readonly connection: GatewayConnectionState;
  readonly selectedKey: string | null;
}

const FILTERS: ReadonlyArray<{ readonly id: SessionFilter; readonly label: string }> = [
  { id: "all", label: "全部" },
  { id: "running", label: "在跑" },
  { id: "waiting", label: "等你" },
  { id: "unread", label: "未读" },
  { id: "error", label: "出错" },
];

@customElement("metre-app")
export class MetreApp extends LitElement {
  @property({ attribute: false }) model: MetreAppModel = {
    sessions: [],
    connection: "disconnected",
    selectedKey: null,
  };

  @state() private filter: SessionFilter = "all";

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
      display: grid;
      place-items: center;
      color: var(--metre-muted);
      padding: 24px;
    }
  `;

  /** Called by the bootstrap to reflect a newly observed thread event. */
  onThreadEvent(_envelope: ThreadEventEnvelope): void {
    // PR-1 is read-only; the event is accepted here so future PRs can project it.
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
        <p>选一条会话开始阅读。</p>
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

