// Tests for levenshtein distance helper.
import { describe, expect, it } from "vitest";
import { levenshteinDistance } from "./levenshtein-distance.js";

describe("levenshteinDistance", () => {
  it("returns 0 for identical strings", () => {
    expect(levenshteinDistance("abc", "abc")).toBe(0);
    expect(levenshteinDistance("", "")).toBe(0);
  });

  it("returns the other length when one side is empty", () => {
    expect(levenshteinDistance("", "abcd")).toBe(4);
    expect(levenshteinDistance("abcd", "")).toBe(4);
  });

  it("counts substitutions, insertions and deletions", () => {
    expect(levenshteinDistance("kitten", "sitting")).toBe(3);
    expect(levenshteinDistance("flaw", "lawn")).toBe(2);
    expect(levenshteinDistance("abc", "abd")).toBe(1);
    expect(levenshteinDistance("abc", "abcd")).toBe(1);
  });

  it("is symmetric", () => {
    expect(levenshteinDistance("saturday", "sunday")).toBe(
      levenshteinDistance("sunday", "saturday"),
    );
  });
});
