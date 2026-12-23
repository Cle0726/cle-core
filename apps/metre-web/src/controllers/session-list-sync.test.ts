import { describe, expect, it, vi } from "vitest";
import { bindSessionListSync } from "./session-list-sync.js";
import { GatewayClient, PROTOCOL_VERSION, type GatewaySocket } from "../transport/gateway-client.js";
import type { GatewayRequestFrame, SessionRow } from "../transport/rpc-types.js";

function fakeSocket() {
  const listeners = new Map<string, (event?: { data?: unknown }) => void>();
  const sent: GatewayRequestFrame[] = [];
  const fire = (type: string, event?: { data?: unknown }) => listeners.get(type)?.(event);
  const socket: GatewaySocket = {
    readyState: 1,
    addEventListener: (type, listener) => {
      listeners.set(type, listener);
    },
    send: (data) => {
      sent.push(JSON.parse(data) as GatewayRequestFrame);
    },
    close: () => { fire("close"); },
  };
  const receive = (frame: unknown) => fire("message", { data: JSON.stringify(frame) });
  return {
    socket, sent, receive,
    disconnect: () => fire("close"),
    change: () => receive({ type: "event", event: "sessions.changed" }),
    accept: (index: number, payload: unknown) =>
      receive({ type: "res", ok: true, id: sent[index]!.id, payload }),
    fail: (index: number) =>
      receive({ type: "res", ok: false, id: sent[index]!.id,
        error: { code: "INVALID_REQUEST", message: "request unavailable" } }),
    hello: () => {
      receive({ type: "event", event: "connect.challenge", payload: { nonce: "nonce" } });
      receive({
        type: "res",
        ok: true,
        id: sent[0]!.id,
        payload: { type: "hello-ok", protocol: PROTOCOL_VERSION },
      });
    },
  };
}

function harness() {
  const first = fakeSocket();
  const second = fakeSocket();
  const sockets = [first.socket, second.socket];
  const timers = new Map<number, () => void>();
  let nextTimer = 0;
  const gateway = new GatewayClient({
    url: "ws://localhost",
    socketFactory: { connect: () => sockets.shift()! },
    scheduler: {
      setTimeout(fn) {
        timers.set(++nextTimer, fn);
        return nextTimer;
      },
      clearTimeout: (id) => { timers.delete(id as number); },
    },
  });
  const onSnapshot = vi.fn<(rows: readonly SessionRow[]) => void>();
  const onConnectedSnapshot = vi.fn();
  const sync = bindSessionListSync(gateway, { onSnapshot, onConnectedSnapshot });
  gateway.start();
  return {
    first, second, onSnapshot, onConnectedSnapshot, sync,
    reconnect() {
      const next = [...timers].at(-1)!;
      timers.delete(next[0]);
      next[1]();
    },
  };
}

const pair = (socket: ReturnType<typeof fakeSocket>, offset: number) =>
  expect(socket.sent.slice(offset, offset + 2).map((frame) => [frame.method, frame.params]))
    .toEqual([["sessions.list", {}], ["sessions.list", { archived: true }]]);
const result = (...sessions: SessionRow[]) => ({ sessions });

describe("bound Metre sessions.list and sessions.subscribe", () => {
  it.each(["active", "archive"])("does not clear the sidebar on an entirely invalid %s list", async (side) => {
    const { first, onSnapshot, sync } = harness();
    first.hello();
    await vi.waitFor(() => expect(first.sent[1]?.method).toBe("sessions.subscribe"));
    const opening = sync.refresh();
    first.accept(1, { subscribed: true });
    await vi.waitFor(() => pair(first, 2));
    first.accept(2, result({ key: "current" }));
    first.accept(3, result({ key: "saved" }));
    await opening;

    const malformed = { sessions: [null, { label: "missing key" }, { key: 42 }, { key: "" }, { key: "   " }] };
    const refresh = sync.refresh();
    first.accept(4, side === "active" ? malformed : { sessions: [null, { key: "new" }] });
    first.accept(5, side === "archive" ? malformed : result());
    await refresh;
    expect(onSnapshot).toHaveBeenLastCalledWith([
      { key: side === "active" ? "current" : "new" }, { key: "saved", archived: true },
    ]);

    const clear = sync.refresh();
    first.accept(6, result());
    first.accept(7, result());
    await clear;
    expect(onSnapshot).toHaveBeenLastCalledWith([]);
    sync.dispose();
  });

  it("subscribes only after hello with read scope, then reads once and rejects older overlapping results", async () => {
    const { first, onSnapshot, onConnectedSnapshot, sync } = harness();
    first.change();
    expect(first.sent).toEqual([]);
    first.hello();
    await vi.waitFor(() => expect(first.sent[1]?.method).toBe("sessions.subscribe"));
    expect(first.sent[0]?.params?.scopes).toEqual(["operator.read"]);
    first.change(); // The server can broadcast after registration and before the ack is handled.
    const opening = sync.refresh();
    expect(first.sent.map((frame) => frame.method)).toEqual(["connect", "sessions.subscribe"]);
    first.accept(1, { subscribed: true });
    await vi.waitFor(() => pair(first, 2));
    first.change(); // The first snapshot is already in flight; this starts a fresher one.
    pair(first, 4);
    first.accept(4, result({ key: "new", label: "New view" }));
    first.accept(5, result({ key: "arch", label: "Archive" }));
    await vi.waitFor(() => expect(onSnapshot).toHaveBeenCalledTimes(1));
    first.accept(2, result({ key: "old" }));
    first.accept(3, result());
    await opening;
    expect(onSnapshot.mock.calls).toEqual([[
      [{ key: "new", label: "New view" }, { key: "arch", label: "Archive", archived: true }],
    ]]);
    expect(onConnectedSnapshot).toHaveBeenCalledTimes(1);
    expect(first.sent.filter((frame) => frame.method === "sessions.subscribe")).toHaveLength(1);
  });

  it("falls back after subscribe is denied; retains archives on failure and clears on successful empty", async () => {
    const { first, onSnapshot, sync } = harness();
    first.hello();
    await vi.waitFor(() => expect(first.sent[1]?.method).toBe("sessions.subscribe"));
    const opening = sync.refresh();
    first.fail(1);
    await vi.waitFor(() => pair(first, 2));
    first.accept(2, result({ key: "active" }));
    first.accept(3, result({ key: "archive-a", label: "A" }, { key: "archive-b", label: "old B" }));
    await opening;

    const partial = sync.refresh();
    first.accept(4, result({ key: "archive-b", label: "active B" }));
    first.fail(5);
    await partial;
    expect(onSnapshot).toHaveBeenLastCalledWith([
      { key: "archive-b", label: "active B" }, { key: "archive-a", label: "A", archived: true },
    ]);

    const otherPartial = sync.refresh();
    first.accept(6, result({ key: "active-again" }));
    first.accept(7, {}); // A malformed response is not confirmation of zero archives.
    await otherPartial;
    expect(onSnapshot).toHaveBeenLastCalledWith([
      { key: "active-again" }, { key: "archive-a", label: "A", archived: true },
    ]);

    const failed = sync.refresh();
    first.fail(8);
    first.accept(9, result());
    await failed;
    expect(onSnapshot).toHaveBeenCalledTimes(3);

    const empty = sync.refresh();
    first.accept(10, result({ key: "remaining" }));
    first.accept(11, result());
    await empty;
    expect(onSnapshot).toHaveBeenLastCalledWith([{ key: "remaining" }]);
    expect(first.sent.filter((frame) => frame.method === "sessions.subscribe")).toHaveLength(1);
  });

  it("does not stall initial rows on a slow subscription and rereads when the ack finally lands", async () => {
    const { first, onSnapshot, sync } = harness();
    first.hello();
    await vi.waitFor(() => expect(first.sent[1]?.method).toBe("sessions.subscribe"));
    const opening = sync.refresh();
    await vi.waitFor(() => pair(first, 2));
    first.accept(2, result({ key: "before-registration" }));
    first.accept(3, result());
    await opening;
    expect(onSnapshot).toHaveBeenLastCalledWith([{ key: "before-registration" }]);

    first.accept(1, { subscribed: true });
    await vi.waitFor(() => pair(first, 4));
    first.accept(4, result({ key: "changed-during-gap" }));
    first.accept(5, result());
    await vi.waitFor(() =>
      expect(onSnapshot).toHaveBeenLastCalledWith([{ key: "changed-during-gap" }]),
    );
    expect(first.sent.filter((frame) => frame.method === "sessions.subscribe")).toHaveLength(1);
  });

  it("never publishes after losing a connection or disposal and subscribes again on the new hello", async () => {
    const { first, second, reconnect, onSnapshot, onConnectedSnapshot, sync } = harness();
    first.hello();
    await vi.waitFor(() => expect(first.sent[1]?.method).toBe("sessions.subscribe"));
    const stale = sync.refresh();
    first.accept(1, { subscribed: true });
    await vi.waitFor(() => pair(first, 2));
    first.accept(2, result({ key: "closed-before-commit" }));
    first.accept(3, result());
    first.disconnect();
    await stale;
    expect(onSnapshot).not.toHaveBeenCalled();
    expect(onConnectedSnapshot).not.toHaveBeenCalled();

    await sync.refresh();
    expect(first.sent).toHaveLength(4);
    reconnect();
    second.hello();
    await vi.waitFor(() => expect(second.sent[1]?.method).toBe("sessions.subscribe"));
    const recovered = sync.refresh();
    second.accept(1, { subscribed: true });
    await vi.waitFor(() => pair(second, 2));
    second.accept(2, result({ key: "recovered" }));
    second.accept(3, result());
    await recovered;
    expect(onSnapshot.mock.calls).toEqual([[[{ key: "recovered" }]]]);

    const disposedRead = sync.refresh();
    second.accept(4, result({ key: "disposed-before-commit" }));
    second.accept(5, result());
    sync.dispose();
    second.change();
    await disposedRead;
    await sync.refresh();
    expect(second.sent).toHaveLength(6);
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(onConnectedSnapshot).toHaveBeenCalledTimes(1);
  });
});

it("publishes each usable session key once, preferring the newest active row", async () => {
  const { first, onSnapshot, sync } = harness();
  first.hello();
  await vi.waitFor(() => expect(first.sent[1]?.method).toBe("sessions.subscribe"));
  const opening = sync.refresh();
  first.accept(1, { subscribed: true });
  await vi.waitFor(() => pair(first, 2));
  const latest = { key: "a", updatedAt: 30, label: "latest" };
  first.accept(2, result(
    { key: "a", updatedAt: 10 }, { key: "  " }, latest, { key: "a", updatedAt: 20 },
    { key: "c", label: "first" }, { key: "c", label: "last" },
  ));
  first.accept(3, result(
    { key: "a", updatedAt: 50 }, { key: "" }, { key: "b", updatedAt: 5 }, { key: "b", updatedAt: 10 },
  ));
  await opening;
  expect(onSnapshot).toHaveBeenLastCalledWith([
    latest, { key: "c", label: "last" }, { key: "b", updatedAt: 10, archived: true },
  ]);
  sync.dispose();
});
