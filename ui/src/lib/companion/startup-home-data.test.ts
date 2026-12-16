import { describe, expect, it } from "vitest";
import { formatRelativeWhen } from "./startup-home-data.ts";

describe("startup home recent date labels", () => {
  const now = new Date(2026, 0, 1, 12);
  const limit = 8_640_000_000_000_000;

  it.each([
    limit + 1,
    -limit - 1,
    Number.MAX_SAFE_INTEGER,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.NaN,
    0,
  ])("omits a missing or unrepresentable timestamp (%s)", (at) => {
    expect(formatRelativeWhen(at, now)).toBe("");
  });

  it("retains both inclusive Date boundaries", () => {
    const first = new Date(-limit);
    expect(formatRelativeWhen(-limit, now)).toBe(`${first.getMonth() + 1}月${first.getDate()}日`);
    expect(formatRelativeWhen(limit, now)).toBe("今天");
  });

  it("keeps local calendar labels across New Year's Day", () => {
    expect(formatRelativeWhen(new Date(2026, 0, 2).getTime(), now)).toBe("今天");
    expect(formatRelativeWhen(new Date(2026, 0, 1).getTime(), now)).toBe("今天");
    expect(formatRelativeWhen(new Date(2025, 11, 31, 23, 59).getTime(), now)).toBe("昨天");
    expect(formatRelativeWhen(new Date(2025, 11, 30).getTime(), now)).toBe("12月30日");
  });
});
