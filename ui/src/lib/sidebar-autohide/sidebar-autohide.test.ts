import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeEdgeNear,
  computePaintAttributes,
  computeShiftDelta,
  createSidebarAutohideController,
  isDesktopLayout,
  isMenuOpen,
  isSplitPane,
  TimerBag,
  trackMovement,
  type SidebarAutohideWindow,
} from "./sidebar-autohide.ts";

describe("isSplitPane", () => {
  it("is true when any split/dock/browser-workspace attribute is '1'", () => {
    expect(isSplitPane({ workspaceSplit: "1", workspaceDock: null, browserWorkspace: null })).toBe(
      true,
    );
    expect(isSplitPane({ workspaceSplit: null, workspaceDock: "1", browserWorkspace: null })).toBe(
      true,
    );
    expect(isSplitPane({ workspaceSplit: null, workspaceDock: null, browserWorkspace: "1" })).toBe(
      true,
    );
    expect(isSplitPane({ workspaceSplit: null, workspaceDock: null, browserWorkspace: null })).toBe(
      false,
    );
  });
});

describe("isDesktopLayout", () => {
  it("requires wide viewport, no split pane, and a chat shell", () => {
    expect(isDesktopLayout({ innerWidth: 1200, isSplitPane: false, hasChatShell: true })).toBe(
      true,
    );
    expect(isDesktopLayout({ innerWidth: 1100, isSplitPane: false, hasChatShell: true })).toBe(
      false,
    );
    expect(isDesktopLayout({ innerWidth: 1200, isSplitPane: true, hasChatShell: true })).toBe(
      false,
    );
    expect(isDesktopLayout({ innerWidth: 1200, isSplitPane: false, hasChatShell: false })).toBe(
      false,
    );
  });
});

describe("computePaintAttributes", () => {
  it("derives peek/auto/card/inert/label from state", () => {
    expect(
      computePaintAttributes({ active: false, peek: false, cardActive: false, collapsed: false }),
    ).toEqual({
      peek: null,
      auto: null,
      card: null,
      inert: false,
      toggleLabel: "折叠侧边栏",
    });
    expect(
      computePaintAttributes({ active: true, peek: true, cardActive: false, collapsed: false }),
    ).toEqual({
      peek: "1",
      auto: "1",
      card: "1",
      inert: false,
      toggleLabel: "固定侧边栏",
    });
    expect(
      computePaintAttributes({ active: true, peek: false, cardActive: true, collapsed: true }),
    ).toEqual({
      peek: null,
      auto: "1",
      card: "1",
      inert: true,
      toggleLabel: "展开侧边栏",
    });
    expect(
      computePaintAttributes({ active: true, peek: false, cardActive: false, collapsed: false })
        .toggleLabel,
    ).toBe("折叠侧边栏");
  });
});

describe("trackMovement", () => {
  const base = { movedAt: -1e9, moveX: -1, moveY: -1 };

  it("ignores untrusted events", () => {
    const result = trackMovement(
      {
        type: "pointermove",
        isTrusted: false,
        movementX: 5,
        movementY: 0,
        clientX: 5,
        clientY: 5,
        now: 1000,
      },
      base,
    );
    expect(result.moved).toBe(false);
    expect(result.state).toEqual(base);
  });

  it("treats pointermove as moved only on an actual delta, and updates position", () => {
    const still = trackMovement(
      {
        type: "pointermove",
        isTrusted: true,
        movementX: 0,
        movementY: 0,
        clientX: -1,
        clientY: -1,
        now: 1000,
      },
      base,
    );
    expect(still.moved).toBe(false);
    const moved = trackMovement(
      {
        type: "pointermove",
        isTrusted: true,
        movementX: 0,
        movementY: 0,
        clientX: 5,
        clientY: 5,
        now: 1000,
      },
      base,
    );
    expect(moved.moved).toBe(true);
    expect(moved.state).toEqual({ movedAt: 1000, moveX: 5, moveY: 5 });
  });

  it("treats pointerenter as moved only when a real move happened recently, without updating position", () => {
    const recent = trackMovement(
      {
        type: "pointerenter",
        isTrusted: true,
        movementX: 0,
        movementY: 0,
        clientX: 5,
        clientY: 5,
        now: 1050,
      },
      { movedAt: 1000, moveX: 5, moveY: 5 },
    );
    expect(recent.moved).toBe(true);
    expect(recent.state).toEqual({ movedAt: 1000, moveX: 5, moveY: 5 });
    const stale = trackMovement(
      {
        type: "pointerenter",
        isTrusted: true,
        movementX: 0,
        movementY: 0,
        clientX: 5,
        clientY: 5,
        now: 2000,
      },
      { movedAt: 1000, moveX: 5, moveY: 5 },
    );
    expect(stale.moved).toBe(false);
  });
});

describe("computeEdgeNear", () => {
  it("clamps to [0,1] and grows closer to the edge", () => {
    expect(computeEdgeNear(10)).toBeCloseTo(1);
    expect(computeEdgeNear(120)).toBeCloseTo(0);
    expect(computeEdgeNear(0)).toBeCloseTo(1);
    expect(computeEdgeNear(200)).toBeCloseTo(0);
    expect(computeEdgeNear(65)).toBeCloseTo(0.5, 1);
  });
});

describe("computeShiftDelta", () => {
  it("returns null under the 2px jitter threshold, otherwise the delta", () => {
    expect(computeShiftDelta(100, 101)).toBeNull();
    expect(computeShiftDelta(100, 80)).toBe(20);
    expect(computeShiftDelta(100, 130)).toBe(-30);
  });
});

describe("isMenuOpen", () => {
  it("is true only when some rect is visible, sized, and not inert", () => {
    expect(isMenuOpen([])).toBe(false);
    expect(isMenuOpen([{ width: 0, height: 0, visibilityHidden: false, isInert: false }])).toBe(
      false,
    );
    expect(isMenuOpen([{ width: 10, height: 10, visibilityHidden: true, isInert: false }])).toBe(
      false,
    );
    expect(isMenuOpen([{ width: 10, height: 10, visibilityHidden: false, isInert: true }])).toBe(
      false,
    );
    expect(isMenuOpen([{ width: 10, height: 10, visibilityHidden: false, isInert: false }])).toBe(
      true,
    );
  });
});

describe("TimerBag", () => {
  it("schedules, reports active, and clears, cancelling a prior pending call", () => {
    vi.useFakeTimers();
    const scheduler = {
      setTimeout: (handler: () => void, timeout: number) => setTimeout(handler, timeout),
      clearTimeout,
    };
    const bag = new TimerBag(scheduler);
    const fn = vi.fn();
    bag.schedule(fn, 100);
    expect(bag.active).toBe(true);
    bag.schedule(fn, 100);
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(bag.active).toBe(false);
    bag.schedule(fn, 100);
    bag.clear();
    vi.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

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

describe("createSidebarAutohideController", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-pinkie-sidebar-auto");
    document.documentElement.removeAttribute("data-pinkie-sidebar-peek");
    document.documentElement.removeAttribute("data-pinkie-sidebar-card");
    vi.useRealTimers();
  });

  it("has no side effects at construction; reconcile() wires the edge handle", () => {
    document.body.innerHTML =
      '<div class="shell--chat"><div class="sidebar"><button aria-label="折叠侧边栏"></button></div></div>';
    const controller = createSidebarAutohideController({ doc: document, win: stubWindow(1200) });
    expect(document.querySelector(".pinkie-sidebar-edge")).toBeNull();
    controller.reconcile();
    expect(document.querySelector(".pinkie-sidebar-edge")).not.toBeNull();
    controller.destroy();
  });

  it("clears the auto attribute once the sidebar disappears", () => {
    document.body.innerHTML =
      '<div class="shell--chat"><div class="sidebar sidebar--collapsed"><button aria-label="展开侧边栏"></button></div></div>';
    const controller = createSidebarAutohideController({ doc: document, win: stubWindow(1200) });
    controller.reconcile();
    expect(document.documentElement.getAttribute("data-pinkie-sidebar-auto")).toBe("1");
    document.body.innerHTML = "";
    controller.reconcile();
    expect(document.documentElement.hasAttribute("data-pinkie-sidebar-auto")).toBe(false);
    controller.destroy();
  });

  it("reveal() via edge click expands a collapsed sidebar and Escape conceals it back", () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      '<div class="shell--chat"><div class="sidebar sidebar--collapsed"><button aria-label="展开侧边栏"></button></div></div>';
    const sidebar = document.querySelector(".sidebar") as HTMLElement;
    const button = document.querySelector("button") as HTMLButtonElement;
    button.addEventListener("click", () => sidebar.classList.toggle("sidebar--collapsed"));
    const controller = createSidebarAutohideController({ doc: document, win: stubWindow(1200) });
    controller.reconcile();
    const edge = document.querySelector(".pinkie-sidebar-edge") as HTMLButtonElement;
    edge.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.documentElement.getAttribute("data-pinkie-sidebar-peek")).toBe("1");
    expect(sidebar.classList.contains("sidebar--collapsed")).toBe(false);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    vi.advanceTimersByTime(230);
    expect(document.documentElement.hasAttribute("data-pinkie-sidebar-peek")).toBe(false);
    expect(sidebar.classList.contains("sidebar--collapsed")).toBe(true);
    controller.destroy();
  });

  it("an outside pointerdown while peeking conceals the sidebar", () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      '<div class="shell--chat"><div class="sidebar sidebar--collapsed"><button aria-label="展开侧边栏"></button></div></div>';
    const sidebar = document.querySelector(".sidebar") as HTMLElement;
    const button = document.querySelector("button") as HTMLButtonElement;
    button.addEventListener("click", () => sidebar.classList.toggle("sidebar--collapsed"));
    const controller = createSidebarAutohideController({ doc: document, win: stubWindow(1200) });
    controller.reconcile();
    const edge = document.querySelector(".pinkie-sidebar-edge") as HTMLButtonElement;
    edge.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(document.documentElement.getAttribute("data-pinkie-sidebar-peek")).toBe("1");
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(document.documentElement.hasAttribute("data-pinkie-sidebar-peek")).toBe(false);
    controller.destroy();
  });

  it("clicking the native toggle while pinned open defers to an auto-collapse after the shift delay", () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      '<div class="shell--chat"><div class="sidebar"><button aria-label="折叠侧边栏"></button></div></div>';
    const sidebar = document.querySelector(".sidebar") as HTMLElement;
    const button = document.querySelector("button") as HTMLButtonElement;
    button.addEventListener("click", () => sidebar.classList.toggle("sidebar--collapsed"));
    const controller = createSidebarAutohideController({ doc: document, win: stubWindow(1200) });
    controller.reconcile();
    expect(document.documentElement.hasAttribute("data-pinkie-sidebar-auto")).toBe(false);
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(sidebar.classList.contains("sidebar--collapsed")).toBe(false);
    vi.advanceTimersByTime(200);
    expect(sidebar.classList.contains("sidebar--collapsed")).toBe(true);
    expect(document.documentElement.getAttribute("data-pinkie-sidebar-auto")).toBe("1");
    controller.destroy();
  });

  it("destroy() removes the edge handle", () => {
    document.body.innerHTML =
      '<div class="shell--chat"><div class="sidebar"><button aria-label="折叠侧边栏"></button></div></div>';
    const controller = createSidebarAutohideController({ doc: document, win: stubWindow(1200) });
    controller.reconcile();
    expect(document.querySelector(".pinkie-sidebar-edge")).not.toBeNull();
    controller.destroy();
    expect(document.querySelector(".pinkie-sidebar-edge")).toBeNull();
  });
});
