/* @vitest-environment jsdom */

// K6-17 tuning: TDD contract for the pure versioned config engine migrated
// from laolao-tuning.js (super-pinkie main, 169 lines).
import { describe, expect, it } from "vitest";
import {
  TUNING_DEFAULTS,
  TUNING_OPTIONS,
  TUNING_PRESETS,
  TUNING_SPEC,
  cleanTuningConfig,
  isValidTuningValue,
  tuningGet,
  tuningLevelValue,
  tuningNum,
  tuningPixelRatio,
  tuningWithOverride,
  type TuningConfig,
} from "./tuning-config.ts";

function config(overrides: Partial<TuningConfig> = {}): TuningConfig {
  return { version: 1, level: "standard", values: {}, auto: false, ...overrides };
}

describe("TUNING_SPEC", () => {
  it("keeps the default level empty so untouched machines change nothing", () => {
    expect(TUNING_PRESETS.standard).toEqual({});
  });

  it("has a null-safe default for every key and matching option lists", () => {
    for (const [key, fallback, saver, max] of TUNING_SPEC) {
      expect(TUNING_DEFAULTS[key]).toBe(fallback);
      expect(TUNING_PRESETS.saver[key]).toBe(saver);
      expect(TUNING_PRESETS.max[key]).toBe(max);
      expect(TUNING_OPTIONS[key]).toContain(fallback);
      expect(TUNING_OPTIONS[key]).toContain(saver);
      expect(TUNING_OPTIONS[key]).toContain(max);
    }
  });

  it("uses the same twelve keys the injection documents", () => {
    expect(TUNING_SPEC.map(([key]) => key)).toEqual([
      "effects.ambientFps",
      "effects.particles",
      "render.pixelRatio",
      "history.liveWindow",
      "history.pageSize",
      "history.scanPages",
      "history.maxChars",
      "process.maxCards",
      "process.maxText",
      "warmup.idleRoutes",
      "warmup.maxRoutes",
      "ink.scale",
    ]);
  });
});

describe("isValidTuningValue", () => {
  it("accepts only listed values for a known key", () => {
    expect(isValidTuningValue("effects.ambientFps", 60)).toBe(true);
    expect(isValidTuningValue("effects.ambientFps", 45)).toBe(false);
    expect(isValidTuningValue("unknown.key", 1)).toBe(false);
  });
});

describe("cleanTuningConfig", () => {
  it("returns a fresh default config for null/malformed/wrong-version input", () => {
    expect(cleanTuningConfig(null)).toEqual(config());
    expect(cleanTuningConfig({ version: 9, level: "max" })).toEqual(config());
    expect(cleanTuningConfig("oops")).toEqual(config());
  });

  it("keeps valid level/auto/values and drops invalid entries", () => {
    const cleaned = cleanTuningConfig({
      version: 1,
      level: "max",
      auto: true,
      values: { "effects.ambientFps": 60, "effects.particles": 99, bad: 1 },
    });
    expect(cleaned).toEqual({
      version: 1,
      level: "max",
      auto: true,
      values: { "effects.ambientFps": 60 },
    });
  });

  it("rejects an unknown level and defaults back to standard", () => {
    expect(cleanTuningConfig({ version: 1, level: "turbo" }).level).toBe("standard");
  });
});

describe("tuningGet / tuningNum / tuningLevelValue", () => {
  it("uses manual override first, then the level preset, then the fallback arg", () => {
    expect(tuningGet(config({ values: { "history.maxChars": 500000 } }), "history.maxChars")).toBe(
      500000,
    );
    expect(tuningGet(config({ level: "max" }), "history.maxChars")).toBe(500000);
    expect(tuningGet(config(), "history.maxChars")).toBe(240000);
    expect(tuningGet(config(), "history.maxChars", 1)).toBe(1);
    expect(tuningGet(config(), "unknown.key", 42)).toBe(42);
  });

  it("tuningNum coerces and falls back on non-finite values", () => {
    expect(tuningNum(config({ values: { "ink.scale": 2 } }), "ink.scale", 1)).toBe(2);
    expect(tuningNum(config({ values: { "ink.scale": 2 } }), "missing", 7)).toBe(7);
  });

  it("tuningLevelValue is the preset value or the default", () => {
    expect(tuningLevelValue(config({ level: "saver" }), "history.maxChars")).toBe(120000);
    expect(tuningLevelValue(config(), "history.maxChars")).toBe(240000);
  });
});

describe("tuningPixelRatio", () => {
  it("maps standard/low/native modes against the device ratio", () => {
    expect(tuningPixelRatio(config(), 3, 2)).toBe(2);
    expect(tuningPixelRatio(config({ values: { "render.pixelRatio": "low" } }), 3, 2)).toBe(1);
    expect(tuningPixelRatio(config({ values: { "render.pixelRatio": "native" } }), 3, 2)).toBe(3);
    expect(tuningPixelRatio(config(), 0.5, 2)).toBe(0.5);
  });
});

describe("tuningWithOverride", () => {
  it("drops the override when it equals the level's own value", () => {
    const next = tuningWithOverride(config({ level: "max" }), "history.maxChars", 500000);
    expect(next?.values).toEqual({});
  });

  it("stores a manual override otherwise", () => {
    const next = tuningWithOverride(config({ level: "max" }), "history.maxChars", 120000);
    expect(next?.values).toEqual({ "history.maxChars": 120000 });
  });

  it("rejects invalid values", () => {
    expect(tuningWithOverride(config(), "history.maxChars", 999)).toBeNull();
  });
});
