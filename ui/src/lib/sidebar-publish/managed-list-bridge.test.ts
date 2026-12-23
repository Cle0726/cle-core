import { describe, expect, it, vi } from "vitest";
import { installSessionListBridge } from "../session-list-boot.ts";
import {
  attachManagedList,
  isForeignManagedList,
  offerManagedListBridge,
} from "./managed-list-bridge.ts";

function source() {
  return {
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
