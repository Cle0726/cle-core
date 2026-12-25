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
