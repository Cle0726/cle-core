// K6 laser-pointer ink: the pure trail / evaporation / stroke / key decisions
// ported from laolao-laser-pointer.js, checked against the injection's numbers.
import { describe, expect, it } from "vitest";
import {
  LASER_COLOR_PRESETS,
  LASER_DEFAULTS,
  loadLaserSettings,
  type LaserSettings,
} from "../laser-settings.ts";
import {
  LASER_HINTS,
  LASER_SETTING_SECTIONS,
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
  laserSliderFill,
  magCrop,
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
  it("lists the five tools in injection order with the injection's labels", () => {
    expect(LASER_TOOL_ORDER).toEqual(["laser", "pen", "hl", "spot", "mag"]);
    expect(LASER_TOOL_ORDER.map((id) => LASER_TOOLS[id].label)).toEqual([
      "激光笔",
      "画笔",
      "荧光笔",
      "聚光灯",
      "放大镜",
    ]);
    expect(isLaserTool("pen")).toBe(true);
    expect(isLaserTool("spot")).toBe(true);
    expect(isLaserTool("zoom")).toBe(false);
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

  it("maps 4 / 5 to the spotlight / magnifier; ignores other digits, modifiers and named keys", () => {
    expect(resolveLaserKey({ key: "4" })).toEqual({ type: "tool", tool: "spot" });
    expect(resolveLaserKey({ key: "5" })).toEqual({ type: "tool", tool: "mag" });
    expect(resolveLaserKey({ key: "6" })).toBeNull();
    expect(resolveLaserKey({ key: "0" })).toBeNull();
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
    expect(applyWheel(s, "spot", -1)).toBe("spotRadius");
    expect(s.spotRadius).toBe(140);
    s.spotRadius = 65;
    applyWheel(s, "spot", 1);
    expect(s.spotRadius).toBe(60);
    expect(applyWheel(s, "mag", -1)).toBe("magZoom");
    expect(s.magZoom).toBeCloseTo(2.1);
    s.magZoom = 3;
    applyWheel(s, "mag", -1);
    expect(s.magZoom).toBe(3);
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

describe("magCrop", () => {
  it("takes the 2R/zoom slice of the capture around the pointer's screen position", () => {
    // Retina capture (2x) of a 1440x900 screen, pointer at the centre, 2x zoom.
    expect(
      magCrop({ width: 2880, height: 1800 }, { width: 1440, height: 900 }, { x: 720, y: 450 }, 2),
    ).toEqual({ sx: 1330, sy: 831.25, sw: 220, sh: 137.5 });
    expect(
      magCrop({ width: 1440, height: 900 }, { width: 1440, height: 900 }, { x: 0, y: 0 }, 3, 60),
    ).toEqual({ sx: -20, sy: -12.5, sw: 40, sh: 25 });
  });
});

describe("settings sliders", () => {
  const sliders = LASER_SETTING_SECTIONS.flatMap((section) => section.sliders);

  it("lists the injection's three sections and nine sliders with their ranges and steps", () => {
    expect(LASER_SETTING_SECTIONS.map((section) => section.title)).toEqual([
      "激光笔",
      "画笔 / 荧光笔",
      "聚光灯 / 放大镜",
    ]);
    expect(sliders.map((r) => [r.key, r.label, r.min, r.max, r.step])).toEqual([
      ["width", "粗细", 0.5, 2, 0.1],
      ["trail", "轨迹时长", 400, 6000, 100],
      ["glow", "辉光", 0, 2, 0.1],
      ["penWidth", "画笔粗细", 1, 8, 0.5],
      ["hlWidth", "荧光宽幅", 8, 32, 1],
      ["hlAlpha", "荧光浓度", 0.15, 0.6, 0.01],
      ["spotRadius", "光孔大小", 60, 300, 5],
      ["spotDim", "压暗程度", 0.3, 0.8, 0.05],
      ["magZoom", "放大倍率", 1.5, 3, 0.1],
    ]);
  });

  it("uses the same bounds as the stored-settings clamps", () => {
    for (const r of sliders) {
      expect(loadLaserSettings(() => JSON.stringify({ [r.key]: 1e9 }))[r.key]).toBe(r.max);
      expect(loadLaserSettings(() => JSON.stringify({ [r.key]: -1e9 }))[r.key]).toBe(r.min);
    }
  });

  it("formats readouts like the injection", () => {
    const fmt = Object.fromEntries(sliders.map((r) => [r.key, r.format]));
    expect(fmt.width(1)).toBe("1.0×");
    expect(fmt.trail(6000)).toBe("6.0s");
    expect(fmt.trail(400)).toBe("0.4s");
    expect(fmt.glow(0)).toBe("0.0×");
    expect(fmt.penWidth(2.5)).toBe("2.5px");
    expect(fmt.hlWidth(18)).toBe("18px");
    expect(fmt.hlAlpha(0.32)).toBe("32%");
    expect(fmt.spotRadius(130)).toBe("130px");
    expect(fmt.spotDim(0.55)).toBe("55%");
    expect(fmt.magZoom(2)).toBe("2.0×");
  });

  it("fills the track up to the current value", () => {
    expect(laserSliderFill(0.5, 0.5, 2)).toBe("0%");
    expect(laserSliderFill(2, 0.5, 2)).toBe("100%");
    expect(laserSliderFill(180, 60, 300)).toBe("50%");
  });
});

describe("hints", () => {
  it("keeps the injection's texts", () => {
    expect(LASER_TOOLS.spot.hint).toBe("聚光灯 · 讲哪里亮哪里 · ⇧滚轮调孔径");
    expect(LASER_TOOLS.mag.hint).toBe("放大镜 · 圆形放大区跟随光标 · ⇧滚轮调倍率");
    expect(LASER_HINTS).toEqual({
      on: "演示工具已开启 · 1-5 切换 · ⇧滚轮调粗细 · ⌘Z 撤销 · 左缘唤出工具条 · ESC 退出",
      magUnsupported: "当前环境不支持屏幕捕获，已切换到聚光灯",
      magEnded: "屏幕共享已结束，切换到聚光灯",
      magDenied: "未获得屏幕录制权限，已切换到聚光灯",
    });
  });
});
