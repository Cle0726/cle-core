// K6-16 checkpoint controller tests.
import { describe, expect, it, vi } from "vitest";
import { createCheckpointController } from "./checkpoint-controller.ts";

const KEY = "agent:main:main";
const ENTRY = "entry-1";

function harness() {
  const calls: { method: string; params: Record<string, unknown>; timeout?: number }[] = [];
  const request = vi.fn(
    async (method: string, params: Record<string, unknown>, timeout?: number) => {
      calls.push({ method, params, timeout });
      if (method === "pinkie.checkpoint.list") {
        return { ok: true, turns: [{ turn: 2 }], running: false };
      }
      if (method === "pinkie.checkpoint.preview") {
        return {
          ok: true,
          turn: 2,
          restore: [{ path: "a", action: "modify" }],
          conflicts: [{ path: "b", action: "delete" }],
          unrecoverable: [{ path: "c", reason: "too-large" }],
          auditIncomplete: [1],
          text: "草稿",
        };
      }
      if (method === "pinkie.checkpoint.restore") {
        return { ok: true, turn: 2, restored: 3 };
      }
      return { ok: true };
    },
  );
  const reload = vi.fn(async () => {});
  const fill = vi.fn();
  const controller = createCheckpointController({
    request,
    onHistoryReload: reload,
    onDraftFill: fill,
  });
  return { controller, calls, reload, fill, request };
}

describe("createCheckpointController", () => {
  it("loads the checkpoint list without opening a preview", async () => {
    const h = harness();
    await h.controller.load(KEY);
    expect(h.calls).toEqual([
      {
        method: "pinkie.checkpoint.list",
        params: { sessionKey: KEY },
        timeout: 20_000,
      },
    ]);
    expect(h.controller.getSnapshot().turns).toEqual([{ turn: 2 }]);
    expect(h.controller.getSnapshot().preview).toBeNull();
    expect(h.controller.getSnapshot().loading).toBe(false);
  });

  it("previews a plan and normalizes partial groups", async () => {
    const h = harness();
    await h.controller.preview(KEY, ENTRY);
    expect(h.calls[0]).toEqual({
      method: "pinkie.checkpoint.preview",
      params: { sessionKey: KEY, assistantEntryId: ENTRY },
      timeout: undefined,
    });
    const plan = h.controller.getSnapshot().preview;
    expect(plan?.turn).toBe(2);
    expect(plan?.restore).toHaveLength(1);
    expect(plan?.conflicts).toHaveLength(1);
    expect(plan?.unrecoverable).toHaveLength(1);
    expect(plan?.auditIncomplete).toEqual([1]);
    expect(plan?.text).toBe("草稿");
    expect(h.controller.getSnapshot().busy).toBe(false);
  });

  it("refuses a preview while a run is active", async () => {
    const calls: string[] = [];
    const controller = createCheckpointController({
      request: async (method) => {
        calls.push(method);
        if (method === "pinkie.checkpoint.list") {
          return { ok: true, turns: [], running: true };
        }
        return { ok: true };
      },
    });
    await controller.load(KEY);
    await controller.preview(KEY, ENTRY);
    expect(calls).toEqual(["pinkie.checkpoint.list"]);
    expect(controller.getSnapshot().status).toBe("先停下再回退");
  });

  it("restores with chosen overwrite paths, reloads history and fills the draft", async () => {
    const h = harness();
    await h.controller.preview(KEY, ENTRY);
    await h.controller.confirm(KEY, ENTRY, ["b"]);
    expect(h.calls[1]).toEqual({
      method: "pinkie.checkpoint.restore",
      params: { sessionKey: KEY, assistantEntryId: ENTRY, overwrite: ["b"] },
      timeout: 60_000,
    });
    expect(h.reload).toHaveBeenCalledWith(KEY);
    expect(h.fill).toHaveBeenCalledWith("草稿");
    expect(h.controller.getSnapshot().status).toBe("已回到第 2 轮之前，还原了 3 个文件");
    expect(h.controller.getSnapshot().preview).toBeNull();
  });

  it("surfaces a restore failure in Chinese and keeps the plan open for retry", async () => {
    const h = harness();
    await h.controller.preview(KEY, ENTRY);
    h.request.mockImplementationOnce(async () => ({ ok: false, error: "会话已变化，请重试" }));
    await h.controller.confirm(KEY, ENTRY, []);
    expect(h.controller.getSnapshot().error).toBe("会话已变化，请重试");
    expect(h.controller.getSnapshot().preview).not.toBeNull();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("dismiss clears the preview without touching the gateway", async () => {
    const h = harness();
    await h.controller.preview(KEY, ENTRY);
    const before = h.calls.length;
    h.controller.dismiss();
    expect(h.calls).toHaveLength(before);
    expect(h.controller.getSnapshot().preview).toBeNull();
  });
});
