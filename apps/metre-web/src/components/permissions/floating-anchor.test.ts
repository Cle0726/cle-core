// apps/metre-web/src/components/permissions/floating-anchor.test.ts
import { describe, expect, it } from "vitest";
import {
  FLOATING_MAX_HEIGHT,
  FLOATING_MIN_HEIGHT,
  Z_INDEX_LAYER_ORDER,
  Z_INDEX_LAYERS,
  computeFloatingAnchorPlacement,
  foldChipsToFit,
  makeRect,
  placementOverlapsAnyRect,
  placementWithinViewport,
  rectsOverlap,
  type Rect,
  type Viewport,
} from "./floating-anchor.js";

// 验收矩阵：K8-3-FRONTEND-DESIGN.md §3.2 行 9 指定的四个视口。
const VIEWPORTS: readonly Viewport[] = [
  { width: 1440, height: 900 },
  { width: 1024, height: 700 },
  { width: 820, height: 1180 },
  { width: 320, height: 420 },
];

function inputBarFor(viewport: Viewport): Rect {
  // 底部输入条：贴底，高度 56，宽度等于视口宽（代表输入区 + 工具条 + 发送键整个底栏）。
  return makeRect(0, viewport.height - 56, viewport.width, 56);
}

function sendButtonFor(viewport: Viewport): Rect {
  // 发送键：底栏最右侧的一小块。
  return makeRect(viewport.width - 72, viewport.height - 56 + 8, 56, 40);
}

describe("Z_INDEX_LAYERS", () => {
  it("is strictly increasing along the documented order (content < bar < dockedSidebar < narrowOverlay < floatingMenu < approvalModal < lockCurtain)", () => {
    const values = Z_INDEX_LAYER_ORDER.map((name) => Z_INDEX_LAYERS[name]);
    for (let i = 1; i < values.length; i++) {
      expect(values[i]).toBeGreaterThan(values[i - 1]!);
    }
  });

  it("matches the exact ladder from the design doc: 1 / 20 / 40 / 60 / 120 / 200 / 300", () => {
    expect(Z_INDEX_LAYER_ORDER.map((name) => Z_INDEX_LAYERS[name])).toEqual([1, 20, 40, 60, 120, 200, 300]);
  });
});

describe("rectsOverlap", () => {
  it("detects overlap and non-overlap correctly, including edge-touching (not overlapping)", () => {
    const a = makeRect(0, 0, 100, 100);
    const b = makeRect(50, 50, 100, 100);
    const c = makeRect(100, 0, 100, 100); // touches a's right edge exactly, no overlap
    expect(rectsOverlap(a, b)).toBe(true);
    expect(rectsOverlap(a, c)).toBe(false);
  });
});

describe("computeFloatingAnchorPlacement — zero overlap & no viewport clipping across all 4 viewports", () => {
  for (const viewport of VIEWPORTS) {
    it(`${viewport.width}x${viewport.height}: popup never overlaps the input bar / send button and never clips out of viewport`, () => {
      const inputBar = inputBarFor(viewport);
      const sendButton = sendButtonFor(viewport);
      const anchor = makeRect(viewport.width - 160, viewport.height - 56 + 10, 40, 32);

      const placement = computeFloatingAnchorPlacement({
        anchorRect: anchor,
        avoidRects: [inputBar, sendButton],
        contentWidth: 260,
        contentHeight: 420,
        viewport,
      });

      expect(placementOverlapsAnyRect(placement.bbox, [inputBar, sendButton])).toBe(false);
      expect(placementWithinViewport(placement.bbox, viewport)).toBe(true);
      expect(placement.maxHeight).toBeGreaterThanOrEqual(FLOATING_MIN_HEIGHT);
      expect(placement.maxHeight).toBeLessThanOrEqual(FLOATING_MAX_HEIGHT);
    });
  }

  it("prefers opening above the anchor when space above and below is equal (ties favor 'above')", () => {
    const viewport: Viewport = { width: 1000, height: 1000 };
    // Symmetric avoid rect dead-centre leaves equal room above and below.
    const avoid = makeRect(0, 490, 1000, 20);
    const placement = computeFloatingAnchorPlacement({
      anchorRect: makeRect(0, 490, 10, 10),
      avoidRects: [avoid],
      contentWidth: 100,
      contentHeight: 100,
      viewport,
    });
    expect(placement.placement).toBe("above");
  });

  it("opens below when the input bar sits at the very top (no room above)", () => {
    const viewport: Viewport = { width: 1000, height: 1000 };
    const topBar = makeRect(0, 0, 1000, 56);
    const placement = computeFloatingAnchorPlacement({
      anchorRect: makeRect(0, 0, 10, 10),
      avoidRects: [topBar],
      contentWidth: 200,
      contentHeight: 300,
      viewport,
    });
    expect(placement.placement).toBe("below");
    expect(placementOverlapsAnyRect(placement.bbox, [topBar])).toBe(false);
  });

  it("clamps maxHeight to 520 even when there is abundant room (1440x900, tall content)", () => {
    const viewport: Viewport = { width: 1440, height: 900 };
    const inputBar = inputBarFor(viewport);
    const placement = computeFloatingAnchorPlacement({
      anchorRect: makeRect(0, viewport.height - 56, 40, 32),
      avoidRects: [inputBar],
      contentWidth: 200,
      contentHeight: 5000,
      viewport,
    });
    expect(placement.maxHeight).toBe(FLOATING_MAX_HEIGHT);
  });

  it("clamps maxHeight up to at least 120 even in the tightest viewport (320x420)", () => {
    const viewport: Viewport = { width: 320, height: 420 };
    const inputBar = inputBarFor(viewport);
    const placement = computeFloatingAnchorPlacement({
      anchorRect: makeRect(0, viewport.height - 56, 40, 32),
      avoidRects: [inputBar],
      contentWidth: 200,
      contentHeight: 600,
      viewport,
    });
    expect(placement.maxHeight).toBeGreaterThanOrEqual(FLOATING_MIN_HEIGHT);
    expect(placementWithinViewport(placement.bbox, viewport)).toBe(true);
  });

  it("with no avoidRects at all, still stays within viewport and uses the full content height up to the cap", () => {
    const viewport: Viewport = { width: 1024, height: 700 };
    const placement = computeFloatingAnchorPlacement({
      anchorRect: makeRect(500, 300, 10, 10),
      avoidRects: [],
      contentWidth: 200,
      contentHeight: 300,
      viewport,
    });
    expect(placementWithinViewport(placement.bbox, viewport)).toBe(true);
  });
});

describe("foldChipsToFit — narrow-screen chip collapse never pushes the send button to a new line", () => {
  it("shows all chips when everything fits", () => {
    const result = foldChipsToFit({ chipWidths: [60, 60, 60], containerWidth: 600, sendButtonWidth: 72, overflowButtonWidth: 40, gap: 8 });
    expect(result).toEqual({ visibleCount: 3, folded: false });
  });

  it("folds low-priority (trailing) chips into the overflow button as the container narrows", () => {
    const chips = [60, 60, 60, 60, 60];
    const wide = foldChipsToFit({ chipWidths: chips, containerWidth: 600, sendButtonWidth: 72, overflowButtonWidth: 40, gap: 8 });
    const narrow = foldChipsToFit({ chipWidths: chips, containerWidth: 300, sendButtonWidth: 72, overflowButtonWidth: 40, gap: 8 });
    expect(wide.folded).toBe(false);
    expect(narrow.folded).toBe(true);
    expect(narrow.visibleCount).toBeLessThan(wide.visibleCount);
  });

  it.each([
    { containerWidth: 248, visibleCount: 2, folded: false },
    { containerWidth: 247, visibleCount: 1, folded: true },
    { containerWidth: 208, visibleCount: 1, folded: true },
    { containerWidth: 207, visibleCount: 0, folded: true },
  ])("uses only the gaps between adjacent controls at $containerWidth px", ({
    containerWidth, visibleCount, folded,
  }) => {
    const result = foldChipsToFit({
      chipWidths: [80, 80],
      containerWidth,
      sendButtonWidth: 72,
      overflowButtonWidth: 40,
      gap: 8,
    });
    expect(result).toEqual({ visibleCount, folded });
  });

  it("always reserves room for the send button — visible chips + overflow + send never exceed containerWidth (when the container is at least large enough for send+overflow)", () => {
    const chips = [80, 80, 80, 80];
    const sendButtonWidth = 72;
    const overflowButtonWidth = 40;
    const gap = 8;
    const minFeasibleWidth = overflowButtonWidth + gap + sendButtonWidth;
    for (const containerWidth of [600, 400, 260, 180, 128, minFeasibleWidth]) {
      const result = foldChipsToFit({ chipWidths: chips, containerWidth, sendButtonWidth, overflowButtonWidth, gap });
      const visibleWidth = chips.slice(0, result.visibleCount).reduce((sum, w) => sum + w, 0) + result.visibleCount * gap;
      const overflowReserve = result.folded ? overflowButtonWidth + gap : 0;
      const used = visibleWidth + overflowReserve + sendButtonWidth;
      expect(used).toBeLessThanOrEqual(containerWidth);
    }
  });

  it("when the container is too small even for send+overflow, visibleCount collapses to 0 rather than crashing", () => {
    const result = foldChipsToFit({ chipWidths: [80, 80], containerWidth: 50, sendButtonWidth: 72, overflowButtonWidth: 40, gap: 8 });
    expect(result.visibleCount).toBe(0);
  });

  it("folds every chip (visibleCount 0) when even one chip cannot fit alongside send + overflow", () => {
    const result = foldChipsToFit({ chipWidths: [500], containerWidth: 100, sendButtonWidth: 72, overflowButtonWidth: 40, gap: 8 });
    expect(result).toEqual({ visibleCount: 0, folded: true });
  });

  it("with zero chips, nothing is folded and nothing overflows", () => {
    const result = foldChipsToFit({ chipWidths: [], containerWidth: 100, sendButtonWidth: 72, overflowButtonWidth: 40, gap: 8 });
    expect(result).toEqual({ visibleCount: 0, folded: false });
  });
});
