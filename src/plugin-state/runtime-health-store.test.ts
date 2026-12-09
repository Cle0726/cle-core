// Runtime health store tests cover envelope validation, liveness filtering, display dedupe and cleanup.
import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveOpenClawStateSqlitePath } from "../state/openclaw-state-db.paths.js";
import {
  createOpenClawTestState,
  type OpenClawTestState,
} from "../test-utils/openclaw-test-state.js";
import {
  clearPluginStateStoreForTests,
  resetPluginStateStoreForTests,
} from "./plugin-state-store.js";
import {
  createRuntimeHealthRecordEnvelope,
  createRuntimeHealthStore,
  type RuntimeHealthRecordEnvelope,
} from "./runtime-health-store.js";

type TestRecord = RuntimeHealthRecordEnvelope & { group: string };

let testState: OpenClawTestState | undefined;

beforeAll(async () => {
  testState = await createOpenClawTestState({ label: "runtime-health-store" });
  rmSync(path.dirname(resolveOpenClawStateSqlitePath()), { recursive: true, force: true });
});

beforeEach(() => {
  testState?.applyEnv();
  clearPluginStateStoreForTests();
});

afterEach(() => {
  resetPluginStateStoreForTests({ closeDatabase: false });
});

afterAll(async () => {
  resetPluginStateStoreForTests();
  await testState?.cleanup();
});

function makeStore(pick: "earliest" | "latest", namespace = "health-test") {
  return createRuntimeHealthStore<TestRecord>({
    ownerId: "core:runtime-health-test",
    namespace,
    maxEntries: 50,
    normalizeRecord: (value) =>
      typeof value.group === "string"
        ? {
            processId: value.processId,
            processToken: value.processToken,
            processStartTime: value.processStartTime,
            failedAtMs: value.failedAtMs,
            group: value.group,
          }
        : undefined,
    displayKey: (record) => record.group,
    pick,
  });
}

function ownRecord(group: string, failedAtMs: number): TestRecord {
  return { ...createRuntimeHealthRecordEnvelope(new Date(failedAtMs)), group };
}

describe("createRuntimeHealthRecordEnvelope", () => {
  it("stamps the current process identity and failure time", () => {
    const a = createRuntimeHealthRecordEnvelope(new Date(1234));
    const b = createRuntimeHealthRecordEnvelope(new Date(5678));
    expect(a.processId).toBe(process.pid);
    expect(a.failedAtMs).toBe(1234);
    expect(b.failedAtMs).toBe(5678);
    expect(a.processToken).toBe(b.processToken);
    expect(a.processToken.length).toBeGreaterThan(0);
  });
});

describe("runtime health store", () => {
  it("round-trips own-process records", () => {
    const store = makeStore("latest");
    store.register("k1", ownRecord("g1", 100));
    const list = store.list();
    expect(list).toHaveLength(1);
    expect(list[0]?.group).toBe("g1");
  });

  it("overwrites a record registered under the same key", () => {
    const store = makeStore("latest");
    store.register("k1", ownRecord("g1", 100));
    store.register("k1", ownRecord("g1", 200));
    expect(store.list().map((r) => r.failedAtMs)).toEqual([200]);
  });

  it("dedupes by display group, picking latest or earliest", () => {
    const latest = makeStore("latest", "health-latest");
    latest.register("a", ownRecord("g", 100));
    latest.register("b", ownRecord("g", 300));
    latest.register("c", ownRecord("g", 200));
    expect(latest.list().map((r) => r.failedAtMs)).toEqual([300]);

    const earliest = makeStore("earliest", "health-earliest");
    earliest.register("a", ownRecord("g", 300));
    earliest.register("b", ownRecord("g", 100));
    earliest.register("c", ownRecord("g", 200));
    expect(earliest.list().map((r) => r.failedAtMs)).toEqual([100]);
  });

  it("keeps distinct display groups separate", () => {
    const store = makeStore("latest");
    store.register("a", ownRecord("g1", 100));
    store.register("b", ownRecord("g2", 200));
    expect(
      store
        .list()
        .map((r) => r.group)
        .toSorted(),
    ).toEqual(["g1", "g2"]);
  });

  it("drops own-pid records from a different incarnation", () => {
    const store = makeStore("latest");
    store.register("stale", { ...ownRecord("g", 100), processToken: "predecessor" });
    expect(store.list()).toEqual([]);
  });

  it("drops sibling records whose start time cannot be verified", () => {
    const store = makeStore("latest");
    const siblingPid = 2 ** 22 + 12345;
    store.register("sib", {
      ...ownRecord("g", 100),
      processId: siblingPid,
      processStartTime: null,
    });
    expect(store.list()).toEqual([]);
  });

  it("drops records with an invalid envelope or rejected domain fields", () => {
    const store = makeStore("latest");
    const base = ownRecord("g", 100);
    const bad: unknown[] = [
      { ...base, processId: 0 },
      { ...base, processId: 1.5 },
      { ...base, processToken: "" },
      { ...base, processStartTime: -1 },
      { ...base, failedAtMs: "soon" },
      { ...base, group: 42 },
    ];
    bad.forEach((record, index) => store.register(`bad-${index}`, record as TestRecord));
    expect(store.list()).toEqual([]);
  });

  it("rejects non-finite failure times at write time", () => {
    const store = makeStore("latest");
    expect(() => store.register("nan", { ...ownRecord("g", 1), failedAtMs: Number.NaN })).toThrow(
      /finite number/,
    );
  });

  it("clearForProcess removes only matching records", () => {
    const store = makeStore("latest");
    store.register("a", ownRecord("g1", 100));
    store.register("b", ownRecord("g2", 200));
    store.clearForProcess(process.pid, (record) => record.group === "g1");
    expect(store.list().map((r) => r.group)).toEqual(["g2"]);
    store.clearForProcess(process.pid);
    expect(store.list()).toEqual([]);
  });

  it("clearForProcess leaves other process ids untouched", () => {
    const store = makeStore("latest");
    store.register("a", ownRecord("g", 100));
    store.clearForProcess(process.pid + 1);
    expect(store.list()).toHaveLength(1);
  });
});
