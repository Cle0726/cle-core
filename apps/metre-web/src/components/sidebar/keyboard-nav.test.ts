import { describe, expect, it } from "vitest";
import { nthVisibleSessionKey, stepSessionKey } from "./keyboard-nav.ts";

const visible = ["s1", "s2", "s3"];

describe("nthVisibleSessionKey", () => {
  it("resolves digit 1 to the first visible session", () => {
    expect(nthVisibleSessionKey(visible, 1)).toBe("s1");
  });

  it("resolves digit 3 to the third visible session", () => {
    expect(nthVisibleSessionKey(visible, 3)).toBe("s3");
  });

  it("returns null when the digit exceeds the visible count", () => {
    expect(nthVisibleSessionKey(visible, 9)).toBeNull();
  });

  it("returns null for digit 0", () => {
    expect(nthVisibleSessionKey(visible, 0)).toBeNull();
  });

  it("returns null for a negative digit", () => {
    expect(nthVisibleSessionKey(visible, -1)).toBeNull();
  });

  it("returns null for a non-integer digit", () => {
    expect(nthVisibleSessionKey(visible, 1.5)).toBeNull();
  });

  it("returns null for digit 10 (outside the 1..9 keyboard contract)", () => {
    expect(nthVisibleSessionKey([...visible, "s4", "s5", "s6", "s7", "s8", "s9", "s10"], 10)).toBeNull();
  });

  it("returns null on an empty visible list", () => {
    expect(nthVisibleSessionKey([], 1)).toBeNull();
  });
});

describe("stepSessionKey", () => {
  it("steps to the next session", () => {
    expect(stepSessionKey(visible, "s1", "next")).toBe("s2");
  });

  it("steps to the previous session", () => {
    expect(stepSessionKey(visible, "s2", "previous")).toBe("s1");
  });

  it("wraps from the last session to the first on next", () => {
    expect(stepSessionKey(visible, "s3", "next")).toBe("s1");
  });

  it("wraps from the first session to the last on previous", () => {
    expect(stepSessionKey(visible, "s1", "previous")).toBe("s3");
  });

  it("returns null when the visible list is empty", () => {
    expect(stepSessionKey([], "s1", "next")).toBeNull();
  });

  it("returns the first visible session when currentKey is null", () => {
    expect(stepSessionKey(visible, null, "next")).toBe("s1");
  });

  it("recovers to the first visible session when currentKey is stale (not in the list)", () => {
    expect(stepSessionKey(visible, "gone", "next")).toBe("s1");
    expect(stepSessionKey(visible, "gone", "previous")).toBe("s1");
  });

  it("handles a single-element list by returning the same key for both directions", () => {
    expect(stepSessionKey(["only"], "only", "next")).toBe("only");
    expect(stepSessionKey(["only"], "only", "previous")).toBe("only");
  });
});
