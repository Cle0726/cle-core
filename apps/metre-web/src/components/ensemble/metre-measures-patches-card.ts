// K8-3/K8-4 Mac B3: standalone ensemble "小节/改谱" card -- a Lit custom element that renders
// the measures timeline (dispatch-level checkpoints) and the file changes grouped by voice
// for the whole conversation. Mirrors B1's `metre-board-client.ts` (`MetreBoardMeasureView`,
// `MetreBoardFileChangeView`) with locally declared view-model interfaces; this file never
// imports from `src/gateway/` or `ui/src/`.
//
// This component owns no DOM globals, no timers, and no network/gateway access: the host
// assembles the `measures`/`changes`/`voiceTitles` properties from its own board snapshot and
// passes them in, the same separation `metre-ensemble-board.ts` uses. Opening a changed file is
// forwarded as a `metre-board-open-patch` CustomEvent; persistence and navigation stay entirely
// outside this file.
//
// Loading/empty states are tracked per section (measures vs. changes) rather than as one
// combined flag, since a board snapshot can carry one list before the other finishes loading.
// Neither section ever renders a fake/sample row -- an honest "正在读取" or "暂无…" message
// stands in for missing data.
//
// Scope note: this file and its test are the full extent of this PR. It is intentionally not
// wired into `metre-ensemble-board.ts`, `metre-app.ts`, `main.ts`, or any other K8 surface --
// that integration is later work.

import { LitElement, css, html, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";

/** One checkpoint row in the measures timeline, mirroring B1's `MetreBoardMeasureView`. */
export interface EnsembleMeasureItem {
  readonly id: string;
  readonly sequence: number;
  readonly threadId: string;
  readonly kind: string;
  readonly label: string;
  readonly at: number;
}

/** One file-change row, mirroring B1's `MetreBoardFileChangeView`. */
export interface EnsembleFileChangeItem {
  readonly threadId: string;
  readonly path: string;
  readonly added: number;
  readonly removed: number;
  readonly at: number | null;
}

/** `changes` grouped by voice (threadId), in first-appearance order, with summed totals. */
export interface VoicePatchGroup {
  readonly threadId: string;
  readonly voiceTitle: string;
  readonly changes: readonly EnsembleFileChangeItem[];
  readonly totalAdded: number;
  readonly totalRemoved: number;
}

export interface MetreBoardOpenPatchDetail {
  readonly threadId: string;
  readonly path: string;
}

/**
 * Groups `changes` by `threadId`, preserving the order each voice first appears in, and sums
 * `added`/`removed` into `totalAdded`/`totalRemoved` per voice without duplicating numbers
 * (each change contributes to exactly one group's totals, once).
 */
export function groupChangesByVoice(
  changes: readonly EnsembleFileChangeItem[],
  voiceTitles?: ReadonlyMap<string, string>,
): readonly VoicePatchGroup[] {
  const order: string[] = [];
  const byThread = new Map<string, EnsembleFileChangeItem[]>();
  for (const change of changes) {
    const existing = byThread.get(change.threadId);
    if (existing) {
      existing.push(change);
    } else {
      byThread.set(change.threadId, [change]);
      order.push(change.threadId);
    }
  }
  return order.map((threadId) => {
    const items = byThread.get(threadId) ?? [];
    let totalAdded = 0;
    let totalRemoved = 0;
    for (const item of items) {
      totalAdded += item.added;
      totalRemoved += item.removed;
    }
    return {
      threadId,
      voiceTitle: voiceTitles?.get(threadId) ?? threadId,
      changes: items,
      totalAdded,
      totalRemoved,
    };
  });
}

function pad2(value: number): string {
  return value.toString().padStart(2, "0");
}

/** `HH:MM:SS` for a measure's `at` timestamp, in the viewer's local time. */
function formatMeasureTime(at: number): string {
  const date = new Date(at);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

@customElement("metre-measures-patches-card")
export class MetreMeasuresPatchesCard extends LitElement {
  @property({ attribute: false }) measures: readonly EnsembleMeasureItem[] = [];

  @property({ attribute: false }) changes: readonly EnsembleFileChangeItem[] = [];

  @property({ attribute: false }) voiceTitles: ReadonlyMap<string, string> = new Map();

  @property({ type: Boolean }) loading = false;

  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-sans);
      color: var(--metre-text);
    }
    .card {
      display: flex;
      flex-direction: column;
      gap: 16px;
      box-sizing: border-box;
      background: var(--metre-card);
      border: 1px solid var(--metre-line);
      border-radius: 10px;
      padding: 14px 16px;
    }
    .section-title {
      margin: 0 0 8px;
      font-size: 13px;
      font-weight: 600;
      color: var(--metre-muted);
    }
    .status-text {
      padding: 10px 0;
      font-size: 13px;
      color: var(--metre-muted);
    }
    .measure-timeline {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .measure-item {
      display: flex;
      align-items: baseline;
      gap: 10px;
      padding: 6px 10px;
      border-radius: 6px;
      background: var(--metre-surface-2, #f3f2ee);
    }
    .measure-sequence,
    .measure-time {
      font-family: var(--metre-mono);
      font-size: 12px;
      color: var(--metre-muted);
      flex-shrink: 0;
    }
    .measure-voice {
      font-size: 12px;
      font-weight: 600;
      color: var(--metre-accent);
      flex-shrink: 0;
    }
    .measure-label {
      flex: 1;
      font-size: 13px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .patch-groups {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .patch-group {
      border: 1px solid var(--metre-line);
      border-radius: 8px;
      overflow: hidden;
    }
    .patch-group-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 10px;
      background: var(--metre-surface-2, #f3f2ee);
      font-size: 12px;
    }
    .patch-group-voice {
      font-weight: 600;
      color: var(--metre-accent);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .patch-group-totals {
      display: flex;
      gap: 8px;
      font-family: var(--metre-mono);
      flex-shrink: 0;
    }
    .patch-file-list {
      display: flex;
      flex-direction: column;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .patch-file {
      border-top: 1px solid var(--metre-line);
    }
    .patch-file-btn {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      width: 100%;
      box-sizing: border-box;
      border: none;
      background: transparent;
      color: var(--metre-text);
      font: inherit;
      text-align: left;
      padding: 6px 10px;
      cursor: pointer;
    }
    .patch-file-btn:hover {
      background: var(--metre-accent-soft);
    }
    .patch-file-btn:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 2px;
    }
    .patch-file-path {
      font-family: var(--metre-mono);
      font-size: 12px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .patch-file-diff {
      display: flex;
      gap: 6px;
      font-family: var(--metre-mono);
      font-size: 12px;
      flex-shrink: 0;
    }
    .diff-added {
      color: var(--metre-ok, #4e6346);
    }
    .diff-removed {
      color: var(--metre-danger);
    }
  `;

  override render(): TemplateResult {
    return html`
      <div class="card">
        <section>
          <h3 class="section-title">小节</h3>
          ${this.renderMeasuresSection()}
        </section>
        <section>
          <h3 class="section-title">改谱</h3>
          ${this.renderPatchesSection()}
        </section>
      </div>
    `;
  }

  private renderMeasuresSection(): TemplateResult {
    if (this.loading && this.measures.length === 0) {
      return html`<div class="status-text" role="status">正在读取</div>`;
    }
    if (this.measures.length === 0) {
      return html`<div class="status-text">暂无小节记录</div>`;
    }
    return html`
      <ol class="measure-timeline">
        ${this.measures.map((measure) => this.renderMeasureItem(measure))}
      </ol>
    `;
  }

  private renderMeasureItem(measure: EnsembleMeasureItem): TemplateResult {
    const voiceLabel = this.voiceTitles.get(measure.threadId) ?? measure.threadId;
    return html`
      <li class="measure-item">
        <span class="measure-sequence">#${measure.sequence}</span>
        <span class="measure-time">${formatMeasureTime(measure.at)}</span>
        <span class="measure-voice">${voiceLabel}</span>
        <span class="measure-label">${measure.label}</span>
      </li>
    `;
  }

  private renderPatchesSection(): TemplateResult {
    if (this.loading && this.changes.length === 0) {
      return html`<div class="status-text" role="status">正在读取</div>`;
    }
    if (this.changes.length === 0) {
      return html`<div class="status-text">暂无文件改动</div>`;
    }
    const groups = groupChangesByVoice(this.changes, this.voiceTitles);
    return html`
      <div class="patch-groups">
        ${repeat(groups, (group) => group.threadId, (group) => this.renderPatchGroup(group))}
      </div>
    `;
  }

  private renderPatchGroup(group: VoicePatchGroup): TemplateResult {
    // A voice can report multiple changes for one path; keep those buttons distinct.
    const occurrences = new Map<string, number>();
    const fileKey = ({ path }: EnsembleFileChangeItem) => {
      const occurrence = occurrences.get(path) ?? 0;
      occurrences.set(path, occurrence + 1);
      return `${occurrence}:${path}`;
    };
    return html`
      <div class="patch-group">
        <div class="patch-group-header">
          <span class="patch-group-voice">${group.voiceTitle}</span>
          <span class="patch-group-totals">
            <span class="diff-added">+${group.totalAdded}</span>
            <span class="diff-removed">-${group.totalRemoved}</span>
          </span>
        </div>
        <ul class="patch-file-list">
          ${repeat(group.changes, fileKey, (change) => this.renderPatchFile(change))}
        </ul>
      </div>
    `;
  }

  private renderPatchFile(change: EnsembleFileChangeItem): TemplateResult {
    return html`
      <li class="patch-file">
        <button
          type="button"
          class="patch-file-btn"
          @click=${() => this.openPatch(change.threadId, change.path)}
        >
          <span class="patch-file-path">${change.path}</span>
          <span class="patch-file-diff">
            <span class="diff-added">+${change.added}</span>
            <span class="diff-removed">-${change.removed}</span>
          </span>
        </button>
      </li>
    `;
  }

  private openPatch(threadId: string, path: string): void {
    this.dispatchEvent(
      new CustomEvent<MetreBoardOpenPatchDetail>("metre-board-open-patch", {
        detail: { threadId, path },
        bubbles: true,
        composed: true,
      }),
    );
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-measures-patches-card": MetreMeasuresPatchesCard;
  }
}
