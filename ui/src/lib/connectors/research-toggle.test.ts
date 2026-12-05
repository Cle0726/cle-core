import { describe, expect, it } from "vitest";
import {
  hasResearchSessionKeyChanged,
  nextResearchArmedState,
  reconcileResearchArmedState,
  revertResearchArmedState,
} from "./research-toggle.ts";

describe("nextResearchArmedState", () => {
  it("flips false to true", () => {
    expect(nextResearchArmedState(false)).toBe(true);
  });

  it("flips true to false", () => {
    expect(nextResearchArmedState(true)).toBe(false);
  });
});

describe("reconcileResearchArmedState", () => {
  it("returns true when the response reports armed: true", () => {
    expect(reconcileResearchArmedState({ armed: true })).toBe(true);
  });

  it("returns false when the response reports armed: false", () => {
    expect(reconcileResearchArmedState({ armed: false })).toBe(false);
  });

  it("returns false when the response has no armed field", () => {
    expect(reconcileResearchArmedState({})).toBe(false);
  });

  it("returns false when the response is undefined", () => {
    expect(reconcileResearchArmedState(undefined)).toBe(false);
  });
});

describe("revertResearchArmedState", () => {
  it("reverts a requested true back to false", () => {
    expect(revertResearchArmedState(true)).toBe(false);
  });

  it("reverts a requested false back to true", () => {
    expect(revertResearchArmedState(false)).toBe(true);
  });
});

describe("hasResearchSessionKeyChanged", () => {
  it("is false when the stored key matches the current key", () => {
    expect(hasResearchSessionKeyChanged("abc", "abc")).toBe(false);
  });

  it("is true when the stored key differs from the current key", () => {
    expect(hasResearchSessionKeyChanged("abc", "xyz")).toBe(true);
  });

  it("is true when there is no stored key yet", () => {
    expect(hasResearchSessionKeyChanged(undefined, "xyz")).toBe(true);
  });
});
