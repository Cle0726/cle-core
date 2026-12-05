import { describe, expect, it } from "vitest";
import {
  FROZEN_TIME_MS,
  createFrozenClock,
  formatFrozenClockLabel,
  frozenTimeOffsetMs,
} from "./frozen-clock.js";

describe("createFrozenClock", () => {
  it("defaults to FROZEN_TIME_MS", () => {
    const clock = createFrozenClock();
    expect(clock.now()).toBe(FROZEN_TIME_MS);
  });

  it("never drifts across repeated calls", () => {
    const clock = createFrozenClock();
    const a = clock.now();
    const b = clock.now();
    const c = clock.now();
    expect(a).toBe(b);
    expect(b).toBe(c);
  });

  it("honors an explicit override instant", () => {
    const clock = createFrozenClock(123456);
    expect(clock.now()).toBe(123456);
  });
});

describe("frozenTimeOffsetMs", () => {
  it("returns FROZEN_TIME_MS unchanged for a zero offset", () => {
    expect(frozenTimeOffsetMs(0)).toBe(FROZEN_TIME_MS);
  });

  it("adds whole minutes as milliseconds", () => {
    expect(frozenTimeOffsetMs(1)).toBe(FROZEN_TIME_MS + 60_000);
    expect(frozenTimeOffsetMs(5)).toBe(FROZEN_TIME_MS + 5 * 60_000);
  });

  it("accepts a negative offset", () => {
    expect(frozenTimeOffsetMs(-2)).toBe(FROZEN_TIME_MS - 2 * 60_000);
  });
});

describe("formatFrozenClockLabel", () => {
  it("formats FROZEN_TIME_MS as a stable HH:MM in UTC", () => {
    const label = formatFrozenClockLabel(FROZEN_TIME_MS);
    expect(label).toMatch(/^\d{2}:\d{2}$/);
    // Re-deriving twice from the same instant must be byte-identical.
    expect(formatFrozenClockLabel(FROZEN_TIME_MS)).toBe(label);
  });

  it("pads single-digit hours and minutes with a leading zero", () => {
    // 1970-01-01T03:04:00.000Z
    expect(formatFrozenClockLabel(3 * 3_600_000 + 4 * 60_000)).toBe("03:04");
  });

  it("wraps correctly at midnight", () => {
    // 1970-01-01T00:00:00.000Z
    expect(formatFrozenClockLabel(0)).toBe("00:00");
  });

  it("reflects a frozenTimeOffsetMs shift", () => {
    const base = formatFrozenClockLabel(FROZEN_TIME_MS);
    const shifted = formatFrozenClockLabel(frozenTimeOffsetMs(1));
    expect(shifted).not.toBe(base);
  });
});
