import { describe, expect, it, vi } from "vitest";
import { createMemoryStorage } from "../state/workspace-prefs-bridge.js";
import { ComposerLiveWiring } from "./composer-live-wiring.js";
import { createExternalEngineDispatch, describeDispatchError } from "./external-engine-dispatch.js";
import type { EngineMenuState } from "../components/engine-menu/engine-menu-state.js";

const snapshot = (provider: string, overrides = {}) => ({ threadId: "thread", provider, status: "open", providerThreadId: null, activeTurnId: null, pendingRequestIds: [], backgroundJobIds: [], startedAt: 0, closedAt: null, ...overrides });

describe("external engine dispatch", () => {
  for (const name of ["claude", "codex", "antigravity"]) {
    it(`starts, continues, stops and answers approvals for ${name}`, async () => {
      let current: ReturnType<typeof snapshot> | null = null;
      const seen: string[] = [];
      const request = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
        seen.push(method);
        if (method === "agents.bridge.getSession") { return { session: current }; }
        if (method === "agents.bridge.start") { current = snapshot(name); return { session: current }; }
        if (method === "agents.bridge.sendTurn") { expect(params?.input).toBe("hello"); return { result: {} }; }
        if (method === "agents.bridge.stop") { current = snapshot(name, { status: "closed" }); return { session: current }; }
        if (method === "agents.bridge.listSessions") { return { sessions: [snapshot(name, { pendingRequestIds: ["approval"] })] }; }
        if (method === "agents.bridge.respondApproval") { return { resolution: { threadId: "thread", requestId: "approval", decision: params?.decision } }; }
        throw new Error(`unexpected method ${method}`);
      });
      const menu: EngineMenuState = { engines: [], selectedEngineId: name, selectedModelId: "model" };
      const rpc = createExternalEngineDispatch({ rpc: { request }, getConnectionState: () => "connected", getMenu: () => menu, onError: vi.fn() });
      await rpc.request("chat.send", { sessionKey: "thread", message: "hello", idempotencyKey: "one" });
      await rpc.request("chat.send", { sessionKey: "thread", message: "hello", idempotencyKey: "two" });
      expect(seen.filter((method) => method === "agents.bridge.start")).toHaveLength(1);
      expect(seen.filter((method) => method === "agents.bridge.sendTurn")).toHaveLength(2);
      expect(request).toHaveBeenCalledWith("agents.bridge.sendTurn", expect.objectContaining({ model: "model", turnId: "one" }));
      await rpc.request("thread.pending.resolve", { threadId: "thread", requestId: "approval", resolution: { decision: "approve" } });
      await rpc.request("thread.pending.cancel", { threadId: "thread", requestId: "approval" });
      expect(request).toHaveBeenCalledWith("agents.bridge.respondApproval", expect.objectContaining({ decision: "allow" }));
      expect(request).toHaveBeenCalledWith("agents.bridge.respondApproval", expect.objectContaining({ decision: "deny" }));
      await rpc.request("chat.abort", { sessionKey: "thread" });
      expect(seen).toContain("agents.bridge.stop");
      expect(seen).not.toContain("chat.send");
      expect(seen).not.toContain("chat.abort");
    });
  }
  it("leaves built-in sends untouched", async () => {
    const request = vi.fn(async () => ({}));
    const rpc = createExternalEngineDispatch({ rpc: { request }, getConnectionState: () => "connected", getMenu: () => null, onError: vi.fn() });
    await rpc.request("chat.send", { sessionKey: "thread", message: "hello" });
    expect(request).toHaveBeenCalledWith("chat.send", { sessionKey: "thread", message: "hello" });
  });
});

describe("provider error feedback", () => {
  it.each([["quota exhausted", 429], ["not logged in: login required", 401]])("localizes %s", (message, code) => {
    const error = describeDispatchError(new Error(message));
    expect(error.code).toBe(code);
    expect(error.message).toMatch(/[\u4e00-\u9fff]/);
    expect(error.message).not.toContain(message);
  });
});

it.each(["thread.pending.resolve", "thread.pending.cancel"])(
  "routes %s by thread as well as request ID and leaves descendant lookup to the gateway",
  async (method) => {
    const request = vi.fn(async (name: string, params?: Readonly<Record<string, unknown>>) => {
      if (name === "agents.bridge.listSessions") {
        return { sessions: ["other", "target"].map((threadId) =>
          snapshot("codex", { threadId, pendingRequestIds: ["shared"] })) };
      }
      return { resolution: params };
    });
    const rpc = createExternalEngineDispatch({
      rpc: { request }, getConnectionState: () => "connected", getMenu: () => null, onError: vi.fn(),
    });
    const params = { threadId: "target", requestId: "shared",
      ...(method === "thread.pending.resolve" ? { resolution: { decision: "approve" } } : {}) };
    await rpc.request(method, params);
    expect(request).toHaveBeenLastCalledWith("agents.bridge.respondApproval",
      expect.objectContaining({ threadId: "target", requestId: "shared" }));
    for (const input of [{ ...params, threadId: "native" }, { ...params, descendant: true }]) {
      await rpc.request(method, input);
      expect(request).toHaveBeenLastCalledWith(method, input);
    }
  },
);

describe("external attachment handling", () => {
  it.each(["claude", "codex", "antigravity"])("keeps attachments queued instead of sending partial input to %s", async (provider) => {
    const request = vi.fn(async (method: string) => {
      if (method === "agents.bridge.getSession") {
        return { session: snapshot(provider) };
      }
      return { result: {} };
    });
    const onError = vi.fn();
    const rpc = createExternalEngineDispatch({
      rpc: { request },
      getConnectionState: () => "connected",
      getMenu: () => ({ engines: [], selectedEngineId: provider, selectedModelId: null }),
      onError,
    });
    const wiring = new ComposerLiveWiring({
      rpc, storage: createMemoryStorage(), refreshSessions: vi.fn(), onChange: vi.fn(),
    });
    try {
      wiring.syncSessionState({ sessionKey: "thread", streaming: false, connected: true, locked: false });
      wiring.addFiles([{ id: "a", name: "private.txt", size: 4 }]);
      const result = await wiring.submit({ sessionKey: "thread", text: provider === "codex" ? "" : "see file" });
      expect(result.kind).toBe("queued");
      expect(request).not.toHaveBeenCalled();
      expect(wiring.getState().queuedItems[0]).toMatchObject({
        sendState: "failed", attachments: [{ fileName: "private.txt", size: 4 }],
      });
      const feedback = describeDispatchError(onError.mock.calls[0]?.[0]);
      expect(feedback.message).toContain("附件");
      expect(feedback.message).not.toContain("private.txt");
    } finally {
      wiring.dispose();
    }
  });

  it("passes built-in attachments through unchanged", async () => {
    const request = vi.fn(async () => ({}));
    const rpc = createExternalEngineDispatch({
      rpc: { request }, getConnectionState: () => "connected", getMenu: () => null, onError: vi.fn(),
    });
    const params = { sessionKey: "thread", message: "", attachments: [{ fileName: "test.txt", content: "YQ==" }] };
    await rpc.request("chat.send", params);
    expect(request).toHaveBeenCalledExactlyOnceWith("chat.send", params);
  });
});
