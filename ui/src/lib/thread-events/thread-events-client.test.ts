import { describe, expect, it, vi } from "vitest";
import {
  MAX_RETAINED_EVENTS,
  ThreadEventsClient,
  formatSessionReplaced,
  type SessionReplacedNotice,
  type ThreadEventEnvelope,
  type ThreadEventsBus,
  type ThreadEventsBusEvent,
  type ThreadEventsClientPorts,
  type ThreadEventsRpcClient,
  type ThreadEventsUpdatedEvent,
} from "./thread-events-client.ts";

function createBus(): ThreadEventsBus & { readonly events: ThreadEventsBusEvent[] } {
  const events: ThreadEventsBusEvent[] = [];
  return {
    events,
    emit(event) {
      events.push(event);
    },
  };
}

function createRpc(request: ThreadEventsRpcClient["request"]): ThreadEventsRpcClient {
  return { request };
}

function createPorts(overrides: Partial<ThreadEventsClientPorts> = {}): ThreadEventsClientPorts {
  return {
    rpc: createRpc(vi.fn().mockRejectedValue(new Error("not used in this test"))),
    bus: createBus(),
    ...overrides,
  };
}

function envelope(
  sequence: number,
  threadId: string,
  kind: string,
  extra: Readonly<Record<string, unknown>> = {},
): ThreadEventEnvelope {
  return { sequence, threadId, kind, ...extra };
}

describe("ThreadEventsClient cursor tracking and dedupe", () => {
  it("sorts out-of-order inserts and advances the cursor to the highest sequence seen", () => {
    const client = new ThreadEventsClient(createPorts());
    expect(client.ingest(envelope(1, "t1", "message"))).toBe(true);
    expect(client.ingest(envelope(3, "t1", "message"))).toBe(true);
    expect(client.ingest(envelope(2, "t1", "message"))).toBe(true);

    const state = client.getState("t1");
    expect(state.events.map((event) => event.sequence)).toEqual([1, 2, 3]);
    expect(state.cursor).toBe(3);
  });

  it("suppresses duplicate sequences for the same thread", () => {
    const client = new ThreadEventsClient(createPorts());
    expect(client.ingest(envelope(1, "t1", "message"))).toBe(true);
    expect(client.ingest(envelope(1, "t1", "message"))).toBe(false);
    expect(client.getState("t1").events).toHaveLength(1);
  });

  it("rejects malformed envelopes without touching state", () => {
    const client = new ThreadEventsClient(createPorts());
    expect(client.ingest({ sequence: 0, threadId: "t1", kind: "message" })).toBe(false);
    expect(client.ingest({ sequence: 1, threadId: "", kind: "message" })).toBe(false);
    expect(client.ingest({ sequence: 1, threadId: "t1", kind: "" })).toBe(false);
    expect(client.getState("t1").events).toHaveLength(0);
  });

  it("tracks cursors independently per thread", () => {
    const client = new ThreadEventsClient(createPorts());
    client.ingest(envelope(5, "t1", "message"));
    client.ingest(envelope(1, "t2", "message"));
    expect(client.getState("t1").cursor).toBe(5);
    expect(client.getState("t2").cursor).toBe(1);
  });
});

describe("ThreadEventsClient RPC method resolution", () => {
  it("falls back to pinkie.thread.events exactly once after an unknown-method error, then remembers it", async () => {
    const calls: unknown[][] = [];
    const request = vi.fn(
      async (method: string, params: Readonly<Record<string, unknown>>, timeoutMs: number) => {
        calls.push([method, params, timeoutMs]);
        if (method === "thread.events.replay") {
          throw new Error("unknown method: thread.events.replay");
        }
        return { events: [], synchronized: true, mode: "delta", lastSequence: 0 };
      },
    );
    const client = new ThreadEventsClient(createPorts({ rpc: createRpc(request) }));

    await client.sync("t1");
    expect(calls.map((call) => call[0])).toEqual(["thread.events.replay", "pinkie.thread.events"]);

    await client.sync("t2");
    expect(calls.map((call) => call[0])).toEqual([
      "thread.events.replay",
      "pinkie.thread.events",
      "pinkie.thread.events",
    ]);
  });

  it("does not fall back on errors that are not method-resolution failures", async () => {
    const request = vi.fn(async () => {
      throw new Error("network timeout");
    });
    const client = new ThreadEventsClient(createPorts({ rpc: createRpc(request) }));

    const result = await client.sync("t1");
    expect(result).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    expect(client.getState("t1").synchronized).toBe(false);
  });
});

describe("ThreadEventsClient delta and snapshot reconciliation", () => {
  it("automatically catches up when a live event first reveals a restarted gateway", async () => {
    const request = vi.fn(async () => ({
      events: [envelope(1, "t1", "missed", { streamId: "new" })],
      synchronized: true,
      mode: "snapshot",
      lastSequence: 1,
      streamId: "new",
    }));
    const client = new ThreadEventsClient(createPorts({ rpc: createRpc(request) }));
    client.ingest(envelope(5, "t1", "old", { streamId: "old" }));
    client.ingest(envelope(2, "t1", "live", { streamId: "new" }));
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(client.getState("t1").synchronized).toBe(true));
    expect(client.getState("t1").events.map((event) => event.kind)).toEqual(["missed", "live"]);
  });

  it("replaces old events when a restarted gateway reuses a sequence", async () => {
    const request = vi.fn(async (_method: string, _params: Readonly<Record<string, unknown>>) => ({
      events: [envelope(1, "t1", "after", { streamId: "new" })],
      synchronized: true,
      mode: "snapshot",
      lastSequence: 1,
      streamId: "new",
    }));
    const client = new ThreadEventsClient(createPorts({ rpc: createRpc(request) }));
    client.ingest(envelope(1, "t1", "before", { streamId: "old" }));
    const state = await client.sync("t1");
    expect(request.mock.calls[0]?.[1]).toMatchObject({ afterSequence: 1, streamId: "old" });
    expect(state?.events.map((event) => event.kind)).toEqual(["after"]);
    expect(state?.cursor).toBe(1);
  });

  it("retains newer live events from the restarted store while replay is in flight", async () => {
    let finish: (value: unknown) => void = () => {};
    const request = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          finish = resolve;
        }),
    );
    const client = new ThreadEventsClient(createPorts({ rpc: createRpc(request) }));
    client.ingest(envelope(9, "t1", "old", { streamId: "old" }));
    const replay = client.sync("t1");
    client.ingest(envelope(2, "t1", "live", { streamId: "new" }));
    finish({
      events: [envelope(1, "t1", "replayed", { streamId: "new" })],
      synchronized: true,
      mode: "snapshot",
      lastSequence: 1,
      streamId: "new",
    });
    const state = await replay;
    expect(state?.events.map((event) => event.kind)).toEqual(["replayed", "live"]);
    expect(state?.cursor).toBe(2);
  });

  it("ignores an old response arriving after the new stream and retries", async () => {
    let finish: (value: unknown) => void = () => {};
    const request = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<unknown>((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce({
        events: [],
        synchronized: true,
        mode: "delta",
        lastSequence: 2,
        streamId: "new",
      });
    const client = new ThreadEventsClient(createPorts({ rpc: createRpc(request) }));
    client.ingest(envelope(9, "t1", "old", { streamId: "old" }));
    const replay = client.sync("t1");
    client.ingest(envelope(2, "t1", "new", { streamId: "new" }));
    finish({
      events: [envelope(10, "t1", "stale", { streamId: "old" })],
      synchronized: true,
      mode: "delta",
      lastSequence: 10,
      streamId: "old",
    });
    expect(await replay).toBeNull();
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(request.mock.calls[1]?.[1]).toEqual({ threadId: "t1" });
    expect(client.getState("t1").events.map((event) => event.kind)).toEqual(["new"]);
  });

  it("requests a snapshot when a new-stream live event arrives before reconnect sync", async () => {
    const request = vi.fn(async (_method: string, _params: Readonly<Record<string, unknown>>) => ({
      events: [
        envelope(1, "t1", "missed", { streamId: "new" }),
        envelope(2, "t1", "live", { streamId: "new" }),
      ],
      synchronized: true,
      mode: "snapshot",
      lastSequence: 2,
      streamId: "new",
    }));
    const client = new ThreadEventsClient(createPorts({ rpc: createRpc(request) }));
    client.ingest(envelope(9, "t1", "old", { streamId: "old" }));
    client.ingest(envelope(2, "t1", "live", { streamId: "new" }));
    await vi.waitFor(() => expect(client.getState("t1").synchronized).toBe(true));
    const state = client.getState("t1");
    expect(request.mock.calls[0]?.[1]).toEqual({ threadId: "t1" });
    expect(state?.events.map((event) => event.kind)).toEqual(["missed", "live"]);
  });

  it("does not notify twice for a live replacement replayed in the new snapshot", async () => {
    const notificationSink = { notify: vi.fn() };
    const live = envelope(1, "t1", "session_replaced", { streamId: "new", reason: "compaction" });
    const request = vi.fn(async () => ({
      events: [live],
      synchronized: true,
      mode: "snapshot",
      lastSequence: 1,
      streamId: "new",
    }));
    const client = new ThreadEventsClient(
      createPorts({ rpc: createRpc(request), notificationSink }),
    );
    client.ingest(envelope(2, "t1", "old", { streamId: "old" }));
    client.ingest(live);
    await client.sync("t1");
    expect(notificationSink.notify).toHaveBeenCalledTimes(1);
    expect(client.getState("t1").notices).toHaveLength(1);
  });
  it("applies a delta replay by merging into the existing retained window", async () => {
    const request = vi.fn(async () => ({
      events: [envelope(5, "t1", "message")],
      synchronized: true,
      mode: "delta",
      lastSequence: 5,
    }));
    const client = new ThreadEventsClient(createPorts({ rpc: createRpc(request) }));
    client.ingest(envelope(1, "t1", "message"));

    const snapshot = await client.sync("t1");
    expect(snapshot?.lastMode).toBe("delta");
    expect(snapshot?.cursor).toBe(5);
    expect(snapshot?.events.map((event) => event.sequence)).toEqual([1, 5]);
  });

  it("resets to an evicted-window snapshot while preserving events newer than the snapshot cutoff", async () => {
    const request = vi.fn(async () => ({
      events: [envelope(6, "t1", "message"), envelope(8, "t1", "message")],
      synchronized: true,
      mode: "snapshot",
      snapshotSequence: 8,
    }));
    const client = new ThreadEventsClient(createPorts({ rpc: createRpc(request) }));
    client.ingest(envelope(2, "t1", "message"));
    client.ingest(envelope(10, "t1", "message"));

    const snapshot = await client.sync("t1");
    expect(snapshot?.lastMode).toBe("snapshot");
    expect(snapshot?.events.map((event) => event.sequence)).toEqual([6, 8, 10]);
    expect(snapshot?.cursor).toBe(10);
  });

  it("coalesces a sync requested while one is already in flight into a single re-run", async () => {
    let resolveFirst: ((value: unknown) => void) | undefined;
    const request = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<unknown>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(async () => ({
        events: [envelope(1, "t1", "message")],
        synchronized: true,
        mode: "delta",
        lastSequence: 1,
      }));
    const client = new ThreadEventsClient(createPorts({ rpc: createRpc(request) }));

    const firstSync = client.sync("t1");
    const secondSync = client.sync("t1");
    expect(await secondSync).toBeNull();
    resolveFirst?.({ events: [], synchronized: true, mode: "delta", lastSequence: 0 });
    await firstSync;

    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  });
});

describe("ThreadEventsClient session_replaced notices", () => {
  it.each([
    ["compaction", "压缩换记录", "上下文已压缩，已切换到新记录"],
    ["midnight_rollover", "跨天换记录", "跨过午夜节点，已自动切换到新记录"],
    ["new_session", "新会话记录", "已开启新会话，切换到新记录"],
  ] as const)("formats %s without any brand strings", (reason, label, text) => {
    const copy = formatSessionReplaced(reason);
    expect(copy).toEqual({ label, text });
    for (const value of [copy.label, copy.text]) {
      expect(value).not.toMatch(/pinkie|老铹|c\.le\.|openclaw/iu);
    }
  });

  it("falls back to generic, brand-free copy for an unrecognized reason", () => {
    const copy = formatSessionReplaced("something_unexpected");
    expect(copy.label.length).toBeGreaterThan(0);
    expect(copy.text.length).toBeGreaterThan(0);
    expect(copy.label).not.toMatch(/pinkie|老铹|c\.le\.|openclaw/iu);
    expect(copy.text).not.toMatch(/pinkie|老铹|c\.le\.|openclaw/iu);
  });

  it("notifies the notification and board sinks and internal listeners on a session_replaced envelope", () => {
    const notificationSink = { notify: vi.fn() };
    const boardSink = { setNotices: vi.fn() };
    const client = new ThreadEventsClient(createPorts({ notificationSink, boardSink }));
    const listener = vi.fn<(notice: SessionReplacedNotice) => void>();
    client.onSessionReplaced(listener);

    client.ingest(envelope(1, "t1", "session_replaced", { reason: "midnight_rollover" }));

    const expectedNotice: SessionReplacedNotice = {
      threadId: "t1",
      sequence: 1,
      reason: "midnight_rollover",
      label: "跨天换记录",
      text: "跨过午夜节点，已自动切换到新记录",
    };
    expect(notificationSink.notify).toHaveBeenCalledWith(expectedNotice);
    expect(boardSink.setNotices).toHaveBeenCalledWith("t1", [expectedNotice]);
    expect(listener).toHaveBeenCalledWith(expectedNotice);
  });
});

describe("ThreadEventsClient retention and listener lifecycle", () => {
  it("retains at most MAX_RETAINED_EVENTS, evicting the oldest first", () => {
    const client = new ThreadEventsClient(createPorts());
    const overflow = 10;
    for (let sequence = 1; sequence <= MAX_RETAINED_EVENTS + overflow; sequence += 1) {
      client.ingest(envelope(sequence, "t1", "message"));
    }

    const state = client.getState("t1");
    expect(state.events).toHaveLength(MAX_RETAINED_EVENTS);
    expect(state.events[0]?.sequence).toBe(overflow + 1);
    expect(state.cursor).toBe(MAX_RETAINED_EVENTS + overflow);
  });

  it("stops notifying a listener after it unsubscribes, and supports multiple independent subscribers", () => {
    const client = new ThreadEventsClient(createPorts());
    const listenerA = vi.fn<(event: ThreadEventsUpdatedEvent) => void>();
    const listenerB = vi.fn<(event: ThreadEventsUpdatedEvent) => void>();
    const unsubscribeA = client.onUpdated(listenerA);
    client.onUpdated(listenerB);

    client.ingest(envelope(1, "t1", "message"));
    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).toHaveBeenCalledTimes(1);

    unsubscribeA();
    client.ingest(envelope(2, "t1", "message"));
    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).toHaveBeenCalledTimes(2);
  });

  it("preserves the 15s per-RPC / 30s combined legacy fallback replay budget", async () => {
    vi.useFakeTimers();
    try {
      const bus = createBus();
      const rpc = vi.fn(
        (method: string, _params: unknown, timeout: number) =>
          new Promise((resolve, reject) => {
            setTimeout(() => {
              if (method === "thread.events.replay") {
                reject(new Error("unknown method"));
              } else {
                resolve({
                  synchronized: true,
                  mode: "delta",
                  lastSequence: 1,
                  events: [envelope(1, "t1", "message")],
                });
              }
            }, timeout);
          }),
      );
      const client = new ThreadEventsClient(createPorts({ bus, rpc: createRpc(rpc) }));
      const pending = client.sync("t1");
      await vi.advanceTimersByTimeAsync(14_999);
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(rpc.mock.calls[0][2]).toBe(15_000);
      await vi.advanceTimersByTimeAsync(1);
      expect(rpc).toHaveBeenCalledTimes(2);
      expect(rpc.mock.calls[1][2]).toBe(15_000);
      await vi.advanceTimersByTimeAsync(14_999);
      expect(bus.events).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect((await pending)?.cursor).toBe(1);
      expect(bus.events).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores a replay that resolves after dispose, without emitting stale updates", async () => {
    let resolve!: (response: unknown) => void;
    const bus = createBus();
    const notify = vi.fn();
    const client = new ThreadEventsClient(
      createPorts({
        bus,
        notificationSink: { notify },
        rpc: createRpc(
          () =>
            new Promise((done) => {
              resolve = done;
            }),
        ),
      }),
    );
    const pending = client.sync("t1");
    client.dispose();
    resolve({
      synchronized: true,
      mode: "delta",
      lastSequence: 1,
      events: [envelope(1, "t1", "session_replaced", { payload: { reason: "compaction" } })],
    });
    expect(await pending).toBeNull();
    expect(bus.events).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("does not issue a legacy fallback for an old disposed replay", async () => {
    let reject!: (error: Error) => void;
    const rpc = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_, fail) => {
            reject = fail;
          }),
      )
      .mockResolvedValue({ synchronized: true, mode: "delta", events: [] });
    const client = new ThreadEventsClient(createPorts({ rpc: createRpc(rpc) }));
    const pending = client.sync("t1");
    client.dispose();
    reject(new Error("unknown method"));
    expect(await pending).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("clears all state and listeners on dispose, and further calls become safe no-ops", () => {
    const client = new ThreadEventsClient(createPorts());
    const listener = vi.fn<(event: ThreadEventsUpdatedEvent) => void>();
    client.onUpdated(listener);
    client.ingest(envelope(1, "t1", "message"));
    expect(listener).toHaveBeenCalledTimes(1);

    client.dispose();

    expect(client.ingest(envelope(2, "t1", "message"))).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(client.getState("t1")).toEqual({
      events: [],
      cursor: null,
      synchronized: false,
      lastMode: null,
      lastSyncAt: null,
      notices: [],
    });
  });
});
