// Verifies task registry summary counters.
import { describe, expect, it } from "vitest";
import { createEmptyTaskRegistrySummary, summarizeTaskRecords } from "./task-registry.summary.js";
import type { TaskRecord } from "./task-registry.types.js";

function rec(status: string, runtime = "subagent"): TaskRecord {
  return { status, runtime } as unknown as TaskRecord;
}

describe("task registry summary", () => {
  it("returns zeroed counters for no records", () => {
    expect(summarizeTaskRecords([])).toEqual(createEmptyTaskRegistrySummary());
    expect(createEmptyTaskRegistrySummary().total).toBe(0);
  });

  it("counts active, terminal, failures and per-runtime totals", () => {
    const s = summarizeTaskRecords([
      rec("queued"),
      rec("running", "acp"),
      rec("succeeded", "cli"),
      rec("failed", "cron"),
      rec("timed_out"),
      rec("lost"),
      rec("cancelled"),
    ]);
    expect(s.total).toBe(7);
    expect(s.active).toBe(2);
    expect(s.terminal).toBe(5);
    expect(s.failures).toBe(3);
    expect(s.byStatus.queued).toBe(1);
    expect(s.byStatus.cancelled).toBe(1);
    expect(s.byRuntime).toEqual({ subagent: 4, acp: 1, cli: 1, cron: 1 });
  });
});
