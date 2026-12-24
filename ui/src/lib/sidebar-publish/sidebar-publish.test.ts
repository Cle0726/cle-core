import { afterEach, describe, expect, it, vi } from "vitest";
import type { SkinMode } from "../skin/skin-catalog.ts";
import {
  GATEWAY_TIMEOUT_MESSAGE,
  isForeignSidebarMenu,
  METRE_LOCK_KEY,
  NO_GATEWAY_MESSAGE,
  publishSidebarHandle,
  resolveCurrentSidebarMode,
  SIDEBAR_PUBLISH_KEY,
  type SidebarHandle,
} from "./sidebar-publish.ts";

function makeSource(overrides: Partial<Parameters<typeof publishSidebarHandle>[0]> = {}) {
  return {
    getRequest: vi.fn(() => null as ((m: string, p?: unknown) => Promise<unknown>) | null),
    navigateSession: vi.fn(),
    isConnected: vi.fn(() => false),
    currentMode: vi.fn((): SkinMode => "chat"),
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("publishSidebarHandle", () => {
  it("publishes gwRequest/navigateSession on the target", () => {
    const target: Record<string, unknown> = {};
    const dispose = publishSidebarHandle(makeSource(), target);
    expect(dispose).toBeTypeOf("function");
    const handle = target[SIDEBAR_PUBLISH_KEY] as SidebarHandle;
    expect(handle.gwRequest).toBeTypeOf("function");
    expect(handle.navigateSession).toBeTypeOf("function");
  });

  it("publishes live mode/state, startup create and toast and yields when legacy takes over", async () => {
    const target: Record<string, unknown> = {};
    const createSession = vi.fn(async () => "agent:main:fixture");
    const toast = vi.fn();
    const data = { pins: ["agent:main:a"], projects: {}, projectFolders: {}, collapsed: {} };
    let mode: SkinMode = "chat";
    publishSidebarHandle(
      makeSource({ currentMode: () => mode, getState: () => data, createSession, toast }),
      target,
    );
    const handle = target[SIDEBAR_PUBLISH_KEY] as SidebarHandle;
    expect(handle.mode).toBe("chat");
    mode = "learning";
    expect(handle.mode).toBe("learning");
    expect(handle.state).toBe(data);
    await expect(handle.createSession?.({ stay: true, quiet: true })).resolves.toBe(
      "agent:main:fixture",
    );
    expect(createSession).toHaveBeenCalledExactlyOnceWith({ stay: true, quiet: true });
    handle.toast?.("fixture");
    expect(toast).toHaveBeenCalledExactlyOnceWith("fixture");
    target[SIDEBAR_PUBLISH_KEY] = {};
    await expect(handle.createSession?.()).resolves.toBeNull();
    handle.toast?.("stale");
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("publishes native action bridges without mistaking itself for legacy and revokes stale actions", () => {
    const target: Record<string, unknown> = {};
    const sessionMenu = vi.fn();
    const openChildSessionDialog = vi.fn();
    const dispose = publishSidebarHandle(
      makeSource({ sessionMenu, openChildSessionDialog }),
      target,
    );
    const handle = target[SIDEBAR_PUBLISH_KEY] as SidebarHandle;
    expect(handle.sessionMenu).toBeTypeOf("function");
    expect(handle.openChildSessionDialog).toBeTypeOf("function");
    expect(isForeignSidebarMenu(target)).toBe(false);
    const anchor = new EventTarget();
    handle.sessionMenu?.(anchor, "agent:chat:x", "X", false, { isChild: true });
    handle.openChildSessionDialog?.("agent:chat:x", "X", { fromMessage: true, forkAt: "m1" });
    expect(sessionMenu).toHaveBeenCalledExactlyOnceWith(anchor, "agent:chat:x", "X", false, {
      isChild: true,
    });
    expect(openChildSessionDialog).toHaveBeenCalledExactlyOnceWith("agent:chat:x", "X", {
      fromMessage: true,
      forkAt: "m1",
    });
    const foreign = { sessionMenu: vi.fn() };
    target[SIDEBAR_PUBLISH_KEY] = foreign;
    expect(isForeignSidebarMenu(target)).toBe(true);
    handle.sessionMenu?.(anchor, "agent:chat:x", "X");
    handle.openChildSessionDialog?.("agent:chat:x", "X");
    expect(sessionMenu).toHaveBeenCalledTimes(1);
    expect(openChildSessionDialog).toHaveBeenCalledTimes(1);
    dispose?.();
    expect(target[SIDEBAR_PUBLISH_KEY]).toBe(foreign);
  });

  it("does not replace a handle owned by the legacy injection", () => {
    const legacy = { gwRequest: vi.fn() };
    const target: Record<string, unknown> = { [SIDEBAR_PUBLISH_KEY]: legacy };
    expect(publishSidebarHandle(makeSource(), target)).toBeNull();
    expect(target[SIDEBAR_PUBLISH_KEY]).toBe(legacy);
  });

  it("re-publishes over its own earlier handle", () => {
    const target: Record<string, unknown> = {};
    publishSidebarHandle(makeSource(), target);
    const first = target[SIDEBAR_PUBLISH_KEY];
    const dispose = publishSidebarHandle(makeSource(), target);
    expect(dispose).toBeTypeOf("function");
    expect(target[SIDEBAR_PUBLISH_KEY]).not.toBe(first);
  });

  it("resolves the request fn at call time and rejects while disconnected", async () => {
    const target: Record<string, unknown> = {};
    let request: ((m: string, p?: unknown) => Promise<unknown>) | null = null;
    publishSidebarHandle(makeSource({ getRequest: () => request }), target);
    const handle = target[SIDEBAR_PUBLISH_KEY] as SidebarHandle;
    await expect(handle.gwRequest("a.b")).rejects.toThrow(NO_GATEWAY_MESSAGE);
    request = vi.fn(async (_m: string, p?: unknown) => ({ echoed: p }));
    await expect(handle.gwRequest("a.b", { x: 1 })).resolves.toEqual({ echoed: { x: 1 } });
    expect(request).toHaveBeenCalledWith("a.b", { x: 1 });
  });

  it("navigateSession forwards only non-empty string keys", () => {
    const target: Record<string, unknown> = {};
    const source = makeSource();
    publishSidebarHandle(source, target);
    const handle = target[SIDEBAR_PUBLISH_KEY] as SidebarHandle;
    handle.navigateSession("agent:main:abc");
    handle.navigateSession("  ");
    handle.navigateSession(undefined as unknown as string);
    expect(source.navigateSession).toHaveBeenCalledTimes(1);
    expect(source.navigateSession).toHaveBeenCalledWith("agent:main:abc");
  });

  it("reports connection state live", () => {
    const target: Record<string, unknown> = {};
    let connected = false;
    publishSidebarHandle(makeSource({ isConnected: () => connected }), target);
    const handle = target[SIDEBAR_PUBLISH_KEY] as SidebarHandle;
    expect(handle.connected).toBe(false);
    connected = true;
    expect(handle.connected).toBe(true);
  });

  it("dispose removes only its own handle", () => {
    const target: Record<string, unknown> = {};
    const dispose = publishSidebarHandle(makeSource(), target);
    const foreign = { gwRequest: vi.fn() };
    target[SIDEBAR_PUBLISH_KEY] = foreign;
    dispose?.();
    expect(target[SIDEBAR_PUBLISH_KEY]).toBe(foreign);

    const target2: Record<string, unknown> = {};
    const dispose2 = publishSidebarHandle(makeSource(), target2);
    dispose2?.();
    expect(SIDEBAR_PUBLISH_KEY in target2).toBe(false);
  });

  it("navigateSession ignores keys owned by another mode and unscoped keys", () => {
    const target: Record<string, unknown> = {};
    const source = makeSource({ currentMode: () => "chat" });
    publishSidebarHandle(source, target);
    const handle = target[SIDEBAR_PUBLISH_KEY] as SidebarHandle;
    handle.navigateSession("agent:project:abc");
    handle.navigateSession("agent:metre:abc");
    handle.navigateSession("global");
    expect(source.navigateSession).not.toHaveBeenCalled();
    handle.navigateSession("agent:main:abc");
    expect(source.navigateSession).toHaveBeenCalledWith("agent:main:abc");
  });

  it("navigateSession asks a locked Metre lock to unlock instead of opening", () => {
    const ensureUnlocked = vi.fn(async () => true);
    let locked = true;
    const target: Record<string, unknown> = {
      [METRE_LOCK_KEY]: { isKnownLocked: () => locked, ensureUnlocked },
    };
    const source = makeSource({ currentMode: () => "metre" });
    publishSidebarHandle(source, target);
    const handle = target[SIDEBAR_PUBLISH_KEY] as SidebarHandle;

    handle.navigateSession("agent:metre:abc");
    handle.navigateSession("agent:roles:pinkie-child:kid");
    expect(ensureUnlocked).toHaveBeenCalledTimes(2);
    expect(source.navigateSession).not.toHaveBeenCalled();

    locked = false;
    handle.navigateSession("agent:metre:abc");
    expect(ensureUnlocked).toHaveBeenCalledTimes(2);
    expect(source.navigateSession).toHaveBeenCalledWith("agent:metre:abc");
  });

  it("navigateSession opens Metre sessions when no lock is published", () => {
    const target: Record<string, unknown> = {};
    const source = makeSource({ currentMode: () => "metre" });
    publishSidebarHandle(source, target);
    (target[SIDEBAR_PUBLISH_KEY] as SidebarHandle).navigateSession("agent:metre:abc");
    expect(source.navigateSession).toHaveBeenCalledWith("agent:metre:abc");
  });

  it("gwRequest rejects with gateway timeout after timeoutMs (default 12 s)", async () => {
    vi.useFakeTimers();
    const target: Record<string, unknown> = {};
    const never = vi.fn(() => new Promise<unknown>(() => {}));
    publishSidebarHandle(makeSource({ getRequest: () => never }), target);
    const handle = target[SIDEBAR_PUBLISH_KEY] as SidebarHandle;

    const probe = handle.gwRequest("health", {}, 2500);
    const probeResult = probe.then(
      () => "resolved",
      (error: Error) => error.message,
    );
    await vi.advanceTimersByTimeAsync(2499);
    let settled = false;
    void probeResult.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(probeResult).resolves.toBe(GATEWAY_TIMEOUT_MESSAGE);

    const fallback = handle.gwRequest("sessions.list").catch((error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(11_999);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(fallback).resolves.toBe(GATEWAY_TIMEOUT_MESSAGE);
  });

  it("gwRequest clears its timer once the request settles", async () => {
    vi.useFakeTimers();
    const target: Record<string, unknown> = {};
    publishSidebarHandle(makeSource({ getRequest: () => async () => "ok" }), target);
    const handle = target[SIDEBAR_PUBLISH_KEY] as SidebarHandle;
    await expect(handle.gwRequest("a.b", {}, 5000)).resolves.toBe("ok");
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("resolveCurrentSidebarMode", () => {
  it("prefers the presented mode, then the routed session, then storage, then chat", () => {
    expect(
      resolveCurrentSidebarMode({
        presented: "metre",
        pageSessionKey: "agent:project:a",
        stored: "learning",
      }),
    ).toBe("metre");
    expect(
      resolveCurrentSidebarMode({
        presented: "bogus",
        pageSessionKey: "agent:project:a",
        stored: "learning",
      }),
    ).toBe("project");
    expect(
      resolveCurrentSidebarMode({ presented: null, pageSessionKey: "global", stored: "learning" }),
    ).toBe("learning");
    expect(
      resolveCurrentSidebarMode({ presented: undefined, pageSessionKey: "", stored: "nope" }),
    ).toBe("chat");
  });
});
