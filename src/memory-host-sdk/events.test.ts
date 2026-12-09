// Memory host event tests cover JSONL append, read, limit, and corrupt-line handling.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MEMORY_HOST_EVENT_LOG_RELATIVE_PATH,
  appendMemoryHostEvent,
  readMemoryHostEventRecords,
  readMemoryHostEvents,
  resolveMemoryHostEventLogPath,
  type MemoryHostEventRecord,
} from "./events.js";

let workspaceDir: string;

beforeEach(async () => {
  workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), "memory-host-events-"));
});

afterEach(async () => {
  await fs.rm(workspaceDir, { recursive: true, force: true });
});

function recall(query: string): MemoryHostEventRecord {
  return {
    type: "memory.recall.recorded",
    timestamp: "2026-01-01T00:00:00.000Z",
    query,
    resultCount: 0,
    results: [],
  };
}

function skipped(query: string): MemoryHostEventRecord {
  return {
    type: "memory.recall.skipped",
    timestamp: "2026-01-01T00:00:00.000Z",
    query,
    reason: "non-short-term-memory-path",
    eligibleResultCount: 0,
    skippedResultCount: 1,
    results: [],
  };
}

function dream(): MemoryHostEventRecord {
  return {
    type: "memory.dream.completed",
    timestamp: "2026-01-01T00:00:00.000Z",
    phase: "deep",
    lineCount: 3,
    storageMode: "inline",
  };
}

describe("memory host events", () => {
  it("resolves the log path inside the workspace", () => {
    expect(resolveMemoryHostEventLogPath(workspaceDir)).toBe(
      path.join(workspaceDir, MEMORY_HOST_EVENT_LOG_RELATIVE_PATH),
    );
  });

  it("returns empty lists when the log does not exist", async () => {
    expect(await readMemoryHostEvents({ workspaceDir })).toEqual([]);
    expect(await readMemoryHostEventRecords({ workspaceDir })).toEqual([]);
  });

  it("appends events as JSONL and reads them back in order", async () => {
    await appendMemoryHostEvent(workspaceDir, recall("a"));
    await appendMemoryHostEvent(workspaceDir, dream());
    const raw = await fs.readFile(resolveMemoryHostEventLogPath(workspaceDir), "utf8");
    expect(raw.trim().split("\n")).toHaveLength(2);
    const events = await readMemoryHostEvents({ workspaceDir });
    expect(events.map((e) => e.type)).toEqual(["memory.recall.recorded", "memory.dream.completed"]);
  });

  it("skips malformed lines and unknown event types", async () => {
    await appendMemoryHostEvent(workspaceDir, recall("first"));
    const logPath = resolveMemoryHostEventLogPath(workspaceDir);
    await fs.appendFile(logPath, 'not json\n{"type":"memory.unknown"}\n\n');
    await appendMemoryHostEvent(workspaceDir, recall("second"));
    const events = await readMemoryHostEvents({ workspaceDir });
    expect(events).toHaveLength(2);
  });

  it("hides skipped diagnostics from readMemoryHostEvents but not from records", async () => {
    await appendMemoryHostEvent(workspaceDir, recall("a"));
    await appendMemoryHostEvent(workspaceDir, skipped("b"));
    expect(await readMemoryHostEvents({ workspaceDir })).toHaveLength(1);
    const records = await readMemoryHostEventRecords({ workspaceDir });
    expect(records.map((r) => r.type)).toEqual(["memory.recall.recorded", "memory.recall.skipped"]);
  });

  it("applies limit to the most recent events", async () => {
    for (const q of ["a", "b", "c"]) {
      await appendMemoryHostEvent(workspaceDir, recall(q));
    }
    const last2 = await readMemoryHostEvents({ workspaceDir, limit: 2 });
    expect(last2.map((e) => (e.type === "memory.recall.recorded" ? e.query : ""))).toEqual([
      "b",
      "c",
    ]);
    expect(await readMemoryHostEvents({ workspaceDir, limit: 0 })).toEqual([]);
    expect(await readMemoryHostEventRecords({ workspaceDir, limit: 1 })).toHaveLength(1);
    expect(await readMemoryHostEventRecords({ workspaceDir, limit: -3 })).toEqual([]);
  });

  it("applies the limit after filtering skipped records", async () => {
    await appendMemoryHostEvent(workspaceDir, recall("a"));
    await appendMemoryHostEvent(workspaceDir, skipped("b"));
    await appendMemoryHostEvent(workspaceDir, skipped("c"));
    const events = await readMemoryHostEvents({ workspaceDir, limit: 1 });
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("memory.recall.recorded");
  });
});
