// Config path array index tests cover canonical index parsing bounds.
import { describe, expect, it } from "vitest";
import { parseConfigPathArrayIndex } from "./path-array-index.js";

describe("parseConfigPathArrayIndex", () => {
  it.each([
    ["0", 0],
    ["7", 7],
    ["42", 42],
    ["100000", 100_000],
  ])("parses canonical index %s", (segment, expected) => {
    expect(parseConfigPathArrayIndex(segment)).toBe(expected);
  });

  it.each(["", "01", "-1", "1.5", "1e3", " 1", "1 ", "abc", "+1", "0x10", "100001"])(
    "rejects %j",
    (segment) => {
      expect(parseConfigPathArrayIndex(segment)).toBeUndefined();
    },
  );

  it("rejects unsafe integers", () => {
    expect(parseConfigPathArrayIndex("9007199254740993")).toBeUndefined();
  });
});
