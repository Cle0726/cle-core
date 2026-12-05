import { describe, expect, it } from "vitest";
import { isTextFullyShown, tooltipPosition, type NodeOverflowMetrics } from "./geometry.js";

const viewport = { width: 800, height: 600 };

describe("tooltipPosition", () => {
  it("places the tooltip below the anchor when there is room", () => {
    const rect = { left: 100, top: 50, bottom: 70 };
    const size = { width: 120, height: 30 };
    expect(tooltipPosition(rect, size, viewport)).toEqual({ left: 100, top: 76 });
  });

  it("flips above the anchor when there is no room below", () => {
    const rect = { left: 100, top: 560, bottom: 580 };
    const size = { width: 120, height: 30 };
    // below = 586, below+size.height=616 > viewport.height-8=592 -> flip above
    expect(tooltipPosition(rect, size, viewport)).toEqual({ left: 100, top: 524 });
  });

  it("clamps the left edge to 8px minimum", () => {
    const rect = { left: -50, top: 50, bottom: 70 };
    const size = { width: 120, height: 30 };
    expect(tooltipPosition(rect, size, viewport).left).toBe(8);
  });

  it("clamps the left edge so the tooltip doesn't overflow the right viewport edge", () => {
    const rect = { left: 750, top: 50, bottom: 70 };
    const size = { width: 120, height: 30 };
    // viewport.width - size.width - 8 = 800-120-8 = 672
    expect(tooltipPosition(rect, size, viewport).left).toBe(672);
  });

  it("clamps the top edge to 8px minimum even when flipping above goes negative", () => {
    const rect = { left: 100, top: 10, bottom: 20 };
    const size = { width: 120, height: 600 };
    // below=26, below+height=626>592 -> flips; flip top = rect.top-height-6 = 10-600-6 = -596 -> clamp to 8
    expect(tooltipPosition(rect, size, viewport).top).toBe(8);
  });

  it("clamps the top edge to the bottom viewport bound when below would overflow", () => {
    const rect = { left: 100, top: 590, bottom: 595 };
    const size = { width: 120, height: 30 };
    // below=601, below+height=631>592 -> flip above: rect.top-height-6=590-30-6=554, within bounds
    expect(tooltipPosition(rect, size, viewport).top).toBe(554);
  });
});

const shownNode = (overrides: Partial<NodeOverflowMetrics> = {}): NodeOverflowMetrics => ({
  scrollWidth: 100,
  clientWidth: 100,
  scrollHeight: 20,
  clientHeight: 20,
  overflowY: "visible",
  ...overrides,
});

describe("isTextFullyShown", () => {
  it("is false when the tooltip text is empty/whitespace-only", () => {
    expect(isTextFullyShown("", "anything", [])).toBe(false);
    expect(isTextFullyShown("   ", "anything", [])).toBe(false);
  });

  it("is false when the containing text does not include the wanted text", () => {
    expect(isTextFullyShown("Hello", "Goodbye", [shownNode()])).toBe(false);
  });

  it("collapses whitespace in the containing text before comparing", () => {
    expect(isTextFullyShown("Hello World", "Hello   \n  World", [shownNode()])).toBe(true);
  });

  it("is true when the text is present and no candidate node is truncated", () => {
    expect(isTextFullyShown("Hello", "Hello there", [shownNode(), shownNode()])).toBe(true);
  });

  it("is false when any candidate node is width-truncated", () => {
    const truncated = shownNode({ scrollWidth: 150, clientWidth: 100 });
    expect(isTextFullyShown("Hello", "Hello there", [shownNode(), truncated])).toBe(false);
  });

  it("is false when a node is height-truncated and overflow-y is not visible", () => {
    const truncated = shownNode({ scrollHeight: 50, clientHeight: 20, overflowY: "hidden" });
    expect(isTextFullyShown("Hello", "Hello there", [truncated])).toBe(false);
  });

  it("ignores height overflow when overflow-y is visible (matches the && precedence)", () => {
    const tallButVisible = shownNode({ scrollHeight: 50, clientHeight: 20, overflowY: "visible" });
    expect(isTextFullyShown("Hello", "Hello there", [tallButVisible])).toBe(true);
  });

  it("tolerates up to 1px of overflow before calling it truncated", () => {
    const almost = shownNode({ scrollWidth: 101, clientWidth: 100 });
    expect(isTextFullyShown("Hello", "Hello there", [almost])).toBe(true);
    const over = shownNode({ scrollWidth: 102, clientWidth: 100 });
    expect(isTextFullyShown("Hello", "Hello there", [over])).toBe(false);
  });

  it("is true with no candidate nodes at all, as long as the containing text matches", () => {
    expect(isTextFullyShown("Hello", "Hello there", [])).toBe(true);
  });
});
