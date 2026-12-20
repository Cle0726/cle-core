import { describe, expect, it, vi } from "vitest";

import { MemoryEditorBridge, type MemoryEditorRpc } from "./memory-editor-bridge.js";
import { bindMemoryEditorLive } from "./memory-editor-wire.js";
import { MAX_MEMORY_TEXT_LENGTH, type MemoryItem } from "../components/memory-editor/memory-editor-state.js";

function makeItem(overrides: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id: "mem-1",
    category: "general",
    categoryName: "通用",
    text: "记住这件事",
    pinned: false,
    updatedAt: 1,
    ...overrides,
  };
}

function makeRpc(): MemoryEditorRpc & { request: ReturnType<typeof vi.fn> } {
  return { request: vi.fn() as unknown as MemoryEditorRpc["request"] & ReturnType<typeof vi.fn> };
}

const SESSION_KEY = "session-abc";

describe("MemoryEditorBridge.load", () => {
  it("requests the list action and populates items, toggling loading cleanly", async () => {
    const rpc = makeRpc();
    const item = makeItem();
    rpc.request.mockResolvedValueOnce({ ok: true, items: [item] });
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);

    const loadPromise = bridge.load();
    expect(bridge.getSnapshot().loading).toBe(true);
    await loadPromise;

    expect(rpc.request).toHaveBeenCalledWith("pinkie.metre.memory", {
      sessionKey: SESSION_KEY,
      action: "list",
    });
    const snapshot = bridge.getSnapshot();
    expect(snapshot.loading).toBe(false);
    expect(snapshot.items).toEqual([item]);
    expect(snapshot.error).toBeNull();
  });

  it("passes category when provided", async () => {
    const rpc = makeRpc();
    rpc.request.mockResolvedValueOnce({ ok: true, items: [] });
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);

    await bridge.load("project");

    expect(rpc.request).toHaveBeenCalledWith("pinkie.metre.memory", {
      sessionKey: SESSION_KEY,
      action: "list",
      category: "project",
    });
  });

  it("surfaces a non-empty Chinese error on failure without corrupting items", async () => {
    const rpc = makeRpc();
    const existing = makeItem();
    rpc.request.mockResolvedValueOnce({ ok: true, items: [existing] });
    rpc.request.mockRejectedValueOnce(new Error("boom"));
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);

    await bridge.load();
    await bridge.load();

    const snapshot = bridge.getSnapshot();
    expect(snapshot.error).toBeTruthy();
    expect(snapshot.error).toMatch(/[一-龥]/);
    expect(snapshot.items).toEqual([existing]);
    expect(snapshot.loading).toBe(false);
    expect(snapshot.supported).toBe(true);
  });

  it("blocks when locked, making 0 RPC calls, and sets a Chinese lock error", async () => {
    const rpc = makeRpc();
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    bridge.setLocked(true);

    await bridge.load();

    expect(rpc.request).not.toHaveBeenCalled();
    const snapshot = bridge.getSnapshot();
    expect(snapshot.error).toBeTruthy();
    expect(snapshot.error).toMatch(/[一-龥]/);
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("MemoryEditorBridge list/edit ordering", () => {
  it("keeps a confirmed edit while applying other rows and order from an older list", async () => {
    const rpc = makeRpc();
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    const old = makeItem();
    const saved = makeItem({ text: "已确认的新文本", updatedAt: 2 });
    const gone = makeItem({ id: "gone" });
    const neighbour = makeItem({ id: "neighbour" });
    const remoteNeighbour = { ...neighbour, text: "其他行的更新" };
    const added = makeItem({ id: "added" });
    const late = deferred<{ items: MemoryItem[] }>();
    rpc.request
      .mockResolvedValueOnce({ items: [old, gone, neighbour] })
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce({ item: saved });
    await bridge.load();
    const pending = bridge.load();
    await bridge.editItem(old.id, saved.text);
    late.resolve({ items: [added, remoteNeighbour, old] });
    await pending;
    expect(bridge.getSnapshot().items).toEqual([added, remoteNeighbour, saved]);

    // A later load is authoritative, including remote modifications and removals.
    const remote = makeItem({ text: "下次读取的文本", updatedAt: 3 });
    rpc.request
      .mockResolvedValueOnce({ items: [remote] })
      .mockResolvedValueOnce({ items: [] });
    await bridge.load();
    expect(bridge.getSnapshot().items).toEqual([remote]);
    await bridge.load();
    expect(bridge.getSnapshot().items).toEqual([]);
  });

  it.each(["general", "rule"])("keeps a missing confirmed row only within its category (%s)", async (category) => {
    const rpc = makeRpc();
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    const saved = makeItem({ text: "已保存" });
    const late = deferred<{ items: MemoryItem[] }>();
    rpc.request
      .mockResolvedValueOnce({ items: [makeItem()] })
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce({ item: saved });
    await bridge.load();
    const pending = bridge.load(category);
    await bridge.editItem(saved.id, saved.text);
    late.resolve({ items: [] });
    await pending;
    expect(bridge.getSnapshot().items).toEqual(category === saved.category ? [saved] : []);
  });

  it("does not protect a failed edit and protects its confirmed retry", async () => {
    const rpc = makeRpc();
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    const original = makeItem();
    const remote = makeItem({ text: "服务端已有文本" });
    const retry = makeItem({ text: "重试成功文本" });
    const first = deferred<{ items: MemoryItem[] }>();
    const second = deferred<{ items: MemoryItem[] }>();
    rpc.request
      .mockResolvedValueOnce({ items: [original] })
      .mockReturnValueOnce(first.promise)
      .mockRejectedValueOnce(new Error("edit failed"))
      .mockReturnValueOnce(second.promise)
      .mockResolvedValueOnce({ item: retry });
    await bridge.load();
    const pending = bridge.load();
    await bridge.editItem(original.id, "未保存");
    first.resolve({ items: [remote] });
    await pending;
    expect(bridge.getSnapshot().items).toEqual([remote]);
    expect(bridge.getSnapshot().error).toBeTruthy();

    const refresh = bridge.load();
    await bridge.editItem(original.id, retry.text);
    second.resolve({ items: [original] });
    await refresh;
    expect(bridge.getSnapshot().items).toEqual([retry]);
    expect(bridge.getSnapshot().error).toBeNull();
  });

  it("does not let a previous session's reads or saves overwrite a matching id", async () => {
    const rpc = makeRpc();
    const bridge = new MemoryEditorBridge(rpc, "session-a");
    const oldRead = deferred<{ items: MemoryItem[] }>();
    const oldSave = deferred<{ item: MemoryItem }>();
    const other = makeItem({ text: "属于 B" });
    rpc.request
      .mockResolvedValueOnce({ items: [makeItem()] })
      .mockReturnValueOnce(oldRead.promise)
      .mockReturnValueOnce(oldSave.promise)
      .mockResolvedValueOnce({ items: [other] });
    await bridge.load();
    const read = bridge.load();
    const save = bridge.editItem("mem-1", "属于 A");
    bridge.setSessionKey("session-b");
    expect(bridge.getSnapshot().items).toEqual([]);
    await bridge.load();
    oldSave.resolve({ item: makeItem({ text: "属于 A" }) });
    oldRead.resolve({ items: [makeItem()] });
    await Promise.all([read, save]);
    expect(bridge.getSnapshot().items).toEqual([other]);
    expect(bridge.getSnapshot().busyIds.size).toBe(0);
  });

  it("does not restore a previous list after a newer category load completes", async () => {
    const rpc = makeRpc();
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    const late = deferred<{ items: MemoryItem[] }>();
    const categoryItem = makeItem({ id: "rule-1", category: "rule" });
    rpc.request
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce({ items: [categoryItem] });
    const old = bridge.load();
    await bridge.load("rule");
    late.resolve({ items: [makeItem()] });
    await old;
    expect(bridge.getSnapshot().items).toEqual([categoryItem]);
  });
});

describe("MemoryEditorBridge session at dispatch", () => {
  const operations = [
    ["list", (bridge: MemoryEditorBridge) => bridge.load("general")],
    ["edit", (bridge: MemoryEditorBridge) => bridge.editItem("shared-id", "draft")],
    ["pin", (bridge: MemoryEditorBridge) => bridge.togglePin("shared-id", true)],
    ["delete", (bridge: MemoryEditorBridge) => bridge.deleteItem("shared-id")],
  ] as const;

  for (const [action, run] of operations) {
    it.each([false, true])(`cancels undispatched ${action} on navigation (round trip: %s)`, async (back) => {
      const rpc = makeRpc();
      const bridge = new MemoryEditorBridge(rpc, "fixture-a");
      const unsubscribe = bridge.subscribe(() => {
        const snapshot = bridge.getSnapshot();
        if (!snapshot.loading && !snapshot.busyIds.has("shared-id")) {
          return;
        }
        unsubscribe();
        bridge.setSessionKey("fixture-b");
        if (back) {
          bridge.setSessionKey("fixture-a");
        }
      });
      await run(bridge);
      expect(rpc.request).not.toHaveBeenCalled();
      const current = back ? "fixture-a" : "fixture-b";
      expect(bridge.getSnapshot()).toMatchObject({
        sessionKey: current, loading: false, error: null, items: [],
      });
      expect(bridge.getSnapshot().busyIds.size).toBe(0);

      // Navigation does not itself start a fresh read. Explicitly opening still does.
      const item = makeItem({ id: "shared-id", text: "current fixture" });
      rpc.request.mockResolvedValueOnce({ items: [item] });
      await bridge.load();
      expect(rpc.request).toHaveBeenCalledTimes(1);
      expect(rpc.request).toHaveBeenCalledWith("pinkie.metre.memory", { action: "list", sessionKey: current });
      expect(bridge.getSnapshot().items).toEqual([item]);
    });
  }
});

describe("memory editor wire disposal", () => {
  it.each([
    ["metre-memory-open", undefined],
    ["memory-edit-committed", { id: "shared", text: "draft" }],
    ["metre-memory-pin", { id: "shared", pinned: true }],
    ["metre-memory-delete", { id: "shared" }],
  ] as const)("retires an undispatched %s even during its synchronous busy notification", async (event, detail) => {
    const rpc = makeRpc();
    const target = new EventTarget();
    const wire = bindMemoryEditorLive({
      target,
      rpc,
      initialSessionKey: "fixture-a",
      getConnectionState: () => "connected",
      onChange: () => wire.dispose(),
    });
    target.dispatchEvent(new CustomEvent(event, { detail }));
    await Promise.resolve();
    expect(rpc.request).not.toHaveBeenCalled();
    const retired = wire.getModelFields().memoryEditor;
    expect(retired.items).toEqual([]);
    expect(retired.loading).toBe(false);
    expect(retired.busyIds.size).toBe(0);
  });

  it("drops a retired wire's already-sent reply without cancelling the next wire", async () => {
    const rpc = makeRpc();
    const target = new EventTarget();
    const pending = deferred<{ items: MemoryItem[] }>();
    const nextItem = makeItem({ text: "second fixture" });
    rpc.request.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ items: [nextItem] });
    const options = { target, rpc, getConnectionState: () => "connected", onChange: vi.fn() };
    const old = bindMemoryEditorLive({ ...options, initialSessionKey: "fixture-a" });
    const previouslySent = old.loadIfConnected();
    old.dispose();
    const next = bindMemoryEditorLive({ ...options, initialSessionKey: "fixture-b" });
    await next.loadIfConnected();
    pending.resolve({ items: [makeItem({ text: "old fixture" })] });
    await previouslySent;

    expect(rpc.request).toHaveBeenNthCalledWith(1, "pinkie.metre.memory", { action: "list", sessionKey: "fixture-a" });
    expect(rpc.request).toHaveBeenNthCalledWith(2, "pinkie.metre.memory", { action: "list", sessionKey: "fixture-b" });
    expect(old.getModelFields().memoryEditor.items).toEqual([]);
    expect(next.getModelFields().memoryEditor.items).toEqual([nextItem]);
    old.dispose();
    await old.getBridge().editItem("shared", "retired");
    expect(rpc.request).toHaveBeenCalledTimes(2);
  });
});

describe("MemoryEditorBridge capability degradation", () => {
  it("flips supported to false on an unknown-method error and blocks subsequent writes", async () => {
    const rpc = makeRpc();
    rpc.request.mockRejectedValueOnce({ code: -32601, message: "Unknown method" });
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);

    await bridge.load();

    let snapshot = bridge.getSnapshot();
    expect(snapshot.supported).toBe(false);
    expect(snapshot.error).toBeTruthy();
    expect(snapshot.error).toMatch(/[一-龥]/);

    rpc.request.mockClear();

    await bridge.editItem("mem-1", "新文本");
    await bridge.togglePin("mem-1", true);
    await bridge.deleteItem("mem-1");

    expect(rpc.request).not.toHaveBeenCalled();
    snapshot = bridge.getSnapshot();
    expect(snapshot.error).toBeTruthy();
  });
});

describe("MemoryEditorBridge.editItem", () => {
  it("requests the edit action with trimmed text and updates the item", async () => {
    const rpc = makeRpc();
    const original = makeItem({ text: "旧文本" });
    const updated = makeItem({ text: "新文本", updatedAt: 2 });
    rpc.request.mockResolvedValueOnce({ ok: true, items: [original] });
    rpc.request.mockResolvedValueOnce({ ok: true, item: updated });
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    await bridge.load();

    await bridge.editItem("mem-1", "  新文本  ");

    expect(rpc.request).toHaveBeenLastCalledWith("pinkie.metre.memory", {
      sessionKey: SESSION_KEY,
      action: "edit",
      id: "mem-1",
      text: "新文本",
    });
    expect(bridge.getSnapshot().items).toEqual([updated]);
    expect(bridge.getSnapshot().error).toBeNull();
  });

  it("rejects a blank draft with 0 RPC calls and a Chinese error", async () => {
    const rpc = makeRpc();
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);

    await bridge.editItem("mem-1", "   ");

    expect(rpc.request).not.toHaveBeenCalled();
    expect(bridge.getSnapshot().error).toBeTruthy();
    expect(bridge.getSnapshot().error).toMatch(/[一-龥]/);
  });

  it("rejects text longer than MAX_MEMORY_TEXT_LENGTH with 0 RPC calls", async () => {
    const rpc = makeRpc();
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    const tooLong = "a".repeat(MAX_MEMORY_TEXT_LENGTH + 1);

    await bridge.editItem("mem-1", tooLong);

    expect(rpc.request).not.toHaveBeenCalled();
    expect(bridge.getSnapshot().error).toBeTruthy();
  });

  it("surfaces an error on failure without corrupting existing items", async () => {
    const rpc = makeRpc();
    const existing = makeItem();
    rpc.request.mockResolvedValueOnce({ ok: true, items: [existing] });
    rpc.request.mockRejectedValueOnce(new Error("boom"));
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    await bridge.load();

    await bridge.editItem("mem-1", "新文本");

    const snapshot = bridge.getSnapshot();
    expect(snapshot.error).toBeTruthy();
    expect(snapshot.items).toEqual([existing]);
  });

  it("blocks when locked with 0 RPC calls", async () => {
    const rpc = makeRpc();
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    bridge.setLocked(true);

    await bridge.editItem("mem-1", "新文本");

    expect(rpc.request).not.toHaveBeenCalled();
    expect(bridge.getSnapshot().error).toBeTruthy();
  });
});

describe("MemoryEditorBridge.togglePin", () => {
  it("requests the pin action and updates the item", async () => {
    const rpc = makeRpc();
    const original = makeItem({ pinned: false });
    const updated = makeItem({ pinned: true });
    rpc.request.mockResolvedValueOnce({ ok: true, items: [original] });
    rpc.request.mockResolvedValueOnce({ ok: true, item: updated });
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    await bridge.load();

    await bridge.togglePin("mem-1", true);

    expect(rpc.request).toHaveBeenLastCalledWith("pinkie.metre.memory", {
      sessionKey: SESSION_KEY,
      action: "pin",
      id: "mem-1",
      pinned: true,
    });
    expect(bridge.getSnapshot().items).toEqual([updated]);
  });

  it("surfaces an error on failure without corrupting items", async () => {
    const rpc = makeRpc();
    const existing = makeItem();
    rpc.request.mockResolvedValueOnce({ ok: true, items: [existing] });
    rpc.request.mockRejectedValueOnce(new Error("boom"));
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    await bridge.load();

    await bridge.togglePin("mem-1", true);

    const snapshot = bridge.getSnapshot();
    expect(snapshot.error).toBeTruthy();
    expect(snapshot.items).toEqual([existing]);
  });

  it("blocks when locked with 0 RPC calls", async () => {
    const rpc = makeRpc();
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    bridge.setLocked(true);

    await bridge.togglePin("mem-1", true);

    expect(rpc.request).not.toHaveBeenCalled();
  });
});

describe("MemoryEditorBridge.deleteItem", () => {
  it("requests the delete action and removes the item", async () => {
    const rpc = makeRpc();
    const existing = makeItem();
    rpc.request.mockResolvedValueOnce({ ok: true, items: [existing] });
    rpc.request.mockResolvedValueOnce({ ok: true, item: existing });
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    await bridge.load();

    await bridge.deleteItem("mem-1");

    expect(rpc.request).toHaveBeenLastCalledWith("pinkie.metre.memory", {
      sessionKey: SESSION_KEY,
      action: "delete",
      id: "mem-1",
    });
    expect(bridge.getSnapshot().items).toEqual([]);
  });

  it("surfaces an error on failure without corrupting items", async () => {
    const rpc = makeRpc();
    const existing = makeItem();
    rpc.request.mockResolvedValueOnce({ ok: true, items: [existing] });
    rpc.request.mockRejectedValueOnce(new Error("boom"));
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    await bridge.load();

    await bridge.deleteItem("mem-1");

    const snapshot = bridge.getSnapshot();
    expect(snapshot.error).toBeTruthy();
    expect(snapshot.items).toEqual([existing]);
  });

  it("blocks when locked with 0 RPC calls", async () => {
    const rpc = makeRpc();
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    bridge.setLocked(true);

    await bridge.deleteItem("mem-1");

    expect(rpc.request).not.toHaveBeenCalled();
  });
});

describe("MemoryEditorBridge lock gate", () => {
  it("blocks load/edit/pin/delete with 0 RPC calls while locked", async () => {
    const rpc = makeRpc();
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    bridge.setLocked(true);

    await bridge.load();
    await bridge.editItem("mem-1", "文本");
    await bridge.togglePin("mem-1", true);
    await bridge.deleteItem("mem-1");

    expect(rpc.request).not.toHaveBeenCalled();
  });
});

describe("memory lock during synchronous notification", () => {
  it.each(["list", "edit", "pin", "delete"])("stops %s before dispatch and resets busy state", async (action) => {
    const rpc = makeRpc();
    const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
    const unsubscribe = bridge.subscribe(() => bridge.setLocked(true));
    switch (action) {
      case "list": await bridge.load(); break;
      case "edit": await bridge.editItem("mem-1", "修改"); break;
      case "pin": await bridge.togglePin("mem-1", true); break;
      case "delete": await bridge.deleteItem("mem-1"); break;
    }
    expect(rpc.request).not.toHaveBeenCalled();
    expect(bridge.getSnapshot().loading).toBe(false);
    expect(bridge.getSnapshot().busyIds.size).toBe(0);
    expect(bridge.getSnapshot().error).toMatch(/锁/);
    unsubscribe();
    bridge.setLocked(false);
    rpc.request.mockResolvedValueOnce({ items: [makeItem()] });
    await bridge.load();
    expect(bridge.getSnapshot().items).toHaveLength(1);
    expect(bridge.getSnapshot().error).toBeNull();
  });
});

it("orders edits to one item without blocking other rows", async () => {
  const rpc = makeRpc();
  const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
  const first = deferred<{ item: MemoryItem }>();
  rpc.request.mockResolvedValueOnce({ items: [makeItem()] })
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce({ item: makeItem({ id: "other" }) })
    .mockResolvedValueOnce({ item: makeItem({ text: "last" }) });
  await bridge.load();
  const save = bridge.editItem("mem-1", "first");
  const next = bridge.editItem("mem-1", "last");
  await bridge.togglePin("other", true);
  expect(rpc.request).toHaveBeenCalledTimes(3);
  expect(bridge.getSnapshot().busyIds.has("mem-1")).toBe(true);
  first.resolve({ item: makeItem({ text: "first" }) });
  await Promise.all([save, next]);
  expect(bridge.getSnapshot().items[0]?.text).toBe("last");
  expect(bridge.getSnapshot().busyIds.size).toBe(0);
});

it("drops queued changes when the session changes before dispatch", async () => {
  const rpc = makeRpc();
  const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
  const first = deferred<{ item: MemoryItem }>();
  rpc.request.mockReturnValueOnce(first.promise);
  const save = bridge.editItem("mem-1", "first");
  const remove = bridge.deleteItem("mem-1");
  bridge.setSessionKey("new");
  first.resolve({ item: makeItem() });
  await Promise.all([save, remove]);
  expect(rpc.request).toHaveBeenCalledOnce();
});

it("rechecks the lock before sending a queued pin", async () => {
  const rpc = makeRpc();
  const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
  const first = deferred<{ item: MemoryItem }>();
  rpc.request.mockReturnValueOnce(first.promise);
  const edit = bridge.editItem("mem-1", "edited");
  const pin = bridge.togglePin("mem-1", true);
  bridge.setLocked(true);
  first.resolve({ item: makeItem() });
  await Promise.all([edit, pin]);
  expect(rpc.request).toHaveBeenCalledOnce();
  expect(bridge.getSnapshot().error).toContain("锁");
  expect(bridge.getSnapshot().busyIds.size).toBe(0);
});

it("releases a row for a queued retry after a rejected save", async () => {
  const rpc = makeRpc();
  const bridge = new MemoryEditorBridge(rpc, SESSION_KEY);
  rpc.request.mockRejectedValueOnce(new Error("failed")).mockResolvedValueOnce({ item: makeItem() });
  await Promise.all([bridge.editItem("mem-1", "first"), bridge.editItem("mem-1", "retry")]);
  expect(rpc.request).toHaveBeenCalledTimes(2);
  expect(bridge.getSnapshot().error).toBeNull();
  expect(bridge.getSnapshot().busyIds.size).toBe(0);
});
