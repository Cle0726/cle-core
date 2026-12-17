import { describe, expect, it } from "vitest";
import { buildApprovalQueue } from "./approval-queue-store.ts";
import type { PendingRequestRecord } from "../../transport/rpc-types.ts";

function record(overrides: Partial<PendingRequestRecord> = {}): PendingRequestRecord {
  return {
    id: "req-1",
    threadId: "agent:main:main",
    source: "exec_approval",
    state: "pending",
    createdAt: 100,
    expiresAt: null,
    payload: null,
    resolvedAt: null,
    resolution: null,
    ...overrides,
  };
}

describe("approval queue projection", () => {
  it("selects the earliest pending request as primary and queues the rest", () => {
    const first = record({ id: "req-1", createdAt: 100 });
    const second = record({ id: "req-2", createdAt: 200 });
    const queue = buildApprovalQueue([second, first]);

    expect(queue.primary?.id).toBe("req-1");
    expect(queue.queued.map((item) => item.id)).toEqual(["req-2"]);
  });

  it("returns a null primary and an empty queue when nothing is pending", () => {
    const queue = buildApprovalQueue([]);

    expect(queue.primary).toBeNull();
    expect(queue.queued).toEqual([]);
  });

  it("merges descendant requests into the same ordered queue, tagged as descendants", () => {
    const own = record({ id: "own-1", createdAt: 150 });
    const child = record({
      id: "child-1",
      threadId: "agent:main:sub",
      createdAt: 100,
      childThreadId: "agent:main:sub",
      childTitle: "子会话",
    });
    const queue = buildApprovalQueue([own], [child]);

    expect(queue.primary?.id).toBe("child-1");
    expect(queue.primary?.isDescendant).toBe(true);
    expect(queue.queued).toHaveLength(1);
    expect(queue.queued[0]?.id).toBe("own-1");
    expect(queue.queued[0]?.isDescendant).toBe(false);
  });

  it("defensively drops any non-pending record instead of surfacing it", () => {
    const resolved = record({ id: "resolved-1", state: "resolved" });
    const pending = record({ id: "pending-1" });
    const queue = buildApprovalQueue([resolved, pending]);

    expect(queue.primary?.id).toBe("pending-1");
    expect(queue.queued).toEqual([]);
  });

  it("breaks createdAt ties by id so ordering is stable across replays", () => {
    const a = record({ id: "req-a", createdAt: 100 });
    const b = record({ id: "req-b", createdAt: 100 });
    const queue = buildApprovalQueue([b, a]);

    expect(queue.primary?.id).toBe("req-a");
    expect(queue.queued.map((item) => item.id)).toEqual(["req-b"]);
  });
});

it("queues a replayed request once without collapsing other threads", () => {
  const own = record();
  const child = record({ threadId: "child", createdAt: 200 });
  const queue = buildApprovalQueue([own, { ...own }], [{ ...own }, child, { ...child }]);
  expect(queue.primary).toEqual({ ...own, isDescendant: false });
  expect(queue.queued).toEqual([{ ...child, isDescendant: true }]);
});
