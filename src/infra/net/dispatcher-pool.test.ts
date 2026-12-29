import http from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { acquirePooledDispatcher, closePooledDispatchers } from "./dispatcher-pool.js";
import { fetchWithSsrFGuard } from "./fetch-guard.js";

const cleanups: Array<() => Promise<unknown>> = [];

async function serve(handler: http.RequestListener, { keepAliveTimeout = 60_000 } = {}) {
  const sockets: Socket[] = [];
  const server = http.createServer(handler);
  server.keepAliveTimeout = keepAliveTimeout;
  server.on("connection", (socket) => sockets.push(socket));
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  cleanups.push(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const get = (path = "", extra = {}) =>
    fetchWithSsrFGuard({
      url: url + path,
      keepConnection: true,
      policy: { allowPrivateNetwork: true },
      ...extra,
    });
  return { sockets, get };
}

async function read(result: Awaited<ReturnType<typeof fetchWithSsrFGuard>>) {
  const text = await result.response.text();
  await result.release();
  return text;
}

describe("kept model connections", () => {
  afterEach(async () => {
    closePooledDispatchers();
    await Promise.all(cleanups.splice(0).map((run) => run()));
  });

  it("uses one connection for one reply after another", async () => {
    const { sockets, get } = await serve((_req, res) => {
      res.write("a");
      setTimeout(() => res.end("b"), 5);
    });
    for (let i = 0; i < 4; i += 1) {
      expect(await read(await get())).toBe("ab");
      // The socket becomes free again on the next turn of the event loop.
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
    }
    expect(sockets).toHaveLength(1);
  });

  it("still opens a connection per request when not asked to keep it", async () => {
    const { sockets, get } = await serve((_req, res) => res.end("ok"));
    await read(await get("", { keepConnection: false }));
    await read(await get("", { keepConnection: false }));
    expect(sockets).toHaveLength(2);
  });

  it("closes the connection of a reply nobody finished reading, and leaves others alone", async () => {
    const { sockets, get } = await serve((req, res) => {
      res.write("first");
      if (req.url === "/finish") {
        setTimeout(() => res.end(" last"), 60);
      }
    });
    const stopped = await get("endless");
    const running = await get("finish");
    await stopped.release();
    await vi.waitFor(() => expect(sockets[0]?.destroyed).toBe(true));
    expect(await read(running)).toBe("first last");
    expect(sockets[1]?.destroyed).toBe(false);
  });

  it("goes on with a new connection after the server hung up", async () => {
    const { sockets, get } = await serve((_req, res) => res.end("ok"));
    await read(await get());
    sockets[0]?.destroy();
    await vi.waitFor(async () => expect(await read(await get())).toBe("ok"));
    expect(sockets).toHaveLength(2);
  });

  it("does not outlive the time the server says it keeps an idle connection", async () => {
    // Node sends `Keep-Alive: timeout=2`; undici stops using the socket one second earlier.
    const { sockets, get } = await serve((_req, res) => res.end("ok"), { keepAliveTimeout: 2000 });
    await read(await get());
    await new Promise((resolve) => {
      setTimeout(resolve, 1300);
    });
    expect(await read(await get())).toBe("ok");
    expect(sockets).toHaveLength(2);
  });

  it("keeps blocking private addresses even while a connection is open", async () => {
    const { get } = await serve((_req, res) => res.end("ok"));
    await read(await get());
    await expect(get("", { policy: undefined })).rejects.toThrow(/blocked|private/i);
  });

  it("drops a failed dispatcher once its last user is done", () => {
    const create = () => ({ close: vi.fn(async () => {}) }) as never;
    const first = acquirePooledDispatcher("k", create);
    const second = acquirePooledDispatcher("k", create);
    expect(second.dispatcher).toBe(first.dispatcher);
    first.release(false);
    const close = (first.dispatcher as unknown as { close: ReturnType<typeof vi.fn> }).close;
    expect(close).not.toHaveBeenCalled();
    expect(acquirePooledDispatcher("k", create).dispatcher).not.toBe(first.dispatcher);
    second.release(true);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
