/**
 * K6-17 laser-settings: pure settings merge/clamp from super-pinkie
 * `ui/injections/laolao-laser-pointer.js` (846 lines).
 *
 * The injection persists its drawing settings under a versioned key and merges
 * the legacy v1 store underneath v2, clamping every value and rejecting an
 * invalid colour index. Only this merge/clamp and the two trail-timing
 * derivations are pure; the canvas rendering, toolbar and pointer handlers
 * stay with the injection.
 *
 * No DOM reads/writes, no CSS, no window globals.
 */

export const LASER_SETTINGS_KEY = "laolao:laser-settings.v2";
export const LASER_LEGACY_KEY = "laolao:laser-settings.v1";

export type LaserColorPreset = {
  name: string;
  pink: [number, number, number];
  hot: [number, number, number];
  core: [number, number, number];
  css: string;
};

export const LASER_COLOR_PRESETS: readonly LaserColorPreset[] = Object.freeze([
  {
    name: "玫粉",
    pink: [224, 64, 127],
    hot: [240, 103, 168],
    core: [255, 226, 240],
    css: "#e0407f",
  },
  {
    name: "正红",
    pink: [229, 62, 62],
    hot: [247, 101, 101],
    core: [255, 228, 228],
    css: "#e53e3e",
  },
  {
    name: "鸢尾紫",
    pink: [139, 92, 246],
    hot: [167, 128, 250],
    core: [236, 228, 255],
    css: "#8b5cf6",
  },
  {
    name: "暖阳橙",
    pink: [245, 158, 11],
    hot: [250, 181, 74],
    core: [255, 240, 214],
    css: "#f59e0b",
  },
]);

export type LaserSettings = {
  width: number;
  trail: number;
  glow: number;
  color: number;
  penWidth: number;
  hlWidth: number;
  hlAlpha: number;
  spotRadius: number;
  spotDim: number;
  magZoom: number;
};

/** Exact `DEFAULTS` object from the injection. */
export const LASER_DEFAULTS: Readonly<LaserSettings> = Object.freeze({
  width: 1,
  trail: 1050,
  glow: 1,
  color: 0,
  penWidth: 2.5,
  hlWidth: 18,
  hlAlpha: 0.32,
  spotRadius: 130,
  spotDim: 0.55,
  magZoom: 2,
});

function num(value: unknown, fallback: number): number {
  return Number.isFinite(Number(value)) ? Number(value) : fallback;
}

/** Exact `clamp(num(v, fallback), min, max)`. */
export function clampLaserNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number = min,
): number {
  return Math.min(max, Math.max(min, num(value, fallback)));
}

/**
 * Exact `loadSettings()`: legacy v1 merged under v2, every field clamped, an
 * invalid colour index falls back to 0, `glow: 0` is preserved.
 */
export function loadLaserSettings(getItem: (key: string) => string | null): LaserSettings {
  let raw: Record<string, unknown> = JSON.parse("{}") as Record<string, unknown>;
  try {
    raw = JSON.parse(getItem(LASER_LEGACY_KEY) || "{}") as Record<string, unknown>;
  } catch {
    // No legacy data / private mode: keep the empty object.
  }
  try {
    raw = {
      ...raw,
      ...(JSON.parse(getItem(LASER_SETTINGS_KEY) || "{}") as Record<string, unknown>),
    };
  } catch {
    // Keep the legacy values already parsed.
  }
  return {
    width: clampLaserNumber(raw.width, 0.5, 2, LASER_DEFAULTS.width),
    trail: clampLaserNumber(raw.trail, 400, 6000, LASER_DEFAULTS.trail),
    glow: clampLaserNumber(
      raw.glow === undefined ? LASER_DEFAULTS.glow : raw.glow,
      0,
      2,
      LASER_DEFAULTS.glow,
    ),
    color: LASER_COLOR_PRESETS[raw.color as number] ? (raw.color as number) : 0,
    penWidth: clampLaserNumber(raw.penWidth, 1, 8, LASER_DEFAULTS.penWidth),
    hlWidth: clampLaserNumber(raw.hlWidth, 8, 32, LASER_DEFAULTS.hlWidth),
    hlAlpha: clampLaserNumber(raw.hlAlpha, 0.15, 0.6, LASER_DEFAULTS.hlAlpha),
    spotRadius: clampLaserNumber(raw.spotRadius, 60, 300, LASER_DEFAULTS.spotRadius),
    spotDim: clampLaserNumber(raw.spotDim, 0.3, 0.8, LASER_DEFAULTS.spotDim),
    magZoom: clampLaserNumber(raw.magZoom, 1.5, 3, LASER_DEFAULTS.magZoom),
  };
}

/** Exact `TRAIL_MS` derivation: reduced motion caps the trail at 450ms. */
export function laserTrailMs(settings: LaserSettings, reducedMotion: boolean): number {
  return reducedMotion ? Math.min(settings.trail, 450) : settings.trail;
}

/** Exact `IDLE_MS` derivation. */
export function laserIdleMs(settings: LaserSettings): number {
  return Math.max(1300, settings.trail * 0.8);
}
