import { describe, expect, it } from "vitest";
import { parseConfigPathArrayIndex } from "./path-array-index.js";

describe("parseConfigPathArrayIndex", () => {
  it("parses canonical non-negative indexes", () => {
    expect(parseConfigPathArrayIndex("0")).toBe(0);
    expect(parseConfigPathArrayIndex("7")).toBe(7);
    expect(parseConfigPathArrayIndex("100000")).toBe(100_000);
  });

  it("rejects non-canonical segments", () => {
    for (const segment of ["", "01", "-1", "1.5", "1e3", " 1", "a"]) {
      expect(parseConfigPathArrayIndex(segment)).toBeUndefined();
    }
  });

  it("rejects indexes above the sparse-write bound", () => {
    expect(parseConfigPathArrayIndex("100001")).toBeUndefined();
    expect(parseConfigPathArrayIndex("99999999999999999999")).toBeUndefined();
  });
});
