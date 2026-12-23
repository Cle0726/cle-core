/**
 * K6-19c: pure predicates for stream-fx (`laolao-stream-fx.js`, 209 lines).
 *
 * The injection attaches a breathing cursor to streaming chat bubbles using a
 * domWatch observer per fallback bubble plus a rAF-throttled root scan.
 * Native chat-message owns its declarative cursor; standalone fallback hosts
 * now use these same predicates through the sanctioned domWatch API.
 *
 * Note: the injection's CSS relies on `!important` overrides of upstream
 * fade/rise animations. Per lane rules we do not add new `!important`, so the
 * visual CSS is deliberately NOT migrated here — it belongs to a wiring PR
 * that can verify pixel output.
 */

import type { DomWatchApi } from "../../lib/dom-watch/dom-watch-boot.ts";

/** Cursor span class (verbatim). */
export const STREAM_CURSOR_CLASS = "pinkie-stream-cursor";

/** Streaming marker attribute on the bubble (verbatim). */
export const STREAMING_ATTR = "data-pinkie-streaming";

/**
 * Mirrors `bubble.matches(".chat-bubble.streaming")`: only a streaming chat
 * bubble is a valid cursor host.
 */
export function isStreamingBubble(input: {
  hasChatBubbleClass: boolean;
  hasStreamingClass: boolean;
}): boolean {
  return input.hasChatBubbleClass && input.hasStreamingClass;
}

/**
 * Mirrors the `attachToBubble` guard: a bubble is attachable only when it is
 * connected and currently streaming.
 */
export function canAttachCursor(input: {
  isConnected: boolean;
  hasChatBubbleClass: boolean;
  hasStreamingClass: boolean;
}): boolean {
  return input.isConnected && isStreamingBubble(input);
}

/**
 * Mirrors the root-observer rule: a `childList` record needs a rescan when
 * nodes were removed (the active bubble may itself have been removed, and its
 * observer would otherwise retain a detached subtree) or when an element node
 * was added. Text-only additions do not trigger a scan.
 */
export function shouldRescanChildList(removedCount: number, addedElementCount: number): boolean {
  return removedCount > 0 || addedElementCount > 0;
}

/**
 * Mirrors the attribute-branch rule: an attribute change on an existing
 * `.chat-bubble` attaches when it gained `.streaming`, detaches when it lost it
 * while still carrying our marker, and otherwise does nothing.
 */
export function classChangeAction(input: {
  isChatBubble: boolean;
  hasStreamingClass: boolean;
  hasStreamingMarker: boolean;
}): "attach" | "detach" | "none" {
  if (!input.isChatBubble) {
    return "none";
  }
  if (input.hasStreamingClass) {
    return "attach";
  }
  return input.hasStreamingMarker ? "detach" : "none";
}

/**
 * Mirrors `ensureCursor`'s move guard: an existing, connected cursor is only
 * re-appended when it is not already the bubble's last child (re-appending
 * unconditionally would emit a mutation record every frame).
 */
export function shouldMoveCursor(input: {
  hasExistingCursor: boolean;
  cursorConnected: boolean;
  isLastChild: boolean;
}): boolean {
  return input.hasExistingCursor && input.cursorConnected && !input.isLastChild;
}

/**
 * Mirrors `prefersReduced`: the cursor is still shown under reduced motion, but
 * rendered as a static dim bar instead of pulsing.
 */
export function cursorShouldPulse(prefersReducedMotion: boolean): boolean {
  return !prefersReducedMotion;
}

type StreamFxHost = {
  document?: Document;
  Pinkie?: { domWatch?: Pick<DomWatchApi, "createObserver"> };
};

type Observer = ReturnType<DomWatchApi["createObserver"]>;
type Fallback = { cursor: HTMLElement; observer: Observer };
const activeInstalls = new WeakMap<Document, () => void>();
const STREAM_BUBBLE_SELECTOR = ".chat-bubble.streaming";
const THREAD_SELECTOR = ".chat-thread-inner, .chat-thread";
const directCursorSelector = `:scope > .${STREAM_CURSOR_CLASS}`;
const nativeCursorSelector = `${directCursorSelector}[data-cle-cursor]`;

/** Boot a fallback owner without decorating native Lit cursors or the Product owner. */
export function installStreamFx(
  host: StreamFxHost = globalThis as unknown as StreamFxHost,
): (() => void) | undefined {
  const doc = host.document;
  const win = doc?.defaultView;
  const domWatch = host.Pinkie?.domWatch;
  if (!doc || !win || !domWatch || activeInstalls.has(doc)) {
    return undefined;
  }
  const legacyOwns = () =>
    [...doc.querySelectorAll<HTMLScriptElement>('script[src*="laolao-stream-fx.js"]')].some(
      (script) =>
        /^(?:|module|(?:application|text)\/(?:java|ecma)script)$/i.test(script.type.trim()),
    );
  if (legacyOwns()) {
    return undefined;
  }
  const active = new Map<Element, Fallback>();
  const pending = new Set<Element>();
  let cursorFrame = 0;
  let scanFrame = 0;
  let stopped = false;
  let rootObserver: Observer | undefined;
  // A declarative cursor or a foreign fallback must never be moved or removed.
  const native = (bubble: Element) => {
    const last = bubble.lastElementChild;
    // Lit's canonical cursor is the last element in normal streams. Avoid a
    // selector lookup for each canonical mutation; only fall back on reordering.
    return last?.classList.contains(STREAM_CURSOR_CLASS) && last.hasAttribute("data-cle-cursor")
      ? last
      : bubble.querySelector(nativeCursorSelector);
  };
  const attachable = (bubble: Element) =>
    canAttachCursor({
      isConnected: bubble.isConnected,
      hasChatBubbleClass: bubble.classList.contains("chat-bubble"),
      hasStreamingClass: bubble.classList.contains("streaming"),
    }) && Boolean(bubble.closest(THREAD_SELECTOR));

  const detach = (bubble: Element) => {
    const state = active.get(bubble);
    if (!state) {
      return;
    }
    active.delete(bubble);
    pending.delete(bubble);
    state.observer.disconnect();
    state.cursor.remove();
    // Native/foreign renderer retains ownership of its marker, if present.
    if (!bubble.querySelector(directCursorSelector)) {
      bubble.removeAttribute(STREAMING_ATTR);
    }
  };
  const ensure = (bubble: Element) => {
    const state = active.get(bubble);
    if (!state) {
      return;
    }
    if (!attachable(bubble) || native(bubble)) {
      detach(bubble);
      return;
    }
    // A later compatibility renderer may append its own cursor without a
    // canonical data-cle-cursor marker. Release ours and never move theirs.
    for (const child of bubble.children) {
      if (child !== state.cursor && child.classList.contains(STREAM_CURSOR_CLASS)) {
        detach(bubble);
        return;
      }
    }
    // A cursor already in the exact last-child position must not be appended:
    // appending it again emits a record and creates a frame-by-frame loop.
    if (
      !bubble.contains(state.cursor) ||
      shouldMoveCursor({
        hasExistingCursor: true,
        cursorConnected: state.cursor.isConnected,
        isLastChild: bubble.lastChild === state.cursor,
      })
    ) {
      bubble.appendChild(state.cursor);
    }
  };
  const scheduleCursor = (bubble: Element) => {
    if (stopped || !active.has(bubble)) {
      return;
    }
    pending.add(bubble);
    if (cursorFrame) {
      return;
    }
    cursorFrame = win.requestAnimationFrame(() => {
      cursorFrame = 0;
      const queued = [...pending];
      pending.clear();
      for (const each of queued) {
        ensure(each);
      }
    });
  };
  const attach = (bubble: Element) => {
    if (!attachable(bubble) || native(bubble)) {
      detach(bubble);
      return;
    }
    if (active.has(bubble)) {
      scheduleCursor(bubble);
      return;
    }
    // Preserve an already-mounted non-native cursor from an inline/older owner.
    if (bubble.querySelector(directCursorSelector)) {
      return;
    }
    const cursor = doc.createElement("span");
    cursor.className = STREAM_CURSOR_CLASS;
    cursor.setAttribute("aria-hidden", "true");
    const observer = domWatch.createObserver((mutations) => {
      if (!attachable(bubble) || native(bubble)) {
        detach(bubble);
      } else if (mutations.some((mutation) => mutation.type === "childList")) {
        scheduleCursor(bubble);
      }
    });
    active.set(bubble, { cursor, observer });
    if (bubble.getAttribute(STREAMING_ATTR) !== "true") {
      bubble.setAttribute(STREAMING_ATTR, "true");
    }
    bubble.append(cursor);
    observer.watch(bubble, { childList: true });
  };
  const dispose = () => {
    if (stopped) {
      return;
    }
    stopped = true;
    doc.removeEventListener("DOMContentLoaded", start);
    rootObserver?.disconnect();
    win.cancelAnimationFrame(cursorFrame);
    win.cancelAnimationFrame(scanFrame);
    pending.clear();
    for (const bubble of active.keys()) {
      detach(bubble);
    }
    activeInstalls.delete(doc);
  };
  const scan = () => {
    if (stopped) {
      return;
    }
    // Handles a legacy script activated or inserted after the native boot.
    if (legacyOwns()) {
      dispose();
      return;
    }
    for (const bubble of active.keys()) {
      if (!attachable(bubble) || native(bubble)) {
        detach(bubble);
      }
    }
    for (const bubble of doc.querySelectorAll(STREAM_BUBBLE_SELECTOR)) {
      // Native path creates no cursor/attribute/per-bubble observer.
      if (!native(bubble)) {
        attach(bubble);
      }
    }
  };
  const scheduleScan = () => {
    if (!stopped && !scanFrame) {
      scanFrame = win.requestAnimationFrame(() => {
        scanFrame = 0;
        scan();
      });
    }
  };
  const start = () => {
    if (stopped || !doc.body || rootObserver) {
      return;
    }
    rootObserver = domWatch.createObserver((records) => {
      let needsScan = false;
      for (const record of records) {
        if (record.type === "childList") {
          const element = record.target.nodeType === 1 ? (record.target as Element) : null;
          const hostBubble = element?.closest(".chat-bubble");
          // Canonical visual updates are declarative. Tracked fallback bubbles
          // have their own child observer; neither needs a document-wide scan.
          if (hostBubble && (active.has(hostBubble) || native(hostBubble))) {
            continue;
          }
          let addedElement = false;
          for (const node of record.addedNodes) {
            if (node.nodeType === 1) {
              addedElement = true;
              break;
            }
          }
          if (shouldRescanChildList(record.removedNodes.length, Number(addedElement))) {
            needsScan = true;
          }
        } else if (record.target.nodeType === 1) {
          const bubble = record.target as Element;
          if (record.attributeName === "type" || record.attributeName === "src") {
            // Legacy activation may promote a previously parked head script
            // without inserting a new node.
            if (
              bubble.tagName === "SCRIPT" &&
              bubble.getAttribute("src")?.includes("laolao-stream-fx.js")
            ) {
              needsScan = true;
            }
            continue;
          }
          if (active.has(bubble) && !attachable(bubble)) {
            detach(bubble);
          } else if (bubble.matches(STREAM_BUBBLE_SELECTOR) && !native(bubble)) {
            // Defer new binds until the frame, after Lit's normal render.
            needsScan = true;
          }
        }
      }
      if (needsScan) {
        scheduleScan();
      }
    });
    rootObserver.watch(doc.documentElement, {
      childList: true,
      attributes: true,
      attributeFilter: ["class", "type", "src"],
    });
    scan();
  };
  activeInstalls.set(doc, dispose);
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
  return dispose;
}
