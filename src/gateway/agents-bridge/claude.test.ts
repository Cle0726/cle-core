import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  ClaudeAdapter,
  createClaudeAdapter,
  claudePermissionMode,
  type ClaudeAdapterOptions,
  type ClaudeSpawnImpl,
} from "./claude.js";
import {
  assertSessionRuntime,
  normalizeRuntimePolicy,
  type AdapterEvent,
  type SessionRuntime,
} from "./provider-adapter.js";

// Fake `claude` process: a pair of in-memory pipes speaking stream-json. No real CLI, no account.
const flush = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 15);
  });

type WrittenMessage = {
  type?: string;
  request?: { subtype?: string; mode?: string; model?: string };
  response?: {
    subtype?: string;
    request_id?: string;
    response?: { behavior?: string; updatedInput?: unknown; message?: string };
  };
  message?: { role?: string; content?: unknown; id?: string };
};

type FakeChild = EventEmitter & {
  stdin: PassThrough;
  stdout: PassThrough;
  killed: boolean;
  kill: () => void;
};

type Spawned = {
  command: string;
  args: string[];
  opts: Parameters<ClaudeSpawnImpl>[2];
  child: FakeChild;
  written: WrittenMessage[];
  send: (message: unknown) => void;
};

type HarnessOptions = Pick<ClaudeAdapterOptions, "command" | "env" | "interruptSettleMs"> & {
  interruptReply?: boolean;
};

type Harness = {
  adapter: ClaudeAdapter;
  spawns: Spawned[];
  captured: AdapterEvent[];
  last: () => Spawned;
};

function makeHarness({ interruptReply = true, ...options }: HarnessOptions = {}): Harness {
  const spawns: Spawned[] = [];
  const spawnImpl: ClaudeSpawnImpl = (command, args, opts) => {
    const child = new EventEmitter() as FakeChild;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.killed = false;
    child.kill = () => {
      child.killed = true;
      child.emit("exit", 0);
    };
    const written: WrittenMessage[] = [];
    createInterface({ input: child.stdin }).on("line", (line) => {
      const message = JSON.parse(line) as WrittenMessage;
      written.push(message);
      if (
        interruptReply &&
        message.type === "control_request" &&
        message.request?.subtype === "interrupt"
      ) {
        child.stdout.write(
          JSON.stringify({
            type: "result",
            subtype: "error_during_execution",
            is_error: true,
            result: "interrupted",
          }) + "\n",
        );
      }
    });
    const spawned: Spawned = {
      command,
      args,
      opts,
      child,
      written,
      send: (message) => child.stdout.write(JSON.stringify(message) + "\n"),
    };
    spawns.push(spawned);
    return child as unknown as ChildProcess;
  };
  const adapter = createClaudeAdapter({ spawnImpl, ...options });
  const captured: AdapterEvent[] = [];
  void (async () => {
    for await (const event of adapter.events()) {
      captured.push(event);
    }
  })();
  return { adapter, spawns, captured, last: () => spawns.at(-1) as Spawned };
}

const send = async (harness: Harness, message: unknown): Promise<void> => {
  harness.last().send(message);
  await flush();
};
const result = (extra: Record<string, unknown> = {}) => ({
  type: "result",
  subtype: "success",
  is_error: false,
  result: "ok",
  ...extra,
});

// ---------------------------------------------------------------------------
// Reusable acceptance fixture protocol for P5-1..3 (inlined from the source
// helper so this migration adds exactly two files). `makeRuntime()` creates a
// fresh isolated session and returns `{runtime, controls, dispose?}`. Controls
// translate test stimuli into provider-protocol input, not manufactured
// observations. `snapshot()` reads actual projected state; `events()` returns
// captured adapter events. The fixture creates the parent thread and uses
// threadId='parent', turnId='turn', childId='child'. Adapter start/interrupt
// calls must go through the real runtime under test. `finishParent()` simulates
// a provider terminal message, not the child finishing. `dispose()` releases
// resources.
// ---------------------------------------------------------------------------

type AdapterTrapSnapshot = {
  turnStatus: "idle" | "running" | "starting" | "completed" | "failed" | "interrupted" | string;
  children: Array<{ id: string; status: string }>;
  pendingApprovals: Array<{ id: string }>;
};

type AdapterTrapControls = {
  beginBackground(): Promise<unknown>;
  completeBackground(): Promise<unknown>;
  beginChild(): Promise<unknown>;
  finishParent(): Promise<unknown>;
  openApproval(): Promise<unknown>;
  fail(error: unknown): Promise<unknown>;
  snapshot(): Promise<AdapterTrapSnapshot>;
  events(): Promise<AdapterEvent[]>;
};

type AdapterTrapFixture = {
  runtime: SessionRuntime;
  controls: AdapterTrapControls;
  dispose?(): unknown;
};

async function runAdapterTraps(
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

function makeFixture(): AdapterTrapFixture {
  const harness = makeHarness();
  const { adapter } = harness;
  const controls: AdapterTrapControls = {
    beginBackground: () =>
      send(harness, {
        type: "system",
        subtype: "task_started",
        task_id: "bg",
        task_type: "local_bash",
        tool_use_id: "bash-1",
      }),
    completeBackground: () =>
      send(harness, {
        type: "system",
        subtype: "task_notification",
        task_id: "bg",
        status: "completed",
      }),
    beginChild: () =>
      send(harness, {
        type: "assistant",
        uuid: "a1",
        message: {
          id: "m1",
          content: [{ type: "tool_use", id: "child", name: "Task", input: {} }],
        },
      }),
    finishParent: () => send(harness, result()),
    openApproval: () =>
      send(harness, {
        type: "control_request",
        request_id: "req-1",
        request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } },
      }),
    fail: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      const status = Number(/\b(\d{3})\b/.exec(message)?.[1]) || undefined;
      return send(
        harness,
        result({
          is_error: true,
          subtype: "success",
          result: `API Error: ${message}`,
          api_error_status: status,
        }),
      );
    },
    snapshot: async () => {
      await flush();
      return adapter.readThreadSnapshot({ threadId: "parent" });
    },
    events: async () => {
      await flush();
      return [...harness.captured];
    },
  };
  return { runtime: adapter, controls, dispose: () => adapter.close() };
}

describe("Claude adapter", () => {
  it("passes the reusable adapter trap protocol", async () => {
    await runAdapterTraps(() => makeFixture());
  });

  it("implements the full SessionRuntime contract", () => {
    const adapter = createClaudeAdapter({
      spawnImpl: () => {
        throw new Error("must not spawn");
      },
    });
    assertSessionRuntime(adapter);
    expect(adapter).toBeInstanceOf(ClaudeAdapter);
    adapter.close();
  });

  it("stop before the turn starts spawns nothing and never reports running", async () => {
    const h = makeHarness();
    await h.adapter.interruptTurn({ threadId: "t", turnId: "u" });
    expect(await h.adapter.startTurn({ threadId: "t", turnId: "u", input: "hi" })).toEqual({
      status: "interrupted",
    });
    await flush();
    expect(h.spawns.length).toBe(0);
    expect(
      h.captured.some((e) => e.kind === "provider_turn.updated" && e.status === "running"),
    ).toBe(false);
    expect(h.captured.filter((e) => e.kind === "turn.terminal").length).toBe(1);
    h.adapter.close();
  });

  it("stop that lands while the turn is still preparing wins over the start", async () => {
    const h = makeHarness();
    const starting = h.adapter.startTurn({ threadId: "t", turnId: "u", input: "hi" });
    await h.adapter.interruptTurn({ threadId: "t", turnId: "u" });
    expect((await starting).status).toBe("interrupted");
    expect(h.spawns.length).toBe(0);
    h.adapter.close();
  });

  it("failure and stop leave no pending approval and cancel the request events", async () => {
    for (const ending of ["failure", "stop"] as const) {
      const h = makeHarness();
      await h.adapter.startTurn({ threadId: "t", turnId: "u", input: "hi" });
      await send(h, {
        type: "control_request",
        request_id: "r1",
        request: { subtype: "can_use_tool", tool_name: "Bash", input: {} },
      });
      expect((await h.adapter.readThreadSnapshot({ threadId: "t" })).pendingApprovals.length).toBe(
        1,
      );
      if (ending === "failure") {
        await send(h, result({ is_error: true, result: "boom" }));
      } else {
        await h.adapter.interruptTurn({ threadId: "t", turnId: "u" });
      }
      await flush();
      expect((await h.adapter.readThreadSnapshot({ threadId: "t" })).pendingApprovals.length).toBe(
        0,
      );
      expect(
        h.captured.some(
          (e) =>
            e.kind === "runtime_request.updated" &&
            e.requestId === "r1" &&
            e.status === "cancelled",
        ),
      ).toBe(true);
      await expect(
        h.adapter.respondToRuntimeRequest({ requestId: "r1", decision: "allow" }),
      ).rejects.toThrow(/no longer pending/);
      h.adapter.close();
    }
  });

  it("failure with a failed terminal always carries failure and retry", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({ threadId: "t", turnId: "u", input: "hi" });
    await send(h, result({ is_error: true, result: "boom" }));
    const terminal = h.captured.find((e) => e.kind === "turn.terminal");
    expect(terminal?.status).toBe("failed");
    expect(terminal?.failure).toEqual({ class: "unknown" });
    expect(terminal?.retry).toBe(false);
    expect(terminal?.threadDisposition).toBe("reusable");
    h.adapter.close();
  });

  it("429 and the usage-limit message become usage_limit with resetAt, without keeping the text", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({ threadId: "t", turnId: "u", input: "hi" });
    await send(h, result({ is_error: true, result: "Claude AI usage limit reached|1900000000" }));
    const terminal = h.captured.find((e) => e.kind === "turn.terminal");
    expect(terminal?.failure).toEqual({ class: "usage_limit", resetAt: 1900000000000 });
    expect(JSON.stringify(terminal).includes("Claude AI")).toBe(false);

    await h.adapter.startTurn({ threadId: "t", turnId: "v", input: "again" });
    await send(h, {
      type: "rate_limit_event",
      rate_limit_info: { status: "rejected", resetsAt: 1900000600 },
    });
    await send(
      h,
      result({ is_error: true, result: "API Error: 429 rate limited", api_error_status: 429 }),
    );
    const second = h.captured.findLast((e) => e.kind === "turn.terminal");
    expect(second?.failure).toEqual({ class: "usage_limit", resetAt: 1900000600000 });
    h.adapter.close();
  });

  it("auth and network failures are classified", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({ threadId: "t", turnId: "u", input: "hi" });
    await send(h, result({ is_error: true, result: "Invalid API key · Please run /login" }));
    await h.adapter.startTurn({ threadId: "t", turnId: "v", input: "hi" });
    await send(h, result({ is_error: true, result: "fetch failed: ECONNRESET" }));
    const classes = h.captured
      .filter((e) => e.kind === "turn.terminal")
      .map((e) => e.failure?.class);
    expect(classes).toEqual(["auth", "network"]);
    h.adapter.close();
  });

  it("approval answers travel back as control_response allow / deny", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({ threadId: "t", turnId: "u", input: "hi" });
    await send(h, {
      type: "control_request",
      request_id: "a",
      request: { subtype: "can_use_tool", tool_name: "Edit", input: { path: "x" } },
    });
    await send(h, {
      type: "control_request",
      request_id: "b",
      request: { subtype: "can_use_tool", tool_name: "Bash", input: {} },
    });
    expect(await h.adapter.respondToRuntimeRequest({ requestId: "a", decision: "allow" })).toEqual({
      requestId: "a",
      decision: "allow",
    });
    await h.adapter.respondToRuntimeRequest({ requestId: "b", decision: "decline" });
    await flush();
    const replies = h
      .last()
      .written.filter((m) => m.type === "control_response")
      .map((m) => m.response);
    expect(replies[0]).toEqual({
      subtype: "success",
      request_id: "a",
      response: { behavior: "allow", updatedInput: { path: "x" } },
    });
    expect(replies[1]?.response?.behavior).toBe("deny");
    expect(
      h.captured
        .filter((e) => e.kind === "runtime_request.updated" && e.status === "completed")
        .map((e) => e.decision),
    ).toEqual(["allow", "deny"]);
    h.adapter.close();
  });

  it("keeps identical provider approval IDs isolated across threads", async () => {
    const h = makeHarness();
    try {
      await h.adapter.startTurn({ threadId: "a", turnId: "turn-a", input: "first" });
      await h.adapter.startTurn({ threadId: "b", turnId: "turn-b", input: "second" });
      for (const [index, path] of [
        [0, "a.txt"],
        [1, "b.txt"],
      ] as const) {
        h.spawns[index]!.send({
          type: "control_request",
          request_id: "same-id",
          request: { subtype: "can_use_tool", tool_name: "Edit", input: { path } },
        });
      }
      await flush();
      expect((await h.adapter.readThreadSnapshot({ threadId: "a" })).pendingApprovals).toEqual([
        expect.objectContaining({ id: "same-id" }),
      ]);
      expect((await h.adapter.readThreadSnapshot({ threadId: "b" })).pendingApprovals).toEqual([
        expect.objectContaining({ id: "same-id" }),
      ]);
      await expect(
        h.adapter.respondToRuntimeRequest({ requestId: "same-id", decision: "allow" }),
      ).rejects.toThrow("approval is ambiguous");
      await h.adapter.respondToRuntimeRequest({
        threadId: "a",
        requestId: "same-id",
        decision: "allow",
      });
      await flush();
      const aReply = h.spawns[0]!.written.find(
        (message) => message.response?.request_id === "same-id",
      );
      expect(aReply?.response?.response).toEqual({
        behavior: "allow",
        updatedInput: { path: "a.txt" },
      });
      expect((await h.adapter.readThreadSnapshot({ threadId: "b" })).pendingApprovals).toHaveLength(
        1,
      );
      await h.adapter.respondToRuntimeRequest({ requestId: "same-id", decision: "deny" });
      await flush();
      expect((await h.adapter.readThreadSnapshot({ threadId: "b" })).pendingApprovals).toHaveLength(
        0,
      );
      const bReply = h.spawns[1]!.written.find(
        (message) => message.response?.request_id === "same-id",
      );
      expect(bReply?.response?.response?.behavior).toBe("deny");
    } finally {
      h.adapter.close();
    }
  });

  it("does not let one thread cancel another thread's identical approval ID", async () => {
    const h = makeHarness();
    try {
      await h.adapter.startTurn({ threadId: "a", turnId: "turn-a", input: "first" });
      await h.adapter.startTurn({ threadId: "b", turnId: "turn-b", input: "second" });
      for (const spawn of h.spawns) {
        spawn.send({
          type: "control_request",
          request_id: "same-id",
          request: { subtype: "can_use_tool", tool_name: "Bash", input: {} },
        });
      }
      await flush();
      h.spawns[0]!.send({ type: "control_cancel_request", request_id: "same-id" });
      await flush();
      expect((await h.adapter.readThreadSnapshot({ threadId: "a" })).pendingApprovals).toHaveLength(
        0,
      );
      expect((await h.adapter.readThreadSnapshot({ threadId: "b" })).pendingApprovals).toEqual([
        expect.objectContaining({ id: "same-id" }),
      ]);
    } finally {
      h.adapter.close();
    }
  });

  it("clearing a stopped turn preserves another thread's identical approval", async () => {
    const h = makeHarness();
    try {
      await h.adapter.startTurn({ threadId: "a", turnId: "turn-a", input: "first" });
      await h.adapter.startTurn({ threadId: "b", turnId: "turn-b", input: "second" });
      for (const spawn of h.spawns) {
        spawn.send({
          type: "control_request",
          request_id: "same-id",
          request: { subtype: "can_use_tool", tool_name: "Bash", input: {} },
        });
      }
      await flush();
      await h.adapter.interruptTurn({ threadId: "a", turnId: "turn-a" });
      expect((await h.adapter.readThreadSnapshot({ threadId: "a" })).pendingApprovals).toHaveLength(
        0,
      );
      expect((await h.adapter.readThreadSnapshot({ threadId: "b" })).pendingApprovals).toEqual([
        expect.objectContaining({ id: "same-id" }),
      ]);
    } finally {
      h.adapter.close();
    }
  });

  it("approval requests with no live turn, or a stale cancel, are denied or dropped quietly", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({ threadId: "t", turnId: "u", input: "hi" });
    await send(h, result());
    await send(h, {
      type: "control_request",
      request_id: "late",
      request: { subtype: "can_use_tool", tool_name: "Bash", input: {} },
    });
    expect((await h.adapter.readThreadSnapshot({ threadId: "t" })).pendingApprovals.length).toBe(0);
    expect(h.last().written.at(-1)?.response?.response?.behavior).toBe("deny");
    await send(h, { type: "control_cancel_request", request_id: "nope" });
    h.adapter.close();
  });

  it("background work and children are tracked past the end of the parent turn", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({ threadId: "t", turnId: "u", input: "hi" });
    await send(h, {
      type: "system",
      subtype: "task_started",
      task_id: "bg",
      task_type: "local_bash",
    });
    await send(h, {
      type: "assistant",
      uuid: "a1",
      message: { content: [{ type: "tool_use", id: "kid", name: "Task", input: {} }] },
    });
    await send(h, {
      type: "system",
      subtype: "task_started",
      task_id: "ag",
      task_type: "local_agent",
      tool_use_id: "kid",
    });
    expect(h.adapter.hasPendingBackgroundWork()).toBe(true);
    expect(h.adapter.hasPendingBackgroundWorkForThread({ threadId: "t" })).toBe(true);
    await send(h, result());
    let snap = await h.adapter.readThreadSnapshot({ threadId: "t" });
    expect(snap.turnStatus).toBe("completed");
    expect(snap.children).toEqual([{ id: "kid", status: "running" }]);
    expect(snap.pendingBackgroundWork).toBe(1);
    await send(h, {
      type: "system",
      subtype: "task_notification",
      task_id: "bg",
      status: "completed",
    });
    await send(h, {
      type: "system",
      subtype: "task_notification",
      task_id: "ag",
      status: "stopped",
    });
    snap = await h.adapter.readThreadSnapshot({ threadId: "t" });
    expect(snap.children).toEqual([{ id: "kid", status: "cancelled" }]);
    expect(snap.pendingBackgroundWork).toBe(0);
    expect(h.adapter.hasPendingBackgroundWork()).toBe(false);
    expect(
      h.captured.some(
        (e) =>
          e.kind === "background_work.updated" &&
          e.id === "bg" &&
          e.status === "completed" &&
          e.turnId === undefined,
      ),
    ).toBe(true);
    h.adapter.close();
  });

  it("foreground child ends with its tool_result; a background agent does not", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({ threadId: "t", turnId: "u", input: "hi" });
    await send(h, {
      type: "assistant",
      message: {
        content: [
          { type: "tool_use", id: "fg", name: "Task", input: {} },
          { type: "tool_use", id: "bgagent", name: "Task", input: { run_in_background: true } },
        ],
      },
    });
    await send(h, {
      type: "user",
      message: {
        content: [
          { type: "tool_result", tool_use_id: "fg" },
          { type: "tool_result", tool_use_id: "bgagent" },
        ],
      },
    });
    const snap = await h.adapter.readThreadSnapshot({ threadId: "t" });
    expect(snap.children).toEqual([
      { id: "fg", status: "completed" },
      { id: "bgagent", status: "running" },
    ]);
    h.adapter.close();
  });

  it("a late result of an interrupted turn cannot end the next turn", async () => {
    const h = makeHarness({ interruptReply: false, interruptSettleMs: 500 });
    await h.adapter.startTurn({ threadId: "t", turnId: "one", input: "a" });
    await h.adapter.interruptTurn({ threadId: "t", turnId: "one" });
    const next = h.adapter.startTurn({ threadId: "t", turnId: "two", input: "b" });
    await flush();
    h.last().send({
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      result: "interrupted",
    });
    await next;
    expect(h.spawns.length, "the process is reused when the stale result arrives").toBe(1);
    expect((await h.adapter.readThreadSnapshot({ threadId: "t" })).turnStatus).toBe("running");
    await send(h, result());
    expect((await h.adapter.readThreadSnapshot({ threadId: "t" })).turnStatus).toBe("completed");
    h.adapter.close();
  });

  it("if the interrupted turn never answers, the process is recycled with --resume", async () => {
    const h = makeHarness({ interruptReply: false, interruptSettleMs: 30 });
    await h.adapter.startTurn({ threadId: "t", turnId: "one", input: "a" });
    const first = h.last();
    await h.adapter.interruptTurn({ threadId: "t", turnId: "one" });
    await h.adapter.startTurn({ threadId: "t", turnId: "two", input: "b" });
    expect(first.child.killed).toBe(true);
    expect(h.spawns.length).toBe(2);
    const id = first.args[first.args.indexOf("--session-id") + 1];
    const last = h.last();
    expect(last.args.slice(last.args.indexOf("--resume"))).toEqual(["--resume", id]);
    expect(last.args.includes("--session-id")).toBe(false);
    h.adapter.close();
  });

  it("unexpected process exit fails the live turn, keeps the thread reusable and resumes later", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({ threadId: "t", turnId: "one", input: "a" });
    await send(h, {
      type: "system",
      subtype: "task_started",
      task_id: "bg",
      task_type: "local_bash",
    });
    h.last().child.emit("exit", 1);
    await flush();
    const terminal = h.captured.find((e) => e.kind === "turn.terminal");
    expect(terminal?.status).toBe("failed");
    expect(terminal?.threadDisposition).toBe("reusable");
    expect(
      h.captured.some(
        (e) => e.kind === "background_work.updated" && e.id === "bg" && e.status === "cancelled",
      ),
    ).toBe(true);
    await h.adapter.startTurn({ threadId: "t", turnId: "two", input: "b" });
    expect(h.spawns.length).toBe(2);
    expect(h.last().args.includes("--resume")).toBe(true);
    h.adapter.close();
  });

  it("a missing claude CLI fails the turn with a classified, message-free failure", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({ threadId: "t", turnId: "one", input: "a" });
    h.last().child.emit(
      "error",
      Object.assign(new Error("spawn claude ENOENT"), { code: "ENOENT" }),
    );
    await flush();
    const terminal = h.captured.find((e) => e.kind === "turn.terminal");
    expect(terminal?.failure).toEqual({ class: "unknown" });
    expect(JSON.stringify(terminal).includes("ENOENT")).toBe(false);
    h.adapter.close();
  });

  it("spawn arguments: official CLI only, fixed flags, mode mapping, no environment or credentials passed", async () => {
    const h = makeHarness({ command: "claude" });
    await h.adapter.startTurn({
      threadId: "t",
      turnId: "one",
      input: "a",
      policy: { runtimeMode: "approval-required", cwd: "C:/work", approvalPolicy: "never" },
      model: "claude-sonnet-5-5",
    });
    const { command, args, opts } = h.last();
    expect(command).toBe("claude");
    expect(args.slice(0, 8)).toEqual([
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-prompt-tool",
      "stdio",
    ]);
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("default");
    expect(args[args.indexOf("--model") + 1]).toBe("claude-sonnet-5-5");
    expect(args[args.indexOf("--session-id") + 1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(opts.cwd).toBe("C:/work");
    expect(Object.hasOwn(opts, "env")).toBe(false);
    expect(args.some((a) => /key|token|secret|password/i.test(a))).toBe(false);
    expect(h.last().written[0]?.message).toEqual({ role: "user", content: "a" });
    h.adapter.close();
  });

  it("permission mode mapping never widens: auto stays acceptEdits, plan overrides", () => {
    const mode = (policy: Parameters<typeof normalizeRuntimePolicy>[0]) =>
      claudePermissionMode(normalizeRuntimePolicy(policy));
    expect(mode({})).toBe("bypassPermissions");
    expect(mode({ runtimeMode: "auto" })).toBe("acceptEdits");
    expect(mode({ runtimeMode: "auto-accept-edits" })).toBe("acceptEdits");
    expect(mode({ runtimeMode: "approval-required" })).toBe("default");
    expect(mode({ runtimeMode: "full-access", interactionMode: "plan" })).toBe("plan");
    expect(mode({ runtimeMode: "full-access", maxRuntimeMode: "approval-required" })).toBe(
      "default",
    );
  });

  it("a mode change between turns is sent to the running process", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({
      threadId: "t",
      turnId: "one",
      input: "a",
      policy: { runtimeMode: "approval-required" },
    });
    await send(h, result());
    await h.adapter.startTurn({
      threadId: "t",
      turnId: "two",
      input: "b",
      policy: { runtimeMode: "approval-required", interactionMode: "plan" },
    });
    await flush();
    expect(h.spawns.length).toBe(1);
    expect(
      h
        .last()
        .written.some(
          (m) =>
            m.type === "control_request" &&
            m.request?.subtype === "set_permission_mode" &&
            m.request.mode === "plan",
        ),
    ).toBe(true);
    h.adapter.close();
  });

  it("model names and session ids are validated before they reach the command line", async () => {
    const h = makeHarness();
    await expect(
      h.adapter.startTurn({ threadId: "t", turnId: "one", input: "a", model: "x & calc" }),
    ).rejects.toThrow(/invalid model/);
    await expect(
      h.adapter.resumeThread({ threadId: "t", providerThreadId: "abc; rm -rf" }),
    ).rejects.toThrow(/UUID/);
    await expect(
      h.adapter.ensureThread({ threadId: "t2", providerThreadId: "../x" }),
    ).rejects.toThrow(/UUID/);
    expect(h.spawns.length).toBe(0);
    expect((await h.adapter.readThreadSnapshot({ threadId: "t" })).turnStatus).toBe("idle");
    await expect(h.adapter.startTurn({ threadId: "", turnId: "x" })).rejects.toThrow(/threadId/);
    await expect(h.adapter.startTurn({ threadId: "t", turnId: "two", input: 5 })).rejects.toThrow(
      /input/,
    );
    h.adapter.close();
  });

  it("resume, steer and fork use the CLI session flags", async () => {
    const h = makeHarness();
    const sid = "11111111-1111-4111-8111-111111111111";
    await h.adapter.resumeThread({ threadId: "t", providerThreadId: sid });
    await h.adapter.startTurn({ threadId: "t", turnId: "one", input: "a" });
    expect(h.last().args.slice(h.last().args.indexOf("--resume"))).toEqual(["--resume", sid]);
    await h.adapter.steerTurn({ threadId: "t", turnId: "one", input: "also this" });
    await flush();
    expect(h.last().written.at(-1)?.message?.content).toBe("also this");
    expect(h.captured.some((e) => e.kind === "steer.updated" && e.status === "completed")).toBe(
      true,
    );
    await send(h, result());
    await expect(
      h.adapter.steerTurn({ threadId: "t", turnId: "one", input: "late" }),
    ).rejects.toThrow(/not running/);

    const forked = await h.adapter.forkThread({ threadId: "t", newThreadId: "child-thread" });
    await flush();
    expect(
      h.captured.some((e) => e.kind === "app_thread.created" && e.parentThreadId === "t"),
    ).toBe(true);
    await h.adapter.startTurn({ threadId: "child-thread", turnId: "x", input: "go" });
    const args = h.last().args;
    expect(args.slice(args.indexOf("--resume"), args.indexOf("--resume") + 4)).toEqual([
      "--resume",
      sid,
      "--fork-session",
      "--session-id",
    ]);
    expect(args[args.indexOf("--session-id") + 1]).toBe(forked.providerThreadId);
    await expect(
      h.adapter.forkThread({ threadId: "t", newThreadId: "child-thread" }),
    ).rejects.toThrow(/exists/);
    await expect(h.adapter.forkThread({ threadId: "fresh", newThreadId: "n2" })).rejects.toThrow(
      /no Claude session/,
    );
    h.adapter.close();
  });

  it("rollback resumes at the previous assistant message and rejects impossible requests", async () => {
    const h = makeHarness();
    const u1 = "22222222-2222-4222-8222-222222222222";
    const u2 = "33333333-3333-4333-8333-333333333333";
    for (const [turnId, uuid] of [
      ["one", u1],
      ["two", u2],
    ] as const) {
      await h.adapter.startTurn({ threadId: "t", turnId, input: turnId });
      await send(h, {
        type: "assistant",
        uuid,
        message: { content: [{ type: "text", text: "hi" }] },
      });
      await send(h, result());
    }
    await expect(h.adapter.rollbackThread({ threadId: "t", numTurns: 2 })).rejects.toThrow(
      /no earlier message/,
    );
    await expect(h.adapter.rollbackThread({ threadId: "t", numTurns: 3 })).rejects.toThrow(
      /cannot roll back/,
    );
    await h.adapter.startTurn({ threadId: "t", turnId: "three", input: "three" });
    await expect(h.adapter.rollbackThread({ threadId: "t", numTurns: 1 })).rejects.toThrow(
      /while a turn is running/,
    );
    await send(h, result());
    expect((await h.adapter.rollbackThread({ threadId: "t", numTurns: 1 })).remainingTurns).toBe(2);
    await h.adapter.startTurn({ threadId: "t", turnId: "four", input: "four" });
    const args = h.last().args;
    expect(args[args.indexOf("--resume-session-at") + 1]).toBe(u2);
    h.adapter.close();
  });

  it("model changes reach the running process; unload cancels live work and forgets the thread", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({ threadId: "t", turnId: "one", input: "a" });
    await h.adapter.applyModelSelection({ threadId: "t", model: "claude-opus-5-5" });
    await flush();
    expect(
      h
        .last()
        .written.some(
          (m) => m.request?.subtype === "set_model" && m.request.model === "claude-opus-5-5",
        ),
    ).toBe(true);
    await h.adapter.unloadThread({ threadId: "t" });
    await flush();
    expect(h.last().child.killed).toBe(true);
    expect(h.captured.find((e) => e.kind === "turn.terminal")?.status).toBe("cancelled");
    expect(h.adapter.threads.size).toBe(0);
    h.adapter.close();
  });

  it("garbage lines and unknown message types are ignored; text and tool items become events", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({ threadId: "t", turnId: "one", input: "a" });
    h.last().child.stdout.write('not json\n{"type":"brand_new","x":1}\n[]\n');
    await send(h, {
      type: "assistant",
      uuid: "u",
      message: {
        id: "m",
        content: [
          { type: "text", text: "hello" },
          { type: "tool_use", id: "tool", name: "Bash", input: {} },
        ],
      },
    });
    await send(h, {
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "tool", is_error: true }] },
    });
    await send(h, { type: "stream_event", event: { delta: { type: "text_delta", text: "he" } } });
    expect(
      h.captured.some(
        (e) => e.kind === "message.updated" && e.text === "hello" && e.turnId === "one",
      ),
    ).toBe(true);
    expect(
      h.captured.some(
        (e) =>
          e.kind === "turn_item.updated" &&
          (e.item as { id?: string } | undefined)?.id === "tool" &&
          e.status === "running",
      ),
    ).toBe(true);
    expect(
      h.captured.some(
        (e) =>
          e.kind === "turn_item.updated" &&
          (e.item as { id?: string } | undefined)?.id === "tool" &&
          e.status === "failed",
      ),
    ).toBe(true);
    expect(h.captured.some((e) => e.kind === "message.updated" && e.delta === "he")).toBe(true);
    expect((await h.adapter.readThreadSnapshot({ threadId: "t" })).turnStatus).toBe("running");
    h.adapter.close();
  });

  it("closing the adapter ends the event stream and kills every process", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({ threadId: "t", turnId: "one", input: "a" });
    h.adapter.close();
    await flush();
    expect(h.last().child.killed).toBe(true);
    const stream = h.adapter.events();
    expect((await stream.next()).done).toBe(true);
  });

  it("instance environment reaches only its own Claude child without reading the directory", async () => {
    const read = fs.readFileSync.bind(fs);
    let credentialReads = 0;
    fs.readFileSync = ((file: fs.PathOrFileDescriptor, ...args: unknown[]) => {
      if (String(file).includes("/nonexistent/account-")) {
        credentialReads++;
        throw new Error("credential read forbidden");
      }
      return (read as (...a: unknown[]) => unknown)(file, ...args);
    }) as typeof fs.readFileSync;
    const first = makeHarness({
      env: {
        CLAUDE_CONFIG_DIR: "/nonexistent/account-a",
        ANTHROPIC_BASE_URL: "http://127.0.0.1:1234",
        ANTHROPIC_MODEL: "relay-model",
      },
    });
    const second = makeHarness({ env: { CLAUDE_CONFIG_DIR: "/nonexistent/account-b" } });
    try {
      await first.adapter.startTurn({ threadId: "a", turnId: "1", input: "hello" });
      await second.adapter.startTurn({ threadId: "b", turnId: "1", input: "hello" });
      expect(first.last().opts.env?.CLAUDE_CONFIG_DIR).toBe("/nonexistent/account-a");
      expect(first.last().opts.env?.ANTHROPIC_BASE_URL).toBe("http://127.0.0.1:1234");
      expect(first.last().opts.env?.ANTHROPIC_MODEL).toBe("relay-model");
      expect(second.last().opts.env?.CLAUDE_CONFIG_DIR).toBe("/nonexistent/account-b");
      expect(credentialReads).toBe(0);
    } finally {
      fs.readFileSync = read;
      first.adapter.close();
      second.adapter.close();
    }
  });
});

// K8: Claude 2.1 stream-json drops thinking/usage today (K8-0 §3.2). Consume the
// real fixture's shapes: thinking_delta {thinking, estimated_tokens}, signature_delta,
// message_delta {usage}. Thinking surfaces as a delta-only reasoning event; usage lands
// on the terminal turn event. The fixture is byte-for-byte Claude 2.1 stream-json.
describe("Claude thinking + usage stream fields (K8)", () => {
  it("replays the real claude-2.1 fixture: thinking deltas + final usage become events", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({ threadId: "t", turnId: "one", input: "a" });
    const fixture = fs
      .readFileSync(
        new URL("../../../test/fixtures/cli/claude-2.1-thinking-progress.jsonl", import.meta.url),
      )
      .toString("utf8")
      .trim()
      .split("\n");
    for (const line of fixture) {
      h.last().child.stdout.write(line + "\n");
    }
    await flush();
    // thinking surfaced (delta-only, never folded into the text reply)
    const thinking = h.captured.filter(
      (e) => e.kind === "message.updated" && typeof e.thinking === "string",
    );
    expect(thinking.length).toBeGreaterThan(0);
    // usage surfaced on the terminal turn event
    const terminal = h.captured.find((e) => e.kind === "turn.terminal");
    expect(terminal?.status).toBe("completed");
    expect(terminal?.usage).toMatchObject({ inputTokens: 4418 });
    h.adapter.close();
  });

  it("a thinking_delta carries its estimated token count and never leaks into the reply text", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({ threadId: "t", turnId: "one", input: "a" });
    await send(h, {
      type: "stream_event",
      event: { delta: { type: "thinking_delta", thinking: "pondering", estimated_tokens: 42 } },
    });
    await send(h, {
      type: "stream_event",
      event: { delta: { type: "text_delta", text: "answer" } },
    });
    await flush();
    const think = h.captured.find(
      (e) => e.kind === "message.updated" && e.thinking === "pondering",
    );
    expect(think?.estimatedTokens).toBe(42);
    // text reply only sees text_delta
    expect(h.captured.some((e) => e.kind === "message.updated" && e.delta === "answer")).toBe(true);
    h.adapter.close();
  });

  it("message_delta usage is forwarded as normalized token counts", async () => {
    const h = makeHarness();
    await h.adapter.startTurn({ threadId: "t", turnId: "one", input: "a" });
    await send(h, {
      type: "stream_event",
      event: {
        type: "message_delta",
        delta: { stop_reason: "end_turn" },
        usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 7 },
      },
    });
    await send(h, { type: "result", subtype: "success", is_error: false, result: "done" });
    await flush();
    const terminal = h.captured.find((e) => e.kind === "turn.terminal");
    expect(terminal?.usage).toMatchObject({ inputTokens: 100, outputTokens: 20 });
    h.adapter.close();
  });
});

// K8 §3.4: the adapter must launch the CLI as a process-group leader so a
// shutdown/crash can reap grandchildren, not just the leader.
describe("process-group lifecycle", () => {
  function groupHarness(platform: NodeJS.Platform) {
    const events: string[] = [];
    const spawns: Array<{ opts: Parameters<ClaudeSpawnImpl>[2] }> = [];
    const spawnImpl: ClaudeSpawnImpl = (_command, _args, opts) => {
      const child = new EventEmitter() as FakeChild;
      Object.assign(child, { pid: 4242 });
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.killed = false;
      child.kill = () => {
        child.killed = true;
        events.push("leader-killed");
        child.emit("exit", 0);
      };
      spawns.push({ opts });
      return child as unknown as ChildProcess;
    };
    const reapImpl = async (pid: number, signal?: string) => {
      events.push(`reap-${pid}-${signal ?? "SIGTERM"}`);
    };
    const adapter = createClaudeAdapter({
      spawnImpl,
      platform,
      spawnWatchdogImpl: () => ({ unref: () => undefined, pid: 999 }),
      writeFileSyncImpl: () => undefined,
      processGroupReapImpl: reapImpl,
    });
    return { adapter, spawns, events };
  }

  it("spawns the claude CLI detached on posix", async () => {
    const { adapter, spawns } = groupHarness("linux");
    await adapter.startTurn({ threadId: "t", turnId: "one", input: "a" });
    expect(spawns).toHaveLength(1);
    expect(spawns[0].opts.detached).toBe(true);
    expect(spawns[0].opts.shell).toBe(false);
    adapter.close();
  });

  it("reaps the whole group before killing the leader on close", async () => {
    const { adapter, events } = groupHarness("linux");
    await adapter.startTurn({ threadId: "t", turnId: "one", input: "a" });
    adapter.close();
    await flush();
    expect(events[0]).toMatch(/^reap-\d+-SIGTERM$/);
    expect(events).toContain("leader-killed");
  });
});
