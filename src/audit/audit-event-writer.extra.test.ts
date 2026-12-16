import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { cleanupTempDirs, makeTempDir } from "../../test/helpers/temp-dir.js";
import { closeOpenClawStateDatabaseForTest } from "../state/openclaw-state-db.js";
import { listAuditEvents } from "./audit-event-store.js";
import type { AuditEventInput } from "./audit-event-types.js";
import { createAuditEventWriter, testApi } from "./audit-event-writer.js";

const tempDirs: string[] = [];

// Build absolute file URLs for the host platform (adds the drive letter on Windows).
function fileUrl(posixPath: string): string {
  return pathToFileURL(path.resolve(posixPath)).href;
}

function mk(sourceSequence: number): AuditEventInput {
  return {
    sourceSequence,
    occurredAt: Date.now(),
    kind: "agent_run",
    action: "agent.run.started",
    status: "started",
    actorType: "agent",
    actorId: "main",
    agentId: "main",
    runId: "run-extra",
  };
}

afterEach(() => {
  closeOpenClawStateDatabaseForTest();
});

afterAll(() => {
  cleanupTempDirs(tempDirs);
});

describe("audit event writer (extra coverage)", () => {
  it("resolves the source worker next to the module and the dist worker under /dist/", () => {
    const src = testApi.resolveAuditEventWriterUrl(
      fileUrl("/repo/src/audit/audit-event-writer.ts"),
    );
    expect(src.href).toBe(fileUrl("/repo/src/audit/audit-event-writer.worker.ts"));
    const dist = testApi.resolveAuditEventWriterUrl(
      fileUrl("/repo/dist/chunks/audit-event-writer.js"),
    );
    expect(dist.href).toBe(fileUrl("/repo/dist/audit/audit-event-writer.worker.js"));
  });

  it("exposes a positive default queue bound", () => {
    expect(testApi.maxPendingAuditEvents).toBeGreaterThan(0);
  });

  it("drops and reports when the queue bound is reached", async () => {
    const stateDir = makeTempDir(tempDirs, "openclaw-audit-writer-extra-");
    const errors: string[] = [];
    const writer = createAuditEventWriter({
      stateDir,
      maxPending: 1,
      onError: (error) => errors.push(error),
    });
    await writer.ready;
    expect(writer.record(mk(1))).toBe(true);
    // The worker answers asynchronously, so a second synchronous call still sees pending=1.
    expect(writer.record(mk(2))).toBe(false);
    expect(errors.some((e) => e.includes("queue is full (1)"))).toBe(true);
    await writer.stop();
    const events = listAuditEvents({
      database: { env: { OPENCLAW_STATE_DIR: stateDir } },
      limit: 10,
    }).events;
    expect(events.map((e) => e.sourceSequence)).toEqual([1]);
  });

  it("rejects records after stop without reporting an error, and stop is idempotent", async () => {
    const stateDir = makeTempDir(tempDirs, "openclaw-audit-writer-extra-");
    const errors: string[] = [];
    const writer = createAuditEventWriter({ stateDir, onError: (error) => errors.push(error) });
    await writer.ready;
    await writer.stop();
    await expect(writer.stop()).resolves.toBeUndefined();
    expect(writer.record(mk(1))).toBe(false);
    expect(errors).toEqual([]);
  });

  it("clamps a non-positive maxPending to one slot", async () => {
    const stateDir = makeTempDir(tempDirs, "openclaw-audit-writer-extra-");
    const writer = createAuditEventWriter({ stateDir, maxPending: 0, onError: () => {} });
    await writer.ready;
    expect(writer.record(mk(1))).toBe(true);
    await writer.stop();
  });
});
