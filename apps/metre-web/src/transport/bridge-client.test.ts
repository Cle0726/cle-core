import { describe, expect, it, vi } from "vitest";
import { createExternalEngineDispatch } from "../controllers/external-engine-dispatch.js";

import {
  AgentsBridgeClient,
  BridgeRequestError,
  parseSessionSnapshot,
  type BridgeConnectionState,
  type BridgeRpc,
} from "./bridge-client.js";

function makeSnapshotPayload(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    threadId: "t-1",
    provider: "claude",
    providerThreadId: "pt-1",
    status: "open",
    activeTurnId: "turn-1",
    pendingRequestIds: [],
    backgroundJobIds: [],
    startedAt: 100,
    closedAt: null,
    ...overrides,
  };
}

function makeClient(options?: {
  state?: BridgeConnectionState;
  request?: BridgeRpc["request"];
}): { client: AgentsBridgeClient; request: ReturnType<typeof vi.fn> } {
  const request = options?.request ? vi.fn(options.request) : vi.fn();
  const state: BridgeConnectionState = options?.state ?? "connected";
  const client = new AgentsBridgeClient({
    rpc: { request },
    getConnectionState: () => state,
  });
  return { client, request };
}

describe("parseSessionSnapshot", () => {
  it("parses a well-formed snapshot", () => {
    const snapshot = parseSessionSnapshot(makeSnapshotPayload());
    expect(snapshot).toEqual({
      threadId: "t-1",
      provider: "claude",
      providerThreadId: "pt-1",
      status: "open",
      activeTurnId: "turn-1",
      pendingRequestIds: [],
      backgroundJobIds: [],
      startedAt: 100,
      closedAt: null,
    });
  });

  it("rejects a missing threadId", () => {
    expect(parseSessionSnapshot(makeSnapshotPayload({ threadId: undefined }))).toBeNull();
  });

  it("rejects an unknown provider name", () => {
    expect(parseSessionSnapshot(makeSnapshotPayload({ provider: "unknown-engine" }))).toBeNull();
  });

  it.each([undefined, null, "pending", "failed", "OPEN"])("rejects an unknown session status %s", (status) => {
    expect(parseSessionSnapshot(makeSnapshotPayload({ status }))).toBeNull();
  });

  it.each([undefined, null, "r-1", ["r-1", 42]])("rejects an invalid pending request list %s", (pendingRequestIds) => {
    expect(parseSessionSnapshot(makeSnapshotPayload({ pendingRequestIds }))).toBeNull();
  });

  it("rejects a non-object payload", () => {
    expect(parseSessionSnapshot(null)).toBeNull();
    expect(parseSessionSnapshot("nope")).toBeNull();
  });

  it("defaults missing optional fields safely", () => {
    const snapshot = parseSessionSnapshot(
      makeSnapshotPayload({ providerThreadId: undefined, activeTurnId: undefined, startedAt: undefined }),
    );
    expect(snapshot).toMatchObject({ providerThreadId: null, activeTurnId: null, startedAt: 0 });
  });

  it("preserves optional parentThreadId/title when present", () => {
    const snapshot = parseSessionSnapshot(
      makeSnapshotPayload({ parentThreadId: "parent-1", title: "标题" }),
    );
    expect(snapshot).toMatchObject({ parentThreadId: "parent-1", title: "标题" });
  });
});

describe("AgentsBridgeClient write operations reject while disconnected", () => {
  it("start() rejects without calling the transport when disconnected", async () => {
    const { client, request } = makeClient({ state: "disconnected" });
    await expect(
      client.start({ threadId: "t-1", provider: "claude" }),
    ).rejects.toBeInstanceOf(BridgeRequestError);
    expect(request).not.toHaveBeenCalled();
  });

  it("start() rejects with a Chinese-language reason", async () => {
    const { client } = makeClient({ state: "reconnecting" });
    await expect(client.start({ threadId: "t-1", provider: "claude" })).rejects.toMatchObject({
      message: expect.stringContaining("网关未连接"),
    });
  });

  it("sendTurn() rejects without calling the transport when connecting", async () => {
    const { client, request } = makeClient({ state: "connecting" });
    await expect(
      client.sendTurn({ threadId: "t-1", turnId: "turn-1", input: "hi" }),
    ).rejects.toBeInstanceOf(BridgeRequestError);
    expect(request).not.toHaveBeenCalled();
  });

  it("stop() rejects without calling the transport when disconnected", async () => {
    const { client, request } = makeClient({ state: "disconnected" });
    await expect(client.stop("t-1")).rejects.toBeInstanceOf(BridgeRequestError);
    expect(request).not.toHaveBeenCalled();
  });

  it("respondApproval() rejects without calling the transport when disconnected", async () => {
    const { client, request } = makeClient({ state: "disconnected" });
    await expect(
      client.respondApproval({ threadId: "t-1", requestId: "r-1", decision: "approve" }),
    ).rejects.toBeInstanceOf(BridgeRequestError);
    expect(request).not.toHaveBeenCalled();
  });
});

describe("AgentsBridgeClient write operations when connected", () => {
  it("start() forwards params and parses the returned session", async () => {
    const { client, request } = makeClient({
      request: async (method) => {
        expect(method).toBe("agents.bridge.start");
        return { session: makeSnapshotPayload() };
      },
    });
    const session = await client.start({ threadId: "t-1", provider: "claude", model: "m-1" });
    expect(session.threadId).toBe("t-1");
    expect(request).toHaveBeenCalledWith("agents.bridge.start", {
      threadId: "t-1",
      provider: "claude",
      model: "m-1",
    });
  });

  it("start() throws when the gateway returns an unparseable session", async () => {
    const { client } = makeClient({ request: async () => ({ session: { threadId: "" } }) });
    await expect(client.start({ threadId: "t-1", provider: "claude" })).rejects.toBeInstanceOf(
      BridgeRequestError,
    );
  });

  it("sendTurn() forwards params and returns the raw result", async () => {
    const { client, request } = makeClient({
      request: async () => ({ result: { ok: true } }),
    });
    const result = await client.sendTurn({ threadId: "t-1", turnId: "turn-1", input: "hi" });
    expect(result).toEqual({ ok: true });
    expect(request).toHaveBeenCalledWith("agents.bridge.sendTurn", {
      threadId: "t-1",
      turnId: "turn-1",
      input: "hi",
    });
  });

  it("stop() forwards options and parses the returned session", async () => {
    const { client, request } = makeClient({
      request: async () => ({ session: makeSnapshotPayload({ status: "closed", closedAt: 999 }) }),
    });
    const session = await client.stop("t-1", { reason: "user_cancelled" });
    expect(session.status).toBe("closed");
    expect(session.closedAt).toBe(999);
    expect(request).toHaveBeenCalledWith("agents.bridge.stop", { threadId: "t-1", reason: "user_cancelled" });
  });

  it("respondApproval() forwards params and parses the resolution", async () => {
    const { client, request } = makeClient({
      request: async () => ({ resolution: { threadId: "t-1", requestId: "r-1", decision: "approve" } }),
    });
    const resolution = await client.respondApproval({
      threadId: "t-1",
      requestId: "r-1",
      decision: "approve",
    });
    expect(resolution).toEqual({ threadId: "t-1", requestId: "r-1", decision: "approve" });
    expect(request).toHaveBeenCalledWith("agents.bridge.respondApproval", {
      threadId: "t-1",
      requestId: "r-1",
      decision: "approve",
    });
  });

  it("respondApproval() throws on an unparseable resolution", async () => {
    const { client } = makeClient({ request: async () => ({ resolution: { threadId: "t-1" } }) });
    await expect(
      client.respondApproval({ threadId: "t-1", requestId: "r-1" }),
    ).rejects.toBeInstanceOf(BridgeRequestError);
  });
});

describe("AgentsBridgeClient read-only operations", () => {
  it("getSession() is attempted even while disconnected", async () => {
    const { client, request } = makeClient({
      state: "disconnected",
      request: async () => ({ session: makeSnapshotPayload() }),
    });
    const session = await client.getSession("t-1");
    expect(session?.threadId).toBe("t-1");
    expect(request).toHaveBeenCalledWith("agents.bridge.getSession", { threadId: "t-1" });
  });

  it("getSession() returns null when the gateway has no session", async () => {
    const { client } = makeClient({ request: async () => ({ session: null }) });
    expect(await client.getSession("missing")).toBeNull();
  });

  it.each([
    {},
    { session: makeSnapshotPayload({ status: "failed" }) },
    { session: makeSnapshotPayload({ threadId: "other" }) },
  ])("getSession() rejects an invalid or mismatched response instead of treating it as no session", async (response) => {
    const { client } = makeClient({ request: async () => response });
    await expect(client.getSession("t-1")).rejects.toBeInstanceOf(BridgeRequestError);
  });

  it("does not start or send an external turn when the session response is invalid", async () => {
    const request = vi.fn(async () => ({ session: makeSnapshotPayload({ status: "failed" }) }));
    const onError = vi.fn();
    const dispatch = createExternalEngineDispatch({
      rpc: { request },
      getConnectionState: () => "connected",
      getMenu: () => ({ engines: [], selectedEngineId: "claude", selectedModelId: null }),
      onError,
    });
    await expect(dispatch.request("chat.send", { sessionKey: "t-1", message: "hi", idempotencyKey: "1" }))
      .rejects.toBeInstanceOf(BridgeRequestError);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("agents.bridge.getSession", { threadId: "t-1" });
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("listSessions() parses valid sessions", async () => {
    const { client, request } = makeClient({
      request: async () => ({
        sessions: [makeSnapshotPayload({ threadId: "a" }), makeSnapshotPayload({ threadId: "b" })],
      }),
    });
    const sessions = await client.listSessions();
    expect(sessions.map((s) => s.threadId)).toEqual(["a", "b"]);
    expect(request).toHaveBeenCalledWith("agents.bridge.listSessions");
  });

  it.each([{}, { sessions: [makeSnapshotPayload(), { threadId: "" }] }])(
    "listSessions() rejects malformed lists instead of silently hiding sessions", async (response) => {
      const { client } = makeClient({ request: async () => response });
      await expect(client.listSessions()).rejects.toBeInstanceOf(BridgeRequestError);
    },
  );

  it("does not route an approval to the wrong backend when the session list is malformed", async () => {
    const request = vi.fn(async () => ({ sessions: [makeSnapshotPayload({ status: "failed", pendingRequestIds: ["r-1"] })] }));
    const dispatch = createExternalEngineDispatch({
      rpc: { request }, getConnectionState: () => "connected", getMenu: () => null, onError: vi.fn(),
    });
    await expect(dispatch.request("thread.pending.resolve", { threadId: "t-1", requestId: "r-1", resolution: { decision: "approve" } }))
      .rejects.toBeInstanceOf(BridgeRequestError);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("agents.bridge.listSessions");
  });

  it("does not route an approval when a session hides its pending requests", async () => {
    const request = vi.fn(async () => ({ sessions: [makeSnapshotPayload({ pendingRequestIds: "r-1" })] }));
    const dispatch = createExternalEngineDispatch({
      rpc: { request }, getConnectionState: () => "connected", getMenu: () => null, onError: vi.fn(),
    });
    await expect(dispatch.request("thread.pending.resolve", { threadId: "t-1", requestId: "r-1", resolution: { decision: "approve" } }))
      .rejects.toBeInstanceOf(BridgeRequestError);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("propagates a transport rejection as a BridgeRequestError", async () => {
    const { client } = makeClient({
      request: async () => {
        throw new Error("socket closed");
      },
    });
    await expect(client.listSessions()).rejects.toMatchObject({
      name: "BridgeRequestError",
      message: "socket closed",
    });
  });
});

describe("AgentsBridgeClient.getLegacyAvailability compat fallback", () => {
  it("parses a well-formed pinkie.engines.status payload", async () => {
    const { client, request } = makeClient({
      request: async () => ({ enabled: true, running: false }),
    });
    expect(await client.getLegacyAvailability()).toEqual({ enabled: true, running: false });
    expect(request).toHaveBeenCalledWith("pinkie.engines.status");
  });

  it("omits the optional running field when absent", async () => {
    const { client } = makeClient({ request: async () => ({ enabled: false }) });
    expect(await client.getLegacyAvailability()).toEqual({ enabled: false });
  });

  it("returns null (never throws) when the transport rejects", async () => {
    const { client } = makeClient({
      request: async () => {
        throw new Error("no such method");
      },
    });
    await expect(client.getLegacyAvailability()).resolves.toBeNull();
  });

  it("returns null for a malformed payload", async () => {
    const { client } = makeClient({ request: async () => ({ enabled: "yes" }) });
    expect(await client.getLegacyAvailability()).toBeNull();
  });

  it("is attempted even while disconnected (read-only)", async () => {
    const { client, request } = makeClient({
      state: "disconnected",
      request: async () => ({ enabled: true }),
    });
    expect(await client.getLegacyAvailability()).toEqual({ enabled: true });
    expect(request).toHaveBeenCalled();
  });
});

it("does not dispatch a turn after start acknowledges a different session", async () => {
  const request = vi.fn(async (method: string) => ({
    session: method === "agents.bridge.getSession" ? null : makeSnapshotPayload({ threadId: "other" }),
  }));
  const dispatch = createExternalEngineDispatch({
    rpc: { request },
    getConnectionState: () => "connected",
    getMenu: () => ({ engines: [], selectedEngineId: "claude", selectedModelId: null }),
    onError: vi.fn(),
  });
  await expect(dispatch.request("chat.send", { sessionKey: "t-1", message: "hi", idempotencyKey: "1" }))
    .rejects.toBeInstanceOf(BridgeRequestError);
  expect(request.mock.calls.map(([method]) => method)).toEqual(["agents.bridge.getSession", "agents.bridge.start"]);
});

it("rejects a stop acknowledgement for another thread", async () => {
  const { client } = makeClient({ request: async () => ({ session: makeSnapshotPayload({ threadId: "other", status: "closed" }) }) });
  await expect(client.stop("t-1")).rejects.toBeInstanceOf(BridgeRequestError);
});

it.each([["other", "1"], ["t-1", "2"]])("checks approval acknowledgement %s/%s", async (threadId, requestId) => {
  const { client } = makeClient({ request: async () => ({ resolution: { threadId, requestId, decision: "allow" } }) });
  await expect(client.respondApproval({ threadId: "t-1", requestId: 1 })).rejects.toBeInstanceOf(BridgeRequestError);
});
