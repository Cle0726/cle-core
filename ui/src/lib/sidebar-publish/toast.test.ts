/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installSidebarToast, SIDEBAR_TOAST_KEY } from "./toast.ts";

const host = window as Window & { [SIDEBAR_TOAST_KEY]?: (text: string) => void };
const node = () => document.querySelector<HTMLElement>(".laolao-toast");
const event = (message: unknown) =>
  window.dispatchEvent(new CustomEvent("laolao:toast", { detail: { message } }));
let dispose: (() => void) | null;

beforeEach(() => {
  vi.useFakeTimers();
  dispose = null;
});
afterEach(() => {
  dispose?.();
  delete host[SIDEBAR_TOAST_KEY];
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("native sidebar toast publisher", () => {
  it("publishes the existing direct contract with one polite live region", () => {
    dispose = installSidebarToast(window);
    host[SIDEBAR_TOAST_KEY]?.("<img src=x onerror=alert(1)>");
    expect(node()?.textContent).toBe("<img src=x onerror=alert(1)>");
    expect(node()?.children.length).toBe(0);
    expect(node()?.getAttribute("role")).toBe("status");
    expect(node()?.getAttribute("aria-live")).toBe("polite");
    expect(node()?.hasAttribute("data-k6-sidebar-native")).toBe(true);
    vi.advanceTimersByTime(20);
    expect(node()?.classList.contains("laolao-toast--show")).toBe(true);
    expect(installSidebarToast(window)).toBeNull();
    host[SIDEBAR_TOAST_KEY]?.("another");
    expect(document.querySelectorAll(".laolao-toast")).toHaveLength(1);
    expect(node()?.textContent).toBe("another");
  });

  it("resets the shared 2600ms deadline when direct or event notifications replace a toast", () => {
    dispose = installSidebarToast(window);
    event("first");
    vi.advanceTimersByTime(2000);
    host[SIDEBAR_TOAST_KEY]?.("second");
    vi.advanceTimersByTime(2599);
    expect(node()?.classList.contains("laolao-toast--show")).toBe(true);
    expect(node()?.textContent).toBe("second");
    vi.advanceTimersByTime(1);
    expect(node()?.classList.contains("laolao-toast--show")).toBe(false);
  });

  it("never shows an expired notice when a hidden window paints again", () => {
    let paint: FrameRequestCallback | undefined;
    const request = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      paint = callback;
      return 7;
    });
    const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      if (id === 7) {
        paint = undefined;
      }
    });
    dispose = installSidebarToast(window);
    event("会话列表暂未刷新：网关超时");
    vi.advanceTimersByTime(2600);
    paint?.(0);
    expect(node()?.classList.contains("laolao-toast--show")).toBe(false);
    request.mockRestore();
    cancel.mockRestore();
  });

  it("ignores invalid event messages and releases its own publication and node", () => {
    dispose = installSidebarToast(window);
    event(undefined);
    event(123);
    event("   ");
    expect(node()).toBeNull();
    event("valid");
    expect(node()?.textContent).toBe("valid");
    dispose?.();
    expect(host[SIDEBAR_TOAST_KEY]).toBeUndefined();
    expect(node()).toBeNull();
    event("no listener after teardown");
    vi.runAllTimers();
    expect(node()).toBeNull();
  });

  it("does not publish or listen when legacy is already installed", () => {
    const legacy = vi.fn();
    host[SIDEBAR_TOAST_KEY] = legacy;
    expect(installSidebarToast(window)).toBeNull();
    expect(host[SIDEBAR_TOAST_KEY]).toBe(legacy);
    event("native must not compete");
    expect(node()).toBeNull();
  });

  it("yields pending animation, timeout, events and disposal when legacy takes over later", () => {
    dispose = installSidebarToast(window);
    host[SIDEBAR_TOAST_KEY]?.("native");
    const stale = host[SIDEBAR_TOAST_KEY];
    const notice = node()!;
    const legacy = vi.fn((message: string) => {
      notice.textContent = message;
      notice.classList.add("laolao-toast--show");
    });
    host[SIDEBAR_TOAST_KEY] = legacy;
    legacy("legacy");
    event("not native anymore");
    stale?.("stale native reference");
    vi.advanceTimersByTime(3000);
    expect(notice.textContent).toBe("legacy");
    expect(notice.hasAttribute("data-k6-sidebar-native")).toBe(false);
    expect(notice.classList.contains("laolao-toast--show")).toBe(true);
    expect(legacy).toHaveBeenCalledTimes(1);
    dispose?.();
    expect(host[SIDEBAR_TOAST_KEY]).toBe(legacy);
    expect(node()).toBe(notice);
  });
});
