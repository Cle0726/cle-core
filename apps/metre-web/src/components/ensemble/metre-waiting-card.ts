// K8-3/K8-4: standalone "等你" (waiting-for-you) card -- a reusable Lit custom element
// that renders the list of items currently waiting on the user: pending approvals and
// pending questions raised by any voice in the conversation.
//
// This component owns no DOM globals, no timers, and no network/gateway access: the host
// assembles a plain snapshot (`WaitingCardItem[]`) shaped like `metre-board-client.ts`'s
// `MetreBoardPendingView` and passes it in via `items`. Rendering is a pure function of
// that snapshot -- an item that was already pending before this element was even created
// renders immediately on mount, with zero live event required, the same separation
// `metre-ensemble-board.ts` uses for its own view model. Every user intent ("go answer
// this") is forwarded as a `CustomEvent` so the host decides what "answering" means
// (opening the thread, focusing an approval dialog, etc.).
//
// Scope note: this file and its test are the full extent of this PR. It is intentionally
// not wired into `metre-ensemble-board.ts`, `metre-app.ts`, `main.ts`, or any other K8
// surface -- that integration is later work.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";

export const WAITING_ANSWER_EVENT = "metre-waiting-answer";

/** What kind of thing is waiting on the user: a bridged-tool approval, or a raised question. */
export type WaitingCardSource = "user_question" | "approval";

/** Detail payload carried by the `metre-waiting-answer` event. */
export interface WaitingAnswerDetail {
  readonly id: string;
  readonly threadId: string;
  readonly source: WaitingCardSource;
}

/** One row in the "等你" list, mirroring `MetreBoardPendingView` plus an optional thread title. */
export interface WaitingCardItem {
  readonly id: string;
  readonly threadId: string;
  readonly source: WaitingCardSource;
  readonly summary: string;
  readonly createdAt: number | null;
  readonly snapshotAt?: number;
  readonly threadTitle?: string | null;
}

const SOURCE_LABEL: Readonly<Record<WaitingCardSource, string>> = Object.freeze({
  approval: "审批",
  user_question: "提问",
});

function formatWaitElapsed(createdAt: number, now: number): string {
  const elapsedMs = Math.max(0, now - createdAt);
  const totalSeconds = Math.floor(elapsedMs / 1000);
  if (totalSeconds < 60) {
    return `等待${totalSeconds}秒`;
  }
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) {
    return `等待${totalMinutes}分`;
  }
  const totalHours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `等待${totalHours}小时${minutes < 10 ? `0${minutes}` : minutes}分`;
}

@customElement("metre-waiting-card")
export class MetreWaitingCard extends LitElement {
  @property({ attribute: false }) items: readonly WaitingCardItem[] = [];
  @property({ type: Boolean }) loading = false;
  @property({ type: Boolean }) disabled = false;
  @property({ type: String }) disabledReason = "";
  @property({ type: Number }) now?: number;

  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-sans, sans-serif);
      color: var(--metre-text, #1b1a18);
      background: var(--metre-card, #ffffff);
      border: 1px solid var(--metre-line, #e4e2dc);
      border-radius: 8px;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 12px;
      border-bottom: 1px solid var(--metre-line, #e4e2dc);
      font-weight: 600;
      font-size: 13px;
    }
    .count-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 20px;
      padding: 1px 7px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      border: 1px solid var(--metre-line-strong, #8f8d88);
      color: var(--metre-muted, #77736b);
    }
    .count-badge.has-items {
      border-color: var(--metre-warn, #9a4a1f);
      color: var(--metre-warn, #9a4a1f);
      background: var(--metre-accent-soft, rgba(154, 74, 31, 0.1));
    }
    .disabled-reason {
      padding: 6px 12px;
      font-size: 12px;
      color: var(--metre-muted, #77736b);
      background: var(--metre-surface-2, #f5f4f1);
      border-bottom: 1px solid var(--metre-line, #e4e2dc);
    }
    .loading,
    .empty {
      padding: 20px 12px;
      text-align: center;
      color: var(--metre-muted, #77736b);
      font-size: 13px;
    }
    .item-list {
      display: flex;
      flex-direction: column;
    }
    .item {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px 10px;
      padding: 8px 12px;
      border-bottom: 1px solid var(--metre-line, #e4e2dc);
    }
    .item:last-child {
      border-bottom: none;
    }
    .source-tag {
      font-size: 11px;
      padding: 1px 8px;
      border-radius: 999px;
      border: 1px solid var(--metre-line-strong, #8f8d88);
      color: var(--metre-sidebar-muted, #625f57);
      flex-shrink: 0;
    }
    .thread-title {
      font-size: 12px;
      color: var(--metre-muted, #77736b);
      flex-shrink: 0;
    }
    .summary {
      flex: 1 1 auto;
      min-width: 120px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .wait-elapsed {
      font-size: 12px;
      font-family: var(--metre-mono, ui-monospace, monospace);
      color: var(--metre-muted, #77736b);
      flex-shrink: 0;
    }
    .answer-btn {
      font: inherit;
      font-size: 12px;
      border: 1px solid var(--metre-accent, #2f4bb0);
      color: var(--metre-accent, #2f4bb0);
      background: transparent;
      border-radius: 4px;
      padding: 2px 10px;
      cursor: pointer;
      flex-shrink: 0;
    }
    .answer-btn:disabled {
      border-color: var(--metre-line-strong, #8f8d88);
      color: var(--metre-muted, #77736b);
      cursor: not-allowed;
    }
    .answer-btn:focus-visible {
      outline: 2px solid var(--metre-accent, #2f4bb0);
      outline-offset: 2px;
    }
  `;

  override render(): TemplateResult {
    const count = this.items.length;
    return html`
      <div class="header">
        <span>等你</span>
        <span class=${`count-badge${count > 0 ? " has-items" : ""}`}>${count}</span>
      </div>
      ${this.disabled && this.disabledReason
        ? html`<div class="disabled-reason">${this.disabledReason}</div>`
        : nothing}
      ${this.renderBody()}
    `;
  }

  private renderBody(): TemplateResult {
    if (this.loading && this.items.length === 0) {
      return html`<div class="loading" role="status">正在读取</div>`;
    }
    if (!this.loading && this.items.length === 0) {
      return html`<div class="empty">当前没有等你拍板的事项</div>`;
    }
    return html`
      <div class="item-list">
        ${repeat(this.items, (item) => item.id, (item) => this.renderItem(item))}
      </div>
    `;
  }

  private renderItem(item: WaitingCardItem): TemplateResult {
    // Use the gateway clock for both endpoints unless the host supplies a clock.
    const now = this.now ?? item.snapshotAt;
    const waitLabel =
      item.createdAt !== null && now !== undefined && now > item.createdAt
        ? formatWaitElapsed(item.createdAt, now)
        : "";
    return html`
      <div class="item" data-id=${item.id}>
        <span class="source-tag">${SOURCE_LABEL[item.source]}</span>
        ${item.threadTitle ? html`<span class="thread-title">${item.threadTitle}</span>` : nothing}
        <span class="summary">${item.summary}</span>
        ${waitLabel ? html`<span class="wait-elapsed">${waitLabel}</span>` : nothing}
        <button
          type="button"
          class="answer-btn"
          ?disabled=${this.disabled}
          @click=${() => this.answer(item)}
        >
          去回答
        </button>
      </div>
    `;
  }

  private answer(item: WaitingCardItem): void {
    this.dispatchEvent(
      new CustomEvent<WaitingAnswerDetail>(WAITING_ANSWER_EVENT, {
        detail: { id: item.id, threadId: item.threadId, source: item.source },
        bubbles: true,
        composed: true,
      }),
    );
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-waiting-card": MetreWaitingCard;
  }
}
