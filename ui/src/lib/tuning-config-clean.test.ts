// @vitest-environment node
// K6-17 (#119): synthetic records only. No settings bridge or runtime consumers.
import { describe, expect, it } from "vitest";
import { cleanTuningConfig } from "./tuning-config.ts";

describe("cleanTuningConfig input boundaries", () => {
  it("rejects the whole record when the numeric version is missing or mistyped", () => {
    const record = { level: "saver", auto: true, values: { "history.scanPages": 48 } };
    for (const input of [record, { ...record, version: "1" }, { ...record, version: true }]) {
      expect(cleanTuningConfig(input)).toStrictEqual({
        version: 1,
        level: "standard",
        auto: false,
        values: {},
      });
    }
  });

  it("only enables auto for the boolean true", () => {
    for (const auto of ["false", "true", 1, false, null]) {
      expect(cleanTuningConfig({ version: 1, auto }).auto, JSON.stringify(auto)).toBe(false);
    }
    expect(cleanTuningConfig({ version: 1, auto: true }).auto).toBe(true);
  });

  it("keeps zero only for an option that lists it and never coerces a numeric string", () => {
    const values = Object.freeze({
      "warmup.idleRoutes": 0,
      "warmup.maxRoutes": 0,
      "history.scanPages": 48,
      "process.maxCards": "150",
      "unknown.key": 48,
    });
    expect(cleanTuningConfig({ version: 1, level: "saver", values })).toStrictEqual({
      version: 1,
      level: "saver",
      auto: false,
      values: { "warmup.idleRoutes": 0, "history.scanPages": 48 },
    });
  });

  it("falls back for an invalid level without discarding valid sibling fields", () => {
    const values = Object.freeze({ "process.maxCards": 150 });
    expect(cleanTuningConfig({ version: 1, level: "other", auto: true, values })).toStrictEqual({
      version: 1,
      level: "standard",
      auto: true,
      values: { "process.maxCards": 150 },
    });
  });
});
