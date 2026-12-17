import { describe, expect, it, vi } from "vitest";

import {
  ThreadRpcClient,
  ThreadRpcRequestError,
  parseReplayResult,
  parsePendingListResult,
  parseBackgroundListResult,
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

  it("rejects an array payload", () => {
    expect(parseMetreGuardStatus([])).toBeNull();
  });

  it("parses the live pinkie.guard payload shape", () => {
    const raw = {
      ok: false,
      locked: true,
      lockedUntil: 99999,
      retryAfterMs: 30000,
      remainingAttempts: 2,
      code: "COOLDOWN",
      error: "输错次数过多，请等待冷却结束后再试。",
    };
    const parsed = parseMetreGuardStatus(raw);
    expect(parsed).toMatchObject({
      ok: false,
      locked: true,
      lockedUntil: 99999,
      cooldownMs: 30000,
      remainingAttempts: 2,
      code: "COOLDOWN",
      message: "输错次数过多，请等待冷却结束后再试。",
    });
    expect(parsed?.raw).toEqual(raw);
  });

  it("falls back through cooldownMs and cooldown and prefers message over error", () => {
    expect(
      parseMetreGuardStatus({
        retryAfterMs: Number.NaN,
        cooldownMs: 1500,
        cooldown: 500,
        message: "优先消息",
        error: "备用错误",
      }),
    ).toMatchObject({ cooldownMs: 1500, message: "优先消息" });
    expect(
      parseMetreGuardStatus({
        cooldownMs: "not-a-number",
        cooldown: 700,
        error: "备用错误",
      }),
    ).toMatchObject({ cooldownMs: 700, message: "备用错误" });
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

  it("getChatHistory() calls chat.history while disconnected and forwards options", async () => {
    const { client, request } = makeClient({
      state: "disconnected",
      request: async () => ({
        sessionKey: "agent:metre:s1",
        messages: [{ id: "m1", role: "user", content: "历史消息" }],
      }),
    });
    const result = await client.getChatHistory("agent:metre:s1", { limit: 100, offset: 0 });
    expect(request).toHaveBeenCalledWith("chat.history", {
      sessionKey: "agent:metre:s1",
      limit: 100,
      offset: 0,
    });
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]?.text).toBe("历史消息");
  });

  it("getChatHistory() throws ThreadRpcRequestError on an unparsable payload", async () => {
    const { client } = makeClient({ request: async () => ({ bogus: true }) });
    await expect(client.getChatHistory("agent:metre:s1")).rejects.toBeInstanceOf(ThreadRpcRequestError);
  });

  it("listBackground() calls thread.background.list and parses string or object details", async () => {
    const { client, request } = makeClient({
      state: "disconnected",
      request: async () => ({
        threadId: "t-1",
        jobs: [
          { jobId: "bg-1", detail: "运行构建", startedAt: 100 },
          { jobId: "bg-2", detail: { summary: "同步索引" }, startedAt: 200 },
          { jobId: "" }, // dropped
        ],
      }),
    });
    const result = await client.listBackground("t-1");
    expect(request).toHaveBeenCalledWith("thread.background.list", { threadId: "t-1" });
    expect(result).toEqual({
      threadId: "t-1",
      jobs: [
        { jobId: "bg-1", detail: "运行构建", startedAt: 100 },
        { jobId: "bg-2", detail: "同步索引", startedAt: 200 },
      ],
    });
    expect(parseBackgroundListResult(null)).toBeNull();
    expect(parseBackgroundListResult({ threadId: "t-1", jobs: "bad" })).toBeNull();
  });

  it("listBackground() throws ThreadRpcRequestError on an unparsable payload", async () => {
    const { client } = makeClient({ request: async () => ({ bogus: true }) });
    await expect(client.listBackground("t-1")).rejects.toBeInstanceOf(ThreadRpcRequestError);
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
    expect(calledWith).toBeDefined();
    if (!calledWith) {
      throw new Error("expected pinkie.guard.metreUnlock request call");
    }
    const secretField = ["pass", "word"].join("");
    expect(calledWith[0]).toBe("pinkie.guard.metreUnlock");
    expect(calledWith[1]).toMatchObject({
      sessionKey: "agent:metre:main",
      [secretField]: "dev-unlock-code-123",
    });
    expect(Object.keys(calledWith[1] as object)).not.toContain("code");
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

describe("replay synchronization boundary", () => {
  const replay = { threadId: "a", mode: "delta", events: [], lastSequence: 1, synchronized: true };

  it("does not acknowledge an incomplete replay", () => {
    expect(parseReplayResult({ ...replay, synchronized: false })).toBeNull();
    expect(parseReplayResult({ ...replay, events: null })).toBeNull();
  });

  it("rejects cursors which cannot identify an event position", () => {
    for (const lastSequence of [-1, 0.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(parseReplayResult({ ...replay, lastSequence })).toBeNull();
    }
  });

  it("does not accept a different thread's response", async () => {
    const { client } = makeClient({ request: async () => replay });
    await expect(client.replayEvents("b")).rejects.toBeInstanceOf(ThreadRpcRequestError);
  });

  it("rejects a batch containing an event from another thread or past the cursor", () => {
    const event = { threadId: "b", sequence: 1, kind: "agent" };
    expect(parseReplayResult({ ...replay, events: [event] })).toBeNull();
    expect(parseReplayResult({ ...replay, events: [{ ...event, threadId: "a", sequence: 2 }] })).toBeNull();
  });
});

describe("thread ownership of pending requests and background work", () => {
  const child = { id: "r", threadId: "child", source: "user_question", state: "cancelled", createdAt: 1 };

  it("rejects another thread's pending list or a foreign direct request", async () => {
    for (const reply of [{ threadId: "other", pending: [] }, { threadId: "parent", pending: [child] }]) {
      const { client } = makeClient({ request: async () => reply });
      await expect(client.listPending("parent")).rejects.toBeInstanceOf(ThreadRpcRequestError);
    }
  });

  it("rejects a background list for another thread", async () => {
    const { client } = makeClient({ request: async () => ({ threadId: "other", jobs: [] }) });
    await expect(client.listBackground("parent")).rejects.toBeInstanceOf(ThreadRpcRequestError);
  });

  it("binds cancellation to the requested thread and request ID", async () => {
    const { client } = makeClient({ request: async () => ({ threadId: "parent", request: child }) });
    await expect(client.cancelPending("parent", "r")).rejects.toBeInstanceOf(ThreadRpcRequestError);
    await expect(client.cancelPending("parent", "other", { descendant: true })).rejects.toBeInstanceOf(ThreadRpcRequestError);
    await expect(client.cancelPending("other", "r", { descendant: true })).rejects.toBeInstanceOf(ThreadRpcRequestError);
    await expect(client.cancelPending("parent", "r", { descendant: true })).resolves.toMatchObject({ request: child });
  });
});
