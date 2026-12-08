/**
 * K6 laser-pointer ink: the pure parts of super-pinkie
 * `ui/injections/laolao-laser-pointer.js`, ported section by section (12-07
 * 19:29 ruling, first half): the self-consuming laser trail, the group
 * evaporation once idle, the per-segment cooling, the pen / highlighter stroke
 * colours, the click ripple, and the keyboard / Shift+wheel / edge-toolbar
 * decisions. Numbers are the injection's own.
 *
 * Second half: the spotlight and magnifier tools with their wheel steps, the
 * magnifier crop, the settings-panel sliders and the hint texts.
 *
 * No DOM reads/writes, no CSS, no window globals.
 */
import {
  LASER_COLOR_PRESETS,
  clampLaserNumber,
  type LaserColorPreset,
  type LaserSettings,
} from "../laser-settings.ts";

export type LaserTool = "laser" | "pen" | "hl" | "spot" | "mag";
export type InkKind = "pen" | "hl";

export type LaserToolSpec = {
  label: string;
  hint: string;
  icon: string;
};

/** Injection `TOOL_ORDER`: digit keys 1-5 follow it. */
export const LASER_TOOL_ORDER: readonly LaserTool[] = Object.freeze([
  "laser",
  "pen",
  "hl",
  "spot",
  "mag",
]);

/** Injection `TOOLS`, verbatim. */
export const LASER_TOOLS: Readonly<Record<LaserTool, LaserToolSpec>> = Object.freeze({
  laser: {
    label: "激光笔",
    hint: "激光笔 · 移动留下光迹 · 单击打出光圈",
    icon: '<path d="M13.2 10.8 5.6 18.4c-.5.5-.5 1.3 0 1.8.5.5 1.3.5 1.8 0l7.6-7.6"/><path d="M14.6 9.4c-1.2-1.2-3.1-1.2-4.2 0-.4.4-.3 1 .1 1.4l2.7 2.7c.4.4 1 .5 1.4.1 1.1-1.1 1.1-3 0-4.2Z" fill="currentColor" stroke="none"/><path d="M15.5 3.5v2.2M19.6 6.4l-1.6 1.6M20.5 10.5h-2.2M8.9 4.9l1.2 1.8"/><circle cx="16.4" cy="12.9" r="1.15" fill="currentColor" stroke="none"/>',
  },
  pen: {
    label: "画笔",
    hint: "画笔 · 按住拖动标注 · ⌘Z 撤销 · C 清屏",
    icon: '<path d="M4 20l1.2-4.2L16.5 4.5a2.1 2.1 0 0 1 3 3L8.2 18.8 4 20Z"/><path d="M14.5 6.5l3 3"/>',
  },
  hl: {
    label: "荧光笔",
    hint: "荧光笔 · 半透明宽笔触，不遮字",
    icon: '<path d="M5 15.5 13.5 7l3.5 3.5L8.5 19l-4.7 1.2 1.2-4.7Z"/><path d="M15 5.5l2-2 3.5 3.5-2 2"/>',
  },
  spot: {
    label: "聚光灯",
    hint: "聚光灯 · 讲哪里亮哪里 · ⇧滚轮调孔径",
    icon: '<circle cx="12" cy="12" r="5.5"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/>',
  },
  mag: {
    label: "放大镜",
    hint: "放大镜 · 圆形放大区跟随光标 · ⇧滚轮调倍率",
    icon: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.3 15.3 20 20"/><path d="M8.2 10.5h4.6M10.5 8.2v4.6"/>',
  },
});

/** Injection toolbar action icons (undo / redo / clear / close), verbatim. */
export const LASER_ACTION_ICONS = Object.freeze({
  undo: '<path d="M8 5 4 9l4 4"/><path d="M4 9h9a6 6 0 0 1 0 12h-2"/>',
  redo: '<path d="m16 5 4 4-4 4"/><path d="M20 9h-9a6 6 0 0 0 0 12h2"/>',
  clear: '<path d="M5 5l14 14M19 5 5 19"/>',
  close: '<path d="M12 3v8"/><path d="M6.5 6.2a8 8 0 1 0 11 0"/>',
});

/** Injection `svgWrap`. */
export function laserSvg(inner: string): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

export function isLaserTool(value: unknown): value is LaserTool {
  return typeof value === "string" && Object.hasOwn(LASER_TOOLS, value);
}

/** Evaporation duration once idle. */
export const LASER_FADE_MS = 600;
export const LASER_MAX_POINTS = 480;
export const LASER_MAX_STROKE_POINTS = 1200;
/** Sub-pixel jitter only pollutes the curve; demand ~1.5px of travel. */
export const LASER_MIN_TRAVEL = 1.5;
/** At most this many click ripples at once. */
export const LASER_MAX_RIPPLES = 6;

export type TrailPoint = { x: number; y: number; t: number };
export type InkPoint = { x: number; y: number };
export type InkStroke = { kind: InkKind; width: number; style: string; pts: InkPoint[] };
export type Ripple = { x: number; y: number; t: number };

export const easeOut = (t: number): number => 1 - (1 - t) ** 3;
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** 进阶调节「画笔笔迹长度」 scales both caps; untouched it is 1×. */
export function inkCaps(inkScale: number): { points: number; strokePoints: number } {
  return {
    points: Math.round(LASER_MAX_POINTS * inkScale),
    strokePoints: Math.round(LASER_MAX_STROKE_POINTS * inkScale),
  };
}

/** Self-consuming tail: drops samples older than `trailMs`. Returns how many were dropped. */
export function trimTrail(points: TrailPoint[], now: number, trailMs: number): number {
  const cutoff = now - trailMs;
  let drop = 0;
  while (drop < points.length && points[drop].t < cutoff) {
    drop++;
  }
  if (drop > 0) {
    points.splice(0, drop);
  }
  return drop;
}

function travelled(last: InkPoint | undefined, x: number, y: number): boolean {
  return !last || Math.hypot(x - last.x, y - last.y) >= LASER_MIN_TRAVEL;
}

/** Laser sample: skipped under 1.5px of travel, oldest dropped past `cap`. True when added. */
export function pushTrailPoint(
  points: TrailPoint[],
  x: number,
  y: number,
  t: number,
  cap: number,
): boolean {
  if (!travelled(points[points.length - 1], x, y)) {
    return false;
  }
  points.push({ x, y, t });
  if (points.length > cap) {
    points.splice(0, points.length - cap);
  }
  return true;
}

/** Pen / highlighter sample, same travel rule and cap trimming. True when added. */
export function pushStrokePoint(pts: InkPoint[], x: number, y: number, cap: number): boolean {
  if (!travelled(pts[pts.length - 1], x, y)) {
    return false;
  }
  pts.push({ x, y });
  if (pts.length > cap) {
    pts.splice(0, pts.length - cap);
  }
  return true;
}

export type Evaporation = { fadeT: number; groupFade: number; rise: number };

/** Group fade: the resting stroke evaporates as one piece after `idleMs`, lifting 5px (none when reduced). */
export function evaporation(idleFor: number, idleMs: number, reduced: boolean): Evaporation {
  const fadeT = idleFor <= idleMs ? 0 : Math.min(1, (idleFor - idleMs) / LASER_FADE_MS);
  return { fadeT, groupFade: 1 - easeOut(fadeT), rise: reduced ? 0 : fadeT * 5 };
}

export type LaserSegment = { rgb: [number, number, number]; alpha: number; width: number };

/**
 * One segment of `strokePass`: colour lerps from white-hot (young) into the
 * preset (old) while alpha and width ease out. Null when it is too faint to draw.
 */
export function laserSegment(
  pal: LaserColorPreset,
  age: number,
  groupFade: number,
  alpha: number,
  width: number,
  widthScale: number,
  aura: boolean,
): LaserSegment | null {
  const k = Math.max(0, 1 - age) * groupFade;
  if (k <= 0.015) {
    return null;
  }
  const heat = Math.min(1, age * 1.6);
  const rgb: [number, number, number] = aura
    ? [pal.pink[0], pal.pink[1], pal.pink[2]]
    : [
        Math.round(lerp(pal.core[0], pal.hot[0], heat)),
        Math.round(lerp(pal.core[1], pal.hot[1], heat)),
        Math.round(lerp(pal.core[2], pal.hot[2], heat)),
      ];
  return {
    rgb,
    alpha: alpha * easeOut(k),
    width: Math.max(0.5, width * widthScale * (0.4 + 0.6 * k)),
  };
}

export function laserPalette(settings: Pick<LaserSettings, "color">): LaserColorPreset {
  return LASER_COLOR_PRESETS[settings.color] ?? LASER_COLOR_PRESETS[0];
}

/** Injection `strokeStyle(kind)`. */
export function inkStrokeStyle(pal: LaserColorPreset, kind: InkKind, hlAlpha: number): string {
  if (kind === "hl") {
    return `rgba(${pal.hot[0]},${pal.hot[1]},${pal.hot[2]},${hlAlpha})`;
  }
  return `rgba(${pal.pink[0]},${pal.pink[1]},${pal.pink[2]},0.92)`;
}

export function inkWidth(kind: InkKind, settings: Pick<LaserSettings, "penWidth" | "hlWidth">) {
  return kind === "pen" ? settings.penWidth : settings.hlWidth;
}

/** Ring cursor radius for pen / highlighter. */
export function inkCursorRadius(
  kind: InkKind,
  settings: Pick<LaserSettings, "penWidth" | "hlWidth">,
): number {
  return Math.max(2.5, inkWidth(kind, settings) / 2);
}

/** Per-frame ripple advance. */
export function rippleStep(reduced: boolean): number {
  return reduced ? 0.16 : 0.06;
}

/** One crisp hairline ring expanding with a long ease, plus a brief centre dot. */
export function rippleShape(t: number): { radius: number; ringAlpha: number; dotAlpha: number } {
  const ease = 1 - (1 - t) ** 4;
  return {
    radius: 5 + ease * 36,
    ringAlpha: (1 - t) * 0.7,
    dotAlpha: t < 0.3 ? (1 - t / 0.3) * 0.6 : 0,
  };
}

export type LaserKeyEvent = {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
};

export type LaserKeyAction =
  | { type: "exit" }
  | { type: "undo"; preventDefault: true }
  | { type: "redo"; preventDefault: true }
  | { type: "clear" }
  | { type: "tool"; tool: LaserTool };

/**
 * Injection `onKey` decision (the typing-target check stays with the caller):
 * Escape leaves; Cmd/Ctrl+Z undoes, with Shift redoes; 1-n switch tools; C clears.
 */
export function resolveLaserKey(
  event: LaserKeyEvent,
  order: readonly LaserTool[] = LASER_TOOL_ORDER,
): LaserKeyAction | null {
  if (event.key === "Escape") {
    return { type: "exit" };
  }
  if ((event.metaKey || event.ctrlKey) && !event.altKey) {
    if (event.key.toLowerCase() === "z") {
      return event.shiftKey
        ? { type: "redo", preventDefault: true }
        : { type: "undo", preventDefault: true };
    }
    return null;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) {
    return null;
  }
  const tool = order[Number(event.key) - 1];
  if (tool && event.key.length === 1) {
    return { type: "tool", tool };
  }
  if (event.key.length === 1 && event.key.toLowerCase() === "c") {
    return { type: "clear" };
  }
  return null;
}

type WheelSpec = {
  key: "width" | "penWidth" | "hlWidth" | "spotRadius" | "magZoom";
  min: number;
  max: number;
  step: number;
};

/** Injection `WHEEL_STEPS`. */
const WHEEL_STEPS: Readonly<Record<LaserTool, WheelSpec>> = Object.freeze({
  laser: { key: "width", min: 0.5, max: 2, step: 0.1 },
  pen: { key: "penWidth", min: 1, max: 8, step: 0.5 },
  hl: { key: "hlWidth", min: 8, max: 32, step: 2 },
  spot: { key: "spotRadius", min: 60, max: 300, step: 10 },
  mag: { key: "magZoom", min: 1.5, max: 3, step: 0.1 },
});

/** Shift+wheel retunes the active tool in place (wheel down thins). Returns the field changed. */
export function applyWheel(
  settings: LaserSettings,
  tool: LaserTool,
  deltaY: number,
): WheelSpec["key"] | null {
  const spec = WHEEL_STEPS[tool];
  if (!spec) {
    return null;
  }
  const next = settings[spec.key] + (deltaY > 0 ? -spec.step : spec.step);
  settings[spec.key] = clampLaserNumber(next, spec.min, spec.max);
  return spec.key;
}

/** Edge-docked toolbar: show within 56px of the left edge, hide past 220px, keep in between. */
export function toolbarProximity(x: number): "show" | "hide" | "keep" {
  if (x < 56) {
    return "show";
  }
  if (x > 220) {
    return "hide";
  }
  return "keep";
}

/** Spotlight: the dim starts at 85% of the aperture and is full at 130%. */
export const LASER_SPOT_INNER = 0.85;
export const LASER_SPOT_OUTER = 1.3;
/** Magnifier lens radius (px). */
export const LASER_LENS_RADIUS = 110;

export type MagCrop = { sx: number; sy: number; sw: number; sh: number };
type Size = { width: number; height: number };

/**
 * Injection `drawLens` source rectangle: the slice of the screen-capture video
 * around the pointer's screen coordinates that fills the 2R lens at `zoom`.
 */
export function magCrop(
  video: Size,
  screen: Size,
  at: { x: number; y: number },
  zoom: number,
  radius: number = LASER_LENS_RADIUS,
): MagCrop {
  const scale = video.width / screen.width;
  const sw = ((radius * 2) / zoom) * scale;
  const sh = sw * (video.height / video.width);
  return {
    sx: at.x * scale - sw / 2,
    sy: at.y * (video.height / screen.height) - sh / 2,
    sw,
    sh,
  };
}

export type LaserSliderKey =
  | "width"
  | "trail"
  | "glow"
  | "penWidth"
  | "hlWidth"
  | "hlAlpha"
  | "spotRadius"
  | "spotDim"
  | "magZoom";
export type LaserSlider = {
  key: LaserSliderKey;
  label: string;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
};
export type LaserSliderSection = { title: string; sliders: readonly LaserSlider[] };

const times = (v: number) => `${v.toFixed(1)}×`;
const percent = (v: number) => `${Math.round(v * 100)}%`;
const px1 = (v: number) => `${v.toFixed(1)}px`;
const px0 = (v: number) => `${v.toFixed(0)}px`;

/** Injection `openSettings` sliders: sections, labels, ranges, steps and readouts verbatim. */
export const LASER_SETTING_SECTIONS: readonly LaserSliderSection[] = Object.freeze([
  {
    title: "激光笔",
    sliders: [
      { key: "width", label: "粗细", min: 0.5, max: 2, step: 0.1, format: times },
      {
        key: "trail",
        label: "轨迹时长",
        min: 400,
        max: 6000,
        step: 100,
        format: (v: number) => `${(v / 1000).toFixed(1)}s`,
      },
      { key: "glow", label: "辉光", min: 0, max: 2, step: 0.1, format: times },
    ],
  },
  {
    title: "画笔 / 荧光笔",
    sliders: [
      { key: "penWidth", label: "画笔粗细", min: 1, max: 8, step: 0.5, format: px1 },
      { key: "hlWidth", label: "荧光宽幅", min: 8, max: 32, step: 1, format: px0 },
      { key: "hlAlpha", label: "荧光浓度", min: 0.15, max: 0.6, step: 0.01, format: percent },
    ],
  },
  {
    title: "聚光灯 / 放大镜",
    sliders: [
      { key: "spotRadius", label: "光孔大小", min: 60, max: 300, step: 5, format: px0 },
      { key: "spotDim", label: "压暗程度", min: 0.3, max: 0.8, step: 0.05, format: percent },
      { key: "magZoom", label: "放大倍率", min: 1.5, max: 3, step: 0.1, format: times },
    ],
  },
] satisfies LaserSliderSection[]);

/** The `--p` fill stop of a range track. */
export function laserSliderFill(value: number, min: number, max: number): string {
  return `${((value - min) / (max - min)) * 100}%`;
}

/** Injection hint-strip texts outside the per-tool hints, verbatim. */
export const LASER_HINTS = Object.freeze({
  on: "演示工具已开启 · 1-5 切换 · ⇧滚轮调粗细 · ⌘Z 撤销 · 左缘唤出工具条 · ESC 退出",
  magUnsupported: "当前环境不支持屏幕捕获，已切换到聚光灯",
  magEnded: "屏幕共享已结束，切换到聚光灯",
  magDenied: "未获得屏幕录制权限，已切换到聚光灯",
});
/** The hint strip slides away after 2.6s. */
export const LASER_HINT_MS = 2600;
export const LASER_SETTINGS_FOOT = "右键图标随时调整 · 设置自动保存";
