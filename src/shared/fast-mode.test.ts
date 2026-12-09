// Fast mode tests cover param resolution, auto-window timing, and status formatting.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_FAST_MODE_AUTO_ON_SECONDS,
  formatFastModeAutoLabel,
  formatFastModeAutoProgressText,
  formatFastModeCommandOptions,
  formatFastModeCurrentStatus,
  formatFastModeSourceSuffix,
  formatFastModeStatusValue,
  formatFastModeValue,
  normalizeFastModeAutoOnSeconds,
  normalizeFastModeSource,
  resolveFastModeForElapsed,
  resolveFastModeModelParams,
} from "./fast-mode.js";

describe("resolveFastModeModelParams", () => {
  const cfg = {
    agents: {
      defaults: {
        models: {
          "openai/gpt-5": { params: { fast: true } },
          "anthropic/claude": {},
        },
      },
    },
  };

  it("finds params by provider/model key", () => {
    expect(resolveFastModeModelParams({ cfg, provider: "openai", model: "gpt-5" })).toEqual({
      fast: true,
    });
    expect(resolveFastModeModelParams({ cfg, provider: "openai", model: "openai/gpt-5" })).toEqual({
      fast: true,
    });
  });

  it("falls back to the openai key for openai-codex", () => {
    expect(resolveFastModeModelParams({ cfg, provider: "openai-codex", model: "gpt-5" })).toEqual({
      fast: true,
    });
  });

  it("returns undefined when config, models, or params are missing", () => {
    expect(
      resolveFastModeModelParams({ cfg: undefined, provider: "a", model: "b" }),
    ).toBeUndefined();
    expect(resolveFastModeModelParams({ cfg: {}, provider: "a", model: "b" })).toBeUndefined();
    expect(
      resolveFastModeModelParams({ cfg, provider: "anthropic", model: "claude" }),
    ).toBeUndefined();
    expect(resolveFastModeModelParams({ cfg, provider: "x", model: "y" })).toBeUndefined();
  });
});

describe("normalizeFastModeAutoOnSeconds", () => {
  it("accepts positive integers only", () => {
    expect(normalizeFastModeAutoOnSeconds(30)).toBe(30);
    for (const bad of [0, -1, 1.5, "30", null, undefined, Number.NaN]) {
      expect(normalizeFastModeAutoOnSeconds(bad)).toBeUndefined();
    }
  });
});

describe("resolveFastModeForElapsed", () => {
  it("keeps auto mode enabled up to and including the threshold", () => {
    const at = (nowMs: number) =>
      resolveFastModeForElapsed({ mode: "auto", startedAtMs: 0, fastAutoOnSeconds: 10, nowMs });
    expect(at(10_000).enabled).toBe(true);
    expect(at(10_001).enabled).toBe(false);
    expect(at(10_999)).toMatchObject({ elapsedSeconds: 10, fastAutoOnSeconds: 10 });
  });

  it("uses the default threshold for invalid values and clamps negative elapsed", () => {
    const r = resolveFastModeForElapsed({
      mode: "auto",
      startedAtMs: 5000,
      fastAutoOnSeconds: 0,
      nowMs: 1000,
    });
    expect(r).toMatchObject({
      enabled: true,
      elapsedSeconds: 0,
      fastAutoOnSeconds: DEFAULT_FAST_MODE_AUTO_ON_SECONDS,
    });
  });

  it("maps explicit on/off/undefined modes", () => {
    const base = { startedAtMs: 0, nowMs: 999_000 };
    expect(resolveFastModeForElapsed({ ...base, mode: true }).enabled).toBe(true);
    expect(resolveFastModeForElapsed({ ...base, mode: false }).enabled).toBe(false);
    expect(resolveFastModeForElapsed({ ...base, mode: undefined }).enabled).toBe(false);
  });
});

describe("fast mode formatting", () => {
  it("formats progress text", () => {
    expect(formatFastModeAutoProgressText({ enabled: true, elapsedSeconds: 3 })).toBe(
      "💨Fast: auto-on",
    );
    expect(
      formatFastModeAutoProgressText({ enabled: false, elapsedSeconds: 70, fastAutoOnSeconds: 45 }),
    ).toBe("💨Fast: auto-off(70s>=45s)");
    expect(formatFastModeAutoProgressText({ enabled: false, elapsedSeconds: 61 })).toBe(
      "💨Fast: auto-off(61s>=60s)",
    );
  });

  it("formats values, labels, and command options", () => {
    expect(formatFastModeValue("auto")).toBe("auto");
    expect(formatFastModeValue(true)).toBe("on");
    expect(formatFastModeValue(false)).toBe("off");
    expect(formatFastModeValue(undefined)).toBe("off");
    expect(formatFastModeAutoLabel()).toBe("auto (60 sec)");
    expect(formatFastModeAutoLabel({ fastAutoOnSeconds: 15 })).toBe("auto (15 sec)");
    expect(formatFastModeStatusValue({ mode: "auto", fastAutoOnSeconds: 5 })).toBe("auto (5 sec)");
    expect(formatFastModeStatusValue({ mode: true })).toBe("on");
    expect(formatFastModeCommandOptions()).toBe("on, off, auto (60 sec), default, status");
  });

  it("normalizes sources and formats suffixes", () => {
    expect(normalizeFastModeSource("agent")).toBe("agent");
    expect(normalizeFastModeSource("other")).toBeUndefined();
    expect(normalizeFastModeSource(undefined)).toBeUndefined();
    expect(formatFastModeSourceSuffix("session")).toBe(" (session)");
    expect(formatFastModeSourceSuffix("agent")).toBe(" (default: agent)");
    expect(formatFastModeSourceSuffix("config")).toBe(" (default: model)");
    expect(formatFastModeSourceSuffix("default")).toBe(" (default)");
    expect(formatFastModeSourceSuffix(undefined)).toBe("");
  });

  it("formats the current status line", () => {
    expect(formatFastModeCurrentStatus({ mode: true, source: "session" })).toBe(
      "Current fast mode: on (session).",
    );
    expect(formatFastModeCurrentStatus({ mode: "auto", label: "Mode" })).toBe(
      "Mode: auto (60 sec).",
    );
  });
});
