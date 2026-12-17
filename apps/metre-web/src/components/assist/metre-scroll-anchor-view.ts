// Thin Lit host for the pure scroll-anchor decisions (K8-3-FRONTEND-DESIGN.md
// §3.3 「滚动锚点」). Wraps a single scrollable region via <slot>; owns the
// only DOM reads (scrollTop/scrollHeight/clientHeight/offsetTop) needed to
// drive scroll-anchor.ts's pure functions, matching the N2 single-event-
// source rule -- callers never read this component's internal scroll
// geometry themselves.
//
// Three independent concerns, each delegated verbatim to scroll-anchor.ts:
//  - stick/lock while scrolling (decideBottomStick) with a "back to bottom"
//    affordance when locked;
//  - history-prepend offsetTop compensation, exposed as
//    `compensateHistoryPrepend()` for a caller to invoke right after
//    prepending older messages above the viewport;
//  - single-block re-render offsetTop compensation, exposed as
//    `compensateBlockRerender()` for a caller to invoke right after a
//    streaming block updates in place (the <=1px drift target).
// This component does not know about turn-items or any other content
// shape -- it only ever touches its own `.scroll` container and whatever
// element a caller passes it.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, query, state } from "lit/decorators.js";
import {
  computeBlockAnchorScrollTop,
  computeHistoryPrependScrollTop,
  decideBottomStick,
  distanceFromBottom,
  type StickDecision,
} from "./scroll-anchor.js";

@customElement("metre-scroll-anchor-view")
export class MetreScrollAnchorView extends LitElement {
  @query(".scroll") private scrollEl?: HTMLDivElement;

  @state() private stick: StickDecision = "stick";

  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      position: relative;
      min-height: 0;
      height: 100%;
      font-family: var(--metre-sans);
    }
    .scroll {
      flex: 1;
      overflow-y: auto;
      /* The prepend and reflow methods already compensate for anchor movement. */
      overflow-anchor: none;
      min-height: 0;
    }
    .back-to-bottom {
      position: absolute;
      bottom: 12px;
      left: 50%;
      transform: translateX(-50%);
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      color: var(--metre-accent);
      border-radius: 999px;
      padding: 4px 14px;
      font: inherit;
      font-size: 13px;
      cursor: pointer;
      box-shadow: 0 4px 14px rgba(27, 26, 24, 0.1);
      transition:
        border-color var(--motion-fast, 160ms) ease,
        background-color var(--motion-fast, 160ms) ease;
    }
    .back-to-bottom::before {
      content: "";
      width: 6px;
      height: 6px;
      flex: none;
      border-radius: 999px;
      background: var(--metre-accent);
    }
    .back-to-bottom:hover {
      background: var(--metre-accent-soft);
      border-color: var(--metre-accent);
    }
    .back-to-bottom:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 2px;
    }
  `;

  override render(): TemplateResult {
    return html`
      <div class="scroll" @scroll=${() => this.handleScroll()}>
        <slot></slot>
      </div>
      ${this.stick === "lock"
        ? html`
            <button type="button" class="back-to-bottom" @click=${() => this.scrollToBottom()}>
              回到底部
            </button>
          `
        : nothing}
    `;
  }

  override firstUpdated(): void {
    this.scrollToBottom();
  }

  /** Whether the viewport currently follows new content ("stick") or holds position ("lock"). */
  get stickDecision(): StickDecision {
    return this.stick;
  }

  /** Call after appending new content at the bottom; only scrolls if still stuck. */
  followIfStuck(): void {
    if (this.stick === "stick") {
      this.scrollToBottom();
    }
  }

  /** Scrolls to the bottom unconditionally and re-engages stick (e.g. "back to bottom" tap). */
  scrollToBottom(): void {
    const el = this.scrollEl;
    if (!el) {
      return;
    }
    el.scrollTop = el.scrollHeight;
    this.stick = "stick";
  }

  /**
   * Keeps `anchorEl` visually fixed after older history was prepended above
   * the viewport. Pass the anchor's offsetTop captured right before the
   * prepend; this reads its offsetTop now (after) and corrects scrollTop.
   */
  compensateHistoryPrepend(anchorOffsetTopBefore: number, anchorEl: HTMLElement): void {
    const el = this.scrollEl;
    if (!el) {
      return;
    }
    el.scrollTop = computeHistoryPrependScrollTop({
      anchorOffsetTopBefore,
      anchorOffsetTopAfter: anchorEl.offsetTop,
      scrollTopBefore: el.scrollTop,
    });
  }

  /**
   * Keeps `blockEl` visually fixed after it re-rendered in place (e.g. a
   * streaming turn-item). Pass its offsetTop captured right before the
   * re-render; this reads its offsetTop now (after) and corrects scrollTop.
   */
  compensateBlockRerender(blockOffsetTopBefore: number, blockEl: HTMLElement): void {
    const el = this.scrollEl;
    if (!el) {
      return;
    }
    el.scrollTop = computeBlockAnchorScrollTop({
      blockOffsetTopBefore,
      blockOffsetTopAfter: blockEl.offsetTop,
      scrollTopBefore: el.scrollTop,
    });
  }

  private handleScroll(): void {
    const el = this.scrollEl;
    if (!el) {
      return;
    }
    const distance = distanceFromBottom({
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    });
    this.stick = decideBottomStick(distance);
  }
}
