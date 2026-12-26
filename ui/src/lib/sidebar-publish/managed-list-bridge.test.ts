import { describe, expect, it, vi } from "vitest";
import { installSessionListBridge } from "../session-list-boot.ts";
import {
  attachManagedList,
  isForeignManagedList,
  offerManagedListBridge,
} from "./managed-list-bridge.ts";

function source() {
  return {
    render: vi.fn((_section: unknown, _options: unknown) => {}),
    handleLinkClick: vi.fn((_key: unknown, _event: unknown) => true),
    invalidate: vi.fn(),
    chooseFolder: vi.fn(async () => ({ path: "/fixture" })),
    viewChildren: vi.fn(),
    beginRename: vi.fn(),
  };
}

describe("native managed list live bridge", () => {
  it("preempts the inert boot fallback without replacing foreign owners", async () => {
    const target: Record<string, unknown> = {};
    const bridge = offerManagedListBridge(target) as ReturnType<typeof source>;
    expect(installSessionListBridge(target)).toBe(false);
    expect(isForeignManagedList(target)).toBe(false);
    const active = source();
    const dispose = attachManagedList(active, target);
    bridge.invalidate();
    bridge.viewChildren("fixture");
    bridge.beginRename("fixture");
    await expect(bridge.chooseFolder("/fixture")).resolves.toEqual({ path: "/fixture" });
    expect(active.invalidate).toHaveBeenCalledTimes(1);
    expect(active.viewChildren).toHaveBeenCalledExactlyOnceWith("fixture");
    expect(active.beginRename).toHaveBeenCalledExactlyOnceWith("fixture");
    expect(active.chooseFolder).toHaveBeenCalledExactlyOnceWith("/fixture");
    dispose();
    bridge.invalidate();
    expect(active.invalidate).toHaveBeenCalledTimes(1);
  });
  it("preserves the render target/options and returns the live click decision without a stale owner", () => {
    const target: Record<string, unknown> = {};
    const bridge = offerManagedListBridge(target) as ReturnType<typeof source>;
    const active = source();
    const dispose = attachManagedList(active, target);
    const section = { id: "fixture-section" };
    const options = { mode: "project", currentKey: "fixture" };
    const event = { detail: 2 };
    bridge.render(section, options);
    expect(active.render).toHaveBeenCalledExactlyOnceWith(section, options);
    expect(bridge.handleLinkClick("fixture", event)).toBe(true);
    expect(active.handleLinkClick).toHaveBeenCalledExactlyOnceWith("fixture", event);
    dispose();
    bridge.render(section, options);
    expect(bridge.handleLinkClick("fixture", event)).toBe(false);
    expect(active.render).toHaveBeenCalledTimes(1);
  });
  it("forwards a caller-specific folder validator without changing it or the source receiver", async () => {
    const target: Record<string, unknown> = {};
    const bridge = offerManagedListBridge(target) as {
      chooseFolder(
        path: string,
        request: (method: string, params?: unknown) => Promise<unknown>,
      ): Promise<unknown>;
    };
    const request = vi.fn(async () => ({ path: "/reference" }));
    const active = source();
    const verify = vi.fn(async function (this: typeof active) {
      expect(this).toBe(active);
      return { path: "/fixture" };
    });
    active.chooseFolder = verify;
    const dispose = attachManagedList(active, target);
    await expect(bridge.chooseFolder("/initial", request)).resolves.toEqual({ path: "/fixture" });
    expect(verify).toHaveBeenCalledExactlyOnceWith("/initial", request);
    dispose();
    await expect(bridge.chooseFolder("/initial", request)).resolves.toBeNull();
    expect(verify).toHaveBeenCalledTimes(1);
  });
  it("routes refresh, render, and click through only the currently attached native source", () => {
    const target: Record<string, unknown> = {};
    const bridge = offerManagedListBridge(target) as {
      render(section?: unknown, options?: unknown): void;
      handleLinkClick(key: unknown, event: unknown): boolean;
    };
    const section = { id: "session-section" };
    const options = { mode: "metre", currentKey: "agent:metre:main" };
    const event = { detail: 0 };
    // Boot 420 may publish the bridge before the sidebar has mounted.
    expect(bridge.handleLinkClick(options.currentKey, event)).toBe(false);
    bridge.render(section, options);

    const first = source();
    const firstDispose = attachManagedList(first, target);
    bridge.render();
    expect(first.invalidate).toHaveBeenCalledOnce();
    expect(first.render).not.toHaveBeenCalled();

    const next = source();
    const nextDispose = attachManagedList(next, target);
    firstDispose();
    bridge.render(section, options);
    expect(next.render).toHaveBeenCalledExactlyOnceWith(section, options);
    expect(next.invalidate).not.toHaveBeenCalled();
    expect(first.render).not.toHaveBeenCalled();

    next.handleLinkClick.mockReturnValueOnce(false);
    expect(bridge.handleLinkClick(options.currentKey, event)).toBe(false);
    expect(bridge.handleLinkClick(options.currentKey, event)).toBe(true);
    expect(next.handleLinkClick).toHaveBeenCalledTimes(2);
    expect(first.handleLinkClick).not.toHaveBeenCalled();

    nextDispose();
    bridge.render(section, options);
    expect(bridge.handleLinkClick(options.currentKey, event)).toBe(false);
    expect(next.render).toHaveBeenCalledTimes(1);
    expect(next.handleLinkClick).toHaveBeenCalledTimes(2);
  });

  it("does not dispatch a render or click from a stale native bridge into a legacy list owner", () => {
    const target: Record<string, unknown> = {};
    const bridge = offerManagedListBridge(target) as ReturnType<typeof source>;
    const active = source();
    const dispose = attachManagedList(active, target);
    const legacy = source();
    target.PinkieSessionList = legacy;
    const ignored = source();
    const ignoredDispose = attachManagedList(ignored, target);

    bridge.render({}, { mode: "metre" });
    expect(bridge.handleLinkClick("agent:metre:main", { detail: 0 })).toBe(false);
    expect(active.render).not.toHaveBeenCalled();
    expect(active.handleLinkClick).not.toHaveBeenCalled();
    expect(ignored.render).not.toHaveBeenCalled();
    expect(ignored.handleLinkClick).not.toHaveBeenCalled();
    dispose();
    ignoredDispose();
    expect(target.PinkieSessionList).toBe(legacy);
    expect(offerManagedListBridge(target)).toBe(legacy);
    expect(isForeignManagedList(target)).toBe(true);
    // The actual legacy caller retains its original render/click decisions.
    const section = { id: "legacy" };
    const options = { mode: "metre" };
    const event = { detail: 2 };
    legacy.render(section, options);
    expect(legacy.render).toHaveBeenCalledExactlyOnceWith(section, options);
    expect(legacy.handleLinkClick("agent:metre:main", event)).toBe(true);
    expect(legacy.handleLinkClick).toHaveBeenCalledExactlyOnceWith("agent:metre:main", event);
  });

  it("lets a late legacy assignment win; a previously installed pure fallback is not legacy", () => {
    const target: Record<string, unknown> = {};
    const bridge = offerManagedListBridge(target) as ReturnType<typeof source>;
    const active = source();
    attachManagedList(active, target);
    const legacy = { render: vi.fn() };
    target.PinkieSessionList = legacy;
    bridge.invalidate();
    expect(active.invalidate).not.toHaveBeenCalled();
    expect(isForeignManagedList(target)).toBe(true);
    expect(offerManagedListBridge(target)).toBe(legacy);
    const oldFallback: Record<string, unknown> = {};
    installSessionListBridge(oldFallback);
    expect(isForeignManagedList(oldFallback)).toBe(false);
  });
});
