import { describe, expect, it } from "vitest";
import {
  clip,
  parseResult,
  sourceLabel,
  sourcesFor,
  sourcesRowLabel,
  textOf,
} from "./metre-cite.js";
import type { HistoryItem } from "./metre-cite.js";

describe("clip", () => {
  it("collapses whitespace and strips <<<...>>> markers", () => {
    expect(clip("  a   b  ")).toBe("a b");
    expect(clip("a<<<secret>>>b")).toBe("a b");
  });

  it("truncates by code point with an ellipsis when over n", () => {
    expect(clip("abcdef", 4)).toBe("abc…");
    expect(clip("abc", 4)).toBe("abc");
  });

  it("n of 0 or undefined disables truncation", () => {
    expect(clip("abcdef", 0)).toBe("abcdef");
    expect(clip("abcdef")).toBe("abcdef");
  });

  it("treats a falsy value as an empty string", () => {
    expect(clip(null)).toBe("");
    expect(clip(undefined)).toBe("");
  });
});

describe("textOf", () => {
  it("returns a string content as-is", () => {
    expect(textOf({ content: "hello" })).toBe("hello");
  });

  it("joins text parts of an array content, skipping non-text parts", () => {
    expect(
      textOf({
        content: [
          { type: "text", text: "a" },
          { type: "image", url: "x" },
          { type: "text", text: "b" },
        ],
      }),
    ).toBe("a\nb");
  });

  it("falls back to the text field when content is neither a string nor an array", () => {
    expect(textOf({ text: "fallback" })).toBe("fallback");
    expect(textOf({ content: 5, text: "fallback" })).toBe("fallback");
  });

  it("returns an empty string for null/undefined input or no usable field", () => {
    expect(textOf(null)).toBe("");
    expect(textOf(undefined)).toBe("");
    expect(textOf({})).toBe("");
  });
});

describe("parseResult", () => {
  it("extracts url/title/snippet from a JSON array of objects", () => {
    const item: HistoryItem = {
      content: JSON.stringify([
        { url: "https://example.com/a", title: "A", snippet: "about a" },
        { link: "https://example.com/b", name: "B", description: "about b" },
      ]),
    };
    expect(parseResult(item)).toEqual([
      { url: "https://example.com/a", host: "example.com", title: "A", snippet: "about a" },
      { url: "https://example.com/b", host: "example.com", title: "B", snippet: "about b" },
    ]);
  });

  it("walks nested objects to find url fields at depth", () => {
    const item: HistoryItem = {
      content: JSON.stringify({
        results: [{ nested: { href: "https://example.com/c", summary: "s" } }],
      }),
    };
    expect(parseResult(item)).toEqual([
      { url: "https://example.com/c", host: "example.com", title: "", snippet: "s" },
    ]);
  });

  it("strips a leading www. from the host", () => {
    const item: HistoryItem = { content: JSON.stringify([{ url: "https://www.example.com/x" }]) };
    expect(parseResult(item)[0]?.host).toBe("example.com");
  });

  it("drops non-http(s) URLs", () => {
    const item: HistoryItem = {
      content: JSON.stringify([{ url: "ftp://example.com/x" }, { url: "javascript:alert(1)" }]),
    };
    expect(parseResult(item)).toEqual([]);
  });

  it("merges duplicate URLs, keeping the first non-empty title/snippet", () => {
    const item: HistoryItem = {
      content: JSON.stringify([
        { url: "https://example.com/a", title: "", snippet: "" },
        { url: "https://example.com/a", title: "A", snippet: "about a" },
      ]),
    };
    expect(parseResult(item)).toEqual([
      { url: "https://example.com/a", host: "example.com", title: "A", snippet: "about a" },
    ]);
  });

  it("falls back to a bare-URL regex scan when the body isn't JSON", () => {
    const item: HistoryItem = {
      content: "see https://example.com/page and http://other.org/y for details",
    };
    expect(parseResult(item).map((s) => s.url)).toEqual([
      "https://example.com/page",
      "http://other.org/y",
    ]);
  });

  it("returns an empty array when nothing parses", () => {
    expect(parseResult({ content: "no links here" })).toEqual([]);
  });
});

describe("sourcesFor", () => {
  const webResult = (url: string): HistoryItem => ({
    role: "toolresult",
    toolName: "web_search",
    content: JSON.stringify([{ url }]),
  });

  it("collects web-tool results between the last user turn and the given index", () => {
    const history: HistoryItem[] = [
      { role: "user", content: "question" },
      webResult("https://example.com/a"),
      { role: "assistant", content: "answer" },
    ];
    expect(sourcesFor(history, 2).map((s) => s.url)).toEqual(["https://example.com/a"]);
  });

  it("ignores tool results from a prior turn", () => {
    const history: HistoryItem[] = [
      { role: "user", content: "first question" },
      webResult("https://example.com/old"),
      { role: "assistant", content: "first answer" },
      { role: "user", content: "second question" },
      webResult("https://example.com/new"),
      { role: "assistant", content: "second answer" },
    ];
    expect(sourcesFor(history, 5).map((s) => s.url)).toEqual(["https://example.com/new"]);
  });

  it("skips tool results from a non-web tool", () => {
    const history: HistoryItem[] = [
      { role: "user", content: "q" },
      {
        role: "toolresult",
        toolName: "run_python",
        content: JSON.stringify([{ url: "https://example.com/z" }]),
      },
      { role: "assistant", content: "a" },
    ];
    expect(sourcesFor(history, 2)).toEqual([]);
  });

  it("treats an internal-marker user message as not starting a fresh turn", () => {
    const history: HistoryItem[] = [
      { role: "user", content: "question" },
      webResult("https://example.com/a"),
      { role: "user", content: "【来自关联会话的消息】ping" },
      { role: "assistant", content: "answer" },
    ];
    expect(sourcesFor(history, 3).map((s) => s.url)).toEqual(["https://example.com/a"]);
  });

  it("merges the same URL seen across multiple tool results in the turn", () => {
    const history: HistoryItem[] = [
      { role: "user", content: "q" },
      webResult("https://example.com/dup"),
      webResult("https://example.com/dup"),
      { role: "assistant", content: "a" },
    ];
    expect(sourcesFor(history, 3)).toHaveLength(1);
  });

  it("caps at 12 sources", () => {
    const urls = Array.from({ length: 20 }, (_, i) => `https://example.com/${i}`);
    const history: HistoryItem[] = [
      { role: "user", content: "q" },
      {
        role: "toolresult",
        toolName: "web_search",
        content: JSON.stringify(urls.map((url) => ({ url }))),
      },
      { role: "assistant", content: "a" },
    ];
    expect(sourcesFor(history, 2)).toHaveLength(12);
  });

  // Legacy laolao-metre-cite.js: with no user message before `index` the
  // backwards walk stops at 0 and the forward walk starts from the top.
  it("walks from the top of history when no user message precedes the index", () => {
    const history: HistoryItem[] = [webResult("https://example.com/a")];
    expect(sourcesFor(history, 0).map((s) => s.url)).toEqual(["https://example.com/a"]);
  });

  it("collects a paged window that starts mid-turn", () => {
    const history: HistoryItem[] = [
      webResult("https://example.com/a"),
      { role: "user", content: "【就在这里继续】" },
      webResult("https://example.com/b"),
      { role: "assistant", content: "answer" },
    ];
    expect(sourcesFor(history, 3).map((s) => s.url)).toEqual([
      "https://example.com/a",
      "https://example.com/b",
    ]);
  });

  it("uses the given parse function for each web-tool result", () => {
    const result = webResult("https://example.com/a");
    const history: HistoryItem[] = [{ role: "user", content: "q" }, result];
    const seen: HistoryItem[] = [];
    const parse = (item: HistoryItem) => {
      seen.push(item);
      return [{ url: "https://cached.example/", host: "cached.example", title: "", snippet: "" }];
    };
    expect(sourcesFor(history, 1, parse).map((s) => s.url)).toEqual(["https://cached.example/"]);
    expect(seen).toEqual([result]);
  });
});

describe("sourceLabel", () => {
  it("includes the title when present", () => {
    expect(sourceLabel(2, { title: "Example Title", host: "example.com" })).toBe(
      "来源 2：Example Title，example.com",
    );
  });

  it("omits the title separator when there is no title", () => {
    expect(sourceLabel(1, { title: "", host: "example.com" })).toBe("来源 1：example.com");
  });
});

describe("sourcesRowLabel", () => {
  it("formats the count", () => {
    expect(sourcesRowLabel(3)).toBe("来源，共 3 处");
    expect(sourcesRowLabel(0)).toBe("来源，共 0 处");
  });
});
