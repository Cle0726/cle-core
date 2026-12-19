import { describe, expect, it } from "vitest";
import {
  OUTPUT_MAX_CHARS,
  OUTPUT_MAX_LINES,
  buildToolCardView,
  classifyCardStatus,
  classifyToolKind,
  describeCardKind,
  describeCardStatus,
  redactCardOutputForCopy,
  truncateCardOutput,
} from "./tool-card-state.ts";

describe("classifyToolKind", () => {
  it("classifies a plain tool name", () => {
    expect(classifyToolKind("bash")).toBe("command");
    expect(classifyToolKind("Write")).toBe("write");
    expect(classifyToolKind("Grep")).toBe("search");
  });

  it("classifies a namespaced/MCP tool name by its trailing segment", () => {
    expect(classifyToolKind("mcp__fs__write_file")).toBe("write");
    expect(classifyToolKind("mcp__fs__delete")).toBe("delete");
  });

  it("classifies command-line program names, scanning every word segment", () => {
    // "commit" alone maps to "git" in TOOL_NAME_KIND, and classifyToolKind scans
    // segments from the end first, so a full command line still classifies.
    expect(classifyToolKind("git commit -m x")).toBe("git");
    expect(classifyToolKind("git")).toBe("git");
    expect(classifyToolKind("npm")).toBe("install");
  });

  it("falls back to other for unknown or absent names", () => {
    expect(classifyToolKind("totally-unknown-tool")).toBe("other");
    expect(classifyToolKind(undefined)).toBe("other");
    expect(classifyToolKind(null)).toBe("other");
    expect(classifyToolKind(42)).toBe("other");
    expect(classifyToolKind("")).toBe("other");
  });
});

describe("describeCardKind / describeCardStatus", () => {
  it("returns the Chinese short label for every kind", () => {
    expect(describeCardKind("read")).toBe("读取");
    expect(describeCardKind("write")).toBe("写入");
    expect(describeCardKind("delete")).toBe("删除");
    expect(describeCardKind("move")).toBe("移动");
    expect(describeCardKind("search")).toBe("查找");
    expect(describeCardKind("command")).toBe("命令");
    expect(describeCardKind("install")).toBe("安装");
    expect(describeCardKind("build")).toBe("构建");
    expect(describeCardKind("git")).toBe("提交");
    expect(describeCardKind("network")).toBe("联网");
    expect(describeCardKind("other")).toBe("工具");
  });

  it("returns the Chinese short label for every status", () => {
    expect(describeCardStatus("running")).toBe("运行中");
    expect(describeCardStatus("done")).toBe("已完成");
    expect(describeCardStatus("failed")).toBe("失败");
    expect(describeCardStatus("rejected")).toBe("被拒");
  });
});

describe("classifyCardStatus", () => {
  it("maps known raw status strings to the four-way status", () => {
    expect(classifyCardStatus("running")).toBe("running");
    expect(classifyCardStatus("in_progress")).toBe("running");
    expect(classifyCardStatus("SUCCESS")).toBe("done");
    expect(classifyCardStatus("completed")).toBe("done");
    expect(classifyCardStatus("failed")).toBe("failed");
    expect(classifyCardStatus("error")).toBe("failed");
    expect(classifyCardStatus("rejected")).toBe("rejected");
    expect(classifyCardStatus("denied")).toBe("rejected");
    expect(classifyCardStatus("cancelled")).toBe("rejected");
  });

  it("defaults an unrecognized or absent status to running, never done", () => {
    expect(classifyCardStatus("something-else")).toBe("running");
    expect(classifyCardStatus(undefined)).toBe("running");
    expect(classifyCardStatus(null)).toBe("running");
    expect(classifyCardStatus(123)).toBe("running");
  });
});

describe("truncateCardOutput", () => {
  it("passes short output through untouched", () => {
    const result = truncateCardOutput("line1\nline2");
    expect(result).toEqual({ text: "line1\nline2", truncated: false, originalLines: 2, originalChars: 11 });
  });

  it("returns an empty, non-truncated result for non-string input", () => {
    expect(truncateCardOutput(undefined)).toEqual({
      text: "",
      truncated: false,
      originalLines: 0,
      originalChars: 0,
    });
    expect(truncateCardOutput(null)).toEqual({ text: "", truncated: false, originalLines: 0, originalChars: 0 });
    expect(truncateCardOutput(42)).toEqual({ text: "", truncated: false, originalLines: 0, originalChars: 0 });
    expect(truncateCardOutput("")).toEqual({ text: "", truncated: false, originalLines: 0, originalChars: 0 });
  });

  it("truncates by line count, keeping the head", () => {
    const lines = Array.from({ length: OUTPUT_MAX_LINES + 50 }, (_, i) => `line${i}`);
    const raw = lines.join("\n");
    const result = truncateCardOutput(raw);
    expect(result.truncated).toBe(true);
    expect(result.text.split("\n")).toHaveLength(OUTPUT_MAX_LINES);
    expect(result.text.split("\n")[0]).toBe("line0");
    expect(result.originalLines).toBe(OUTPUT_MAX_LINES + 50);
    expect(result.originalChars).toBe(raw.length);
  });

  it("truncates by char count even within the line limit, keeping the head", () => {
    const raw = "x".repeat(OUTPUT_MAX_CHARS + 500);
    const result = truncateCardOutput(raw);
    expect(result.truncated).toBe(true);
    expect(result.text).toHaveLength(OUTPUT_MAX_CHARS);
    expect(result.originalChars).toBe(OUTPUT_MAX_CHARS + 500);
  });

  it("does not split a Unicode code point across the character limit", () => {
    const head = "x".repeat(OUTPUT_MAX_CHARS - 1);
    const raw = head + "\u{1F642}z";
    const result = buildToolCardView("ev-1", { name: "read", stdout: raw }).output;
    expect(result.text.length).toBe(head.length);
    expect(result).toEqual({ text: head, truncated: true, originalLines: 1, originalChars: raw.length });
  });

  it("keeps a complete pair which fits exactly, even with a following character", () => {
    const fits = "x".repeat(OUTPUT_MAX_CHARS - 2) + "\u{1F642}";
    expect(truncateCardOutput(fits).truncated).toBe(false);
    expect(truncateCardOutput(fits + "z").text).toBe(fits);
  });

  it("does not rewrite an existing unpaired code unit at the cutoff", () => {
    const head = "x".repeat(OUTPUT_MAX_CHARS - 1) + "\ud83d";
    expect(truncateCardOutput(head + "z").text).toBe(head);
  });

  it("does not mark truncated when exactly at both limits", () => {
    const lines = Array.from({ length: OUTPUT_MAX_LINES }, () => "a");
    const raw = lines.join("\n");
    const result = truncateCardOutput(raw);
    expect(result.truncated).toBe(false);
    expect(result.text).toBe(raw);
  });
});

describe("redactCardOutputForCopy", () => {
  it("redacts a bearer-token-shaped auth header", () => {
    const text = "curl -H 'Authorization: Bearer sample-fake-filler-value-01' https://example.com";
    expect(redactCardOutputForCopy(text)).toBe("curl -H 'Authorization: [已脱敏]' https://example.com");
  });

  it("redacts an api-key-shaped assignment", () => {
    const text = "apikey=sample-fake-filler-value-02";
    expect(redactCardOutputForCopy(text)).toBe("[已脱敏]");
  });

  it("redacts a token-shaped assignment", () => {
    const text = 'token: "sample-fake-filler-value-03"';
    expect(redactCardOutputForCopy(text)).toBe("[已脱敏]");
  });

  it("redacts a vendor-style key prefix", () => {
    const text = "using key sk-fakefillervaluefakefillervalue01 for this call";
    expect(redactCardOutputForCopy(text)).toBe("using key [已脱敏] for this call");
  });

  it("redacts another vendor-style key prefix", () => {
    const text = "ghp_fakefillervaluefakefillervalue0123";
    expect(redactCardOutputForCopy(text)).toBe("[已脱敏]");
  });

  it("leaves ordinary output untouched", () => {
    const text = "Compiled successfully in 1.2s\n3 files changed, 10 insertions(+)";
    expect(redactCardOutputForCopy(text)).toBe(text);
  });
});

describe("buildToolCardView", () => {
  it("builds a running card from a minimal payload", () => {
    const view = buildToolCardView("ev-1", { toolName: "bash", status: "running" });
    expect(view.id).toBe("ev-1");
    expect(view.kind).toBe("command");
    expect(view.kindLabel).toBe("命令");
    expect(view.status).toBe("running");
    expect(view.statusLabel).toBe("运行中");
    expect(view.title).toBe("bash");
    expect(view.expanded).toBe(false);
    expect(view.output).toEqual({ text: "", truncated: false, originalLines: 0, originalChars: 0 });
  });

  it.each([
    ["read", "read", "读取"],
    ["write_file", "write", "写入"],
    ["web_fetch", "network", "联网"],
    ["web_search", "network", "联网"],
    ["mcp__tools__WEB_FETCH", "network", "联网"],
    ["git fetch", "git", "提交"],
    ["search", "search", "查找"],
    ["mcp__web__search", "search", "查找"],
    ["bash", "command", "命令"],
    ["custom-task", "other", "工具"],
  ])("classifies the tool field used for the %s card title", (tool, kind, kindLabel) => {
    const view = buildToolCardView("event-tool-name", { tool, status: "completed" });
    expect(view).toMatchObject({ title: tool, kind, kindLabel, status: "done" });
  });

  it("uses the same tool-name precedence for the badge and title", () => {
    const card = (names: Record<string, string>) => buildToolCardView("event-tool-precedence", names);
    expect(card({ toolName: "read", name: "write", command: "bash", tool: "git" }))
      .toMatchObject({ title: "read", kind: "read" });
    expect(card({ toolName: "", name: "write", command: "bash", tool: "git" }))
      .toMatchObject({ title: "write", kind: "write" });
    expect(card({ name: "", command: "bash", tool: "git" }))
      .toMatchObject({ title: "bash", kind: "command" });
    expect(card({ name: "custom-task", tool: "read" }))
      .toMatchObject({ title: "custom-task", kind: "other" });
    expect(card({ toolName: "", name: "", command: "", tool: "" }))
      .toMatchObject({ title: "工具调用", kind: "other" });
  });

  it("builds a done card carrying truncated stdout", () => {
    const stdout = Array.from({ length: 10 }, (_, i) => `out${i}`).join("\n");
    const view = buildToolCardView("ev-2", {
      name: "Write",
      status: "completed",
      stdout,
    });
    expect(view.kind).toBe("write");
    expect(view.status).toBe("done");
    expect(view.output.text).toBe(stdout);
    expect(view.output.truncated).toBe(false);
  });

  it("falls back to a generic title and other kind when payload is malformed", () => {
    const view = buildToolCardView("ev-3", null);
    expect(view.title).toBe("工具调用");
    expect(view.kind).toBe("other");
    expect(view.status).toBe("running");
  });

  it("never throws on a weird payload shape", () => {
    expect(() => buildToolCardView("ev-4", 42)).not.toThrow();
    expect(() => buildToolCardView("ev-5", [1, 2, 3])).not.toThrow();
    expect(() => buildToolCardView("ev-6", undefined)).not.toThrow();
  });
});

it("redacts the complete Bearer value including punctuation and padding", () => {
  const text = "Authorization: Bearer synthetic.test~more+data/only==, ok";
  expect(redactCardOutputForCopy(text)).toBe("Authorization: [已脱敏], ok");
  expect(redactCardOutputForCopy("bearer abc/def+ghi=")).toBe("[已脱敏]");
});
