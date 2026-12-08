import { describe, expect, it, vi } from "vitest";
import {
  SIDEBAR_DELETE_EVENT,
  SIDEBAR_FILTER_EVENT,
  SIDEBAR_RENAME_EVENT,
  SIDEBAR_TOGGLE_ARCHIVE_EVENT,
  SIDEBAR_TOGGLE_PIN_EVENT,
} from "../components/sidebar/metre-sidebar-panel.js";
import { bindSidebarLiveWire } from "./sidebar-live-wire.js";

function makeTarget() {
  const listeners = new Map<string, Set<(event: Event) => void>>();
  return {
    addEventListener(type: string, listener: (event: Event) => void) {
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type)?.add(listener);
    },
    removeEventListener(type: string, listener: (event: Event) => void) {
      listeners.get(type)?.delete(listener);
    },
    fire(type: string, detail: unknown) {
      for (const listener of listeners.get(type) ?? []) {
        listener({ detail } as unknown as Event);
      }
    },
    count(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

async function flush() {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function setup(request = vi.fn(async () => ({}))) {
  const target = makeTarget();
  const onChange = vi.fn();
  const refreshSessions = vi.fn();
  const onDeleted = vi.fn();
  const onError = vi.fn();
  const wire = bindSidebarLiveWire(target, {
    rpc: { request: request as never },
    onChange,
    refreshSessions,
    onDeleted,
    onError,
  });
  wire.syncSessions([{ key: "a", label: "A" }, { key: "b", label: "B" }]);
  return { target, wire, request, onChange, refreshSessions, onDeleted, onError };
}

describe("bindSidebarLiveWire", () => {
  it("pin event issues sessions.patch with pinned and exposes meta", async () => {
    const { target, wire, request, refreshSessions } = setup();
    target.fire(SIDEBAR_TOGGLE_PIN_EVENT, { key: "a" });
    await flush();
    expect(request).toHaveBeenCalledWith("sessions.patch", { key: "a", pinned: true });
    expect(wire.getMetaByKey().get("a")).toEqual({ pinned: true });
    expect(refreshSessions).toHaveBeenCalled();
  });

  it("archive event issues sessions.patch with archived", async () => {
    const { target, wire, request } = setup();
    target.fire(SIDEBAR_TOGGLE_ARCHIVE_EVENT, { key: "b" });
    await flush();
    expect(request).toHaveBeenCalledWith("sessions.patch", { key: "b", archived: true });
    expect(wire.getMetaByKey().get("b")).toEqual({ archived: true });
  });

  it("rename event patches the label and trims it", async () => {
    const { target, request } = setup();
    target.fire(SIDEBAR_RENAME_EVENT, { key: "a", label: "  新名字  " });
    await flush();
    expect(request).toHaveBeenCalledWith("sessions.patch", { key: "a", label: "新名字" });
  });

  it("rename with a blank label is rejected before any RPC and reports the error", async () => {
    const { target, request, onError } = setup();
    target.fire(SIDEBAR_RENAME_EVENT, { key: "a", label: "   " });
    await flush();
    expect(request).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith("会话名称不能为空");
  });

  it("delete event calls sessions.delete and notifies onDeleted", async () => {
    const { target, request, onDeleted } = setup();
    target.fire(SIDEBAR_TOGGLE_ARCHIVE_EVENT, { key: "a" });
    await flush();
    target.fire(SIDEBAR_DELETE_EVENT, { key: "a" });
    await flush();
    expect(request).toHaveBeenCalledWith("sessions.delete", {
      key: "a",
      deleteTranscript: true,
      archivedOnly: true,
    });
    expect(onDeleted).toHaveBeenCalledWith("a");
  });

  it("delete on a non-archived row is blocked before the network", async () => {
    const { target, request, onDeleted, onError } = setup();
    target.fire(SIDEBAR_DELETE_EVENT, { key: "a" });
    await flush();
    expect(request).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith("请先归档会话再删除");
  });

  it("filter event updates the status filter without any RPC", () => {
    const { target, wire, request } = setup();
    target.fire(SIDEBAR_FILTER_EVENT, { filter: "running" });
    expect(wire.getFilter()).toBe("running");
    expect(request).not.toHaveBeenCalled();
  });

  it("a locked wire blocks mutations before the network", async () => {
    const { target, wire, request, onError } = setup();
    wire.setLocked(true);
    target.fire(SIDEBAR_TOGGLE_PIN_EVENT, { key: "a" });
    await flush();
    expect(request).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalled();
  });

  it("an RPC failure surfaces through onError and skips refresh", async () => {
    const request = vi.fn(async () => {
      throw new Error("boom");
    });
    const { target, onError, refreshSessions } = setup(request);
    target.fire(SIDEBAR_TOGGLE_PIN_EVENT, { key: "a" });
    await flush();
    expect(onError).toHaveBeenCalledWith("boom");
    expect(refreshSessions).not.toHaveBeenCalled();
  });

  it("ignores events with no key and dispose detaches every listener", () => {
    const { target, wire, request } = setup();
    target.fire(SIDEBAR_TOGGLE_PIN_EVENT, {});
    expect(request).not.toHaveBeenCalled();
    wire.dispose();
    for (const type of [
      SIDEBAR_TOGGLE_PIN_EVENT,
      SIDEBAR_TOGGLE_ARCHIVE_EVENT,
      SIDEBAR_RENAME_EVENT,
      SIDEBAR_DELETE_EVENT,
      SIDEBAR_FILTER_EVENT,
    ]) {
      expect(target.count(type)).toBe(0);
    }
  });
});
