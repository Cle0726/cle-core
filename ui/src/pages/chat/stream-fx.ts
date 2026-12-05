/**
 * K6-19c: pure predicates for stream-fx (`laolao-stream-fx.js`, 209 lines).
 *
 * The injection attaches a breathing cursor to streaming chat bubbles using a
 * MutationObserver per bubble plus a rAF-throttled root scan. Observer and DOM
 * work stay out of this module (the lane forbids DOM observers); here we port
 * only the decision rules the host needs when it drives that behavior itself.
 *
 * Note: the injection's CSS relies on `!important` overrides of upstream
 * fade/rise animations. Per lane rules we do not add new `!important`, so the
 * visual CSS is deliberately NOT migrated here — it belongs to a wiring PR
 * that can verify pixel output.
 */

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
