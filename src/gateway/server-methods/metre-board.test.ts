import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorCodes } from "../../../packages/gateway-protocol/src/index.js";
import { createEmptyPluginRegistry } from "../../plugins/registry-empty.js";
import { setActivePluginRegistry } from "../../plugins/runtime.js";
import {
  CORE_GATEWAY_METHOD_SPECS,
  resolveCoreOperatorGatewayMethodScope,
} from "../methods/core-descriptors.js";
import {
  countPendingQuestionsFromEvents,
  projectExternalVoicesFromEvents,
  type MetreBoardSnapshot,
} from "../metre-board-projection.js";
import { PINKIE_METRE_LOCK_MESSAGE } from "../pinkie-metre-lock.js";
import { listGatewayMethods } from "../server-methods-list.js";
import { coreGatewayHandlers, handleGatewayRequest } from "../server-methods.js";
import {
  createThreadEventsSubsystem,
  getDefaultThreadEventsSubsystem,
  resetDefaultThreadEventsSubsystemForTests,
  type ThreadEventsSubsystem,
} from "../thread-events-subsystem.js";
import { createMetreBoardHandlers, metreBoardHandlers } from "./metre-board.js";
import type { GatewayRequestHandlers, RespondFn } from "./types.js";

const METRE_BOARD_METHODS = [
  "metre.board.snapshot",
  "metre.board.pendingCount",
  "metre.board.externalVoices",
] as const;

const RELEASE_RUNTIME_KEY = Symbol.for("pinkie.metreLock.releaseRuntime.v1");
const globals = globalThis as unknown as Record<symbol, unknown>;

afterEach(() => {
  delete globals[RELEASE_RUNTIME_KEY];
  setActivePluginRegistry(createEmptyPluginRegistry());
  resetDefaultThreadEventsSubsystemForTests();
});

type Reply = { ok: boolean; payload?: unknown; error?: unknown };

function collect(handlers: GatewayRequestHandlers, method: string, params: unknown): Reply[] {
  const replies: Reply[] = [];
  const respond: RespondFn = (ok, payload, error) => {
    replies.push({
      ok,
      ...(payload !== undefined ? { payload } : {}),
      ...(error ? { error } : {}),
    });
  };
  const handler = handlers[method];
  if (!handler) {
    throw new Error(`missing handler: ${method}`);
  }
  handler({ params, respond } as never);
  expect(replies).toHaveLength(1);
  return replies;
}

function snapshot(handlers: GatewayRequestHandlers, params: unknown = {}): MetreBoardSnapshot {
  return collect(handlers, "metre.board.snapshot", params)[0].payload as MetreBoardSnapshot;
}

function count(handlers: GatewayRequestHandlers, params: unknown = {}): number {
  const payload = collect(handlers, "metre.board.pendingCount", params)[0].payload as {
    count: number;
  };
  return payload.count;
}

function voices(handlers: GatewayRequestHandlers, params: unknown = {}) {
  const payload = collect(handlers, "metre.board.externalVoices", params)[0].payload as {
    voices: readonly { threadId: string }[];
  };
  return payload.voices;
}

function expectInvalid(reply: Reply): void {
  expect(reply.ok).toBe(false);
  expect(reply.payload).toBeUndefined();
  expect(reply.error).toBeDefined();
  const error = reply.error as { code?: unknown };
  expect(error.code).toBe(ErrorCodes.INVALID_REQUEST);
}

function seedSubsystem(): ThreadEventsSubsystem {
  const subsystem = createThreadEventsSubsystem({ now: () => 1_000 });
  subsystem.registerThread({ threadId: "root", title: "Root" });
  subsystem.registerThread({ threadId: "child", parentThreadId: "root", title: "Child" });
  subsystem.registerThread({
    threadId: "grandchild",
    parentThreadId: "child",
    title: "Grandchild",
  });
  subsystem.registerThread({ threadId: "other", title: "Other" });

  subsystem.events.append("root", "start", { title: "Root", model: "model-a", at: 1 });
  subsystem.events.append(
    "root",
    "usage",
    { inputTokens: 100, outputTokens: 20, points: 3 },
    { at: 2 },
  );
  subsystem.events.append(
    "root",
    "user_question",
    { id: "q-root", summary: "Root question" },
    { at: 3 },
  );
  subsystem.events.append(
    "child",
    "start",
    { title: "Child", external: true, provider: "relay" },
    { at: 4 },
  );
  subsystem.events.append(
    "child",
    "usage",
    { inputTokens: 200, outputTokens: 40, points: 4 },
    { at: 5 },
  );
  subsystem.events.append(
    "child",
    "user_question",
    { id: "q-child", summary: "Child question" },
    { at: 6 },
  );
  subsystem.events.append("child", "external_reply", { message: "external answer" }, { at: 7 });
  subsystem.events.append(
    "grandchild",
    "plan_updated",
    {
      steps: [
        { id: "s1", text: "first", state: "done" },
        { id: "s2", text: "second", state: "in_progress" },
      ],
    },
    { at: 8 },
  );
  subsystem.events.append(
    "grandchild",
    "agent_patch",
    { path: "src/board.ts", added: 6, removed: 2 },
    { at: 9 },
  );
  subsystem.events.append("grandchild", "agent_error", { message: "business failure" }, { at: 10 });
  subsystem.events.append(
    "grandchild",
    "end",
    { title: "Grandchild", model: "model-b" },
    { at: 11 },
  );

  subsystem.events.append(
    "other",
    "usage",
    { inputTokens: 999, outputTokens: 999, points: 99 },
    { at: 12 },
  );
  subsystem.events.append(
    "other",
    "user_question",
    { id: "q-other", summary: "Other question" },
    { at: 13 },
  );
  subsystem.events.append(
    "other",
    "external_reply",
    { message: "other external answer" },
    { at: 14 },
  );
  return subsystem;
}

describe("metre board gateway handlers", () => {
  it("exports a ready-made handler set with all three methods", () => {
    expect(Object.keys(metreBoardHandlers).toSorted()).toEqual([
      "metre.board.externalVoices",
      "metre.board.pause",
      "metre.board.pendingCount",
      "metre.board.resume",
      "metre.board.snapshot",
      "metre.board.stopAll",
      "metre.subagent.stop",
    ]);
  });

  it("returns zero-placeholder snapshot for an empty subsystem", () => {
    const handlers = createMetreBoardHandlers(createThreadEventsSubsystem());
    expect(snapshot(handlers, { now: 42 })).toEqual({
      generatedAt: 42,
      voices: [],
      plan: [],
      pending: [],
      changes: [],
      measures: [],
      errors: [],
      infraErrors: [],
      startedAt: null,
      counts: { total: 0, running: 0, done: 0, failed: 0, waiting: 0, returned: 0 },
      phase: "before",
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 },
      rawCount: 0,
      stale: false,
      staleVoiceCount: 0,
      lastSequence: 0,
      stale: false,
      staleVoiceCount: 0,
    });
  });

  it("returns count 0 for an empty subsystem", () => {
    const handlers = createMetreBoardHandlers(createThreadEventsSubsystem());
    expect(count(handlers)).toBe(0);
  });

  it("returns empty voices for an empty subsystem", () => {
    const handlers = createMetreBoardHandlers(createThreadEventsSubsystem());
    expect(voices(handlers)).toEqual([]);
  });

  it("projects the full snapshot deterministically", () => {
    const handlers = createMetreBoardHandlers(seedSubsystem());
    const first = snapshot(handlers, { now: 100 });
    const second = snapshot(handlers, { now: 100 });
    expect(second).toEqual(first);
    expect(first.generatedAt).toBe(100);
    expect(first.rawCount).toBe(14);
    expect(first.lastSequence).toBe(14);
    expect(first.usage).toEqual({
      inputTokens: 1299,
      outputTokens: 1059,
      totalTokens: 2358,
      points: 106,
    });
    expect(first.voices.map((voice) => voice.threadId)).toEqual([
      "root",
      "child",
      "grandchild",
      "other",
    ]);
    expect(first.pending.map((pending) => pending.id)).toEqual(["q-root", "q-child", "q-other"]);
    expect(first.plan).toEqual([
      { id: "s1", text: "first", state: "done" },
      { id: "s2", text: "second", state: "active" },
    ]);
  });

  it("is scoped exactly by explicit threadIds", () => {
    const handlers = createMetreBoardHandlers(seedSubsystem());
    const result = snapshot(handlers, { threadIds: ["child", "grandchild"], now: 100 });
    expect(result.voices.map((voice) => voice.threadId)).toEqual(["child", "grandchild"]);
    expect(result.pending.map((pending) => pending.id)).toEqual(["q-child"]);
    expect(result.usage).toEqual({
      inputTokens: 200,
      outputTokens: 40,
      totalTokens: 240,
      points: 4,
    });
    expect(result.rawCount).toBe(8);
  });

  it("includes the parent and all descendants for parentThreadId", () => {
    const handlers = createMetreBoardHandlers(seedSubsystem());
    const result = snapshot(handlers, { parentThreadId: "root", now: 100 });
    expect(result.voices.map((voice) => voice.threadId)).toEqual(["root", "child", "grandchild"]);
    expect(result.voices.map((voice) => voice.parentThreadId)).toEqual([null, "root", "child"]);
    expect(result.pending.map((pending) => pending.id)).toEqual(["q-root", "q-child"]);
    expect(result.usage).toEqual({
      inputTokens: 300,
      outputTokens: 60,
      totalTokens: 360,
      points: 7,
    });
    expect(result.rawCount).toBe(11);
    expect(result.lastSequence).toBe(11);
  });

  it("returns all zero-placeholder data when threadIds names no registered thread", () => {
    const handlers = createMetreBoardHandlers(seedSubsystem());
    const result = snapshot(handlers, { threadIds: ["missing"], now: 7 });
    expect(result.voices).toEqual([]);
    expect(result.pending).toEqual([]);
    expect(result.rawCount).toBe(0);
    expect(result.usage).toEqual({ inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 });
  });

  it("pendingCount is exactly the number of user_question items in the snapshot", () => {
    const handlers = createMetreBoardHandlers(seedSubsystem());
    const result = snapshot(handlers, { now: 100 });
    expect(count(handlers)).toBe(
      result.pending.filter((item) => item.source === "user_question").length,
    );
    expect(count(handlers)).toBe(result.pending.length);
  });

  it("pendingCount matches the same source when scoped by threadIds", () => {
    const handlers = createMetreBoardHandlers(seedSubsystem());
    const params = { threadIds: ["child", "grandchild"], now: 100 };
    const result = snapshot(handlers, params);
    expect(count(handlers, params)).toBe(
      result.pending.filter((item) => item.source === "user_question").length,
    );
  });

  it("pendingCount matches the same source when scoped by parentThreadId", () => {
    const handlers = createMetreBoardHandlers(seedSubsystem());
    const params = { parentThreadId: "root", now: 100 };
    const result = snapshot(handlers, params);
    expect(count(handlers, params)).toBe(
      result.pending.filter((item) => item.source === "user_question").length,
    );
  });

  it("pendingCount goes to zero immediately after message_received", () => {
    const subsystem = seedSubsystem();
    const handlers = createMetreBoardHandlers(subsystem);
    expect(count(handlers)).toBe(3);
    subsystem.events.append("child", "message_received", { threadId: "child" }, { at: 20 });
    expect(snapshot(handlers, { now: 100 }).pending.map((item) => item.id)).toEqual([
      "q-root",
      "q-other",
    ]);
    expect(count(handlers)).toBe(2);
  });

  it("pendingCount goes to zero immediately after resolve", () => {
    const subsystem = seedSubsystem();
    const handlers = createMetreBoardHandlers(subsystem);
    expect(count(handlers)).toBe(3);
    subsystem.events.append("child", "pending_request_resolved", { id: "q-child" }, { at: 21 });
    expect(snapshot(handlers, { now: 100 }).pending.map((item) => item.id)).toEqual([
      "q-root",
      "q-other",
    ]);
    expect(count(handlers)).toBe(2);
  });

  it("pendingCount agrees with the projection helper on the raw event stream", () => {
    const subsystem = seedSubsystem();
    const handlers = createMetreBoardHandlers(subsystem);
    const expected = countPendingQuestionsFromEvents(
      subsystem.events.replayAfter("child").events,
      subsystem.pending.listPending("child"),
    );
    expect(count(handlers, { threadIds: ["child"] })).toBe(expected);
  });

  it("externalVoices is exactly the external subset of the snapshot voices", () => {
    const handlers = createMetreBoardHandlers(seedSubsystem());
    const result = snapshot(handlers, { now: 100 });
    expect(voices(handlers)).toEqual(result.voices.filter((voice) => voice.external));
    expect(voices(handlers).map((voice) => voice.threadId)).toEqual(["child", "other"]);
  });

  it("externalVoices matches the projection helper exactly", () => {
    const subsystem = seedSubsystem();
    const handlers = createMetreBoardHandlers(subsystem);
    const expected = projectExternalVoicesFromEvents(subsystem.events.replayAfter("child").events, [
      { threadId: "child", parentThreadId: "root", title: "Child", external: true },
    ]);
    expect(voices(handlers, { threadIds: ["child"] })).toEqual(expected);
  });

  it("externalVoices is scoped by parentThreadId", () => {
    const handlers = createMetreBoardHandlers(seedSubsystem());
    expect(voices(handlers, { parentThreadId: "root" }).map((voice) => voice.threadId)).toEqual([
      "child",
    ]);
    expect(voices(handlers, { parentThreadId: "other" }).map((voice) => voice.threadId)).toEqual([
      "other",
    ]);
  });

  it("externalVoices follows a newly external voice", () => {
    const subsystem = seedSubsystem();
    const handlers = createMetreBoardHandlers(subsystem);
    expect(voices(handlers, { threadIds: ["root"] })).toEqual([]);
    subsystem.events.append("root", "external_reply", { message: "hello" }, { at: 30 });
    expect(voices(handlers, { threadIds: ["root"] }).map((voice) => voice.threadId)).toEqual([
      "root",
    ]);
  });

  it("rejects non-array threadIds with INVALID_REQUEST", () => {
    const handlers = createMetreBoardHandlers(seedSubsystem());
    expectInvalid(collect(handlers, "metre.board.snapshot", { threadIds: "root" })[0]);
    expectInvalid(collect(handlers, "metre.board.pendingCount", { threadIds: 7 })[0]);
    expectInvalid(collect(handlers, "metre.board.externalVoices", { threadIds: {} })[0]);
  });

  it("rejects threadIds containing an empty string", () => {
    const handlers = createMetreBoardHandlers(seedSubsystem());
    expectInvalid(collect(handlers, "metre.board.snapshot", { threadIds: ["root", ""] })[0]);
    expectInvalid(collect(handlers, "metre.board.pendingCount", { threadIds: ["  "] })[0]);
    expectInvalid(collect(handlers, "metre.board.externalVoices", { threadIds: ["child", ""] })[0]);
  });

  it("rejects empty parentThreadId with INVALID_REQUEST", () => {
    const handlers = createMetreBoardHandlers(seedSubsystem());
    expectInvalid(collect(handlers, "metre.board.snapshot", { parentThreadId: "" })[0]);
    expectInvalid(collect(handlers, "metre.board.pendingCount", { parentThreadId: "   " })[0]);
    expectInvalid(collect(handlers, "metre.board.externalVoices", { parentThreadId: "" })[0]);
  });

  it("rejects non-string parentThreadId with INVALID_REQUEST", () => {
    const handlers = createMetreBoardHandlers(seedSubsystem());
    expectInvalid(collect(handlers, "metre.board.snapshot", { parentThreadId: 12 })[0]);
    expectInvalid(collect(handlers, "metre.board.pendingCount", { parentThreadId: [] })[0]);
    expectInvalid(collect(handlers, "metre.board.externalVoices", { parentThreadId: null })[0]);
  });

  it("rejects non-finite now with INVALID_REQUEST", () => {
    const handlers = createMetreBoardHandlers(seedSubsystem());
    for (const now of ["100", Number.NaN, Number.POSITIVE_INFINITY, null]) {
      expectInvalid(collect(handlers, "metre.board.snapshot", { now })[0]);
    }
  });

  it("never mutates state or throws on invalid params", () => {
    const subsystem = seedSubsystem();
    const handlers = createMetreBoardHandlers(subsystem);
    const before = snapshot(handlers, { now: 1 });
    for (const method of Object.keys(handlers)) {
      for (const params of [
        { threadIds: [""] },
        { threadIds: 1 },
        { parentThreadId: "" },
        { now: Number.NaN },
      ]) {
        expect(() => collect(handlers, method, params)).not.toThrow();
      }
    }
    expect(snapshot(handlers, { now: 1 })).toEqual(before);
  });

  it("uses the injected subsystem getter lazily on every call", () => {
    const first = seedSubsystem();
    const second = seedSubsystem();
    const getter = vi.fn(() => first);
    const handlers = createMetreBoardHandlers(getter);
    expect(getter).not.toHaveBeenCalled();
    expect(count(handlers)).toBe(3);
    expect(getter).toHaveBeenCalledTimes(1);
    getter.mockReturnValue(second);
    second.events.append("root", "user_question", { id: "late" }, { at: 99 });
    expect(count(handlers)).toBe(4);
    expect(getter).toHaveBeenCalledTimes(2);
  });

  it("defaults to the lazily created default subsystem", () => {
    resetDefaultThreadEventsSubsystemForTests();
    const handlers = createMetreBoardHandlers();
    const defaultSubsystem = getDefaultThreadEventsSubsystem();
    defaultSubsystem.registerThread({ threadId: "default-thread", title: "Default" });
    defaultSubsystem.events.append(
      "default-thread",
      "user_question",
      { id: "default-question" },
      { at: 1 },
    );
    expect(count(handlers)).toBe(1);
    expect(snapshot(handlers, { now: 100 }).voices.map((voice) => voice.threadId)).toEqual([
      "default-thread",
    ]);
    resetDefaultThreadEventsSubsystemForTests();
  });
});

describe("gateway catalog and scope boundary", () => {
  it("registers all three metre board RPCs with operator.read scope", () => {
    const methods = listGatewayMethods();
    for (const name of METRE_BOARD_METHODS) {
      expect(CORE_GATEWAY_METHOD_SPECS.some((spec) => spec.name === name)).toBe(true);
      expect(methods).toContain(name);
      expect(resolveCoreOperatorGatewayMethodScope(name)).toBe("operator.read");
      expect(typeof coreGatewayHandlers[name]).toBe("function");
    }
  });

  async function dispatch(params: {
    readonly method: string;
    readonly params?: Record<string, unknown>;
    readonly scopes: readonly string[];
  }) {
    // Dispatch through the real lazy handler table: no extraHandlers override.
    setActivePluginRegistry(createEmptyPluginRegistry());
    const respond = vi.fn();
    await handleGatewayRequest({
      req: { type: "req", id: "req-1", method: params.method, params: params.params ?? {} },
      respond,
      client: {
        connId: "conn-1",
        connect: {
          role: "operator",
          scopes: [...params.scopes],
          client: { id: "test", version: "1", platform: "test", mode: "test" },
          minProtocol: 1,
          maxProtocol: 1,
        },
      } as Parameters<typeof handleGatewayRequest>[0]["client"],
      isWebchatConnect: () => false,
      context: { logGateway: { warn: vi.fn() } } as unknown as Parameters<
        typeof handleGatewayRequest
      >[0]["context"],
    });
    return respond;
  }

  function okPayload(respond: ReturnType<typeof vi.fn>): Record<string, unknown> {
    expect(respond).toHaveBeenCalledTimes(1);
    const [ok, payload] = respond.mock.calls[0] ?? [];
    expect(ok).toBe(true);
    return payload as Record<string, unknown>;
  }

  function errorPayload(respond: ReturnType<typeof vi.fn>): Record<string, unknown> {
    expect(respond).toHaveBeenCalledTimes(1);
    const [ok, payload, error] = respond.mock.calls[0] ?? [];
    expect(ok).toBe(false);
    expect(payload).toBeUndefined();
    return error as Record<string, unknown>;
  }

  it("dispatches metre.board.snapshot through the lazy core handler to the real projection", async () => {
    const subsystem = getDefaultThreadEventsSubsystem();
    subsystem.registerThread({ threadId: "board-thread" });
    subsystem.events.append("board-thread", "user_question", { id: "q-1" }, { at: 1 });

    const respond = await dispatch({
      method: "metre.board.snapshot",
      params: { now: 42 },
      scopes: ["operator.read"],
    });
    const payload = okPayload(respond);
    expect(payload.generatedAt).toBe(42);
    expect(
      (payload.pending as readonly unknown[]).map((item) => (item as { id: string }).id),
    ).toEqual(["q-1"]);
  });

  it("rejects a metre board request without operator.read scope", async () => {
    const respond = await dispatch({ method: "metre.board.pendingCount", scopes: [] });

    expect(errorPayload(respond)).toMatchObject({
      code: "INVALID_REQUEST",
      message: "missing scope: operator.read",
    });
  });

  it("blocks metre board requests on a locked release runtime before dispatch", async () => {
    globals[RELEASE_RUNTIME_KEY] = true;

    const respond = await dispatch({
      method: "metre.board.externalVoices",
      scopes: ["operator.read"],
    });

    expect(errorPayload(respond)).toMatchObject({
      code: "INVALID_REQUEST",
      message: PINKIE_METRE_LOCK_MESSAGE,
    });
  });
});
