// K6-18 settings family: pure model ported from laolao-power-settings.js.
import { describe, expect, it } from "vitest";
import {
  POWER_BASIC_GROUP,
  POWER_GROUPS,
  POWER_LEVELS,
  charsLabel,
  compactNumber,
  customLine,
  levelTitle,
  powerSummary,
} from "./power-settings-model.ts";

describe("POWER_LEVELS", () => {
  it("keeps the three levels in order with the standard default badge", () => {
    expect(POWER_LEVELS.map((level) => level.id)).toEqual(["saver", "standard", "max"]);
    expect(POWER_LEVELS.find((level) => level.id === "standard")?.badge).toBe("默认");
    expect(levelTitle("max")).toBe("全开");
    expect(levelTitle("nope")).toBe("标准");
  });
});

describe("POWER_GROUPS", () => {
  it("keeps the everyday switches up front and every keyed row in a folded group", () => {
    expect(POWER_GROUPS.map((group) => group.id)).toEqual([
      POWER_BASIC_GROUP,
      "render",
      "history",
      "warmup",
    ]);
    expect(POWER_GROUPS[0].rows.map((row) => row.kind)).toEqual(["auto", "motion", "ambient"]);
    expect(POWER_GROUPS.every((group) => !Object.hasOwn(group, "icon"))).toBe(true);
    const keyed = POWER_GROUPS.flatMap((group) => group.rows)
      .filter((row) => "key" in row)
      .map((row) => (row as { key: string }).key);
    expect(keyed).toEqual([
      "effects.ambientFps",
      "effects.particles",
      "render.pixelRatio",
      "ink.scale",
      "history.liveWindow",
      "history.pageSize",
      "history.scanPages",
      "history.maxChars",
      "process.maxCards",
      "process.maxText",
      "warmup.idleRoutes",
      "warmup.maxRoutes",
    ]);
  });

  it("formats keyed row labels the way the injection did", () => {
    const find = (key: string) =>
      POWER_GROUPS.flatMap((group) => group.rows).find(
        (row) => "key" in row && (row as { key: string }).key === key,
      ) as { label: (value: unknown) => string };
    expect(find("render.pixelRatio").label("native")).toBe("原生");
    expect(find("render.pixelRatio").label("low")).toBe("低（1×）");
    expect(find("warmup.idleRoutes").label(0)).toBe("不备");
    expect(find("history.maxChars").label(500_000)).toBe("50 万 字");
    expect(find("effects.particles").label(0.5)).toBe("0.5×");
  });
});

describe("number formatting", () => {
  it("shows 万 at 10000 and up", () => {
    expect(compactNumber(9999)).toBe("9999");
    expect(compactNumber(10000)).toBe("1 万");
    expect(compactNumber(500_000)).toBe("50 万");
    expect(charsLabel(120_000)).toBe("12 万 字");
  });
});

describe("summary", () => {
  it("falls back to standard with zero changes when tuning is missing", () => {
    expect(powerSummary(null)).toEqual({ level: "standard", title: "标准", changed: 0 });
  });

  it("reports the current level title and override count", () => {
    expect(powerSummary({ level: "max", overrides: { a: 1, b: 2 } })).toEqual({
      level: "max",
      title: "全开",
      changed: 2,
    });
  });

  it("renders the custom line only when something changed", () => {
    expect(customLine("standard", 0)).toBe("");
    expect(customLine("saver", 3)).toBe("在「省着用」的基础上，你单独改了 3 项。");
    expect(customLine("unknown", 1)).toBe("在「标准」的基础上，你单独改了 1 项。");
  });
});
