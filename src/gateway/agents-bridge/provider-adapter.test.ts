import { describe, expect, it } from "vitest";
import {
  ADAPTER_EVENT_KINDS,
  OPTIONAL_METHODS,
  REQUIRED_METHODS,
  RUNTIME_MODES,
  assertSessionRuntime,
  classifyAdapterFailure,
  createAdapterEvent,
  normalizeRuntimePolicy,
  type AdapterEvent,
  type SessionRuntime,
} from "./provider-adapter.js";

describe("provider-adapter contract", () => {
  it("event union is frozen, validates kind and terminal variants", () => {
    expect(Object.isFrozen(ADAPTER_EVENT_KINDS)).toBe(true);
    expect(new Set(ADAPTER_EVENT_KINDS).size).toBe(15);
    for (const kind of ADAPTER_EVENT_KINDS) {
      const fields =
        kind === "turn.terminal"
          ? { status: "completed", threadDisposition: "reusable" }
          : { threadId: "t" };
      const event = createAdapterEvent(kind, fields);
      expect(event).toEqual({ ...fields, kind });
      expect(Object.isFrozen(event)).toBe(true);
    }
    for (const status of ["completed", "interrupted", "cancelled"]) {
      expect(
        createAdapterEvent("turn.terminal", { status, threadDisposition: "broken" }).status,
      ).toBe(status);
    }
    expect(
      createAdapterEvent("turn.terminal", {
        status: "failed",
        threadDisposition: "broken",
        failure: {},
        retry: {},
      }).status,
    ).toBe("failed");
    expect(() => createAdapterEvent("nope")).toThrow(/unknown/);
    expect(() => createAdapterEvent("message.updated", null)).toThrow(/fields/);
    expect(() => createAdapterEvent("message.updated", { kind: "turn.terminal" })).toThrow(/kind/);
    expect(() =>
      createAdapterEvent("turn.terminal", { status: "running", threadDisposition: "reusable" }),
    ).toThrow(/status/);
    expect(() => createAdapterEvent("turn.terminal", { status: "completed" })).toThrow(
      /threadDisposition/,
    );
    expect(() =>
      createAdapterEvent("turn.terminal", { status: "failed", threadDisposition: "broken" }),
    ).toThrow(/failure/);
  });

  it("runtime validates all required methods and event stream, and optional methods", () => {
    expect(Object.isFrozen(REQUIRED_METHODS)).toBe(true);
    expect(Object.isFrozen(OPTIONAL_METHODS)).toBe(true);
    const runtime = baseRuntime();
    expect(assertSessionRuntime(runtime)).toBe(runtime);
    expect(assertSessionRuntime({ ...runtime, events: [] }).events).toEqual([]);
    expect(assertSessionRuntime({ ...runtime, events: (async function* () {})() }).events).not.toBe(
      null,
    );
    expect(() => assertSessionRuntime(null)).toThrow(/ensureThread.*resumeThread.*events/);
    expect(() => assertSessionRuntime({ ...runtime, startTurn: 1, events: {} })).toThrow(
      /startTurn.*events/,
    );
    expect(() => assertSessionRuntime({ ...runtime, events: "not a stream" })).toThrow(/events/);
    expect(() => assertSessionRuntime({ ...runtime, stopTask: true })).toThrow(/stopTask/);
    expect(() => assertSessionRuntime({ ...runtime, stopTask() {}, mcpApps: {} })).not.toThrow();
  });

  it("runtime policy clamps each requested mode to the administrator ceiling", () => {
    expect(Object.isFrozen(RUNTIME_MODES)).toBe(true);
    for (const [i, runtimeMode] of RUNTIME_MODES.entries()) {
      for (const [j, maxRuntimeMode] of RUNTIME_MODES.entries()) {
        const input = {
          runtimeMode,
          maxRuntimeMode,
          interactionMode: "plan",
          cwd: "/work",
          approvalPolicy: { mode: "ask" },
          sandboxPolicy: { mode: "safe" },
        };
        expect(normalizeRuntimePolicy(input)).toEqual({
          ...input,
          runtimeMode: RUNTIME_MODES[Math.max(i, j)],
        });
      }
    }
    expect(normalizeRuntimePolicy().runtimeMode).toBe("full-access");
    expect(normalizeRuntimePolicy().interactionMode).toBe("default");
    for (const bad of [null, [], "auto"]) {
      expect(() => normalizeRuntimePolicy(bad)).toThrow(/policy/);
    }
    expect(() => normalizeRuntimePolicy({ runtimeMode: "bogus" })).toThrow(/runtimeMode/);
    expect(() => normalizeRuntimePolicy({ maxRuntimeMode: "bogus" })).toThrow(/maxRuntimeMode/);
    expect(() => normalizeRuntimePolicy({ interactionMode: "bogus" })).toThrow(/interactionMode/);
    expect(() => normalizeRuntimePolicy({ cwd: " " })).toThrow(/cwd/);
  });

  it("failure classification handles provider errors without leaking messages", () => {
    for (const text of [
      "额度用完",
      "配额耗尽",
      "rate limit",
      "usage limit",
      "HTTP 429",
      "resource_exhausted",
    ]) {
      expect(classifyAdapterFailure(text)).toEqual({ class: "usage_limit" });
    }
    expect(classifyAdapterFailure({ status: 429, resetAt: "2030-01-01T00:00:00Z" })).toEqual({
      class: "usage_limit",
      resetAt: "2030-01-01T00:00:00Z",
    });
    expect(classifyAdapterFailure({ class: "usage_limit", resetAt: 0 })).toEqual({
      class: "usage_limit",
      resetAt: 0,
    });
    const cases: Array<[unknown, string]> = [
      [new Error("login expired"), "auth"],
      [{ statusCode: 401 }, "auth"],
      [{ code: "ECONNRESET" }, "network"],
      [new Error("fetch failed"), "network"],
      [{ name: "AbortError" }, "interrupted"],
      ["取消操作", "interrupted"],
      [null, "unknown"],
      ["unrelated failure", "unknown"],
    ];
    for (const [input, expected] of cases) {
      expect(classifyAdapterFailure(input)).toEqual({ class: expected });
    }
    expect(classifyAdapterFailure({ message: "401 rate limit", resetAt: "" })).toEqual({
      class: "usage_limit",
    });
  });

  it("only retains numeric or parseable ISO timestamps in a quota failure resetAt", () => {
    const synthetic = "example-sensitive-value";
    for (const resetAt of [
      synthetic,
      `2030-01-01T00:00:00Z ${synthetic}`,
      "2030-99-01T00:00:00Z",
    ]) {
      expect(classifyAdapterFailure({ status: 429, resetAt })).toEqual({ class: "usage_limit" });
    }
    for (const resetAt of [
      "2030-01-01T00:00:00Z",
      "2030-01-01T08:30:00.123+08:00",
      "2030-01-01T00:00:00.123456Z",
      0,
      1900000000000,
    ]) {
      expect(classifyAdapterFailure({ status: 429, resetAt })).toEqual({
        class: "usage_limit",
        resetAt,
      });
    }
  });

  // K8E-1 boundary gaps: the classifier joins every recognized field into one
  // string and matches in usage→auth→network→interrupted priority order.
  it("failure classification covers mixed Chinese/English text and conflicting status fields", () => {
    // Mixed-language quota wording still wins over a co-present auth token.
    expect(classifyAdapterFailure({ message: "额度已用完 quota exhausted", status: 401 })).toEqual({
      class: "usage_limit",
    });
    // Both status and statusCode are joined; neither is discarded. A network
    // statusCode alongside an auth status still classifies as auth (first
    // matching pattern in the joined text wins).
    expect(classifyAdapterFailure({ status: 401, statusCode: "ECONNRESET" })).toEqual({
      class: "auth",
    });
    expect(classifyAdapterFailure({ status: 503, statusCode: 401 })).toEqual({
      class: "auth",
    });
    // Blank resetAt is ignored for any class; numeric zero is preserved.
    expect(classifyAdapterFailure({ message: "rate limit", resetAt: "  " })).toEqual({
      class: "usage_limit",
    });
    expect(classifyAdapterFailure({ message: "429", resetAt: 0 })).toEqual({
      class: "usage_limit",
      resetAt: 0,
    });
    // A bare 429 without any quota wording is still a quota signal.
    expect(classifyAdapterFailure({ status: 429 })).toEqual({ class: "usage_limit" });
  });
});

// ---------------------------------------------------------------------------
// Reusable acceptance fixture protocol for P5-1..3. `makeRuntime()` creates a
// fresh isolated session and returns `{runtime, controls, dispose?}`. Controls
// translate test stimuli into provider-protocol input, not manufactured
// observations. `snapshot()` reads actual projected state; `events()` returns
// captured adapter events. The fixture creates the parent thread and uses
// threadId='parent', turnId='turn', childId='child'. Adapter start/interrupt
// calls must go through the real runtime under test. `finishParent()` simulates
// a provider terminal message, not the child finishing. `dispose()` releases
// resources.
// ---------------------------------------------------------------------------

export type AdapterTrapSnapshot = {
  turnStatus: "idle" | "running" | "starting" | "completed" | "failed" | "interrupted" | string;
  children: Array<{ id: string; status: string }>;
  pendingApprovals: Array<{ id: string }>;
};

export type AdapterTrapControls = {
  beginBackground(): Promise<unknown>;
  completeBackground(): Promise<unknown>;
  beginChild(): Promise<unknown>;
  finishParent(): Promise<unknown>;
  openApproval(): Promise<unknown>;
  fail(error: unknown): Promise<unknown>;
  snapshot(): Promise<AdapterTrapSnapshot>;
  events(): Promise<AdapterEvent[]>;
};

export type AdapterTrapFixture = {
  runtime: SessionRuntime;
  controls: AdapterTrapControls;
  dispose?(): unknown;
};

export async function runAdapterTraps(
  makeRuntime: () => AdapterTrapFixture | Promise<AdapterTrapFixture>,
): Promise<void> {
  async function scenario(
    run: (runtime: SessionRuntime, controls: AdapterTrapControls) => Promise<void>,
  ) {
    const fixture = await makeRuntime();
    try {
      assertSessionRuntime(fixture.runtime);
      await run(fixture.runtime, fixture.controls);
    } finally {
      await fixture.dispose?.();
    }
  }
  const threadId = "parent";
  const turnId = "turn";
  const childId = "child";
  const start = (runtime: SessionRuntime) => runtime.startTurn({ threadId, turnId });
  const stop = (runtime: SessionRuntime) => runtime.interruptTurn({ threadId, turnId });
  const isRunning = (state: AdapterTrapSnapshot) =>
    ["running", "starting"].includes(state.turnStatus);

  await scenario(async (runtime, controls) => {
    await stop(runtime);
    // A pre-empted start may reject; it must not activate the turn either way.
    try {
      await start(runtime);
    } catch {
      // ignore
    }
    expect(isRunning(await controls.snapshot()), "pre-start stop left turn running").toBe(false);
    const events = await controls.events();
    expect(
      events.some((e) => e.kind === "provider_turn.updated" && e.status === "running"),
      "pre-start stop emitted a running turn",
    ).toBe(false);
  });
  await scenario(async (runtime, controls) => {
    await start(runtime);
    expect((await controls.snapshot()).turnStatus, "turn did not start").toBe("running");
    await controls.beginBackground();
    const before = (await controls.events()).length;
    await controls.completeBackground();
    const after = (await controls.events()).slice(before);
    expect(
      after.some(
        (e) =>
          e.kind === "background_work.updated" &&
          e.threadId === threadId &&
          e.status === "completed",
      ),
      "background completion did not notify parent",
    ).toBe(true);
  });
  await scenario(async (runtime, controls) => {
    await start(runtime);
    expect((await controls.snapshot()).turnStatus, "turn did not start").toBe("running");
    await controls.beginChild();
    expect(
      (await controls.snapshot()).children.some((c) => c.id === childId && c.status === "running"),
      "child must be running before parent ends",
    ).toBe(true);
    await controls.finishParent();
    const snapshot = await controls.snapshot();
    expect(snapshot.turnStatus, "parent must end before checking child").toBe("completed");
    expect(
      snapshot.children.some((c) => c.id === childId && c.status === "running"),
      "child lost when parent ended",
    ).toBe(true);
  });
  for (const ending of ["failure", "stop"] as const) {
    await scenario(async (runtime, controls) => {
      await start(runtime);
      expect((await controls.snapshot()).turnStatus, "turn did not start").toBe("running");
      await controls.openApproval();
      expect(
        (await controls.snapshot()).pendingApprovals.length,
        "approval was not opened",
      ).toBeGreaterThan(0);
      if (ending === "failure") {
        await controls.fail(new Error("provider failed"));
      } else {
        await stop(runtime);
      }
      const snapshot = await controls.snapshot();
      expect(snapshot.turnStatus, `${ending} did not end turn`).toBe(
        ending === "failure" ? "failed" : "interrupted",
      );
      expect(snapshot.pendingApprovals.length, `${ending} left a pending approval`).toBe(0);
    });
  }
  await scenario(async (runtime, controls) => {
    await start(runtime);
    const before = (await controls.events()).length;
    await controls.fail(new Error("429 rate limit"));
    const events = (await controls.events()).slice(before);
    expect(
      events.some(
        (e) =>
          e.kind === "turn.terminal" && e.status === "failed" && e.failure?.class === "usage_limit",
      ),
      "quota failure was not emitted as usage_limit",
    ).toBe(true);
  });
}

function baseRuntime(): SessionRuntime & Record<string, unknown> {
  return Object.fromEntries(
    REQUIRED_METHODS.map((name) => [name, async () => {}]),
  ) as unknown as SessionRuntime & Record<string, unknown>;
}

// An isolated provider simulator. Controls feed provider messages; the runtime
// projects them and emits adapter events. A later CLI adapter supplies its own
// fixture controls.
function makeMemoryRuntime({
  leakApprovals = false,
}: { leakApprovals?: boolean } = {}): AdapterTrapFixture {
  let stopped = false;
  const state: AdapterTrapSnapshot = { turnStatus: "idle", children: [], pendingApprovals: [] };
  const events: AdapterEvent[] = [];
  const emit = (kind: string, fields: Record<string, unknown>) =>
    events.push(createAdapterEvent(kind, fields));
  const runtime = baseRuntime();
  runtime.events = events;
  runtime.startTurn = async () => {
    if (stopped) {
      return;
    }
    state.turnStatus = "running";
    emit("provider_turn.updated", { threadId: "parent", status: "running" });
  };
  runtime.interruptTurn = async () => {
    stopped = true;
    state.turnStatus = "interrupted";
    if (!leakApprovals) {
      state.pendingApprovals = [];
    }
    emit("turn.terminal", { status: "interrupted", threadDisposition: "reusable" });
  };
  const controls: AdapterTrapControls = {
    beginBackground: async () =>
      emit("background_work.updated", { threadId: "parent", status: "running" }),
    completeBackground: async () =>
      emit("background_work.updated", { threadId: "parent", status: "completed" }),
    beginChild: async () => {
      state.children.push({ id: "child", status: "running" });
    },
    finishParent: async () => {
      state.turnStatus = "completed";
      emit("turn.terminal", { status: "completed", threadDisposition: "reusable" });
    },
    openApproval: async () => {
      state.pendingApprovals.push({ id: "approval" });
    },
    fail: async (error) => {
      state.turnStatus = "failed";
      if (!leakApprovals) {
        state.pendingApprovals = [];
      }
      emit("turn.terminal", {
        status: "failed",
        threadDisposition: "reusable",
        failure: classifyAdapterFailure(error),
        retry: {},
      });
    },
    snapshot: async () => structuredClone(state),
    events: async () => [...events],
  };
  return { runtime, controls };
}

describe("provider-adapter traps", () => {
  it("five adapter traps pass with an isolated memory adapter", async () => {
    await runAdapterTraps(() => makeMemoryRuntime());
  });

  it("trap checker detects an adapter that leaks approvals", async () => {
    await expect(runAdapterTraps(() => makeMemoryRuntime({ leakApprovals: true }))).rejects.toThrow(
      /failure left a pending approval/,
    );
  });
});
