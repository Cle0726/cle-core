import { describe, expect, it } from "vitest";
import { formatSidebarTimestamp } from "./relative-time.ts";

const NOW = new Date("2026-12-07T10:00:00").getTime();

describe("formatSidebarTimestamp", () => {
  it('returns "刚刚" for a timestamp under one minute old', () => {
    expect(formatSidebarTimestamp(NOW - 10_000, NOW)).toBe("刚刚");
  });

  it('returns "刚刚" for a timestamp exactly at now', () => {
    expect(formatSidebarTimestamp(NOW, NOW)).toBe("刚刚");
  });

  it('returns "刚刚" for a slightly-future timestamp (clock skew)', () => {
    expect(formatSidebarTimestamp(NOW + 5_000, NOW)).toBe("刚刚");
  });

  it("returns N 分钟前 for a timestamp between one and sixty minutes old", () => {
    expect(formatSidebarTimestamp(NOW - 2 * 60_000, NOW)).toBe("2 分钟前");
    expect(formatSidebarTimestamp(NOW - 59 * 60_000, NOW)).toBe("59 分钟前");
  });

  it("returns a zero-padded HH:MM for a timestamp an hour or more old", () => {
    const threeHoursAgo = NOW - 3 * 60 * 60_000; // same day, 07:00
    expect(formatSidebarTimestamp(threeHoursAgo, NOW)).toBe("07:00");
  });

  it("returns HH:MM (not a relative count) for a timestamp from an earlier day", () => {
    const yesterday = new Date("2026-12-06T03:00:00").getTime();
    expect(formatSidebarTimestamp(yesterday, NOW)).toBe("03:00");
  });

  it("pads single-digit hours and minutes", () => {
    const at = new Date("2026-12-07T05:04:00").getTime();
    const later = new Date("2026-12-07T10:00:00").getTime();
    expect(formatSidebarTimestamp(at, later)).toBe("05:04");
  });

  it("returns an empty string for a missing or non-finite timestamp", () => {
    expect(formatSidebarTimestamp(undefined, NOW)).toBe("");
    expect(formatSidebarTimestamp(null, NOW)).toBe("");
    expect(formatSidebarTimestamp(Number.NaN, NOW)).toBe("");
  });
});

describe("formatSidebarTimestamp malformed clocks", () => {
  it("does not show NaN:NaN for a finite epoch outside the Date range", () => {
    expect(formatSidebarTimestamp(-8.64e15 - 1, NOW)).toBe("");
    expect(formatSidebarTimestamp(8.64e15 + 1, NOW)).toBe("");
  });

  it("omits the label when the reference clock is invalid", () => {
    expect(formatSidebarTimestamp(NOW - 2 * 60_000, Number.NaN)).toBe("");
    expect(formatSidebarTimestamp(NOW, Number.POSITIVE_INFINITY)).toBe("");
  });
});
