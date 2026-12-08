/**
 * Tests resolved/unresolved note formatting.
 */
import { describe, expect, it } from "vitest";
import { formatResolvedUnresolvedNote } from "./resolution-notes.js";

describe("formatResolvedUnresolvedNote", () => {
  it("returns undefined when both lists are empty", () => {
    expect(formatResolvedUnresolvedNote({ resolved: [], unresolved: [] })).toBeUndefined();
  });

  it("formats only resolved entries", () => {
    expect(formatResolvedUnresolvedNote({ resolved: ["a", "b"], unresolved: [] })).toBe(
      "Resolved: a, b",
    );
  });

  it("formats only unresolved entries", () => {
    expect(formatResolvedUnresolvedNote({ resolved: [], unresolved: ["x"] })).toBe(
      "Unresolved (kept as typed): x",
    );
  });

  it("joins both sections with a newline", () => {
    expect(formatResolvedUnresolvedNote({ resolved: ["a"], unresolved: ["x", "y"] })).toBe(
      "Resolved: a\nUnresolved (kept as typed): x, y",
    );
  });
});
