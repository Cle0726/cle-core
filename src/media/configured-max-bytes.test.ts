// Configured media byte cap tests cover config parsing and fallbacks.
import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import {
  resolveChannelAccountMediaMaxMb,
  resolveConfiguredMediaMaxBytes,
  resolveGeneratedMediaMaxBytes,
} from "./configured-max-bytes.js";

const MB = 1024 * 1024;
const cfgWith = (mediaMaxMb: unknown) =>
  ({ agents: { defaults: { mediaMaxMb } } }) as unknown as OpenClawConfig;

describe("resolveConfiguredMediaMaxBytes", () => {
  it("converts MB to bytes and floors", () => {
    expect(resolveConfiguredMediaMaxBytes(cfgWith(2))).toBe(2 * MB);
    expect(resolveConfiguredMediaMaxBytes(cfgWith(1.5))).toBe(Math.floor(1.5 * MB));
  });

  it("ignores missing or invalid values", () => {
    expect(resolveConfiguredMediaMaxBytes(undefined)).toBeUndefined();
    for (const v of [0, -1, Number.NaN, Infinity, "5"]) {
      expect(resolveConfiguredMediaMaxBytes(cfgWith(v))).toBeUndefined();
    }
  });
});

describe("resolveGeneratedMediaMaxBytes", () => {
  it("prefers configured cap over kind default", () => {
    expect(resolveGeneratedMediaMaxBytes(cfgWith(3), "image")).toBe(3 * MB);
  });

  it("falls back to a positive kind default", () => {
    expect(resolveGeneratedMediaMaxBytes(undefined, "image")).toBeGreaterThan(0);
  });
});

describe("resolveChannelAccountMediaMaxMb", () => {
  const cfg = {
    channels: {
      tg: { mediaMaxMb: 8, accounts: { a1: { mediaMaxMb: 2 }, a2: {} } },
    },
  } as unknown as OpenClawConfig;

  it("prefers account over channel value", () => {
    expect(resolveChannelAccountMediaMaxMb({ cfg, channel: "tg", accountId: "a1" })).toBe(2);
  });

  it("falls back to channel value", () => {
    expect(resolveChannelAccountMediaMaxMb({ cfg, channel: " tg ", accountId: "a2" })).toBe(8);
    expect(resolveChannelAccountMediaMaxMb({ cfg, channel: "tg" })).toBe(8);
  });

  it("returns undefined for unknown channel", () => {
    expect(resolveChannelAccountMediaMaxMb({ cfg, channel: "x", accountId: "a1" })).toBeUndefined();
    expect(resolveChannelAccountMediaMaxMb({ cfg })).toBeUndefined();
  });
});
