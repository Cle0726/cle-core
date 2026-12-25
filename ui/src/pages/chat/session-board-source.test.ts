import { describe, expect, it, vi } from "vitest";
import {
  createSessionBoardGatewayRequest,
  createSessionBoardSource,
  type SessionBoardClient,
} from "./session-board-source.ts";

describe("session board gateway request adapter", () => {
  it("forwards method and params unchanged when no timeout is given", async () => {
    const request = vi.fn(async () => ({ ok: true }));
    const gwRequest = createSessionBoardGatewayRequest({ request });
    const result = await gwRequest("sessions.list", { take: 200 });
    expect(request).toHaveBeenCalledWith("sessions.list", { take: 200 });
    expect(result).toEqual({ ok: true });
  });

  it("sends only schema-approved params to the strict sessions.usage validator", async () => {
    const request = vi.fn(async (_method: string, params: unknown) => {
      if (Object.keys(params as object).some((key) => key !== "key")) {
        throw new Error("invalid sessions.usage params: additional properties");
      }
      return { cost: 1.23 };
    });
    const gwRequest = createSessionBoardGatewayRequest({ request });
    await expect(gwRequest("sessions.usage", { key: "agent:main:main" }, 15000)).resolves.toEqual({
      cost: 1.23,
    });
    expect(request).toHaveBeenCalledWith("sessions.usage", {
      key: "agent:main:main",
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]).toHaveLength(2);
  });

  it("does not create a params object solely for a local timeout", async () => {
    const request = vi.fn(async () => null);
    const gwRequest = createSessionBoardGatewayRequest({ request });
    await gwRequest("exec.approval.list", undefined, 5000);
    expect(request).toHaveBeenCalledWith("exec.approval.list", undefined);
  });

  it("bounds a slow request locally and clears the timer on resolution or rejection", async () => {
    vi.useFakeTimers();
    try {
      const request = vi.fn<SessionBoardClient["request"]>();
      request.mockResolvedValueOnce({ cost: 1 });
      request.mockRejectedValueOnce(new Error("gateway rejected"));
      request.mockImplementationOnce(() => new Promise(() => {}));
      const gwRequest = createSessionBoardGatewayRequest({ request });
      await expect(gwRequest("sessions.usage", { key: "one" }, 15000)).resolves.toEqual({
        cost: 1,
      });
      expect(vi.getTimerCount()).toBe(0);
      await expect(gwRequest("sessions.usage", { key: "two" }, 15000)).rejects.toThrow(
        "gateway rejected",
      );
      expect(vi.getTimerCount()).toBe(0);
      const stalled = expect(gwRequest("sessions.usage", { key: "three" }, 15000)).rejects.toThrow(
        /timeout/i,
      );
      await vi.advanceTimersByTimeAsync(15000);
      await stalled;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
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
