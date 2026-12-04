// K6-22 (game-loadout) pure style-table lookup lifted from super-pinkie
// ui/injections/laolao-game-loadout.js: the five style tables and the
// id→style / equipped→style resolvers. No DOM.
import { describe, expect, it } from "vitest";
import {
  COVER,
  HIT,
  PARTICLES,
  RESULT,
  STYLE_TABLES,
  ULT,
  equippedStyle,
  splitStyleId,
  styleOf,
  ultOf,
} from "./game-loadout.ts";

describe("game-loadout: style tables", () => {
  it("exposes the five tables under their slot names", () => {
    expect(Object.keys(STYLE_TABLES)).toEqual(["hit", "particles", "ult", "result", "cover"]);
    expect(STYLE_TABLES.hit).toBe(HIT);
    expect(STYLE_TABLES.particles).toBe(PARTICLES);
    expect(STYLE_TABLES.ult).toBe(ULT);
  });

  it("keeps the hit styles with their palettes and tags", () => {
    expect(HIT.ink).toEqual({
      fx: "ink",
      pal: ["#3A0D18", "#8C1730", "#E8314F"],
      snd: "hit-ink",
      tag: "红笔两道，墨点四溅",
    });
    expect(Object.keys(HIT)).toEqual(["ink", "star", "bubble", "petal", "neon", "stamp"]);
  });

  it("covers, results and particle themes keep their tag wording", () => {
    expect(COVER.kraft.tag).toBe("牛皮纸，粗纤维");
    expect(RESULT.fireworks.tag).toBe("五发烟花，各炸各的颜色");
    expect(PARTICLES.sakura.tag).toBe("樱花纸片慢慢落");
  });
});

describe("game-loadout: id parsing and style resolution", () => {
  it("splits on the first colon", () => {
    expect(splitStyleId("hit:ink")).toEqual(["hit", "ink"]);
    expect(splitStyleId("cover:stamp-rain")).toEqual(["cover", "stamp-rain"]);
    expect(splitStyleId("ink")).toEqual(["", "ink"]);
    expect(splitStyleId("")).toEqual(["", ""]);
    expect(splitStyleId(undefined)).toEqual(["", ""]);
  });

  it("resolves an id to a style with its slot and name", () => {
    expect(styleOf("hit:star")).toEqual({
      slot: "hit",
      name: "star",
      fx: "star",
      pal: ["#FFD36E", "#FF9BC8", "#FFF6DC"],
      snd: "hit-star",
      tag: "星芒炸开，一串玻璃响",
    });
    expect(styleOf("cover:winter")?.board).toBe("#8FB6E8");
  });

  it("returns null for unknown slots, unknown names and empty ids", () => {
    expect(styleOf("bogus:thing")).toBeNull();
    expect(styleOf("hit:nope")).toBeNull();
    expect(styleOf("")).toBeNull();
    expect(styleOf(null)).toBeNull();
  });
});

describe("game-loadout: equipped style and ult resolution", () => {
  it("returns the equipped style, or null if nothing is equipped", () => {
    expect(equippedStyle("hit", { hit: "hit:neon" })).toMatchObject({ slot: "hit", name: "neon" });
    expect(equippedStyle("hit", {})).toBeNull();
    expect(equippedStyle("hit", undefined)).toBeNull();
  });

  it("an equipped ult overrides the form preset; otherwise fall back to the form", () => {
    expect(ultOf({ ult: "burst", palette: ["#a", "#b", "#c"] }, { ult: "ult:stamp" })).toEqual({
      preset: "stamp",
      palette: ULT.stamp.pal,
      item: true,
    });
    expect(ultOf({ ult: "warp", palette: ["#1", "#2", "#3"] }, {})).toEqual({
      preset: "warp",
      palette: ["#1", "#2", "#3"],
      item: false,
    });
    // A form with no ult preset defaults to "burst".
    expect(ultOf({}, undefined)).toEqual({ preset: "burst", palette: undefined, item: false });
  });
});
