import { describe, expect, it, vi } from "vitest";
import {
  GatewayClient,
  GatewayConnectionError,
  isGatewayConnectionError,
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

function createManualPorts(sockets: GatewaySocket[]) {
  const delays: number[] = [];
  const timers = new Map<number, () => void>();
  let nextHandle = 1;
  const scheduler: Scheduler = {
    setTimeout(fn: () => void, delay: number) {
      const handle = nextHandle++;
      timers.set(handle, fn);
      delays.push(delay);
      return handle;
    },
    clearTimeout(handle: unknown) {
      timers.delete(handle as number);
    },
  };
  let connectCount = 0;
  const factory: GatewaySocketFactory = {
    connect: vi.fn(() => {
      const socket = sockets[connectCount] ?? sockets.at(-1);
      if (!socket) {
        throw new Error("test ran out of fake sockets");
      }
      connectCount += 1;
      return socket;
    }),
  };
  return {
    ports: { socketFactory: factory, scheduler, url: "ws://localhost/ws" },
    delays,
    connectCount: () => connectCount,
    activeTimerCount: () => timers.size,
    fireLatestTimer: () => {
      const handle = [...timers.keys()].at(-1);
      const fn = handle === undefined ? undefined : timers.get(handle);
      if (handle !== undefined) {
        timers.delete(handle);
      }
      fn?.();
    },
  };
}

describe("GatewayClient handshake", () => {
  it("ignores unsolicited and mismatched connect responses until the current handshake succeeds", async () => {
    const socket = fakeSocket();
    const { ports } = createPorts(socket);
    const client = new GatewayClient(ports);
    client.start();
    client.handleFrame({ type: "res", id: "connect-1", ok: true, payload: { type: "hello-ok", protocol: 4 } });
    expect(client.getState()).toBe("connecting");
    await expect(client.request("sessions.list")).rejects.toBeInstanceOf(GatewayConnectionError);
    client.handleFrame({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } });
    client.handleFrame({ type: "res", id: "connect-999", ok: true, payload: { type: "hello-ok", protocol: 4 } });
    expect(client.getState()).toBe("connecting");
    client.handleFrame({ type: "res", id: "connect-1", ok: true, payload: { type: "hello-ok", protocol: 4 } });
    expect(client.getState()).toBe("connected");
    client.handleFrame({ type: "res", id: "connect-999", ok: false, error: { message: "late" } });
    expect(socket.closed).toBe(false);
    expect(client.getState()).toBe("connected");
  });

  it.each([
    null,
    { type: "wrong", protocol: 4 },
    { type: "hello-ok", protocol: 3 },
  ])("does not mark an invalid hello payload connected: %s", (payload) => {
    const socket = fakeSocket();
    const { ports } = createPorts(socket);
    const client = new GatewayClient(ports);
    client.start();
    client.handleFrame({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } });
    client.handleFrame({ type: "res", id: "connect-1", ok: true, payload });
    expect(socket.closed).toBe(true);
    expect(client.getState()).not.toBe("connected");
    expect(client.getHello()).toBeNull();
  });

  it("ignores malformed response IDs", () => {
    const socket = fakeSocket();
    const { ports } = createPorts(socket);
    const client = new GatewayClient(ports);
    client.start();
    expect(() => client.handleFrame({ type: "res", ok: true, id: null })).not.toThrow();
    expect(client.getState()).toBe("connecting");
  });

  it("waits for connect.challenge before sending the connect request", () => {
    const socket = fakeSocket();
    const { ports } = createPorts(socket);
    const client = new GatewayClient(ports);
    client.start();
    socket.fire("open");
    expect(socket.sent).toHaveLength(0);
    client.handleFrame({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } });
    expect(socket.sent).toHaveLength(1);
    const frame = JSON.parse(socket.sent[0] ?? "{}") as {
      method: string;
      params: { client: { platform: string } };
    };
    expect(frame.method).toBe("connect");
    expect(frame.params.client.platform).toBe("web");
    expect(Object.hasOwn(frame.params, "nonce")).toBe(false);
    expect(client.getChallengeNonce()).toBe("abc");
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

  it("rejects requests until hello-ok arrives, then accepts them", async () => {
    const socket = fakeSocket();
    const { ports } = createPorts(socket);
    const client = new GatewayClient(ports);
    client.start();
    socket.fire("open");
    client.handleFrame({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } });

    // The connect request is in flight but no fake hello was installed.
    expect(client.getHello()).toBeNull();
    await expect(client.request("sessions.list", {})).rejects.toThrow("gateway not connected");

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

  it("tags connection-loss rejections: not-connected before sending, disconnected in flight", async () => {
    const socket = fakeSocket();
    const { ports } = createPorts(socket);
    const client = new GatewayClient(ports);
    client.start();

    const early = await client.request("chat.send", {}).catch((error: unknown) => error);
    expect(isGatewayConnectionError(early)).toBe(true);
    expect(early).toMatchObject({ code: "not-connected", message: "gateway not connected" });

    socket.fire("open");
    client.handleFrame({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } });
    client.handleFrame({
      type: "res",
      id: "connect-1",
      ok: true,
      payload: { type: "hello-ok", protocol: 4 },
    });
    const inFlight = client.request("chat.send", {}).catch((error: unknown) => error);
    socket.fire("close");
    const lost = await inFlight;
    expect(lost).toBeInstanceOf(GatewayConnectionError);
    expect(lost).toMatchObject({ code: "disconnected", message: "gateway disconnected" });
    expect(client.getState()).toBe("reconnecting");
  });

  it("closes the socket on connect rejection without going online or resetting backoff", () => {
    const socket = fakeSocket();
    const { ports } = createPorts(socket);
    const client = new GatewayClient({
      ...ports,
      reconnectBaseDelayMs: 100,
      reconnectMaxDelayMs: 1000,
    });
    const states: string[] = [];
    client.onState((state) => states.push(state));
    client.start();
    socket.fire("open");
    client.handleFrame({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } });
    client.handleFrame({
      type: "res",
      id: "connect-1",
      ok: false,
      error: { code: "unauthorized", message: "nope" },
    });

    expect(socket.closed).toBe(true);
    expect(client.getHello()).toBeNull();
    expect(client.getState()).not.toBe("connected");
    expect(states).not.toContain("connected");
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
  it("honors a stop from the connecting callback before opening a socket", () => {
    const { ports, connectCount, activeTimerCount } = createManualPorts([fakeSocket()]);
    const client = new GatewayClient(ports);
    client.onState((state) => {
      if (state === "connecting") {
        client.stop();
      }
    });

    client.start();
    expect(client.getState()).toBe("disconnected");
    expect(connectCount()).toBe(0);
    expect(activeTimerCount()).toBe(0);
  });

  it("does not schedule a retry after disposal from the reconnecting callback", () => {
    const first = fakeSocket();
    const { ports, activeTimerCount } = createManualPorts([first]);
    const client = new GatewayClient(ports);
    client.onState((state) => {
      if (state === "reconnecting") {
        client.dispose();
      }
    });

    client.start();
    first.fire("close");
    expect(client.getState()).toBe("disconnected");
    expect(activeTimerCount()).toBe(0);
  });

  it("keeps only the new socket timeout when a reconnecting listener retries immediately", () => {
    const first = fakeSocket();
    const { ports, connectCount, activeTimerCount } = createManualPorts([first, fakeSocket()]);
    const client = new GatewayClient(ports);
    client.onState((state) => {
      if (state === "reconnecting") {
        client.start();
      }
    });

    client.start();
    first.fire("close");
    expect(connectCount()).toBe(2);
    expect(activeTimerCount()).toBe(1);
  });

  it("keeps the in-progress connection when start is called twice", () => {
    const first = fakeSocket();
    const second = fakeSocket();
    const { ports, connectCount } = createManualPorts([first, second]);
    const client = new GatewayClient(ports);
    client.start();
    client.start();
    expect(connectCount()).toBe(1);
    first.fire("open");
    first.fire("message", { data: JSON.stringify({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } }) });
    first.fire("message", { data: JSON.stringify({ type: "res", id: "connect-1", ok: true, payload: { type: "hello-ok", protocol: 4 } }) });
    expect(client.getState()).toBe("connected");
  });

  it("keeps an in-flight request and connection when start is called while connected", async () => {
    const first = fakeSocket();
    const second = fakeSocket();
    const { ports, connectCount } = createManualPorts([first, second]);
    const client = new GatewayClient(ports);
    client.start();
    first.fire("message", { data: JSON.stringify({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } }) });
    first.fire("message", { data: JSON.stringify({ type: "res", id: "connect-1", ok: true, payload: { type: "hello-ok", protocol: 4 } }) });
    const response = client.request("sessions.list", {});
    const requestId = (JSON.parse(first.sent.at(-1)!) as { id: string }).id;
    client.start();
    expect(connectCount()).toBe(1);
    first.fire("message", { data: JSON.stringify({ type: "res", id: requestId, ok: true, payload: { sessions: [] } }) });
    await expect(response).resolves.toEqual({ sessions: [] });
    expect(client.getState()).toBe("connected");
  });

  it("manual start during the reconnect delay retries immediately without a duplicate timer", () => {
    const first = fakeSocket();
    const second = fakeSocket();
    const { ports, connectCount, fireLatestTimer } = createManualPorts([first, second]);
    const client = new GatewayClient(ports);
    client.start();
    first.fire("close");
    expect(client.getState()).toBe("reconnecting");
    client.start();
    expect(connectCount()).toBe(2);
    second.fire("message", { data: JSON.stringify({ type: "event", event: "connect.challenge", payload: { nonce: "new" } }) });
    second.fire("message", { data: JSON.stringify({ type: "res", id: "connect-1", ok: true, payload: { type: "hello-ok", protocol: 4 } }) });
    fireLatestTimer();
    expect(connectCount()).toBe(2);
    expect(client.getState()).toBe("connected");
  });

  it("can start a fresh connection after an intentional stop", () => {
    const first = fakeSocket();
    const second = fakeSocket();
    const { ports, connectCount } = createManualPorts([first, second]);
    const client = new GatewayClient(ports);
    client.start();
    client.stop();
    expect(first.closed).toBe(true);
    client.start();
    expect(connectCount()).toBe(2);
    expect(client.getState()).toBe("connecting");
  });

  it("backs off exponentially across actual reconnect attempts", () => {
    const first = fakeSocket();
    const second = fakeSocket();
    const { ports, delays, fireLatestTimer, connectCount } = createManualPorts([first, second]);
    const client = new GatewayClient({
      ...ports,
      reconnectBaseDelayMs: 100,
      reconnectMaxDelayMs: 1000,
    });
    const reconnectDelays = () => delays.filter((delay) => delay < 1000);
    client.start();
    first.fire("close");
    expect(reconnectDelays().at(-1)).toBe(100);

    // Let the first scheduled reconnect actually run, then disconnect again.
    fireLatestTimer();
    expect(connectCount()).toBe(2);
    second.fire("close");
    expect(reconnectDelays()).toEqual([100, 200]);
  });

  it("schedules one reconnect when error and close both fire on the same socket", () => {
    const socket = fakeSocket();
    const { ports, delays } = createPorts(socket);
    const client = new GatewayClient({
      ...ports,
      reconnectBaseDelayMs: 100,
      reconnectMaxDelayMs: 1000,
    });
    client.start();
    socket.fire("error");
    socket.fire("close");
    expect(delays.filter((delay) => delay < 1000)).toEqual([100]);
  });

  it("closes the old socket on error before retrying the connection", async () => {
    const first = fakeSocket();
    const second = fakeSocket();
    const { ports, connectCount } = createManualPorts([first, second]);
    const client = new GatewayClient(ports);
    client.start();
    first.fire("message", { data: JSON.stringify({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } }) });
    first.fire("message", { data: JSON.stringify({ type: "res", id: "connect-1", ok: true, payload: { type: "hello-ok", protocol: 4 } }) });
    const pending = client.request("sessions.list").catch((error: unknown) => error);
    first.fire("error");
    expect(first.closed).toBe(true);
    expect(await pending).toMatchObject({ code: "disconnected" });
    client.start();
    expect(connectCount()).toBe(2);
    first.fire("close");
    expect(connectCount()).toBe(2);
    expect(client.getState()).toBe("reconnecting");
  });

  it("reconnects immediately when sending the handshake throws", () => {
    const socket = fakeSocket();
    const { ports, activeTimerCount } = createManualPorts([socket]);
    const client = new GatewayClient(ports);
    client.start();
    socket.send = () => { throw new Error("closed during handshake"); };
    expect(() => client.handleFrame({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } })).not.toThrow();
    expect(socket.closed).toBe(true);
    expect(client.getState()).toBe("reconnecting");
    expect(activeTimerCount()).toBe(1);
  });

  it("treats a synchronous socket send failure as a disconnect and clears the request", async () => {
    const socket = fakeSocket();
    const { ports, activeTimerCount } = createManualPorts([socket]);
    const client = new GatewayClient(ports);
    client.start();
    socket.fire("message", { data: JSON.stringify({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } }) });
    socket.fire("message", { data: JSON.stringify({ type: "res", id: "connect-1", ok: true, payload: { type: "hello-ok", protocol: 4 } }) });
    socket.send = () => { throw new Error("socket closed during send"); };
    const error = await client.request("chat.send", {}).catch((value: unknown) => value);
    expect(error).toMatchObject({ name: "GatewayConnectionError", code: "disconnected" });
    expect(socket.closed).toBe(true);
    expect(client.getState()).toBe("reconnecting");
    expect(activeTimerCount()).toBe(1);
  });

  it("does not reconnect when request parameters cannot be serialized", async () => {
    const socket = fakeSocket();
    const { ports, activeTimerCount } = createManualPorts([socket]);
    const client = new GatewayClient(ports);
    client.start();
    socket.fire("message", { data: JSON.stringify({ type: "event", event: "connect.challenge", payload: { nonce: "abc" } }) });
    socket.fire("message", { data: JSON.stringify({ type: "res", id: "connect-1", ok: true, payload: { type: "hello-ok", protocol: 4 } }) });
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    await expect(client.request("chat.send", circular)).rejects.toBeInstanceOf(TypeError);
    expect(socket.closed).toBe(false);
    expect(client.getState()).toBe("connected");
    expect(activeTimerCount()).toBe(0);
    const next = client.request("sessions.list");
    const requestId = (JSON.parse(socket.sent.at(-1)!) as { id: string }).id;
    socket.fire("message", { data: JSON.stringify({ type: "res", id: requestId, ok: true, payload: [] }) });
    await expect(next).resolves.toEqual([]);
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
