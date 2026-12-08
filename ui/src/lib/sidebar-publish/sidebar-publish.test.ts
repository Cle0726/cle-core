import { describe, expect, it, vi } from "vitest";
import {
  NO_GATEWAY_MESSAGE,
  publishSidebarHandle,
  SIDEBAR_PUBLISH_KEY,
  type SidebarHandle,
} from "./sidebar-publish.ts";

function makeSource(overrides: Partial<Parameters<typeof publishSidebarHandle>[0]> = {}) {
  return {
    getRequest: vi.fn(() => null as ((m: string, p?: unknown) => Promise<unknown>) | null),
    navigateSession: vi.fn(),
    isConnected: vi.fn(() => false),
    ...overrides,
  };
}

describe("publishSidebarHandle", () => {
  it("publishes gwRequest/navigateSession on the target", () => {
    const target: Record<string, unknown> = {};
    const dispose = publishSidebarHandle(makeSource(), target);
    expect(dispose).toBeTypeOf("function");
    const handle = target[SIDEBAR_PUBLISH_KEY] as SidebarHandle;
    expect(handle.gwRequest).toBeTypeOf("function");
    expect(handle.navigateSession).toBeTypeOf("function");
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
});
