// Event metrics tests cover bounded numeric extraction from provider payloads.
import { describe, expect, it } from "vitest";
import { firstFiniteTalkEventNumber } from "./event-metrics.js";

describe("firstFiniteTalkEventNumber", () => {
  it("returns undefined for a missing record", () => {
    expect(firstFiniteTalkEventNumber(undefined, ["a"])).toBeUndefined();
  });

  it("returns undefined when no keys match", () => {
    expect(firstFiniteTalkEventNumber({ b: 1 }, ["a"])).toBeUndefined();
    expect(firstFiniteTalkEventNumber({ a: 1 }, [])).toBeUndefined();
  });

  it("returns the first matching key in key order", () => {
    expect(firstFiniteTalkEventNumber({ a: 1, b: 2 }, ["b", "a"])).toBe(2);
  });

  it("accepts zero", () => {
    expect(firstFiniteTalkEventNumber({ a: 0 }, ["a"])).toBe(0);
  });

  it("rejects negative, NaN, Infinity and non-number values", () => {
    expect(firstFiniteTalkEventNumber({ a: -1 }, ["a"])).toBeUndefined();
    expect(firstFiniteTalkEventNumber({ a: Number.NaN }, ["a"])).toBeUndefined();
    expect(firstFiniteTalkEventNumber({ a: Number.POSITIVE_INFINITY }, ["a"])).toBeUndefined();
    expect(firstFiniteTalkEventNumber({ a: "5" }, ["a"])).toBeUndefined();
  });

  it("skips invalid values and falls through to the next valid key", () => {
    expect(firstFiniteTalkEventNumber({ a: -1, b: Number.NaN, c: 7 }, ["a", "b", "c"])).toBe(7);
  });
});
