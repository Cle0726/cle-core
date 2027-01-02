/**
 * K6 chat viewport: native replacement for super-pinkie
 * `ui/injections/laolao-perf.js` (v4).
 *
 * Ordinary cle-core chat rows use the injection's non-virtual path. Keep the
 * legacy virtual marker contract too: mounted `.chat-virtual-row` elements
 * are already owned by their renderer, so this controller must only report
 * their count, not create a second scroll/resize/parking owner. For ordinary
 * chat rows:
 *   - scroll anchors: up to three visible `.chat-group` rows, keyed by
 *     {@link normalizeMessageKey} (perf-keys.ts), restored after a Lit commit
 *     so prepends, collapses and "show more" do not move the reader;
 *   - follow: a reader at the bottom (and not follow-locked) stays at the bottom;
 *   - programmatic scroll baseline: the clamp/restore is reported to the native
 *     scroll handler (chatLastScrollTop / chatProgrammaticScrollTarget) so it is
 *     not read as the reader scrolling up;
 *   - reader intent (wheel, touch, pointer, scroll keys) cancels a pending restore;
 *   - offscreen parking: rows beyond the 1200px buffer get
 *     `data-pinkie-offscreen` + a measured `contain-intrinsic-block-size`, which
 *     the `content-visibility: hidden` rule in styles/chat/layout.css skips;
 *     streaming / live-process rows are never parked;
 *   - width changes drop every cached height and remeasure.
 *
 * Differences from the injection, by design: no MutationObserver and no 1s
 * polling. The chat pane calls {@link ChatViewport.sync} after each render and
 * {@link ChatViewport.release} on disconnect. The `<style>` tag the injection
 * appended lives in the stylesheet instead. The compatibility marker
 * `window.__laolaoPerf` is owned by chat-viewport-boot.ts.
 */
import { normalizeMessageKey, OFFSCREEN_BUFFER_PX } from "../../lib/perf-keys.ts";
import { pinkieSyncProcessVirtualWindows } from "./chat-timeline-view.ts";
import { clearStreamingBlockHeights, measureStreamingBlocks } from "./streaming-blocks.ts";

export const OFFSCREEN_ATTR = "data-pinkie-offscreen";
const READER_KEYS = /^(ArrowUp|ArrowDown|PageUp|PageDown|Home|End| )$/;

/** The scroll fields of the chat pane's state that the viewport reads/writes. */
export type ChatViewportScrollState = {
  sessionKey?: string;
  chatRunId?: string | null;
  chatToolMessages?: readonly unknown[];
  currentSessionId?: string;
  chatUserNearBottom?: boolean;
  chatFollowLocked?: boolean;
  chatWheelUpUntil?: number;
  chatLastScrollTop?: number;
  chatLastScrollHeight?: number;
  chatProgrammaticScrollTarget?: number;
  chatIsProgrammaticScroll?: boolean;
};

type ViewportPane = Element & {
  state?: ChatViewportScrollState;
  updateComplete?: unknown;
};

type Anchor = { node: HTMLElement; key: string; offset: number };

type Controller = {
  inner: HTMLElement;
  thread: HTMLElement;
  pane: ViewportPane;
  native: boolean;
  intent: number;
  restoreEpoch: number;
  restoreFrame: number;
  syncFrame: number;
  programmaticEpoch: number;
  programmaticFrame: number;
  observed: Set<HTMLElement>;
  parked: Set<HTMLElement>;
  rows: HTMLElement[];
  width: number;
  clientHeight: number;
  threadRect: { top: number; bottom: number; width: number; height: number } | null;
  lastTop: number;
  lastSnapshot: Snapshot | null;
  lastSnapshotAt: number;
  lastMeasureAt: number;
  lastMeasureTop: number;
  lastWakeTop: number;
  lastWakeCount: number;
  pendingSnapshot: Snapshot | null;
  oldOverflowAnchor: string | null;
  readerLocked: boolean;
  followRequested: boolean;
  listeners: Array<[string, (event: Event) => void, boolean]>;
  io: IntersectionObserver | null;
  ro: ResizeObserver | null;
};

type Snapshot = {
  controller: Controller;
  state: ChatViewportScrollState | undefined;
  session: string;
  intent: number;
  anchors: Anchor[];
  atBottom: boolean;
  top: number;
  height: number;
};

/** Opaque position snapshot returned by `capture` and accepted by `restore`. */
export type ChatViewportSnapshot = Snapshot | { native: true };

/** The `window.__pinkieChatViewport` contract the injections already call. */
export type ChatViewportApi = {
  install: () => void;
  dispose: () => void;
  follow: (pane: unknown) => void;
  capture: (pane: unknown) => ChatViewportSnapshot | null;
  restore: (snapshot: ChatViewportSnapshot | null | undefined) => void;
  preserve: <T>(pane: unknown, fn: () => T) => T;
  inspect: () => Array<{ native: boolean; observed: number; mountedRows: number }>;
};

export type ChatViewport = ChatViewportApi & {
  /** Called by the chat pane after each render (replaces the injection's observer + polling). */
  sync: (pane: Element) => void;
  /** Called by the chat pane on disconnect: tears down the controllers inside it. */
  release: (pane: Element) => void;
};

type ObserverConstructor<T> = new (...args: never[]) => T;

export type ChatViewportOptions = {
  document?: Document;
  /** Receives the window `resize` listener. Defaults to globalThis. */
  view?: Pick<Window, "addEventListener" | "removeEventListener">;
  frame?: (callback: () => void) => number;
  cancelFrame?: (id: number) => void;
  /** null disables parking (the injection's `canPark` false). */
  IntersectionObserver?: ObserverConstructor<IntersectionObserver> | null;
  ResizeObserver?: ObserverConstructor<ResizeObserver> | null;
};

function defaultIntersectionObserver(): ObserverConstructor<IntersectionObserver> | null {
  const supports =
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("content-visibility", "hidden");
  return supports && typeof IntersectionObserver === "function" ? IntersectionObserver : null;
}

function isNativeInner(inner: Element): boolean {
  return inner.classList.contains("chat-thread-inner--virtual");
}

function groups(inner: Element): HTMLElement[] {
  return Array.from(inner.children).filter((el): el is HTMLElement =>
    el.classList.contains("chat-group"),
  );
}

function keyFor(el: Element): string {
  const own = el.getAttribute("data-message-id") || el.getAttribute("data-pinkie-process") || el.id;
  if (own) {
    return own;
  }
  const message = el.querySelector("[data-message-id], [data-pinkie-message], .chat-bubble[id]");
  const nested = message
    ? message.getAttribute("data-message-id") ||
      message.getAttribute("data-pinkie-message") ||
      message.id
    : "";
  return normalizeMessageKey({ own, nested });
}

function paneFor(inner: HTMLElement): ViewportPane {
  return (inner.closest("openclaw-chat-pane") ??
    inner.closest("openclaw-app") ??
    inner) as ViewportPane;
}

export function createChatViewport(options: ChatViewportOptions = {}): ChatViewport {
  const doc = options.document ?? globalThis.document;
  const view = options.view ?? (globalThis as unknown as Window);
  const frame =
    options.frame ?? ((callback: () => void) => globalThis.requestAnimationFrame(callback));
  const cancelFrame = options.cancelFrame ?? ((id: number) => globalThis.cancelAnimationFrame(id));
  const IO =
    options.IntersectionObserver === undefined
      ? defaultIntersectionObserver()
      : options.IntersectionObserver;
  const RO =
    options.ResizeObserver === undefined
      ? typeof ResizeObserver === "function"
        ? ResizeObserver
        : null
      : options.ResizeObserver;
  const controllers = new Map<HTMLElement, Controller>();
  let installed = false;

  const stateFor = (c: Controller) => c.pane.state;
  const sessionFor = (c: Controller): string => {
    const state = stateFor(c);
    return state ? `${state.sessionKey || ""}\u0000${state.currentSessionId || ""}` : "";
  };
  const valid = (c: Controller): boolean =>
    installed &&
    c.inner.isConnected &&
    c.thread.isConnected &&
    isNativeInner(c.inner) === c.native &&
    controllers.get(c.inner) === c;

  function resolve(pane: unknown): Controller | null {
    if (!pane || typeof (pane as Element).querySelector !== "function") {
      return null;
    }
    const el = pane as HTMLElement;
    const inner = el.matches(".chat-thread-inner")
      ? el
      : el.querySelector<HTMLElement>(".chat-thread-inner");
    if (!inner) {
      return null;
    }
    const known = controllers.get(inner);
    if (known && known.native !== isNativeInner(inner)) {
      teardown(known);
    }
    attach(inner);
    return controllers.get(inner) ?? null;
  }

  function cachedThreadRect(c: Controller): {
    top: number;
    bottom: number;
    width: number;
    height: number;
  } {
    if (c.threadRect && c.threadRect.height > 0 && c.threadRect.width > 0) {
      return c.threadRect;
    }
    const r = c.thread.getBoundingClientRect();
    const box = { top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    if (box.width > 0 && box.height > 0) {
      c.threadRect = box;
    }
    return box;
  }

  function cachedClientHeight(c: Controller): number {
    if (c.clientHeight > 0) {
      return c.clientHeight;
    }
    const h = c.thread.clientHeight;
    if (h > 0) {
      c.clientHeight = h;
    }
    return h;
  }

  function captureController(c: Controller | null, refreshBox = false): Snapshot | null {
    if (!c || !valid(c) || c.native) {
      return null;
    }
    const state = stateFor(c);
    // Fast path: when actively following the bottom during a live run,
    // restoreNow() snaps directly to the bottom and never reads anchors.
    // Skip the binary-search getBoundingClientRect() loop completely.
    if (
      !refreshBox &&
      state &&
      state.chatUserNearBottom === true &&
      !state.chatFollowLocked &&
      (c.followRequested || state.chatIsProgrammaticScroll || Boolean(state.chatRunId))
    ) {
      return {
        controller: c,
        state,
        session: sessionFor(c),
        intent: c.intent,
        anchors: [],
        atBottom: true,
        top: c.lastTop,
        height: state.chatLastScrollHeight ?? 0,
      };
    }
    if (refreshBox) {
      c.threadRect = null;
      cachedThreadRect(c);
    }
    const ch = cachedClientHeight(c);
    const sh = c.thread.scrollHeight;
    const st = c.thread.scrollTop;
    let atBottom = c.followRequested || sh - ch - st <= 2;
    // Explicit follow state is stronger than a stale geometric near-bottom guess.
    if (state) {
      atBottom = atBottom && state.chatUserNearBottom === true && !state.chatFollowLocked;
    } else {
      atBottom = atBottom && !c.readerLocked;
    }
    if (atBottom) {
      return {
        controller: c,
        state,
        session: sessionFor(c),
        intent: c.intent,
        anchors: [],
        atBottom: true,
        top: st,
        height: sh,
      };
    }
    const box = cachedThreadRect(c);
    const anchors: Anchor[] = [];
    const kids = groups(c.inner);
    let lo = 0;
    let hi = kids.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (kids[mid].getBoundingClientRect().bottom <= box.top) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    for (let i = lo; i < kids.length; i += 1) {
      const rect = kids[i].getBoundingClientRect();
      if (rect.bottom <= box.top || rect.top >= box.bottom) {
        continue;
      }
      anchors.push({ node: kids[i], key: keyFor(kids[i]), offset: rect.top - box.top });
      if (anchors.length === 3) {
        break;
      }
    }
    return {
      controller: c,
      state,
      session: sessionFor(c),
      intent: c.intent,
      anchors,
      atBottom,
      top: st,
      height: sh,
    };
  }

  // Lit can remove the leading page or collapse a completed tool row. The
  // resulting upward clamp is layout work, not a reader asking to scroll up.
  // Match the native handler's baseline before its scroll listener sees it.
  function programmaticPosition(c: Controller, top: number): void {
    const state = stateFor(c);
    if (!state) {
      return;
    }
    const ch = cachedClientHeight(c);
    const sh = c.thread.scrollHeight;
    const target = Math.max(0, Math.min(top, sh - ch));
    const targetBottom = target + ch;
    state.chatLastScrollTop = target;
    state.chatLastScrollHeight = sh;
    state.chatProgrammaticScrollTarget = targetBottom;
    state.chatIsProgrammaticScroll = true;
    c.thread.dataset.pinkieProgrammaticScroll = "1";
    c.programmaticEpoch += 1;
    const token = c.programmaticEpoch;
    const session = sessionFor(c);
    const intent = c.intent;
    if (c.programmaticFrame) {
      cancelFrame(c.programmaticFrame);
    }
    c.programmaticFrame = frame(() => {
      c.programmaticFrame = 0;
      if (
        token !== c.programmaticEpoch ||
        stateFor(c) !== state ||
        sessionFor(c) !== session ||
        c.intent !== intent
      ) {
        return;
      }
      if (state.chatProgrammaticScrollTarget === targetBottom) {
        state.chatIsProgrammaticScroll = false;
        delete c.thread.dataset.pinkieProgrammaticScroll;
      }
    });
  }

  function restoreNow(snapshot: Snapshot | null): boolean {
    if (!snapshot) {
      return false;
    }
    const c = snapshot.controller;
    if (
      !valid(c) ||
      c.native ||
      stateFor(c) !== snapshot.state ||
      c.intent !== snapshot.intent ||
      sessionFor(c) !== snapshot.session
    ) {
      return false;
    }
    let next: number | null = null;
    if (snapshot.atBottom) {
      const state = stateFor(c);
      if (state && (state.chatUserNearBottom !== true || state.chatFollowLocked)) {
        return false;
      }
      next = c.thread.scrollHeight - cachedClientHeight(c);
    } else {
      const kids = groups(c.inner);
      let anchor: Anchor | null = null;
      let node: HTMLElement | null = null;
      for (const candidate of snapshot.anchors) {
        anchor = candidate;
        node =
          candidate.node.parentElement === c.inner &&
          (!candidate.key || keyFor(candidate.node) === candidate.key)
            ? candidate.node
            : null;
        if (!node && candidate.key) {
          node = kids.find((el) => keyFor(el) === candidate.key) ?? null;
        }
        if (node) {
          break;
        }
      }
      // Do not guess by total height if all visible messages were removed; that
      // can jump to a different turn. A surviving neighbouring anchor is exact.
      if (node && anchor) {
        next =
          c.thread.scrollTop +
          node.getBoundingClientRect().top -
          c.thread.getBoundingClientRect().top -
          anchor.offset;
      }
    }
    if (next === null) {
      return false;
    }
    programmaticPosition(c, next);
    c.thread.scrollTop = Math.max(0, next);
    c.lastTop = c.thread.scrollTop;
    if (snapshot.atBottom) {
      c.followRequested = false;
    }
    return true;
  }

  function finishRestore(c: Controller): void {
    c.pendingSnapshot = null;
    c.thread.style.setProperty("overflow-anchor", c.oldOverflowAnchor || "");
    c.lastSnapshot = captureController(c);
    c.lastSnapshotAt = performance.now();
  }

  function queueRestore(snapshot: Snapshot | null, result?: unknown): void {
    if (!snapshot || !valid(snapshot.controller) || snapshot.controller.native) {
      return;
    }
    const c = snapshot.controller;
    c.restoreEpoch += 1;
    const epoch = c.restoreEpoch;
    if (c.restoreFrame) {
      cancelFrame(c.restoreFrame);
      c.restoreFrame = 0;
    }
    c.pendingSnapshot = snapshot;
    if (c.oldOverflowAnchor === null) {
      c.oldOverflowAnchor = c.thread.style.getPropertyValue("overflow-anchor");
    }
    c.thread.style.setProperty("overflow-anchor", "none");
    // Lit commits asynchronously. Wait for both the caller's optional work and
    // updateComplete, then restore before the next paint. Return values stay intact.
    Promise.resolve(result)
      .then(() => c.pane.updateComplete)
      .then(
        () => {
          if (!valid(c) || epoch !== c.restoreEpoch) {
            return;
          }
          c.restoreFrame = frame(() => {
            c.restoreFrame = 0;
            if (epoch !== c.restoreEpoch) {
              return;
            }
            restoreNow(snapshot);
            finishRestore(c);
            schedule(c);
          });
        },
        () => {
          if (valid(c) && epoch === c.restoreEpoch) {
            finishRestore(c);
          }
        },
      );
  }

  function follow(pane: unknown): void {
    const c = resolve(pane);
    if (!c || c.native) {
      return;
    }
    c.intent += 1;
    c.restoreEpoch += 1;
    if (c.restoreFrame) {
      cancelFrame(c.restoreFrame);
      c.restoreFrame = 0;
    }
    c.readerLocked = false;
    c.followRequested = true;
    if (c.pendingSnapshot) {
      finishRestore(c);
    }
  }

  function preserve<T>(pane: unknown, fn: () => T): T {
    const c = resolve(pane);
    const pending = c?.pendingSnapshot;
    const snapshot =
      c && pending && pending.intent === c.intent && pending.session === sessionFor(c)
        ? pending
        : captureController(c);
    let result: T;
    try {
      result = fn();
    } catch (error) {
      queueRestore(snapshot);
      throw error;
    }
    queueRestore(snapshot, result);
    return result;
  }

  function wake(el: HTMLElement, c?: Controller): void {
    c?.parked.delete(el);
    if (!el.hasAttribute(OFFSCREEN_ATTR)) {
      return;
    }
    el.removeAttribute(OFFSCREEN_ATTR);
    el.style.removeProperty("contain-intrinsic-block-size");
  }

  function measureForParking(el: HTMLElement): number | undefined {
    if (
      el.hasAttribute(OFFSCREEN_ATTR) ||
      el.querySelector('.streaming, .pinkie-process[data-live="1"]')
    ) {
      return;
    }
    const height = el.getBoundingClientRect().height;
    if (!height) {
      return;
    }
    const css = (el.ownerDocument.defaultView ?? globalThis).getComputedStyle(el);
    const content =
      height -
      (Number.parseFloat(css.paddingTop) || 0) -
      (Number.parseFloat(css.paddingBottom) || 0) -
      (Number.parseFloat(css.borderTopWidth) || 0) -
      (Number.parseFloat(css.borderBottomWidth) || 0);
    return Math.max(0, content);
  }

  const STREAM_MEASURE_MS = 2400;
  const STREAM_SNAPSHOT_MS = 500;
  const SCROLL_SNAPSHOT_MS = 250;

  function streamKind(c: Controller) {
    // A command-only turn can emit hundreds of fragments without an assistant
    // bubble. Throttle background snapshots, but don't measure Markdown.
    if (c.inner.querySelector(".chat-bubble.streaming")) {
      return "reply";
    }
    return c.inner.querySelector('.pinkie-process[data-live="1"]') ? "tools" : "idle";
  }

  function wakeNearby(
    c: Controller,
    kind: ReturnType<typeof streamKind>,
    fromScroll = false,
  ): void {
    const streaming = kind === "reply";
    if (!streaming) {
      clearStreamingBlockHeights(c.inner);
      c.lastMeasureAt = 0;
    }
    const now = performance.now();
    // Even scrollTop flushes pending styles. Scroll events already update
    // lastTop before entering here; don't poll the DOM to decide to do nothing.
    const state = stateFor(c);
    const live = kind !== "idle" || Boolean(state?.chatRunId);
    const locked = state ? Boolean(state.chatFollowLocked) : c.readerLocked;
    const autoFollowLive = Boolean(live && !fromScroll && state?.chatUserNearBottom && !locked);
    const streamLen = typeof state?.chatStream === "string" ? state.chatStream.length : Infinity;
    const shouldMeasure =
      streaming &&
      streamLen >= 2000 &&
      (now - c.lastMeasureAt >= STREAM_MEASURE_MS ||
        (!autoFollowLive && Math.abs(c.lastTop - c.lastMeasureTop) >= 200));
    const shouldWakeParked =
      c.parked.size > 0 &&
      !autoFollowLive &&
      (fromScroll ||
        (!live && kind === "idle") ||
        c.rows.length !== c.lastWakeCount ||
        Math.abs(c.lastTop - c.lastWakeTop) >= 80);
    if (!shouldMeasure && !shouldWakeParked) {
      return;
    }
    const scrollTop = shouldWakeParked ? c.thread.scrollTop : c.lastTop;
    const box = cachedThreadRect(c);
    if (shouldMeasure) {
      c.lastMeasureAt = now;
      c.lastMeasureTop = scrollTop;
      measureStreamingBlocks(c.inner, box, OFFSCREEN_BUFFER_PX);
    }
    if (!shouldWakeParked) {
      return;
    }
    c.lastWakeTop = scrollTop;
    c.lastWakeCount = c.rows.length;
    const kids = c.rows;
    // Binary search avoids walking the whole history on each scroll event.
    let lo = 0;
    let hi = kids.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (kids[mid].getBoundingClientRect().bottom < box.top - OFFSCREEN_BUFFER_PX) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    let end = lo;
    while (
      end < kids.length &&
      kids[end].getBoundingClientRect().top <= box.bottom + OFFSCREEN_BUFFER_PX
    ) {
      end += 1;
    }
    for (let i = lo; i < end; i += 1) {
      wake(kids[i], c);
    }
  }

  // Reconcile membership independently of snapshot/scroll work so diagnostics
  // can release stale references even when a fixed-size replacement caused no
  // resize or intersection event. The native virtualizer never enters here.
  function reconcileRows(c: Controller): void {
    const kids = groups(c.inner);
    const current = new Set(kids);
    c.rows = kids;
    for (const el of c.observed) {
      if (current.has(el)) {
        continue;
      }
      c.io?.unobserve(el);
      wake(el, c);
      c.observed.delete(el);
    }
    for (const el of kids) {
      if (c.observed.has(el)) {
        continue;
      }
      c.observed.add(el);
      c.io?.observe(el);
    }
  }

  function syncRows(c: Controller): void {
    c.syncFrame = 0;
    if (!valid(c) || c.native) {
      return;
    }
    reconcileRows(c);
    const kind = streamKind(c);
    wakeNearby(c, kind);
    if (!c.pendingSnapshot) {
      const now = performance.now();
      if (
        kind === "idle" ||
        !c.lastSnapshot ||
        c.lastSnapshot.session !== sessionFor(c) ||
        c.lastSnapshot.intent !== c.intent ||
        now - c.lastSnapshotAt >= STREAM_SNAPSHOT_MS
      ) {
        c.lastSnapshot = captureController(c, kind === "idle");
        c.lastSnapshotAt = now;
      }
    }
  }

  function schedule(c: Controller): void {
    if (!c.native && !c.syncFrame && valid(c)) {
      c.syncFrame = frame(() => syncRows(c));
    }
  }

  function resize(
    c: Controller,
    observedWidth?: number,
    observedHeight?: number,
    threadResized = true,
  ): void {
    if (!valid(c) || c.native) {
      return;
    }
    if (threadResized && (observedWidth !== undefined || observedHeight !== undefined)) {
      const nextHeight = observedHeight !== undefined ? Math.round(observedHeight) : c.clientHeight;
      const nextWidth = observedWidth !== undefined ? Math.round(observedWidth) : c.width;
      if (nextWidth !== c.width || nextHeight !== c.clientHeight) {
        c.threadRect = null;
      }
      if (observedHeight !== undefined && observedHeight > 0) {
        c.clientHeight = Math.round(observedHeight);
      }
    }
    const width = Math.round(observedWidth ?? c.thread.getBoundingClientRect().width);
    if (!width || width === c.width) {
      // A height-only change can remove or replace ordinary rows without a
      // native pane render. Reconcile on the existing coalesced lifecycle frame.
      const kids = groups(c.inner);
      const rowsChanged =
        kids.length !== c.rows.length || kids.some((el, index) => el !== c.rows[index]);
      if (
        rowsChanged ||
        (performance.now() - c.lastMeasureAt >= STREAM_MEASURE_MS &&
          c.inner.querySelector(".chat-bubble.streaming") !== null)
      ) {
        schedule(c);
      }
      return;
    }
    c.width = width;
    clearStreamingBlockHeights(c.inner);
    const snapshot = c.pendingSnapshot || c.lastSnapshot || captureController(c);
    // Sidebar/split changes resize the container without a window resize event.
    // Drop all cached heights at once and remeasure under the new wrapping width.
    for (const el of c.observed) {
      wake(el, c);
      if (c.io) {
        c.io.unobserve(el);
        c.io.observe(el);
      }
    }
    queueRestore(snapshot);
    schedule(c);
  }

  function attach(inner: HTMLElement): void {
    if (!installed || controllers.has(inner)) {
      return;
    }
    const thread = inner.closest<HTMLElement>(".chat-thread");
    if (!thread) {
      return;
    }
    const c: Controller = {
      inner,
      thread,
      pane: paneFor(inner),
      native: isNativeInner(inner),
      intent: 0,
      restoreEpoch: 0,
      restoreFrame: 0,
      syncFrame: 0,
      programmaticEpoch: 0,
      programmaticFrame: 0,
      observed: new Set(),
      parked: new Set(),
      rows: groups(inner),
      width: Math.round(thread.getBoundingClientRect().width),
      clientHeight: thread.clientHeight,
      threadRect: null,
      lastTop: thread.scrollTop,
      lastSnapshot: null,
      lastSnapshotAt: 0,
      lastMeasureAt: 0,
      lastMeasureTop: thread.scrollTop,
      lastWakeTop: -Infinity,
      lastWakeCount: -1,
      pendingSnapshot: null,
      oldOverflowAnchor: null,
      readerLocked: false,
      followRequested: false,
      listeners: [],
      io: null,
      ro: null,
    };
    controllers.set(inner, c);
    if (c.native) {
      // The virtualizer owns the mounted rows as well as their scroll
      // correction. No event listeners, observers, or layout writes here.
      return;
    }
    const listen = (type: string, fn: (event: Event) => void, capture = false): void => {
      thread.addEventListener(type, fn, { passive: true, capture });
      c.listeners.push([type, fn, capture]);
    };
    const readerIntent = (event: Event): void => {
      if (event.type === "keydown" && !READER_KEYS.test((event as KeyboardEvent).key)) {
        return;
      }
      c.intent += 1;
      c.programmaticEpoch += 1;
      delete c.thread.dataset.pinkieProgrammaticScroll;
      const state = stateFor(c);
      if (state) {
        state.chatIsProgrammaticScroll = false;
        // The desktop capture handler locks on wheel-up before WebView
        // delivers its scroll. A queued follow scroll may arrive first.
        state.chatWheelUpUntil =
          event.type === "wheel" &&
          (event as WheelEvent).deltaY < 0 &&
          state.chatFollowLocked &&
          state.chatRunId &&
          state.chatToolMessages?.length
            ? performance.now() + 500
            : undefined;
      }
      c.readerLocked = true;
      c.followRequested = false;
      if (c.pendingSnapshot) {
        c.restoreEpoch += 1;
        finishRestore(c);
      }
    };
    listen("wheel", readerIntent);
    listen("touchstart", readerIntent);
    listen("pointerdown", readerIntent);
    listen("keydown", readerIntent);
    listen(
      "scroll",
      () => {
        if (!valid(c)) {
          return;
        }
        const snapshot = c.pendingSnapshot;
        const state = stateFor(c);
        const pending =
          snapshot &&
          snapshot.state === state &&
          snapshot.session === sessionFor(c) &&
          snapshot.intent === c.intent;
        const canClamp = Boolean(
          state?.chatRunId &&
          state.chatToolMessages?.length &&
          state.chatUserNearBottom &&
          !state.chatFollowLocked,
        );
        if (!pending && !state?.chatIsProgrammaticScroll && !canClamp) {
          return;
        }
        const locked = state ? Boolean(state.chatFollowLocked) : c.readerLocked;
        if (
          !pending &&
          thread.dataset.pinkieProgrammaticScroll === "1" &&
          state?.chatIsProgrammaticScroll &&
          !locked
        ) {
          c.readerLocked = false;
          if (typeof state.chatLastScrollTop === "number") {
            c.lastTop = state.chatLastScrollTop;
          }
          return;
        }
        const ch = cachedClientHeight(c);
        const st = thread.scrollTop;
        const nativeTarget =
          state?.chatIsProgrammaticScroll &&
          Math.abs(st - Math.max(0, (state.chatProgrammaticScrollTarget ?? 0) - ch)) <= 2;
        // Folding a command can clamp scrollTop upwards while the next
        // paragraph already pushes the bottom back down. A wheel, pointer,
        // touch or scroll key clears the programmatic flag before this event.
        // Like captureController, use the pane's live lock when available.
        // readerLocked is a fallback and can outlive a return to the bottom.
        // WebView2 may deliver the fold after the one-frame guard expires.
        // Only extend it from the previous exact follow target without input.
        const mixedClamp =
          canClamp &&
          st < (state?.chatLastScrollTop ?? 0) &&
          (state?.chatIsProgrammaticScroll ||
            (!c.readerLocked &&
              Math.abs(
                (state?.chatLastScrollTop ?? 0) + ch - (state?.chatProgrammaticScrollTarget ?? 0),
              ) < 1));
        if (pending || nativeTarget || mixedClamp) {
          programmaticPosition(c, st);
          c.lastTop = st;
        }
      },
      true,
    );
    listen("scroll", () => {
      if (!valid(c)) {
        return;
      }
      const state = stateFor(c);
      const locked = state ? Boolean(state.chatFollowLocked) : c.readerLocked;
      if (state?.chatIsProgrammaticScroll && state.chatUserNearBottom && !locked) {
        c.readerLocked = false;
        const estimatedTop = Math.max(
          0,
          (state.chatProgrammaticScrollTarget ?? 0) - cachedClientHeight(c),
        );
        c.lastTop = Math.max(c.lastTop, estimatedTop);
        return;
      }
      const top = thread.scrollTop;
      if (top < c.lastTop && !c.pendingSnapshot) {
        c.readerLocked = true;
      }
      c.lastTop = top;
      wakeNearby(c, streamKind(c), true);
      if (
        (c.readerLocked || !state?.chatIsProgrammaticScroll) &&
        c.inner.querySelector(".pinkie-process__rows[data-pinkie-virtual-total]")
      ) {
        pinkieSyncProcessVirtualWindows(thread, cachedThreadRect(c));
      }
      if (!c.pendingSnapshot) {
        const now = performance.now();
        if (!c.lastSnapshot || now - c.lastSnapshotAt >= SCROLL_SNAPSHOT_MS) {
          c.lastSnapshot = captureController(c);
          c.lastSnapshotAt = now;
        }
      }
    });
    if (IO) {
      // content-visibility: hidden blurs a focused control. Only defer its own row.
      const deferred = new WeakSet<EventTarget>();
      const onFocusOut = (event: Event): void => {
        const row = event.composedPath().find((el): el is HTMLElement => deferred.has(el));
        if (!row || !valid(c) || row.parentElement !== inner || !c.observed.has(row)) {
          return;
        }
        const next = (event as FocusEvent).relatedTarget;
        if (next instanceof Node && row.contains(next)) {
          return;
        }
        // Ask the existing observer for a fresh result, not the pre-blur geometry.
        deferred.delete(row);
        c.io?.unobserve(row);
        c.io?.observe(row);
      };
      listen("focusout", onFocusOut, true);
      const callback: IntersectionObserverCallback = (entries) => {
        if (!valid(c)) {
          return;
        }
        // Opening a long thread can deliver a whole screen of rows at once.
        // Only the final state per row matters. Read *all* geometry before
        // toggling containment so the next measurement cannot force a reflow.
        const latest = new Map<HTMLElement, boolean>();
        for (const entry of entries) {
          latest.set(entry.target as HTMLElement, entry.isIntersecting);
        }
        const waking: HTMLElement[] = [];
        const parking: [HTMLElement, number][] = [];
        for (const [target, visible] of latest) {
          if (target.parentElement !== inner || !target.classList.contains("chat-group")) {
            // The queued result predates removal/replacement. Never park this
            // stale target; release its observation on the same render frame.
            schedule(c);
            continue;
          }
          deferred.delete(target);
          if (visible || target.contains(target.ownerDocument.activeElement)) {
            if (!visible) {
              deferred.add(target);
            }
            if (target.hasAttribute(OFFSCREEN_ATTR) || c.parked.has(target)) {
              waking.push(target);
            }
          } else if (!target.hasAttribute(OFFSCREEN_ATTR)) {
            const height = measureForParking(target);
            if (height !== undefined) {
              parking.push([target, height]);
            }
          }
        }
        if (!waking.length && !parking.length) {
          return;
        }
        const snapshot = captureController(c);
        for (const target of waking) {
          wake(target, c);
        }
        for (const [target, height] of parking) {
          target.style.setProperty("contain-intrinsic-block-size", `${height}px`);
          target.setAttribute(OFFSCREEN_ATTR, "");
          c.parked.add(target);
        }
        restoreNow(snapshot);
        if (!c.pendingSnapshot) {
          c.lastSnapshot = captureController(c);
          c.lastSnapshotAt = performance.now();
        }
      };
      const init: IntersectionObserverInit = {
        root: thread,
        rootMargin: `${OFFSCREEN_BUFFER_PX}px 0px`,
      };
      c.io = new (IO as unknown as typeof IntersectionObserver)(callback, init);
    }
    if (RO) {
      c.ro = new (RO as unknown as typeof ResizeObserver)((entries) => {
        // The observer watches both nodes. A growing transcript often only
        // delivers the inner box. Avoid forcing layout after other observers
        // have already written styles; retain the fallback for old runtimes.
        const box = entries.find((entry) => entry.target === thread);
        const width = box?.borderBoxSize?.[0]?.inlineSize;
        const height = box?.contentBoxSize?.[0]?.blockSize ?? box?.contentRect?.height;
        resize(c, !box && entries.length ? c.width : width, height, Boolean(box));
      });
      c.ro.observe(thread);
      c.ro.observe(inner);
    }
    c.lastSnapshot = captureController(c);
    c.lastSnapshotAt = performance.now();
    schedule(c);
  }

  function teardown(c: Controller): void {
    c.restoreEpoch += 1;
    if (c.syncFrame) {
      cancelFrame(c.syncFrame);
    }
    if (c.restoreFrame) {
      cancelFrame(c.restoreFrame);
    }
    if (c.programmaticFrame) {
      cancelFrame(c.programmaticFrame);
    }
    c.io?.disconnect();
    c.ro?.disconnect();
    for (const [type, fn, capture] of c.listeners) {
      c.thread.removeEventListener(type, fn, capture);
    }
    c.listeners = [];
    for (const el of c.observed) {
      wake(el, c);
    }
    clearStreamingBlockHeights(c.inner);
    c.observed.clear();
    c.parked.clear();
    c.rows = [];
    c.lastSnapshot = null;
    c.pendingSnapshot = null;
    if (c.oldOverflowAnchor !== null) {
      c.thread.style.setProperty("overflow-anchor", c.oldOverflowAnchor);
    }
    controllers.delete(c.inner);
  }

  // Deleting the current entry while iterating a Map is safe (teardown does).
  function prune(): void {
    for (const c of controllers.values()) {
      if (!c.inner.isConnected || !c.thread.isConnected) {
        teardown(c);
      } else if (c.native !== isNativeInner(c.inner)) {
        teardown(c);
        attach(c.inner);
      }
    }
  }

  const onWindowResize = (): void => {
    for (const c of controllers.values()) {
      c.threadRect = null;
      c.clientHeight = 0;
      resize(c);
    }
  };

  function install(): void {
    if (installed) {
      prune();
    } else {
      installed = true;
      view.addEventListener("resize", onWindowResize, { passive: true });
    }
    for (const inner of doc?.querySelectorAll<HTMLElement>(".chat-thread-inner") ?? []) {
      attach(inner);
    }
  }

  function dispose(): void {
    installed = false;
    view.removeEventListener("resize", onWindowResize);
    for (const c of controllers.values()) {
      teardown(c);
    }
  }

  return {
    install,
    dispose,
    follow,
    capture: (pane) => {
      const c = resolve(pane);
      return c?.native && valid(c) ? { native: true } : captureController(c);
    },
    restore: (snapshot) => {
      if (snapshot && !("native" in snapshot)) {
        queueRestore(snapshot);
      }
    },
    preserve,
    inspect: () => {
      prune();
      return Array.from(controllers.values(), (c) => {
        if (!c.native && valid(c)) {
          reconcileRows(c);
        }
        return {
          native: c.native,
          observed: c.observed.size,
          mountedRows: c.native
            ? c.inner.querySelectorAll(".chat-virtual-row").length
            : c.rows.length,
        };
      });
    },
    sync: (pane) => {
      if (!installed) {
        return;
      }
      prune();
      const c = resolve(pane);
      if (c) {
        schedule(c);
      }
      // As the injection, which scanned the whole document: also pick up any
      // thread that is not inside the syncing pane or appeared after install().
      const inners = doc?.getElementsByClassName("chat-thread-inner");
      if (inners) {
        for (const el of Array.from(inners)) {
          const inner = el as HTMLElement;
          if (!controllers.has(inner)) {
            attach(inner);
            const added = controllers.get(inner);
            if (added) {
              schedule(added);
            }
          }
        }
      }
    },
    release: (pane) => {
      for (const c of controllers.values()) {
        if (!c.inner.isConnected || pane.contains(c.inner)) {
          teardown(c);
        }
      }
    },
  };
}
