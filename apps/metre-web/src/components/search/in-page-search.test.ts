import { describe, expect, it } from "vitest";
import {
  findMatches,
  splitTextForHighlight,
  stepMatchIndex,
} from "./in-page-search.ts";
import type { SearchableItem } from "./in-page-search.ts";

const items: readonly SearchableItem[] = [
  { id: "a", text: "重构侧栏组件" },
  { id: "b", text: "写单测 写文档" },
  { id: "c", text: "部署流水线" },
];

describe("findMatches", () => {
  it("finds a single match in one item", () => {
    expect(findMatches(items, "重构")).toEqual([{ itemId: "a", index: 0 }]);
  });

  it("finds multiple occurrences within the same item in left-to-right order", () => {
    expect(findMatches(items, "写")).toEqual([
      { itemId: "b", index: 0 },
      { itemId: "b", index: 4 },
    ]);
  });

  it("is case-insensitive for latin-script text", () => {
    const latinItems: readonly SearchableItem[] = [{ id: "x", text: "Deploy Pipeline" }];
    expect(findMatches(latinItems, "DEPLOY")).toEqual([{ itemId: "x", index: 0 }]);
  });

  it("returns no matches for a blank query", () => {
    expect(findMatches(items, "   ")).toEqual([]);
  });

  it("returns no matches when nothing matches", () => {
    expect(findMatches(items, "不存在")).toEqual([]);
  });

  it("preserves item order across the whole list", () => {
    const matches = findMatches(items, "部署");
    expect(matches).toEqual([{ itemId: "c", index: 0 }]);
  });
});

describe("in-page match offsets and highlights", () => {
  it("uses original UTF-16 positions even when an earlier letter expands in lowercase", () => {
    const text = "\u0130\u{1F680} MATCH next Match!";
    const query = " match ";
    expect(findMatches([{ id: "x", text }], query)).toEqual([
      { itemId: "x", index: 4 },
      { itemId: "x", index: 15 },
    ]);
    const parts = splitTextForHighlight(text, query);
    expect(parts.filter((part) => part.isMatch).map((part) => part.text)).toEqual(["MATCH", "Match"]);
    expect(parts.map((part) => part.text).join("")).toBe(text);
  });

  it("highlights a literal expanding query without swallowing its neighbor", () => {
    const text = "A\u0130B i\u0307";
    expect(splitTextForHighlight(text, "\u0130")).toEqual([
      { text: "A", isMatch: false },
      { text: "\u0130", isMatch: true },
      { text: "B i\u0307", isMatch: false },
    ]);
    expect(findMatches([{ id: "x", text }], "\u0130")).toEqual([{ itemId: "x", index: 1 }]);
  });

  it("does not cap matches within or across items at the thread find bar's limit", () => {
    const text = "a".repeat(1_001);
    const matches = findMatches([{ id: "x", text }, { id: "y", text: "A" }], "a");
    expect(matches).toHaveLength(1_002);
    expect(matches.slice(-2)).toEqual([
      { itemId: "x", index: 1_000 },
      { itemId: "y", index: 0 },
    ]);
    expect(splitTextForHighlight(text, "a").filter((part) => part.isMatch)).toHaveLength(1_001);
  });
});

describe("stepMatchIndex", () => {
  it("returns null when there are no matches", () => {
    expect(stepMatchIndex(0, null, "next")).toBeNull();
  });

  it("lands on 0 from a null current index regardless of direction", () => {
    expect(stepMatchIndex(5, null, "next")).toBe(0);
    expect(stepMatchIndex(5, null, "previous")).toBe(0);
  });

  it("steps forward and wraps past the last match", () => {
    expect(stepMatchIndex(3, 2, "next")).toBe(0);
  });

  it("steps backward and wraps past the first match", () => {
    expect(stepMatchIndex(3, 0, "previous")).toBe(2);
  });

  it("steps within bounds normally", () => {
    expect(stepMatchIndex(5, 1, "next")).toBe(2);
    expect(stepMatchIndex(5, 1, "previous")).toBe(0);
  });
});

describe("splitTextForHighlight", () => {
  it("returns a single unmatched part for a blank query", () => {
    expect(splitTextForHighlight("重构侧栏", "")).toEqual([
      { text: "重构侧栏", isMatch: false },
    ]);
  });

  it("returns an empty array for empty text and a blank query", () => {
    expect(splitTextForHighlight("", "")).toEqual([]);
  });

  it("splits a middle match into before/match/after parts", () => {
    expect(splitTextForHighlight("重构侧栏组件", "侧栏")).toEqual([
      { text: "重构", isMatch: false },
      { text: "侧栏", isMatch: true },
      { text: "组件", isMatch: false },
    ]);
  });

  it("handles a match at the very start with no leading part", () => {
    expect(splitTextForHighlight("侧栏组件", "侧栏")).toEqual([
      { text: "侧栏", isMatch: true },
      { text: "组件", isMatch: false },
    ]);
  });

  it("handles a match at the very end with no trailing part", () => {
    expect(splitTextForHighlight("组件侧栏", "侧栏")).toEqual([
      { text: "组件", isMatch: false },
      { text: "侧栏", isMatch: true },
    ]);
  });

  it("splits every occurrence when the query repeats", () => {
    expect(splitTextForHighlight("写单测 写文档", "写")).toEqual([
      { text: "写", isMatch: true },
      { text: "单测 ", isMatch: false },
      { text: "写", isMatch: true },
      { text: "文档", isMatch: false },
    ]);
  });

  it("never produces markup, only plain-text parts (not an XSS vector)", () => {
    const parts = splitTextForHighlight("<script>alert(1)</script> 关键字", "关键字");
    for (const part of parts) {
      expect(part.text).not.toContain("<mark>");
    }
    expect(parts.map((p) => p.text).join("")).toBe("<script>alert(1)</script> 关键字");
  });
});
