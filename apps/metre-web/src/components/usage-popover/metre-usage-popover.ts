// Thin inline-expand usage detail card for a session's token/cost
// breakdown (K8-3-FRONTEND-DESIGN.md §3.3 L249: "sessions.usage 行内展开").
// Holds no gateway state itself -- `turns` is supplied by the caller and
// this component only projects it through usage-popover-state.ts and
// tracks its own open/closed and group-by UI state. Does not import from
// or wire into components/telemetry/, components/panes/, metre-app.ts or
// the legacy Control UI.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  buildUsagePopoverRows,
  formatUsagePopoverCostUsd,
  formatUsagePopoverTokenCount,
  isUsagePopoverEmpty,
  type UsagePopoverGroupBy,
  type UsagePopoverTurn,
} from "./usage-popover-state.ts";

const GROUP_LABELS: Readonly<Record<UsagePopoverGroupBy, string>> = {
  session: "按会话",
  model: "按模型",
};

@customElement("metre-usage-popover")
export class MetreUsagePopover extends LitElement {
  @property({ attribute: false }) turns: readonly UsagePopoverTurn[] = [];

  @state() private expanded = false;
  @state() private groupBy: UsagePopoverGroupBy = "session";

  static override styles = css`
    :host {
      display: block;
      font-size: 12px;
      color: var(--metre-text);
    }
    .toggle {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      border-radius: 999px;
      padding: 4px 12px;
      cursor: pointer;
      color: var(--metre-text);
      font-size: 12px;
      transition: background var(--motion-fast, 120ms) ease;
    }
    .toggle:hover {
      background: var(--metre-sidebar-hover);
    }
    .toggle[aria-expanded="true"] {
      border-color: var(--metre-accent);
      background: var(--metre-accent-soft);
      color: var(--metre-accent);
    }
    .panel {
      margin-top: 6px;
      border: 1px solid var(--metre-line);
      border-radius: 12px;
      padding: 6px;
      background: var(--metre-card);
      box-shadow: 0 12px 32px rgba(27, 26, 24, 0.14);
    }
    .group-tabs {
      display: flex;
      gap: 4px;
      margin-bottom: 6px;
      padding-bottom: 6px;
      border-bottom: 1px solid var(--metre-line);
    }
    .group-tabs button {
      border: 1px solid var(--metre-line);
      background: var(--metre-sidebar);
      border-radius: 999px;
      padding: 2px 10px;
      cursor: pointer;
      color: var(--metre-text);
      font-size: 11px;
      transition: background var(--motion-fast, 120ms) ease;
    }
    .group-tabs button:hover {
      background: var(--metre-sidebar-hover);
    }
    .group-tabs button[aria-pressed="true"] {
      border-color: var(--metre-accent);
      background: var(--metre-accent-soft);
      color: var(--metre-accent);
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th,
    td {
      text-align: left;
      padding: 4px 6px;
      font-size: 11px;
      white-space: nowrap;
      border-radius: 6px;
    }
    th {
      color: var(--metre-muted);
      font-weight: 500;
      border-bottom: 1px solid var(--metre-line);
    }
    tbody tr:hover td {
      background: var(--metre-sidebar-hover);
    }
    .num {
      text-align: right;
      font-family: var(--metre-mono);
    }
    .empty {
      color: var(--metre-muted);
      padding: 4px 0;
    }
  `;

  private handleEscape(event: KeyboardEvent): void {
    if (!this.expanded || event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.expanded = false;
    this.renderRoot.querySelector<HTMLButtonElement>(".toggle")?.focus({ preventScroll: true });
  }

  override render(): TemplateResult {
    return html`
      <button
        type="button"
        class="toggle"
        aria-haspopup="true"
        aria-expanded=${this.expanded}
        aria-controls="usage-popover-panel"
        @keydown=${this.handleEscape}
        @click=${this.toggleExpanded}
      >
        用量详情
      </button>
      ${this.expanded ? this.renderPanel() : nothing}
    `;
  }

  private renderPanel(): TemplateResult {
    const rows = buildUsagePopoverRows(this.turns, this.groupBy);
    const empty = isUsagePopoverEmpty(rows);
    return html`
      <div class="panel" id="usage-popover-panel" role="region" aria-label="用量详情">
        <div @keydown=${this.handleEscape} class="group-tabs" role="group" aria-label="用量分组方式">
          ${(Object.keys(GROUP_LABELS) as UsagePopoverGroupBy[]).map(
            (key) => html`
              <button
                type="button"
                aria-pressed=${this.groupBy === key}
                @click=${() => this.setGroupBy(key)}
              >
                ${GROUP_LABELS[key]}
              </button>
            `,
          )}
        </div>
        ${empty ? html`<p class="empty">暂无用量数据</p>` : this.renderTable(rows)}
      </div>
    `;
  }

  private renderTable(rows: ReturnType<typeof buildUsagePopoverRows>): TemplateResult {
    return html`
      <table>
        <thead>
          <tr>
            <th>${this.groupBy === "session" ? "会话" : "模型"}</th>
            <th class="num">输入</th>
            <th class="num">输出</th>
            <th class="num">缓存读</th>
            <th class="num">缓存写</th>
            <th class="num">花费</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(
            (row) => html`
              <tr>
                <td title=${row.label}>${row.label}</td>
                <td class="num">${formatUsagePopoverTokenCount(row.totals.input)}</td>
                <td class="num">${formatUsagePopoverTokenCount(row.totals.output)}</td>
                <td class="num">${formatUsagePopoverTokenCount(row.totals.cacheRead)}</td>
                <td class="num">${formatUsagePopoverTokenCount(row.totals.cacheWrite)}</td>
                <td class="num">${formatUsagePopoverCostUsd(row.totals.costUsd)}</td>
              </tr>
            `,
          )}
        </tbody>
      </table>
    `;
  }

  private toggleExpanded(): void {
    this.expanded = !this.expanded;
  }

  private setGroupBy(groupBy: UsagePopoverGroupBy): void {
    this.groupBy = groupBy;
  }
}
