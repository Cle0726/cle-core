/* @vitest-environment jsdom */

// K6-15 selection-actions: TDD contract for pure selection filtering and
// viewport placement migrated from laolao-selection-actions.js (136 lines).
import { describe, expect, it } from "vitest";
import {
  clampSelectionPosition,
  isSelectionTextAllowed,
  isSelectionWithinBounds,
  orderActions,
  resolveSelectionAnchor,
  type ActionRegistration,
  type ViewportRect,
} from "./selection-actions-helpers.ts";

const viewport: ViewportRect = { left: 0, top: 0, width: 1000, height: 800 };

describe("isSelectionTextAllowed", () => {
  it("accepts non-empty text within the injection's 1M char cap", () => {
    expect(isSelectionTextAllowed("hello")).toBe(true);
    expect(isSelectionTextAllowed("a".repeat(1_000_000))).toBe(true);
  });

  it("rejects empty, whitespace-only and over-limit text", () => {
    expect(isSelectionTextAllowed("")).toBe(false);
    expect(isSelectionTextAllowed("   \n ")).toBe(false);
    expect(isSelectionTextAllowed("a".repeat(1_000_001))).toBe(false);
  });
});

describe("isSelectionWithinBounds", () => {
  it("keeps only rects with positive size inside both viewport and thread", () => {
    const thread = { left: 100, top: 100, width: 600, height: 500 };
    const rects = [
      { left: 150, top: 150, right: 250, bottom: 180, width: 100, height: 30 },
      { left: 50, top: 150, right: 120, bottom: 180, width: 70, height: 30 },
      { left: 150, top: 50, right: 250, bottom: 90, width: 100, height: 40 },
      { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 },
    ];
    expect(isSelectionWithinBounds(rects[0], viewport, thread)).toBe(true);
    expect(isSelectionWithinBounds(rects[1], viewport, thread)).toBe(true);
    expect(isSelectionWithinBounds(rects[2], viewport, thread)).toBe(false);
    expect(isSelectionWithinBounds(rects[3], viewport, thread)).toBe(false);
  });
});

describe("SELECTION_GAP and clampSelectionPosition", () => {
  it("places the toolbar above the focus line with an 8px gap", () => {
    expect(
      clampSelectionPosition({ left: 500, top: 300, bottom: 320 }, viewport, {
        width: 200,
        height: 40,
      }),
    ).toEqual({ left: 500, top: 252 });
  });

  it("flips below when there is not enough room above", () => {
    expect(
      clampSelectionPosition({ left: 500, top: 20, bottom: 40 }, viewport, {
        width: 200,
        height: 40,
      }).top,
    ).toBe(48);
  });

  it("clamps horizontally and vertically into the viewport with the gap", () => {
    const farRight = clampSelectionPosition({ left: 990, top: 300, bottom: 320 }, viewport, {
      width: 200,
      height: 40,
    });
    expect(farRight.left).toBe(792);
    const bottom = clampSelectionPosition({ left: 500, top: 790, bottom: 795 }, viewport, {
      width: 200,
      height: 40,
    });
    expect(bottom.top).toBe(742);
  });
});

describe("resolveSelectionAnchor", () => {
  const rects = [
    { left: 100, top: 200, right: 300, bottom: 220, width: 200, height: 20 },
    { left: 100, top: 220, right: 250, bottom: 240, width: 150, height: 20 },
  ];

  it("uses the right-click point when it is inside the selection", () => {
    const anchor = resolveSelectionAnchor(rects, true, { x: 180, y: 230, text: "hello" }, "hello");
    expect(anchor).toEqual({ left: 180, top: 230, bottom: 230 });
  });

  it("ignores a stale point from a different selection text", () => {
    const anchor = resolveSelectionAnchor(
      rects,
      true,
      { x: 180, y: 230, text: "old text" },
      "hello",
    );
    expect(anchor).not.toEqual({ left: 180, top: 230, bottom: 230 });
  });

  it("uses the focus line (last rect) for forward selections", () => {
    const anchor = resolveSelectionAnchor(rects, true, null, "hello");
    expect(anchor).toEqual({ left: 100, top: 200, bottom: 240 });
  });

  it("uses the first rect for backward selections", () => {
    const anchor = resolveSelectionAnchor(rects, false, null, "hello");
    expect(anchor).toEqual({ left: 100, top: 200, bottom: 240 });
  });
});

describe("orderActions", () => {
  const action = (id: string, order: number): ActionRegistration => ({
    id,
    order,
    when: () => true,
    create: () => document.createElement("button"),
    run: () => {},
  });

  it("keeps only applicable actions sorted by order", () => {
    const actions = [
      action("ask", 2),
      action("note", 1),
      action("vocab", 0),
      { ...action("hidden", 5), when: () => false },
    ];
    expect(
      orderActions(actions, { text: "x", library: null, desk: false }).map((a) => a.id),
    ).toEqual(["vocab", "note", "ask"]);
  });
});
