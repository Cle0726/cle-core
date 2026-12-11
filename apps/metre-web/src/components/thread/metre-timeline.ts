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

// PRIVATE DIAGNOSTIC BUILD ONLY. No session IDs or message payloads can enter this probe.
type AnchorProbeScalars = Readonly<Record<string, boolean | number | string | null>>;
function emitInitialAnchorProbe(stage: string, facts: AnchorProbeScalars): void {
  const listener = (globalThis as typeof globalThis & {
    cleTimelineDiagnosticAnchorProbe?: (stage: string, facts: AnchorProbeScalars) => void;
  }).cleTimelineDiagnosticAnchorProbe;
  try {
    listener?.(stage, facts);
  } catch {
    // Diagnostic observation must not change product control flow.
  }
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
  private awaitingInitialSession: string | null = null;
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
        ${this.items.length === 0
          ? html`<div class="empty">暂无内容</div>`
          : html`
              <div
                class="column"
                @metre-turn-pin-toggle=${(event: CustomEvent<TurnPinToggleDetail>) =>
                  this.handlePinToggle(event.detail)}
              >
                ${this.messagePins.length > 0
                  ? html`<metre-message-pins
                      .pins=${this.messagePins}
                      .onJump=${(id: string) => this.jumpToPin(id)}
                      .onUnpin=${(id: string) => this.unpinFromBar(id)}
                    ></metre-message-pins>`
                  : nothing}
                ${this.renderItems()}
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

  private renderItems(): TemplateResult[] {
    const pinnedIds = new Set(this.messagePins.map((pin) => pin.id));
    const pinsOn = this.pinStorage !== null && isPinnableSessionKey(this.sessionKey);
    return this.items.map((item) => {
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
    const selectedAndEmpty = Boolean(this.sessionKey) && this.items.length === 0;
    const firstTop = selectedAndEmpty ? this.scrollEl?.scrollTop : undefined;
    if (selectedAndEmpty && firstTop === 0) {
      this.awaitingInitialSession = this.sessionKey;
    }
    emitInitialAnchorProbe("mount", {
      selected: Boolean(this.sessionKey),
      items: this.items.length,
      firstTop: firstTop ?? null,
      awaiting: this.awaitingInitialSession !== null,
      interacted: this.initialAnchorInteracted,
    });
    this.scrollToBottom();
  }

  // Computed in willUpdate (before render), not updated (after render): a
  // property write here is reflected in the SAME render pass, so the
  // unread badge shows immediately rather than one update cycle late.
  override willUpdate(changed: PropertyValues): void {
    if (!this.hasUpdated || changed.has("sessionKey") || changed.has("pinStorage")) {
      this.messagePins = loadMessagePins(this.pinStorage, this.sessionKey);
    }
    if (changed.has("items")) {
      const nextItemCount = this.items.length;
      // A shrinking item list means the thread was replaced (e.g. a session
      // switch), not that unread messages arrived -- any unread count left
      // over from the previous thread is stale and must not survive onto
      // the new one, even while still scrolled away from the bottom.
      const shrunk = nextItemCount < this.previousItemCount;
      let arrived = Math.max(0, nextItemCount - this.previousItemCount);
      // A same-session replay snapshot can evict as many old rows as it adds.
      if (
        this.sessionKey &&
        !changed.has("sessionKey") &&
        nextItemCount === this.previousItemCount
      ) {
        const previousItems = changed.get("items") as readonly ThreadTurnItem[] | undefined;
        const previousLastSequence =
          previousItems?.reduce((max, item) => Math.max(max, item.sequence), 0) ?? 0;
        if (previousLastSequence > 0) {
          arrived = this.items.filter((item) => item.sequence > previousLastSequence).length;
        }
      }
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
    const session = this.awaitingInitialSession;
    const initialRowsArrived =
      session !== null && session === this.sessionKey && this.items.length > 0;
    const scroll = initialRowsArrived ? this.scrollEl : undefined;
    const prePlacement = scroll?.scrollTop;
    if (this.pinnedToBottom) {
      this.scrollToBottom();
    }
    if (session !== null && (session !== this.sessionKey || initialRowsArrived)) {
      this.awaitingInitialSession = null;
    }
    if (
      initialRowsArrived &&
      scroll &&
      prePlacement === 0 &&
      this.pinnedToBottom &&
      !this.initialAnchorInteracted
    ) {
      emitInitialAnchorProbe("arrival-gate", {
        outcome: "scheduled",
        initialRowsArrived,
        sameSession: this.sessionKey === session,
        rows: this.items.length,
        hasSurface: Boolean(scroll),
        prePlacement,
        pinned: this.pinnedToBottom,
        interacted: this.initialAnchorInteracted,
      });
      void this.settleFirstHistoryAnchor(session, scroll, this.items);
    } else if (session !== null) {
      emitInitialAnchorProbe("arrival-gate", {
        outcome: "did-not-schedule",
        initialRowsArrived,
        sameSession: this.sessionKey === session,
        rows: this.items.length,
        hasSurface: Boolean(scroll),
        prePlacement: prePlacement ?? null,
        pinned: this.pinnedToBottom,
        interacted: this.initialAnchorInteracted,
      });
    }
  }

  private cancelInitialAnchor(): void {
    this.initialAnchorInteracted = true;
    emitInitialAnchorProbe("input-cancel", { interacted: this.initialAnchorInteracted });
  }

  private async settleFirstHistoryAnchor(
    session: string,
    scroll: HTMLDivElement,
    items: readonly ThreadTurnItem[],
  ): Promise<void> {
    const placedTop = scroll.scrollTop;
    const rows = [...this.renderRoot.querySelectorAll<MetreTurnItem>("metre-turn-item")];
    emitInitialAnchorProbe("before-row-wait", {
      placedTop,
      expected: items.length,
      rows: rows.length,
    });
    if (rows.length !== items.length) {
      emitInitialAnchorProbe("early-return", { reason: "row-count" });
      return;
    }
    // The parent's initial update can clamp against a provisional height
    // before its new rows render. Correct only this one untouched placement.
    const committed = await Promise.allSettled(rows.map((row) => row.updateComplete));
    let afterTop: number | null = null;
    const stop = (reason: string): true => {
      emitInitialAnchorProbe("after-row-wait", {
        outcome: reason,
        placedTop,
        afterTop,
        awaitedRows: committed.length,
        expected: items.length,
        current: this.items.length,
      });
      return true;
    };
    if (
      (committed.some((row) => row.status === "rejected") && stop("row-update-rejected")) ||
      (this.initialAnchorInteracted && stop("user-input")) ||
      (!this.isConnected && stop("detached")) ||
      (this.sessionKey !== session && stop("session-changed")) ||
      (this.scrollEl !== scroll && stop("surface-changed")) ||
      ((afterTop = scroll.scrollTop) !== placedTop && stop("top-changed")) ||
      (this.items.length !== items.length && stop("item-count-changed")) ||
      (this.items.some((item, index) => {
        const original = items[index];
        return (
          item !== original &&
          !(item.type === "event" && original?.type === "event" && item.envelope === original.envelope)
        );
      }) && stop("items-changed"))
    ) {
      return;
    }
    emitInitialAnchorProbe("after-row-wait", {
      outcome: "passed",
      placedTop,
      afterTop,
      awaitedRows: committed.length,
      expected: items.length,
      current: this.items.length,
    });
    const height = scroll.scrollHeight;
    const client = scroll.clientHeight;
    const top = scroll.scrollTop;
    const distance = height - client - top;
    emitInitialAnchorProbe("gap", {
      height,
      client,
      top,
      distance,
      outcome: distance > BOTTOM_TOLERANCE_PX ? "correct" : "within-tolerance",
    });
    if (distance > BOTTOM_TOLERANCE_PX) {
      this.handleBackToBottom();
    }
  }

  private handleScroll(): void {
    const el = this.scrollEl;
    if (!el) {
      return;
    }
    const metrics = { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
    const atBottom = !isScrolledAwayFromBottom(metrics, BOTTOM_TOLERANCE_PX);
    emitInitialAnchorProbe("scroll-handler", { ...metrics, atBottom });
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
    const wantedTop = el.scrollHeight;
    el.scrollTop = wantedTop;
    emitInitialAnchorProbe("scroll-request", { wantedTop });
  }
}
