import { expect, it } from "vitest";
import { DOM_WATCH_API } from "../dom-watch/dom-watch-boot.ts";
import { startMetreWorkspace, type MetreWorkspaceTarget } from "./metre-workspace-boot.ts";

it("retires the real shared domWatch timer when the workspace detaches and disposes", () => {
  const pinkie = { domWatch: DOM_WATCH_API };
  const target: MetreWorkspaceTarget = {
    document,
    navigator: window.navigator,
    localStorage: null,
    Pinkie: pinkie,
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (handle) => clearTimeout(handle),
    addEventListener: (type, listener, options) => window.addEventListener(type, listener, options),
    removeEventListener: (type, listener, options) =>
      window.removeEventListener(type, listener, options),
  };
  const before = DOM_WATCH_API.stats().timerCount;
  const boot = startMetreWorkspace(target);
  if (!boot) {
    throw new Error("expected the native workspace to mount");
  }
  try {
    expect(DOM_WATCH_API.stats().timerCount).toBe(before + 1);
    boot.workspace.attach();
    expect(DOM_WATCH_API.stats().timerCount).toBe(before + 1);
    boot.workspace.detach();
    boot.workspace.detach();
    expect(DOM_WATCH_API.stats().timerCount).toBe(before);
    boot.workspace.attach();
    expect(DOM_WATCH_API.stats().timerCount).toBe(before + 1);
    boot.dispose();
    boot.dispose();
    expect(DOM_WATCH_API.stats().timerCount).toBe(before);
    expect(Object.hasOwn(pinkie, "metreWorkspace")).toBe(false);
  } finally {
    boot.dispose();
  }
});
