/* @vitest-environment jsdom */

// K6-17 quiet boot: native scheduler behind window.__pinkieQuiet. Covers the
// Metre toggle, late registration, interval(), legacy inertness and rest-boot.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installQuiet, resetQuietForTests } from "./quiet-boot.ts";
import { installRest } from "./rest-boot.ts";

const tick = () => new Promise((r) => setTimeout(r, 0));
const root = () => document.documentElement;
const w = window as unknown as Record<string, any>;

beforeEach(() => {
  resetQuietForTests(w);
  root().removeAttribute("data-laolao-mode");
  root().removeAttribute("data-pinkie-quiet");
  delete w.Pinkie;
});
afterEach(() => {
  resetQuietForTests(w);
  vi.useRealTimers();
});

describe("installQuiet", () => {
  it("publishes the bridge and suspends/resumes with the Metre mode", async () => {
    const bridge = installQuiet(w);
    expect(bridge).not.toBeNull();
    expect(w.__pinkieQuiet.quiet).toBe(false);
    const suspend = vi.fn();
    const resume = vi.fn();
    w.__pinkieQuiet.register("m", { suspend, resume });
    const events: boolean[] = [];
    w.addEventListener("pinkie:quiet-change", (e: CustomEvent) => events.push(e.detail.quiet));
    root().setAttribute("data-laolao-mode", "metre");
    await tick();
    expect(w.__pinkieQuiet.quiet).toBe(true);
    expect(root().hasAttribute("data-pinkie-quiet")).toBe(true);
    expect(suspend).toHaveBeenCalledTimes(1);
    root().setAttribute("data-laolao-mode", "pinkie");
    await tick();
    expect(resume).toHaveBeenCalledTimes(1);
    expect(root().hasAttribute("data-pinkie-quiet")).toBe(false);
    expect(events).toEqual([true, false]);
  });

  it("suspends a module that registers while already quiet; unregister drops it", () => {
    root().setAttribute("data-laolao-mode", "metre");
    installQuiet(w);
    const suspend = vi.fn();
    w.__pinkieQuiet.register("late", { suspend });
    expect(suspend).toHaveBeenCalledTimes(1);
    expect(w.__pinkieQuiet.unregister("late")).toBe(true);
    expect(w.__pinkieQuiet.unregister("late")).toBe(false);
  });

  it("interval() stops in Metre and restarts on leaving", () => {
    vi.useFakeTimers();
    const bridge = installQuiet(w)!;
    const fn = vi.fn();
    expect(w.__pinkieQuiet.interval("poll", fn, 100)).toBe(true);
    vi.advanceTimersByTime(250);
    expect(fn).toHaveBeenCalledTimes(2);
    root().setAttribute("data-laolao-mode", "metre");
    bridge._apply();
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(2);
    root().setAttribute("data-laolao-mode", "pinkie");
    bridge._apply();
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("a throwing hook does not stop the others", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const bridge = installQuiet(w)!;
    const ok = vi.fn();
    w.__pinkieQuiet.register("bad", {
      suspend: () => {
        throw new Error("x");
      },
    });
    w.__pinkieQuiet.register("ok", { suspend: ok });
    root().setAttribute("data-laolao-mode", "metre");
    bridge._apply();
    expect(ok).toHaveBeenCalledTimes(1);
  });

  it("is inert when a legacy injection owns __pinkieQuiet (no double run)", () => {
    const legacy = Object.freeze({ quiet: false, register: vi.fn() });
    w.__pinkieQuiet = legacy;
    expect(installQuiet(w)).toBeNull();
    expect(w.__pinkieQuiet).toBe(legacy);
    root().setAttribute("data-laolao-mode", "metre");
    expect(root().hasAttribute("data-pinkie-quiet")).toBe(false);
    delete w.__pinkieQuiet;
  });

  it("rest-boot registers with the native quiet bridge", () => {
    installQuiet(w);
    const real = w.__pinkieQuiet;
    const t = w as Record<string, any>;
    delete t.__pinkieRest;
    const rest = installRest(t as never);
    expect(rest).not.toBeNull();
    // rest-boot registered itself as "rest": a later Metre switch suspends it.
    root().setAttribute("data-laolao-mode", "metre");
    real._apply();
    expect(real.quiet).toBe(true);
    expect(rest!.inspect().running).toBe(false);
    delete t.__pinkieRest;
  });
});
