import { describe, expect, it, vi } from "vitest";
import { WebSocketServer, type WebSocket as ServerSocket } from "ws";
import { GatewayClient, type GatewaySocket } from "./gateway-client.js";

describe("GatewayClient with a loopback WebSocket", () => {
  it("waits for the matching handshake and preserves an in-flight request across repeated start", async () => {
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const address = server.address();
    if (!address || typeof address === "string") { throw new Error("no loopback port"); }
    let peer: ServerSocket | null = null;
    let connections = 0;
    const frames: Array<{ id: string; method: string }> = [];
    server.on("connection", (socket) => {
      connections += 1;
      peer = socket;
      socket.on("message", (data) => frames.push(JSON.parse(data.toString()) as { id: string; method: string }));
      socket.send(JSON.stringify({ type: "event", event: "connect.challenge", payload: { nonce: "test" } }));
    });
    const client = new GatewayClient({
      socketFactory: { connect: (url) => new WebSocket(url) as unknown as GatewaySocket },
      scheduler: {
        setTimeout: (fn, ms) => setTimeout(fn, ms),
        clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      },
      url: `ws://127.0.0.1:${address.port}`,
    });
    try {
      client.start();
      await vi.waitFor(() => expect(frames.some((frame) => frame.method === "connect")).toBe(true));
      const connectId = frames.find((frame) => frame.method === "connect")!.id;
      peer!.send(JSON.stringify({ type: "res", id: "connect-999", ok: true, payload: { type: "hello-ok", protocol: 4 } }));
      await new Promise<void>((resolve) => { setTimeout(resolve, 20); });
      expect(client.getState()).toBe("connecting");
      peer!.send(JSON.stringify({ type: "res", id: connectId, ok: true, payload: { type: "hello-ok", protocol: 4 } }));
      await vi.waitFor(() => expect(client.getState()).toBe("connected"));
      const response = client.request("sessions.list");
      await vi.waitFor(() => expect(frames.some((frame) => frame.method === "sessions.list")).toBe(true));
      client.start();
      client.start();
      expect(connections).toBe(1);
      const requestId = frames.find((frame) => frame.method === "sessions.list")!.id;
      peer!.send(JSON.stringify({ type: "res", id: requestId, ok: true, payload: { sessions: [] } }));
      await expect(response).resolves.toEqual({ sessions: [] });
    } finally {
      client.dispose();
      for (const socket of server.clients) { socket.terminate(); }
      await new Promise<void>((resolve) => { server.close(() => resolve()); });
    }
  });
});
