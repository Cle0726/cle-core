// End-to-end tests for the K8-1d unified thread-events gateway RPCs. Each case drives a
// real createThreadEventsSubsystem instance through the exported handlers, covering the six
// K8-1 acceptance scenarios: reconnect/replay, pre-existing pending approvals, child/grandchild
// escalation, idle-parent continuation wake, unified record-replacement + lifecycle sequencing,
// the method catalog/scope boundary, and (cxw6b) routing thread.pending.resolve/cancel to the
// real exec/plugin approval managers and the agents-bridge external-engine path.
import { describe, expect, it, vi } from "vitest";
import { ThreadEventsClient } from "../../../ui/src/lib/thread-events/thread-events-client.js";
import {
  CORE_GATEWAY_METHOD_SPECS,
  resolveCoreOperatorGatewayMethodScope,
} from "../methods/core-descriptors.js";
import { GATEWAY_EVENTS, listGatewayMethods } from "../server-methods-list.js";
import {
  createThreadEventsSubsystem,
  type ThreadEventsSubsystem,
} from "../thread-events-subsystem.js";
import {
  createThreadEventsHandlers,
  type ThreadEventsBackendBridgeOptions,
} from "./thread-events.js";
import type { GatewayRequestContext } from "./types.js";

type Call = { ok: boolean; payload?: unknown; error?: { code?: string; message?: string } };

/** Minimal fake mirroring the subset of ExecApprovalManager used by thread-events.ts. */
function createFakeApprovalManager(initialSnapshots: Record<string, { request: unknown }> = {}) {
  const snapshots = new Map(Object.entries(initialSnapshots));
  const resolve = vi.fn((id: string, _decision: string, _resolvedBy: string | null) => {
    if (!snapshots.has(id)) {
      return false;
    }
    return true;
  });
  const getSnapshot = vi.fn((id: string) => snapshots.get(id) ?? null);
  return { resolve, getSnapshot };
}

function createTestContext(
  overrides: Partial<GatewayRequestContext> = {},
): GatewayRequestContext & { broadcast: ReturnType<typeof vi.fn> } {
  const broadcast = vi.fn();
  return {
    broadcast,
    broadcastToConnIds: vi.fn(),
    logGateway: { error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    ...overrides,
  } as unknown as GatewayRequestContext & { broadcast: ReturnType<typeof vi.fn> };
}

async function invoke(
  subsystem: ThreadEventsSubsystem,
  method: string,
  params: Record<string, unknown>,
  options: {
    context?: GatewayRequestContext;
    bridgeOptions?: ThreadEventsBackendBridgeOptions;
  } = {},
): Promise<Call[]> {
  const handlers = createThreadEventsHandlers(subsystem, options.bridgeOptions);
  const handler = handlers[method];
  if (!handler) {
    throw new Error(`missing handler ${method}`);
  }
  const calls: Call[] = [];
  const respond = (ok: boolean, payload?: unknown, error?: Call["error"]) => {
    calls.push({ ok, payload, error });
  };
  await handler({
    req: { type: "req", id: method, method, params: {} },
    params,
    client: null,
    isWebchatConnect: () => false,
    respond,
    context: options.context ?? (createTestContext() as unknown as GatewayRequestContext),
  });
  return calls;
}

function okPayload(calls: Call[]): Record<string, unknown> {
  expect(calls).toHaveLength(1);
  expect(calls[0]?.ok).toBe(true);
  return calls[0]?.payload as Record<string, unknown>;
}

function errorPayload(calls: Call[]): Call["error"] {
  expect(calls).toHaveLength(1);
  expect(calls[0]?.ok).toBe(false);
  return calls[0]?.error;
}

type ReplayPayload = {
  threadId: string;
  mode: "snapshot" | "delta";
  events: Array<{ sequence: number; kind: string; payload: unknown }>;
  lastSequence: number;
  synchronized: boolean;
};

describe("thread.events.replay — reconnect and replay window", () => {
  it("reconnects the real replay client across a replacement subsystem", async () => {
    let subsystem = createThreadEventsSubsystem();
    subsystem.events.append("restart", "before");
    const client = new ThreadEventsClient({
      bus: { emit() {} },
      rpc: {
        async request(method, params) {
          return okPayload(await invoke(subsystem, method, { ...params }));
        },
      },
    });
    expect((await client.sync("restart"))?.events.map((event) => event.kind)).toEqual(["before"]);
    subsystem = createThreadEventsSubsystem();
    subsystem.events.append("restart", "after");
    expect((await client.sync("restart"))?.events.map((event) => event.kind)).toEqual(["after"]);
  });

  it("returns a fresh snapshot when the client reconnects to a different store", async () => {
    const before = createThreadEventsSubsystem();
    before.events.append("restart", "before");
    const first = okPayload(
      await invoke(before, "thread.events.replay", { threadId: "restart" }),
    ) as ReplayPayload & { streamId: string };
    const after = createThreadEventsSubsystem();
    after.events.append("restart", "after");
    const replay = okPayload(
      await invoke(after, "thread.events.replay", {
        threadId: "restart",
        afterSequence: first.lastSequence,
        streamId: first.streamId,
      }),
    ) as ReplayPayload & { streamId: string };
    expect(first.streamId).toEqual(expect.any(String));
    expect(replay.streamId).not.toBe(first.streamId);
    expect(replay.mode).toBe("snapshot");
    expect(replay.events.map((event) => event.kind)).toEqual(["after"]);
    after.events.append("restart", "later");
    const delta = okPayload(
      await invoke(after, "thread.events.replay", {
        threadId: "restart",
        afterSequence: replay.lastSequence,
        streamId: replay.streamId,
      }),
    ) as ReplayPayload;
    expect(delta.mode).toBe("delta");
    expect(delta.events.map((event) => event.kind)).toEqual(["later"]);
  });
  it("returns an in-window delta and an out-of-window/no-cursor snapshot, both synchronized", async () => {
    const subsystem = createThreadEventsSubsystem({ maxItems: 4 });
    for (let i = 0; i < 6; i += 1) {
      subsystem.events.append("thread-a", "note", { i });
    }

    // Cursor still inside the retained window (prunedUpTo === 2): delta of the rest.
    const delta = okPayload(
      await invoke(subsystem, "thread.events.replay", {
        threadId: "thread-a",
        afterSequence: 2,
      }),
    ) as ReplayPayload;
    expect(delta.mode).toBe("delta");
    expect(delta.synchronized).toBe(true);
    expect(delta.events.map((event) => event.sequence)).toEqual([3, 4, 5, 6]);
    expect(delta.lastSequence).toBe(6);

    // Cursor older than the window (already pruned): snapshot of the retained tail.
    const stale = okPayload(
      await invoke(subsystem, "thread.events.replay", {
        threadId: "thread-a",
        afterSequence: 1,
      }),
    ) as ReplayPayload;
    expect(stale.mode).toBe("snapshot");
    expect(stale.synchronized).toBe(true);

    // No cursor at all: snapshot.
    const fresh = okPayload(
      await invoke(subsystem, "thread.events.replay", {
        threadId: "thread-a",
      }),
    ) as ReplayPayload;
    expect(fresh.mode).toBe("snapshot");
    expect(fresh.synchronized).toBe(true);
    expect(fresh.lastSequence).toBe(6);
  });

  it("rejects a missing threadId with INVALID_REQUEST", async () => {
    const subsystem = createThreadEventsSubsystem();
    expect(errorPayload(await invoke(subsystem, "thread.events.replay", {}))?.code).toBe(
      "INVALID_REQUEST",
    );
  });
});

describe("pre-existing pending approvals — late joiner", () => {
  it("surfaces a request registered before any client attached via replay and pending.list", async () => {
    const subsystem = createThreadEventsSubsystem();
    subsystem.pending.registerPending({
      id: "req-1",
      threadId: "thread-a",
      source: "exec_approval",
      at: 1000,
      payload: { command: "rm -rf build" },
    });

    const replay = okPayload(
      await invoke(subsystem, "thread.events.replay", {
        threadId: "thread-a",
      }),
    ) as ReplayPayload;
    const pendingEvents = replay.events.filter((event) => event.kind === "pending_request");
    expect(pendingEvents).toHaveLength(1);
    expect((pendingEvents[0]?.payload as { id?: string }).id).toBe("req-1");

    const list = okPayload(
      await invoke(subsystem, "thread.pending.list", { threadId: "thread-a" }),
    ) as {
      pending: Array<{ id: string; source: string }>;
    };
    expect(list.pending.map((request) => request.id)).toEqual(["req-1"]);
    expect(list.pending[0]?.source).toBe("exec_approval");
  });
});

describe("child/grandchild escalation", () => {
  function withFamily() {
    const subsystem = createThreadEventsSubsystem();
    subsystem.registerThread({ threadId: "parent" });
    subsystem.registerThread({ threadId: "child", parentThreadId: "parent", title: "子会话" });
    subsystem.registerThread({ threadId: "grand", parentThreadId: "child", title: "孙会话" });
    subsystem.pending.registerPending({
      id: "req-grand",
      threadId: "grand",
      source: "user_question",
      at: 1,
      payload: { question: "继续吗？" },
    });
    return subsystem;
  }

  it("lists descendant pending requests for the parent with includeDescendants", async () => {
    const subsystem = withFamily();
    const list = okPayload(
      await invoke(subsystem, "thread.pending.list", {
        threadId: "parent",
        includeDescendants: true,
      }),
    ) as {
      pending: unknown[];
      descendants: Array<{ id: string; childThreadId: string; childTitle: string }>;
    };
    expect(list.pending).toEqual([]);
    expect(list.descendants.map((item) => item.id)).toEqual(["req-grand"]);
    expect(list.descendants[0]?.childThreadId).toBe("grand");
    expect(list.descendants[0]?.childTitle).toBe("孙会话");
  });

  it("resolves a descendant request, is idempotent, and rejects conflict/overreach", async () => {
    const subsystem = withFamily();

    const resolved = okPayload(
      await invoke(subsystem, "thread.pending.resolve", {
        threadId: "parent",
        requestId: "req-grand",
        resolution: { decision: "allow" },
        descendant: true,
        actor: "parent-ui",
      }),
    ) as { request: { state: string; threadId: string; resolution: unknown } };
    expect(resolved.request.state).toBe("resolved");
    expect(resolved.request.threadId).toBe("grand");
    expect(resolved.request.resolution).toEqual({ decision: "allow" });

    // Same action delivered twice: idempotent, still ok.
    const replayResolve = okPayload(
      await invoke(subsystem, "thread.pending.resolve", {
        threadId: "parent",
        requestId: "req-grand",
        resolution: { decision: "allow" },
        descendant: true,
      }),
    ) as { request: { state: string } };
    expect(replayResolve.request.state).toBe("resolved");

    // Conflicting resolution on an already-resolved request: INVALID_REQUEST.
    expect(
      errorPayload(
        await invoke(subsystem, "thread.pending.resolve", {
          threadId: "parent",
          requestId: "req-grand",
          resolution: { decision: "deny" },
          descendant: true,
        }),
      )?.code,
    ).toBe("INVALID_REQUEST");
  });

  it("rejects resolving a request that is not a descendant", async () => {
    const subsystem = withFamily();
    subsystem.registerThread({ threadId: "stranger" });
    subsystem.pending.registerPending({
      id: "req-stranger",
      threadId: "stranger",
      source: "exec_approval",
      at: 2,
    });
    expect(
      errorPayload(
        await invoke(subsystem, "thread.pending.resolve", {
          threadId: "parent",
          requestId: "req-stranger",
          descendant: true,
        }),
      )?.code,
    ).toBe("INVALID_REQUEST");
  });

  it("cancels a descendant request via the same escalation path and persists reason", async () => {
    const subsystem = withFamily();
    const cancelled = okPayload(
      await invoke(subsystem, "thread.pending.cancel", {
        threadId: "parent",
        requestId: "req-grand",
        descendant: true,
        reason: "user-cancelled",
      }),
    ) as { request: { state: string; resolution: unknown } };
    expect(cancelled.request.state).toBe("cancelled");
    expect(cancelled.request.resolution).toEqual({ reason: "user-cancelled" });
  });

  it("cancels a direct pending request and persists reason in the replayed event", async () => {
    const subsystem = createThreadEventsSubsystem();
    subsystem.pending.registerPending({
      id: "req-direct",
      threadId: "thread-a",
      source: "exec_approval",
      at: 100,
    });
    const cancelled = okPayload(
      await invoke(subsystem, "thread.pending.cancel", {
        threadId: "thread-a",
        requestId: "req-direct",
        reason: "user-aborted",
      }),
    ) as { request: { state: string; resolution: unknown } };
    expect(cancelled.request.state).toBe("cancelled");
    expect(cancelled.request.resolution).toEqual({ reason: "user-aborted" });
    const replay = okPayload(
      await invoke(subsystem, "thread.events.replay", {
        threadId: "thread-a",
      }),
    ) as ReplayPayload;
    const latest = replay.events.at(-1)?.payload as { state?: string; resolution?: unknown };
    expect(latest.state).toBe("cancelled");
    expect(latest.resolution).toEqual({ reason: "user-aborted" });
  });

  it("rejects direct resolve/cancel when requestId belongs to a different thread", async () => {
    const subsystem = withFamily();
    expect(
      errorPayload(
        await invoke(subsystem, "thread.pending.resolve", {
          threadId: "parent",
          requestId: "req-grand",
          resolution: { decision: "allow" },
        }),
      )?.code,
    ).toBe("INVALID_REQUEST");
    expect(
      errorPayload(
        await invoke(subsystem, "thread.pending.cancel", {
          threadId: "parent",
          requestId: "req-grand",
        }),
      )?.code,
    ).toBe("INVALID_REQUEST");
    expect(subsystem.pending.get("req-grand")?.state).toBe("pending");
  });
});

describe("background completion wakes an idle parent", () => {
  it("emits a replayable continuation_wake event and exposes the pending job", async () => {
    const subsystem = createThreadEventsSubsystem();
    subsystem.continuation.registerBackgroundWork("parent", "job-1", { command: "pnpm build" });
    subsystem.continuation.markThreadIdle("parent");

    const before = okPayload(
      await invoke(subsystem, "thread.background.list", {
        threadId: "parent",
      }),
    ) as { jobs: Array<{ jobId: string }> };
    expect(before.jobs.map((job) => job.jobId)).toEqual(["job-1"]);

    const result = subsystem.continuation.markBackgroundWorkDone("parent", "job-1");
    expect(result.woke).toBe(true);

    const replay = okPayload(
      await invoke(subsystem, "thread.events.replay", {
        threadId: "parent",
      }),
    ) as ReplayPayload;
    const wake = replay.events.filter((event) => event.kind === "continuation_wake");
    expect(wake).toHaveLength(1);
    expect((wake[0]?.payload as { jobId?: string }).jobId).toBe("job-1");

    const after = okPayload(
      await invoke(subsystem, "thread.background.list", {
        threadId: "parent",
      }),
    ) as { jobs: unknown[] };
    expect(after.jobs).toEqual([]);
  });
});

describe("unified event stream — record replacement and lifecycle", () => {
  it("keeps record-replacement and lifecycle events on one monotonically increasing sequence", async () => {
    const subsystem = createThreadEventsSubsystem();
    const threadId = "thread-a";
    subsystem.events.appendSessionReplaced(threadId, {
      reason: "compaction",
      previousSessionKey: "k1",
      newSessionKey: "k2",
    });
    subsystem.events.appendSessionReplaced(threadId, {
      reason: "midnight_rollover",
      previousSessionKey: "k2",
      newSessionKey: "k3",
    });
    subsystem.events.appendSessionReplaced(threadId, {
      reason: "new_session",
      previousSessionKey: "k3",
      newSessionKey: "k4",
    });
    subsystem.lifecycle.markQueued(threadId);
    subsystem.lifecycle.markRunning(threadId); // not emitted onto the wire
    subsystem.lifecycle.markWaiting(threadId);
    subsystem.lifecycle.markInterrupted(threadId);

    const replay = okPayload(
      await invoke(subsystem, "thread.events.replay", {
        threadId,
      }),
    ) as ReplayPayload;
    const kinds = replay.events.map((event) => event.kind);
    expect(kinds).toEqual([
      "session_replaced",
      "session_replaced",
      "session_replaced",
      "lifecycle",
      "lifecycle",
      "lifecycle",
    ]);
    const sequences = replay.events.map((event) => event.sequence);
    for (let i = 1; i < sequences.length; i += 1) {
      expect(sequences[i]!).toBeGreaterThan(sequences[i - 1]!);
    }
    const lifecycleStates = replay.events
      .filter((event) => event.kind === "lifecycle")
      .map((event) => (event.payload as { state?: string }).state);
    expect(lifecycleStates).toEqual(["queued", "waiting", "interrupted"]);
  });
});

// cxw6b: thread.pending.resolve/cancel must route through the real backend each pending
// record actually belongs to (ExecApprovalManager, the plugin ExecApprovalManager instance,
// or AgentsBridge.respondApproval) before the unified state machine is allowed to settle —
// otherwise a card disappearing from the UI does not correspond to a real release or denial.
describe("thread.pending.resolve/cancel — real backend approval routing", () => {
  it("routes a native exec_approval resolve to execApprovalManager and re-broadcasts exec.approval.resolved", async () => {
    const subsystem = createThreadEventsSubsystem();
    subsystem.pending.registerPending({
      id: "req-exec",
      threadId: "thread-a",
      source: "exec_approval",
      at: 1,
      payload: { command: "pnpm build", allowedDecisions: ["allow-once", "deny"] },
    });
    const execApprovalManager = createFakeApprovalManager({
      "req-exec": { request: { command: "pnpm build" } },
    });
    const context = createTestContext({ execApprovalManager } as never);

    const resolved = okPayload(
      await invoke(
        subsystem,
        "thread.pending.resolve",
        { threadId: "thread-a", requestId: "req-exec", resolution: { decision: "allow" } },
        { context },
      ),
    ) as { request: { state: string } };
    expect(resolved.request.state).toBe("resolved");

    expect(execApprovalManager.resolve).toHaveBeenCalledWith(
      "req-exec",
      "allow-once",
      "thread.pending",
    );
    expect(context.broadcast).toHaveBeenCalledWith(
      "exec.approval.resolved",
      expect.objectContaining({ id: "req-exec", decision: "allow-once" }),
      expect.anything(),
    );
  });

  it("routes a native session_action_approval resolve to pluginApprovalManager and re-broadcasts plugin.approval.resolved", async () => {
    const subsystem = createThreadEventsSubsystem();
    subsystem.pending.registerPending({
      id: "req-plugin",
      threadId: "thread-a",
      source: "session_action_approval",
      at: 1,
      payload: { title: "do thing" },
    });
    const pluginApprovalManager = createFakeApprovalManager({
      "req-plugin": { request: { title: "do thing" } },
    });
    const context = createTestContext({ pluginApprovalManager } as never);

    const cancelled = okPayload(
      await invoke(
        subsystem,
        "thread.pending.cancel",
        { threadId: "thread-a", requestId: "req-plugin" },
        { context },
      ),
    ) as { request: { state: string } };
    expect(cancelled.request.state).toBe("cancelled");

    expect(pluginApprovalManager.resolve).toHaveBeenCalledWith(
      "req-plugin",
      "deny",
      "thread.pending",
    );
    expect(context.broadcast).toHaveBeenCalledWith(
      "plugin.approval.resolved",
      expect.objectContaining({ id: "req-plugin", decision: "deny" }),
      expect.anything(),
    );
  });

  it("routes an external-engine (agents-bridge) resolve by provider+requestId and calls no local manager", async () => {
    const subsystem = createThreadEventsSubsystem();
    subsystem.pending.registerPending({
      id: "req-bridge",
      threadId: "thread-a",
      source: "session_action_approval",
      at: 1,
      payload: { provider: "codex", requestId: "raw-42" },
    });
    const execApprovalManager = createFakeApprovalManager();
    const pluginApprovalManager = createFakeApprovalManager();
    const context = createTestContext({ execApprovalManager, pluginApprovalManager } as never);
    const respondApproval = vi.fn().mockResolvedValue({
      threadId: "thread-a",
      requestId: "req-bridge",
      decision: "allow",
    });

    const resolved = okPayload(
      await invoke(
        subsystem,
        "thread.pending.resolve",
        { threadId: "thread-a", requestId: "req-bridge", resolution: { decision: "allow" } },
        { context, bridgeOptions: { resolveAgentsBridge: () => ({ respondApproval }) } },
      ),
    ) as { request: { state: string } };
    expect(resolved.request.state).toBe("resolved");

    expect(respondApproval).toHaveBeenCalledWith({
      threadId: "thread-a",
      requestId: "raw-42",
      decision: "allow",
    });
    expect(execApprovalManager.resolve).not.toHaveBeenCalled();
    expect(pluginApprovalManager.resolve).not.toHaveBeenCalled();
  });

  it("refuses allow-once and leaves the record pending when the request's own policy forbids it", async () => {
    const subsystem = createThreadEventsSubsystem();
    subsystem.pending.registerPending({
      id: "req-locked",
      threadId: "thread-a",
      source: "exec_approval",
      at: 1,
      payload: { command: "rm -rf /", allowedDecisions: ["deny"] },
    });
    const execApprovalManager = createFakeApprovalManager({
      "req-locked": { request: { command: "rm -rf /" } },
    });
    const context = createTestContext({ execApprovalManager } as never);

    const error = errorPayload(
      await invoke(
        subsystem,
        "thread.pending.resolve",
        { threadId: "thread-a", requestId: "req-locked", resolution: { decision: "allow" } },
        { context },
      ),
    );
    expect(error?.code).toBe("INVALID_REQUEST");
    expect(execApprovalManager.resolve).not.toHaveBeenCalled();
    // The unified state machine must not have settled either: the backend refusal has to
    // block the whole action, not just skip its own call.
    expect(subsystem.pending.get("req-locked")?.state).toBe("pending");
  });

  it("never calls a backend for a user_question record", async () => {
    const subsystem = createThreadEventsSubsystem();
    subsystem.pending.registerPending({
      id: "req-question",
      threadId: "thread-a",
      source: "user_question",
      at: 1,
      payload: { question: "continue?", options: ["yes", "no"] },
    });
    const execApprovalManager = createFakeApprovalManager();
    const pluginApprovalManager = createFakeApprovalManager();
    const context = createTestContext({ execApprovalManager, pluginApprovalManager } as never);

    const resolved = okPayload(
      await invoke(
        subsystem,
        "thread.pending.resolve",
        { threadId: "thread-a", requestId: "req-question", resolution: { answer: "yes" } },
        { context },
      ),
    ) as { request: { state: string } };
    expect(resolved.request.state).toBe("resolved");
    expect(execApprovalManager.resolve).not.toHaveBeenCalled();
    expect(pluginApprovalManager.resolve).not.toHaveBeenCalled();
    expect(context.broadcast).not.toHaveBeenCalled();
  });
});

describe("gateway catalog and scope boundary", () => {
  it("registers all five thread RPCs with the expected operator scopes", () => {
    const methods = listGatewayMethods();
    for (const name of [
      "thread.events.replay",
      "thread.pending.list",
      "thread.pending.resolve",
      "thread.pending.cancel",
      "thread.background.list",
    ]) {
      expect(CORE_GATEWAY_METHOD_SPECS.some((spec) => spec.name === name)).toBe(true);
      expect(methods).toContain(name);
    }
    expect(resolveCoreOperatorGatewayMethodScope("thread.events.replay")).toBe("operator.read");
    expect(resolveCoreOperatorGatewayMethodScope("thread.pending.list")).toBe("operator.read");
    expect(resolveCoreOperatorGatewayMethodScope("thread.background.list")).toBe("operator.read");
    expect(resolveCoreOperatorGatewayMethodScope("thread.pending.resolve")).toBe(
      "operator.approvals",
    );
    expect(resolveCoreOperatorGatewayMethodScope("thread.pending.cancel")).toBe(
      "operator.approvals",
    );
  });

  it("advertises the thread.event broadcast event", () => {
    expect(GATEWAY_EVENTS).toContain("thread.event");
  });
});
