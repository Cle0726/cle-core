/* @vitest-environment jsdom */

// N3a immersion boot: publishes the legacy __pinkieImmersion bridge, starts the
// controller once, and stays inert when a legacy injection already owns it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { installImmersion, resetImmersionForTests } from "./immersion-boot.ts";

const KEY = "__pinkieImmersion";

function makeTarget(extra: Record<string, unknown> = {}) {
  const intervals: Array<() => void> = [];
  const target: Record<string, unknown> = {
    document,
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (callback: (time: number) => void) =>
      setTimeout(() => callback(0), 0) as unknown as number,
    cancelAnimationFrame: (handle: number) => clearTimeout(handle),
    setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms) as unknown as number,
    clearTimeout: (handle: number) => clearTimeout(handle),
    setInterval: (fn: () => void) => {
      intervals.push(fn);
      return intervals.length;
    },
    MutationObserver,
    performance: { now: () => 0 },
    ...extra,
  };
  return { target, intervals };
}

afterEach(() => {
  resetImmersionForTests();
  vi.useRealTimers();
});

describe("installImmersion", () => {
  it("publishes the legacy __pinkieImmersion bridge shape", () => {
    const { target } = makeTarget();
    expect(installImmersion(target)).not.toBeNull();
    const bridge = target[KEY] as Record<string, unknown>;
    expect(bridge.energy).toBe(0);
    expect(bridge.pointer).toBeNull();
    for (const name of ["sheen", "floatMark", "flyAway", "fixBold"]) {
      expect(typeof bridge[name]).toBe("function");
    }
  });

  it("forwards pointer writes to the controller", () => {
    const { target } = makeTarget();
    installImmersion(target);
    const bridge = target[KEY] as { pointer: unknown };
    bridge.pointer = { x: 1, y: 2, t: 3 };
    expect(bridge.pointer).toEqual({ x: 1, y: 2, t: 3 });
  });

  it("registers its tick through Pinkie.domWatch.poll when available", () => {
    const poll = vi.fn();
    const { target, intervals } = makeTarget({ Pinkie: { domWatch: { poll } } });
    installImmersion(target);
    expect(poll).toHaveBeenCalledWith(expect.any(Function), 300);
    expect(intervals).toHaveLength(0);
  });

  it("does not start an unmanaged interval without quiet or domWatch", () => {
    const { target, intervals } = makeTarget();
    installImmersion(target);
    expect(intervals).toHaveLength(0);
  });

  it("hands its tick to __pinkieQuiet.interval first, skipping domWatch and setInterval", () => {
    const interval = vi.fn(() => true);
    const poll = vi.fn();
    const { target, intervals } = makeTarget({
      __pinkieQuiet: { interval },
      Pinkie: { domWatch: { poll } },
    });
    installImmersion(target);
    expect(interval).toHaveBeenCalledWith("immersion", expect.any(Function), 300);
    expect(poll).not.toHaveBeenCalled();
    expect(intervals).toHaveLength(0);
  });

  it("registers suspend/resume explicitly and does not observe or animate during initial Quiet", () => {
    const thread = document.createElement("div");
    thread.className = "chat-thread";
    const composer = document.createElement("div");
    composer.className = "agent-chat__composer-combobox";
    const input = document.createElement("textarea");
    composer.append(input);
    document.body.append(thread, composer);
    const observer = new MutationObserver(() => {});
    const disconnect = vi.spyOn(observer, "disconnect");
    const createObserver = vi.fn(() => observer);
    const stop = vi.fn();
    const poll = vi.fn(() => ({ stop }));
    const unregister = vi.fn();
    let hooks: { suspend: () => void; resume: () => void } | undefined;
    const quiet = {
      quiet: true,
      register: vi.fn((_name: string, value: NonNullable<typeof hooks>) => {
        hooks = value;
        if (quiet.quiet) {
          value.suspend();
        }
      }),
      unregister,
    };
    const { target } = makeTarget({
      __pinkieQuiet: quiet,
      Pinkie: { domWatch: { createObserver, poll } },
    });
    try {
      const native = installImmersion(target)!;
      expect(quiet.register).toHaveBeenCalledExactlyOnceWith("immersion", expect.any(Object));
      expect(createObserver).not.toHaveBeenCalled();
      expect(poll).not.toHaveBeenCalled();
      input.dispatchEvent(new Event("input", { bubbles: true }));
      expect(native.energy).toBe(0);

      quiet.quiet = false;
      hooks!.resume();
      hooks!.resume();
      expect(createObserver).toHaveBeenCalledOnce();
      expect(poll).toHaveBeenCalledOnce();
      input.dispatchEvent(new Event("input", { bubbles: true }));
      expect(native.energy).toBe(0.12);

      quiet.quiet = true;
      hooks!.suspend();
      expect(disconnect).toHaveBeenCalledOnce();
      expect(stop).toHaveBeenCalledOnce();
      expect(native.energy).toBe(0);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      expect(native.energy).toBe(0);
      native.dispose();
      expect(unregister).toHaveBeenCalledExactlyOnceWith("immersion");
      quiet.quiet = false;
      hooks!.resume();
      expect(createObserver).toHaveBeenCalledOnce();
    } finally {
      composer.remove();
      thread.remove();
    }
  });

  it("falls back to domWatch.poll when __pinkieQuiet.interval declines", () => {
    const interval = vi.fn(() => false);
    const poll = vi.fn();
    const { target, intervals } = makeTarget({
      __pinkieQuiet: { interval },
      Pinkie: { domWatch: { poll } },
    });
    installImmersion(target);
    expect(interval).toHaveBeenCalledOnce();
    expect(poll).toHaveBeenCalledWith(expect.any(Function), 300);
    expect(intervals).toHaveLength(0);
  });

  it("builds the thread observer through domWatch.createObserver, never a raw MutationObserver", () => {
    const thread = document.createElement("div");
    thread.className = "chat-thread";
    document.body.append(thread);
    try {
      const RawObserver = vi.fn();
      const createObserver = vi.fn((callback: MutationCallback) => new MutationObserver(callback));
      const { target } = makeTarget({
        MutationObserver: RawObserver,
        Pinkie: { domWatch: { createObserver, poll: vi.fn() } },
      });
      installImmersion(target);
      expect(createObserver).toHaveBeenCalledOnce();
      expect(RawObserver).not.toHaveBeenCalled();
    } finally {
      thread.remove();
    }
  });

  describe("after dispose the poll never revives the thread observer", () => {
    function setup(extra: (createObserver: ReturnType<typeof vi.fn>) => Record<string, unknown>) {
      vi.useFakeTimers();
      const thread = document.createElement("div");
      thread.className = "chat-thread";
      document.body.append(thread);
      const createObserver = vi.fn((callback: MutationCallback) => new MutationObserver(callback));
      const target: Record<string, unknown> = {
        document,
        matchMedia: () => ({ matches: false }),
        requestAnimationFrame: (callback: (time: number) => void) =>
          setTimeout(() => callback(0), 0) as unknown as number,
        cancelAnimationFrame: (handle: number) => clearTimeout(handle),
        setTimeout: (callback: () => void, ms: number) =>
          setTimeout(callback, ms) as unknown as number,
        clearTimeout: (handle: number) => clearTimeout(handle),
        setInterval: (fn: () => void, ms: number) => setInterval(fn, ms) as unknown as number,
        clearInterval: (handle: number) => clearInterval(handle),
        MutationObserver,
        performance: { now: () => 0 },
        ...extra(createObserver),
      };
      return { target, createObserver, thread };
    }

    it("stops its own setInterval", () => {
      const { target, createObserver, thread } = setup((spy) => ({
        Pinkie: { domWatch: { createObserver: spy } },
      }));
      try {
        installImmersion(target);
        expect(createObserver).toHaveBeenCalledOnce();
        resetImmersionForTests();
        vi.advanceTimersByTime(3_000);
        expect(createObserver).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        thread.remove();
      }
    });

    it("stops the domWatch.poll handle", () => {
      const stop = vi.fn();
      let tick: (() => void) | null = null;
      const { target, createObserver, thread } = setup((spy) => ({
        Pinkie: {
          domWatch: {
            createObserver: spy,
            poll: (fn: () => void) => {
              tick = fn;
              return { stop };
            },
          },
        },
      }));
      try {
        installImmersion(target);
        resetImmersionForTests();
        expect(stop).toHaveBeenCalledOnce();
        tick!();
        expect(createObserver).toHaveBeenCalledOnce();
      } finally {
        thread.remove();
      }
    });

    it("turns a __pinkieQuiet tick (no handle to stop) into a no-op", () => {
      let tick: (() => void) | null = null;
      const { target, createObserver, thread } = setup((spy) => ({
        __pinkieQuiet: {
          interval: (_name: string, fn: () => void) => {
            tick = fn;
            return true;
          },
        },
        Pinkie: { domWatch: { createObserver: spy } },
      }));
      try {
        installImmersion(target);
        resetImmersionForTests();
        tick!();
        expect(createObserver).toHaveBeenCalledOnce();
      } finally {
        thread.remove();
      }
    });
  });

  it("reset removes the published bridge so a fresh install works", () => {
    const { target } = makeTarget();
    installImmersion(target);
    resetImmersionForTests();
    expect(Object.hasOwn(target, KEY)).toBe(false);
    expect(installImmersion(target)).not.toBeNull();
  });

  it("is inert when a legacy injection already owns __pinkieImmersion", () => {
    const owner = { legacy: true };
    const { target, intervals } = makeTarget({ [KEY]: owner });
    expect(installImmersion(target)).toBeNull();
    expect(target[KEY]).toBe(owner);
    expect(intervals).toHaveLength(0);
  });

  it("is inert without a document", () => {
    expect(installImmersion({})).toBeNull();
  });
});

it("unregisters its quiet task on disposal, without reviving a stale tick", () => {
  const unregister = vi.fn();
  const interval = vi.fn(() => true);
  const { target } = makeTarget({ __pinkieQuiet: { interval, unregister } });
  const installed = installImmersion(target)!;
  installed.dispose();
  installed.dispose();
  expect(unregister).toHaveBeenCalledExactlyOnceWith("immersion");
});
