// Covers commitment config defaults and overrides.
import { describe, expect, it, vi } from "vitest";
import type { OpenClawConfig } from "../config/config.js";

const resolveUserTimezone = vi.hoisted(() => vi.fn((tz?: string) => `resolved:${tz ?? ""}`));
vi.mock("../agents/date-time.js", () => ({ resolveUserTimezone }));

import {
  DEFAULT_COMMITMENT_EXPIRE_AFTER_HOURS,
  DEFAULT_COMMITMENT_MAX_PER_HEARTBEAT,
  resolveCommitmentTimezone,
  resolveCommitmentsConfig,
} from "./config.js";

const cfgOf = (value: unknown) => value as OpenClawConfig;

describe("resolveCommitmentsConfig", () => {
  it("returns disabled conservative defaults without config", () => {
    const resolved = resolveCommitmentsConfig();
    expect(resolved.enabled).toBe(false);
    expect(resolved.maxPerDay).toBe(3);
    expect(resolved.extraction).toEqual({
      debounceMs: 15_000,
      batchMaxItems: 8,
      queueMaxItems: 64,
      confidenceThreshold: 0.72,
      careConfidenceThreshold: 0.86,
      timeoutSeconds: 45,
    });
  });

  it("only enables when enabled is strictly true", () => {
    expect(resolveCommitmentsConfig(cfgOf({ commitments: { enabled: true } })).enabled).toBe(true);
    expect(resolveCommitmentsConfig(cfgOf({ commitments: { enabled: "true" } })).enabled).toBe(
      false,
    );
  });

  it("floors positive maxPerDay and falls back for invalid values", () => {
    const max = (v: unknown) =>
      resolveCommitmentsConfig(cfgOf({ commitments: { maxPerDay: v } })).maxPerDay;
    expect(max(5.9)).toBe(5);
    expect(max(0)).toBe(3);
    expect(max(-2)).toBe(3);
    expect(max(Number.NaN)).toBe(3);
    expect(max(Number.POSITIVE_INFINITY)).toBe(3);
    expect(max("4")).toBe(3);
  });

  it("exports heartbeat and expiry defaults", () => {
    expect(DEFAULT_COMMITMENT_MAX_PER_HEARTBEAT).toBe(3);
    expect(DEFAULT_COMMITMENT_EXPIRE_AFTER_HOURS).toBe(72);
  });
});

describe("resolveCommitmentTimezone", () => {
  it("passes the configured user timezone through", () => {
    const cfg = cfgOf({ agents: { defaults: { userTimezone: "Asia/Shanghai" } } });
    expect(resolveCommitmentTimezone(cfg)).toBe("resolved:Asia/Shanghai");
    expect(resolveUserTimezone).toHaveBeenLastCalledWith("Asia/Shanghai");
  });

  it("passes undefined when nothing is configured", () => {
    resolveCommitmentTimezone();
    expect(resolveUserTimezone).toHaveBeenLastCalledWith(undefined);
  });
});
