// Realtime transcription websocket tests cover queue bounds, close handling, and reconnect behavior.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type WebSocket from "ws";
import { WebSocketServer } from "ws";
import { createRealtimeTranscriptionWebSocketSession } from "./websocket-session.js";

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  vi.useRealTimers();
  await cleanup?.();
  cleanup = undefined;
});

async function createServerWithHooks(params?: {
  onConnection?: (ws: WebSocket, index: number) => void;
  onBinary?: (payload: Buffer, index: number) => void;
}) {
  const server = createServer();
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<WebSocket>();
  let connections = 0;

  server.on("upgrade", (request, socket, head) => {
    wss.handleUpgrade(request, socket, head, (ws) => {
      const index = connections++;
      clients.add(ws);
      ws.on("close", () => clients.delete(ws));
      ws.on("message", (data, isBinary) => {
        if (!isBinary) {
          return;
        }
        const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        params?.onBinary?.(buffer, index);
      });
      params?.onConnection?.(ws, index);
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  cleanup = async () => {
    for (const ws of clients) {
      ws.terminate();
    }
    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  };
  const port = (server.address() as AddressInfo).port;
  return { url: `ws://127.0.0.1:${port}`, connectionCount: () => connections };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

describe("createRealtimeTranscriptionWebSocketSession lifecycle", () => {
  it("drops the oldest queued audio when the queue exceeds maxQueuedBytes", async () => {
    const frames: string[] = [];
    const done = deferred();
    const server = await createServerWithHooks({
      onBinary: (payload) => {
        frames.push(payload.toString());
        if (frames.length === 2) {
          done.resolve();
        }
      },
    });
    const session = createRealtimeTranscriptionWebSocketSession({
      providerId: "test",
      callbacks: {},
      url: server.url,
      readyOnOpen: true,
      maxQueuedBytes: 8,
      sendAudio: (audio, transport) => {
        transport.sendBinary(audio);
      },
    });

    session.sendAudio(Buffer.from("aaaa"));
    session.sendAudio(Buffer.from("bbbb"));
    session.sendAudio(Buffer.from("cccc"));
    await session.connect();
    await done.promise;

    expect(frames).toEqual(["bbbb", "cccc"]);
    session.close();
  });

  it("ignores empty audio buffers", async () => {
    const frames: string[] = [];
    const done = deferred();
    const server = await createServerWithHooks({
      onBinary: (payload) => {
        frames.push(payload.toString());
        done.resolve();
      },
    });
    const session = createRealtimeTranscriptionWebSocketSession({
      providerId: "test",
      callbacks: {},
      url: server.url,
      readyOnOpen: true,
      sendAudio: (audio, transport) => {
        transport.sendBinary(audio);
      },
    });

    session.sendAudio(Buffer.alloc(0));
    await session.connect();
    session.sendAudio(Buffer.alloc(0));
    session.sendAudio(Buffer.from("real"));
    await done.promise;

    expect(frames).toEqual(["real"]);
    session.close();
  });

  it("clears queued audio and ignores new audio after close", async () => {
    const frames: string[] = [];
    const server = await createServerWithHooks({
      onBinary: (payload) => frames.push(payload.toString()),
    });
    const session = createRealtimeTranscriptionWebSocketSession({
      providerId: "test",
      callbacks: {},
      url: server.url,
      readyOnOpen: true,
      sendAudio: (audio, transport) => {
        transport.sendBinary(audio);
      },
    });

    session.sendAudio(Buffer.from("queued"));
    session.close();
    session.sendAudio(Buffer.from("late"));
    expect(session.isConnected()).toBe(false);

    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(frames).toEqual([]);
  });

  it("invokes onClose with the transport and reports isConnected=false after close", async () => {
    const server = await createServerWithHooks();
    const onClose = vi.fn();
    const session = createRealtimeTranscriptionWebSocketSession({
      providerId: "test",
      callbacks: {},
      url: server.url,
      readyOnOpen: true,
      closeTimeoutMs: 50,
      onClose,
      sendAudio: () => {},
    });

    await session.connect();
    expect(session.isConnected()).toBe(true);
    session.close();

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ sendBinary: expect.any(Function), sendJson: expect.any(Function) }),
    );
    expect(session.isConnected()).toBe(false);
  });

  it("routes onClose failures to the error callback without throwing", async () => {
    const server = await createServerWithHooks();
    const onError = vi.fn();
    const session = createRealtimeTranscriptionWebSocketSession({
      providerId: "test",
      callbacks: { onError },
      url: server.url,
      readyOnOpen: true,
      closeTimeoutMs: 50,
      onClose: () => {
        throw new Error("close hook failed");
      },
      sendAudio: () => {},
    });

    await session.connect();
    expect(() => session.close()).not.toThrow();
    expect(onError).toHaveBeenCalledTimes(1);
    const closeError = onError.mock.calls[0]?.[0];
    expect(closeError).toBeInstanceOf(Error);
    expect(closeError).toMatchObject({ message: "close hook failed" });
  });

  it("reconnects after the server drops an established connection", async () => {
    const reopened = deferred();
    const onOpen = vi.fn(() => {
      if (onOpen.mock.calls.length === 2) {
        reopened.resolve();
      }
    });
    const server = await createServerWithHooks({
      onConnection: (ws, index) => {
        if (index === 0) {
          setTimeout(() => ws.close(1012, "restart"), 20);
        }
      },
    });
    const session = createRealtimeTranscriptionWebSocketSession({
      providerId: "test",
      callbacks: {},
      url: server.url,
      readyOnOpen: true,
      reconnectDelayMs: 10,
      onOpen,
      sendAudio: () => {},
    });

    await session.connect();
    await reopened.promise;

    expect(server.connectionCount()).toBe(2);
    expect(onOpen).toHaveBeenCalledTimes(2);
    session.close();
  });

  it("does not reconnect after an explicit close", async () => {
    const server = await createServerWithHooks();
    const session = createRealtimeTranscriptionWebSocketSession({
      providerId: "test",
      callbacks: {},
      url: server.url,
      readyOnOpen: true,
      reconnectDelayMs: 10,
      closeTimeoutMs: 50,
      sendAudio: () => {},
    });

    await session.connect();
    session.close();
    await new Promise((resolve) => {
      setTimeout(resolve, 150);
    });

    expect(server.connectionCount()).toBe(1);
  });

  it("reports the reconnect limit message once attempts are exhausted", async () => {
    const limitReached = deferred();
    const errors: Error[] = [];
    const server = await createServerWithHooks({
      onConnection: (ws, index) => {
        if (index === 0) {
          setTimeout(() => ws.close(1012, "restart"), 20);
        }
      },
    });
    const session = createRealtimeTranscriptionWebSocketSession({
      providerId: "test",
      callbacks: {
        onError: (error) => {
          errors.push(error);
          if (error.message === "custom reconnect limit") {
            limitReached.resolve();
          }
        },
      },
      url: server.url,
      readyOnOpen: true,
      maxReconnectAttempts: 0,
      reconnectLimitMessage: "custom reconnect limit",
      sendAudio: () => {},
    });

    await session.connect();
    await limitReached.promise;

    expect(errors.map((error) => error.message)).toEqual(["custom reconnect limit"]);
    expect(server.connectionCount()).toBe(1);
    session.close();
  });
});
