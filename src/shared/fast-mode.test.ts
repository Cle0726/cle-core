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
  resolveFastModeModelAutoOnSeconds,
  resolveFastModeModelParams,
} from "./fast-mode.js";

const cfgWith = (models: Record<string, { params?: Record<string, unknown> }>) => ({
  agents: { defaults: { models } },
});

describe("normalizeFastModeAutoOnSeconds", () => {
  it("accepts positive integers only", () => {
    expect(normalizeFastModeAutoOnSeconds(30)).toBe(30);
    for (const value of [0, -1, 1.5, "30", null, undefined, Number.NaN]) {
      expect(normalizeFastModeAutoOnSeconds(value)).toBeUndefined();
    }
  });
});

describe("resolveFastModeModelParams", () => {
  it("returns undefined without config or models", () => {
    expect(
      resolveFastModeModelParams({ cfg: undefined, provider: "a", model: "b" }),
    ).toBeUndefined();
    expect(resolveFastModeModelParams({ cfg: {}, provider: "a", model: "b" })).toBeUndefined();
  });

  it("looks up provider/model keys", () => {
    const cfg = cfgWith({ "openai/gpt-5": { params: { x: 1 } } });
    expect(resolveFastModeModelParams({ cfg, provider: "openai", model: "gpt-5" })).toEqual({
      x: 1,
    });
    expect(resolveFastModeModelParams({ cfg, provider: "openai", model: "openai/gpt-5" })).toEqual({
      x: 1,
    });
    expect(resolveFastModeModelParams({ cfg, provider: "openai", model: "other" })).toBeUndefined();
  });

  it("falls back from openai-codex to the openai key", () => {
    const cfg = cfgWith({ "openai/gpt-5": { params: { y: 2 } } });
    expect(resolveFastModeModelParams({ cfg, provider: "openai-codex", model: "gpt-5" })).toEqual({
      y: 2,
    });
  });

  it("prefers the exact codex key over the openai fallback", () => {
    const cfg = cfgWith({
      "openai-codex/gpt-5": { params: { who: "codex" } },
      "openai/gpt-5": { params: { who: "openai" } },
    });
    expect(resolveFastModeModelParams({ cfg, provider: "openai-codex", model: "gpt-5" })).toEqual({
      who: "codex",
    });
  });
});

describe("resolveFastModeModelAutoOnSeconds", () => {
  it("reads the first valid alias and falls back to the default", () => {
    const make = (params: Record<string, unknown>) =>
      resolveFastModeModelAutoOnSeconds({
        cfg: cfgWith({ "p/m": { params } }),
        provider: "p",
        model: "m",
      });
    expect(make({ fastAutoOnSeconds: 10, fast_seconds: 99 })).toBe(10);
    expect(make({ fastAutoOnSeconds: 0, fast_auto_on_seconds: 20 })).toBe(20);
    expect(make({ fastSeconds: 30 })).toBe(30);
    expect(make({ fast_seconds: 40 })).toBe(40);
    expect(make({ fastSeconds: "x" })).toBe(DEFAULT_FAST_MODE_AUTO_ON_SECONDS);
    expect(resolveFastModeModelAutoOnSeconds({ cfg: undefined })).toBe(60);
  });
});

describe("resolveFastModeForElapsed", () => {
  it("enables auto mode until the threshold inclusive", () => {
    const base = { mode: "auto" as const, startedAtMs: 0, fastAutoOnSeconds: 10 };
    expect(resolveFastModeForElapsed({ ...base, nowMs: 10_000 })).toEqual({
      mode: "auto",
      enabled: true,
      elapsedSeconds: 10,
      fastAutoOnSeconds: 10,
    });
    expect(resolveFastModeForElapsed({ ...base, nowMs: 10_001 }).enabled).toBe(false);
  });

  it("follows explicit boolean modes and clamps negative elapsed time", () => {
    expect(resolveFastModeForElapsed({ mode: true, startedAtMs: 0, nowMs: 999_999 }).enabled).toBe(
      true,
    );
    expect(resolveFastModeForElapsed({ mode: false, startedAtMs: 0, nowMs: 1 }).enabled).toBe(
      false,
    );
    expect(resolveFastModeForElapsed({ mode: undefined, startedAtMs: 0, nowMs: 1 }).enabled).toBe(
      false,
    );
    expect(
      resolveFastModeForElapsed({ mode: "auto", startedAtMs: 5_000, nowMs: 1_000 }),
    ).toMatchObject({
      enabled: true,
      elapsedSeconds: 0,
      fastAutoOnSeconds: 60,
    });
  });
});

describe("fast mode formatting", () => {
  it("formats progress text", () => {
    expect(formatFastModeAutoProgressText({ enabled: true, elapsedSeconds: 3 })).toBe(
      "💨Fast: auto-on",
    );
    expect(
      formatFastModeAutoProgressText({ enabled: false, elapsedSeconds: 12, fastAutoOnSeconds: 10 }),
    ).toBe("💨Fast: auto-off(12s>=10s)");
    expect(formatFastModeAutoProgressText({ enabled: false, elapsedSeconds: 70 })).toBe(
      "💨Fast: auto-off(70s>=60s)",
    );
  });

  it("formats values, labels and command options", () => {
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

  it("normalizes and formats sources", () => {
    expect(normalizeFastModeSource("agent")).toBe("agent");
    expect(normalizeFastModeSource("nope")).toBeUndefined();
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
    expect(
      formatFastModeCurrentStatus({ mode: "auto", label: "Fast", fastAutoOnSeconds: 20 }),
    ).toBe("Fast: auto (20 sec).");
  });
});
