import { describe, expect, it } from "vitest";
import {
  BOTTOM_STICK_TOLERANCE_PX,
  bottomScrollTop,
  computeBlockAnchorScrollTop,
  computeHistoryPrependScrollTop,
  decideBottomStick,
  distanceFromBottom,
  isNearBottom,
} from "./scroll-anchor.ts";

describe("isNearBottom / decideBottomStick", () => {
  it("treats exactly the tolerance boundary as near-bottom", () => {
    expect(isNearBottom(BOTTOM_STICK_TOLERANCE_PX)).toBe(true);
    expect(isNearBottom(BOTTOM_STICK_TOLERANCE_PX + 1)).toBe(false);
  });

  it("sticks within tolerance, locks beyond it", () => {
    expect(decideBottomStick(0)).toBe("stick");
    expect(decideBottomStick(48)).toBe("stick");
    expect(decideBottomStick(49)).toBe("lock");
    expect(decideBottomStick(500)).toBe("lock");
  });

  it("supports a custom tolerance for isNearBottom", () => {
    expect(isNearBottom(10, 5)).toBe(false);
    expect(isNearBottom(5, 5)).toBe(true);
  });
});

describe("distanceFromBottom / bottomScrollTop", () => {
  it("computes distance from a scroll snapshot", () => {
    expect(distanceFromBottom({ scrollTop: 100, scrollHeight: 1000, clientHeight: 800 })).toBe(100);
  });

  it("never returns a negative distance when overscrolled", () => {
    expect(distanceFromBottom({ scrollTop: 300, scrollHeight: 1000, clientHeight: 800 })).toBe(0);
  });

  it("computes the scrollTop that reaches exactly the bottom", () => {
    expect(bottomScrollTop({ scrollTop: 0, scrollHeight: 1000, clientHeight: 800 })).toBe(200);
  });

  it("clamps bottomScrollTop to zero when content is shorter than the viewport", () => {
    expect(bottomScrollTop({ scrollTop: 0, scrollHeight: 400, clientHeight: 800 })).toBe(0);
  });
});

describe("computeHistoryPrependScrollTop", () => {
  it("shifts scrollTop by exactly the anchor's offset delta", () => {
    const next = computeHistoryPrependScrollTop({
      anchorOffsetTopBefore: 120,
      anchorOffsetTopAfter: 920,
      scrollTopBefore: 100,
    });
    expect(next).toBe(900);
  });

  it("is a no-op when the anchor did not move", () => {
    const next = computeHistoryPrependScrollTop({
      anchorOffsetTopBefore: 500,
      anchorOffsetTopAfter: 500,
      scrollTopBefore: 42,
    });
    expect(next).toBe(42);
  });
});

describe("computeBlockAnchorScrollTop", () => {
  it("shifts scrollTop by exactly the block's offset delta", () => {
    const next = computeBlockAnchorScrollTop({
      blockOffsetTopBefore: 300,
      blockOffsetTopAfter: 260,
      scrollTopBefore: 400,
    });
    expect(next).toBe(360);
  });
});

/**
 * Simulates §3.3's acceptance scenario: 50 streamed events landing while the
 * user stays mid-scroll (locked, not stuck to bottom) interleaved with 10
 * partial block re-renders anchored to the message the user is reading.
 * Each block re-render must keep that message's on-screen position fixed
 * to within 1px, and no incoming event (which only grows content below the
 * user's anchor) should move scrollTop at all while locked.
 */
describe("50-event stream + 10 partial-refresh regression (§3.3 acceptance)", () => {
  it("keeps the reading anchor's on-screen position within 1px drift throughout", () => {
    let scrollTop = 4000;
    const viewportHeight = 800;
    let anchorOffsetTop = 4200; // the message the user is currently reading, mid-viewport
    let contentHeight = 9000;

    const onScreenPosition = (): number => anchorOffsetTop - scrollTop;
    const initialOnScreen = onScreenPosition();

    for (let i = 0; i < 50; i += 1) {
      // New streamed event appends content well below the viewport; the user
      // is locked (not near the bottom), so stick/lock must resolve to "lock"
      // and scrollTop must not move for this append alone.
      contentHeight += 40;
      const distance = distanceFromBottom({ scrollTop, scrollHeight: contentHeight, clientHeight: viewportHeight });
      expect(decideBottomStick(distance)).toBe("lock");
      // Lock means the viewer's scrollTop is left untouched by the append.

      if (i % 5 === 4) {
        // Every 5th event, simulate a partial re-render of the anchor block
        // itself (e.g. its content reflows by a few px) and correct for it.
        const blockOffsetTopBefore = anchorOffsetTop;
        const blockOffsetTopAfter = anchorOffsetTop + 2; // small reflow
        scrollTop = computeBlockAnchorScrollTop({
          blockOffsetTopBefore,
          blockOffsetTopAfter,
          scrollTopBefore: scrollTop,
        });
        anchorOffsetTop = blockOffsetTopAfter;
        expect(Math.abs(onScreenPosition() - initialOnScreen)).toBeLessThanOrEqual(1);
      }
    }

    // 10 standalone total-dashboard-style refresh corrections, each nudging
    // the anchor block by a different small amount; cumulative drift from
    // the original on-screen position must never exceed 1px after each one.
    for (let i = 0; i < 10; i += 1) {
      const nudge = i % 2 === 0 ? 1 : -1;
      const blockOffsetTopBefore = anchorOffsetTop;
      const blockOffsetTopAfter = anchorOffsetTop + nudge;
      scrollTop = computeBlockAnchorScrollTop({
        blockOffsetTopBefore,
        blockOffsetTopAfter,
        scrollTopBefore: scrollTop,
      });
      anchorOffsetTop = blockOffsetTopAfter;
      expect(Math.abs(onScreenPosition() - initialOnScreen)).toBeLessThanOrEqual(1);
    }
  });
});
