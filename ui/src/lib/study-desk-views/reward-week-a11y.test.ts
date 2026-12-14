/* @vitest-environment jsdom */
import { assert, describe, expect, it, vi } from "vitest";
import { createRewardController, type RewardStreakSpec } from "./reward.ts";

function renderWeek(spec: RewardStreakSpec, host = document.createElement("div")) {
  const unexpected = vi.fn((): never => {
    throw new Error("A static week must not use effects or storage");
  });
  const controller = createRewardController({
    getMotion: unexpected,
    getStickerSrc: unexpected,
    storage: { getItem: unexpected },
  });
  // Build only the static fragment. Never invoke the returned stamp action.
  controller.stampStreak(host, spec);
  expect(unexpected).not.toHaveBeenCalled();
  const row = host.querySelector<HTMLElement>(".pk-week");
  assert.isNotNull(row);
  return {
    host,
    row,
    cells: [...row.querySelectorAll<HTMLElement>(".pk-week-cell")],
    images: [...row.querySelectorAll('[role="img"]')].map((day) => day.getAttribute("aria-label")),
  };
}

describe("static weekly streak", () => {
  it("keeps the separate day count and names each day instead of one unnamed image", () => {
    const { host, row, cells, images } = renderWeek({
      days: 3,
      weekKind: ["stamped", "leave", "stamped", "open", "future", "future", "future"],
      caption: "连续 3 天",
    });
    expect(host.querySelector(".pk-seal[role=img]")?.getAttribute("aria-label")).toBe("连续 3 天");
    expect(host.querySelector(".pk-seal-cap")?.textContent).toBe("连续 3 天");
    expect(row.closest('[role="img"]')).toBeNull();
    expect(cells.map((day) => day.textContent)).toEqual(["一", "二", "三", "四", "五", "六", "日"]);
    expect(cells.every((day) => day.tabIndex === -1)).toBe(true);
    expect(images).toEqual([
      "周一 已盖章",
      "周二 请假",
      "周三 已盖章",
      "周四 还没盖",
      "周五 还没到",
      "周六 还没到",
      "周日 还没到",
    ]);
  });

  it.each([{ leave: [1, 5] }, { leave: [false, true, false, false, false, true, false] }])(
    "keeps index and flag leave marks distinct from completed days: $leave",
    ({ leave }) => {
      const { images } = renderWeek({
        week: [true, false, false, true, false, true, false],
        leave,
      });
      expect(images).toEqual([
        "周一 已盖章",
        "周二 请假",
        "周三 还没盖",
        "周四 已盖章",
        "周五 还没盖",
        "周六 请假",
        "周日 还没盖",
      ]);
    },
  );

  it("replaces stale names and gives explicit day states priority over the old arrays", () => {
    const { host } = renderWeek({ week: Array<boolean>(7).fill(true) });
    const { cells, images } = renderWeek(
      { weekKind: ["leave", "stamped", "open", "future"], week: [true, true, true], leave: [1] },
      host,
    );
    expect(cells.map((day) => day.dataset.state)).toEqual([
      "leave",
      "stamped",
      "open",
      "future",
      "open",
      "open",
      "open",
    ]);
    expect(images).toEqual([
      "周一 请假",
      "周二 已盖章",
      "周三 还没盖",
      "周四 还没到",
      "周五 还没盖",
      "周六 还没盖",
      "周日 还没盖",
    ]);
    expect(host.querySelectorAll(".pk-week")).toHaveLength(1);
  });
});
