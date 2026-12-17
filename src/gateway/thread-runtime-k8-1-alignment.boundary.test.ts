// K8-1 alignment (super-pinkie#849 follow-up): cle-core thread-runtime must
// mirror the super-pinkie pinkie.thread.events contract (lastSequence cursor)
// and expose a session-replacement hook that maps the three changeover sources
// (compaction / midnight rollover / new session) onto session_replaced events
// with dedupe + self-transition suppression.
import { describe, expect, it } from "vitest";
import { createThreadEventStore } from "./thread-events.js";
import { createThreadLifecycleTracker } from "./thread-lifecycle.js";
import {
  classifySessionReplacement,
  createSessionReplacementTracker,
  registerThreadRuntime,
  type RespondFn,
  type RuntimeEventFrame,
  type ThreadRuntimeClient,
} from "./thread-runtime.js";

type Call = (
  method: string,
  params?: Record<string, unknown>,
) => Promise<{ ok: boolean; value?: any; error?: unknown }>;

async function fixture() {
  const hooks = new Map<string, (...args: unknown[]) => unknown>();
  const methods = new Map<
    string,
    (opts: { params?: Record<string, unknown>; respond: RespondFn }) => unknown
  >();
  const events = createThreadEventStore();
  const lifecycle = createThreadLifecycleTracker(events);
  const client: ThreadRuntimeClient = {
    start() {
      hooks.get("__hello")?.();
    },
    stop() {},
    async request() {
      return [];
    },
  };
  let callbacks: Record<string, unknown> = {};
  const api = {
    on(name: string, fn: (...args: unknown[]) => unknown) {
      if (name === "__hello") {
        hooks.set(name, fn);
      } else {
        hooks.set(name, fn);
      }
    },
    registerGatewayMethod(
      name: string,
      fn: (opts: { params?: Record<string, unknown>; respond: RespondFn }) => unknown,
    ) {
      methods.set(name, fn);
    },
    logger: { warn() {} },
  };
  const pending = {
    registerPending() {},
    resolve() {},
    cancel() {},
    sweepExpired() {},
    listPending() {
      return [];
    },
    get() {
      return null;
    },
  };
  const handle = registerThreadRuntime(api as never, {
    events,
    lifecycle,
    pending: pending as never,
    access: {
      rpc: async () => ({ messages: [] }),
      sdk: async () => ({
        createOperatorApprovalsGatewayClient: async (opts: Record<string, unknown>) => {
          callbacks = opts;
          return client;
        },
      }),
    },
    config: () => ({}),
  });
  const call: Call = async (method, params = {}) => {
    let result: { ok: boolean; value?: any; error?: unknown } | undefined;
    await methods.get(method)!({
      params,
      respond: (ok, value, error) => {
        result = { ok, value, error };
      },
    });
    return result!;
  };
  // Bring the runtime to ready state so gateway methods are callable.
  await hooks.get("gateway_start")!();
  (callbacks.onHelloOk as (() => void) | undefined)?.();
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  return {
    hooks,
    methods,
    events,
    handle,
    client,
    reconnect: () => {
      (callbacks.onClose as () => void)();
      (callbacks.onHelloOk as () => void)();
    },
    call,
    frame: (v: RuntimeEventFrame) => (callbacks.onEvent as (v: RuntimeEventFrame) => void)(v),
  };
}

describe("K8-1 thread-runtime alignment", () => {
  it("pinkie.thread.events exposes lastSequence for reconnect cursor resume", async () => {
    const f = await fixture();
    const key = "agent:chat:cursor";
    f.events.append(key, "lifecycle", { state: "running" });
    const snapshot = (await f.call("pinkie.thread.events", { threadId: key })).value;
    expect(snapshot.mode).toBe("snapshot");
    expect(snapshot.lastSequence).toBe(f.events.stats(key).lastSequence);
    expect(snapshot.lastSequence).toBeGreaterThan(0);
  });

  it("classifySessionReplacement normalizes sources and ignores self-transitions", () => {
    expect(
      classifySessionReplacement({
        source: "compaction",
        threadId: "t",
        previousSessionKey: "a",
        newSessionKey: "b",
      }),
    ).toEqual({ reason: "compaction", threadId: "t", previousSessionKey: "a", newSessionKey: "b" });
    expect(
      classifySessionReplacement({
        source: "midnight_rollover",
        threadId: "t",
        previousSessionKey: "a",
        newSessionKey: "a",
      }),
    ).toBeNull();
    expect(() =>
      classifySessionReplacement({
        source: "bogus",
        threadId: "t",
        previousSessionKey: "a",
        newSessionKey: "b",
      }),
    ).toThrow();
  });

  it("session replacement tracker appends once per changeover, dedupes and skips self-transitions", async () => {
    const f = await fixture();
    const tracker = createSessionReplacementTracker(f.events);
    const envelope = tracker.notifyCompaction({
      threadId: "t",
      previousSessionKey: "a",
      newSessionKey: "b",
    });
    expect(envelope?.kind).toBe("session_replaced");
    expect(envelope?.payload).toEqual({
      reason: "compaction",
      previousSessionKey: "a",
      newSessionKey: "b",
    });
    // exact repeat suppressed
    expect(
      tracker.notifyCompaction({ threadId: "t", previousSessionKey: "a", newSessionKey: "b" }),
    ).toBeNull();
    // different reason for same pair still emitted
    expect(
      tracker.notifyNewSession({ threadId: "t", previousSessionKey: "a", newSessionKey: "b" })
        ?.kind,
    ).toBe("session_replaced");
    // self-transition ignored
    expect(
      tracker.notifyMidnightRollover({
        threadId: "t",
        previousSessionKey: "b",
        newSessionKey: "b",
      }),
    ).toBeNull();
  });

  it("runtime handle exposes session replacement notifiers for gateway callers", async () => {
    const f = await fixture();
    expect(typeof f.handle.notifySessionReplacement).toBe("function");
    expect(
      f.handle.notifySessionReplacement({
        source: "new_session",
        threadId: "t",
        previousSessionKey: "a",
        newSessionKey: "c",
      })?.kind,
    ).toBe("session_replaced");
    expect(f.events.replayAfter("t").events.at(-1)?.kind).toBe("session_replaced");
  });
});

it("ignores an old list failure after a newer reconnect has synchronized", async () => {
  const f = await fixture();
  const params = { threadId: "agent:chat:reconnect" };
  let rejectOld!: (reason: Error) => void;
  const previous = new Promise<never>((_, reject) => {
    rejectOld = reject;
  });
  f.client.request = async (method) => (method === "exec.approval.list" ? previous : []);
  f.reconnect();
  f.client.request = async () => [];
  f.reconnect();
  expect((await f.call("pinkie.thread.events", params)).ok).toBe(true);

  rejectOld(new Error("previous connection closed"));
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  expect((await f.call("pinkie.thread.events", params)).ok).toBe(true);
  expect((await f.call("pinkie.thread.pending", params)).ok).toBe(true);

  f.client.request = async () => {
    throw new Error("current connection failed");
  };
  f.reconnect();
  expect((await f.call("pinkie.thread.pending", params)).ok).toBe(false);
  f.hooks.get("gateway_stop")!();
});
