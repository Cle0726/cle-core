import { describe, expect, it } from "vitest";
import {
  ShellAndTelemetryController,
  type PromptChip,
} from "./shell-controller.ts";
import { createMemoryOnboardingPreferenceStore } from "../components/onboarding/index.ts";

function chip(id: string, label = id, prompt = `${id}-prompt`): PromptChip {
  return { id, label, prompt };
}

describe("ShellAndTelemetryController home stage + recap bar", () => {
  it("labels known and unknown cat statuses", () => {
    const controller = new ShellAndTelemetryController();
    expect(controller.getCatStatusLabel("think")).toBe("想着");
    expect(controller.getCatStatusLabel("not-a-real-status")).toBe("闲着");
  });

  it("exposes the stage's fixed layout constants unchanged", () => {
    const controller = new ShellAndTelemetryController();
    expect(controller.getStageMinHeightPx()).toBe(180);
    expect(controller.getStageRecapOverlapPx()).toBe(0);
  });

  it("starts collapsed, toggles, and always collapses on close", () => {
    const controller = new ShellAndTelemetryController();
    expect(controller.isRecapBarExpanded()).toBe(false);
    expect(controller.toggleRecapBarExpanded()).toBe(true);
    expect(controller.isRecapBarExpanded()).toBe(true);
    expect(controller.toggleRecapBarExpanded()).toBe(false);

    controller.toggleRecapBarExpanded();
    expect(controller.isRecapBarExpanded()).toBe(true);
    controller.collapseRecapBar();
    expect(controller.isRecapBarExpanded()).toBe(false);
    // Idempotent when already collapsed.
    controller.collapseRecapBar();
    expect(controller.isRecapBarExpanded()).toBe(false);
  });

  it("builds a recap bar view model folding in expanded state and fixed layout", () => {
    const controller = new ShellAndTelemetryController();
    const model = { month: "2026-11", lines: ["a", "b"], short: false };

    const collapsed = controller.getRecapBarViewModel(model);
    expect(collapsed).toEqual({
      monthLabel: "11月",
      hasMultipleLines: true,
      expanded: false,
      heightPx: 52,
      stageOverlapPx: 0,
    });

    controller.toggleRecapBarExpanded();
    expect(controller.getRecapBarViewModel(model).expanded).toBe(true);

    const oneLiner = controller.getRecapBarViewModel({ month: "2026-01", lines: ["only"], short: true });
    expect(oneLiner.hasMultipleLines).toBe(false);
    expect(oneLiner.monthLabel).toBe("1月");
  });
});

describe("ShellAndTelemetryController onboarding card", () => {
  it("shows the card until dismissed, via an injected store", () => {
    const store = createMemoryOnboardingPreferenceStore();
    const controller = new ShellAndTelemetryController(store);
    expect(controller.shouldShowOnboardingCard()).toBe(true);

    controller.dismissOnboardingCard();
    expect(controller.shouldShowOnboardingCard()).toBe(false);
    // The store itself is the source of truth; a second controller reading it agrees.
    expect(new ShellAndTelemetryController(store).shouldShowOnboardingCard()).toBe(false);
  });

  it("defaults to an in-memory store when none is injected", () => {
    const controller = new ShellAndTelemetryController();
    expect(controller.shouldShowOnboardingCard()).toBe(true);
  });

  it("exposes the default capability notes and finds one by id", () => {
    const controller = new ShellAndTelemetryController();
    const notes = controller.getCapabilityNotes();
    expect(notes.length).toBeGreaterThan(0);
    expect(controller.findCapabilityNote("autonomy")?.title).toBe("放手程度");
    expect(controller.findCapabilityNote("does-not-exist")).toBeNull();
  });
});

describe("ShellAndTelemetryController prompt chip focus", () => {
  const chips = [chip("a"), chip("b"), chip("c")];

  it("starts at index 0 and clamps an explicit focus set", () => {
    const controller = new ShellAndTelemetryController();
    expect(controller.getChipFocusIndex()).toBe(0);
    expect(controller.setChipFocusIndex(chips, 1)).toBe(1);
    expect(controller.getChipFocusIndex()).toBe(1);
    expect(controller.setChipFocusIndex(chips, 99)).toBe(2);
    expect(controller.setChipFocusIndex(chips, -5)).toBe(0);
    expect(controller.setChipFocusIndex([], 2)).toBe(0);
  });

  it("moves focus on arrow/Home/End and ignores non-nav keys", () => {
    const controller = new ShellAndTelemetryController();
    expect(controller.moveChipFocus(chips, "ArrowRight")).toBe(1);
    expect(controller.moveChipFocus(chips, "ArrowRight")).toBe(2);
    // Clamps at the end instead of wrapping.
    expect(controller.moveChipFocus(chips, "ArrowRight")).toBe(2);
    expect(controller.moveChipFocus(chips, "Home")).toBe(0);
    expect(controller.moveChipFocus(chips, "End")).toBe(2);
    expect(controller.moveChipFocus(chips, "Enter")).toBe(2);
    expect(controller.getChipFocusIndex()).toBe(2);
  });

  it("resolves a chip's prompt text by id, or null for an unknown id", () => {
    const controller = new ShellAndTelemetryController();
    expect(controller.resolvePromptForChip(chips, "b")).toBe("b-prompt");
    expect(controller.resolvePromptForChip(chips, "z")).toBeNull();
  });
});

describe("ShellAndTelemetryController telemetry: usage", () => {
  it("accumulates turns and formats the running totals", () => {
    const controller = new ShellAndTelemetryController();
    expect(controller.getUsageTotals()).toEqual({
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      costUsd: null,
    });

    controller.recordUsageTurn({ input: 1000, output: 500, cacheRead: 200, costUsd: 0.5 });
    controller.recordUsageTurn({ input: 2000, output: 0, costUsd: 0.75 });

    const totals = controller.getUsageTotals();
    expect(totals).toEqual({ input: 3000, output: 500, cacheRead: 200, cacheWrite: 0, costUsd: 1.25 });

    const formatted = controller.getFormattedUsage();
    expect(formatted.input).toBe("3K");
    expect(formatted.output).toBe("500");
    expect(formatted.cost).toBe("$1.25");
    expect(formatted.cacheHitRatePercent).toBe(Math.round((200 / 3200) * 100));

    controller.resetUsage();
    expect(controller.getUsageTotals().costUsd).toBeNull();
  });

  it("never reports a free turn when cost is simply unknown", () => {
    const controller = new ShellAndTelemetryController();
    controller.recordUsageTurn({ input: 10, output: 10 });
    expect(controller.getFormattedUsage().cost).toBe("—");
  });
});

describe("ShellAndTelemetryController telemetry: context window", () => {
  it("builds capacity, percent, watermark and compaction hint consistently", () => {
    const controller = new ShellAndTelemetryController();
    const capacity = controller.getContextCapacity(60_000, 100_000);
    expect(capacity).not.toBeNull();
    expect(controller.getContextUsedPercent(capacity!)).toBe(60);
    expect(controller.getContextWatermark(capacity!)).toBe("mid");
    expect(controller.getContextCompactionHint(capacity!)).not.toBe("");
  });

  it("returns null capacity for missing or non-positive inputs", () => {
    const controller = new ShellAndTelemetryController();
    expect(controller.getContextCapacity(null, 100_000)).toBeNull();
    expect(controller.getContextCapacity(10, 0)).toBeNull();
  });

  it("reads high watermark from a compaction budget, with an early-warning hint", () => {
    const controller = new ShellAndTelemetryController();
    const budget = { window: 100_000, threshold: 90_000, triggerRatio: 0.9 };
    const capacity = controller.getContextCapacity(82_000, 100_000, { compactionBudget: budget });
    expect(controller.getContextWatermark(capacity!)).toBe("high");
    expect(controller.getContextCompactionHint(capacity!)).toContain("90%");
  });

  it("shows no compaction hint at low watermark", () => {
    const controller = new ShellAndTelemetryController();
    const capacity = controller.getContextCapacity(10_000, 100_000);
    expect(controller.getContextWatermark(capacity!)).toBe("low");
    expect(controller.getContextCompactionHint(capacity!)).toBe("");
  });
});

describe("ShellAndTelemetryController telemetry: latency", () => {
  it("derives a sample from a raw event and folds it into a summarizable window", () => {
    const controller = new ShellAndTelemetryController();
    const sample = controller.recordLatencyEvent({ startedAt: 1000, firstTokenAt: 1200, completedAt: 2000 });
    expect(sample).toEqual({ firstTokenMs: 200, totalMs: 1000 });

    const summary = controller.getLatencySummary();
    expect(summary.sampleCount).toBe(1);
    expect(summary.avgFirstTokenMs).toBe(200);
    expect(summary.avgTotalMs).toBe(1000);
  });

  it("ignores an event with no derivable total duration", () => {
    const controller = new ShellAndTelemetryController();
    expect(controller.recordLatencyEvent({ foo: "bar" })).toBeNull();
    expect(controller.getLatencySummary().sampleCount).toBe(0);
  });

  it("formats sub-second and multi-second durations, and resets the window", () => {
    const controller = new ShellAndTelemetryController();
    expect(controller.formatLatency(450)).toBe("450ms");
    expect(controller.formatLatency(2500)).toBe("2.5s");
    expect(controller.formatLatency(null)).toBe("—");

    controller.recordLatencyEvent({ startedAt: 0, completedAt: 500 });
    expect(controller.getLatencySummary().sampleCount).toBe(1);
    controller.resetLatency();
    expect(controller.getLatencySummary().sampleCount).toBe(0);
  });

  it("evicts the oldest sample once the rolling window exceeds its fixed size", () => {
    const controller = new ShellAndTelemetryController();
    for (let i = 0; i < 55; i += 1) {
      controller.recordLatencyEvent({ startedAt: 0, completedAt: i + 1 });
    }
    expect(controller.getLatencySummary().sampleCount).toBe(50);
  });
});

describe("ShellAndTelemetryController usage popover", () => {
  const turns = [
    { sessionKey: "s1", sessionLabel: "Session 1", input: 100, output: 50 },
    { sessionKey: "s1", sessionLabel: "Session 1", input: 100, output: 50 },
    { sessionKey: "s2", sessionLabel: "Session 2", input: 10, output: 5 },
  ];

  it("defaults to grouping by session, and can be switched to model", () => {
    const controller = new ShellAndTelemetryController();
    expect(controller.getUsagePopoverGroupBy()).toBe("session");

    const bySession = controller.getUsagePopoverRows(turns);
    expect(bySession.map((r) => r.key)).toEqual(["s1", "s2"]);

    controller.setUsagePopoverGroupBy("model");
    expect(controller.getUsagePopoverGroupBy()).toBe("model");
    const byModel = controller.getUsagePopoverRows(turns);
    expect(byModel).toHaveLength(1);
    expect(byModel[0]!.key).toBe("__unknown__");
  });

  it("starts collapsed and toggles independently of the recap bar", () => {
    const controller = new ShellAndTelemetryController();
    expect(controller.isUsagePopoverExpanded()).toBe(false);
    expect(controller.toggleUsagePopoverExpanded()).toBe(true);
    expect(controller.isRecapBarExpanded()).toBe(false);
    expect(controller.toggleUsagePopoverExpanded()).toBe(false);
  });

  it("reports emptiness only when every row's totals are zero/unknown", () => {
    const controller = new ShellAndTelemetryController();
    expect(controller.isUsagePopoverEmptyFor([])).toBe(true);
    expect(controller.isUsagePopoverEmptyFor(turns)).toBe(false);
    expect(
      controller.isUsagePopoverEmptyFor([{ sessionKey: "s1", input: 0, output: 0 }]),
    ).toBe(true);
  });

  it("exposes the raw aggregation and formatting helpers unchanged", () => {
    const controller = new ShellAndTelemetryController();
    const totals = controller.accumulateUsagePopoverTotals(turns);
    expect(totals).toEqual({ input: 210, output: 105, cacheRead: 0, cacheWrite: 0, costUsd: null });
    expect(controller.formatUsagePopoverTokenCount(1500)).toBe("1.5K");
    expect(controller.formatUsagePopoverCostUsd(null)).toBe("—");
    expect(controller.formatUsagePopoverCostUsd(0.004)).toBe("$0.0040");
  });
});
