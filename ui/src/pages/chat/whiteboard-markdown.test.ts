import { describe, expect, it } from "vitest";
import {
  layoutWhiteboardMarkdown,
  looksLikeMarkdown,
  parseInlineMarkdown,
  parseWhiteboardMarkdown,
  prepareMarkdownImportNotes,
  splitSpansByKeyword,
} from "./whiteboard-markdown.ts";

const fixedMeasure = (s: string, fontSize: number) => s.length * fontSize * 0.6;

describe("whiteboard-markdown", () => {
  it("detects markdown syntax without matching plain short notes", () => {
    expect(looksLikeMarkdown("普通便签")).toBe(false);
    expect(looksLikeMarkdown("# T6 方案设计汇报")).toBe(true);
    expect(looksLikeMarkdown("**P1 · 开场**")).toBe(true);
    expect(looksLikeMarkdown("这里有 `A3` 针脚和 ==重点==")).toBe(true);
    expect(looksLikeMarkdown("> 引用说明")).toBe(true);
    expect(looksLikeMarkdown("- 第一条")).toBe(true);
  });

  it("parses headings, quotes, lists, dividers, and inline keyword styles", () => {
    const blocks = parseWhiteboardMarkdown(
      "# 标题\n\n> 备注\n\n---\n\n**P1 · 开场** 用 `0.60 毫米` 和 ==盲区==\n- 条目一",
    );
    expect(blocks.map((b) => b.kind)).toEqual([
      "heading",
      "blank",
      "quote",
      "blank",
      "hr",
      "blank",
      "paragraph",
      "list",
    ]);
    const inline = parseInlineMarkdown("**P1 · 开场** 用 `0.60 毫米` 和 ==盲区==");
    expect(inline.map((s) => [s.style, s.text])).toEqual([
      ["bold", "P1 · 开场"],
      ["plain", " 用 "],
      ["code", "0.60 毫米"],
      ["plain", " 和 "],
      ["mark", "盲区"],
    ]);
  });

  it("splits spans case-insensitively and reports match coordinates during layout", () => {
    const split = splitSpansByKeyword(parseInlineMarkdown("**A3 针脚** 到 a3 孔"), "A3");
    expect(split.filter((s) => s.match).map((s) => s.text)).toEqual(["A3", "a3"]);

    const layout = layoutWhiteboardMarkdown(
      "# 汇报\n\n**P1 · 开场**\nA3 针脚低 0.60 毫米，再查 A3 到 B3。",
      { x: 100, y: 50, w: 480, h: 400, measure: fixedMeasure, keyword: "A3" },
    );
    expect(layout.truncated).toBe(false);
    expect(layout.matches).toHaveLength(2);
    expect(layout.totalHeight).toBeGreaterThan(80);
  });

  it("prepares imported markdown files with filename heading when absent and splits oversized docs", () => {
    expect(prepareMarkdownImportNotes("讲稿.md", "正文内容")).toEqual(["# 讲稿\n\n正文内容"]);
    expect(prepareMarkdownImportNotes("讲稿.md", "# 已有标题\n\n正文")).toEqual([
      "# 已有标题\n\n正文",
    ]);
    const parts = prepareMarkdownImportNotes("大文档.md", "# 标题\n\n" + "A".repeat(120), 60);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 60)).toBe(true);
  });
});
