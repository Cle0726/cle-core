import { describe, expect, it, vi } from "vitest";
import {
  GatewayClient,
  type GatewaySocket,
  type GatewaySocketFactory,
  type Scheduler,
} from "./gateway-client.ts";

type FakeSocket = GatewaySocket & {
  sent: string[];
  closed: boolean;
  readyState: number;
  fire(type: string, event?: { data?: unknown }): void;
};

function fakeSocket(): FakeSocket {
  const listeners = new Map<string, Array<(event?: { data?: unknown }) => void>>();
  return {
    readyState: 1,
    sent: [],
    closed: false,
    addEventListener(type: string, listener: (event?: { data?: unknown }) => void) {
      const list = listeners.get(type) ?? [];
      list.push(listener);
      listeners.set(type, list);
    },
    fire(type: string, event?: { data?: unknown }) {
      for (const listener of listeners.get(type) ?? []) {
        listener(event);
      }
    },
    send(data: string) {
      this.sent.push(data);
    },
    close() {
      this.closed = true;
      this.readyState = 3;
    },
  };
}

function createPorts(socket: GatewaySocket) {
  const delays: number[] = [];
  const scheduler: Scheduler = {
    setTimeout: vi.fn((_fn: () => void, delay: number) => {
      delays.push(delay);
      return delays.length;
    }),
    clearTimeout: vi.fn(),
  };
  const factory: GatewaySocketFactory = { connect: vi.fn(() => socket) };
  return {
    ports: { socketFactory: factory, scheduler, url: "ws://localhost/ws" },
    delays,
    factory,
  };
}

describe("GatewayClient handshake", () => {
  it("waits for connect.challenge before sending the connect request", () => {
    const socket = fakeSocket();
    const { ports } = createPorts(socket);
    const client = new GatewayClient(ports);
    client.start();
    socket.fire("open");
    expect(socket.sent).toHaveLength(0);
    client.handleFrame({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } });
    expect(socket.sent).toHaveLength(1);
    const frame = JSON.parse(socket.sent[0] ?? "{}") as { method: string; params: { nonce: string } };
    expect(frame.method).toBe("connect");
    expect(frame.params.nonce).toBe("abc");
  });

  it("requests only the operator.read scope on handshake", () => {
    const socket = fakeSocket();
    const { ports } = createPorts(socket);
    const client = new GatewayClient(ports);
    client.start();
    socket.fire("open");
    client.handleFrame({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } });
    const frame = JSON.parse(socket.sent[0] ?? "{}") as { params: { scopes: string[] } };
    expect(frame.params.scopes).toEqual(["operator.read"]);
  });

  it("marks connected only after a successful connect response", () => {
    const socket = fakeSocket();
    const { ports } = createPorts(socket);
    const client = new GatewayClient(ports);
    const states: string[] = [];
    client.onState((state) => states.push(state));
    client.start();
    socket.fire("open");
    client.handleFrame({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } });
    expect(client.getState()).toBe("connecting");
    client.handleFrame({
      type: "res",
      id: "connect-1",
      ok: true,
      payload: { type: "hello-ok", protocol: 4 },
    });
    expect(client.getState()).toBe("connected");
    expect(states).toContain("connected");
  });
});

describe("GatewayClient request correlation", () => {
  it("resolves a pending request by frame id", async () => {
    const socket = fakeSocket();
    const { ports } = createPorts(socket);
    const client = new GatewayClient(ports);
    client.start();
    socket.fire("open");
    client.handleFrame({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } });
    client.handleFrame({
      type: "res",
      id: "connect-1",
      ok: true,
      payload: { type: "hello-ok", protocol: 4 },
    });
    const promise = client.request("sessions.list", {});
    const req = JSON.parse(socket.sent.at(-1) ?? "{}") as { id: string };
    client.handleFrame({ type: "res", id: req.id, ok: true, payload: { sessions: [] } });
    await expect(promise).resolves.toEqual({ sessions: [] });
  });
});

describe("GatewayClient reconnect", () => {
  it("backs off exponentially on socket close", () => {
    const socket = fakeSocket();
    const { ports, delays } = createPorts(socket);
    const client = new GatewayClient({
      ...ports,
      reconnectBaseDelayMs: 100,
      reconnectMaxDelayMs: 1000,
    });
    client.start();
    socket.fire("close");
    socket.fire("close");
    expect(delays).toContain(100);
    expect(delays).toContain(200);
  });
});

describe("GatewayClient events", () => {
  it("feeds thread.event envelopes to thread listeners", () => {
    const socket = fakeSocket();
    const { ports } = createPorts(socket);
    const client = new GatewayClient(ports);
    const seen: number[] = [];
    client.onThreadEvent((envelope) => seen.push(envelope.sequence));
    client.handleFrame({
      type: "event",
      event: "thread.event",
      payload: { sequence: 7, threadId: "t1", kind: "message.updated" },
    });
    expect(seen).toEqual([7]);
  });
});
