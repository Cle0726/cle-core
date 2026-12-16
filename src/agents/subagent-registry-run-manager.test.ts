/** Tests markSubagentRunPausedAfterYield: kill/delete guards, field resets and idempotency. */
import { describe, expect, it } from "vitest";
import { markSubagentRunPausedAfterYield } from "./subagent-registry-run-manager.js";
import type { SubagentRunRecord } from "./subagent-registry.types.js";

function makeEntry(overrides: Partial<SubagentRunRecord> = {}): SubagentRunRecord {
  return {
    runId: "run-1",
    childSessionKey: "agent:main:subagent:run-1",
    requesterSessionKey: "agent:main:main",
    requesterDisplayKey: "agent:main:main",
    task: "do a thing",
    cleanup: "keep",
    createdAt: 1_000,
    ...overrides,
  } as SubagentRunRecord;
}

describe("markSubagentRunPausedAfterYield", () => {
  it("refuses to revive a killed run", () => {
    const byReason = makeEntry({ endedReason: "subagent-killed" as never });
    const bySuppress = makeEntry({ suppressAnnounceReason: "killed" });
    expect(markSubagentRunPausedAfterYield({ entry: byReason, now: 5 })).toBe(false);
    expect(markSubagentRunPausedAfterYield({ entry: bySuppress, now: 5 })).toBe(false);
    expect(bySuppress.pauseReason).toBeUndefined();
  });

  it("refuses once delete cleanup has been dispatched", () => {
    const entry = makeEntry({ cleanup: "delete", deleteCleanupDispatchedAt: 10 });
    expect(markSubagentRunPausedAfterYield({ entry, now: 5 })).toBe(false);
    expect(entry.pauseReason).toBeUndefined();
  });

  it("marks a plain running entry as paused with the provided timestamps", () => {
    const entry = makeEntry({ startedAt: 100 });
    expect(markSubagentRunPausedAfterYield({ entry, startedAt: 200, endedAt: 300 })).toBe(true);
    expect(entry.startedAt).toBe(200);
    expect(entry.sessionStartedAt).toBe(200);
    expect(entry.endedAt).toBe(300);
    expect(entry.pauseReason).toBe("sessions_yield");
  });

  it("keeps an existing sessionStartedAt and falls back to now for endedAt", () => {
    const entry = makeEntry({ startedAt: 100, sessionStartedAt: 50 });
    markSubagentRunPausedAfterYield({ entry, startedAt: 200, now: 777 });
    expect(entry.sessionStartedAt).toBe(50);
    expect(entry.endedAt).toBe(777);
  });

  it("clears outcome, ended reason, cleanup and completion state", () => {
    const entry = makeEntry({
      endedAt: 1,
      outcome: { status: "ok" },
      cleanupHandled: true,
      cleanupCompletedAt: 9,
      expectsCompletionMessage: true,
      completion: { required: true, resultText: "done", capturedAt: 4 },
      delivery: { status: "delivered" } as never,
    });
    expect(markSubagentRunPausedAfterYield({ entry, now: 50 })).toBe(true);
    expect(entry.outcome).toBeUndefined();
    expect(entry.endedReason).toBeUndefined();
    expect(entry.cleanupHandled).toBe(false);
    expect(entry.cleanupCompletedAt).toBeUndefined();
    expect(entry.delivery?.status).toBe("pending");
    expect(entry.completion?.resultText).toBeUndefined();
    expect(entry.completion?.capturedAt).toBeUndefined();
  });

  it("resets delivery to not_required when no completion message is expected", () => {
    const entry = makeEntry({
      expectsCompletionMessage: false,
      delivery: { status: "delivered" } as never,
    });
    markSubagentRunPausedAfterYield({ entry, now: 5 });
    expect(entry.delivery?.status).toBe("not_required");
  });
});
