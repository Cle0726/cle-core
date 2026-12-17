// Decoupled "all sessions" board -- the DOM half of the K8-3 gap lane W9b
// pairing with the pure projection in `./all-sessions-store.ts`. This
// component owns rendering and user interaction only; it never computes
// rows, counts, or usage numbers itself -- everything it shows comes from
// `view` / `usageByKey` / `usageLoadingKeys` / `usageErrorsByKey` props set
// by its caller. No DOM query against third-party services, no fabricated
// placeholder data.
//
// Per `all-sessions-store.ts`'s module header, `view.hiddenCount` is
// informational only (see METRE-BOARD-SPEC.md 三 3.3 / 六(2)'s "dead button"
// finding) -- it renders as a label, never a `<button>`.

import { LitElement, css, html, type CSSResultGroup, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import type { AllSessionsMark, AllSessionsRow, AllSessionsView } from "./all-sessions-store.js";
import type { SessionFilter } from "../../state/session-tree-store.js";
import { formatCostUsd, formatTokenCount } from "../telemetry/usage.js";

/** Shape of one `usageByKey` entry -- a real `sessions.usage` read, never fabricated. */
export interface AllSessionsUsageStat {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly costUsd?: number | null;
  readonly turnCount?: number | null;
}

interface FilterPillSpec {
  readonly value: SessionFilter;
  readonly label: string;
}

const FILTER_PILLS: readonly FilterPillSpec[] = [
  { value: "all", label: "全部" },
  { value: "running", label: "在跑" },
  { value: "waiting", label: "等你" },
  { value: "unread", label: "未读" },
  { value: "error", label: "出错" },
];

function markLabel(mark: AllSessionsMark): string {
  switch (mark) {
    case "run":
      return "运行中";
    case "fail":
      return "出错";
    case "wait":
      return "等待中";
    default:
      return "已完成";
  }
}

const ROW_BASE_INDENT_PX = 8;
const ROW_DEPTH_INDENT_PX = 16;

@customElement("metre-all-sessions-board")
export class MetreAllSessionsBoard extends LitElement {
  static override styles: CSSResultGroup = css`
    :host {
      display: block;
      font-family: var(--metre-sans);
      color: var(--metre-text);
    }

    .board {
      display: flex;
      flex-direction: column;
      gap: 12px;
      border-radius: 12px;
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      padding: 16px;
    }

    /* Panel title row, same geometry as <metre-ensemble-board>'s .board-head. */
    .board-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .board-title {
      margin: 0;
      min-width: 0;
      font: 400 22px/1.2 var(--metre-serif, Georgia, serif);
      color: var(--metre-text, #1b1a18);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .close-btn {
      appearance: none;
      width: 30px;
      height: 30px;
      flex: none;
      display: grid;
      place-items: center;
      border: 0;
      border-radius: 9px;
      background: transparent;
      color: var(--metre-muted, #77736b);
      cursor: pointer;
    }
    .close-btn svg {
      width: 16px;
      height: 16px;
    }
    .close-btn:hover {
      background: var(--metre-hover, #f0eee6);
      color: var(--metre-text, #1b1a18);
    }
    .close-btn:focus-visible {
      outline: 2px solid var(--metre-accent, #2f4bb0);
      outline-offset: 2px;
    }

    .header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .filters {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }

    .filter-pill {
      border-radius: 999px;
      border: 1px solid var(--metre-line);
      background: var(--metre-surface);
      color: var(--metre-muted);
      font: inherit;
      font-size: 13px;
      padding: 4px 12px;
      cursor: pointer;
    }

    .filter-pill.active {
      background: var(--metre-accent-soft);
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }

    .counts {
      display: flex;
      gap: 12px;
      font-size: 13px;
      color: var(--metre-muted);
    }

    .placeholder {
      margin: 0;
      padding: 12px 0;
      font-size: 13px;
      color: var(--metre-muted);
    }

    .rows {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .row-group {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .row {
      display: flex;
      align-items: center;
      gap: 8px;
      border-radius: 8px;
      padding: 6px 8px;
    }

    .row.selected {
      box-shadow: inset 2px 0 0 var(--metre-accent);
      background: var(--metre-accent-soft);
    }

    .mark {
      flex-shrink: 0;
      width: 8px;
      height: 8px;
      border-radius: 999px;
      background: var(--metre-muted);
    }

    .mark-run {
      background: var(--metre-accent);
    }

    .mark-fail {
      background: var(--metre-danger);
    }

    .mark-wait {
      width: 6px;
      height: 6px;
      background: transparent;
      border: 2px solid var(--metre-muted);
    }

    .row-title {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      text-align: left;
      background: none;
      border: none;
      font: inherit;
      color: inherit;
      cursor: pointer;
      padding: 0;
    }

    .badge {
      flex-shrink: 0;
      font-size: 11px;
      color: var(--metre-muted);
      background: var(--metre-surface);
      border: 1px solid var(--metre-line);
      border-radius: 999px;
      padding: 1px 6px;
    }

    .usage-toggle {
      flex-shrink: 0;
      border-radius: 999px;
      border: 1px solid var(--metre-line);
      background: var(--metre-surface);
      color: var(--metre-muted);
      font: inherit;
      font-size: 12px;
      padding: 2px 10px;
      cursor: pointer;
    }

    .usage-toggle[aria-expanded="true"] {
      background: var(--metre-accent-soft);
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }

    .usage-panel {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      font-size: 12px;
      color: var(--metre-muted);
      background: var(--metre-surface);
      border: 1px solid var(--metre-line);
      border-radius: 8px;
      padding: 8px 10px;
    }

    .usage-panel.error {
      color: var(--metre-danger);
    }

    .hidden-label {
      margin: 0;
      font-size: 12px;
      color: var(--metre-muted);
    }

    @media (max-width: 1024px) {
      .board {
        padding: 12px;
        gap: 8px;
      }

      .counts {
        gap: 8px;
      }
    }
  `;

  @property({ attribute: false }) view: AllSessionsView | null = null;
  @property({ attribute: false }) filter: SessionFilter = "all";
  @property({ attribute: false }) selectedKey: string | null = null;
  @property({ attribute: false }) loading = false;
  @property({ attribute: false }) usageByKey: ReadonlyMap<string, AllSessionsUsageStat> = new Map();
  @property({ attribute: false }) usageLoadingKeys: ReadonlySet<string> = new Set();
  @property({ attribute: false }) usageErrorsByKey: ReadonlyMap<string, string> = new Map();

  @state() private expandedKeys: ReadonlySet<string> = new Set();

  protected override update(changed: PropertyValues<this>): void {
    const focused = changed.has("view") ? this.shadowRoot?.activeElement : null;
    super.update(changed);

    // Moving a keyed row can blur its button even though repeat kept the node.
    // Never redirect focus from a new owner or to a replacement row.
    if (
      focused instanceof HTMLButtonElement &&
      focused.isConnected &&
      focused.matches(".row-title, .usage-toggle") &&
      this.shadowRoot?.contains(focused) &&
      this.ownerDocument.activeElement === this.ownerDocument.body
    ) {
      focused.focus({ preventScroll: true });
    }
  }

  private emitFilter(value: SessionFilter): void {
    this.dispatchEvent(
      new CustomEvent("metre-all-sessions-filter", {
        detail: { filter: value },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private emitSelect(sessionKey: string): void {
    this.dispatchEvent(
      new CustomEvent("metre-all-sessions-select", {
        detail: { sessionKey },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private toggleUsage(sessionKey: string): void {
    const next = new Set(this.expandedKeys);
    const expanded = !next.has(sessionKey);
    if (expanded) {
      next.add(sessionKey);
    } else {
      next.delete(sessionKey);
    }
    this.expandedKeys = next;
    this.dispatchEvent(
      new CustomEvent("metre-all-sessions-expand-usage", {
        detail: { sessionKey, expanded },
        bubbles: true,
        composed: true,
      }),
    );
  }

  protected override render(): TemplateResult {
    return html`
      <div class="board">
        ${this.renderHead()} ${this.renderHeader()} ${this.renderBody()}
      </div>
    `;
  }

  /** Title row + close, matching the 总谱 dock; closing goes through the host's `workbench-close`. */
  private renderHead(): TemplateResult {
    return html`
      <div class="board-head">
        <h2 class="board-title">全部会话</h2>
        <button
          type="button"
          class="close-btn"
          aria-label="收起全部会话"
          title="收起"
          @click=${this.handleClose}
        >
          <svg
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M5 5l10 10M15 5L5 15" />
          </svg>
        </button>
      </div>
    `;
  }

  private readonly handleClose = (): void => {
    this.dispatchEvent(new CustomEvent("workbench-close", { bubbles: true, composed: true }));
  };

  private renderHeader(): TemplateResult {
    const view = this.view;
    return html`
      <div class="header">
        <div class="filters">
          ${FILTER_PILLS.map(
            (pill) => html`
              <button
                type="button"
                class="filter-pill ${this.filter === pill.value ? "active" : ""}"
                aria-pressed=${this.filter === pill.value}
                @click=${() => this.emitFilter(pill.value)}
              >
                ${pill.label}
              </button>
            `,
          )}
        </div>
        ${view !== null
          ? html`
              <div class="counts">
                <span>在跑 ${view.runningCount}</span>
                <span>等你 ${view.waitingCount}</span>
              </div>
            `
          : ""}
      </div>
    `;
  }

  private renderBody(): TemplateResult {
    const view = this.view;
    if (view === null) {
      return html`<p class="placeholder">${this.loading ? "正在读取全部会话…" : "暂无会话数据"}</p>`;
    }
    return html`
      <div class="rows">
        ${repeat(view.rows, (row) => row.key, (row) => this.renderRow(row))}
      </div>
      ${view.hiddenCount > 0 ? html`<p class="hidden-label">+${view.hiddenCount} 条未展开</p>` : ""}
    `;
  }

  private renderRow(row: AllSessionsRow): TemplateResult {
    const expanded = this.expandedKeys.has(row.key);
    const selected = this.selectedKey === row.key;
    const indentPx = ROW_BASE_INDENT_PX + row.depth * ROW_DEPTH_INDENT_PX;
    return html`
      <div class="row-group">
        <div class="row ${selected ? "selected" : ""}" style="padding-left: ${indentPx}px">
          <span class="mark mark-${row.mark}" aria-label=${markLabel(row.mark)}></span>
          <button type="button" class="row-title" @click=${() => this.emitSelect(row.key)}>
            ${row.title}
          </button>
          ${row.childCount > 0 ? html`<span class="badge">${row.childCount} 子会话</span>` : ""}
          <button
            type="button"
            class="usage-toggle"
            aria-expanded=${expanded ? "true" : "false"}
            @click=${() => this.toggleUsage(row.key)}
          >
            用量
          </button>
        </div>
        ${expanded ? this.renderUsagePanel(row, indentPx) : ""}
      </div>
    `;
  }

  private renderUsagePanel(row: AllSessionsRow, indentPx: number): TemplateResult {
    const panelStyle = `margin-left: ${indentPx + ROW_DEPTH_INDENT_PX}px`;
    if (this.usageLoadingKeys.has(row.key)) {
      return html`<div class="usage-panel" style=${panelStyle}>正在读取用量…</div>`;
    }
    const error = this.usageErrorsByKey.get(row.key);
    if (error !== undefined) {
      return html`<div class="usage-panel error" style=${panelStyle}>${error}</div>`;
    }
    const stat = this.usageByKey.get(row.key);
    if (stat === undefined) {
      return html`<div class="usage-panel" style=${panelStyle}>暂无用量数据</div>`;
    }
    return html`
      <div class="usage-panel" style=${panelStyle}>
        <span>输入 ${formatTokenCount(stat.inputTokens)}</span>
        <span>输出 ${formatTokenCount(stat.outputTokens)}</span>
        <span>合计 ${formatTokenCount(stat.totalTokens)}</span>
        <span>花费 ${formatCostUsd(stat.costUsd ?? null)}</span>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-all-sessions-board": MetreAllSessionsBoard;
  }
}
