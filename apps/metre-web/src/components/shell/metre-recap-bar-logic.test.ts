import { describe, expect, it } from "vitest";
import {
  hasMultipleLines,
  monthLabel,
  RECAP_BAR_HEIGHT_PX,
  RECAP_BAR_STAGE_OVERLAP_PX,
} from "./metre-recap-bar-logic.ts";

describe("monthLabel", () => {
  it("formats a YYYY-MM month as a short Chinese label", () => {
    expect(monthLabel("2026-11")).toBe("11月");
    expect(monthLabel("2026-01")).toBe("1月");
  });

  it("falls back to the raw string when it cannot parse a month number", () => {
    expect(monthLabel("")).toBe("");
    expect(monthLabel("bogus")).toBe("bogus");
  });
});

describe("hasMultipleLines", () => {
  it("is false for zero or one line", () => {
    expect(hasMultipleLines({ lines: [] })).toBe(false);
    expect(hasMultipleLines({ lines: ["one"] })).toBe(false);
  });

  it("is true for two or more lines", () => {
    expect(hasMultipleLines({ lines: ["one", "two"] })).toBe(true);
  });
});

describe("recap bar layout constants", () => {
  it("keeps the documented collapsed height and zero stage overlap", () => {
    expect(RECAP_BAR_HEIGHT_PX).toBe(52);
    expect(RECAP_BAR_STAGE_OVERLAP_PX).toBe(0);
  });
});
