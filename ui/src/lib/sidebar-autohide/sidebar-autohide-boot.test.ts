import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TimerHandle } from "../dom-watch/index.ts";
import {
  LEGACY_SIDEBAR_AUTOHIDE_FLAG,
  SIDEBAR_AUTOHIDE_BOOT_KEY,
  SIDEBAR_AUTOHIDE_POLL_MS,
  installSidebarAutohide,
} from "./sidebar-autohide-boot.ts";
import type { SidebarAutohideWindow } from "./sidebar-autohide.ts";

const SIDEBAR =
  '<div class="shell--chat"><div class="sidebar sidebar--collapsed"><button aria-label="展开侧边栏"></button></div></div>';

function stubWindow(
  extra: Record<string, unknown> = {},
): SidebarAutohideWindow & Record<string, unknown> {
  return {
    innerWidth: 1440,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    requestAnimationFrame: (callback: () => void) => {
      callback();
      return 0;
    },
    getComputedStyle: window.getComputedStyle.bind(window),
    ...extra,
  };
}

function fakePoll() {
  const calls: Array<{ handler: () => void; ms: number }> = [];
  const stop = vi.fn();
  const poll = (handler: () => void, ms: number): TimerHandle => {
    calls.push({ handler, ms });
    return { stop };
  };
  return { calls, stop, poll };
}

const running: Array<{ stop: () => void }> = [];

afterEach(() => {
  while (running.length) {
    running.pop()?.stop();
  }
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-pinkie-sidebar-auto");
  document.documentElement.removeAttribute("data-pinkie-sidebar-peek");
  document.documentElement.removeAttribute("data-pinkie-sidebar-card");
});

describe("installSidebarAutohide", () => {
  it("stands down while the legacy injection owns the sidebar", () => {
    document.body.innerHTML = SIDEBAR;
    const timer = fakePoll();
    const boot = installSidebarAutohide({
      win: stubWindow({ [LEGACY_SIDEBAR_AUTOHIDE_FLAG]: true }),
      poll: timer.poll,
    });
    expect(boot).toBeNull();
    expect(timer.calls).toHaveLength(0);
    expect(document.querySelector(".pinkie-sidebar-edge")).toBeNull();
    expect(document.documentElement.hasAttribute("data-pinkie-sidebar-auto")).toBe(false);
  });

  it("reconciles at once and keeps polling every 350ms like the injection", () => {
    document.body.innerHTML = SIDEBAR;
    const timer = fakePoll();
    const boot = installSidebarAutohide({ win: stubWindow(), poll: timer.poll });
    expect(boot).not.toBeNull();
    running.push(boot!);
    expect(timer.calls).toEqual([{ handler: expect.any(Function), ms: SIDEBAR_AUTOHIDE_POLL_MS }]);
    expect(SIDEBAR_AUTOHIDE_POLL_MS).toBe(350);
    // A sidebar that starts collapsed is in auto-hide mode with the edge handle.
    expect(document.documentElement.getAttribute("data-pinkie-sidebar-auto")).toBe("1");
    expect(document.querySelectorAll(".pinkie-sidebar-edge")).toHaveLength(1);
  });

  it("picks up a sidebar that renders after start on the next poll tick", () => {
    const timer = fakePoll();
    const boot = installSidebarAutohide({ win: stubWindow(), poll: timer.poll });
    running.push(boot!);
    expect(document.documentElement.hasAttribute("data-pinkie-sidebar-auto")).toBe(false);
    document.body.innerHTML = SIDEBAR;
    timer.calls[0].handler();
    expect(document.documentElement.getAttribute("data-pinkie-sidebar-auto")).toBe("1");
    // Repeated ticks never add a second handle.
    timer.calls[0].handler();
    expect(document.querySelectorAll(".pinkie-sidebar-edge")).toHaveLength(1);
  });

  it("installs once; stop() ends polling and removes the handle", () => {
    document.body.innerHTML = SIDEBAR;
    const timer = fakePoll();
    const first = installSidebarAutohide({ win: stubWindow(), poll: timer.poll });
    const second = installSidebarAutohide({ win: stubWindow(), poll: timer.poll });
    expect(second).toBe(first);
    expect(timer.calls).toHaveLength(1);
    first!.stop();
    expect(timer.stop).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".pinkie-sidebar-edge")).toBeNull();
    // After stop a fresh install is possible again.
    const again = installSidebarAutohide({ win: stubWindow(), poll: timer.poll });
    expect(again).not.toBe(first);
    running.push(again!);
  });
});

// The Pinkie index.html loads the entry as assets/index-*.js?v=… while lazy
// page chunks import ./index-*.js bare, so main.ts (and this boot) can run
// twice in one page. vi.resetModules() + a fresh import is that second copy.
describe("installSidebarAutohide when the entry module is evaluated twice", () => {
  async function secondCopy(): Promise<typeof import("./sidebar-autohide-boot.ts")> {
    vi.resetModules();
    const copy = await import("./sidebar-autohide-boot.ts");
    expect(copy.installSidebarAutohide).not.toBe(installSidebarAutohide);
    return copy;
  }

  it("a second module copy reuses the running boot instead of adding a handle", async () => {
    document.body.innerHTML = SIDEBAR;
    const timer = fakePoll();
    const win = stubWindow();
    const first = installSidebarAutohide({ win, poll: timer.poll });
    running.push(first!);
    const copy = await secondCopy();
    const second = copy.installSidebarAutohide({ win, poll: timer.poll });
    running.push(second!);
    expect(second).toBe(first);
    expect(timer.calls).toHaveLength(1);
    expect(document.querySelectorAll(".pinkie-sidebar-edge")).toHaveLength(1);
  });

  it("stop() frees the shared slot so a later copy can start again", async () => {
    document.body.innerHTML = SIDEBAR;
    const timer = fakePoll();
    const win = stubWindow();
    const first = installSidebarAutohide({ win, poll: timer.poll });
    expect(Reflect.get(win, SIDEBAR_AUTOHIDE_BOOT_KEY)).toBe(first);
    first!.stop();
    expect(Reflect.get(win, SIDEBAR_AUTOHIDE_BOOT_KEY)).toBeUndefined();
    const copy = await secondCopy();
    const again = copy.installSidebarAutohide({ win, poll: timer.poll });
    expect(again).not.toBeNull();
    expect(again).not.toBe(first);
    running.push(again!);
    expect(document.querySelectorAll(".pinkie-sidebar-edge")).toHaveLength(1);
  });

  it("the legacy stand-down leaves no shared slot and writes no string global", () => {
    document.body.innerHTML = SIDEBAR;
    const win = stubWindow({ [LEGACY_SIDEBAR_AUTOHIDE_FLAG]: true });
    const keys = Object.keys(win).toSorted();
    expect(installSidebarAutohide({ win, poll: fakePoll().poll })).toBeNull();
    expect(Reflect.get(win, SIDEBAR_AUTOHIDE_BOOT_KEY)).toBeUndefined();
    expect(Object.keys(win).toSorted()).toEqual(keys);
  });
});

describe("sidebar-autohide wiring", () => {
  const ui = join(import.meta.dirname, "..", "..");
  const css = readFileSync(join(ui, "styles", "sidebar-autohide.css"), "utf8");

  it("is started from main.ts and its stylesheet is imported", () => {
    const main = readFileSync(join(ui, "main.ts"), "utf8");
    expect(main).toContain('from "./lib/sidebar-autohide/sidebar-autohide-boot.ts"');
    expect(main).toMatch(/^installSidebarAutohide\(\);$/m);
    const styles = readFileSync(join(ui, "styles.css"), "utf8");
    expect(styles).toContain('@import "./styles/sidebar-autohide.css";');
  });

  it("styles the states the controller paints, without forced or theme-function rules", () => {
    for (const hook of [
      ".pinkie-sidebar-edge",
      'data-pinkie-sidebar-auto="1"',
      'data-pinkie-sidebar-peek="1"',
      'data-pinkie-sidebar-card="1"',
      "--edge-near",
      ':root[data-theme-mode="light"]',
    ]) {
      expect(css).toContain(hook);
    }
    expect(css).not.toMatch(/!important|light-dark\(|:host-context|OpenClaw/);
  });
});

// The Pinkie index.html runs the entry module before the legacy injection's
// `defer` script, so at install time readyState is "interactive" and the flag
// is not set yet: the start decision has to wait for DOMContentLoaded.
describe("installSidebarAutohide while deferred injections are still queued", () => {
  afterEach(() => {
    Reflect.deleteProperty(document, "readyState");
  });

  function interactive(): void {
    Object.defineProperty(document, "readyState", {
      configurable: true,
      get: () => "interactive",
    });
  }

  it("stands down when the injection sets its flag after install, before DOMContentLoaded", () => {
    interactive();
    document.body.innerHTML = SIDEBAR;
    const timer = fakePoll();
    const win = stubWindow();
    const boot = installSidebarAutohide({ win, poll: timer.poll });
    expect(boot).not.toBeNull();
    running.push(boot!);
    expect(boot!.controller).toBeNull();
    expect(timer.calls).toHaveLength(0);
    expect(document.querySelector(".pinkie-sidebar-edge")).toBeNull();
    win[LEGACY_SIDEBAR_AUTOHIDE_FLAG] = true;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(boot!.controller).toBeNull();
    expect(timer.calls).toHaveLength(0);
    expect(document.querySelector(".pinkie-sidebar-edge")).toBeNull();
    expect(document.documentElement.hasAttribute("data-pinkie-sidebar-auto")).toBe(false);
    // The native toggle is left to the injection: never tagged or relabelled.
    expect(
      document.querySelector(".sidebar button")!.hasAttribute("data-pinkie-sidebar-toggle"),
    ).toBe(false);
  });

  it("starts once at DOMContentLoaded without the flag; a later load event adds nothing", () => {
    interactive();
    document.body.innerHTML = SIDEBAR;
    const timer = fakePoll();
    const boot = installSidebarAutohide({ win: stubWindow(), poll: timer.poll });
    running.push(boot!);
    expect(boot!.controller).toBeNull();
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(boot!.controller).not.toBeNull();
    expect(timer.calls).toHaveLength(1);
    expect(document.querySelectorAll(".pinkie-sidebar-edge")).toHaveLength(1);
    window.dispatchEvent(new Event("load"));
    expect(timer.calls).toHaveLength(1);
    expect(document.querySelectorAll(".pinkie-sidebar-edge")).toHaveLength(1);
  });

  it("stop() before DOMContentLoaded cancels the pending start", () => {
    interactive();
    document.body.innerHTML = SIDEBAR;
    const timer = fakePoll();
    const boot = installSidebarAutohide({ win: stubWindow(), poll: timer.poll });
    boot!.stop();
    document.dispatchEvent(new Event("DOMContentLoaded"));
    window.dispatchEvent(new Event("load"));
    expect(boot!.controller).toBeNull();
    expect(timer.calls).toHaveLength(0);
    expect(document.querySelector(".pinkie-sidebar-edge")).toBeNull();
  });
});
