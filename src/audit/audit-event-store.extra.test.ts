import { afterAll, afterEach, describe, expect, it } from "vitest";
import { cleanupTempDirs, makeTempDir } from "../../test/helpers/temp-dir.js";
import { closeOpenClawStateDatabaseForTest } from "../state/openclaw-state-db.js";
import {
  auditEventStoreLimits,
  listAuditEvents,
  pruneExpiredAuditEvents,
  recordAuditEvent,
} from "./audit-event-store.js";
import type { AuditEventInput } from "./audit-event-types.js";

const tempDirs: string[] = [];

function db() {
  return { env: { OPENCLAW_STATE_DIR: makeTempDir(tempDirs, "openclaw-audit-extra-") } };
}

function mk(overrides: Partial<AuditEventInput> = {}): AuditEventInput {
  return {
    sourceSequence: 1,
    occurredAt: Date.now(),
    kind: "agent_run",
    action: "agent.run.started",
    status: "started",
    actorType: "agent",
    actorId: "main",
    agentId: "main",
    runId: "run-1",
    ...overrides,
  };
}

afterEach(() => {
  closeOpenClawStateDatabaseForTest();
});

afterAll(() => {
  cleanupTempDirs(tempDirs);
});

describe("audit event store (extra coverage)", () => {
  it("round-trips optional fields and omits absent ones", () => {
    const database = db();
    const full = recordAuditEvent(
      mk({
        kind: "tool_action",
        action: "tool.action.finished",
        status: "failed",
        errorCode: "tool_failed",
        sessionKey: "agent:main:main",
        sessionId: "s-1",
        toolCallId: "call-1",
        toolName: "exec",
      }),
      database,
    );
    expect(full).toMatchObject({
      errorCode: "tool_failed",
      sessionKey: "agent:main:main",
      sessionId: "s-1",
      toolCallId: "call-1",
      toolName: "exec",
      redaction: "metadata_only",
    });
    const bare = recordAuditEvent(mk({ sourceSequence: 2 }), database);
    expect(bare).toBeDefined();
    for (const key of ["errorCode", "sessionKey", "sessionId", "toolCallId", "toolName"]) {
      expect(bare).not.toHaveProperty(key);
    }
    expect(bare?.eventId).not.toBe(full?.eventId);
  });

  it("returns an empty page without a cursor when nothing is stored", () => {
    expect(listAuditEvents({ database: db(), limit: 5 })).toEqual({ events: [] });
  });

  it("omits nextCursor when the page exactly fits the limit", () => {
    const database = db();
    const now = Date.now();
    recordAuditEvent(mk({ sourceSequence: 1, occurredAt: now }), database);
    recordAuditEvent(mk({ sourceSequence: 2, occurredAt: now }), database);
    const page = listAuditEvents({ database, limit: 2 });
    expect(page.events).toHaveLength(2);
    expect(page.nextCursor).toBeUndefined();
  });

  it("applies each filter independently", () => {
    const database = db();
    const now = Date.now();
    recordAuditEvent(
      mk({ sourceSequence: 1, occurredAt: now, agentId: "a", runId: "r1" }),
      database,
    );
    recordAuditEvent(
      mk({
        sourceSequence: 2,
        occurredAt: now + 10,
        agentId: "b",
        runId: "r2",
        sessionKey: "agent:b:main",
        kind: "tool_action",
        action: "tool.action.started",
        status: "succeeded",
      }),
      database,
    );
    const seqs = (filters: object) =>
      listAuditEvents({ database, limit: 10, filters }).events.map((e) => e.sourceSequence);
    expect(seqs({ agentId: "a" })).toEqual([1]);
    expect(seqs({ agentId: "b" })).toEqual([2]);
    expect(seqs({ runId: "r2" })).toEqual([2]);
    expect(seqs({ sessionKey: "agent:b:main" })).toEqual([2]);
    expect(seqs({ kind: "tool_action" })).toEqual([2]);
    expect(seqs({ status: "started" })).toEqual([1]);
    expect(seqs({ agentId: "zzz" })).toEqual([]);
  });

  it("treats after/before as inclusive bounds", () => {
    const database = db();
    const now = Date.now();
    for (const i of [0, 1, 2]) {
      recordAuditEvent(mk({ sourceSequence: i + 1, occurredAt: now + i }), database);
    }
    const seqs = (filters: object) =>
      listAuditEvents({ database, limit: 10, filters }).events.map((e) => e.sourceSequence);
    expect(seqs({ after: now + 1 })).toEqual([3, 2]);
    expect(seqs({ before: now + 1 })).toEqual([2, 1]);
    expect(seqs({ after: now + 1, before: now + 1 })).toEqual([2]);
    expect(seqs({ after: now + 5 })).toEqual([]);
  });

  it("pruneExpiredAuditEvents keeps rows inside the retention window and drops older rows", () => {
    const database = db();
    const now = Date.now();
    const cutoff = now - auditEventStoreLimits.retentionMs;
    recordAuditEvent(mk({ sourceSequence: 1, occurredAt: cutoff - 1 }), database);
    recordAuditEvent(mk({ sourceSequence: 2, occurredAt: cutoff + 1_000 }), database);
    recordAuditEvent(mk({ sourceSequence: 3, occurredAt: now }), database);
    pruneExpiredAuditEvents({ now, database });
    const kept = listAuditEvents({ database, limit: 10, now }).events;
    expect(kept.map((e) => e.sourceSequence).toSorted()).toEqual([2, 3]);
  });

  it("pruneExpiredAuditEvents is a no-op on an empty store", () => {
    const database = db();
    expect(() => pruneExpiredAuditEvents({ database })).not.toThrow();
    expect(listAuditEvents({ database, limit: 5 }).events).toEqual([]);
  });
});
