// Scroll-anchored timeline container for a single thread (K8-3 PR-2 third slice).
//
// Owns the stick-to-bottom / reading-history scroll anchor so metre-turn-item
// stays a pure renderer: on every item-count change it asks
// state/thread-store.ts's shouldStickToBottom whether to autoscroll, and
// shows a floating "back to bottom" affordance otherwise. Scroll-position
// bookkeeping is the only DOM-reading this component does; it never reaches
// into other components' DOM (N2 single event source rule) and renders each
// item through <metre-turn-item> without re-deriving any of its logic.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, query, state } from "lit/decorators.js";
import { shouldStickToBottom, type ThreadTurnItem } from "../../state/thread-store.js";
import "./metre-turn-item.js";

/** Pixel tolerance for treating the viewport as "at the bottom". */
const BOTTOM_TOLERANCE_PX = 24;

@customElement("metre-timeline")
export class MetreTimeline extends LitElement {
  @property({ attribute: false }) items: readonly ThreadTurnItem[] = [];

  @query(".scroll") private scrollEl?: HTMLDivElement;

  @state() private pinnedToBottom = true;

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
    .empty {
      display: grid;
      place-items: center;
      height: 100%;
      color: var(--metre-muted);
    }
    .back-to-bottom {
      position: absolute;
      bottom: 12px;
      left: 50%;
      transform: translateX(-50%);
      border: 1px solid var(--metre-line-strong);
      background: var(--metre-surface);
      color: var(--metre-accent);
      border-radius: 999px;
      padding: 4px 14px;
      font-size: 13px;
      cursor: pointer;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
    }
  `;

  override render(): TemplateResult {
    return html`
      <div class="scroll" @scroll=${() => this.handleScroll()}>
        ${this.items.length === 0
          ? html`<div class="empty">暂无内容</div>`
          : this.items.map(
              (item) => html`<metre-turn-item .item=${item}></metre-turn-item>`,
            )}
      </div>
      ${!this.pinnedToBottom && this.items.length > 0
        ? html`
            <button type="button" class="back-to-bottom" @click=${() => this.handleBackToBottom()}>
              回到底部
            </button>
          `
        : nothing}
    `;
  }

  override firstUpdated(): void {
    this.scrollToBottom();
  }

  override updated(changed: PropertyValues): void {
    if (changed.has("items")) {
      const nextItemCount = this.items.length;
      this.pinnedToBottom = shouldStickToBottom({
        wasAtBottom: this.wasAtBottom,
        isUserScrolledUp: this.isUserScrolledUp,
        previousItemCount: this.previousItemCount,
        nextItemCount,
      });
      this.previousItemCount = nextItemCount;
    }
    if (this.pinnedToBottom) {
      this.scrollToBottom();
    }
  }

  private handleScroll(): void {
    const el = this.scrollEl;
    if (!el) {
      return;
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distanceFromBottom <= BOTTOM_TOLERANCE_PX;
    this.wasAtBottom = atBottom;
    this.isUserScrolledUp = !atBottom;
    this.pinnedToBottom = atBottom;
  }

  private handleBackToBottom(): void {
    this.wasAtBottom = true;
    this.isUserScrolledUp = false;
    this.pinnedToBottom = true;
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
