import { describe, expect, it, vi } from "vitest";
import { GatewayConnectionError, isGatewayConnectionError } from "../transport/gateway-client.ts";
import { LiveSendQueue, type LiveSendEntry, type LiveSendQueuePorts } from "./live-send-queue.ts";

interface Deferred {
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
}

/** Test harness: every chat.send is held open until the test settles it. */
function harness(overrides: Partial<LiveSendQueuePorts> = {}) {
  const busy = new Set<string>();
  const sent: LiveSendEntry[] = [];
  const pending: Deferred[] = [];
  const aborts: (Deferred & { readonly sessionKey: string })[] = [];
  let connected = true;
  let nextId = 0;
  const onChange = vi.fn();
  const queue = new LiveSendQueue({
    send: (entry) =>
      new Promise<void>((resolve, reject) => {
        sent.push(entry);
        pending.push({ resolve, reject });
      }),
    abortRun: (sessionKey) =>
      new Promise<void>((resolve, reject) => {
        aborts.push({ sessionKey, resolve, reject });
      }),
    isSessionBusy: (key) => busy.has(key),
    canDispatch: () => connected,
    refreshSessions: async () => {},
    createId: () => `m${++nextId}`,
    onChange,
    isDisconnectedError: isGatewayConnectionError,
    ...overrides,
  });
  return {
    queue,
    busy,
    sent,
    pending,
    aborted: () => aborts.map((entry) => entry.sessionKey),
    onChange,
    setConnected(value: boolean) {
      connected = value;
    },
    texts: () => sent.map((entry) => entry.text),
    /** Resolve send #index and let the post-send refresh settle. */
    async settle(index: number) {
      pending[index]!.resolve();
      await flush();
    },
    async fail(index: number, error: unknown) {
      pending[index]!.reject(error);
      await flush();
    },
    /** Resolve chat.abort #index (the interrupt of a 立即追加) and let the queue react. */
    async settleAbort(index: number) {
      aborts[index]!.resolve();
      await flush();
    },
    async failAbort(index: number, error: unknown) {
      aborts[index]!.reject(error);
      await flush();
    },
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
}

describe("LiveSendQueue", () => {
  it("sends straight away when the session is idle and nothing is queued", () => {
    const h = harness();
    expect(h.queue.submit("s1", "hi")).toBe("sent");
    expect(h.sent).toEqual([{ sessionKey: "s1", text: "hi", idempotencyKey: "m1" }]);
    expect(h.queue.view("s1").items).toEqual([]);
  });

  it("queues while the session is running and sends one message per finished turn", async () => {
    const h = harness();
    h.busy.add("s1");
    expect(h.queue.submit("s1", "a")).toBe("queued");
    expect(h.queue.submit("s1", "b")).toBe("queued");
    expect(h.sent).toHaveLength(0);
    expect(h.queue.view("s1").items.map((item) => item.text)).toEqual(["a", "b"]);

    h.busy.delete("s1");
    h.queue.pump();
    expect(h.texts()).toEqual(["a"]);

    // The gateway admitted "a" and the refresh shows it running: "b" must wait.
    h.busy.add("s1");
    await h.settle(0);
    expect(h.texts()).toEqual(["a"]);
    expect(h.queue.view("s1").items.map((item) => item.text)).toEqual(["b"]);

    h.busy.delete("s1");
    h.queue.pump();
    expect(h.texts()).toEqual(["a", "b"]);
  });

  it("keeps a single message in flight per session however often pump() fires", () => {
    const h = harness();
    h.busy.add("s1");
    h.queue.submit("s1", "a");
    h.queue.submit("s1", "b");
    h.busy.delete("s1");
    // e.g. two back-to-back "connected" transitions while reconnecting
    h.queue.pump();
    h.queue.pump();
    h.queue.pump();
    expect(h.texts()).toEqual(["a"]);
  });

  it("does not count the session as free until the post-send refresh has finished", async () => {
    let finishRefresh: () => void = () => {};
    const h = harness({
      refreshSessions: () =>
        new Promise<void>((resolve) => {
          finishRefresh = resolve;
        }),
    });
    h.busy.add("s1");
    h.queue.submit("s1", "a");
    h.queue.submit("s1", "b");
    h.busy.delete("s1");
    h.queue.pump();
    await h.settle(0);
    h.queue.pump();
    expect(h.texts()).toEqual(["a"]);
    finishRefresh();
    await flush();
    expect(h.texts()).toEqual(["a", "b"]);
  });

  it("a message submitted while another is in flight is sent exactly once, after it", async () => {
    const h = harness();
    h.queue.submit("s1", "a");
    expect(h.queue.submit("s1", "b")).toBe("queued");
    await h.settle(0);
    expect(h.texts()).toEqual(["a", "b"]);
    await h.settle(1);
    h.queue.pump();
    expect(h.texts()).toEqual(["a", "b"]);
    expect(h.queue.size()).toBe(0);
  });

  it("keeps sessions apart: a failure in one never drops or resends another's messages", async () => {
    const h = harness();
    h.busy.add("A").add("B");
    h.queue.submit("A", "a1");
    h.queue.submit("B", "b1");
    h.queue.submit("B", "b2");
    h.busy.delete("A");
    h.busy.delete("B");
    h.queue.pump();
    expect(h.texts()).toEqual(["a1", "b1"]);

    await h.fail(0, new Error("boom"));
    await h.settle(1);
    expect(h.texts()).toEqual(["a1", "b1", "b2"]);

    const a = h.queue.view("A");
    expect(a.paused).toBe(true);
    expect(a.items.map((item) => [item.text, item.sendState])).toEqual([["a1", "failed"]]);
    expect(h.queue.view("B").items).toEqual([]);

    h.queue.pump();
    expect(h.texts()).toHaveLength(3);
  });

  it("resume() clears the failure and retries the failed head with the same idempotency key", async () => {
    const h = harness();
    h.queue.submit("s1", "a");
    await h.fail(0, new Error("boom"));
    h.queue.resume("s1");
    expect(h.sent.map((entry) => entry.idempotencyKey)).toEqual(["m1", "m1"]);
    expect(h.queue.view("s1").paused).toBe(false);
  });

  it("parks messages while disconnected and sends them in order after reconnect", async () => {
    const h = harness();
    h.setConnected(false);
    expect(h.queue.submit("s1", "a")).toBe("queued");
    expect(h.queue.submit("s1", "b")).toBe("queued");
    h.queue.pump();
    expect(h.sent).toHaveLength(0);

    h.setConnected(true);
    h.queue.pump();
    h.queue.pump();
    expect(h.texts()).toEqual(["a"]);
    await h.settle(0);
    expect(h.texts()).toEqual(["a", "b"]);
  });

  it("a not-connected rejection puts the message back at the head without failing it", async () => {
    const h = harness();
    h.queue.submit("s1", "a");
    h.queue.submit("s1", "b");
    await h.fail(0, new GatewayConnectionError("not-connected"));
    const view = h.queue.view("s1");
    expect(view.paused).toBe(false);
    expect(view.items.map((item) => [item.text, item.sendState])).toEqual([
      ["a", undefined],
      ["b", undefined],
    ]);
    h.queue.pump();
    expect(h.texts()).toEqual(["a", "a"]);
  });

  // Regression (mac-review B1 on #667): the socket closing while chat.send is in flight rejects
  // with "gateway disconnected", which used to be treated as a real failure (marked failed, queue
  // paused, no resend after reconnect).
  it("an in-flight disconnect puts the message back at the head and resends it after reconnect", async () => {
    const h = harness();
    h.queue.submit("s1", "a");
    h.queue.submit("s1", "b");
    expect(h.texts()).toEqual(["a"]);

    h.setConnected(false);
    await h.fail(0, new GatewayConnectionError("disconnected"));
    const view = h.queue.view("s1");
    expect(view.paused).toBe(false);
    expect(view.items.map((item) => [item.text, item.sendState])).toEqual([
      ["a", undefined],
      ["b", undefined],
    ]);
    h.queue.pump();
    expect(h.sent).toHaveLength(1);

    // Reconnected: the head goes out again under the same idempotency key, then the rest.
    h.setConnected(true);
    h.queue.pump();
    expect(h.sent.map((entry) => [entry.text, entry.idempotencyKey])).toEqual([
      ["a", "m1"],
      ["a", "m1"],
    ]);
    await h.settle(1);
    expect(h.texts()).toEqual(["a", "a", "b"]);
    expect(h.queue.view("s1").paused).toBe(false);
  });

  it("only a GatewayConnectionError counts as a disconnect, not an Error with the same text", async () => {
    const h = harness();
    h.queue.submit("s1", "a");
    await h.fail(0, new Error("gateway disconnected"));
    const view = h.queue.view("s1");
    expect(view.paused).toBe(true);
    expect(view.items.map((item) => item.sendState)).toEqual(["failed"]);
  });

  it("pause() after stop holds the queue until resume()", () => {
    const h = harness();
    h.busy.add("s1");
    h.queue.submit("s1", "a");
    h.queue.pause("s1");
    h.busy.delete("s1");
    h.queue.pump();
    expect(h.sent).toHaveLength(0);
    expect(h.queue.view("s1").paused).toBe(true);
    h.queue.resume("s1");
    expect(h.texts()).toEqual(["a"]);
  });

  it("pause() on an empty queue is a no-op so the next submit still sends", () => {
    const h = harness();
    h.queue.pause("s1");
    expect(h.queue.submit("s1", "a")).toBe("sent");
  });

  it("reorders, removes and edits within one session only", () => {
    const h = harness();
    h.busy.add("s1").add("s2");
    h.queue.submit("s1", "a");
    h.queue.submit("s2", "x");
    h.queue.submit("s1", "b");
    h.queue.submit("s1", "c");
    const ids = h.queue.view("s1").items.map((item) => item.id);

    expect(h.queue.reorder("s1", ids[2]!, "up")).toBe(true);
    expect(h.queue.view("s1").items.map((item) => item.text)).toEqual(["a", "c", "b"]);
    expect(h.queue.reorder("s1", ids[0]!, "up")).toBe(false);

    expect(h.queue.remove("s1", ids[0]!)).toBe(true);
    expect(h.queue.view("s1").items.map((item) => item.text)).toEqual(["c", "b"]);

    expect(h.queue.edit("s1", ids[1]!)).toBe("b");
    expect(h.queue.view("s1").items.map((item) => item.text)).toEqual(["c"]);
    expect(h.queue.edit("s1", "nope")).toBeNull();

    expect(h.queue.view("s2").items.map((item) => item.text)).toEqual(["x"]);
  });

  // User ruling 12-07 20:44 (same as #468 in ui/): 立即追加 interrupts the running turn and sends the
  // message as the next turn -- abort first, then one chat.send, never merged into the current turn.
  it("steer on a running session aborts the turn first and sends the item once the run is over", async () => {
    const h = harness();
    h.busy.add("s1");
    h.queue.submit("s1", "a");
    h.queue.submit("s1", "b");
    const [, b] = h.queue.view("s1").items;
    expect(h.queue.steer("s1", b!.id)).toBe(true);
    expect(h.aborted()).toEqual(["s1"]);
    expect(h.texts()).toEqual([]);
    expect(h.queue.view("s1").items.map((item) => [item.text, item.kind])).toEqual([
      ["b", "steered"],
      ["a", undefined],
    ]);
    await h.settleAbort(0);
    // The abort landed but the run has not settled yet: nothing goes out early.
    expect(h.texts()).toEqual([]);
    h.busy.delete("s1");
    h.queue.pump();
    h.queue.pump();
    expect(h.texts()).toEqual(["b"]);
    expect(h.queue.view("s1").paused).toBe(false);
    await h.settle(0);
    expect(h.texts()).toEqual(["b", "a"]);
    expect(h.aborted()).toEqual(["s1"]);
  });

  it("steer on an idle session sends the item as the next turn, ahead of the rest", () => {
    const h = harness();
    h.busy.add("s1");
    h.queue.submit("s1", "a");
    h.queue.submit("s1", "b");
    h.queue.pause("s1");
    h.busy.delete("s1");
    const [, b] = h.queue.view("s1").items;
    expect(h.queue.steer("s1", b!.id)).toBe(true);
    expect(h.texts()).toEqual(["b"]);
    expect(h.aborted()).toEqual([]);
    expect(h.queue.view("s1").items.map((item) => item.text)).toEqual(["a"]);
  });

  it("a failed abort keeps the item at the head, unmarked, and it goes out when the turn ends", async () => {
    const h = harness();
    h.busy.add("s1");
    h.queue.submit("s1", "a");
    h.queue.submit("s1", "b");
    const [, b] = h.queue.view("s1").items;
    h.queue.steer("s1", b!.id);
    await h.failAbort(0, new Error("boom"));
    expect(h.queue.view("s1").items.map((item) => [item.text, item.kind, item.sendState])).toEqual([
      ["b", undefined, undefined],
      ["a", undefined, undefined],
    ]);
    expect(h.queue.view("s1").paused).toBe(false);
    expect(h.texts()).toEqual([]);
    h.busy.delete("s1");
    h.queue.pump();
    expect(h.texts()).toEqual(["b"]);
  });

  it("an abort lost to a disconnect keeps the item queued and sends it after reconnect", async () => {
    const h = harness();
    h.busy.add("s1");
    h.queue.submit("s1", "a");
    const [a] = h.queue.view("s1").items;
    h.queue.steer("s1", a!.id);
    h.setConnected(false);
    await h.failAbort(0, new GatewayConnectionError("disconnected"));
    expect(h.queue.view("s1").items.map((item) => [item.text, item.kind, item.sendState])).toEqual([
      ["a", undefined, undefined],
    ]);
    expect(h.queue.view("s1").paused).toBe(false);
    h.busy.delete("s1");
    h.setConnected(true);
    h.queue.pump();
    expect(h.texts()).toEqual(["a"]);
  });

  it("an abort in flight holds the head back even if the turn ends meanwhile", async () => {
    const h = harness();
    h.busy.add("s1");
    h.queue.submit("s1", "a");
    h.queue.submit("s1", "b");
    const [, b] = h.queue.view("s1").items;
    h.queue.steer("s1", b!.id);
    h.busy.delete("s1");
    h.queue.pump();
    expect(h.texts()).toEqual([]);
    await h.settleAbort(0);
    expect(h.texts()).toEqual(["b"]);
    await h.settle(0);
    expect(h.texts()).toEqual(["b", "a"]);
  });

  it("one 立即追加 per turn: a second steer while the abort is pending is refused", () => {
    const h = harness();
    h.busy.add("s1");
    h.queue.submit("s1", "a");
    h.queue.submit("s1", "b");
    const [a, b] = h.queue.view("s1").items;
    expect(h.queue.steer("s1", b!.id)).toBe(true);
    expect(h.queue.steer("s1", a!.id)).toBe(false);
    expect(h.aborted()).toEqual(["s1"]);
  });

  it("refuses to steer while another message of the session is in flight", () => {
    const h = harness();
    h.queue.submit("s1", "a");
    h.queue.submit("s1", "b");
    h.busy.add("s1");
    const [b] = h.queue.view("s1").items;
    expect(h.queue.steer("s1", b!.id)).toBe(false);
    expect(h.texts()).toEqual(["a"]);
    expect(h.aborted()).toEqual([]);
  });

  it("never dispatches while canDispatch() is false (e.g. Metre lock)", () => {
    const h = harness();
    h.setConnected(false);
    h.queue.submit("s1", "a");
    const [a] = h.queue.view("s1").items;
    expect(h.queue.steer("s1", a!.id)).toBe(false);
    h.queue.resume("s1");
    expect(h.sent).toHaveLength(0);
  });

  it("apply() routes toolbar actions and returns the edited text", () => {
    const h = harness();
    h.busy.add("s1");
    h.queue.submit("s1", "a");
    h.queue.submit("s1", "b");
    const [a, b] = h.queue.view("s1").items;
    expect(h.queue.apply("s1", "down", a!.id)).toBeNull();
    expect(h.queue.view("s1").items.map((item) => item.text)).toEqual(["b", "a"]);
    expect(h.queue.apply("s1", "edit", b!.id)).toBe("b");
    expect(h.queue.apply("s1", "remove", a!.id)).toBeNull();
    expect(h.queue.size()).toBe(0);
  });
});
