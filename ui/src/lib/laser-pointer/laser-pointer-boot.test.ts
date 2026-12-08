/* @vitest-environment jsdom */

// K6 laser-pointer boot: the window.__pinkieLaserNative flag the legacy
// laolao-laser-pointer.js guard reads, the DOMContentLoaded decision, inertness
// next to the legacy window.__laolaoLaser, and the footer / rail re-mount poll.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LEGACY_API,
  NATIVE_FLAG,
  installLaserPointer,
  startLaserPointer,
  type LaserPointerTarget,
} from "./laser-pointer-boot.ts";
import type { LaserPointer } from "./laser-pointer.ts";

const win = window as unknown as LaserPointerTarget;
let started: LaserPointer | null = null;

afterEach(() => {
  started?.dispose();
  started = null;
  delete win[NATIVE_FLAG];
  delete win[LEGACY_API];
  delete win.Pinkie;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function rail(): void {
  const aside = document.createElement("aside");
  aside.className = "chat-workspace-rail chat-workspace-rail--collapsed";
  document.body.append(aside);
}

function footer(): void {
  const shell = document.createElement("div");
  shell.className = "sidebar-shell__footer";
  const bar = document.createElement("div");
  bar.className = "sidebar-footer-bar";
  shell.append(bar);
  document.body.append(shell);
}

describe("installLaserPointer", () => {
  it("raises a read-only, non-enumerable flag synchronously, even before DOMContentLoaded", () => {
    const listeners: string[] = [];
    const doc = {
      readyState: "loading",
      addEventListener: (type: string) => listeners.push(type),
    } as unknown as Document;
    const target = { document: doc } as LaserPointerTarget;
    installLaserPointer(target);
    expect(Object.getOwnPropertyDescriptor(target, NATIVE_FLAG)).toMatchObject({
      value: true,
      writable: false,
      enumerable: false,
    });
    expect(listeners).toEqual(["DOMContentLoaded"]);
    expect(Object.hasOwn(target, LEGACY_API)).toBe(false);
  });

  it("does nothing twice, or without a document", () => {
    const add = vi.fn();
    const target = {
      document: { readyState: "loading", addEventListener: add } as unknown as Document,
    } as LaserPointerTarget;
    installLaserPointer(target);
    installLaserPointer(target);
    expect(add).toHaveBeenCalledTimes(1);
    const bare = {} as LaserPointerTarget;
    installLaserPointer(bare);
    expect(Object.hasOwn(bare, NATIVE_FLAG)).toBe(false);
  });

  it("yields at readyState interactive: waits for DOMContentLoaded / load, so a deferred legacy injection wins", () => {
    // An installed page runs the module script at "interactive", before the
    // deferred laolao-laser-pointer.js (cle-core#675 trap).
    const docListeners = new Map<string, () => void>();
    const winListeners = new Map<string, () => void>();
    const doc = {
      readyState: "interactive",
      addEventListener: (type: string, fn: () => void, opts?: AddEventListenerOptions) => {
        expect(opts?.once).toBe(true);
        docListeners.set(type, fn);
      },
    } as unknown as Document;
    const target = {
      document: doc,
      addEventListener: (type: string, fn: () => void, opts?: AddEventListenerOptions) => {
        expect(opts?.once).toBe(true);
        winListeners.set(type, fn);
      },
    } as unknown as LaserPointerTarget;
    installLaserPointer(target);
    expect([...docListeners.keys()]).toEqual(["DOMContentLoaded"]);
    expect([...winListeners.keys()]).toEqual(["load"]);
    // Nothing attached synchronously: the legacy injection can still publish.
    expect(Object.hasOwn(target, LEGACY_API)).toBe(false);
    const legacy = Object.freeze({ active: () => false });
    Object.defineProperty(target, LEGACY_API, { value: legacy, configurable: true });
    docListeners.get("DOMContentLoaded")!();
    winListeners.get("load")!();
    // Native stayed inert next to the legacy API — no throw, no second owner.
    expect(target[LEGACY_API]).toBe(legacy);
  });

  it("at interactive without a legacy injection, attaches once at DOMContentLoaded and load is a no-op", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    vi.spyOn(window, "setInterval").mockReturnValue(0 as never);
    const docListeners = new Map<string, () => void>();
    const winListeners = new Map<string, () => void>();
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    vi.spyOn(document, "addEventListener").mockImplementation((type: string, fn: unknown) => {
      docListeners.set(type, fn as () => void);
    });
    vi.spyOn(window, "addEventListener").mockImplementation((type: string, fn: unknown) => {
      winListeners.set(type, fn as () => void);
    });
    installLaserPointer(win);
    expect(Object.hasOwn(win, LEGACY_API)).toBe(false);
    docListeners.get("DOMContentLoaded")!();
    const api = win[LEGACY_API];
    expect(api).toBeDefined();
    winListeners.get("load")!();
    expect(win[LEGACY_API]).toBe(api);
  });

  it("attaches right away once the document is fully loaded and publishes window.__laolaoLaser", () => {
    expect(document.readyState).toBe("complete");
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    installLaserPointer(win);
    const api = win[LEGACY_API] as {
      active(): boolean;
      toggle(): void;
      tool(): string;
      openSettings(): void;
    };
    expect(api).toBeDefined();
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.getOwnPropertyDescriptor(win, LEGACY_API)?.enumerable).toBe(false);
    expect(api.tool()).toBe("laser");
    expect(typeof api.openSettings).toBe("function");
    api.toggle();
    expect(api.active()).toBe(true);
    api.toggle();
    expect(api.active()).toBe(false);
  });
});

describe("startLaserPointer", () => {
  it("stays inert when the legacy injection already owns window.__laolaoLaser", () => {
    const legacy = { toggle: () => {} };
    win[LEGACY_API] = legacy;
    footer();
    expect(startLaserPointer(win)).toBeNull();
    expect(win[LEGACY_API]).toBe(legacy);
    expect(document.getElementById("pinkie-laser-entry")).toBeNull();
  });

  it("mounts both launchers now and re-mounts them through one Pinkie.domWatch.poll tick at 1.5s", () => {
    const poll = vi.fn();
    win.Pinkie = { domWatch: { poll } };
    footer();
    rail();
    started = startLaserPointer(win);
    expect(started).not.toBeNull();
    expect(document.querySelectorAll("#pinkie-laser-entry").length).toBe(1);
    expect(document.querySelectorAll("#pinkie-laser-rail-entry").length).toBe(1);
    // One dispose-aware tick re-mounts both launchers.
    expect(poll.mock.calls.map((call) => call[1])).toEqual([1500]);
    document.getElementById("pinkie-laser-entry")?.remove();
    document.getElementById("pinkie-laser-rail-entry")?.remove();
    for (const [mount] of poll.mock.calls) {
      (mount as () => void)();
    }
    expect(document.querySelectorAll("#pinkie-laser-entry").length).toBe(1);
    expect(document.querySelectorAll("#pinkie-laser-rail-entry").length).toBe(1);
  });

  it("falls back to a 1.5s interval without domWatch, cleared by dispose()", () => {
    const interval = vi.spyOn(window, "setInterval").mockReturnValue(42 as never);
    const clear = vi.spyOn(window, "clearInterval");
    started = startLaserPointer(win);
    expect(interval).toHaveBeenCalledTimes(1);
    expect(interval).toHaveBeenCalledWith(expect.any(Function), 1500);
    expect(clear).not.toHaveBeenCalled();
    started?.dispose();
    started = null;
    expect(clear).toHaveBeenCalledWith(42);
  });

  it("dispose() silences the domWatch.poll tick and stops a returned handle", () => {
    const stop = vi.fn();
    const poll = vi.fn(() => stop);
    win.Pinkie = { domWatch: { poll } };
    footer();
    const pointer = startLaserPointer(win)!;
    const tick = poll.mock.calls[0][0] as () => void;
    pointer.dispose();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(document.getElementById("pinkie-laser-entry")).toBeNull();
    tick();
    expect(document.getElementById("pinkie-laser-entry")).toBeNull();
  });

  it("switching into Metre closes an open toolbox and drops the launcher on the next tick", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const poll = vi.fn();
    win.Pinkie = { domWatch: { poll } };
    footer();
    started = startLaserPointer(win);
    started!.on();
    expect(started!.active()).toBe(true);
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    try {
      (poll.mock.calls[0][0] as () => void)();
      expect(started!.active()).toBe(false);
      expect(document.getElementById("pinkie-laser-canvas")).toBeNull();
      expect(document.getElementById("pinkie-laser-entry")).toBeNull();
    } finally {
      document.documentElement.removeAttribute("data-laolao-mode");
    }
  });
});
