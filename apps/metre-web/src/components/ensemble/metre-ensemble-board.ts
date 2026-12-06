// Full-conversation ensemble summary board (K8-3/K8-4 gap fill, dispatched 2026-12-06
// 03:23 UTC): a standalone, reusable Lit custom element that renders a top-level overview
// of every active voice -- built-in session threads plus externally bridged engines -- for
// the whole conversation, alongside a pending-approval/question counter, a stale-data
// notice, and loading/empty states.
//
// This component owns no DOM globals, no timers, and no network/gateway access: the host
// assembles a plain view model (`EnsembleBoardModel`) from data shaped like
// `src/gateway/metre-board-projection.ts`'s `MetreBoardSnapshot` and passes it in; every
// user intent is forwarded as a `CustomEvent` so projection and persistence stay entirely
// outside this file, the same separation `metre-workbench-pane.ts` and
// `metre-offline-banner.ts` use. The view model is declared locally (not imported from
// `src/gateway/` or `ui/src/`) so this frontend package stays free of both dependencies.
//
// Status-label mapping note: the gateway's `VoiceMark` only has four values
// ("done" | "run" | "fail" | "wait"), but the dispatch calls for five labels --
// 正在运行/等待审批/已完成/出错/安静. "done" is the accumulator's default mark (set before any
// more specific condition matches), so it covers both a voice that actually finished and
// one that simply never became active. `endedAt` disambiguates: non-null means it ran to
// completion (已完成); null means it has been quiet all along (安静). See
// `describeVoiceStatus` below.
//
// Scope note: this file and its test are the full extent of this PR. It is intentionally
// not wired into `metre-app.ts`, `main.ts`, or any other K8 surface -- that integration is
// later work.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";

/** Lifecycle mark for a single voice, mirroring the gateway projection's `VoiceMark`. */
export type EnsembleVoiceMark = "done" | "run" | "fail" | "wait";

/** One row in the ensemble overview: a built-in session thread or an external bridged engine. */
export interface EnsembleVoiceView {
  readonly threadId: string;
  readonly parentThreadId: string | null;
  readonly title: string;
  readonly external: boolean;
  readonly provider: string | null;
  readonly mark: EnsembleVoiceMark;
  readonly endedAt: number | null;
}

/** View model the host assembles from the board snapshot; this component never fetches it. */
export interface EnsembleBoardModel {
  readonly voices: readonly EnsembleVoiceView[];
  readonly pendingCount: number;
  readonly loading: boolean;
  readonly stale: boolean;
}

export interface EnsembleBoardSelectThreadDetail {
  readonly threadId: string;
}

export interface EnsembleBoardOpenPendingDetail {
  readonly threadId: string;
}

const EMPTY_MODEL: EnsembleBoardModel = Object.freeze({
  voices: [],
  pendingCount: 0,
  loading: false,
  stale: false,
});

const MARK_PRIORITY: Readonly<Record<EnsembleVoiceMark, number>> = Object.freeze({
  fail: 0,
  wait: 1,
  run: 2,
  done: 3,
});

const MARK_DOT_CLASS: Readonly<Record<EnsembleVoiceMark, string>> = Object.freeze({
  fail: "dot--fail",
  wait: "dot--wait",
  run: "dot--run",
  done: "dot--done",
});

/** Chinese status label for a voice. "done" splits into 已完成/安静 by whether it ever ended. */
export function describeVoiceStatus(voice: Pick<EnsembleVoiceView, "mark" | "endedAt">): string {
  switch (voice.mark) {
    case "fail":
      return "出错";
    case "wait":
      return "等待审批";
    case "run":
      return "正在运行";
    case "done":
      return voice.endedAt !== null ? "已完成" : "安静";
  }
}

function isQuiet(voice: Pick<EnsembleVoiceView, "mark" | "endedAt">): boolean {
  return voice.mark === "done" && voice.endedAt === null;
}

function sortedVoices(voices: readonly EnsembleVoiceView[]): readonly EnsembleVoiceView[] {
  return voices.toSorted((a, b) => {
    const priority = MARK_PRIORITY[a.mark] - MARK_PRIORITY[b.mark];
    if (priority !== 0) {
      return priority;
    }
    return (a.title || a.threadId).localeCompare(b.title || b.threadId);
  });
}

@customElement("metre-ensemble-board")
export class MetreEnsembleBoard extends LitElement {
  @property({ attribute: false }) model: EnsembleBoardModel = EMPTY_MODEL;

  @state() private pendingOnly = false;
  @state() private focusedIndex = 0;

  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-sans, sans-serif);
      color: var(--metre-text, #1b1a18);
    }
    .summary-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 12px;
      border-bottom: 1px solid var(--metre-line, #e4e2dc);
    }
    .summary-left {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .pending-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 2px 10px;
      border-radius: 999px;
      border: 1px solid var(--metre-line-strong, #8f8d88);
      background: transparent;
      color: var(--metre-muted, #77736b);
      font: inherit;
      font-size: 12px;
      cursor: pointer;
    }
    .pending-badge.has-pending {
      border-color: var(--metre-v4, #b0463a);
      color: var(--metre-v4, #b0463a);
      background: var(--metre-accent-soft, rgba(47, 75, 176, 0.1));
    }
    @media (prefers-reduced-motion: no-preference) {
      .pending-badge.has-pending {
        animation: ensemble-pulse 2.4s ease-in-out infinite;
      }
    }
    @keyframes ensemble-pulse {
      0%,
      100% {
        opacity: 1;
      }
      50% {
        opacity: 0.6;
      }
    }
    .refresh-btn {
      border: 1px solid var(--metre-line-strong, #8f8d88);
      border-radius: 6px;
      background: transparent;
      color: var(--metre-text, #1b1a18);
      font: inherit;
      font-size: 12px;
      padding: 4px 10px;
      cursor: pointer;
    }
    .refresh-btn:focus-visible,
    .pending-badge:focus-visible,
    .voice-item:focus-visible {
      outline: 2px solid var(--metre-accent, #2f4bb0);
      outline-offset: 2px;
    }
    .stale-banner {
      padding: 6px 12px;
      font-size: 12px;
      color: var(--metre-muted, #77736b);
      background: var(--metre-sidebar, #f0efeb);
      border-bottom: 1px solid var(--metre-line, #e4e2dc);
    }
    .loading,
    .empty-state {
      padding: 24px 12px;
      text-align: center;
      color: var(--metre-muted, #77736b);
      font-size: 13px;
    }
    .voice-list {
      display: flex;
      flex-direction: column;
    }
    .voice-item {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 12px;
      cursor: pointer;
      border-bottom: 1px solid var(--metre-line, #e4e2dc);
    }
    .voice-item.nested {
      padding-left: 28px;
    }
    .voice-item:hover {
      background: var(--metre-sidebar-hover, #e8e6e0);
    }
    .nested-marker {
      color: var(--metre-muted, #77736b);
      font-size: 11px;
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex-shrink: 0;
    }
    .dot--run {
      background: var(--metre-accent, #2f4bb0);
    }
    .dot--wait {
      background: var(--metre-v4, #b0463a);
    }
    .dot--fail {
      background: var(--metre-danger, #a8432f);
    }
    .dot--done {
      background: var(--metre-v2, #6f8466);
    }
    .dot--quiet {
      background: var(--metre-muted, #77736b);
    }
    .title {
      flex: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .status-label {
      font-size: 12px;
      color: var(--metre-muted, #77736b);
    }
    .badge-external {
      font-size: 11px;
      padding: 1px 6px;
      border-radius: 4px;
      border: 1px solid var(--metre-line-strong, #8f8d88);
      color: var(--metre-sidebar-muted, #625f57);
    }
    .pending-action {
      font: inherit;
      font-size: 12px;
      border: 1px solid var(--metre-v4, #b0463a);
      color: var(--metre-v4, #b0463a);
      background: transparent;
      border-radius: 4px;
      padding: 2px 8px;
      cursor: pointer;
    }
  `;

  protected override updated(_changed: PropertyValues<this>): void {
    // Cheap and side-effect free: re-clamp the focus index on every update so it
    // never points past the end of whatever list (model.voices or the pending-only
    // filter) is currently visible.
    const length = this.visibleVoices().length;
    if (this.focusedIndex > length - 1) {
      this.focusedIndex = Math.max(length - 1, 0);
    }
  }

  override render(): TemplateResult {
    const model = this.model;
    const visible = this.visibleVoices();
    return html`
      <div class="summary-bar">
        <div class="summary-left">
          <button
            type="button"
            class=${`pending-badge${model.pendingCount > 0 ? " has-pending" : ""}`}
            aria-pressed=${this.pendingOnly ? "true" : "false"}
            @click=${this.togglePendingOnly}
          >
            待处理 ${model.pendingCount}
          </button>
        </div>
        <button type="button" class="refresh-btn" @click=${this.handleRefresh}>刷新</button>
      </div>
      ${model.stale
        ? html`<div class="stale-banner" role="status">连接已断开，显示断线前的数据</div>`
        : nothing}
      ${model.loading
        ? html`<div class="loading" role="status">正在读取总谱…</div>`
        : this.renderList(visible)}
    `;
  }

  private renderList(visible: readonly EnsembleVoiceView[]): TemplateResult {
    if (visible.length === 0) {
      const message = this.pendingOnly ? "没有待答事项" : "当前没有活跃声部";
      return html`<div class="empty-state">${message}</div>`;
    }
    return html`
      <div class="voice-list" role="listbox" aria-label="会话声部列表" @keydown=${this.handleKeydown}>
        ${visible.map((voice, index) => this.renderVoice(voice, index))}
      </div>
    `;
  }

  private renderVoice(voice: EnsembleVoiceView, index: number): TemplateResult {
    const nested = voice.parentThreadId !== null;
    const dotClass = isQuiet(voice) ? "dot--quiet" : MARK_DOT_CLASS[voice.mark];
    return html`
      <div
        class=${`voice-item${nested ? " nested" : ""}`}
        role="option"
        aria-selected=${index === this.focusedIndex ? "true" : "false"}
        tabindex=${index === this.focusedIndex ? "0" : "-1"}
        data-thread-id=${voice.threadId}
        @click=${() => this.selectThread(voice.threadId)}
      >
        ${nested ? html`<span class="nested-marker">↳</span>` : nothing}
        <span class=${`dot ${dotClass}`}></span>
        <span class="title">${voice.title || voice.threadId}</span>
        <span class="status-label">${describeVoiceStatus(voice)}</span>
        ${voice.external
          ? html`<span class="badge-external">${voice.provider ?? "外部引擎"}</span>`
          : nothing}
        ${voice.mark === "wait"
          ? html`<button
              type="button"
              class="pending-action"
              @click=${(event: Event) => this.openPending(event, voice.threadId)}
            >
              去处理
            </button>`
          : nothing}
      </div>
    `;
  }

  private visibleVoices(): readonly EnsembleVoiceView[] {
    const sorted = sortedVoices(this.model.voices);
    return this.pendingOnly ? sorted.filter((voice) => voice.mark === "wait") : sorted;
  }

  private togglePendingOnly(): void {
    this.pendingOnly = !this.pendingOnly;
    this.focusedIndex = 0;
  }

  private handleRefresh(): void {
    this.dispatchEvent(new CustomEvent("metre-board-refresh", { bubbles: true, composed: true }));
  }

  private selectThread(threadId: string): void {
    this.dispatchEvent(
      new CustomEvent<EnsembleBoardSelectThreadDetail>("metre-board-select-thread", {
        detail: { threadId },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private openPending(event: Event, threadId: string): void {
    event.stopPropagation();
    this.dispatchEvent(
      new CustomEvent<EnsembleBoardOpenPendingDetail>("metre-board-open-pending", {
        detail: { threadId },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private handleKeydown(event: KeyboardEvent): void {
    const visible = this.visibleVoices();
    if (visible.length === 0) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      this.focusedIndex = Math.min(this.focusedIndex + 1, visible.length - 1);
      this.focusItem(this.focusedIndex);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      this.focusedIndex = Math.max(this.focusedIndex - 1, 0);
      this.focusItem(this.focusedIndex);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const voice = visible[this.focusedIndex];
      if (voice) {
        this.selectThread(voice.threadId);
      }
    }
  }

  private focusItem(index: number): void {
    void this.updateComplete.then(() => {
      const items = this.shadowRoot?.querySelectorAll<HTMLElement>(".voice-item");
      items?.[index]?.focus();
    });
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-ensemble-board": MetreEnsembleBoard;
  }
}
