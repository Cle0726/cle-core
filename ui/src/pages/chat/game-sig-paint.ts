// K6-22 (game-sig): pure painting helpers lifted from super-pinkie
// ui/injections/laolao-game-sig.js. The injection draws signature strokes on a
// canvas; this module keeps only the deterministic math (colour parsing, colour
// mixing, the "paper tone" approximation, seeded RNG and the timing window) so
// native code can reuse it without a canvas. No DOM, no timers, no globals.

export type Rgb = [number, number, number];

const WHITE: Rgb = [255, 255, 255];
const PAPER_FALLBACK: Rgb = [199, 33, 102];

/** Clamp a number into [min, max]. */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

const segment = (t: number, a: number, b: number) => clamp((t - a) / (b - a), 0, 1);

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Parse `#rgb`, `#rrggbb` (leading `#` optional); anything odd yields white. */
export function hexToRgb(value: unknown): Rgb {
  const raw = String(value || "#ffffff").replace("#", "");
  const expanded = raw.length === 3 ? raw.replace(/./g, (c) => c + c) : raw.slice(0, 6);
  const n = Number.parseInt(expanded, 16);
  if (!Number.isFinite(n)) {
    return [255, 255, 255];
  }
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** CSS `rgba(...)` with alpha clamped to [0, 1] and three decimals. */
export function rgbaString(color: Rgb, alpha = 1): string {
  const [r, g, b] = color;
  return `rgba(${r | 0},${g | 0},${b | 0},${clamp(alpha, 0, 1).toFixed(3)})`;
}

/** Linear colour mix; `t` is not clamped (matches the injection). */
export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/** Perceptual luminance in [0, 1] using the injection's 0.299/0.587/0.114 weights. */
export function luminance(color: Rgb): number {
  return (0.299 * color[0] + 0.587 * color[1] + 0.114 * color[2]) / 255;
}

/** Saturation proxy in [0, 1]: (max - min) / 255. */
export function saturation(color: Rgb): number {
  return (Math.max(...color) - Math.min(...color)) / 255;
}

/**
 * "Paper tone": on the light theme, near-white strokes get pulled toward the
 * palette's most saturated colour and compressed to a mid luminance so they
 * stay visible on paper. Ported verbatim from the injection's `paperTone`.
 */
export function paperTone(color: Rgb, palette: readonly Rgb[]): Rgb {
  const vivid = palette.reduce(
    (acc, next) => (saturation(next) > saturation(acc) ? next : acc),
    palette[0],
  );
  const target: Rgb =
    saturation(vivid) < 0.12
      ? PAPER_FALLBACK
      : (vivid.map((v) => v * Math.min(1, 0.42 / Math.max(0.05, luminance(vivid)))) as Rgb);
  const l = luminance(color);
  const weight = clamp((l - 0.55) / 0.3, 0, 1) * 0.9;
  const finished = color.map((v) => clamp(l * 255 + (v - l * 255) * 1.4, 0, 255) * 0.9) as Rgb;
  return mixRgb(finished, target, weight);
}

/**
 * Deterministic PRNG (mulberry32). Same seed → same sequence, values in [0, 1).
 * Ported from the injection so signature strokes stay stable across renders.
 */
export function mulberry32(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Trapezoidal window: 0 before `a`, ramps to 1 at `b`, holds to `c`, ramps back
 * to 0 at `d`. Matches the injection's `win()` helper.
 */
export function smoothWindow(t: number, a: number, b: number, c: number, d: number): number {
  return Math.min(segment(t, a, b), 1 - segment(t, c, d));
}

export const WHITE_RGB = WHITE;
