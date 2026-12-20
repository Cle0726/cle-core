import { describe, expect, it, vi } from "vitest";
import { ThreadStreamClient, type ThreadRpc } from "./thread-stream-client.ts";
import type { ThreadEventEnvelope, ThreadEventsReplayResult } from "./rpc-types.ts";

function envelope(sequence: number, kind = "message.updated"): ThreadEventEnvelope {
  return { sequence, threadId: "t1", kind, at: sequence * 10 };
}

function replay(
  events: readonly ThreadEventEnvelope[],
  mode: "snapshot" | "delta" = "delta",
  lastSequence = events.at(-1)?.sequence ?? 0,
): ThreadEventsReplayResult {
  return { threadId: "t1", mode, events, lastSequence, synchronized: true };
}

function createRpc(responder: (method: string, params: Record<string, unknown>) => unknown): ThreadRpc {
  return { request: vi.fn(async (method, params) => responder(method, params)) };
}

describe("ThreadStreamClient replay reconciliation", () => {
  it("rejects another thread's snapshot without resetting the local cursor", async () => {
    const replies = [
      replay([envelope(1)], "snapshot"),
      { ...replay([], "snapshot", 99), threadId: "t2", streamId: "other" },
      replay([envelope(2)]),
    ];
    const rpc = createRpc(() => replies.shift());
    const client = new ThreadStreamClient({ rpc });
    await client.sync("t1");
    const rejected = await client.sync("t1");
    expect(rejected).toMatchObject({ synchronized: false, lastSequence: 1, events: [envelope(1)] });
    await client.sync("t1");
    expect(rpc.request).toHaveBeenLastCalledWith("thread.events.replay", { threadId: "t1", afterSequence: 1 });
    expect(client.getState("t1").events).toEqual([envelope(1), envelope(2)]);
  });

  it("requests and applies a fresh stream after gateway restart reuses a sequence", async () => {
    let calls = 0;
    const old = { ...envelope(1, "old"), streamId: "old" };
    const current = { ...envelope(1, "new"), streamId: "new" };
    const rpc = createRpc(() => {
      calls += 1;
      return calls === 1
        ? { ...replay([old], "snapshot"), streamId: "old" }
        : { ...replay([current], "snapshot"), streamId: "new" };
    });
    const client = new ThreadStreamClient({ rpc });
    await client.sync("t1");
    const state = await client.sync("t1");
    expect(rpc.request).toHaveBeenLastCalledWith("thread.events.replay", {
      threadId: "t1", afterSequence: 1, streamId: "old",
    });
    expect(state?.events.map((event) => event.kind)).toEqual(["new"]);
  });

  it("replays a new stream when its live event arrives before reconnect", async () => {
    const old = { ...envelope(3, "old"), streamId: "old" };
    const missed = { ...envelope(1, "missed"), streamId: "new" };
    const live = { ...envelope(2, "live"), streamId: "new" };
    let calls = 0;
    const rpc = createRpc(() => {
      calls += 1;
      return calls === 1
        ? { ...replay([old], "snapshot"), streamId: "old" }
        : { ...replay([missed], "snapshot"), streamId: "new" };
    });
    const client = new ThreadStreamClient({ rpc });
    await client.sync("t1");
    client.ingestLive(live);
    await client.waitForReplayIdle("t1");
    expect(client.getState("t1").events.map((event) => event.kind)).toEqual(["missed", "live"]);
  });

  it("discards an old in-flight reply after a new stream arrives and retries", async () => {
    const old = { ...envelope(1, "old"), streamId: "old" };
    const firstNew = { ...envelope(1, "new-first"), streamId: "new" };
    const liveNew = { ...envelope(2, "new-live"), streamId: "new" };
    let finish: (value: unknown) => void = () => {};
    const request = vi.fn()
      .mockResolvedValueOnce({ ...replay([old], "snapshot"), streamId: "old" })
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce({ ...replay([firstNew], "snapshot"), streamId: "new" });
    const client = new ThreadStreamClient({ rpc: { request } });
    await client.sync("t1");
    const pending = client.sync("t1");
    client.ingestLive(liveNew);
    finish({ ...replay([old], "snapshot"), streamId: "old" });
    expect(await pending).toBeNull();
    await client.waitForReplayIdle("t1");
    expect(request).toHaveBeenLastCalledWith("thread.events.replay", { threadId: "t1" });
    expect(client.getState("t1").events.map((event) => event.kind)).toEqual(["new-first", "new-live"]);
  });

  it("preserves same-stream live events that arrive while a snapshot is in flight", async () => {
    const first = { ...envelope(1, "first"), streamId: "same" };
    const live = { ...envelope(2, "live"), streamId: "same" };
    let finish: (value: unknown) => void = () => {};
    const request = vi.fn()
      .mockResolvedValueOnce({ ...replay([first], "snapshot"), streamId: "same" })
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const client = new ThreadStreamClient({ rpc: { request } });
    await client.sync("t1");
    const pending = client.sync("t1");
    expect(client.ingestLive(live)).toBe("gap");
    finish({ ...replay([first], "snapshot"), streamId: "same" });
    expect((await pending)?.events.map((event) => event.kind)).toEqual(["first", "live"]);
  });

  it("retries when a buffered live event jumps during an in-flight replay", async () => {
    const first = { ...envelope(1, "first"), streamId: "same" };
    const live = { ...envelope(3, "live"), streamId: "same" };
    let finish: (value: unknown) => void = () => {};
    const request = vi.fn()
      .mockResolvedValueOnce({ ...replay([first], "snapshot"), streamId: "same" })
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce({ ...replay([live], "delta"), streamId: "same" });
    const client = new ThreadStreamClient({ rpc: { request } });
    await client.sync("t1");
    const pending = client.sync("t1");
    expect(client.ingestLive(live)).toBe("gap");
    finish({ ...replay([first], "snapshot"), streamId: "same" });
    await pending;
    await client.waitForReplayIdle("t1");
    expect(client.getState("t1").events.map((event) => event.kind)).toEqual(["first", "live"]);
  });
  it.each(["snapshot", "delta"] as const)("orders %s events before advancing the cursor", async (mode) => {
    const rpc = createRpc(() => replay([envelope(3), envelope(2), envelope(2)], mode, 3));
    const client = new ThreadStreamClient({ rpc });
    client.ingestLive(envelope(1));
    const state = await client.sync("t1");
    expect(state?.events.map((event) => event.sequence)).toEqual(mode === "snapshot" ? [2, 3] : [1, 2, 3]);
    expect(state?.lastSequence).toBe(3);
  });

  it("applies a first snapshot in sequence order", async () => {
    const rpc = createRpc(() => replay([envelope(1), envelope(2)], "snapshot"));
    const client = new ThreadStreamClient({ rpc });
    const state = await client.sync("t1");
    expect(state?.events.map((event) => event.sequence)).toEqual([1, 2]);
    expect(state?.lastSequence).toBe(2);
    expect(state?.mode).toBe("snapshot");
    expect(state?.synchronized).toBe(true);
  });

  it("merges a delta replay after the current cursor", async () => {
    let call = 0;
    const rpc = createRpc(() => {
      call += 1;
      if (call === 1) {
        return replay([envelope(1), envelope(2)], "snapshot");
      }
      return replay([envelope(3), envelope(4)], "delta");
    });
    const client = new ThreadStreamClient({ rpc });
    await client.sync("t1");
    const state = await client.sync("t1");
    expect(state?.events.map((event) => event.sequence)).toEqual([1, 2, 3, 4]);
    expect(state?.lastSequence).toBe(4);
    expect(state?.mode).toBe("delta");
  });

  it("resets projection and cursor on an evicted-window snapshot", async () => {
    let call = 0;
    const rpc = createRpc(() => {
      call += 1;
      if (call === 1) {
        return replay([envelope(1), envelope(2)], "snapshot");
      }
      return replay([envelope(5), envelope(6)], "snapshot", 6);
    });
    const client = new ThreadStreamClient({ rpc });
    await client.sync("t1");
    const state = await client.sync("t1");
    expect(state?.events.map((event) => event.sequence)).toEqual([5, 6]);
    expect(state?.lastSequence).toBe(6);
  });

  it("filters replay events at or below the cursor", async () => {
    let call = 0;
    const rpc = createRpc(() => {
      call += 1;
      if (call === 1) {
        return replay([envelope(1), envelope(2), envelope(3)], "snapshot");
      }
      return replay([envelope(1), envelope(2), envelope(4)], "delta", 4);
    });
    const client = new ThreadStreamClient({ rpc });
    await client.sync("t1");
    const state = await client.sync("t1");
    expect(state?.events.map((event) => event.sequence)).toEqual([1, 2, 3, 4]);
  });

  it("sends afterSequence based on the last known cursor", async () => {
    const rpc = createRpc(() => replay([envelope(1), envelope(2)], "snapshot"));
    const client = new ThreadStreamClient({ rpc });
    await client.sync("t1");
    await client.sync("t1");
    expect(rpc.request).toHaveBeenLastCalledWith("thread.events.replay", {
      threadId: "t1",
      afterSequence: 2,
    });
  });
});

describe("ThreadStreamClient live gap healing", () => {
  it("buffers a jumped sequence and triggers a catch-up replay", async () => {
    const rpc = createRpc(() => replay([envelope(1), envelope(2), envelope(3)], "snapshot"));
    const client = new ThreadStreamClient({ rpc });
    await client.sync("t1");
    const result = client.ingestLive(envelope(5));
    expect(result).toBe("gap");
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await client.sync("t1");
    expect(client.getState("t1").events.map((event) => event.sequence)).toEqual([1, 2, 3]);
  });

  it("flushes buffered live events above the replay cursor", async () => {
    const rpc = createRpc(() => replay([envelope(1), envelope(2), envelope(3)], "snapshot"));
    const client = new ThreadStreamClient({ rpc });
    await client.sync("t1");
    client.ingestLive(envelope(4));
    client.ingestLive(envelope(5));
    const state = client.flushLive("t1");
    expect(state.events.map((event) => event.sequence)).toEqual([1, 2, 3, 4, 5]);
  });

  it("silently deduplicates live events at or below the cursor", async () => {
    const rpc = createRpc(() => replay([envelope(1), envelope(2)], "snapshot"));
    const client = new ThreadStreamClient({ rpc });
    await client.sync("t1");
    expect(client.ingestLive(envelope(2))).toBe("duplicate");
    expect(client.getState("t1").events).toHaveLength(2);
  });
});

describe("ThreadStreamClient unknown kinds", () => {
  it("retains unknown event kinds and advances the cursor without throwing", async () => {
    const rpc = createRpc(() =>
      replay([envelope(1), envelope(2, "future.kind.unknown"), envelope(3)], "snapshot"),
    );
    const client = new ThreadStreamClient({ rpc });
    const state = await client.sync("t1");
    expect(() => client.getState("t1")).not.toThrow();
    expect(state?.events.map((event) => event.kind)).toEqual([
      "message.updated",
      "future.kind.unknown",
      "message.updated",
    ]);
    expect(state?.lastSequence).toBe(3);
  });

  it("rejects malformed replay payloads without corrupting state", async () => {
    const rpc = createRpc(() => ({ events: "broken", synchronized: true }));
    const client = new ThreadStreamClient({ rpc });
    const state = await client.sync("t1");
    expect(state?.events).toEqual([]);
    expect(state?.synchronized).toBe(false);
  });
});

it("releases buffered events when a late live event fills a gap left by replay", async () => {
  const rpc = createRpc(() => replay([envelope(1)], "snapshot"));
  const client = new ThreadStreamClient({ rpc });
  await client.sync("t1");
  client.ingestLive(envelope(3));
  await client.waitForReplayIdle("t1");
  expect(client.getState("t1").lastSequence).toBe(1);

  expect(client.ingestLive(envelope(2))).toBe("applied");
  expect(client.getState("t1").events.map((row) => row.sequence)).toEqual([1, 2, 3]);
  expect(client.ingestLive(envelope(3))).toBe("duplicate");
  expect(rpc.request).toHaveBeenCalledTimes(2);
});
