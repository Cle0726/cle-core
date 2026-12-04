// K6-22 (game-sig) pure painting helpers lifted from super-pinkie
// ui/injections/laolao-game-sig.js: colour parsing, colour math, the paper-tone
// approximation and the seeded RNG. These run without a canvas.
import { describe, expect, it } from "vitest";
import {
  clamp,
  hexToRgb,
  luminance,
  mixRgb,
  mulberry32,
  paperTone,
  rgbaString,
  saturation,
  smoothWindow,
} from "./game-sig-paint.ts";

describe("game-sig-paint: colour parsing and formatting", () => {
  it("parses hex colours with 3- or 6-digit forms", () => {
    expect(hexToRgb("#ff0000")).toEqual([255, 0, 0]);
    expect(hexToRgb("#0f0")).toEqual([0, 255, 0]);
    expect(hexToRgb("ffffff")).toEqual([255, 255, 255]);
    expect(hexToRgb("")).toEqual([255, 255, 255]);
  });

  it("formats rgba with clamped alpha", () => {
    expect(rgbaString([10, 20, 30], 0.5)).toBe("rgba(10,20,30,0.500)");
    expect(rgbaString([10, 20, 30], 2)).toBe("rgba(10,20,30,1.000)");
    expect(rgbaString([10, 20, 30], -1)).toBe("rgba(10,20,30,0.000)");
  });
});

describe("game-sig-paint: colour math", () => {
  it("mixes two colours linearly", () => {
    expect(mixRgb([0, 0, 0], [100, 200, 300], 0.5)).toEqual([50, 100, 150]);
    expect(mixRgb([10, 10, 10], [20, 20, 20], 0)).toEqual([10, 10, 10]);
    expect(mixRgb([10, 10, 10], [20, 20, 20], 1)).toEqual([20, 20, 20]);
  });

  it("computes luminance and saturation with the injection's weights", () => {
    expect(luminance([255, 255, 255])).toBeCloseTo(1, 6);
    expect(luminance([0, 0, 0])).toBe(0);
    expect(saturation([255, 0, 0])).toBe(1);
    expect(saturation([128, 128, 128])).toBe(0);
  });

  it("clamps into a range", () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(clamp(2, 0, 3)).toBe(2);
  });
});

describe("game-sig-paint: paper tone", () => {
  const palette: Array<[number, number, number]> = [
    [247, 168, 200],
    [219, 31, 116],
    [255, 211, 110],
  ];

  it("keeps dark colours essentially unchanged (low highlight weight)", () => {
    const dark: [number, number, number] = [20, 20, 20];
    const out = paperTone(dark, palette);
    // Below the .55 luminance floor the white-mix weight is 0, so only the
    // *0.9 finishing step and saturation lift apply; red channel rises least.
    expect(out[0]).toBeLessThan(60);
    expect(out).toHaveLength(3);
  });

  it("pulls near-white toward the palette's most saturated colour", () => {
    const white: [number, number, number] = [250, 250, 250];
    const out = paperTone(white, palette);
    // The vivid palette colour is the hot pink [219,31,116]; the result must be
    // clearly more saturated than the input.
    expect(saturation(out)).toBeGreaterThan(saturation(white));
    expect(out[1]).toBeLessThan(200); // green pulled down toward the vivid colour
  });

  it("falls back to a fixed magenta target when the palette is unsaturated", () => {
    const greyPal: Array<[number, number, number]> = [
      [128, 128, 128],
      [100, 100, 100],
      [140, 140, 140],
    ];
    const out = paperTone([250, 250, 250], greyPal);
    expect(saturation(out)).toBeGreaterThan(0.1);
  });
});

describe("game-sig-paint: seeded RNG and timing window", () => {
  it("mulberry32 is deterministic for a given seed and stays in [0, 1)", () => {
    const a = mulberry32(12345);
    const b = mulberry32(12345);
    for (let i = 0; i < 20; i += 1) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("smoothWindow rises, holds and falls across the segment boundaries", () => {
    // win(t, a=0.2, b=0.4, c=0.6, d=0.8): 0 before a, ramps to 1 at b, holds
    // until c, ramps down to 0 at d.
    expect(smoothWindow(0, 0.2, 0.4, 0.6, 0.8)).toBe(0);
    expect(smoothWindow(0.3, 0.2, 0.4, 0.6, 0.8)).toBeCloseTo(0.5, 6);
    expect(smoothWindow(0.5, 0.2, 0.4, 0.6, 0.8)).toBe(1);
    expect(smoothWindow(0.7, 0.2, 0.4, 0.6, 0.8)).toBeCloseTo(0.5, 6);
    expect(smoothWindow(0.9, 0.2, 0.4, 0.6, 0.8)).toBe(0);
  });
});
