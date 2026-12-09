import { afterEach, describe, expect, it, vi } from "vitest";
import { createSidebarAutohideController, type SidebarAutohideWindow } from "./sidebar-autohide.ts";

function stubWindow(innerWidth: number): SidebarAutohideWindow {
  return {
    innerWidth,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    requestAnimationFrame: (callback: () => void) => {
      callback();
      return 0;
    },
    getComputedStyle: window.getComputedStyle.bind(window),
  };
}

const root = document.documentElement;

function mountCollapsed(): { sidebar: HTMLElement; clicks: () => number } {
  document.body.innerHTML =
    '<div class="shell--chat"><div class="sidebar sidebar--collapsed"><button data-pinkie-sidebar-toggle></button></div></div>';
  const sidebar = document.querySelector(".sidebar") as HTMLElement;
  // jsdom reports :hover as true after synthetic pointer events; real browsers do not.
  const matches = sidebar.matches.bind(sidebar);
  sidebar.matches = ((selector: string) =>
    selector !== ":hover" && matches(selector)) as typeof sidebar.matches;
  const button = sidebar.querySelector("button") as HTMLButtonElement;
  let count = 0;
  button.addEventListener("click", () => {
    count += 1;
    sidebar.classList.toggle("sidebar--collapsed");
  });
  return { sidebar, clicks: () => count };
}

function clickEdge(): void {
  const edge = document.querySelector(".pinkie-sidebar-edge") as HTMLButtonElement;
  edge.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

describe("createSidebarAutohideController teardown and timing", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    for (const name of [
      "data-pinkie-sidebar-auto",
      "data-pinkie-sidebar-peek",
      "data-pinkie-sidebar-card",
      "data-sb-glide",
    ]) {
      root.removeAttribute(name);
    }
    vi.useRealTimers();
  });

  it("destroy() while auto-hidden un-inerts the sidebar and clears painted attributes", () => {
    const { sidebar } = mountCollapsed();
    const controller = createSidebarAutohideController({ doc: document, win: stubWindow(1200) });
    controller.reconcile();
    expect(sidebar.inert).toBe(true);
    expect(root.getAttribute("data-pinkie-sidebar-auto")).toBe("1");
    controller.destroy();
    expect(sidebar.inert).toBe(false);
    expect(root.hasAttribute("data-pinkie-sidebar-auto")).toBe(false);
    expect(root.hasAttribute("data-pinkie-sidebar-peek")).toBe(false);
    expect(root.hasAttribute("data-pinkie-sidebar-card")).toBe(false);
  });

  it("after destroy(), leaving the sidebar no longer conceals or clicks the native toggle", () => {
    vi.useFakeTimers();
    const { sidebar, clicks } = mountCollapsed();
    const controller = createSidebarAutohideController({ doc: document, win: stubWindow(1200) });
    controller.reconcile();
    clickEdge();
    expect(root.getAttribute("data-pinkie-sidebar-peek")).toBe("1");
    const before = clicks();
    controller.destroy();
    sidebar.dispatchEvent(new PointerEvent("pointerleave"));
    vi.advanceTimersByTime(1000);
    expect(clicks()).toBe(before);
    expect(root.hasAttribute("data-pinkie-sidebar-auto")).toBe(false);
  });

  it("re-checks an open floating menu every 180ms, then conceals once it closes", () => {
    vi.useFakeTimers();
    const { sidebar } = mountCollapsed();
    const controller = createSidebarAutohideController({ doc: document, win: stubWindow(1200) });
    controller.reconcile();
    clickEdge();
    const menu = document.createElement("div");
    menu.className = "laolao-menu";
    menu.getBoundingClientRect = () => ({ width: 120, height: 80 }) as DOMRect;
    document.body.append(menu);
    sidebar.dispatchEvent(new PointerEvent("pointerleave"));
    vi.advanceTimersByTime(220);
    expect(root.getAttribute("data-pinkie-sidebar-peek")).toBe("1");
    menu.remove();
    vi.advanceTimersByTime(180);
    expect(root.hasAttribute("data-pinkie-sidebar-peek")).toBe(false);
    controller.destroy();
  });
});
