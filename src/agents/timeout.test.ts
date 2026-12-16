import { MAX_TIMER_TIMEOUT_MS } from "@openclaw/normalization-core/number-coercion";
import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import { DEFAULT_AGENT_TIMEOUT_MS, resolveAgentTimeoutMs } from "./timeout.js";

const cfgWith = (timeoutSeconds: unknown) =>
  ({ agents: { defaults: { timeoutSeconds } } }) as unknown as OpenClawConfig;

describe("resolveAgentTimeoutMs", () => {
  it("uses the 48h default (timer-clamped) without config", () => {
    expect(resolveAgentTimeoutMs({})).toBe(
      Math.min(DEFAULT_AGENT_TIMEOUT_MS, MAX_TIMER_TIMEOUT_MS),
    );
  });

  it("uses configured timeoutSeconds", () => {
    expect(resolveAgentTimeoutMs({ cfg: cfgWith(90) })).toBe(90_000);
  });

  it("floors fractional config seconds and ignores non-finite values", () => {
    expect(resolveAgentTimeoutMs({ cfg: cfgWith(10.9) })).toBe(10_000);
    expect(resolveAgentTimeoutMs({ cfg: cfgWith(Number.NaN) })).toBe(resolveAgentTimeoutMs({}));
  });

  it("raises config seconds below 1 to one second", () => {
    expect(resolveAgentTimeoutMs({ cfg: cfgWith(0) })).toBe(1000);
  });

  it("prefers overrideMs over overrideSeconds", () => {
    expect(resolveAgentTimeoutMs({ overrideMs: 5000, overrideSeconds: 99 })).toBe(5000);
  });

  it("uses overrideSeconds when no overrideMs", () => {
    expect(resolveAgentTimeoutMs({ overrideSeconds: 7 })).toBe(7000);
  });

  it("treats 0 overrides as no timeout", () => {
    expect(resolveAgentTimeoutMs({ overrideMs: 0 })).toBe(MAX_TIMER_TIMEOUT_MS);
    expect(resolveAgentTimeoutMs({ overrideSeconds: 0 })).toBe(MAX_TIMER_TIMEOUT_MS);
  });

  it("falls back to the default for negative overrides", () => {
    const cfg = cfgWith(30);
    expect(resolveAgentTimeoutMs({ cfg, overrideMs: -1 })).toBe(30_000);
    expect(resolveAgentTimeoutMs({ cfg, overrideSeconds: -5 })).toBe(30_000);
  });

  it("applies minMs and the timer-safe cap", () => {
    expect(resolveAgentTimeoutMs({ overrideMs: 10, minMs: 500 })).toBe(500);
    expect(resolveAgentTimeoutMs({ overrideMs: Number.MAX_SAFE_INTEGER })).toBe(
      MAX_TIMER_TIMEOUT_MS,
    );
  });
});
