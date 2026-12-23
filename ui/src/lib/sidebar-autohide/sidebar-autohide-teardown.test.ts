import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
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

  function mountedEdge() {
    vi.useFakeTimers();
    const { sidebar, clicks } = mountCollapsed();
    const toggle = sidebar.querySelector("button")!;
    const other = document.createElement("button");
    document.body.append(other);
    const win = stubWindow(1440);
    const frames: Array<() => void> = [];
    win.requestAnimationFrame = (fn) => frames.push(fn);
    const controller = createSidebarAutohideController({ doc: document, win });
    onTestFinished(() => controller.destroy());
    controller.reconcile();
    const edge = document.querySelector<HTMLButtonElement>(".pinkie-sidebar-edge")!;
    const flush = () => frames.splice(0).forEach((fn) => fn());
    const activate = (detail = 0) => {
      edge.focus();
      edge.dispatchEvent(new MouseEvent("click", { detail, bubbles: true }));
    };
    return { sidebar, clicks, toggle, other, win, controller, edge, flush, activate };
  }

  it.each(["resize", "split"] as const)(
    "does not collapse the native drawer after leaving desktop via %s",
    (reason) => {
      const { sidebar, clicks, win, controller, edge, flush, activate } = mountedEdge();
      onTestFinished(() => root.removeAttribute("data-laolao-workspace-split"));
      activate();
      flush();
      expect(clicks()).toBe(1);
      expect(sidebar.inert).toBe(false);
      if (reason === "resize") {
        win.innerWidth = 820;
        window.dispatchEvent(new Event("resize"));
      } else {
        root.setAttribute("data-laolao-workspace-split", "1");
        controller.reconcile();
      }
      vi.advanceTimersByTime(1000);
      expect(clicks()).toBe(1);
      expect(root.hasAttribute("data-pinkie-sidebar-auto")).toBe(false);
      expect(root.hasAttribute("data-pinkie-sidebar-card")).toBe(false);
      expect(root.hasAttribute("data-pinkie-sidebar-peek")).toBe(false);
      expect(edge.getAttribute("aria-expanded")).toBe("false");
      expect(sidebar.inert).toBe(false);
    },
  );

  it("cancels the delayed desktop collapse even if the nav arrives after the previous one unmounts", () => {
    const { sidebar, clicks, controller, edge, flush, activate } = mountedEdge();
    activate();
    flush();
    sidebar.dispatchEvent(new PointerEvent("pointerleave"));
    vi.advanceTimersByTime(220);
    // Remove the old nav before its delayed native collapse fires.
    sidebar.remove();
    controller.reconcile();
    expect(root.hasAttribute("data-pinkie-sidebar-card")).toBe(false);
    expect(root.hasAttribute("data-pinkie-sidebar-peek")).toBe(false);
    expect(sidebar.inert).toBe(false);
    const late = document.createElement("aside");
    late.className = "sidebar";
    late.innerHTML = '<button aria-label="折叠侧边栏"></button>';
    const lateClick = vi.fn();
    late.querySelector("button")!.addEventListener("click", lateClick);
    document.querySelector(".shell--chat")!.append(late);
    controller.reconcile();
    vi.advanceTimersByTime(500);
    expect(clicks()).toBe(1);
    expect(lateClick).not.toHaveBeenCalled();
    expect(edge.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelectorAll(".pinkie-sidebar-edge")).toHaveLength(1);
  });

  it("reports the visible edge panel and returns focus on a normal Escape", () => {
    const { clicks, toggle, edge, flush, activate } = mountedEdge();
    expect(edge.getAttribute("aria-expanded")).toBe("false");
    activate();
    flush();
    expect(edge.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(toggle);
    toggle.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.activeElement).toBe(edge);
    expect(edge.getAttribute("aria-expanded")).toBe("false");
    vi.advanceTimersByTime(230);
    expect(clicks()).toBe(2);
  });

  function enter(
    target: HTMLElement,
    type: "keydown" | "keyup" = "keydown",
    repeat = false,
  ): boolean {
    const event = new KeyboardEvent(type, {
      key: "Enter",
      repeat,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }

  function holdEdgeEnter() {
    const mounted = mountedEdge();
    mounted.edge.focus();
    expect(enter(mounted.edge)).toBe(false);
    mounted.activate(); // jsdom does not generate the button's default click on keydown.
    return mounted;
  }

  it("keeps a held Enter from pinning or collapsing the freshly revealed panel", () => {
    const { toggle, edge, flush, clicks } = holdEdgeEnter();
    flush();
    expect(document.activeElement).toBe(toggle);
    for (let i = 0; i < 2; i++) {
      expect(enter(toggle, "keydown", true)).toBe(true);
    }
    expect(edge.getAttribute("aria-expanded")).toBe("true");
    expect(clicks()).toBe(1);
    expect(enter(toggle, "keyup")).toBe(false);
    expect(enter(toggle)).toBe(false);
    toggle.click();
    expect(root.hasAttribute("data-pinkie-sidebar-auto")).toBe(false);
    expect(toggle.getAttribute("aria-label")).toBe("折叠侧边栏");
  });

  it("does not reopen on the same held Enter after Escape returns focus to the edge", () => {
    const { toggle, edge, flush } = holdEdgeEnter();
    flush();
    toggle.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.activeElement).toBe(edge);
    expect(enter(edge, "keydown", true)).toBe(true);
    expect(edge.getAttribute("aria-expanded")).toBe("false");
    enter(edge, "keyup");
    expect(enter(edge)).toBe(false);
  });

  it.each(["before frame", "release", "pointer", "focus", "narrow", "detach", "destroy"])(
    "retires the edge Enter guard on %s",
    (change) => {
      const { sidebar, edge, toggle, other, flush, win, controller } = holdEdgeEnter();
      if (change === "before frame") {
        enter(edge, "keyup");
      }
      flush();
      expect(document.activeElement).toBe(toggle);
      if (change === "release") {
        enter(toggle, "keyup");
      } else if (change === "pointer") {
        toggle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      } else if (change === "focus") {
        other.focus();
        expect(enter(other, "keydown", true)).toBe(false);
        toggle.focus();
      } else if (change === "narrow") {
        win.innerWidth = 820;
        window.dispatchEvent(new Event("resize"));
      } else if (change === "detach") {
        sidebar.remove();
        controller.reconcile();
        edge.before(sidebar);
        controller.reconcile();
        toggle.focus();
      } else if (change === "destroy") {
        controller.destroy();
      }
      expect(enter(toggle, "keydown", true)).toBe(false);
    },
  );

  it("does not carry a held edge key through blur before the opening paint", () => {
    const { edge, other, flush, toggle } = holdEdgeEnter();
    other.focus();
    edge.focus();
    flush();
    expect(enter(toggle, "keydown", true)).toBe(false);
  });

  it("keeps a real new Enter independent on a redrawn toggle", () => {
    const { toggle, flush } = holdEdgeEnter();
    const replacement = toggle.cloneNode(true) as HTMLButtonElement;
    toggle.replaceWith(replacement);
    flush();
    expect(document.activeElement).toBe(replacement);
    expect(enter(replacement, "keydown", true)).toBe(true);
    expect(enter(replacement)).toBe(false);
    expect(enter(replacement, "keydown", true)).toBe(false);
  });

  it("focuses the current toggle after the native button is redrawn", () => {
    const { toggle, flush, activate, clicks } = mountedEdge();
    activate();
    const replacement = toggle.cloneNode() as HTMLButtonElement;
    toggle.replaceWith(replacement);
    flush();
    expect(document.activeElement).toBe(replacement);
    expect(clicks()).toBe(1);
  });

  it("leaves pointer activation on the edge, including when already expanded", () => {
    const { edge, activate, flush, clicks } = mountedEdge();
    activate(1);
    flush();
    activate(1);
    flush();
    expect(document.activeElement).toBe(edge);
    expect(clicks()).toBe(1);
  });

  it("does not announce a removed panel as expanded after a queued paint", () => {
    const { sidebar, controller, edge, activate, flush } = mountedEdge();
    activate();
    sidebar.remove();
    controller.reconcile();
    flush();
    expect(edge.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(edge);
  });

  it("does not carry a keyboard request across Escape and a pointer reopen", () => {
    const { edge, activate, flush } = mountedEdge();
    activate();
    edge.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    activate(1);
    flush();
    expect(document.activeElement).toBe(edge);
    expect(edge.getAttribute("aria-expanded")).toBe("true");
  });

  it.each(["other", "replacement", "narrow", "destroy"])(
    "does not move focus after the opening frame is invalidated: %s",
    (change) => {
      const { other, sidebar, win, controller, activate, flush } = mountedEdge();
      activate();
      if (change === "other") {
        other.focus();
      } else if (change === "replacement") {
        sidebar.replaceWith(sidebar.cloneNode(true));
        controller.reconcile();
      } else if (change === "narrow") {
        win.innerWidth = 820;
        window.dispatchEvent(new Event("resize"));
      } else {
        controller.destroy();
      }
      const focused = document.activeElement;
      flush();
      expect(document.activeElement).toBe(focused);
    },
  );

  it("does not redirect Escape from another focused control", () => {
    const { other, activate, flush } = mountedEdge();
    activate();
    flush();
    other.focus();
    other.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.activeElement).toBe(other);
    expect(root.hasAttribute("data-pinkie-sidebar-peek")).toBe(false);
  });

  it.each(["prevented", "target", "composition", "229", "menu"])(
    "leaves an Escape owned by another handler alone: %s",
    (owner) => {
      const { toggle, clicks, activate, flush } = mountedEdge();
      activate();
      flush();
      toggle.focus();
      const event = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        isComposing: owner === "composition",
        keyCode: owner === "229" ? 229 : 27,
      });
      if (owner === "prevented") {
        event.preventDefault();
      } else if (owner === "target") {
        toggle.addEventListener("keydown", (e) => e.preventDefault(), { once: true });
      } else if (owner === "menu") {
        const menu = document.createElement("div");
        menu.className = "laolao-menu";
        menu.getBoundingClientRect = () => ({ width: 120, height: 80 }) as DOMRect;
        document.body.append(menu);
        toggle.addEventListener("keydown", () => menu.remove(), { once: true });
      }
      toggle.dispatchEvent(event);
      vi.advanceTimersByTime(250);
      expect(document.activeElement).toBe(toggle);
      expect(root.getAttribute("data-pinkie-sidebar-peek")).toBe("1");
      expect(clicks()).toBe(1);
    },
  );
});
