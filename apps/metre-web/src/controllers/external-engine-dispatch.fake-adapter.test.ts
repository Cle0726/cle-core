import { describe, expect, it, vi } from "vitest";
import { createExternalEngineDispatch } from "./external-engine-dispatch.js";
import type { EngineMenuState } from "../components/engine-menu/engine-menu-state.js";

const snapshot = (provider: string, overrides = {}) => ({ threadId: "thread", provider, status: "open", providerThreadId: null, activeTurnId: null, pendingRequestIds: [], backgroundJobIds: [], startedAt: 0, closedAt: null, ...overrides });
type Snap = ReturnType<typeof snapshot>;

function fakeGateway(initial: Snap | null = null) {
  let current: Snap | null = initial;
  const calls: Array<{ method: string; params?: Readonly<Record<string, unknown>> }> = [];
  const gates: Array<() => void> = [];
  let holdFirstStart = false;
  const request = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
    calls.push({ method, params });
    if (method === "agents.bridge.getSession") { return { session: current }; }
    if (method === "agents.bridge.start") {
      if (holdFirstStart) {
        holdFirstStart = false;
        await new Promise<void>((resolve) => {
          gates.push(resolve);
        });
      }
      current = snapshot(String(params?.provider));
      return { session: current };
    }
    if (method === "agents.bridge.stop") { current = snapshot(current?.provider ?? "claude", { status: "closed" }); return { session: current }; }
    if (method === "agents.bridge.sendTurn") { return { result: { ok: true } }; }
    throw new Error(`unexpected method ${method}`);
  });
  return { request, calls, gates, hold() { holdFirstStart = true; } };
}
const names = (calls: Array<{ method: string }>) => calls.map((call) => call.method.replace("agents.bridge.", ""));

describe("W4 fake adapter: engine switch, serialization, disconnected", () => {
  it("stops the old engine before starting the new one on engine switch", async () => {
    const gateway = fakeGateway(snapshot("claude"));
    let menu: EngineMenuState = { engines: [], selectedEngineId: "codex", selectedModelId: "m" };
    const rpc = createExternalEngineDispatch({ rpc: { request: gateway.request }, getConnectionState: () => "connected", getMenu: () => menu, onError: vi.fn() });
    await rpc.request("chat.send", { sessionKey: "thread", message: "hi", idempotencyKey: "t1" });
    expect(names(gateway.calls)).toEqual(["getSession", "stop", "start", "sendTurn"]);
    expect(gateway.calls[1]?.params).toEqual(expect.objectContaining({ threadId: "thread", reason: "engine-switch" }));
    expect(gateway.calls[2]?.params).toEqual(expect.objectContaining({ provider: "codex" }));
    menu = { engines: [], selectedEngineId: "antigravity", selectedModelId: "m" };
    await rpc.request("chat.send", { sessionKey: "thread", message: "again", idempotencyKey: "t2" });
    expect(names(gateway.calls).slice(4)).toEqual(["getSession", "stop", "start", "sendTurn"]);
    expect(gateway.calls[6]?.params).toEqual(expect.objectContaining({ provider: "antigravity" }));
  });

  it("serializes rapid sends on the same thread (no parallel start, ordered turns)", async () => {
    const gateway = fakeGateway(null);
    gateway.hold();
    const menu: EngineMenuState = { engines: [], selectedEngineId: "claude", selectedModelId: null };
    const rpc = createExternalEngineDispatch({ rpc: { request: gateway.request }, getConnectionState: () => "connected", getMenu: () => menu, onError: vi.fn() });
    const first = rpc.request("chat.send", { sessionKey: "thread", message: "a", idempotencyKey: "one" });
    const second = rpc.request("chat.send", { sessionKey: "thread", message: "b", idempotencyKey: "two" });
    await vi.waitFor(() => expect(gateway.gates).toHaveLength(1));
    expect(names(gateway.calls)).toEqual(["getSession", "start"]);
    gateway.gates[0]?.();
    await Promise.all([first, second]);
    expect(names(gateway.calls)).toEqual(["getSession", "start", "sendTurn", "getSession", "sendTurn"]);
    const turns = gateway.calls.filter((call) => call.method === "agents.bridge.sendTurn").map((call) => call.params?.turnId);
    expect(turns).toEqual(["one", "two"]);
  });

  it("does not block other threads while one thread is pending", async () => {
    const gateway = fakeGateway(null);
    gateway.hold();
    const menu: EngineMenuState = { engines: [], selectedEngineId: "codex", selectedModelId: null };
    const rpc = createExternalEngineDispatch({ rpc: { request: gateway.request }, getConnectionState: () => "connected", getMenu: () => menu, onError: vi.fn() });
    const slow = rpc.request("chat.send", { sessionKey: "thread", message: "a", idempotencyKey: "one" });
    await vi.waitFor(() => expect(gateway.gates).toHaveLength(1));
    await rpc.request("chat.send", { sessionKey: "other", message: "b", idempotencyKey: "x" });
    expect(gateway.calls.some((call) => call.method === "agents.bridge.sendTurn" && call.params?.turnId === "x")).toBe(true);
    gateway.gates[0]?.();
    await slow;
  });

  it("rejects start/sendTurn explicitly while disconnected, without touching the write transport", async () => {
    const gateway = fakeGateway(null);
    const onError = vi.fn();
    const menu: EngineMenuState = { engines: [], selectedEngineId: "claude", selectedModelId: null };
    for (const state of ["disconnected", "connecting", "reconnecting"] as const) {
      const rpc = createExternalEngineDispatch({ rpc: { request: gateway.request }, getConnectionState: () => state, getMenu: () => menu, onError });
      await expect(rpc.request("chat.send", { sessionKey: "thread", message: "hi", idempotencyKey: "d" })).rejects.toMatchObject({ name: "BridgeRequestError", code: "DISCONNECTED", message: expect.stringMatching(/[\u4e00-\u9fff]/) });
    }
    expect(onError).toHaveBeenCalledTimes(3);
    expect(gateway.calls.some((call) => ["start", "sendTurn", "stop"].some((name) => call.method === `agents.bridge.${name}`))).toBe(false);
    expect(gateway.calls.some((call) => call.method === "chat.send")).toBe(false);
  });

  it("rejects sendTurn on an already-open session when disconnected", async () => {
    const gateway = fakeGateway(snapshot("claude"));
    const menu: EngineMenuState = { engines: [], selectedEngineId: "claude", selectedModelId: null };
    const rpc = createExternalEngineDispatch({ rpc: { request: gateway.request }, getConnectionState: () => "disconnected", getMenu: () => menu, onError: vi.fn() });
    await expect(rpc.request("chat.send", { sessionKey: "thread", message: "hi", idempotencyKey: "d" })).rejects.toMatchObject({ code: "DISCONNECTED" });
    expect(names(gateway.calls)).not.toContain("sendTurn");
  });
});
