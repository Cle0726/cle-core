import { describe, expect, it, vi } from "vitest";

import {
  ThreadRpcClient,
  ThreadRpcRequestError,
  parseReplayResult,
  parsePendingListResult,
  parseExecApprovalsPayload,
  parseMetreGuardStatus,
  type ThreadRpcConnectionState,
  type ThreadRpc,
} from "./thread-rpc-client.js";

function makeClient(options?: {
  state?: ThreadRpcConnectionState;
  request?: ThreadRpc["request"];
}): { client: ThreadRpcClient; request: ReturnType<typeof vi.fn> } {
  const request = options?.request ? vi.fn(options.request) : vi.fn();
  const state: ThreadRpcConnectionState = options?.state ?? "connected";
  const client = new ThreadRpcClient({
    rpc: { request },
    getConnectionState: () => state,
  });
  return { client, request };
}

describe("parseReplayResult", () => {
  it("parses a well-formed replay payload", () => {
    const parsed = parseReplayResult({
      threadId: "t-1",
      mode: "delta",
      events: [{ sequence: 1, threadId: "t-1", kind: "agent" }],
      lastSequence: 1,
      synchronized: true,
    });
    expect(parsed).toEqual({
      threadId: "t-1",
      mode: "delta",
      events: [{ sequence: 1, threadId: "t-1", kind: "agent" }],
      lastSequence: 1,
      synchronized: true,
    });
  });

  it("rejects a non-object payload", () => {
    expect(parseReplayResult(null)).toBeNull();
    expect(parseReplayResult("nope")).toBeNull();
  });

  it("rejects a payload missing threadId", () => {
    expect(
      parseReplayResult({ mode: "snapshot", events: [], lastSequence: 0, synchronized: true }),
    ).toBeNull();
  });

  it("drops malformed entries from events while keeping well-formed ones", () => {
    const parsed = parseReplayResult({
      threadId: "t-1",
      mode: "snapshot",
      events: [{ sequence: 1, threadId: "t-1", kind: "agent" }, { sequence: "bad" }],
      lastSequence: 1,
      synchronized: true,
    });
    expect(parsed?.events).toEqual([{ sequence: 1, threadId: "t-1", kind: "agent" }]);
  });
});

describe("parsePendingListResult", () => {
  it("parses pending records and optional descendants", () => {
    const parsed = parsePendingListResult({
      threadId: "t-1",
      pending: [
        {
          id: "r-1",
          threadId: "t-1",
          source: "user_question",
          state: "pending",
          createdAt: 10,
        },
      ],
      descendants: [
        {
          id: "r-2",
          threadId: "t-2",
          source: "exec_approval",
          state: "pending",
          createdAt: 20,
        },
      ],
    });
    expect(parsed).toMatchObject({
      threadId: "t-1",
      pending: [{ id: "r-1", threadId: "t-1", source: "user_question", state: "pending" }],
      descendants: [{ id: "r-2", threadId: "t-2", source: "exec_approval", state: "pending" }],
    });
  });

  it("rejects a non-object payload", () => {
    expect(parsePendingListResult(undefined)).toBeNull();
  });

  it("omits descendants when absent", () => {
    const parsed = parsePendingListResult({ threadId: "t-1", pending: [] });
    expect(parsed).toEqual({ threadId: "t-1", pending: [] });
  });
});

describe("parseExecApprovalsPayload", () => {
  it("parses a well-formed exec approvals snapshot", () => {
    const parsed = parseExecApprovalsPayload({
      path: "/tmp/exec-approvals.json",
      exists: true,
      hash: "sha256:abc",
      file: { version: 1, agents: {} },
    });
    expect(parsed).toEqual({
      path: "/tmp/exec-approvals.json",
      exists: true,
      hash: "sha256:abc",
      file: { version: 1, agents: {} },
    });
  });

  it("rejects a payload missing exists", () => {
    expect(parseExecApprovalsPayload({ path: "/tmp/x", hash: null, file: {} })).toBeNull();
  });

  it("defaults a missing hash to null", () => {
    const parsed = parseExecApprovalsPayload({ path: "/tmp/x", exists: false, file: {} });
    expect(parsed?.hash).toBeNull();
  });
});

describe("parseMetreGuardStatus", () => {
  it("extracts known fields and keeps the raw payload", () => {
    const parsed = parseMetreGuardStatus({
      locked: true,
      lockedUntil: 12345,
      cooldownMs: 3000,
      message: "等待冷却",
    });
    expect(parsed).toMatchObject({
      locked: true,
      lockedUntil: 12345,
      cooldownMs: 3000,
      message: "等待冷却",
    });
    expect(parsed?.raw).toEqual({
      locked: true,
      lockedUntil: 12345,
      cooldownMs: 3000,
      message: "等待冷却",
    });
  });

  it("rejects a non-object payload", () => {
    expect(parseMetreGuardStatus(null)).toBeNull();
  });

  it("defaults missing optional fields to null/undefined without throwing", () => {
    const parsed = parseMetreGuardStatus({ locked: false });
    expect(parsed).toMatchObject({ locked: false, lockedUntil: null, cooldownMs: null });
  });
});

describe("ThreadRpcClient read operations are attempted regardless of connection state", () => {
  it("replayEvents() calls the transport while disconnected", async () => {
    const { client, request } = makeClient({
      state: "disconnected",
      request: async () => ({
        threadId: "t-1",
        mode: "snapshot",
        events: [],
        lastSequence: 0,
        synchronized: true,
      }),
    });
    const result = await client.replayEvents("t-1", 5);
    expect(request).toHaveBeenCalledWith("thread.events.replay", { threadId: "t-1", afterSequence: 5 });
    expect(result.threadId).toBe("t-1");
  });

  it("replayEvents() omits afterSequence when not given", async () => {
    const { client, request } = makeClient({
      request: async () => ({ threadId: "t-1", mode: "snapshot", events: [], lastSequence: 0, synchronized: true }),
    });
    await client.replayEvents("t-1");
    expect(request).toHaveBeenCalledWith("thread.events.replay", { threadId: "t-1" });
  });

  it("replayEvents() throws ThreadRpcRequestError on an unparsable payload", async () => {
    const { client } = makeClient({ request: async () => ({ bogus: true }) });
    await expect(client.replayEvents("t-1")).rejects.toBeInstanceOf(ThreadRpcRequestError);
  });

  it("listPending() forwards includeDescendants and at", async () => {
    const { client, request } = makeClient({
      request: async () => ({ threadId: "t-1", pending: [] }),
    });
    await client.listPending("t-1", { includeDescendants: true, at: 999 });
    expect(request).toHaveBeenCalledWith("thread.pending.list", {
      threadId: "t-1",
      includeDescendants: true,
      at: 999,
    });
  });

  it("getExecApprovals() calls the transport while disconnected", async () => {
    const { client, request } = makeClient({
      state: "disconnected",
      request: async () => ({ path: "/tmp/x", exists: true, hash: "h", file: {} }),
    });
    await client.getExecApprovals();
    expect(request).toHaveBeenCalledWith("exec.approvals.get", {});
  });

  it("getMetreStatus() calls the transport while disconnected", async () => {
    const { client, request } = makeClient({
      state: "disconnected",
      request: async () => ({ locked: false }),
    });
    await client.getMetreStatus();
    expect(request).toHaveBeenCalledWith("pinkie.guard.metreStatus", {});
  });
});

describe("ThreadRpcClient write operations reject while disconnected", () => {
  it("cancelPending() rejects without calling the transport when disconnected", async () => {
    const { client, request } = makeClient({ state: "disconnected" });
    await expect(client.cancelPending("t-1", "r-1")).rejects.toBeInstanceOf(ThreadRpcRequestError);
    expect(request).not.toHaveBeenCalled();
  });

  it("cancelPending() forwards reason/at/descendant when connected", async () => {
    const { client, request } = makeClient({
      request: async () => ({ threadId: "t-1", request: { id: "r-1", threadId: "t-1", source: "user_question", state: "cancelled", createdAt: 1 } }),
    });
    await client.cancelPending("t-1", "r-1", { reason: "用户取消", at: 42, descendant: true });
    expect(request).toHaveBeenCalledWith("thread.pending.cancel", {
      threadId: "t-1",
      requestId: "r-1",
      reason: "用户取消",
      at: 42,
      descendant: true,
    });
  });

  it("setExecApprovals() rejects without calling the transport when disconnected", async () => {
    const { client, request } = makeClient({ state: "disconnected" });
    await expect(client.setExecApprovals({ version: 1 }, "base-hash")).rejects.toBeInstanceOf(
      ThreadRpcRequestError,
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("setExecApprovals() forwards file and baseHash when connected", async () => {
    const { client, request } = makeClient({
      request: async () => ({ path: "/tmp/x", exists: true, hash: "h2", file: { version: 1 } }),
    });
    await client.setExecApprovals({ version: 1 }, "base-hash");
    expect(request).toHaveBeenCalledWith("exec.approvals.set", {
      file: { version: 1 },
      baseHash: "base-hash",
    });
  });

  it("metreUnlock() rejects without calling the transport when disconnected", async () => {
    const { client, request } = makeClient({ state: "disconnected" });
    await expect(client.metreUnlock("dev-unlock-code-123")).rejects.toBeInstanceOf(ThreadRpcRequestError);
    expect(request).not.toHaveBeenCalled();
  });

  it("metreUnlock() forwards the unlock code and optional sessionKey without storing it on the client", async () => {
    const { client, request } = makeClient({
      request: async () => ({ locked: false }),
    });
    await client.metreUnlock("dev-unlock-code-123", { sessionKey: "agent:metre:main" });
    const calledWith = request.mock.calls[0];
    expect(calledWith[0]).toBe("pinkie.guard.metreUnlock");
    expect(calledWith[1]).toMatchObject({ sessionKey: "agent:metre:main" });
    expect(Object.keys(calledWith[1] as object)).toContain("code");
    expect(JSON.stringify(client)).not.toContain("dev-unlock-code-123");
  });

  it("metreLock() rejects without calling the transport when disconnected", async () => {
    const { client, request } = makeClient({ state: "disconnected" });
    await expect(client.metreLock()).rejects.toBeInstanceOf(ThreadRpcRequestError);
    expect(request).not.toHaveBeenCalled();
  });

  it("metreLock() calls the transport when connected", async () => {
    const { client, request } = makeClient({ request: async () => ({ locked: true }) });
    await client.metreLock();
    expect(request).toHaveBeenCalledWith("pinkie.guard.metreLock", {});
  });

  it("wraps a plain Error from the transport into ThreadRpcRequestError", async () => {
    const { client } = makeClient({
      request: async () => {
        throw new Error("boom");
      },
    });
    await expect(client.metreLock()).rejects.toBeInstanceOf(ThreadRpcRequestError);
  });
});
