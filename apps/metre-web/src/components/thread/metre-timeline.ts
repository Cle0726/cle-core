// Scroll-anchored timeline container for a single thread (K8-3 PR-2 third slice).
//
// Owns the stick-to-bottom / reading-history scroll anchor so metre-turn-item
// stays a pure renderer: on every item-count change it asks
// state/thread-store.ts's shouldStickToBottom whether to autoscroll, and
// shows a floating "back to bottom" affordance otherwise. Scroll-position
// bookkeeping is the only DOM-reading this component does; it never reaches
// into other components' DOM (N2 single event source rule) and renders each
// item through <metre-turn-item> without re-deriving any of its logic.
//
// Visual parity pass: items render inside a centered `.column` (max-width
// reading measure + generous padding/gap) so the chat reads like the real
// baseline instead of edge-to-edge; `.scroll` itself stays the actual
// scroll container and keeps its existing scrollTop/scrollHeight contract
// untouched. The back-to-bottom pill's down-arrow cue is pure CSS
// (::before generated content), so it never appears in textContent and
// can't disturb the exact-text assertions already covering this button.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, query, state } from "lit/decorators.js";
import { shouldStickToBottom, type ThreadTurnItem } from "../../state/thread-store.js";
import type { BackgroundWorkRecord } from "../../transport/rpc-types.js";
import "./metre-turn-item.js";

/** Pixel tolerance for treating the viewport as "at the bottom". */
const BOTTOM_TOLERANCE_PX = 24;

/** Geometry snapshot of the scroll container, read directly off the DOM element. */
export interface ScrollMetrics {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

/**
 * Pure, DOM-free check for whether the scroll container is further than
 * `thresholdPx` from the bottom of its content. Shared by the scroll
 * handler (to decide stick/lock) and by tests (to assert the boundary
 * without mounting a component).
 */
export function isScrolledAwayFromBottom(
  metrics: ScrollMetrics,
  thresholdPx: number = BOTTOM_TOLERANCE_PX,
): boolean {
  const distance = metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight;
  return distance > thresholdPx;
}

@customElement("metre-timeline")
export class MetreTimeline extends LitElement {
  @property({ attribute: false }) items: readonly ThreadTurnItem[] = [];
  /** Active background jobs for this thread (`thread.background.list`); renders nothing when empty. */
  @property({ attribute: false }) backgroundJobs: readonly BackgroundWorkRecord[] = [];

  @query(".scroll") private scrollEl?: HTMLDivElement;

  @state() private pinnedToBottom = true;

  /** Count of items that arrived while the timeline was locked away from the bottom. */
  @state() private unreadCount = 0;

  private wasAtBottom = true;
  private isUserScrolledUp = false;
  private previousItemCount = 0;

  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      position: relative;
      min-height: 0;
      height: 100%;
    }
    .scroll {
      flex: 1;
      overflow-y: auto;
      min-height: 0;
    }
    .column {
      max-width: 760px;
      margin: 0 auto;
      padding: 20px 28px 36px;
      display: flex;
      flex-direction: column;
      gap: 18px;
    }
    /* Empty thread: same reading measure + padding as .column, filling the
       stage so the copy sits centred like a normal empty conversation. */
    .empty {
      box-sizing: border-box;
      max-width: 760px;
      min-height: 100%;
      margin: 0 auto;
      padding: 20px 28px 36px;
      display: grid;
      place-items: center;
      color: var(--metre-muted);
      font-size: 13px;
    }
    .back-to-bottom {
      position: absolute;
      bottom: 12px;
      left: 50%;
      transform: translateX(-50%);
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border: 1px solid var(--metre-line-strong);
      background: var(--metre-surface);
      color: var(--metre-accent);
      border-radius: 999px;
      padding: 4px 14px;
      font-size: 13px;
      cursor: pointer;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
    }
    .back-to-bottom::before {
      /* Keep the backslash doubled: a single backslash before a digit is an
         invalid escape in a tagged template, the cooked string becomes
         undefined and Lit adopts an empty sheet (every rule here is lost). */
      content: "\\2193";
      font-size: 12px;
      line-height: 1;
    }
    .unread-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 18px;
      height: 18px;
      padding: 0 5px;
      border-radius: 999px;
      background: var(--metre-accent);
      color: var(--metre-surface);
      font-size: 11px;
      line-height: 18px;
    }
    .background-strip {
      flex: none;
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 6px;
      padding: 6px 12px;
      border-bottom: 1px solid var(--metre-line);
      background: var(--metre-surface);
      color: var(--metre-muted);
      font-size: 12.5px;
    }
    .background-strip__title {
      color: var(--metre-accent);
      font-weight: 600;
    }
    @media (prefers-reduced-motion: no-preference) {
      .scroll {
        scroll-behavior: smooth;
      }
    }
  `;

  override render(): TemplateResult {
    return html`
      ${this.backgroundJobs.length > 0
        ? html`
            <div class="background-strip" role="status" data-testid="timeline-background-strip">
              <span class="background-strip__title">后台任务（${this.backgroundJobs.length}）</span>
              <span>
                ${this.backgroundJobs
                  .map((job) => (job.detail ? `${job.jobId} · ${job.detail}` : job.jobId))
                  .join("；")}
              </span>
            </div>
          `
        : nothing}
      <div class="scroll" @scroll=${() => this.handleScroll()}>
        ${this.items.length === 0
          ? html`<div class="empty">暂无内容</div>`
          : html`
              <div class="column">
                ${this.items.map(
                  (item) => html`<metre-turn-item .item=${item}></metre-turn-item>`,
                )}
              </div>
            `}
      </div>
      ${!this.pinnedToBottom && this.items.length > 0
        ? html`
            <button type="button" class="back-to-bottom" @click=${() => this.handleBackToBottom()}>
              回到底部
              ${this.unreadCount > 0
                ? html`<span class="unread-badge">${this.unreadCount}</span>`
                : nothing}
            </button>
          `
        : nothing}
    `;
  }

  override firstUpdated(): void {
    this.scrollToBottom();
  }

  // Computed in willUpdate (before render), not updated (after render): a
  // property write here is reflected in the SAME render pass, so the
  // unread badge shows immediately rather than one update cycle late.
  override willUpdate(changed: PropertyValues): void {
    if (changed.has("items")) {
      const nextItemCount = this.items.length;
      // A shrinking item list means the thread was replaced (e.g. a session
      // switch), not that unread messages arrived -- any unread count left
      // over from the previous thread is stale and must not survive onto
      // the new one, even while still scrolled away from the bottom.
      const shrunk = nextItemCount < this.previousItemCount;
      const arrived = Math.max(0, nextItemCount - this.previousItemCount);
      this.pinnedToBottom = shouldStickToBottom({
        wasAtBottom: this.wasAtBottom,
        isUserScrolledUp: this.isUserScrolledUp,
        previousItemCount: this.previousItemCount,
        nextItemCount,
      });
      this.unreadCount = this.pinnedToBottom || shrunk ? 0 : this.unreadCount + arrived;
      this.previousItemCount = nextItemCount;
    }
  }

  override updated(): void {
    if (this.pinnedToBottom) {
      this.scrollToBottom();
    }
  }

  private handleScroll(): void {
    const el = this.scrollEl;
    if (!el) {
      return;
    }
    const atBottom = !isScrolledAwayFromBottom(
      { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight },
      BOTTOM_TOLERANCE_PX,
    );
    this.wasAtBottom = atBottom;
    this.isUserScrolledUp = !atBottom;
    this.pinnedToBottom = atBottom;
    if (atBottom) {
      this.unreadCount = 0;
    }
  }

  private handleBackToBottom(): void {
    this.wasAtBottom = true;
    this.isUserScrolledUp = false;
    this.pinnedToBottom = true;
    this.unreadCount = 0;
    this.scrollToBottom();
  }

  private scrollToBottom(): void {
    const el = this.scrollEl;
    if (!el) {
      return;
    }
    el.scrollTop = el.scrollHeight;
  }
}
