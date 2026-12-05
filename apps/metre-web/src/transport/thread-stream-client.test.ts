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
