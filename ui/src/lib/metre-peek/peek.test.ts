import { describe as suite, expect, it } from "vitest";
import { clip, computePlacement, modelName, peekState, stamp } from "./peek.ts";

suite("clip", () => {
  it("returns short text unchanged", () => {
    expect(clip("hello world")).toBe("hello world");
  });

  it("collapses internal whitespace and trims", () => {
    expect(clip("  hello   \n\n world  ")).toBe("hello world");
  });

  it("truncates with an ellipsis past the default max (160)", () => {
    const long = "x".repeat(200);
    const result = clip(long);
    expect(result.length).toBe(160);
    expect(result.endsWith("…")).toBe(true);
    expect(result.slice(0, 159)).toBe("x".repeat(159));
  });

  it.each(["🎵", "𠀀"])("omits %s if the ellipsis would bisect its UTF-16 pair", (symbol) => {
    const prefix = "字".repeat(158);
    expect(clip(prefix + symbol + "!")).toBe(prefix + "…");
    expect(clip(prefix + symbol)).toBe(prefix + symbol);
  });

  it("keeps a whole pair that fits immediately before the ellipsis", () => {
    const prefix = "a".repeat(157) + "🎵";
    expect(clip(prefix + "bc")).toBe(prefix + "…");
  });

  it("reserves the ellipsis after normalizing whitespace at a custom limit", () => {
    expect(clip(" 甲 \n\t 乙🎵! ", 5)).toBe("甲 乙…");
    expect(clip("🎵x", 2)).toBe("…");
    expect(clip("🎵xy", 3)).toBe("🎵…");
  });

  it("respects a custom max", () => {
    expect(clip("hello world", 5)).toBe("hell…");
  });

  it("treats null/undefined as an empty string", () => {
    expect(clip(null)).toBe("");
    expect(clip(undefined)).toBe("");
  });

  it("does not truncate text exactly at the max length", () => {
    const exact = "x".repeat(160);
    expect(clip(exact)).toBe(exact);
  });
});

suite("stamp", () => {
  it("passes a finite number through unchanged", () => {
    expect(stamp(1_700_000_000_000)).toBe(1_700_000_000_000);
  });

  it("treats a numeric 0 as 0 (falsy fallback, matches legacy `|| 0`)", () => {
    expect(stamp(0)).toBe(0);
  });

  it("parses an ISO date string", () => {
    expect(stamp("2026-01-01T00:00:00.000Z")).toBe(Date.parse("2026-01-01T00:00:00.000Z"));
  });

  it("parses a Date instance", () => {
    const d = new Date("2026-06-15T12:00:00.000Z");
    expect(stamp(d)).toBe(d.getTime());
  });

  it("falls back to 0 for an unparseable value", () => {
    expect(stamp("not a date")).toBe(0);
  });

  it("falls back to 0 for null/undefined", () => {
    expect(stamp(null)).toBe(0);
    expect(stamp(undefined)).toBe(0);
  });
});

suite("modelName", () => {
  it("strips a vendor/ prefix", () => {
    expect(modelName("anthropic/claude-opus")).toBe("claude-opus");
  });

  it("strips only up to the last slash when there are several", () => {
    expect(modelName("mm/aws-quick/claude-opus-4")).toBe("claude-opus-4");
  });

  it("returns the trimmed input unchanged when there is no slash", () => {
    expect(modelName("  gpt-5  ")).toBe("gpt-5");
  });

  it("returns an empty string for null/undefined/empty", () => {
    expect(modelName(null)).toBe("");
    expect(modelName(undefined)).toBe("");
    expect(modelName("")).toBe("");
  });
});

suite("peekState", () => {
  it("maps known keys to their Chinese label", () => {
    expect(peekState("running")).toBe("在跑");
    expect(peekState("waiting")).toBe("等你");
    expect(peekState("error")).toBe("出错");
  });

  it("returns an empty string for an unknown key", () => {
    expect(peekState("done")).toBe("");
  });

  it("returns an empty string for null/undefined/empty", () => {
    expect(peekState(null)).toBe("");
    expect(peekState(undefined)).toBe("");
    expect(peekState("")).toBe("");
  });
});

suite("computePlacement", () => {
  const viewport = { viewportWidth: 1200, viewportHeight: 800 };

  it("places the card to the right of the sidebar, top-aligned with the row, when it fits", () => {
    const r = computePlacement({
      boxWidth: 260,
      boxHeight: 120,
      rowTop: 300,
      sideRight: 240,
      ...viewport,
    });
    expect(r).toEqual({ left: 248, top: 300 });
  });

  it("clamps left to the viewport's right edge (minus gap) when it would overflow", () => {
    const r = computePlacement({
      boxWidth: 260,
      boxHeight: 120,
      rowTop: 300,
      sideRight: 1100,
      ...viewport,
    });
    expect(r.left).toBe(1200 - 260 - 8);
  });

  it("clamps top to the gap when the row is above the top edge", () => {
    const r = computePlacement({
      boxWidth: 260,
      boxHeight: 120,
      rowTop: -50,
      sideRight: 240,
      ...viewport,
    });
    expect(r.top).toBe(8);
  });

  it("clamps top so the card never runs off the bottom edge", () => {
    const r = computePlacement({
      boxWidth: 260,
      boxHeight: 120,
      rowTop: 790,
      sideRight: 240,
      ...viewport,
    });
    expect(r.top).toBe(800 - 120 - 8);
  });

  it("uses a gap of 8 by default and honors a custom gap when given", () => {
    const withDefault = computePlacement({
      boxWidth: 100,
      boxHeight: 50,
      rowTop: 10,
      sideRight: 10,
      ...viewport,
    });
    const withCustom = computePlacement({
      boxWidth: 100,
      boxHeight: 50,
      rowTop: 10,
      sideRight: 10,
      ...viewport,
      gap: 20,
    });
    expect(withDefault.left).toBe(10 + 8);
    expect(withCustom.left).toBe(10 + 20);
  });

  it("rounds fractional coordinates", () => {
    const r = computePlacement({
      boxWidth: 260.4,
      boxHeight: 120.6,
      rowTop: 300.5,
      sideRight: 240.2,
      ...viewport,
    });
    expect(Number.isInteger(r.left)).toBe(true);
    expect(Number.isInteger(r.top)).toBe(true);
  });
});
