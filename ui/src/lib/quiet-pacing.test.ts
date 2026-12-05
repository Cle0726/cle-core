/* @vitest-environment jsdom */

// K6-17 quiet-pacing: TDD contract for the pure poll-delay tier from
// laolao-quiet.js (super-pinkie main, 160 lines).
import { describe, expect, it } from "vitest";
import {
  IDLE_AFTER_MS,
  IDLE_FLOOR_MS,
  SHORT_POLL_MAX_MS,
  DEEP_AFTER_MS,
  DEEP_FLOOR_MS,
  shouldPaceInterval,
  quietPollDelayFor,
} from "./quiet-pacing.ts";

describe("quiet pacing constants", () => {
  it("matches the injection's idle/deep thresholds", () => {
    expect(IDLE_AFTER_MS).toBe(5_000);
    expect(IDLE_FLOOR_MS).toBe(5_000);
    expect(SHORT_POLL_MAX_MS).toBe(5_000);
    expect(DEEP_AFTER_MS).toBe(60_000);
    expect(DEEP_FLOOR_MS).toBe(30_000);
  });
});

describe("shouldPaceInterval", () => {
  it("only paces short polling intervals", () => {
    expect(shouldPaceInterval(1000)).toBe(true);
    expect(shouldPaceInterval(5000)).toBe(true);
    expect(shouldPaceInterval(5001)).toBe(false);
    expect(shouldPaceInterval(0)).toBe(true);
  });

  it("rejects non-functions / NaN handled by the caller", () => {
    expect(shouldPaceInterval(Number.NaN)).toBe(true);
  });
});

describe("quietPollDelayFor", () => {
  it("keeps the module's own cadence while active", () => {
    expect(quietPollDelayFor(true, 0, 300)).toBe(300);
  });

  it("floors to 5s after 5s idle", () => {
    expect(quietPollDelayFor(true, 5_001, 300)).toBe(5_000);
  });

  it("floors to 30s after 60s idle", () => {
    expect(quietPollDelayFor(true, 60_001, 300)).toBe(30_000);
  });

  it("never shortens a module's own slower cadence", () => {
    expect(quietPollDelayFor(true, 60_001, 45_000)).toBe(45_000);
  });

  it("does not pace when not quiet", () => {
    expect(quietPollDelayFor(false, 120_000, 300)).toBe(300);
  });
});
