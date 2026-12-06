import { describe, expect, it, vi } from "vitest";
import { ApprovalController, type ApprovalRequestPort } from "./approval-controller.ts";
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

function createPort(impl: ApprovalRequestPort["request"]): ApprovalRequestPort {
  return { request: impl };
}

describe("ApprovalController.refresh", () => {
  it("requests with includeDescendants and projects own + descendant records", async () => {
    const requestSpy = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
      expect(method).toBe("thread.pending.list");
      expect(params).toEqual({ threadId: "agent:main:main", includeDescendants: true });
      return {
        pending: [record({ id: "own-1" })],
        descendants: [record({ id: "child-1", threadId: "agent:main:sub", createdAt: 50 })],
      };
    });
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main");

    const queue = await controller.refresh();

    expect(queue.primary?.id).toBe("child-1");
    expect(queue.primary?.isDescendant).toBe(true);
    expect(queue.queued.map((item) => item.id)).toEqual(["own-1"]);
    expect(requestSpy).toHaveBeenCalledTimes(1);
  });

  it("tolerates a missing or malformed payload instead of throwing", async () => {
    const controller = new ApprovalController(createPort(async () => undefined), "agent:main:main");

    const queue = await controller.refresh();

    expect(queue.primary).toBeNull();
    expect(queue.queued).toEqual([]);
  });
});

describe("ApprovalController.resolve", () => {
  it("sends resolve with descendant:false by default and reports success", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main");

    const result = await controller.resolve("req-1", { decision: "approve" });

    expect(result).toEqual({ ok: true });
    expect(requestSpy).toHaveBeenCalledWith("thread.pending.resolve", {
      threadId: "agent:main:main",
      requestId: "req-1",
      resolution: { decision: "approve" },
      descendant: false,
    });
  });

  it("passes descendant:true through for a child-thread approval lifted into the queue", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main");

    await controller.resolve("child-1", { decision: "approve" }, { descendant: true });

    expect(requestSpy).toHaveBeenCalledWith(
      "thread.pending.resolve",
      expect.objectContaining({ descendant: true }),
    );
  });

  it("converts a rejected RPC into a failure result instead of throwing", async () => {
    const controller = new ApprovalController(
      createPort(async () => {
        throw new Error("network down");
      }),
      "agent:main:main",
    );

    const result = await controller.resolve("req-1", { decision: "approve" });

    expect(result).toEqual({ ok: false, error: "network down" });
  });
});

describe("ApprovalController.cancel", () => {
  it("trims and forwards a non-empty reason", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main");

    await controller.cancel("req-1", "  不需要了  ");

    expect(requestSpy).toHaveBeenCalledWith("thread.pending.cancel", {
      threadId: "agent:main:main",
      requestId: "req-1",
      reason: "不需要了",
      descendant: false,
    });
  });

  it("omits the reason field entirely when empty or whitespace-only", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main");

    await controller.cancel("req-1", "   ");

    expect(requestSpy).toHaveBeenCalledWith("thread.pending.cancel", {
      threadId: "agent:main:main",
      requestId: "req-1",
      descendant: false,
    });
  });

  it("converts a rejected RPC into a failure result instead of throwing", async () => {
    const controller = new ApprovalController(
      createPort(async () => {
        throw new Error("timeout");
      }),
      "agent:main:main",
    );

    const result = await controller.cancel("req-1", undefined);

    expect(result).toEqual({ ok: false, error: "timeout" });
  });
});
