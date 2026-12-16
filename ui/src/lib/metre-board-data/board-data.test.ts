import { describe, expect, it } from "vitest";
import {
  clockTime,
  clockTimeWithSeconds,
  escapeHtml,
  formatDuration,
  formatTokens,
  staleView,
  stripPendingCount,
} from "./board-data.js";
import type { BoardView } from "./board-data.js";

describe("escapeHtml", () => {
  it('escapes &, <, >, and "', () => {
    expect(escapeHtml(`a&b<c>d"e`)).toBe("a&amp;b&lt;c&gt;d&quot;e");
  });

  it("returns an empty string for null, undefined, or an empty string", () => {
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
    expect(escapeHtml("")).toBe("");
  });

  it("stringifies 0 rather than treating it as empty (nullish coalescing, not falsy check)", () => {
    expect(escapeHtml(0)).toBe("0");
  });

  it("stringifies a non-string value", () => {
    expect(escapeHtml(42)).toBe("42");
  });
});

describe("clockTime", () => {
  it("returns an em dash for a falsy input", () => {
    expect(clockTime(null)).toBe("—");
    expect(clockTime(undefined)).toBe("—");
    expect(clockTime(0)).toBe("—");
  });

  it("formats HH:MM, zero-padded", () => {
    const d = new Date(2026, 0, 1, 9, 5);
    expect(clockTime(d)).toBe("09:05");
  });

  it("formats a double-digit hour and minute without extra padding", () => {
    const d = new Date(2026, 0, 1, 23, 45);
    expect(clockTime(d)).toBe("23:45");
  });
});

describe("clockTimeWithSeconds", () => {
  it("appends zero-padded seconds to the clock time", () => {
    const d = new Date(2026, 0, 1, 9, 5, 3);
    expect(clockTimeWithSeconds(d)).toBe("09:05:03");
  });
});

describe("board clock placeholders", () => {
  it.each([
    null,
    undefined,
    0,
    "",
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_VALUE,
    "not-a-time",
    new Date(Number.NaN),
  ])("uses one em dash for missing or invalid input %s", (at) => {
    expect(clockTime(at)).toBe("—");
    expect(clockTimeWithSeconds(at)).toBe("—");
  });

  it("keeps local time for valid timestamps and ISO strings", () => {
    const d = new Date(2026, 0, 1, 9, 5, 3);
    for (const at of [d.getTime(), d.toISOString()]) {
      expect(clockTime(at)).toBe("09:05");
      expect(clockTimeWithSeconds(at)).toBe("09:05:03");
    }
  });

  it("treats the epoch as a valid Date even though numeric zero means missing", () => {
    const epoch = new Date(0);
    expect(clockTime(epoch)).toBe(epoch.toTimeString().slice(0, 5));
    expect(clockTimeWithSeconds(epoch)).toBe(epoch.toTimeString().slice(0, 8));
  });
});

describe("formatDuration", () => {
  it("returns an em dash for a non-positive or NaN value", () => {
    expect(formatDuration(0)).toBe("—");
    expect(formatDuration(-100)).toBe("—");
    expect(formatDuration(Number.NaN)).toBe("—");
  });

  it("formats under a minute as whole seconds", () => {
    expect(formatDuration(45_000)).toBe("45 秒");
  });

  it("rounds to the nearest second", () => {
    expect(formatDuration(44_600)).toBe("45 秒");
  });

  it("formats a minute or more (but under an hour) as M:SS", () => {
    expect(formatDuration(65_000)).toBe("1:05");
    expect(formatDuration(599_000)).toBe("9:59");
  });

  it("formats an hour or more as H 小时 M 分", () => {
    expect(formatDuration(3_660_000)).toBe("1 小时 1 分");
    expect(formatDuration(7_200_000)).toBe("2 小时 0 分");
  });
});

describe("formatTokens", () => {
  it("returns 0 for a non-positive or NaN value", () => {
    expect(formatTokens(0)).toBe("0");
    expect(formatTokens(-5)).toBe("0");
    expect(formatTokens(Number.NaN)).toBe("0");
  });

  it("returns the bare integer under 1,000", () => {
    expect(formatTokens(999)).toBe("999");
    expect(formatTokens(1)).toBe("1");
  });

  it("formats 1,000-9,999 with one decimal and a k suffix", () => {
    expect(formatTokens(1_000)).toBe("1.0k");
    expect(formatTokens(9_999)).toBe("10.0k");
  });

  it("formats 10,000-999,999 as a rounded integer with a k suffix", () => {
    expect(formatTokens(12_345)).toBe("12k");
    expect(formatTokens(999_999)).toBe("1000k");
  });

  it("formats 1,000,000 and above with one decimal and an M suffix", () => {
    expect(formatTokens(1_000_000)).toBe("1.0M");
    expect(formatTokens(2_500_000)).toBe("2.5M");
  });
});

describe("stripPendingCount", () => {
  it("strips a trailing full-width paren count", () => {
    expect(stripPendingCount("Metre 在做（3）")).toBe("Metre 在做");
  });

  it("leaves text without a trailing count unchanged", () => {
    expect(stripPendingCount("Metre 在做")).toBe("Metre 在做");
  });

  it("treats a falsy value as an empty string", () => {
    expect(stripPendingCount(null)).toBe("");
    expect(stripPendingCount(undefined)).toBe("");
  });

  it("only strips a trailing count, not one in the middle", () => {
    expect(stripPendingCount("（3）在做")).toBe("（3）在做");
  });
});

describe("staleView", () => {
  it("forces overview.parentRunning off", () => {
    const view: BoardView = { overview: { parentRunning: true, other: 1 } };
    expect(staleView(view).overview).toEqual({ parentRunning: false, other: 1 });
  });

  it("marks an active plan item as stale-active, leaving other statuses untouched", () => {
    const view: BoardView = {
      plan: {
        items: [
          { status: "active", text: "a" },
          { status: "pending", text: "b" },
        ],
      },
    };
    expect(staleView(view).plan?.items).toEqual([
      { status: "stale-active", text: "a" },
      { status: "pending", text: "b" },
    ]);
  });

  it("leaves plan undefined when the view has no plan", () => {
    const view: BoardView = { overview: {} };
    expect(staleView(view).plan).toBeUndefined();
  });

  it("marks a running session as unknown/wait with the disconnected label and clears doing", () => {
    const view: BoardView = {
      sessions: [
        {
          status: "running",
          statusText: "在奏",
          state: "run",
          doing: "写代码",
          spans: [{ kind: "run" }, { kind: "done" }],
        },
      ],
    };
    expect(staleView(view).sessions).toEqual([
      {
        status: "unknown",
        statusText: "断线前在奏",
        state: "wait",
        doing: "",
        spans: [{ kind: "wait" }, { kind: "done" }],
      },
    ]);
  });

  it("leaves a non-running session untouched", () => {
    const view: BoardView = { sessions: [{ status: "done", statusText: "奏完" }] };
    expect(staleView(view).sessions).toEqual([{ status: "done", statusText: "奏完" }]);
  });

  it("defaults sessions to an empty array when the view has none", () => {
    const view: BoardView = { overview: {} };
    expect(staleView(view).sessions).toEqual([]);
  });
});
