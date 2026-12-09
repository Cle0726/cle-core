import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyPluginRegistry } from "../../plugins/registry-empty.js";
import { setActivePluginRegistry } from "../../plugins/runtime.js";
import { createAgentsBridge, type AgentsBridge } from "../agents-bridge/index.js";
import {
  CORE_GATEWAY_METHOD_SPECS,
  resolveCoreOperatorGatewayMethodScope,
} from "../methods/core-descriptors.js";
import { PINKIE_METRE_LOCK_MESSAGE } from "../pinkie-metre-lock.js";
import { handleGatewayRequest } from "../server-methods.js";
import {
  createThreadEventsSubsystem,
  resetDefaultThreadEventsSubsystemForTests,
  getDefaultThreadEventsSubsystem,
  type ThreadEventsSubsystem,
} from "../thread-events-subsystem.js";
import { createAgentsBridgeHandlers } from "./agents-bridge.js";
import { createMetreBoardHandlers } from "./metre-board.js";
import type { GatewayRequestHandlers } from "./types.js";

const RELEASE_RUNTIME_KEY = Symbol.for("pinkie.metreLock.releaseRuntime.v1");
const globals = globalThis as unknown as Record<symbol, unknown>;

afterEach(() => {
  delete globals[RELEASE_RUNTIME_KEY];
  setActivePluginRegistry(createEmptyPluginRegistry());
  resetDefaultThreadEventsSubsystemForTests();
});

type Reply = { ok: boolean; payload?: any; error?: any };

async function call(
  handlers: GatewayRequestHandlers,
  method: string,
  params: unknown,
): Promise<Reply> {
  const replies: Reply[] = [];
  await handlers[method]({
    params,
    respond: (ok: boolean, payload?: unknown, error?: unknown) =>
      replies.push({ ok, payload, error }),
    req: {},
    context: {},
    client: null,
  } as never);
  expect(replies).toHaveLength(1);
  return replies[0];
}

function seed(): ThreadEventsSubsystem {
  const subsystem = createThreadEventsSubsystem();
  subsystem.registerThread({ threadId: "root", title: "Root" });
  subsystem.registerThread({ threadId: "builtin", parentThreadId: "root" });
  subsystem.registerThread({ threadId: "ext", parentThreadId: "root" });
  subsystem.registerThread({ threadId: "idle", parentThreadId: "root" });
  subsystem.registerThread({ threadId: "outside" });
  subsystem.lifecycle.markRunning("root");
  subsystem.lifecycle.markRunning("builtin");
  subsystem.lifecycle.markRunning("outside");
  return subsystem;
}

function idleRuntime() {
  const noop = () => undefined;
  return {
    ensureThread: () => ({ providerThreadId: "p1" }),
    resumeThread: noop,
    startTurn: noop,
    steerTurn: noop,
    interruptTurn: noop,
    respondToRuntimeRequest: noop,
    readThreadSnapshot: () => ({}),
    rollbackThread: noop,
    forkThread: noop,
    events: { async *[Symbol.asyncIterator]() {} },
  };
}

function fakeBridge(openThreads: string[]) {
  const stopSession = vi.fn(async (threadId: string) => ({ threadId }) as never);
  const bridge = {
    listSessions: () => openThreads.map((threadId) => ({ threadId, status: "ready" })),
    stopSession,
  } as unknown as AgentsBridge;
  return { bridge, stopSession };
}

describe("metre.board pause / resume", () => {
  it("pauses idempotently, reflects in the snapshot and resumes", async () => {
    const subsystem = seed();
    const { bridge } = fakeBridge([]);
    const handlers = createMetreBoardHandlers(subsystem, { bridge });

    expect((await call(handlers, "metre.board.snapshot", {})).payload.control).toBeUndefined();

    const first = await call(handlers, "metre.board.pause", { parentThreadId: "root" });
    expect(first.payload.changed).toBe(true);
    expect(first.payload.control.paused).toBe(true);
    const second = await call(handlers, "metre.board.pause", { parentThreadId: "root" });
    expect(second.payload.changed).toBe(false);
    expect(
      subsystem.events.replayAfter("root").events.filter((e) => e.kind === "metre.board.control"),
    ).toHaveLength(1);

    const snap = await call(handlers, "metre.board.snapshot", {});
    expect(snap.payload.control).toMatchObject({ paused: true, lastStop: null });

    const resumed = await call(handlers, "metre.board.resume", { parentThreadId: "root" });
    expect(resumed.payload).toMatchObject({ changed: true, control: { paused: false } });
    const again = await call(handlers, "metre.board.resume", { parentThreadId: "root" });
    expect(again.payload.changed).toBe(false);
    expect((await call(handlers, "metre.board.snapshot", {})).payload.control.paused).toBe(false);
  });

  it("does not interrupt running work on pause", async () => {
    const subsystem = seed();
    const { bridge, stopSession } = fakeBridge(["ext"]);
    const abortSession = vi.fn(async () => true);
    const handlers = createMetreBoardHandlers(subsystem, { bridge, abortSession });
    await call(handlers, "metre.board.pause", { parentThreadId: "root" });
    expect(stopSession).not.toHaveBeenCalled();
    expect(abortSession).not.toHaveBeenCalled();
  });

  it("rejects missing or unknown parentThreadId", async () => {
    const handlers = createMetreBoardHandlers(seed(), { bridge: fakeBridge([]).bridge });
    for (const method of ["metre.board.pause", "metre.board.stopAll", "metre.board.resume"]) {
      expect((await call(handlers, method, {})).ok).toBe(false);
      const unknown = await call(handlers, method, { parentThreadId: "nope" });
      expect(unknown.ok).toBe(false);
      expect(unknown.error.code).toBe("INVALID_REQUEST");
    }
  });
});

describe("metre.board.stopAll", () => {
  it("aborts built-in sessions, stops external voices via the bridge and records lastStop", async () => {
    const subsystem = seed();
    const { bridge, stopSession } = fakeBridge(["ext"]);
    const abortSession = vi.fn(async () => true);
    const handlers = createMetreBoardHandlers(subsystem, { bridge, abortSession });

    const reply = await call(handlers, "metre.board.stopAll", { parentThreadId: "root" });
    expect(reply.ok).toBe(true);
    expect(stopSession).toHaveBeenCalledTimes(1);
    expect(stopSession.mock.calls[0][0]).toBe("ext");
    expect(abortSession.mock.calls.map((c) => c[0]).toSorted()).toEqual(["builtin", "root"]);
    expect(reply.payload.stopped.toSorted()).toEqual(["builtin", "ext", "root"]);
    expect(reply.payload.control.paused).toBe(true);

    const snap = await call(handlers, "metre.board.snapshot", {});
    expect(snap.payload.control.lastStop.stoppedThreadIds.toSorted()).toEqual([
      "builtin",
      "ext",
      "root",
    ]);
  });

  it("never aborts external voices through chat.abort, nor threads outside the board", async () => {
    const subsystem = seed();
    const { bridge } = fakeBridge(["ext"]);
    const abortSession = vi.fn(async () => true);
    const handlers = createMetreBoardHandlers(subsystem, { bridge, abortSession });
    await call(handlers, "metre.board.stopAll", { parentThreadId: "root" });
    const aborted = abortSession.mock.calls.map((c) => c[0]);
    expect(aborted).not.toContain("ext");
    expect(aborted).not.toContain("outside");
    expect(aborted).not.toContain("idle");
  });

  it("is idempotent once everything has stopped", async () => {
    const subsystem = seed();
    const { bridge, stopSession } = fakeBridge(["ext"]);
    const abortSession = vi.fn(async (id: string) => {
      subsystem.lifecycle.markEnded(id, "aborted");
      return true;
    });
    const handlers = createMetreBoardHandlers(subsystem, { bridge, abortSession });
    await call(handlers, "metre.board.stopAll", { parentThreadId: "root" });
    // external session is closed now
    (bridge as unknown as { listSessions: () => unknown[] }).listSessions = () => [];
    const second = await call(handlers, "metre.board.stopAll", { parentThreadId: "root" });
    expect(second.payload.changed).toBe(false);
    expect(stopSession).toHaveBeenCalledTimes(1);
    expect(
      subsystem.events.replayAfter("root").events.filter((e) => e.kind === "metre.board.control"),
    ).toHaveLength(1);

    const resumed = await call(handlers, "metre.board.resume", { parentThreadId: "root" });
    expect(resumed.payload.control).toEqual({ paused: false, pausedAt: null, lastStop: null });
  });

  it("reports failures per thread but still records the stop", async () => {
    const subsystem = seed();
    const { bridge } = fakeBridge([]);
    const abortSession = vi.fn(async (id: string) => {
      if (id === "builtin") {
        throw new Error("boom");
      }
      return true;
    });
    const handlers = createMetreBoardHandlers(subsystem, { bridge, abortSession });
    const reply = await call(handlers, "metre.board.stopAll", { parentThreadId: "root" });
    expect(reply.payload.failed).toEqual(["builtin"]);
    expect(reply.payload.stopped).toEqual(["root"]);
  });

  it("stops a real external session through AgentsBridge.stopSession", async () => {
    const subsystem = createThreadEventsSubsystem();
    subsystem.registerThread({ threadId: "root" });
    const bridge = createAgentsBridge({
      threadEventStore: subsystem.events,
      lifecycleTracker: subsystem.lifecycle,
      pendingRequestStore: subsystem.pending,
      continuationTracker: subsystem.continuation,
      registerThread: (input) => subsystem.registerThread(input),
      adapters: { codex: idleRuntime() },
    });
    await bridge.startSession({ threadId: "ext-real", provider: "codex", parentThreadId: "root" });
    const handlers = createMetreBoardHandlers(subsystem, {
      bridge,
      abortSession: async () => true,
    });
    const reply = await call(handlers, "metre.board.stopAll", { parentThreadId: "root" });
    expect(reply.payload.stopped).toContain("ext-real");
    expect(bridge.getSession("ext-real")?.status).toBe("closed");
  });
});

describe("pause gates new external voices", () => {
  it("agents.bridge.start refuses while the parent board is paused and works after resume", async () => {
    const subsystem = getDefaultThreadEventsSubsystem();
    subsystem.registerThread({ threadId: "root" });
    const board = createMetreBoardHandlers(subsystem, { bridge: fakeBridge([]).bridge });
    const startSession = vi.fn(async () => ({ threadId: "x" }) as never);
    const bridgeHandlers = createAgentsBridgeHandlers({ startSession } as unknown as AgentsBridge);

    await call(board, "metre.board.pause", { parentThreadId: "root" });
    const blocked = await call(bridgeHandlers, "agents.bridge.start", {
      threadId: "x",
      provider: "codex",
      parentThreadId: "root",
    });
    expect(blocked.ok).toBe(false);
    expect(startSession).not.toHaveBeenCalled();

    await call(board, "metre.board.resume", { parentThreadId: "root" });
    const allowed = await call(bridgeHandlers, "agents.bridge.start", {
      threadId: "x",
      provider: "codex",
      parentThreadId: "root",
    });
    expect(allowed.ok).toBe(true);
  });
});

describe("scope boundary", () => {
  const METHODS = [
    "metre.board.pause",
    "metre.board.stopAll",
    "metre.board.resume",
    "metre.subagent.stop",
  ] as const;

  it("registers the control write methods with operator.write", () => {
    for (const name of METHODS) {
      expect(CORE_GATEWAY_METHOD_SPECS.some((spec) => spec.name === name)).toBe(true);
      expect(resolveCoreOperatorGatewayMethodScope(name)).toBe("operator.write");
    }
  });

  async function dispatch(method: string, scopes: string[], role = "operator") {
    setActivePluginRegistry(createEmptyPluginRegistry());
    const subsystem = getDefaultThreadEventsSubsystem();
    if (!subsystem.listThreads().some((t) => t.threadId === "root")) {
      subsystem.registerThread({ threadId: "root" });
    }
    const respond = vi.fn();
    await handleGatewayRequest({
      req: { type: "req", id: "r", method, params: { parentThreadId: "root" } },
      respond,
      client: {
        connId: "c",
        connect: {
          role,
          scopes,
          client: { id: "t", version: "1", platform: "t", mode: "t" },
          minProtocol: 1,
          maxProtocol: 1,
        },
      } as never,
      isWebchatConnect: () => false,
      context: { logGateway: { warn: vi.fn() } } as never,
    });
    return respond;
  }

  it.each(METHODS)("%s rejects read-only, pairing and node-role clients", async (method) => {
    for (const [scopes, role] of [
      [["operator.read"], "operator"],
      [["operator.pairing"], "operator"],
      [[], "operator"],
      [["operator.write"], "node"],
    ] as const) {
      const respond = await dispatch(method, [...scopes], role);
      const [ok, , error] = respond.mock.calls[0] ?? [];
      expect(ok).toBe(false);
      expect(error?.code).toBe("INVALID_REQUEST");
    }
    expect(getDefaultThreadEventsSubsystem().events.replayAfter("root").events).toHaveLength(0);
  });

  it("operator.write may call pause; a locked release runtime blocks it", async () => {
    const ok = await dispatch("metre.board.pause", ["operator.write"]);
    expect(ok.mock.calls[0][0]).toBe(true);

    globals[RELEASE_RUNTIME_KEY] = true;
    const locked = await dispatch("metre.board.resume", ["operator.write"]);
    expect(locked.mock.calls[0][0]).toBe(false);
    expect(locked.mock.calls[0][2]).toMatchObject({ message: PINKIE_METRE_LOCK_MESSAGE });

    const stop = await dispatch("metre.subagent.stop", ["operator.write"]);
    expect(stop.mock.calls[0][0]).toBe(false);
    expect(stop.mock.calls[0][2]).toMatchObject({ message: PINKIE_METRE_LOCK_MESSAGE });
  });
});

describe("metre.subagent.stop", () => {
  it("aborts a running built-in child via abortSession", async () => {
    const subsystem = seed();
    const { bridge, stopSession } = fakeBridge([]);
    const abortSession = vi.fn(async () => true);
    const handlers = createMetreBoardHandlers(subsystem, { bridge, abortSession });
    const reply = await call(handlers, "metre.subagent.stop", { childThreadId: "builtin" });
    expect(reply.ok).toBe(true);
    expect(reply.payload).toEqual({ changed: true, stopped: true, childThreadId: "builtin" });
    expect(abortSession.mock.calls[0][0]).toBe("builtin");
    expect(stopSession).not.toHaveBeenCalled();
  });

  it("stops an external child through the bridge, never chat.abort", async () => {
    const subsystem = seed();
    const { bridge, stopSession } = fakeBridge(["ext"]);
    const abortSession = vi.fn(async () => true);
    const handlers = createMetreBoardHandlers(subsystem, { bridge, abortSession });
    const reply = await call(handlers, "metre.subagent.stop", { childThreadId: "ext" });
    expect(reply.payload.stopped).toBe(true);
    expect(stopSession.mock.calls[0][0]).toBe("ext");
    expect(abortSession).not.toHaveBeenCalled();
  });

  it("is a no-op for an idle child and reports failed aborts", async () => {
    const subsystem = seed();
    const { bridge } = fakeBridge([]);
    const abortSession = vi.fn(async () => {
      throw new Error("boom");
    });
    const handlers = createMetreBoardHandlers(subsystem, { bridge, abortSession });
    const idle = await call(handlers, "metre.subagent.stop", { childThreadId: "idle" });
    expect(idle.payload).toEqual({ changed: false, stopped: false, childThreadId: "idle" });
    expect(abortSession).not.toHaveBeenCalled();
    const failed = await call(handlers, "metre.subagent.stop", { childThreadId: "builtin" });
    expect(failed.ok).toBe(true);
    expect(failed.payload.stopped).toBe(false);
  });

  it("rejects missing or unknown childThreadId", async () => {
    const handlers = createMetreBoardHandlers(seed(), { bridge: fakeBridge([]).bridge });
    expect((await call(handlers, "metre.subagent.stop", {})).ok).toBe(false);
    const unknown = await call(handlers, "metre.subagent.stop", { childThreadId: "nope" });
    expect(unknown.ok).toBe(false);
    expect(unknown.error.code).toBe("INVALID_REQUEST");
  });

  it("rejects a parent thread id and never calls bridge.stopSession (open external parent session)", async () => {
    const subsystem = seed();
    const { bridge, stopSession } = fakeBridge(["root", "ext"]);
    const abortSession = vi.fn(async () => true);
    const handlers = createMetreBoardHandlers(subsystem, { bridge, abortSession });
    const parent = await call(handlers, "metre.subagent.stop", { childThreadId: "root" });
    expect(parent.ok).toBe(false);
    expect(parent.error.code).toBe("INVALID_REQUEST");
    const top = await call(handlers, "metre.subagent.stop", { childThreadId: "outside" });
    expect(top.ok).toBe(false);
    expect(stopSession).not.toHaveBeenCalled();
    expect(abortSession).not.toHaveBeenCalled();
  });

  it("returns unsupported when an external child has no own session, without stopping the parent", async () => {
    const subsystem = seed();
    const { bridge, stopSession } = fakeBridge(["root"]);
    const abortSession = vi.fn(async () => true);
    const handlers = createMetreBoardHandlers(subsystem, { bridge, abortSession });
    const reply = await call(handlers, "metre.subagent.stop", { childThreadId: "idle" });
    expect(reply.ok).toBe(true);
    expect(reply.payload).toMatchObject({
      stopped: false,
      unsupported: true,
      childThreadId: "idle",
    });
    expect(stopSession).not.toHaveBeenCalled();
  });

  it("requires operator.write scope", () => {
    expect(resolveCoreOperatorGatewayMethodScope("metre.subagent.stop")).toBe("operator.write");
  });
});
