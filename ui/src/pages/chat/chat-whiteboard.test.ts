// Control UI tests cover the pure chat-whiteboard helpers (K6-13).
// Migrated from super-pinkie ui/injections/laolao-whiteboard.js: item
// geometry, ink-path smoothing, view zoom/fit math, text wrapping, id
// generation, the gateway-key allow-list, the rev-based pull/merge
// reconciliation, render stacking order, the keyboard-shortcut hint string,
// and the PNG export filename.
import { describe, expect, it } from "vitest";
import {
  clampWhiteboardWindowBounds,
  clampWhiteboardZoom,
  defaultFloatingWhiteboardBounds,
  describeWhiteboardHint,
  fitWhiteboardView,
  formatWhiteboardExportFilename,
  generateWhiteboardId,
  isValidWhiteboardInkColor,
  parseWhiteboardView,
  parseWhiteboardWindowPreference,
  reconcileWhiteboardItem,
  resizeWhiteboardWindowBounds,
  roundToTenth,
  sortWhiteboardItemsForRender,
  whiteboardBbox,
  whiteboardBounds,
  whiteboardCentre,
  whiteboardEdgePoint,
  whiteboardInkPath,
  whiteboardKeyAllowed,
  WHITEBOARD_MAX_ZOOM,
  WHITEBOARD_MIN_ZOOM,
  WHITEBOARD_NOTE_COLORS,
  WHITEBOARD_TOOLS,
  WHITEBOARD_WINDOW_MIN_HEIGHT,
  WHITEBOARD_WINDOW_MIN_WIDTH,
  wrapWhiteboardText,
  type WhiteboardBoxItem,
  type WhiteboardInkItem,
  type WhiteboardItem,
  type WhiteboardLinkItem,
  type WhiteboardNoteItem,
} from "./chat-whiteboard.ts";

const note = (overrides: Partial<WhiteboardNoteItem> = {}): WhiteboardNoteItem => ({
  id: "n00001",
  kind: "note",
  rev: 1,
  x: 10,
  y: 20,
  w: 160,
  h: 120,
  text: "想法",
  color: "sun",
  ...overrides,
});

const box = (overrides: Partial<WhiteboardBoxItem> = {}): WhiteboardBoxItem => ({
  id: "b00001",
  kind: "box",
  rev: 1,
  x: 0,
  y: 0,
  w: 100,
  h: 50,
  label: "分组",
  ...overrides,
});

const ink = (overrides: Partial<WhiteboardInkItem> = {}): WhiteboardInkItem => ({
  id: "i00001",
  kind: "ink",
  rev: 1,
  points: [
    [1, 2],
    [3.04, 4.06],
    [5, 1],
  ],
  ...overrides,
});

const link = (overrides: Partial<WhiteboardLinkItem> = {}): WhiteboardLinkItem => ({
  id: "l00001",
  kind: "link",
  rev: 1,
  from: "n00001",
  to: "b00001",
  ...overrides,
});

describe("whiteboardBbox", () => {
  it("passes note/box rect fields through unchanged", () => {
    expect(whiteboardBbox(note({ x: 10, y: 20, w: 160, h: 120 }))).toEqual({
      x: 10,
      y: 20,
      w: 160,
      h: 120,
    });
    expect(whiteboardBbox(box({ x: 0, y: 0, w: 100, h: 50 }))).toEqual({
      x: 0,
      y: 0,
      w: 100,
      h: 50,
    });
  });

  it("derives an ink bbox from the min/max of its points", () => {
    expect(
      whiteboardBbox(
        ink({
          points: [
            [1, 2],
            [3, 4],
            [5, 1],
          ],
        }),
      ),
    ).toEqual({ x: 1, y: 1, w: 4, h: 3 });
  });

  it("returns null for links, which have no rectangle of their own", () => {
    expect(whiteboardBbox(link())).toBeNull();
  });
});

describe("whiteboardCentre", () => {
  it("is the midpoint of the box", () => {
    expect(whiteboardCentre({ x: 10, y: 20, w: 100, h: 50 })).toEqual([60, 45]);
  });
});

describe("whiteboardEdgePoint", () => {
  it("projects from centre toward the target, stopping 6px outside the edge", () => {
    const [x, y] = whiteboardEdgePoint({ x: 0, y: 0, w: 100, h: 50 }, 200, 25);
    expect(x).toBeCloseTo(106, 5);
    expect(y).toBeCloseTo(25, 5);
  });

  it("returns the centre itself when the target is the centre", () => {
    expect(whiteboardEdgePoint({ x: 0, y: 0, w: 100, h: 50 }, 50, 25)).toEqual([50, 25]);
  });
});

describe("whiteboardBounds", () => {
  it("returns null for an empty board", () => {
    expect(whiteboardBounds([])).toBeNull();
  });

  it("returns null when only links are present", () => {
    expect(whiteboardBounds([link()])).toBeNull();
  });

  it("unions the bounding boxes of every non-link item", () => {
    const items: WhiteboardItem[] = [
      note({ x: 0, y: 0, w: 100, h: 100 }),
      box({ x: 200, y: 50, w: 50, h: 50 }),
      link(),
    ];
    expect(whiteboardBounds(items)).toEqual({ x: 0, y: 0, w: 250, h: 100 });
  });
});

describe("roundToTenth", () => {
  it("rounds to one decimal place, matching the server-side cleanItem rounding", () => {
    expect(roundToTenth(3.04)).toBe(3);
    expect(roundToTenth(4.06)).toBe(4.1);
  });
});

describe("whiteboardInkPath", () => {
  it("keeps geometric corners sharp while smoothing freehand strokes", () => {
    const points: Array<[number, number]> = [
      [0, 0],
      [100, 0],
      [100, 80],
      [0, 0],
    ];
    expect(whiteboardInkPath(points, true)).toBe("M0 0L100 0L100 80L0 0");
    expect(whiteboardInkPath(points)).toContain("Q");
  });
  it("draws a straight segment for two points", () => {
    expect(
      whiteboardInkPath([
        [0, 0],
        [10, 10],
      ]),
    ).toBe("M0 0L10 10");
  });

  it("draws quadratic-smoothed midpoint segments for three or more points", () => {
    expect(
      whiteboardInkPath([
        [0, 0],
        [10, 0],
        [20, 0],
      ]),
    ).toBe("M0 0Q10 0 15 0L20 0");
  });
});

describe("zoom clamp and view math", () => {
  it("clamps zoom to [MIN, MAX]", () => {
    expect(clampWhiteboardZoom(0.01)).toBe(WHITEBOARD_MIN_ZOOM);
    expect(clampWhiteboardZoom(100)).toBe(WHITEBOARD_MAX_ZOOM);
    expect(clampWhiteboardZoom(1)).toBe(1);
  });

  it("fitWhiteboardView centres the bounds and clamps zoom to at most 1.5x", () => {
    expect(fitWhiteboardView({ x: 0, y: 0, w: 400, h: 300 }, 800, 600)).toEqual({
      x: 100,
      y: 75,
      z: 1.5,
    });
  });

  it("fitWhiteboardView resets to the default view when the board is empty", () => {
    expect(fitWhiteboardView(null, 800, 600)).toEqual({ x: 40, y: 40, z: 1 });
  });
});

describe("parseWhiteboardView", () => {
  it("falls back to the default view for missing or malformed storage", () => {
    expect(parseWhiteboardView(null)).toEqual({ x: 40, y: 40, z: 1 });
    expect(parseWhiteboardView("not json")).toEqual({ x: 40, y: 40, z: 1 });
    expect(parseWhiteboardView(JSON.stringify({ x: "a" }))).toEqual({ x: 40, y: 40, z: 1 });
  });

  it("restores a stored view and clamps a corrupted zoom", () => {
    expect(parseWhiteboardView(JSON.stringify({ x: 5, y: 6, z: 10 }))).toEqual({
      x: 5,
      y: 6,
      z: WHITEBOARD_MAX_ZOOM,
    });
  });
});

describe("whiteboardKeyAllowed", () => {
  it("allows thinking, learning, project, and metre session keys on the gateway host", () => {
    for (const key of [
      "agent:thinking:main",
      "agent:learning:main",
      "agent:project:main",
      "agent:metre:main",
      "agent:learning:dashboard:abc",
      "agent:project:dashboard:xyz",
      "agent:metre:dashboard:m1",
    ]) {
      expect(whiteboardKeyAllowed(key)).toBe(true);
    }
    for (const key of ["agent:main:main", "agent:unrestricted:main", "", "thinking"]) {
      expect(whiteboardKeyAllowed(key)).toBe(false);
    }
  });

  it("only allows 32-hex-char seat keys on the roundtable host", () => {
    expect(whiteboardKeyAllowed("ab".repeat(16), "roundtable")).toBe(true);
    expect(whiteboardKeyAllowed("agent:thinking:main", "roundtable")).toBe(false);
  });
});

describe("generateWhiteboardId", () => {
  it("prefixes the id with the kind's first letter", () => {
    expect(generateWhiteboardId("note", { now: () => 0, random: () => 0 })[0]).toBe("n");
    expect(generateWhiteboardId("box", { now: () => 0, random: () => 0 })[0]).toBe("b");
  });

  it("is deterministic for a given clock/random source and varies when they vary", () => {
    const a = generateWhiteboardId("ink", { now: () => 12345, random: () => 0.5 });
    const b = generateWhiteboardId("ink", { now: () => 12345, random: () => 0.5 });
    const c = generateWhiteboardId("ink", { now: () => 99999, random: () => 0.9 });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("works with the default Date.now/Math.random source", () => {
    expect(generateWhiteboardId("link")).toMatch(/^l[0-9a-z]+$/u);
  });
});

describe("wrapWhiteboardText", () => {
  const measureWidth = (s: string): number => s.length;

  it("breaks a paragraph once the measured width exceeds maxWidth", () => {
    expect(wrapWhiteboardText("abcdef", 3, 10, measureWidth)).toEqual(["abc", "def"]);
  });

  it("splits on explicit newlines into separate paragraphs", () => {
    expect(wrapWhiteboardText("ab\ncd", 10, 10, measureWidth)).toEqual(["ab", "cd"]);
  });

  it("truncates to maxLines and marks the cut with an ellipsis", () => {
    expect(wrapWhiteboardText("abcdef", 3, 1, measureWidth)).toEqual(["ab…"]);
  });

  it("replaces a whole emoji at a measured line break with the ellipsis", () => {
    expect(wrapWhiteboardText("a😀b", 3, 1, measureWidth)).toEqual(["a…"]);
  });

  it("replaces a whole supplementary Han character before a paragraph break", () => {
    expect(wrapWhiteboardText("ab\n字𠮷\n末", 10, 2, measureWidth)).toEqual(["ab", "字…"]);
  });
});

describe("sortWhiteboardItemsForRender", () => {
  it("orders box, ink, link, then note -- so links draw under their endpoints and notes stay on top", () => {
    const items: WhiteboardItem[] = [note(), link(), ink(), box()];
    expect(sortWhiteboardItemsForRender(items).map((entry) => entry.kind)).toEqual([
      "box",
      "ink",
      "link",
      "note",
    ]);
  });
});

describe("reconcileWhiteboardItem", () => {
  it("deletes a tombstoned item and clears selection only when it was selected", () => {
    const deleted = note({ deleted: true });
    expect(
      reconcileWhiteboardItem(deleted, { isGone: false, keepLocal: false, selectedId: "n00001" }),
    ).toEqual({ kind: "delete", clearSelection: true });
    expect(
      reconcileWhiteboardItem(deleted, { isGone: false, keepLocal: false, selectedId: "other" }),
    ).toEqual({ kind: "delete", clearSelection: false });
  });

  it("skips an item the local client already removed (gone set)", () => {
    expect(
      reconcileWhiteboardItem(note(), { isGone: true, keepLocal: false, selectedId: "" }),
    ).toEqual({ kind: "skip" });
  });

  it("keeps local fields but refreshes rev/by/updatedAt while an edit is pending", () => {
    const existing = note({ text: "本地输入中" });
    const incoming = note({ rev: 5, by: "pinkie", updatedAt: 999, text: "服务器的" });
    const action = reconcileWhiteboardItem(incoming, {
      existing,
      isGone: false,
      keepLocal: true,
      selectedId: "",
    });
    expect(action.kind).toBe("mergeLocal");
    if (action.kind === "mergeLocal") {
      expect((action.item as WhiteboardNoteItem).text).toBe("本地输入中");
      expect(action.item.rev).toBe(5);
      expect(action.item.by).toBe("pinkie");
      expect(action.item.updatedAt).toBe(999);
    }
  });

  it("otherwise replaces with the incoming item verbatim", () => {
    const incoming = note({ rev: 2 });
    expect(
      reconcileWhiteboardItem(incoming, { isGone: false, keepLocal: false, selectedId: "" }),
    ).toEqual({ kind: "replace", item: incoming });
  });
});

describe("describeWhiteboardHint", () => {
  it("shows the tool tip and the platform-appropriate zoom modifier", () => {
    expect(describeWhiteboardHint("select", false)).toBe(
      `${WHITEBOARD_TOOLS[0].tip} · Ctrl + 滚轮缩放`,
    );
    expect(describeWhiteboardHint("ink", true)).toBe(
      `${WHITEBOARD_TOOLS.find((t) => t.id === "ink")?.tip} · ⌘ + 滚轮缩放`,
    );
  });
});

describe("WHITEBOARD_NOTE_COLORS", () => {
  it("lists the five note colors in the order the swatch bar renders them", () => {
    expect(WHITEBOARD_NOTE_COLORS.map((c) => c.id)).toEqual([
      "sun",
      "mint",
      "sky",
      "rose",
      "paper",
    ]);
  });
});

describe("formatWhiteboardExportFilename", () => {
  it("zero-pads month/day/hour/minute into a sortable PNG filename", () => {
    expect(formatWhiteboardExportFilename(new Date(2026, 0, 5, 9, 3))).toBe(
      "白板-20260105-0903.png",
    );
  });
});

describe("whiteboard window resize & ink colors", () => {
  it("clamps floating window bounds and enforces min dimensions during resize", () => {
    const vp = { width: 1440, height: 900, topInset: 52 };
    const def = defaultFloatingWhiteboardBounds(vp);
    expect(def.w).toBeGreaterThanOrEqual(WHITEBOARD_WINDOW_MIN_WIDTH);
    expect(def.h).toBeGreaterThanOrEqual(WHITEBOARD_WINDOW_MIN_HEIGHT);
    expect(def.y).toBeGreaterThanOrEqual(52);
    expect(def.x + def.w).toBeLessThanOrEqual(1440);

    const shrunk = resizeWhiteboardWindowBounds(def, "se", -1000, -1000, vp);
    expect(shrunk.w).toBe(WHITEBOARD_WINDOW_MIN_WIDTH);
    expect(shrunk.h).toBe(WHITEBOARD_WINDOW_MIN_HEIGHT);

    const moved = clampWhiteboardWindowBounds({ x: -200, y: 0, w: 600, h: 450 }, vp);
    expect(moved.x).toBe(12);
    expect(moved.y).toBe(52);

    const parsed = parseWhiteboardWindowPreference(
      JSON.stringify({ floating: true, bounds: { x: 100, y: 80, w: 640, h: 480 } }),
    );
    expect(parsed).toEqual({ floating: true, bounds: { x: 100, y: 80, w: 640, h: 480 } });
    expect(parseWhiteboardWindowPreference("bad-json")).toBeNull();
  });

  it("validates named palette and hex ink colors", () => {
    expect(isValidWhiteboardInkColor("sky")).toBe(true);
    expect(isValidWhiteboardInkColor("pinkie")).toBe(true);
    expect(isValidWhiteboardInkColor("#e0508f")).toBe(true);
    expect(isValidWhiteboardInkColor("#abc")).toBe(true);
    expect(isValidWhiteboardInkColor("javascript:alert(1)")).toBe(false);
    expect(isValidWhiteboardInkColor("red")).toBe(false);
  });
});
