import { describe, expect, it, vi } from "vitest";

import { bindMemoryEditorLive } from "./memory-editor-wire.js";
import type { MemoryEditorRpc } from "./memory-editor-bridge.js";
import type { MemoryItem } from "../components/memory-editor/memory-editor-state.js";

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

function makeRpc() {
  const rpc: MemoryEditorRpc = {
    async request() {
      throw new Error("Unexpected memory editor request");
    },
  };
  const requestSpy = vi.spyOn(rpc, "request");
  return Object.assign(rpc, { requestSpy });
}

const SESSION_KEY = "session-abc";

function makeBound(options: {
  readonly rpc: MemoryEditorRpc;
  readonly connectionState?: string;
}) {
  const target = new EventTarget();
  const onChange = vi.fn();
  let connectionState = options.connectionState ?? "connected";
  const handle = bindMemoryEditorLive({
    target,
    rpc: options.rpc,
    getConnectionState: () => connectionState,
    onChange,
    initialSessionKey: SESSION_KEY,
  });
  return {
    target,
    onChange,
    handle,
    setConnectionState: (next: string): void => {
      connectionState = next;
    },
  };
}

describe("bindMemoryEditorLive", () => {
  it("syncContext updates sessionKey and locked on snapshot and triggers onChange", () => {
    const { handle, onChange } = makeBound({ rpc: makeRpc() });
    onChange.mockClear();

    handle.syncContext({ sessionKey: "session-xyz", locked: true });

    const snapshot = handle.getModelFields().memoryEditor;
    expect(snapshot.sessionKey).toBe("session-xyz");
    expect(snapshot.locked).toBe(true);
    expect(onChange).toHaveBeenCalled();
  });

  it("metre-memory-open loads only when connected and populates items", async () => {
    const rpc = makeRpc();
    const item = makeItem();
    rpc.requestSpy.mockResolvedValueOnce({ ok: true, items: [item] });
    const { target, setConnectionState, handle } = makeBound({ rpc, connectionState: "disconnected" });

    target.dispatchEvent(new Event("metre-memory-open"));
    await Promise.resolve();
    expect(rpc.request).not.toHaveBeenCalled();

    setConnectionState("connected");
    target.dispatchEvent(new Event("metre-memory-open"));
    await Promise.resolve();
    await Promise.resolve();

    expect(rpc.request).toHaveBeenCalledWith("pinkie.metre.memory", {
      sessionKey: SESSION_KEY,
      action: "list",
    });
    expect(handle.getModelFields().memoryEditor.items).toEqual([item]);
  });

  it("memory-edit-committed edits the item; RPC failure surfaces a Chinese error", async () => {
    const rpc = makeRpc();
    const original = makeItem();
    const edited = makeItem({ text: "更新后的内容" });
    rpc.requestSpy.mockResolvedValueOnce({ ok: true, items: [original] });
    const { target, handle } = makeBound({ rpc });

    target.dispatchEvent(new Event("metre-memory-open"));
    await Promise.resolve();
    await Promise.resolve();

    rpc.requestSpy.mockResolvedValueOnce({ ok: true, item: edited });
    target.dispatchEvent(
      new CustomEvent("memory-edit-committed", { detail: { id: "mem-1", text: "更新后的内容" } }),
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(rpc.request).toHaveBeenCalledWith("pinkie.metre.memory", {
      sessionKey: SESSION_KEY,
      action: "edit",
      id: "mem-1",
      text: "更新后的内容",
    });
    expect(handle.getModelFields().memoryEditor.items).toEqual([edited]);

    rpc.requestSpy.mockRejectedValueOnce(new Error("boom"));
    target.dispatchEvent(
      new CustomEvent("memory-edit-committed", { detail: { id: "mem-1", text: "再次更新" } }),
    );
    await Promise.resolve();
    await Promise.resolve();

    const error = handle.getModelFields().memoryEditor.error;
    expect(error).toBeTruthy();
    expect(error).toMatch(/[一-龥]/);
  });

  it("metre-memory-pin / metre-memory-delete call pin/delete; metre-memory-clear-error clears error", async () => {
    const rpc = makeRpc();
    const pinned = makeItem({ pinned: true });
    rpc.requestSpy.mockResolvedValueOnce({ ok: true, items: [makeItem()] });
    const { target, handle } = makeBound({ rpc });

    await handle.loadIfConnected();

    rpc.requestSpy.mockResolvedValueOnce({ ok: true, item: pinned });
    target.dispatchEvent(
      new CustomEvent("metre-memory-pin", { detail: { id: "mem-1", pinned: true } }),
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(rpc.request).toHaveBeenCalledWith("pinkie.metre.memory", {
      sessionKey: SESSION_KEY,
      action: "pin",
      id: "mem-1",
      pinned: true,
    });
    expect(handle.getModelFields().memoryEditor.items).toEqual([pinned]);

    rpc.requestSpy.mockResolvedValueOnce({ ok: true });
    target.dispatchEvent(new CustomEvent("metre-memory-delete", { detail: { id: "mem-1" } }));
    await Promise.resolve();
    await Promise.resolve();

    expect(rpc.request).toHaveBeenCalledWith("pinkie.metre.memory", {
      sessionKey: SESSION_KEY,
      action: "delete",
      id: "mem-1",
    });
    expect(handle.getModelFields().memoryEditor.items).toEqual([]);

    rpc.requestSpy.mockRejectedValueOnce(new Error("boom"));
    target.dispatchEvent(new CustomEvent("metre-memory-delete", { detail: { id: "mem-1" } }));
    await Promise.resolve();
    await Promise.resolve();
    expect(handle.getModelFields().memoryEditor.error).toBeTruthy();

    target.dispatchEvent(new Event("metre-memory-clear-error"));
    expect(handle.getModelFields().memoryEditor.error).toBeNull();
  });

  it("unknown-method error flips supported to false and subsequent events make 0 RPC calls", async () => {
    const rpc = makeRpc();
    rpc.requestSpy.mockRejectedValueOnce({ code: -32601, message: "method not found" });
    const { target, handle } = makeBound({ rpc });

    target.dispatchEvent(new Event("metre-memory-open"));
    await Promise.resolve();
    await Promise.resolve();

    const snapshot = handle.getModelFields().memoryEditor;
    expect(snapshot.supported).toBe(false);
    expect(snapshot.error).toBeTruthy();
    expect(snapshot.error).toMatch(/[一-龥]/);

    rpc.requestSpy.mockClear();
    target.dispatchEvent(
      new CustomEvent("memory-edit-committed", { detail: { id: "mem-1", text: "x" } }),
    );
    target.dispatchEvent(
      new CustomEvent("metre-memory-pin", { detail: { id: "mem-1", pinned: true } }),
    );
    target.dispatchEvent(new CustomEvent("metre-memory-delete", { detail: { id: "mem-1" } }));
    await Promise.resolve();
    await Promise.resolve();

    expect(rpc.request).not.toHaveBeenCalled();
  });

  it("dispose removes all listeners and stops notifying onChange", async () => {
    const rpc = makeRpc();
    rpc.requestSpy.mockResolvedValue({ ok: true, items: [] });
    const { target, handle, onChange } = makeBound({ rpc });

    handle.dispose();
    onChange.mockClear();
    rpc.requestSpy.mockClear();

    target.dispatchEvent(new Event("metre-memory-open"));
    target.dispatchEvent(
      new CustomEvent("memory-edit-committed", { detail: { id: "mem-1", text: "x" } }),
    );
    target.dispatchEvent(
      new CustomEvent("metre-memory-pin", { detail: { id: "mem-1", pinned: true } }),
    );
    target.dispatchEvent(new CustomEvent("metre-memory-delete", { detail: { id: "mem-1" } }));
    target.dispatchEvent(new Event("metre-memory-clear-error"));
    await Promise.resolve();
    await Promise.resolve();

    expect(rpc.request).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();

    handle.syncContext({ sessionKey: "whatever", locked: true });
    expect(onChange).not.toHaveBeenCalled();
  });
});
