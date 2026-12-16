import { describe, expect, it, vi } from "vitest";

import { MemoryEditorBridge, type MemoryEditorRpc } from "./memory-editor-bridge.js";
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
