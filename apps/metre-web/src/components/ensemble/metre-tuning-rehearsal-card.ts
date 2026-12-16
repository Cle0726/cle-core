import { LitElement, css, html } from "lit";
import { customElement, property } from "lit/decorators.js";

export interface EnsembleTuningSummary {
  readonly model?: string | null;
  readonly tempoLabel?: string | null;
  readonly permissionLabel?: string | null;
  readonly paused?: boolean;
}

export interface EnsembleMemoryEntry {
  readonly id: string;
  readonly key: string;
  readonly summary: string;
  readonly updatedAt?: number | null;
}

export interface EnsembleRehearsalItem {
  readonly id: string;
  readonly title: string;
  readonly outcome: "pass" | "fail" | "running";
  readonly summary: string;
  readonly at: number;
}

export const BOARD_OPEN_MEMORY_EVENT = "metre-board-open-memory";

const OUTCOME_LABELS: Record<EnsembleRehearsalItem["outcome"], string> = {
  pass: "通过",
  fail: "失败",
  running: "进行中",
};

const OUTCOME_CLASSES: Record<EnsembleRehearsalItem["outcome"], string> = {
  pass: "outcome-pass",
  fail: "outcome-fail",
  running: "outcome-running",
};

@customElement("metre-tuning-rehearsal-card")
export class MetreTuningRehearsalCard extends LitElement {
  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-sans);
      color: var(--metre-text);
      background: var(--metre-card);
      border: 1px solid var(--metre-line);
      border-radius: 8px;
      padding: 16px;
    }

    section {
      margin-bottom: 16px;
    }

    section:last-child {
      margin-bottom: 0;
    }

    h3 {
      margin: 0 0 8px 0;
      font-size: 14px;
      font-weight: 600;
      color: var(--metre-text);
    }

    .placeholder {
      margin: 0;
      color: var(--metre-muted);
      font-size: 13px;
    }

    .tuning-row {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      padding: 4px 0;
      font-size: 13px;
      border-bottom: 1px solid var(--metre-line);
    }

    .tuning-row:last-child {
      border-bottom: none;
    }

    .tuning-label {
      color: var(--metre-muted);
    }

    .tuning-value {
      color: var(--metre-text);
      font-family: var(--metre-mono);
    }

    .tuning-value.is-paused {
      color: var(--metre-warn);
      font-weight: 600;
    }

    .tuning-value.is-running {
      color: var(--metre-ok);
      font-weight: 600;
    }

    .memory-error {
      color: var(--metre-danger);
      background: var(--metre-surface-2);
      border: 1px solid var(--metre-danger);
      border-radius: 6px;
      padding: 8px;
      font-size: 13px;
    }

    .memory-entry {
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding: 6px 0;
      border-bottom: 1px solid var(--metre-line);
    }

    .memory-entry:last-child {
      border-bottom: none;
    }

    .memory-key {
      font-family: var(--metre-mono);
      font-size: 12px;
      color: var(--metre-muted);
    }

    .memory-summary {
      font-size: 13px;
      color: var(--metre-text);
    }

    .edit-memory-btn {
      margin-top: 8px;
      background: var(--metre-accent-soft);
      color: var(--metre-accent);
      border: 1px solid var(--metre-accent);
      border-radius: 6px;
      padding: 4px 10px;
      font-size: 12px;
      font-family: var(--metre-sans);
      cursor: pointer;
    }

    .rehearsal-item {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 8px;
      padding: 6px 0;
      border-bottom: 1px solid var(--metre-line);
    }

    .rehearsal-item:last-child {
      border-bottom: none;
    }

    .rehearsal-title {
      font-size: 13px;
      color: var(--metre-text);
    }

    .rehearsal-summary {
      font-size: 12px;
      color: var(--metre-muted);
    }

    .outcome-tag {
      font-size: 12px;
      font-weight: 600;
      font-family: var(--metre-mono);
      padding: 2px 6px;
      border-radius: 4px;
      white-space: nowrap;
    }

    .outcome-pass {
      color: var(--metre-ok);
    }

    .outcome-fail {
      color: var(--metre-danger);
    }

    .outcome-running {
      color: var(--metre-warn);
    }
  `;

  @property({ attribute: false })
  tuning: EnsembleTuningSummary | null = null;

  @property({ attribute: false })
  memoryEntries: readonly EnsembleMemoryEntry[] = [];

  @property({ attribute: false })
  memoryError: string | null = null;

  @property({ attribute: false })
  rehearsals: readonly EnsembleRehearsalItem[] = [];

  @property({ type: Boolean })
  loading = false;

  private handleEditMemoryClick(): void {
    this.dispatchEvent(
      new CustomEvent(BOARD_OPEN_MEMORY_EVENT, {
        bubbles: true,
        composed: true,
      }),
    );
  }

  private renderTuningSection() {
    if (this.loading && !this.tuning) {
      return html`<p class="placeholder">正在读取</p>`;
    }
    if (!this.tuning) {
      return html`<p class="placeholder">尚未获取调音配置</p>`;
    }

    const { model, tempoLabel, permissionLabel, paused } = this.tuning;
    const rows = [];

    if (model) {
      rows.push(html`
        <div class="tuning-row">
          <span class="tuning-label">模型</span>
          <span class="tuning-value">${model}</span>
        </div>
      `);
    }
    if (tempoLabel) {
      rows.push(html`
        <div class="tuning-row">
          <span class="tuning-label">节奏</span>
          <span class="tuning-value">${tempoLabel}</span>
        </div>
      `);
    }
    if (permissionLabel) {
      rows.push(html`
        <div class="tuning-row">
          <span class="tuning-label">权限</span>
          <span class="tuning-value">${permissionLabel}</span>
        </div>
      `);
    }
    if (paused !== undefined) {
      rows.push(html`
        <div class="tuning-row">
          <span class="tuning-label">暂停态</span>
          <span class="tuning-value ${paused ? "is-paused" : "is-running"}">
            ${paused ? "已暂停" : "运行中"}
          </span>
        </div>
      `);
    }

    if (rows.length === 0) {
      return html`<p class="placeholder">尚未获取调音配置</p>`;
    }
    return rows;
  }

  private renderMemorySection() {
    if (this.memoryError) {
      return html`<div class="memory-error" role="alert">${this.memoryError}</div>`;
    }
    if (this.loading && this.memoryEntries.length === 0) {
      return html`<p class="placeholder">正在读取</p>`;
    }
    if (this.memoryEntries.length === 0) {
      return html`<p class="placeholder">暂无项目记忆</p>`;
    }

    return html`
      ${this.memoryEntries.map(
        (entry) => html`
          <div class="memory-entry">
            <span class="memory-key">${entry.key}</span>
            <span class="memory-summary">${entry.summary}</span>
          </div>
        `,
      )}
      <button
        type="button"
        class="edit-memory-btn"
        @click=${this.handleEditMemoryClick}
      >
        编辑记忆
      </button>
    `;
  }

  private renderRehearsalsSection() {
    if (this.loading && this.rehearsals.length === 0) {
      return html`<p class="placeholder">正在读取</p>`;
    }
    if (this.rehearsals.length === 0) {
      return html`<p class="placeholder">暂无排练记录</p>`;
    }

    return this.rehearsals.map(
      (item) => html`
        <div class="rehearsal-item">
          <div>
            <div class="rehearsal-title">${item.title}</div>
            <div class="rehearsal-summary">${item.summary}</div>
          </div>
          <span class="outcome-tag ${OUTCOME_CLASSES[item.outcome]}">
            ${OUTCOME_LABELS[item.outcome]}
          </span>
        </div>
      `,
    );
  }

  override render() {
    return html`
      <section>
        <h3>调音</h3>
        ${this.renderTuningSection()}
      </section>
      <section>
        <h3>项目记忆</h3>
        ${this.renderMemorySection()}
      </section>
      <section>
        <h3>排练记录</h3>
        ${this.renderRehearsalsSection()}
      </section>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-tuning-rehearsal-card": MetreTuningRehearsalCard;
  }
}
