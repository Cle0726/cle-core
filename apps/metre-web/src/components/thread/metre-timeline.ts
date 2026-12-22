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
import {
  isPinnableSessionKey,
  loadMessagePins,
  pinIdFor,
  removeMessagePin,
  saveMessagePins,
  toggleMessagePin,
  type MessagePin,
  type MessagePinStorage,
} from "../pin-bar/message-pins.js";
import "../pin-bar/metre-message-pins.js";
import {
  extractReadableMessage,
  isVisibleTurnItem,
  type MetreTurnItem,
  type TurnPinToggleDetail,
} from "./metre-turn-item.js";
import "./metre-turn-item.js";

/**
 * The pin id for a turn, or "" when the turn cannot be pinned (banners,
 * hints, tool/thinking/code events, messages without a role).
 */
export function pinIdForTurn(item: ThreadTurnItem): string {
  if (item.type !== "event") {
    return "";
  }
  const readable = extractReadableMessage(item.kind, item.envelope.payload);
  if (!readable?.role) {
    return "";
  }
  return pinIdFor(item.envelope, readable.role, readable.text);
}

function defaultPinStorage(): MessagePinStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Pixel tolerance for treating the viewport as "at the bottom". */
const BOTTOM_TOLERANCE_PX = 24;

interface InitialHistoryPlacement {
  readonly session: string;
  readonly scroll: HTMLDivElement;
}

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

// History and optimistic rows can use sequence zero. Only a strictly ordered,
// single-thread window has a reliable cutoff for counting newly arrived rows.
function isSequencedWindow(items: readonly ThreadTurnItem[], sessionKey: string): boolean {
  return items.every(
    (item, index) =>
      item.threadId === sessionKey &&
      Number.isSafeInteger(item.sequence) &&
      item.sequence > (items[index - 1]?.sequence ?? 0),
  );
}

@customElement("metre-timeline")
export class MetreTimeline extends LitElement {
  @property({ attribute: false }) items: readonly ThreadTurnItem[] = [];
  /** Active background jobs for this thread (`thread.background.list`); renders nothing when empty. */
  @property({ attribute: false }) backgroundJobs: readonly BackgroundWorkRecord[] = [];
  /** Session the items belong to; pins are stored per session (Metre sessions only). */
  @property({ attribute: false }) sessionKey = "";
  /** Where pinned messages persist; `null` keeps pins off. */
  @property({ attribute: false }) pinStorage: MessagePinStorage | null = defaultPinStorage();

  @query(".scroll") private scrollEl?: HTMLDivElement;

  /** Pinned messages for `sessionKey`, as last read from / written to `pinStorage`. */
  @state() private messagePins: readonly MessagePin[] = [];

  @state() private pinnedToBottom = true;

  /** Count of items that arrived while the timeline was locked away from the bottom. */
  @state() private unreadCount = 0;

  private wasAtBottom = true;
  private isUserScrolledUp = false;
  private previousItemCount = 0;
  private awaitingUnreadBaseline = false;
  private awaitingInitialSession: string | null = null;
  private initialHistoryPlacement: InitialHistoryPlacement | null = null;
  private initialAnchorInteracted = false;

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
      /* Keep the backslash doubled: a single one before a digit is an invalid
         template-literal escape, the cooked string becomes undefined and Lit's
         css tag then drops this whole stylesheet (no .column padding). */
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
      <div
        class="scroll"
        @scroll=${() => this.handleScroll()}
        @pointerdown=${() => this.cancelInitialAnchor()}
        @wheel=${() => this.cancelInitialAnchor()}
        @keydown=${() => this.cancelInitialAnchor()}
      >
        ${this.visibleItems.length === 0
          ? html`<div class="empty">暂无内容</div>`
          : html`
              <div
                class="column"
                @metre-turn-pin-toggle=${(event: CustomEvent<TurnPinToggleDetail>) =>
                  this.handlePinToggle(event.detail)}
              >
                ${this.messagePins.length > 0
                  ? html`<metre-message-pins
                      .sessionKey=${this.sessionKey}
                      .pins=${this.messagePins}
                      .onJump=${(id: string) => this.jumpToPin(id)}
                      .onUnpin=${(id: string) => this.unpinFromBar(id)}
                    ></metre-message-pins>`
                  : nothing}
                ${this.renderItems()}
              </div>
            `}
      </div>
      ${!this.pinnedToBottom && this.visibleItems.length > 0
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

  private projectedItems: readonly ThreadTurnItem[] | undefined;
  private visibleItemsCache: readonly ThreadTurnItem[] = [];

  private get visibleItems(): readonly ThreadTurnItem[] {
    if (this.projectedItems !== this.items) {
      this.projectedItems = this.items;
      this.visibleItemsCache = this.items.filter(isVisibleTurnItem);
    }
    return this.visibleItemsCache;
  }

  private renderItems(): TemplateResult[] {
    const pinnedIds = new Set(this.messagePins.map((pin) => pin.id));
    const pinsOn = this.pinStorage !== null && isPinnableSessionKey(this.sessionKey);
    return this.visibleItems.map((item) => {
      const pinId = pinsOn ? pinIdForTurn(item) : "";
      return html`<metre-turn-item
        .item=${item}
        .pinId=${pinId}
        .pinned=${pinId !== "" && pinnedIds.has(pinId)}
      ></metre-turn-item>`;
    });
  }

  private turnItemForPin(id: string): MetreTurnItem | null {
    const turns = this.renderRoot.querySelectorAll<MetreTurnItem>("metre-turn-item");
    return [...turns].find((turn) => turn.pinId === id) ?? null;
  }

  private handlePinToggle(detail: TurnPinToggleDetail): void {
    this.messagePins = toggleMessagePin(this.messagePins, detail, Date.now());
    saveMessagePins(this.pinStorage, this.sessionKey, this.messagePins);
  }

  private jumpToPin(id: string): boolean {
    const turn = this.turnItemForPin(id);
    if (!turn) {
      return false;
    }
    // Instant, not smooth: a smooth scroll can be interrupted halfway by the
    // stick-to-bottom bookkeeping and land somewhere else.
    turn.scrollIntoView({ block: "center", behavior: "instant" });
    turn.flashPin();
    return true;
  }

  private unpinFromBar(id: string): void {
    this.messagePins = removeMessagePin(this.messagePins, id);
    saveMessagePins(this.pinStorage, this.sessionKey, this.messagePins);
    if (this.messagePins.length === 0) {
      // The bar is gone with its last pin: hand focus to that message's own pin button.
      void this.updateComplete.then(() => this.turnItemForPin(id)?.focusPinButton());
    }
  }

  override firstUpdated(): void {
    if (this.sessionKey && this.visibleItems.length === 0 && this.scrollEl?.scrollTop === 0) {
      this.awaitingInitialSession = this.sessionKey;
    }
    this.scrollToBottom();
  }

  // Computed in willUpdate (before render), not updated (after render): a
  // property write here is reflected in the SAME render pass, so the
  // unread badge shows immediately rather than one update cycle late.
  override willUpdate(changed: PropertyValues): void {
    if (!this.hasUpdated || changed.has("sessionKey") || changed.has("pinStorage")) {
      this.messagePins = loadMessagePins(this.pinStorage, this.sessionKey);
    }
    const switched = this.hasUpdated && changed.has("sessionKey");
    if (switched) {
      this.unreadCount = 0;
      this.awaitingUnreadBaseline = Boolean(this.sessionKey);
    }
    // The shell can paint the new key with old rows, then an empty projection,
    // then the selected history. That history establishes a baseline; it did
    // not arrive while the reader was looking at the new conversation.
    const baseline = this.awaitingUnreadBaseline;
    if (
      baseline &&
      this.visibleItems.length > 0 &&
      this.visibleItems.every((row) => row.threadId === this.sessionKey)
    ) {
      this.awaitingUnreadBaseline = false;
    }
    if (changed.has("items")) {
      const nextItemCount = this.visibleItems.length;
      // A shrinking item list means the thread was replaced (e.g. a session
      // switch), not that unread messages arrived -- any unread count left
      // over from the previous thread is stale and must not survive onto
      // the new one, even while still scrolled away from the bottom.
      const shrunk = nextItemCount < this.previousItemCount;
      let arrived = Math.max(0, nextItemCount - this.previousItemCount);
      // Even a growing replay window can evict old rows or backfill earlier ones.
      const previousItems = (changed.get("items") as readonly ThreadTurnItem[] | undefined)?.filter(
        isVisibleTurnItem,
      );
      if (
        this.sessionKey &&
        !changed.has("sessionKey") &&
        previousItems?.length &&
        (nextItemCount === this.previousItemCount ||
          (!shrunk &&
            this.isUserScrolledUp &&
            isSequencedWindow(previousItems, this.sessionKey) &&
            isSequencedWindow(this.visibleItems, this.sessionKey)))
      ) {
        const previousLastSequence = previousItems.reduce((max, item) => Math.max(max, item.sequence), 0);
        if (previousLastSequence > 0) {
          arrived = this.visibleItems.filter((item) => item.sequence > previousLastSequence).length;
        }
      }
      this.pinnedToBottom = shouldStickToBottom({
        wasAtBottom: this.wasAtBottom,
        isUserScrolledUp: this.isUserScrolledUp,
        previousItemCount: this.previousItemCount,
        nextItemCount,
      });
      this.unreadCount =
        this.pinnedToBottom || shrunk || switched || baseline ? 0 : this.unreadCount + arrived;
      this.previousItemCount = nextItemCount;
    }
  }

  override updated(): void {
    const session = this.awaitingInitialSession;
    const initialRowsArrived =
      session !== null && session === this.sessionKey && this.visibleItems.length > 0;
    const scroll = initialRowsArrived ? this.scrollEl : undefined;
    const prePlacement = scroll?.scrollTop;
    const placement =
      scroll && prePlacement === 0 && this.pinnedToBottom && !this.initialAnchorInteracted
        ? { session: this.sessionKey, scroll }
        : null;
    if (this.initialHistoryPlacement && this.initialHistoryPlacement.session !== this.sessionKey) {
      this.initialHistoryPlacement = null;
    }
    // A provisional first scroll can cause the browser to shift its anchor
    // as child rows grow, looking like a reader's takeover. Defer only the
    // untouched first placement, including incidental renders while it waits.
    if (this.pinnedToBottom && !placement && !this.initialHistoryPlacement) {
      this.scrollToBottom();
    }
    if (session !== null && (session !== this.sessionKey || initialRowsArrived)) {
      this.awaitingInitialSession = null;
    }
    if (placement) {
      this.initialHistoryPlacement = placement;
      void this.settleFirstHistoryAnchor(placement, this.visibleItems).finally(() => {
        if (this.initialHistoryPlacement === placement) {
          this.initialHistoryPlacement = null;
        }
      });
    }
  }

  private cancelInitialAnchor(): void {
    this.initialAnchorInteracted = true;
  }

  private async settleFirstHistoryAnchor(
    placement: InitialHistoryPlacement,
    items: readonly ThreadTurnItem[],
  ): Promise<void> {
    const { session, scroll } = placement;
    const placedTop = scroll.scrollTop;
    const rows = [...this.renderRoot.querySelectorAll<MetreTurnItem>("metre-turn-item")];
    if (rows.length !== items.length) {
      return;
    }
    const committed = await Promise.allSettled(rows.map((row) => row.updateComplete));
    if (
      this.initialHistoryPlacement !== placement ||
      committed.some((row) => row.status === "rejected") ||
      this.initialAnchorInteracted ||
      !this.isConnected ||
      this.sessionKey !== session ||
      this.scrollEl !== scroll ||
      scroll.scrollTop !== placedTop ||
      this.visibleItems.length !== items.length ||
      this.visibleItems.some((item, index) => {
        const original = items[index];
        return (
          item !== original &&
          !(item.type === "event" && original?.type === "event" && item.envelope === original.envelope)
        );
      })
    ) {
      return;
    }
    const height = scroll.scrollHeight;
    const distance = height - scroll.clientHeight - scroll.scrollTop;
    if (distance > BOTTOM_TOLERANCE_PX) {
      // Startup has no prior reading position to animate from. An instant
      // placement cannot continue moving after new user input takes over.
      this.handleBackToBottom({ scroll, top: height });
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

  private handleBackToBottom(initial?: { scroll: HTMLDivElement; top: number }): void {
    this.wasAtBottom = true;
    this.isUserScrolledUp = false;
    this.pinnedToBottom = true;
    this.unreadCount = 0;
    if (initial) {
      initial.scroll.scrollTo({ top: initial.top, behavior: "instant" });
    } else {
      this.scrollToBottom();
    }
  }

  private scrollToBottom(): void {
    const el = this.scrollEl;
    if (!el) {
      return;
    }
    el.scrollTop = el.scrollHeight;
  }
}
