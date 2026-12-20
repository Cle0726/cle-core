import { describe, expect, it } from "vitest";
import {
  accumulateUsagePopoverTotals,
  buildUsagePopoverRows,
  formatUsagePopoverCostUsd,
  formatUsagePopoverTokenCount,
  isUsagePopoverEmpty,
  type UsagePopoverTurn,
} from "./usage-popover-state.ts";

function turn(overrides: Partial<UsagePopoverTurn> = {}): UsagePopoverTurn {
  return {
    sessionKey: "agent:main:main",
    sessionLabel: "主会话",
    model: "model-a",
    modelProvider: "provider-x",
    input: 100,
    output: 50,
    cacheRead: 10,
    cacheWrite: 5,
    costUsd: 0.02,
    ...overrides,
  };
}

describe("accumulateUsagePopoverTotals", () => {
  it("sums every field across turns", () => {
    const totals = accumulateUsagePopoverTotals([
      turn({ input: 100, output: 50, cacheRead: 10, cacheWrite: 5, costUsd: 0.01 }),
      turn({ input: 200, output: 25, cacheRead: 0, cacheWrite: 1, costUsd: 0.02 }),
    ]);
    expect(totals).toEqual({ input: 300, output: 75, cacheRead: 10, cacheWrite: 6, costUsd: 0.03 });
  });

  it("treats a missing/non-finite field as zero, never NaN", () => {
    const totals = accumulateUsagePopoverTotals([
      turn({ input: undefined, output: null, cacheRead: Number.NaN, cacheWrite: 5, costUsd: 0.01 }),
    ]);
    expect(totals.input).toBe(0);
    expect(totals.output).toBe(0);
    expect(totals.cacheRead).toBe(0);
    expect(Number.isNaN(totals.input)).toBe(false);
    expect(Number.isNaN(totals.cacheRead)).toBe(false);
  });

  it("keeps costUsd null only when every turn omitted it", () => {
    const allMissing = accumulateUsagePopoverTotals([turn({ costUsd: null }), turn({ costUsd: undefined })]);
    expect(allMissing.costUsd).toBeNull();

    const oneReported = accumulateUsagePopoverTotals([turn({ costUsd: null }), turn({ costUsd: 0.05 })]);
    expect(oneReported.costUsd).toBe(0.05);
  });

  it("returns all-zero totals and a null cost for an empty batch", () => {
    expect(accumulateUsagePopoverTotals([])).toEqual({
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      costUsd: null,
    });
  });
});

describe("buildUsagePopoverRows", () => {
  it("groups by session, merging turns that share a sessionKey", () => {
    const rows = buildUsagePopoverRows(
      [
        turn({ sessionKey: "s1", sessionLabel: "会话一", input: 100 }),
        turn({ sessionKey: "s1", sessionLabel: "会话一", input: 50 }),
        turn({ sessionKey: "s2", sessionLabel: "会话二", input: 10 }),
      ],
      "session",
    );
    expect(rows).toHaveLength(2);
    const s1 = rows.find((r) => r.key === "s1")!;
    expect(s1.label).toBe("会话一");
    expect(s1.turnCount).toBe(2);
    expect(s1.totals.input).toBe(150);
  });

  it("falls back to the session key when sessionLabel is missing", () => {
    const rows = buildUsagePopoverRows([turn({ sessionKey: "s9", sessionLabel: undefined })], "session");
    expect(rows[0]!.label).toBe("s9");
  });

  it("groups by model, combining provider and model name into the label", () => {
    const rows = buildUsagePopoverRows(
      [
        turn({ model: "model-a", modelProvider: "provider-x", sessionKey: "s1", input: 10 }),
        turn({ model: "model-a", modelProvider: "provider-x", sessionKey: "s2", input: 20 }),
      ],
      "model",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.label).toBe("provider-x · model-a");
    expect(rows[0]!.totals.input).toBe(30);
  });

  it("labels turns with no model as an unknown-model row, never crashing or showing undefined", () => {
    const rows = buildUsagePopoverRows([turn({ model: null, modelProvider: null })], "model");
    expect(rows[0]!.label).toBe("未知模型");
    expect(rows[0]!.label).not.toContain("undefined");
  });

  it("does not merge the same model name across different providers", () => {
    const rows = buildUsagePopoverRows(
      [
        turn({ model: "shared-name", modelProvider: "provider-x", input: 10 }),
        turn({ model: "shared-name", modelProvider: "provider-y", input: 20 }),
      ],
      "model",
    );
    expect(rows).toHaveLength(2);
  });

  it("sorts rows by total token volume descending", () => {
    const rows = buildUsagePopoverRows(
      [
        turn({ sessionKey: "light", sessionLabel: "light", input: 10, output: 0, cacheRead: 0, cacheWrite: 0 }),
        turn({ sessionKey: "heavy", sessionLabel: "heavy", input: 1000, output: 0, cacheRead: 0, cacheWrite: 0 }),
      ],
      "session",
    );
    expect(rows.map((r) => r.key)).toEqual(["heavy", "light"]);
  });

  it("breaks ties on equal totals by sorting the grouping key alphabetically", () => {
    const rows = buildUsagePopoverRows(
      [
        turn({ sessionKey: "b-session", sessionLabel: "b", input: 10, output: 0, cacheRead: 0, cacheWrite: 0 }),
        turn({ sessionKey: "a-session", sessionLabel: "a", input: 10, output: 0, cacheRead: 0, cacheWrite: 0 }),
      ],
      "session",
    );
    expect(rows.map((r) => r.key)).toEqual(["a-session", "b-session"]);
  });

  it("returns an empty list for an empty turns input", () => {
    expect(buildUsagePopoverRows([], "session")).toEqual([]);
  });
});

describe("isUsagePopoverEmpty", () => {
  it("is true for an empty row list", () => {
    expect(isUsagePopoverEmpty([])).toBe(true);
  });

  it("is true when every row's totals are exactly zero and cost is unknown", () => {
    const rows = buildUsagePopoverRows(
      [turn({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: null })],
      "session",
    );
    expect(isUsagePopoverEmpty(rows)).toBe(true);
  });

  it("is false when any row has nonzero usage", () => {
    const rows = buildUsagePopoverRows([turn({ input: 1 })], "session");
    expect(isUsagePopoverEmpty(rows)).toBe(false);
  });

  it("is false when totals are zero tokens but a cost was reported", () => {
    const rows = buildUsagePopoverRows(
      [turn({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0.01 })],
      "session",
    );
    expect(isUsagePopoverEmpty(rows)).toBe(false);
  });
});

describe("formatUsagePopoverTokenCount", () => {
  it("renders small counts as plain rounded integers", () => {
    expect(formatUsagePopoverTokenCount(0)).toBe("0");
    expect(formatUsagePopoverTokenCount(999)).toBe("999");
  });

  it("renders thousands with a K suffix, trimming a trailing .0", () => {
    expect(formatUsagePopoverTokenCount(1500)).toBe("1.5K");
    expect(formatUsagePopoverTokenCount(2000)).toBe("2K");
  });

  it("renders millions and billions with M/B suffixes", () => {
    expect(formatUsagePopoverTokenCount(2_500_000)).toBe("2.5M");
    expect(formatUsagePopoverTokenCount(3_200_000_000)).toBe("3.2B");
  });

  it("renders — for missing or non-finite input, never NaN or undefined text", () => {
    expect(formatUsagePopoverTokenCount(null)).toBe("—");
    expect(formatUsagePopoverTokenCount(undefined)).toBe("—");
    expect(formatUsagePopoverTokenCount(Number.NaN)).toBe("—");
    expect(formatUsagePopoverTokenCount(Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("formatUsagePopoverCostUsd", () => {
  it("uses four decimals under one cent so small per-turn costs stay visible", () => {
    expect(formatUsagePopoverCostUsd(0.001)).toBe("$0.0010");
    expect(formatUsagePopoverCostUsd(0.0001)).toBe("$0.0001");
  });

  it("uses two decimals at or above one cent", () => {
    expect(formatUsagePopoverCostUsd(0.01)).toBe("$0.01");
    expect(formatUsagePopoverCostUsd(1.236)).toBe("$1.24");
  });

  it('renders — for a missing cost, never "$0.00" which would misreport an unknown figure as free', () => {
    expect(formatUsagePopoverCostUsd(null)).toBe("—");
    expect(formatUsagePopoverCostUsd(undefined)).toBe("—");
    expect(formatUsagePopoverCostUsd(Number.NaN)).toBe("—");
  });
});

it("does not subtract negative counters from the session breakdown", () => {
  const rows = buildUsagePopoverRows([
    turn(),
    turn({ input: -1, output: -1, cacheRead: -1, cacheWrite: -1, costUsd: null }),
  ], "session");
  expect(rows[0]?.totals).toEqual(accumulateUsagePopoverTotals([turn()]));
  expect(formatUsagePopoverTokenCount(-1)).toBe("—");
});

it("keeps literal model IDs distinct from provider paths and the unknown bucket", () => {
  const rows = buildUsagePopoverRows([
    turn({ modelProvider: "a", model: "b/c", input: 1 }),
    turn({ modelProvider: "a/b", model: "c", input: 2 }),
    turn({ modelProvider: null, model: "a/b/c", input: 4 }),
    turn({ modelProvider: null, model: "__unknown__", input: 8 }),
    turn({ modelProvider: null, model: null, input: 16 }),
  ], "model");

  expect(new Set(rows.map((row) => row.key)).size).toBe(5);
  expect(rows.map((row) => row.totals.input)).toEqual([16, 8, 4, 2, 1]);
});
