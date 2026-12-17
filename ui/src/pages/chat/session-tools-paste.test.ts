// Pure-function tests for the composer's long-paste-to-attachment logic
// (K6-26, laolao-session-tools.js "C1 long paste"). Written red-first.

import { describe, expect, it } from "vitest";
import {
  isLongPaste,
  pasteAttachmentName,
  PASTE_CHAR_THRESHOLD,
  PASTE_LINE_THRESHOLD,
} from "./session-tools-paste.ts";

describe("isLongPaste", () => {
  it("is false for short, few-line text", () => {
    expect(isLongPaste("hello world")).toBe(false);
  });

  it("is true once character count exceeds the threshold", () => {
    const text = "a".repeat(PASTE_CHAR_THRESHOLD + 1);
    expect(isLongPaste(text)).toBe(true);
  });

  it("is false exactly at the character threshold", () => {
    const text = "a".repeat(PASTE_CHAR_THRESHOLD);
    expect(isLongPaste(text)).toBe(false);
  });

  it("is true once line count exceeds the threshold even if short", () => {
    const text = Array.from({ length: PASTE_LINE_THRESHOLD + 2 }, () => "x").join("\n");
    expect(isLongPaste(text)).toBe(true);
  });

  it("counts by Unicode code points, not UTF-16 code units (surrogate pairs)", () => {
    // Each of these emoji is 2 UTF-16 code units but 1 code point.
    const text = "\u{1F600}".repeat(PASTE_CHAR_THRESHOLD); // exactly at threshold by code points
    expect(isLongPaste(text)).toBe(false);
    expect(isLongPaste(text + "\u{1F600}")).toBe(true);
  });

  it("treats empty or missing text as not long", () => {
    expect(isLongPaste("")).toBe(false);
    // @ts-expect-error -- defensive against non-string input
    expect(isLongPaste(undefined)).toBe(false);
  });
});

describe("pasteAttachmentName", () => {
  it("names the attachment with a localized character count", () => {
    expect(pasteAttachmentName("a".repeat(2500))).toBe("粘贴的文字 · 2,500 字.txt");
  });

  it("counts by code points for the displayed length", () => {
    expect(pasteAttachmentName("\u{1F600}\u{1F600}")).toBe("粘贴的文字 · 2 字.txt");
  });
});
