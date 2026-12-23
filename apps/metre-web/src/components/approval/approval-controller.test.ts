import { describe, expect, it, vi } from "vitest";
import { ApprovalController, type ApprovalRequestPort } from "./approval-controller.ts";
import type { PendingRequestRecord } from "../../transport/rpc-types.ts";
import type {
  ExecApprovalsFile,
  ExecApprovalsGateway,
  ExecApprovalsSnapshot,
} from "../permissions/perm-policy.ts";

function makeAllowlistGateway(initialFile: ExecApprovalsFile, initialHash = "h0") {
  let file = initialFile;
  let hash = initialHash;
  const gateway: ExecApprovalsGateway = {
    get: vi.fn(async (): Promise<ExecApprovalsSnapshot> => ({ file, hash })),
    set: vi.fn(async ({ file: nextFile, baseHash }) => {
      if (baseHash !== hash) {
        throw new Error("base hash changed since last load");
      }
      file = nextFile;
      hash = hash + "+1";
      return { file, hash };
    }),
  };
  return { gateway, getFile: () => file };
}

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

describe("ApprovalController.resolveAlways", () => {
  it("reports canAllowAlways false and fails cleanly when no allowlist gateway was wired", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main");

    expect(controller.canAllowAlways).toBe(false);
    const result = await controller.resolveAlways("req-1", "git", { decision: "approve" });

    expect(result).toEqual({ ok: false, error: "当前环境不支持始终允许" });
    expect(requestSpy).not.toHaveBeenCalled();
  });

  it("writes the pattern to the allowlist THEN resolves the pending request", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const { gateway, getFile } = makeAllowlistGateway({ version: 1 });
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main", gateway);

    expect(controller.canAllowAlways).toBe(true);
    const result = await controller.resolveAlways("req-1", "git", { decision: "approve" });

    expect(result).toEqual({ ok: true });
    expect(getFile().agents?.metre?.allowlist).toEqual([{ pattern: "git" }]);
    expect(requestSpy).toHaveBeenCalledWith("thread.pending.resolve", {
      threadId: "agent:main:main",
      requestId: "req-1",
      resolution: { decision: "approve" },
      descendant: false,
    });
  });

  it("never resolves the pending request when the allowlist write fails", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const gateway: ExecApprovalsGateway = {
      get: vi.fn(async () => ({ file: { version: 1 }, hash: "h0" })),
      set: vi.fn(async () => {
        throw new Error("写入允许清单失败");
      }),
    };
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main", gateway);

    const result = await controller.resolveAlways("req-1", "git", { decision: "approve" });

    expect(result.ok).toBe(false);
    expect(requestSpy).not.toHaveBeenCalled();
  });

  it("skips the write and still resolves when the pattern is already listed", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const { gateway } = makeAllowlistGateway({
      version: 1,
      agents: { metre: { allowlist: [{ pattern: "git" }] } },
    });
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main", gateway);

    const result = await controller.resolveAlways("req-1", "git", { decision: "approve" });

    expect(result).toEqual({ ok: true });
    expect(gateway.set).not.toHaveBeenCalled();
    expect(requestSpy).toHaveBeenCalledWith("thread.pending.resolve", expect.objectContaining({ requestId: "req-1" }));
  });

  it("does not treat an argument-limited rule as unconditional permission", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const { gateway, getFile } = makeAllowlistGateway({
      version: 1,
      agents: { metre: { allowlist: [{ pattern: "git", argPattern: "^status$" }] } },
    });
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main", gateway);

    const result = await controller.resolveAlways("req-1", "git", { decision: "approve" });

    expect(result).toEqual({ ok: false, error: "已有的允许规则限制了参数，无法直接设为始终允许。请使用允许一次。" });
    expect(gateway.set).not.toHaveBeenCalled();
    expect(requestSpy).not.toHaveBeenCalled();
    expect(getFile().agents?.metre?.allowlist).toEqual([{ pattern: "git", argPattern: "^status$" }]);
  });

  function concurrentInsert(pattern: string) {
    const { gateway, getFile } = makeAllowlistGateway({ version: 1 });
    const rule = { pattern, argPattern: "^status$" };
    const set = vi.fn<ExecApprovalsGateway["set"]>((args) => gateway.set(args)).mockImplementationOnce(async (args) => {
      await gateway.set({
        file: { version: 1, agents: { metre: { allowlist: [rule] } } },
        baseHash: args.baseHash,
      });
      return gateway.set(args); // Original write now has a stale hash.
    });
    return { gateway: { ...gateway, set }, getFile, rule };
  }

  it("keeps approval pending when a conflicting writer adds only an argument-limited rule", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const { gateway } = concurrentInsert(" git ");
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main", gateway);

    const result = await controller.resolveAlways("req-1", "git", { decision: "approve" });

    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("限制了参数") });
    expect(gateway.set).toHaveBeenCalledTimes(1);
    expect(requestSpy).not.toHaveBeenCalled();
  });

  it("retries unrelated concurrent edits without dropping the other rule", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const { gateway, getFile, rule } = concurrentInsert("other");
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main", gateway);

    expect(await controller.resolveAlways("req-1", "git", { decision: "approve" })).toEqual({ ok: true });
    expect(getFile().agents?.metre?.allowlist).toEqual([rule, { pattern: "git" }]);
    expect(requestSpy).toHaveBeenCalledTimes(1);
  });

  it("recognizes an unrestricted rule even when a restricted rule appears first", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const { gateway } = makeAllowlistGateway({
      version: 1,
      agents: { metre: { allowlist: [{ pattern: "git", argPattern: "^status$" }, { pattern: "git" }] } },
    });
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main", gateway);

    expect(await controller.resolveAlways("req-1", "git", { decision: "approve" })).toEqual({ ok: true });
    expect(gateway.set).not.toHaveBeenCalled();
    expect(requestSpy).toHaveBeenCalledTimes(1);
  });

  it("rejects a blank pattern without touching the allowlist or resolving", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const { gateway } = makeAllowlistGateway({ version: 1 });
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main", gateway);

    const result = await controller.resolveAlways("req-1", "   ", { decision: "approve" });

    expect(result).toEqual({ ok: false, error: "无法识别要放行的命令" });
    expect(gateway.set).not.toHaveBeenCalled();
    expect(requestSpy).not.toHaveBeenCalled();
  });
});

it("ignores a pending response for another thread including its children", async () => {
  const controller = new ApprovalController(createPort(async () => ({
    threadId: "other",
    pending: [record({ threadId: "other" })],
    descendants: [record({ id: "child", threadId: "other-child" })],
  })), "agent:main:main");
  expect((await controller.refresh()).primary).toBeNull();
});

it("keeps only own direct records alongside explicit descendants", async () => {
  const controller = new ApprovalController(createPort(async () => ({
    pending: [record({ id: "foreign", threadId: "other" }), record({ id: "own" })],
    descendants: [record({ id: "child", threadId: "other-child", createdAt: 50 })],
  })), "agent:main:main");
  const queue = await controller.refresh();
  expect(queue.primary?.id).toBe("child");
  expect(queue.queued.map((item) => item.id)).toEqual(["own"]);
});

it("keeps valid approvals when a descendant list contains a null row", async () => {
  const controller = new ApprovalController(createPort(async () => ({
    pending: [record()],
    descendants: [null, record({ threadId: "child", id: "child-1", createdAt: 200 })],
  })), "agent:main:main");

  const queue = await controller.refresh();
  expect(queue.primary?.id).toBe("req-1");
  expect(queue.queued.map((row) => row.id)).toEqual(["child-1"]);
});

it("skips unaddressable requests before choosing the primary approval", async () => {
  const controller = new ApprovalController(createPort(async () => ({
    pending: [record({ id: "", createdAt: 1 }), record()],
    descendants: [record({ threadId: "", id: "orphan", createdAt: 2 })],
  })), "agent:main:main");

  const queue = await controller.refresh();
  expect(queue.primary?.id).toBe("req-1");
  expect(queue.queued).toEqual([]);
});
