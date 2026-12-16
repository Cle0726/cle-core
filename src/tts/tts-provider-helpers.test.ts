// TTS provider helper tests cover validation helpers and temp dir cleanup scheduling.
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  normalizeApplyTextNormalization,
  normalizeLanguageCode,
  normalizeSeed,
  requireInRange,
  scheduleCleanup,
} from "./tts-provider-helpers.js";

describe("requireInRange", () => {
  it("accepts values inside and on the bounds", () => {
    expect(() => requireInRange(0, 0, 1, "x")).not.toThrow();
    expect(() => requireInRange(1, 0, 1, "x")).not.toThrow();
    expect(() => requireInRange(0.5, 0, 1, "x")).not.toThrow();
  });

  it("throws for out-of-range and non-finite values with the label", () => {
    expect(() => requireInRange(2, 0, 1, "speed")).toThrow("speed must be between 0 and 1");
    expect(() => requireInRange(-0.1, 0, 1, "speed")).toThrow("speed must be between");
    expect(() => requireInRange(Number.NaN, 0, 1, "speed")).toThrow();
    expect(() => requireInRange(Number.POSITIVE_INFINITY, 0, 1, "speed")).toThrow();
  });
});

describe("normalizeLanguageCode", () => {
  it("returns undefined for empty input", () => {
    expect(normalizeLanguageCode(undefined)).toBeUndefined();
    expect(normalizeLanguageCode("  ")).toBeUndefined();
  });

  it("lowercases and trims valid codes", () => {
    expect(normalizeLanguageCode(" EN ")).toBe("en");
    expect(normalizeLanguageCode("de")).toBe("de");
  });

  it("rejects codes that are not 2 letters", () => {
    expect(() => normalizeLanguageCode("eng")).toThrow("2-letter ISO 639-1");
    expect(() => normalizeLanguageCode("e1")).toThrow();
    expect(() => normalizeLanguageCode("en-US")).toThrow();
  });
});

describe("normalizeApplyTextNormalization", () => {
  it("returns undefined for empty input", () => {
    expect(normalizeApplyTextNormalization(undefined)).toBeUndefined();
    expect(normalizeApplyTextNormalization("")).toBeUndefined();
  });

  it("accepts auto/on/off case-insensitively", () => {
    expect(normalizeApplyTextNormalization("AUTO")).toBe("auto");
    expect(normalizeApplyTextNormalization(" On ")).toBe("on");
    expect(normalizeApplyTextNormalization("off")).toBe("off");
  });

  it("rejects other values", () => {
    expect(() => normalizeApplyTextNormalization("maybe")).toThrow("must be one of: auto, on, off");
  });
});

describe("normalizeSeed", () => {
  it("passes through nullish as undefined", () => {
    expect(normalizeSeed(undefined)).toBeUndefined();
  });

  it("floors fractional seeds and accepts bounds", () => {
    expect(normalizeSeed(3.9)).toBe(3);
    expect(normalizeSeed(0)).toBe(0);
    expect(normalizeSeed(4_294_967_295)).toBe(4_294_967_295);
  });

  it("rejects negative, too large, and non-finite seeds", () => {
    expect(() => normalizeSeed(-1)).toThrow("seed must be between");
    expect(() => normalizeSeed(4_294_967_296)).toThrow();
    expect(() => normalizeSeed(Number.NaN)).toThrow();
    expect(() => normalizeSeed(Number.POSITIVE_INFINITY)).toThrow();
  });
});

describe("scheduleCleanup", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("removes the temp dir after the delay", () => {
    vi.useFakeTimers();
    const dir = mkdtempSync(path.join(tmpdir(), "tts-helpers-"));
    scheduleCleanup(dir, 1000);
    expect(existsSync(dir)).toBe(true);
    vi.advanceTimersByTime(999);
    expect(existsSync(dir)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(existsSync(dir)).toBe(false);
  });

  it("does not throw when the directory is already gone", () => {
    vi.useFakeTimers();
    scheduleCleanup(path.join(tmpdir(), "tts-helpers-missing-dir"), 10);
    expect(() => vi.advanceTimersByTime(10)).not.toThrow();
  });
});
