// K6 laser-pointer ink: the pure trail / evaporation / stroke / key decisions
// ported from laolao-laser-pointer.js, checked against the injection's numbers.
import { describe, expect, it } from "vitest";
import { LASER_COLOR_PRESETS, LASER_DEFAULTS, type LaserSettings } from "../laser-settings.ts";
import {
  LASER_TOOL_ORDER,
  LASER_TOOLS,
  applyWheel,
  evaporation,
  inkCaps,
  inkCursorRadius,
  inkStrokeStyle,
  isLaserTool,
  laserPalette,
  laserSegment,
  pushStrokePoint,
  pushTrailPoint,
  resolveLaserKey,
  rippleShape,
  rippleStep,
  toolbarProximity,
  trimTrail,
  type TrailPoint,
} from "./laser-ink.ts";

const fresh = (): LaserSettings => ({ ...LASER_DEFAULTS });
const rose = LASER_COLOR_PRESETS[0];

describe("tools", () => {
  it("lists the first-half tools in injection order with the injection's labels", () => {
    expect(LASER_TOOL_ORDER).toEqual(["laser", "pen", "hl"]);
    expect(LASER_TOOL_ORDER.map((id) => LASER_TOOLS[id].label)).toEqual([
      "激光笔",
      "画笔",
      "荧光笔",
    ]);
    expect(isLaserTool("pen")).toBe(true);
    expect(isLaserTool("spot")).toBe(false);
    expect(isLaserTool("toString")).toBe(false);
  });
});

describe("trail", () => {
  it("trims samples older than the trail window", () => {
    const pts: TrailPoint[] = [
      { x: 0, y: 0, t: 0 },
      { x: 5, y: 0, t: 100 },
      { x: 9, y: 0, t: 900 },
    ];
    expect(trimTrail(pts, 1000, 500)).toBe(2);
    expect(pts).toEqual([{ x: 9, y: 0, t: 900 }]);
    expect(trimTrail(pts, 1000, 500)).toBe(0);
  });

  it("skips sub-1.5px jitter and keeps only the newest `cap` samples", () => {
    const pts: TrailPoint[] = [];
    expect(pushTrailPoint(pts, 10, 10, 1, 3)).toBe(true);
    expect(pushTrailPoint(pts, 11, 10.5, 2, 3)).toBe(false);
    for (let i = 1; i <= 4; i++) {
      pushTrailPoint(pts, 10 + i * 2, 10, 2 + i, 3);
    }
    expect(pts.map((p) => p.x)).toEqual([14, 16, 18]);

    const ink = [{ x: 0, y: 0 }];
    expect(pushStrokePoint(ink, 1, 1, 10)).toBe(false);
    expect(pushStrokePoint(ink, 2, 0, 10)).toBe(true);
    expect(pushStrokePoint(ink, 4, 0, 2)).toBe(true);
    expect(ink).toEqual([
      { x: 2, y: 0 },
      { x: 4, y: 0 },
    ]);
  });

  it("scales both caps by 进阶调节 ink.scale", () => {
    expect(inkCaps(1)).toEqual({ points: 480, strokePoints: 1200 });
    expect(inkCaps(0.5)).toEqual({ points: 240, strokePoints: 600 });
  });

  it("rests until idle, then evaporates as one group over 600ms while rising 5px", () => {
    expect(evaporation(1000, 1300, false)).toEqual({ fadeT: 0, groupFade: 1, rise: 0 });
    const half = evaporation(1600, 1300, false);
    expect(half.fadeT).toBeCloseTo(0.5);
    expect(half.groupFade).toBeCloseTo(0.125);
    expect(half.rise).toBeCloseTo(2.5);
    expect(evaporation(5000, 1300, false)).toEqual({ fadeT: 1, groupFade: 0, rise: 5 });
    expect(evaporation(5000, 1300, true).rise).toBe(0);
  });
});

describe("laserSegment", () => {
  it("is white-hot and full width when young, cooling into the preset as it ages", () => {
    expect(laserSegment(rose, 0, 1, 0.85, 1.7, 1, false)).toEqual({
      rgb: rose.core,
      alpha: 0.85,
      width: 1.7,
    });
    const old = laserSegment(rose, 0.7, 1, 0.85, 1.7, 1, false);
    expect(old?.rgb).toEqual(rose.hot);
    expect(old?.width).toBeCloseTo(1.7 * (0.4 + 0.6 * 0.3));
    expect(laserSegment(rose, 0.5, 1, 0.1, 3.4, 2, true)?.rgb).toEqual(rose.pink);
  });

  it("drops segments that are too faint and never goes under half a pixel", () => {
    expect(laserSegment(rose, 0.99, 1, 0.85, 1.7, 1, false)).toBeNull();
    expect(laserSegment(rose, 0, 0.01, 0.85, 1.7, 1, false)).toBeNull();
    expect(laserSegment(rose, 0.9, 1, 0.85, 0.6, 0.5, false)?.width).toBe(0.5);
  });
});

describe("ink", () => {
  it("pen is the preset pink at .92, highlighter the hot tone at the chosen strength", () => {
    expect(inkStrokeStyle(rose, "pen", 0.32)).toBe("rgba(224,64,127,0.92)");
    expect(inkStrokeStyle(rose, "hl", 0.32)).toBe("rgba(240,103,168,0.32)");
    expect(laserPalette({ color: 2 }).name).toBe("鸢尾紫");
    expect(laserPalette({ color: 9 }).name).toBe("玫粉");
  });

  it("sizes the ring cursor to the stroke, at least 2.5px", () => {
    expect(inkCursorRadius("pen", fresh())).toBe(2.5);
    expect(inkCursorRadius("hl", fresh())).toBe(9);
  });

  it("ripples step faster under reduced motion and expand from 5px to 41px", () => {
    expect(rippleStep(false)).toBe(0.06);
    expect(rippleStep(true)).toBe(0.16);
    expect(rippleShape(0)).toEqual({ radius: 5, ringAlpha: 0.7, dotAlpha: 0.6 });
    const late = rippleShape(0.5);
    expect(late.radius).toBeCloseTo(5 + (1 - 0.0625) * 36);
    expect(late.dotAlpha).toBe(0);
  });
});

describe("resolveLaserKey", () => {
  it("maps Escape, Cmd/Ctrl+Z, Shift redo, digits and C like the injection", () => {
    expect(resolveLaserKey({ key: "Escape" })).toEqual({ type: "exit" });
    expect(resolveLaserKey({ key: "z", metaKey: true })).toEqual({
      type: "undo",
      preventDefault: true,
    });
    expect(resolveLaserKey({ key: "Z", ctrlKey: true, shiftKey: true })).toEqual({
      type: "redo",
      preventDefault: true,
    });
    expect(resolveLaserKey({ key: "1" })).toEqual({ type: "tool", tool: "laser" });
    expect(resolveLaserKey({ key: "3" })).toEqual({ type: "tool", tool: "hl" });
    expect(resolveLaserKey({ key: "c" })).toEqual({ type: "clear" });
    expect(resolveLaserKey({ key: "C", shiftKey: true })).toEqual({ type: "clear" });
  });

  it("ignores second-half digits, other modifiers and non-character keys", () => {
    expect(resolveLaserKey({ key: "4" })).toBeNull();
    expect(resolveLaserKey({ key: "5" })).toBeNull();
    expect(resolveLaserKey({ key: "1", altKey: true })).toBeNull();
    expect(resolveLaserKey({ key: "c", ctrlKey: true })).toBeNull();
    expect(resolveLaserKey({ key: "z", metaKey: true, altKey: true })).toBeNull();
    expect(resolveLaserKey({ key: "Clear" })).toBeNull();
  });
});

describe("applyWheel", () => {
  it("wheel up thickens, wheel down thins, clamped to each tool's range", () => {
    const s = fresh();
    expect(applyWheel(s, "laser", -1)).toBe("width");
    expect(s.width).toBeCloseTo(1.1);
    expect(applyWheel(s, "pen", 1)).toBe("penWidth");
    expect(s.penWidth).toBe(2);
    s.hlWidth = 31;
    applyWheel(s, "hl", -1);
    expect(s.hlWidth).toBe(32);
    s.width = 0.5;
    applyWheel(s, "laser", 1);
    expect(s.width).toBe(0.5);
  });
});

describe("toolbarProximity", () => {
  it("shows near the left edge, hides past 220px and keeps state in between", () => {
    expect(toolbarProximity(55)).toBe("show");
    expect(toolbarProximity(56)).toBe("keep");
    expect(toolbarProximity(220)).toBe("keep");
    expect(toolbarProximity(221)).toBe("hide");
  });
});
