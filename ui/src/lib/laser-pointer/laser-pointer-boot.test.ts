/* @vitest-environment jsdom */

// K6 laser-pointer boot: the window.__pinkieLaserNative flag the legacy
// laolao-laser-pointer.js guard reads, the DOMContentLoaded decision, inertness
// next to the legacy window.__laolaoLaser, and the footer re-mount poll.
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

  it("attaches right away once the document is parsed and publishes window.__laolaoLaser", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    installLaserPointer(win);
    const api = win[LEGACY_API] as { active(): boolean; toggle(): void; tool(): string };
    expect(api).toBeDefined();
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.getOwnPropertyDescriptor(win, LEGACY_API)?.enumerable).toBe(false);
    expect(api.tool()).toBe("laser");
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

  it("mounts the footer launcher now and re-mounts it through Pinkie.domWatch.poll at 1.5s", () => {
    const poll = vi.fn();
    win.Pinkie = { domWatch: { poll } };
    footer();
    started = startLaserPointer(win);
    expect(started).not.toBeNull();
    expect(document.querySelectorAll("#pinkie-laser-entry").length).toBe(1);
    expect(poll).toHaveBeenCalledTimes(1);
    expect(poll.mock.calls[0][1]).toBe(1500);
    document.getElementById("pinkie-laser-entry")?.remove();
    (poll.mock.calls[0][0] as () => void)();
    expect(document.querySelectorAll("#pinkie-laser-entry").length).toBe(1);
  });

  it("falls back to a 1.5s interval without domWatch", () => {
    const interval = vi.spyOn(window, "setInterval").mockReturnValue(0 as never);
    started = startLaserPointer(win);
    expect(interval).toHaveBeenCalledWith(started?.mountLauncher, 1500);
  });
});
