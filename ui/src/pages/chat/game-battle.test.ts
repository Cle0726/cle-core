// K6-22 (game-battle) pure rules ported from super-pinkie
// ui/injections/laolao-game-battle.js. The injection wires a DOM arena; this
// module keeps only the deterministic parts: ult threshold, combo gauge,
// region/species maps, level tone, and monster note wording (hotspot #28).
import { describe, expect, it } from "vitest";
import {
  GUARDIAN_SPECIES,
  LEVEL_TONE,
  REGION_NAME,
  comboGauge,
  monsterNote,
  regionGuardianEnemy,
  ultThreshold,
} from "./game-battle.ts";

describe("game-battle: ult threshold and combo gauge", () => {
  it("defaults the ult threshold to 10 unless the form declares ultThreshold", () => {
    expect(ultThreshold(undefined)).toBe(10);
    expect(ultThreshold({})).toBe(10);
    expect(ultThreshold({ bonus: { kind: "other", value: 5 } })).toBe(10);
    expect(ultThreshold({ bonus: { kind: "ultThreshold", value: 7 } })).toBe(7);
    expect(ultThreshold({ bonus: { kind: "ultThreshold", value: "6" } })).toBe(6);
    // Non-numeric falls back to 10.
    expect(ultThreshold({ bonus: { kind: "ultThreshold", value: "x" } })).toBe(10);
  });

  it("gauge fills toward the threshold and is full only on an exact multiple", () => {
    expect(comboGauge(0, 10)).toEqual({ fill: 0, full: false });
    expect(comboGauge(4, 10)).toEqual({ fill: 0.4, full: false });
    expect(comboGauge(10, 10)).toEqual({ fill: 1, full: true });
    expect(comboGauge(13, 10)).toEqual({ fill: 0.3, full: false });
    expect(comboGauge(20, 10)).toEqual({ fill: 1, full: true });
    // A non-positive threshold is treated as 10 so the gauge never divides by zero.
    expect(comboGauge(5, 0)).toEqual({ fill: 0.5, full: false });
  });
});

describe("game-battle: region/species maps and enemy resolution", () => {
  it("maps every guardian region to a species and names it", () => {
    expect(Object.keys(GUARDIAN_SPECIES)).toEqual([
      "listening",
      "vocab",
      "grammar",
      "reading",
      "translation",
      "writing",
      "other",
    ]);
    expect(GUARDIAN_SPECIES.listening).toBe("echo-bat");
    expect(REGION_NAME.vocab).toBe("词汇森林");
    expect(REGION_NAME.other).toBe("迷雾");
  });

  it("builds a guardian enemy from a world node, levelling every 3 orders", () => {
    const node = { id: "n7", name: "第七关", order: 7 };
    const enemy = regionGuardianEnemy("reading", { name: "阅读图书馆" }, node);
    expect(enemy).toMatchObject({
      kind: "guard",
      id: "n7",
      species: "bookworm",
      name: "阅读图书馆 · 守卫",
      level: 3, // 1 + floor(7/3)
      note: "第七关",
    });
    // Level is capped at 5.
    expect(regionGuardianEnemy("writing", { name: "写作塔" }, { id: "n99", order: 99 }).level).toBe(
      5,
    );
    // Unknown region falls back to "other" species but keeps the region name.
    expect(regionGuardianEnemy("boss", { name: "王座" }, { id: "n1", order: 0 })).toMatchObject({
      species: "fog-puff",
      name: "王座 · 守卫",
    });
  });

  it("falls back to a paper target when there is no node", () => {
    expect(regionGuardianEnemy("vocab", undefined, undefined)).toMatchObject({
      kind: "target",
      name: "纸靶 · 生词",
      level: 1,
    });
    expect(regionGuardianEnemy("notes", undefined, undefined).name).toBe("纸靶 · 笔记");
    expect(regionGuardianEnemy("misc", undefined, undefined).name).toBe("纸靶");
  });

  it("uses a six-entry level tone with the first slot empty", () => {
    expect(LEVEL_TONE).toHaveLength(6);
    expect(LEVEL_TONE[0]).toBe("");
  });
});

describe("game-battle: monster note wording (hotspot #28 history)", () => {
  it("explains a local/offline reorder that does not count as a capture", () => {
    expect(monsterNote({}, { source: "local" })).toBe("碧琪离线 · 原题换了顺序，这次不算收服");
  });

  it("counts wins and tells how many more captures are needed, never negative", () => {
    expect(monsterNote({ wins: 0 })).toBe("第一次讨伐");
    expect(monsterNote({ wins: 1 })).toBe("已打赢 1 次 · 再赢 1 次收服");
    expect(monsterNote({ wins: 2 })).toBe("已打赢 2 次 · 再赢 0 次收服");
    expect(monsterNote({ wins: 5 })).toBe("已打赢 5 次 · 再赢 0 次收服");
  });

  it("rejects a missing monster", () => {
    expect(monsterNote(null)).toBeNull();
  });
});
