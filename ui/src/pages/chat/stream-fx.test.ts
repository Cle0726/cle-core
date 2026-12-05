import { describe, expect, it } from "vitest";
import {
  STREAM_CURSOR_CLASS,
  STREAMING_ATTR,
  canAttachCursor,
  classChangeAction,
  cursorShouldPulse,
  isStreamingBubble,
  shouldMoveCursor,
  shouldRescanChildList,
} from "./stream-fx.ts";

describe("K6-19c stream-fx pure predicates", () => {
  it("keeps the injection's class and attribute names", () => {
    expect(STREAM_CURSOR_CLASS).toBe("pinkie-stream-cursor");
    expect(STREAMING_ATTR).toBe("data-pinkie-streaming");
  });

  it("only treats a .chat-bubble.streaming as a valid host", () => {
    expect(isStreamingBubble({ hasChatBubbleClass: true, hasStreamingClass: true })).toBe(true);
    expect(isStreamingBubble({ hasChatBubbleClass: true, hasStreamingClass: false })).toBe(false);
    expect(isStreamingBubble({ hasChatBubbleClass: false, hasStreamingClass: true })).toBe(false);
  });

  it("refuses to attach to a detached bubble", () => {
    expect(
      canAttachCursor({ isConnected: true, hasChatBubbleClass: true, hasStreamingClass: true }),
    ).toBe(true);
    expect(
      canAttachCursor({ isConnected: false, hasChatBubbleClass: true, hasStreamingClass: true }),
    ).toBe(false);
    expect(
      canAttachCursor({ isConnected: true, hasChatBubbleClass: true, hasStreamingClass: false }),
    ).toBe(false);
  });

  it("rescans on removals and element additions, but not text-only additions", () => {
    expect(shouldRescanChildList(1, 0)).toBe(true);
    expect(shouldRescanChildList(0, 1)).toBe(true);
    expect(shouldRescanChildList(1, 2)).toBe(true);
    expect(shouldRescanChildList(0, 0)).toBe(false);
  });

  it("attaches when .streaming is added and detaches when it is dropped", () => {
    expect(
      classChangeAction({ isChatBubble: true, hasStreamingClass: true, hasStreamingMarker: false }),
    ).toBe("attach");
    expect(
      classChangeAction({ isChatBubble: true, hasStreamingClass: true, hasStreamingMarker: true }),
    ).toBe("attach");
    expect(
      classChangeAction({ isChatBubble: true, hasStreamingClass: false, hasStreamingMarker: true }),
    ).toBe("detach");
    expect(
      classChangeAction({
        isChatBubble: true,
        hasStreamingClass: false,
        hasStreamingMarker: false,
      }),
    ).toBe("none");
    expect(
      classChangeAction({ isChatBubble: false, hasStreamingClass: true, hasStreamingMarker: true }),
    ).toBe("none");
  });

  it("only moves an existing connected cursor that is not already last", () => {
    expect(
      shouldMoveCursor({ hasExistingCursor: true, cursorConnected: true, isLastChild: false }),
    ).toBe(true);
    expect(
      shouldMoveCursor({ hasExistingCursor: true, cursorConnected: true, isLastChild: true }),
    ).toBe(false);
    expect(
      shouldMoveCursor({ hasExistingCursor: true, cursorConnected: false, isLastChild: false }),
    ).toBe(false);
    expect(
      shouldMoveCursor({ hasExistingCursor: false, cursorConnected: false, isLastChild: false }),
    ).toBe(false);
  });

  it("keeps the cursor visible but static under reduced motion", () => {
    expect(cursorShouldPulse(false)).toBe(true);
    expect(cursorShouldPulse(true)).toBe(false);
  });
});
