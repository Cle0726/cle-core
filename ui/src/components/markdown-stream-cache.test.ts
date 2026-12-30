/* @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import {
  clearStreamingMarkdownCache,
  isSafeIncrementalMarkdownBoundary,
  renderStableStreamingBlocks,
} from "./markdown-stream-cache.ts";
import {
  toSanitizedMarkdownHtml,
  toStreamingMarkdownHtml,
  toStreamingMarkdownParts,
} from "./markdown.ts";

describe("markdown streaming incremental block cache", () => {
  it("reuses earlier rendered blocks when safe top-level blocks append", () => {
    clearStreamingMarkdownCache();
    const calls: string[] = [];
    const renderChunk = vi.fn((chunk: string) => {
      calls.push(chunk);
      return { html: toSanitizedMarkdownHtml(chunk), pendingMath: false };
    });

    const p1 = "第一段已完成。\n\n";
    const p2 = "```ts\nconst answer = 42;\n```\n\n";
    const p3 = "第三段说明。\n\n";

    const r1 = renderStableStreamingBlocks({
      optionsKey: "k1",
      stableMarkdown: p1,
      parseLimit: 40_000,
      isBlockArt: () => false,
      renderChunk,
    });
    const r2 = renderStableStreamingBlocks({
      optionsKey: "k1",
      stableMarkdown: p1 + p2,
      parseLimit: 40_000,
      isBlockArt: () => false,
      renderChunk,
    });
    const r3 = renderStableStreamingBlocks({
      optionsKey: "k1",
      stableMarkdown: p1 + p2 + p3,
      parseLimit: 40_000,
      isBlockArt: () => false,
      renderChunk,
    });

    expect(calls).toEqual([p1, p2, p3]);
    expect(r2.blocks[0]).toBe(r1.blocks[0]);
    expect(r3.blocks[0]).toBe(r1.blocks[0]);
    expect(r3.blocks[1]).toBe(r2.blocks[1]);
    expect(r3.html).toBe(toSanitizedMarkdownHtml(p1 + p2 + p3));
  });

  it("matches full render output across streaming appends and falls back on reference links or lists", () => {
    clearStreamingMarkdownCache();
    const chunks = [
      "## 标题\n\n第一段文字。\n\n",
      "```python\ndef add(a, b):\n    return a + b\n```\n\n",
      "第二段文字，带行内 `code`。\n\n",
      "| 名称 | 耗时 |\n| --- | --- |\n| 渲染 | 12ms |\n\n",
      "尾巴还在写",
    ];
    let acc = "";
    for (const piece of chunks) {
      acc += piece;
      const parts = toStreamingMarkdownParts(acc);
      expect(parts.join("")).toBe(toStreamingMarkdownHtml(acc));
    }

    // Reference link definition arriving later must re-render the full stable prefix.
    const refBase = "请看[说明][doc]。\n\n";
    const refEnd = "[doc]: https://example.com\n\n";
    toStreamingMarkdownParts(refBase + "继续");
    const withRef = toStreamingMarkdownHtml(refBase + refEnd);
    expect(withRef).toContain("https://example.com");

    // Unsafe boundaries return false.
    expect(isSafeIncrementalMarkdownBoundary("1. 第一项\n\n", "2. 第二项\n\n")).toBe(false);
    expect(isSafeIncrementalMarkdownBoundary("第一段\n\n", "  - 嵌套列表\n\n")).toBe(false);
    expect(isSafeIncrementalMarkdownBoundary("$$\nx = 1\n\n", "y = 2\n$$\n\n")).toBe(false);
  });

  it("does not freeze pending math placeholders into the incremental cache", () => {
    clearStreamingMarkdownCache();
    let cold = true;
    const renderChunk = vi.fn((chunk: string) => ({
      html: cold
        ? `<p class="pk-math-cold">${chunk.trim()}</p>`
        : `<p class="pk-math-ready">${chunk.trim()}</p>`,
      pendingMath: cold,
    }));

    const p1 = "公式一。\n\n";
    const p2 = "公式二。\n\n";
    const first = renderStableStreamingBlocks({
      optionsKey: "math",
      stableMarkdown: p1,
      parseLimit: 40_000,
      isBlockArt: () => false,
      renderChunk,
    });
    expect(first.html).toContain("pk-math-cold");

    cold = false;
    const second = renderStableStreamingBlocks({
      optionsKey: "math",
      stableMarkdown: p1 + p2,
      parseLimit: 40_000,
      isBlockArt: () => false,
      renderChunk,
    });
    expect(second.html).toContain("pk-math-ready");
    expect(second.html).not.toContain("pk-math-cold");
  });
});
