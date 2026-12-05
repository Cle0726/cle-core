/* @vitest-environment jsdom */

// K6-17 laser-settings: TDD contract for the pure settings merge/clamp from
// laolao-laser-pointer.js (super-pinkie main, 846 lines).
import { describe, expect, it } from "vitest";
import {
  LASER_COLOR_PRESETS,
  LASER_DEFAULTS,
  LASER_LEGACY_KEY,
  LASER_SETTINGS_KEY,
  clampLaserNumber,
  loadLaserSettings,
  laserTrailMs,
  laserIdleMs,
} from "./laser-settings.ts";

const empty = () => null;

describe("keys and defaults", () => {
  it("matches the injection's versioned keys and defaults", () => {
    expect(LASER_SETTINGS_KEY).toBe("laolao:laser-settings.v2");
    expect(LASER_LEGACY_KEY).toBe("laolao:laser-settings.v1");
    expect(LASER_DEFAULTS).toEqual({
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
  });

  it("exposes the four colour presets in order", () => {
    expect(LASER_COLOR_PRESETS.map((preset) => preset.name)).toEqual([
      "玫粉",
      "正红",
      "鸢尾紫",
      "暖阳橙",
    ]);
    expect(LASER_COLOR_PRESETS[0].css).toBe("#e0407f");
  });
});

describe("clampLaserNumber", () => {
  it("clamps and falls back on non-finite input", () => {
    expect(clampLaserNumber(0.1, 0.5, 2)).toBe(0.5);
    expect(clampLaserNumber(5, 0.5, 2)).toBe(2);
    expect(clampLaserNumber("abc", 0.5, 2, 1)).toBe(1);
  });
});

describe("loadLaserSettings", () => {
  it("returns defaults when nothing is stored", () => {
    expect(loadLaserSettings(empty)).toEqual(LASER_DEFAULTS);
  });

  it("merges legacy v1 under the v2 store", () => {
    const stored: Record<string, string> = {
      [LASER_LEGACY_KEY]: JSON.stringify({ width: 1.5, color: 2 }),
      [LASER_SETTINGS_KEY]: JSON.stringify({ trail: 2000 }),
    };
    const settings = loadLaserSettings((key) => stored[key] ?? null);
    expect(settings.width).toBe(1.5);
    expect(settings.color).toBe(2);
    expect(settings.trail).toBe(2000);
  });

  it("clamps out-of-range values and rejects an invalid colour index", () => {
    const stored = JSON.stringify({ width: 99, trail: 10, hlAlpha: 9, color: 7 });
    const settings = loadLaserSettings(() => stored);
    expect(settings.width).toBe(2);
    expect(settings.trail).toBe(400);
    expect(settings.hlAlpha).toBe(0.6);
    expect(settings.color).toBe(0);
  });

  it("survives malformed JSON", () => {
    expect(loadLaserSettings(() => "not-json")).toEqual(LASER_DEFAULTS);
  });

  it("keeps glow=0 as a valid explicit value", () => {
    const settings = loadLaserSettings(() => JSON.stringify({ glow: 0 }));
    expect(settings.glow).toBe(0);
  });
});

describe("trail timing", () => {
  it("caps the trail to 450ms under reduced motion and derives idle time", () => {
    const settings = loadLaserSettings(empty);
    expect(laserTrailMs(settings, false)).toBe(1050);
    expect(laserTrailMs(settings, true)).toBe(450);
    expect(laserIdleMs(settings)).toBe(1300);
  });
});
