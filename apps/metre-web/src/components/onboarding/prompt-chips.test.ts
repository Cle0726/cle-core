import { describe, expect, it } from "vitest";
import {
  isChipNavKey,
  nextChipIndex,
  resolveChipPrompt,
  type PromptChip,
} from "./prompt-chips.js";

const CHIPS: readonly PromptChip[] = [
  { id: "a", label: "\u82af\u7247 A", prompt: "\u63d0\u793a\u8bcd A" },
  { id: "b", label: "\u82af\u7247 B", prompt: "\u63d0\u793a\u8bcd B" },
  { id: "c", label: "\u82af\u7247 C", prompt: "\u63d0\u793a\u8bcd C" },
];

describe("isChipNavKey", () => {
  it("recognizes the four navigation keys", () => {
    expect(isChipNavKey("ArrowLeft")).toBe(true);
    expect(isChipNavKey("ArrowRight")).toBe(true);
    expect(isChipNavKey("Home")).toBe(true);
    expect(isChipNavKey("End")).toBe(true);
  });

  it("rejects other keys", () => {
    expect(isChipNavKey("Enter")).toBe(false);
    expect(isChipNavKey("a")).toBe(false);
    expect(isChipNavKey("ArrowUp")).toBe(false);
  });
});

describe("nextChipIndex", () => {
  it("returns the current index unchanged for an empty chip list", () => {
    expect(nextChipIndex([], 0, "ArrowRight")).toBe(0);
    expect(nextChipIndex([], 2, "Home")).toBe(2);
  });

  it("moves right and clamps at the last index", () => {
    expect(nextChipIndex(CHIPS, 0, "ArrowRight")).toBe(1);
    expect(nextChipIndex(CHIPS, 2, "ArrowRight")).toBe(2);
  });

  it("moves left and clamps at zero", () => {
    expect(nextChipIndex(CHIPS, 2, "ArrowLeft")).toBe(1);
    expect(nextChipIndex(CHIPS, 0, "ArrowLeft")).toBe(0);
  });

  it("Home jumps to the first index regardless of current position", () => {
    expect(nextChipIndex(CHIPS, 2, "Home")).toBe(0);
  });

  it("End jumps to the last index regardless of current position", () => {
    expect(nextChipIndex(CHIPS, 0, "End")).toBe(2);
  });

  it("clamps an out-of-range current index before moving", () => {
    expect(nextChipIndex(CHIPS, 99, "ArrowLeft")).toBe(1);
    expect(nextChipIndex(CHIPS, -5, "ArrowRight")).toBe(1);
  });
});

describe("resolveChipPrompt", () => {
  it("returns the prompt text for a matching chip id", () => {
    expect(resolveChipPrompt(CHIPS, "b")).toBe("\u63d0\u793a\u8bcd B");
  });

  it("returns null for an unknown chip id", () => {
    expect(resolveChipPrompt(CHIPS, "missing")).toBeNull();
  });

  it("returns null for an empty chip list", () => {
    expect(resolveChipPrompt([], "a")).toBeNull();
  });
});
