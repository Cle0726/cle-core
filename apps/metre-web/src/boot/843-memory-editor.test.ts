import { describe, expect, it, vi } from "vitest";
import { install } from "./843-memory-editor.js";

const OPEN = () => new Event("metre-memory-open");

describe("standalone memory editor boot", () => {
  it("uses live session and connection state; teardown removes the listener", async () => {
    const target = new EventTarget();
    const request = vi.fn().mockResolvedValue({ ok: true, items: [] });
    const rpc = { request };
    let connection = "disconnected";
    const live = install({ target, getConnectionState: () => connection, onChange: vi.fn() });

    live.sync({ rpc, sessionKey: "agent:alice", locked: false });
    target.dispatchEvent(OPEN());
    expect(request).not.toHaveBeenCalled();

    connection = "connected";
    live.sync({ rpc, sessionKey: "agent:alice", locked: true });
    target.dispatchEvent(OPEN());
    expect(request).not.toHaveBeenCalled();
    expect(live.getSnapshot()?.locked).toBe(true);

    live.sync({ rpc, sessionKey: "agent:alice", locked: false });
    target.dispatchEvent(OPEN());
    await vi.waitFor(() => expect(live.getSnapshot()?.loading).toBe(false));
    expect(request).toHaveBeenCalledExactlyOnceWith("pinkie.metre.memory", {
      sessionKey: "agent:alice",
      action: "list",
    });

    live.dispose();
    target.dispatchEvent(OPEN());
    expect(request).toHaveBeenCalledTimes(1);
    expect(live.getSnapshot()).toBeNull();

    live.sync({ rpc, sessionKey: "agent:alice", locked: false });
    target.dispatchEvent(OPEN());
    expect(request).toHaveBeenCalledTimes(2);
    live.dispose();
  });

  it("does not paint the previous session's pending response after changing sessions", async () => {
    const target = new EventTarget();
    const onChange = vi.fn();
    let resolvePending!: (result: unknown) => void;
    const pending = new Promise<unknown>((resolve) => { resolvePending = resolve; });
    const oldRpc = { request: vi.fn().mockReturnValue(pending) };
    const nextRpc = { request: vi.fn().mockResolvedValue({ ok: true, items: [] }) };
    const live = install({ target, getConnectionState: () => "connected", onChange });

    live.sync({ rpc: oldRpc, sessionKey: "agent:alice", locked: false });
    target.dispatchEvent(OPEN());
    expect(live.getSnapshot()?.loading).toBe(true);

    live.sync({ rpc: nextRpc, sessionKey: "agent:bob", locked: false });
    onChange.mockClear();
    resolvePending({
      ok: true,
      items: [{
        id: "mem-alice",
        category: "general",
        categoryName: "约定",
        text: "另一个项目的记忆",
        pinned: false,
        updatedAt: 1,
      }],
    });
    await pending;
    await Promise.resolve();
    expect(live.getSnapshot()).toMatchObject({ sessionKey: "agent:bob", items: [] });
    expect(onChange).not.toHaveBeenCalled();

    target.dispatchEvent(OPEN());
    expect(oldRpc.request).toHaveBeenCalledTimes(1);
    expect(nextRpc.request).toHaveBeenCalledExactlyOnceWith("pinkie.metre.memory", {
      sessionKey: "agent:bob",
      action: "list",
    });
    live.dispose();
  });
});
