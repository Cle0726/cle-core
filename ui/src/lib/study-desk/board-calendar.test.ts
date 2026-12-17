// @vitest-environment node
import { describe, expect, it } from "vitest";
import { computeBeijingBoardMeta } from "./board.ts";

describe("computeBeijingBoardMeta", () => {
  it("keeps week 53 through Sunday and rolls over at Beijing midnight", () => {
    const midnight = Date.parse("2021-01-03T16:00:00Z");
    const sunday = computeBeijingBoardMeta(midnight - 1);
    const monday = computeBeijingBoardMeta(midnight);

    expect(sunday.week).toBe(53);
    expect(monday.week).toBe(1);
    expect(sunday.kickerFor("7d")).toBe("最近 7 天 · 12 月 28 日 – 1 月 3 日");
    expect(monday.kickerFor("7d")).toBe("最近 7 天 · 12 月 29 日 – 1 月 4 日");
  });

  it("can start week one in December before the calendar year changes", () => {
    const midnight = Date.parse("2024-12-29T16:00:00Z");
    expect(computeBeijingBoardMeta(midnight - 1).week).toBe(52);
    expect(computeBeijingBoardMeta(midnight).week).toBe(1);
  });

  it("counts today in both windows and includes leap day across the month boundary", () => {
    const midnight = Date.parse("2024-02-29T16:00:00Z");
    const leapDay = computeBeijingBoardMeta(midnight - 1);
    const march = computeBeijingBoardMeta(midnight);

    expect(leapDay.kickerFor("7d")).toBe("最近 7 天 · 2 月 23 日 – 29 日");
    expect(leapDay.kickerFor("30d")).toBe("最近 30 天 · 1 月 31 日 – 2 月 29 日");
    expect(march.kickerFor("7d")).toBe("最近 7 天 · 2 月 24 日 – 3 月 1 日");
    expect(march.kickerFor("30d")).toBe("最近 30 天 · 2 月 1 日 – 3 月 1 日");
  });

  it("shortens a same-month range and keeps non-window labels distinct", () => {
    const meta = computeBeijingBoardMeta(Date.parse("2024-03-29T16:00:00Z"));
    expect(meta.kickerFor("30d")).toBe("最近 30 天 · 3 月 1 日 – 30 日");
    expect(meta.kickerFor("all")).toBe("从开始到今天");
    expect(meta.kickerFor("unknown")).toBe("");
  });
});
