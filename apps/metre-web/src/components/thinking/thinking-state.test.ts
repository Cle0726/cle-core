import { describe, expect, it } from "vitest";
import {
  SUMMARY_MAX_CHARS,
  buildThinkingBlockView,
  classifyThinkingStatus,
  computeThinkingExpanded,
  describeThinkingStatus,
  formatThinkingDuration,
  isThinkingBlockEmpty,
  truncateThinkingSummary,
} from "./thinking-state.ts";

describe("classifyThinkingStatus", () => {
  it("maps known raw status strings to the three-way status", () => {
    expect(classifyThinkingStatus("thinking")).toBe("thinking");
    expect(classifyThinkingStatus("in_progress")).toBe("thinking");
    expect(classifyThinkingStatus("streaming")).toBe("thinking");
    expect(classifyThinkingStatus("done")).toBe("done");
    expect(classifyThinkingStatus("completed")).toBe("done");
    expect(classifyThinkingStatus("success")).toBe("done");
    expect(classifyThinkingStatus("aborted")).toBe("aborted");
    expect(classifyThinkingStatus("cancelled")).toBe("aborted");
    expect(classifyThinkingStatus("stopped")).toBe("aborted");
    expect(classifyThinkingStatus("interrupted")).toBe("aborted");
  });

  it("defaults an unrecognized or absent status to thinking, never done", () => {
    expect(classifyThinkingStatus("something-else")).toBe("thinking");
    expect(classifyThinkingStatus(undefined)).toBe("thinking");
    expect(classifyThinkingStatus(null)).toBe("thinking");
    expect(classifyThinkingStatus(123)).toBe("thinking");
  });
});

describe("describeThinkingStatus", () => {
  it("returns the Chinese label for every status", () => {
    expect(describeThinkingStatus("thinking")).toBe("正在思考");
    expect(describeThinkingStatus("done")).toBe("已完成");
    expect(describeThinkingStatus("aborted")).toBe("已中止");
  });
});

describe("formatThinkingDuration", () => {
  it("formats sub-minute durations in seconds", () => {
    expect(formatThinkingDuration(0)).toBe("0 秒");
    expect(formatThinkingDuration(1000)).toBe("1 秒");
    expect(formatThinkingDuration(45_000)).toBe("45 秒");
  });

  it("formats minute-plus durations as minutes and seconds", () => {
    expect(formatThinkingDuration(60_000)).toBe("1 分");
    expect(formatThinkingDuration(90_000)).toBe("1 分 30 秒");
    expect(formatThinkingDuration(125_000)).toBe("2 分 5 秒");
  });

  it("returns an empty string for invalid input", () => {
    expect(formatThinkingDuration(Number.NaN)).toBe("");
    expect(formatThinkingDuration(-5)).toBe("");
    expect(formatThinkingDuration(Number.POSITIVE_INFINITY)).toBe("");
  });
});

describe("truncateThinkingSummary", () => {
  it("passes short summaries through untouched", () => {
    const result = truncateThinkingSummary("先看现有实现，再补测试");
    expect(result).toEqual({ text: "先看现有实现，再补测试", truncated: false, originalChars: 11 });
  });

  it("returns an empty, non-truncated result for non-string input", () => {
    expect(truncateThinkingSummary(undefined)).toEqual({ text: "", truncated: false, originalChars: 0 });
    expect(truncateThinkingSummary(null)).toEqual({ text: "", truncated: false, originalChars: 0 });
    expect(truncateThinkingSummary(42)).toEqual({ text: "", truncated: false, originalChars: 0 });
  });

  it("truncates by char count, keeping the head", () => {
    const raw = "甲".repeat(SUMMARY_MAX_CHARS + 40);
    const result = truncateThinkingSummary(raw);
    expect(result.truncated).toBe(true);
    expect(result.text).toHaveLength(SUMMARY_MAX_CHARS);
    expect(result.originalChars).toBe(SUMMARY_MAX_CHARS + 40);
  });

  it("does not mark truncated when exactly at the limit", () => {
    const raw = "甲".repeat(SUMMARY_MAX_CHARS);
    const result = truncateThinkingSummary(raw);
    expect(result.truncated).toBe(false);
    expect(result.text).toBe(raw);
  });
});

describe("isThinkingBlockEmpty", () => {
  it("treats an empty or whitespace-only string as empty", () => {
    expect(isThinkingBlockEmpty("")).toBe(true);
    expect(isThinkingBlockEmpty("   \n\t ")).toBe(true);
  });

  it("treats any non-whitespace text as non-empty", () => {
    expect(isThinkingBlockEmpty("x")).toBe(false);
    expect(isThinkingBlockEmpty("  已有内容  ")).toBe(false);
  });
});

describe("computeThinkingExpanded", () => {
  it("defaults to expanded while streaming", () => {
    expect(computeThinkingExpanded("thinking", false, null)).toBe(true);
  });

  it("auto-collapses once done or aborted", () => {
    expect(computeThinkingExpanded("done", false, null)).toBe(false);
    expect(computeThinkingExpanded("aborted", false, null)).toBe(false);
  });

  it("stays expanded when pinned, regardless of status", () => {
    expect(computeThinkingExpanded("done", true, null)).toBe(true);
    expect(computeThinkingExpanded("aborted", true, null)).toBe(true);
    expect(computeThinkingExpanded("thinking", true, null)).toBe(true);
  });

  it("a manual override takes precedence over both status and pin", () => {
    expect(computeThinkingExpanded("thinking", false, false)).toBe(false);
    expect(computeThinkingExpanded("done", true, false)).toBe(false);
    expect(computeThinkingExpanded("done", false, true)).toBe(true);
  });
});

describe("buildThinkingBlockView", () => {
  it("builds a streaming view from a minimal payload, expanded by default", () => {
    const view = buildThinkingBlockView("th-1", { status: "thinking", text: "正在读取代码" }, {});
    expect(view.id).toBe("th-1");
    expect(view.status).toBe("thinking");
    expect(view.statusLabel).toBe("正在思考");
    expect(view.summary.text).toBe("正在读取代码");
    expect(view.expanded).toBe(true);
    expect(view.pinned).toBe(false);
    expect(view.hidden).toBe(false);
    expect(view.reducedMotionStatic).toBe(false);
  });

  it("auto-collapses a done view and formats elapsed duration", () => {
    const view = buildThinkingBlockView(
      "th-2",
      { status: "completed", text: "已完成分析", elapsedMs: 90_000 },
      {},
    );
    expect(view.status).toBe("done");
    expect(view.expanded).toBe(false);
    expect(view.durationLabel).toBe("1 分 30 秒");
  });

  it("keeps a done view expanded when pinned", () => {
    const view = buildThinkingBlockView("th-3", { status: "done", text: "x" }, { pinned: true });
    expect(view.expanded).toBe(true);
    expect(view.pinned).toBe(true);
  });

  it("hides an empty settled block but not an empty streaming one", () => {
    const streaming = buildThinkingBlockView("th-4", { status: "thinking", text: "" }, {});
    expect(streaming.hidden).toBe(false);
    const settledEmpty = buildThinkingBlockView("th-5", { status: "done", text: "" }, {});
    expect(settledEmpty.hidden).toBe(true);
    const settledWithText = buildThinkingBlockView("th-6", { status: "done", text: "有内容" }, {});
    expect(settledWithText.hidden).toBe(false);
  });

  it("surfaces the reducedMotionStatic flag passed through options", () => {
    const view = buildThinkingBlockView("th-7", { status: "thinking", text: "x" }, { reducedMotion: true });
    expect(view.reducedMotionStatic).toBe(true);
  });

  it("falls back to a thinking status and empty summary when payload is malformed", () => {
    const view = buildThinkingBlockView("th-8", null, {});
    expect(view.status).toBe("thinking");
    expect(view.summary.text).toBe("");
    expect(view.hidden).toBe(false);
  });

  it("never throws on a weird payload shape", () => {
    expect(() => buildThinkingBlockView("th-9", 42, {})).not.toThrow();
    expect(() => buildThinkingBlockView("th-10", [1, 2, 3], {})).not.toThrow();
    expect(() => buildThinkingBlockView("th-11", undefined, {})).not.toThrow();
  });

  it("a manual override collapses an otherwise-streaming view", () => {
    const view = buildThinkingBlockView(
      "th-12",
      { status: "thinking", text: "x" },
      { manualOverride: false },
    );
    expect(view.expanded).toBe(false);
  });
});

it("keeps whole summary characters while reporting the original length", () => {
  const prefix = "字".repeat(SUMMARY_MAX_CHARS - 1);
  const raw = prefix + "🚀";
  expect(truncateThinkingSummary(raw)).toEqual({
    text: prefix, truncated: true, originalChars: raw.length,
  });
  const fits = prefix.slice(1) + "🚀";
  expect(truncateThinkingSummary(fits + "!").text).toBe(fits);
});
