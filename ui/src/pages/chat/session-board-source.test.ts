import { describe, expect, it, vi } from "vitest";
import {
  createSessionBoardGatewayRequest,
  createSessionBoardSource,
} from "./session-board-source.ts";

describe("session board gateway request adapter", () => {
  it("forwards method and params unchanged when no timeout is given", async () => {
    const request = vi.fn(async () => ({ ok: true }));
    const gwRequest = createSessionBoardGatewayRequest({ request });
    const result = await gwRequest("sessions.list", { take: 200 });
    expect(request).toHaveBeenCalledWith("sessions.list", { take: 200 });
    expect(result).toEqual({ ok: true });
  });

  it("folds timeoutMs into the params object instead of passing it positionally", async () => {
    const request = vi.fn(async () => ({ cost: 1.23 }));
    const gwRequest = createSessionBoardGatewayRequest({ request });
    await gwRequest("sessions.usage", { key: "agent:main:main" }, 15000);
    expect(request).toHaveBeenCalledWith("sessions.usage", {
      key: "agent:main:main",
      timeoutMs: 15000,
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]).toHaveLength(2);
  });

  it("folds timeoutMs into an empty object when params is omitted", async () => {
    const request = vi.fn(async () => null);
    const gwRequest = createSessionBoardGatewayRequest({ request });
    await gwRequest("exec.approval.list", undefined, 5000);
    expect(request).toHaveBeenCalledWith("exec.approval.list", { timeoutMs: 5000 });
  });
});

describe("createSessionBoardSource", () => {
  it("builds a session board that issues real client requests through the adapter", async () => {
    const request = vi.fn(async (method: string) =>
      method === "sessions.list" ? { sessions: [] } : {},
    );
    const source = createSessionBoardSource({
      client: { request },
      target: new EventTarget(),
    });
    await source.start();
    expect(request).toHaveBeenCalledWith("sessions.list", expect.objectContaining({}));
    source.dispose();
  });

  it("does not assign any window.Pinkie global as a side effect", () => {
    const request = vi.fn(async () => ({}));
    const before = (globalThis as { Pinkie?: unknown }).Pinkie;
    const source = createSessionBoardSource({ client: { request } });
    expect((globalThis as { Pinkie?: unknown }).Pinkie).toBe(before);
    source.dispose();
  });

  it("routes open(key) through the provided native bridge", () => {
    const request = vi.fn(async () => ({}));
    const openSession = vi.fn(() => "opened");
    const source = createSessionBoardSource({
      client: { request },
      nativeBridge: { openSession },
    });
    const result = source.open("agent:main:main");
    expect(openSession).toHaveBeenCalledWith("agent:main:main");
    expect(result).toBe("opened");
    source.dispose();
  });
});
