/* @vitest-environment jsdom */

// K6-18 rest boot: native replacement for laolao-rest.js (打盹和自动减负).
/* oxlint-disable no-underscore-dangle -- exercises the injection's debug hooks (_evaluate / _setLevel / _clock) kept on __pinkieRest */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EASE_LADDER } from "../pages/config/rest-state.ts";
import {
  EASE_CHANGE_EVENT,
  EASE_NOTICE,
  installRest,
  REST_CHANGE_EVENT,
  type RestDeps,
} from "./rest-boot.ts";

const LEGACY_KEY = "__pinkieRest";
const root = document.documentElement;

type Harness = {
  target: Record<string, unknown>;
  events: EventTarget;
  deps: RestDeps;
  advance: (ms: number) => void;
  now: () => number;
  frame: (t: number) => void;
  runningChanged: () => void;
  intervals: Map<number, () => void>;
  restEvents: unknown[];
  easeEvents: unknown[];
};

let hidden = false;
let focused = true;

beforeEach(() => {
  hidden = false;
  focused = true;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const name of [
    "data-pinkie-away",
    "data-pinkie-rest",
    "data-pinkie-running",
    "data-pinkie-easing",
    "data-laolao-mode-pending",
  ]) {
    root.removeAttribute(name);
  }
  document.body.replaceChildren();
  delete (document as { getAnimations?: unknown }).getAnimations;
});

function makeHarness(extra: Record<string, unknown> = {}): Harness {
  // performance.now() is never 0 in a page; 0 would read as "has focus" for blurredAt.
  let t = 1_000;
  let nextId = 1;
  let pendingFrame: ((t: number) => void) | null = null;
  let runningCallback: () => void = () => undefined;
  const intervals = new Map<number, () => void>();
  const events = new EventTarget();
  const restEvents: unknown[] = [];
  const easeEvents: unknown[] = [];
  events.addEventListener(REST_CHANGE_EVENT, (e) => restEvents.push((e as CustomEvent).detail));
  events.addEventListener(EASE_CHANGE_EVENT, (e) => easeEvents.push((e as CustomEvent).detail));
  const deps: RestDeps = {
    now: () => t,
    setInterval: (fn) => {
      const id = nextId++;
      intervals.set(id, fn);
      return id as unknown as ReturnType<typeof setInterval>;
    },
    clearInterval: (id) => intervals.delete(id as unknown as number),
    requestAnimationFrame: (fn) => {
      pendingFrame = fn;
      return nextId++;
    },
    cancelAnimationFrame: () => {
      pendingFrame = null;
    },
    watchRunning: (_root, callback) => {
      runningCallback = callback;
    },
  };
  const target: Record<string, unknown> = {
    document,
    addEventListener: events.addEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    ...extra,
  };
  return {
    target,
    events,
    deps,
    advance: (ms) => {
      t += ms;
    },
    now: () => t,
    frame: (at) => {
      const fn = pendingFrame;
      pendingFrame = null;
      fn?.(at);
    },
    runningChanged: () => runningCallback(),
    intervals,
    restEvents,
    easeEvents,
  };
}

function install(h: Harness) {
  return installRest(h.target, h.deps)!;
}

function fakeLoop(iterations: number) {
  const animation = {
    playState: "running" as AnimationPlayState,
    effect: { getComputedTiming: () => ({ iterations }) },
    pause: vi.fn(() => {
      animation.playState = "paused";
    }),
    play: vi.fn(() => {
      animation.playState = "running";
    }),
  };
  return animation;
}

describe("installRest · 打盹", () => {
  it("is inert when a legacy injection already owns __pinkieRest", () => {
    const h = makeHarness();
    const legacy = Object.freeze({ away: false });
    h.target[LEGACY_KEY] = legacy;
    expect(installRest(h.target, h.deps)).toBeNull();
    expect(h.target[LEGACY_KEY]).toBe(legacy);
    expect(h.intervals.size).toBe(0);
  });

  it("parks Windows ambience after 30s without input but keeps run status live", () => {
    const h = makeHarness();
    h.target.chrome = { webview: {} };
    const bridge = install(h);
    const previous = root.dataset.pinkiePlatform;
    try {
      root.dataset.pinkiePlatform = "windows";
      h.advance(29_999);
      bridge._evaluate();
      expect(bridge.away).toBe(false);
      h.advance(1);
      bridge._evaluate();
      expect([bridge.away, bridge.rest]).toEqual([true, true]);
      root.setAttribute("data-pinkie-running", "");
      h.runningChanged();
      expect([bridge.away, bridge.rest]).toEqual([true, false]);
      h.events.dispatchEvent(new Event("keydown"));
      expect([bridge.away, bridge.rest]).toEqual([false, false]);
    } finally {
      if (previous === undefined) {
        delete root.dataset.pinkiePlatform;
      } else {
        root.dataset.pinkiePlatform = previous;
      }
    }
  });

  it("dozes after 5 idle minutes, and rests once Pinkie has been idle 30s", () => {
    const h = makeHarness();
    const bridge = install(h);
    h.advance(299_000);
    bridge._evaluate();
    expect(bridge.away).toBe(false);
    h.advance(1_000);
    bridge._evaluate();
    expect([bridge.away, bridge.rest]).toEqual([true, true]);
    expect(root.hasAttribute("data-pinkie-away")).toBe(true);
    expect(root.hasAttribute("data-pinkie-rest")).toBe(true);
    expect(h.restEvents).toEqual([{ away: true, rest: true }]);
  });

  it("is away but not resting while Pinkie works, and rests 30s after the run ends", () => {
    const h = makeHarness();
    const bridge = install(h);
    root.setAttribute("data-pinkie-running", "");
    h.advance(300_000);
    bridge._evaluate();
    expect([bridge.away, bridge.rest]).toEqual([true, false]);
    root.removeAttribute("data-pinkie-running");
    h.runningChanged();
    h.advance(29_000);
    bridge._evaluate();
    expect(bridge.rest).toBe(false);
    h.advance(1_000);
    bridge._evaluate();
    expect(bridge.rest).toBe(true);
  });

  it("wakes the buddy as soon as a run starts, without waiting for the tick", () => {
    const h = makeHarness();
    const bridge = install(h);
    h.advance(400_000);
    bridge._evaluate();
    expect(bridge.rest).toBe(true);
    root.setAttribute("data-pinkie-running", "");
    h.runningChanged();
    expect([bridge.away, bridge.rest]).toEqual([true, false]);
  });

  it("dozes after 20s in the background and wakes on focus", () => {
    const h = makeHarness();
    const bridge = install(h);
    h.events.dispatchEvent(new Event("blur"));
    h.advance(20_000);
    h.intervals.values().next().value!();
    expect(bridge.away).toBe(true);
    h.events.dispatchEvent(new Event("focus"));
    expect([bridge.away, bridge.rest]).toEqual([false, false]);
    expect(root.hasAttribute("data-pinkie-away")).toBe(false);
  });

  it("wakes on any input", () => {
    const h = makeHarness();
    const bridge = install(h);
    h.advance(400_000);
    bridge._evaluate();
    h.events.dispatchEvent(new Event("pointerdown"));
    expect([bridge.away, bridge.rest]).toEqual([false, false]);
    bridge._evaluate();
    expect(bridge.away).toBe(false);
  });

  it("never dozes during the splash / mode transition, with reduced motion, or hidden", () => {
    const splash = document.createElement("div");
    splash.id = "laolao-splash";
    document.body.append(splash);
    const h = makeHarness();
    const bridge = install(h);
    h.advance(400_000);
    bridge._evaluate();
    expect(bridge.away).toBe(false);
    splash.remove();
    root.setAttribute("data-laolao-mode-pending", "");
    bridge._evaluate();
    expect(bridge.away).toBe(false);
    root.removeAttribute("data-laolao-mode-pending");
    // Staging restarted the grace period: away now, rest only 30s later.
    bridge._evaluate();
    expect([bridge.away, bridge.rest]).toEqual([true, false]);

    const r = makeHarness({ __pinkieMotion: { reduce: true } });
    const reduced = install(r);
    r.advance(400_000);
    reduced._evaluate();
    expect(reduced.away).toBe(false);
  });

  it("leaves dozing when the tab is hidden", () => {
    const h = makeHarness();
    const bridge = install(h);
    h.advance(400_000);
    bridge._evaluate();
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    expect([bridge.away, bridge.rest]).toEqual([false, false]);
    bridge._evaluate();
    expect(bridge.away).toBe(false);
  });

  it("pauses only infinite animations while resting and resumes them on wake", () => {
    const loop = fakeLoop(Infinity);
    const once = fakeLoop(1);
    (document as { getAnimations?: unknown }).getAnimations = () => [loop, once];
    const h = makeHarness();
    const bridge = install(h);
    h.advance(400_000);
    bridge._evaluate();
    expect(loop.pause).toHaveBeenCalledTimes(1);
    expect(once.pause).not.toHaveBeenCalled();
    expect(bridge.inspect().pausedLoops).toBe(1);
    bridge.wake();
    expect(loop.play).toHaveBeenCalledTimes(1);
    expect(bridge.inspect().pausedLoops).toBe(0);
  });

  it("the debug clock hooks shift the timers like the injection's", () => {
    const h = makeHarness();
    const bridge = install(h);
    h.advance(1_000);
    bridge._clock.idleFor = 300_000;
    bridge._clock.runEndedFor = 30_000;
    bridge._evaluate();
    expect([bridge.away, bridge.rest]).toEqual([true, true]);
  });
});

describe("installRest · 自动减负", () => {
  function feed(h: Harness, from: number, to: number, gap: number): number {
    let t = from;
    while (t < to) {
      t += gap;
      h.frame(t);
    }
    return t;
  }

  it("steps down after three janky windows, tells once, and steps back after 60 calm seconds", () => {
    const setEase = vi.fn();
    const say = vi.fn();
    const h = makeHarness({
      PinkieTuning: { auto: true, level: "standard", setEase },
      __pinkieBuddy: { say },
    });
    const bridge = install(h);
    h.frame(1);
    let t = feed(h, 1, 15_001, 100);
    expect(bridge.level).toBe(1);
    expect(setEase).toHaveBeenLastCalledWith(EASE_LADDER[1]);
    expect(root.hasAttribute("data-pinkie-easing")).toBe(true);
    expect(h.easeEvents).toEqual([{ level: 1 }]);
    expect(say).toHaveBeenCalledWith(EASE_NOTICE);

    t = feed(h, t, t + 15_000, 100);
    expect(bridge.level).toBe(2);
    expect(say).toHaveBeenCalledTimes(1);

    t = feed(h, t, t + 66_000, 16);
    expect(bridge.level).toBe(1);
    feed(h, t, t + 66_000, 16);
    expect(bridge.level).toBe(0);
    expect(setEase).toHaveBeenLastCalledWith(EASE_LADDER[0]);
    expect(root.hasAttribute("data-pinkie-easing")).toBe(false);
  });

  it("does nothing unless 自动减负 is on at 标准, and snaps back when it is switched off", () => {
    const tuning = { auto: false, level: "standard", setEase: vi.fn() };
    const h = makeHarness({ PinkieTuning: tuning });
    const bridge = install(h);
    h.frame(1);
    feed(h, 1, 20_001, 100);
    expect(bridge.level).toBe(0);
    expect(tuning.setEase).not.toHaveBeenCalled();

    bridge._setLevel(2);
    expect(bridge.level).toBe(2);
    h.events.dispatchEvent(new Event("pinkie:tuning-change"));
    expect(bridge.level).toBe(0);
  });

  it("stops measuring when the window loses focus or the page is quiet", () => {
    const quiet = { quiet: false, register: vi.fn() };
    const h = makeHarness({ __pinkieQuiet: quiet });
    const raf = vi.spyOn(h.deps, "requestAnimationFrame");
    install(h);
    expect(raf).toHaveBeenCalledTimes(1);
    focused = false;
    h.frame(10);
    expect(raf).toHaveBeenCalledTimes(1);
    focused = true;
    quiet.quiet = true;
    h.events.dispatchEvent(new Event("focus"));
    expect(raf).toHaveBeenCalledTimes(1);
    quiet.quiet = false;
    h.events.dispatchEvent(new Event("focus"));
    expect(raf).toHaveBeenCalledTimes(2);
  });

  it("stops the 60fps frame probe after idle when not running and resumes on input or run start", () => {
    const tuning = { auto: true, level: "standard", setEase: vi.fn() };
    const h = makeHarness({ PinkieTuning: tuning });
    const raf = vi.spyOn(h.deps, "requestAnimationFrame");
    install(h);
    expect(raf).toHaveBeenCalledTimes(1);
    h.frame(10);
    expect(raf).toHaveBeenCalledTimes(2);

    // After 3s of no input while idle at level 0, stop scheduling rAF.
    h.advance(3_500);
    h.frame(3_510);
    expect(raf).toHaveBeenCalledTimes(2);

    // Input resumes probing immediately.
    h.events.dispatchEvent(new Event("pointerdown"));
    expect(raf).toHaveBeenCalledTimes(3);

    // Run starting also resumes probing after idle.
    h.advance(3_500);
    h.frame(7_010);
    expect(raf).toHaveBeenCalledTimes(3);
    root.setAttribute("data-pinkie-running", "");
    h.runningChanged();
    expect(raf).toHaveBeenCalledTimes(4);
  });
});

describe("installRest · Metre quiet + bridge", () => {
  it("registers with __pinkieQuiet: suspend stops everything, resume restarts the tick", () => {
    let hooks: { suspend: () => void; resume: () => void } | null = null;
    const h = makeHarness({
      __pinkieQuiet: {
        quiet: false,
        register: (_name: string, next: { suspend: () => void; resume: () => void }) => {
          hooks = next;
        },
      },
    });
    const bridge = install(h);
    h.advance(400_000);
    bridge._evaluate();
    bridge._setLevel(1);
    hooks!.suspend();
    expect(h.intervals.size).toBe(0);
    expect([bridge.away, bridge.rest, bridge.level]).toEqual([false, false, 0]);
    hooks!.resume();
    expect(h.intervals.size).toBe(1);
    h.intervals.values().next().value!();
    expect(bridge.away).toBe(true);
  });

  it("publishes a frozen bridge on __pinkieRest and Pinkie.rest", () => {
    const existing = { night: {} };
    const h = makeHarness({ Pinkie: existing });
    const bridge = install(h);
    expect(h.target[LEGACY_KEY]).toBe(bridge);
    expect((existing as Record<string, unknown>).rest).toBe(bridge);
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(bridge.inspect()).toMatchObject({ away: false, rest: false, level: 0, auto: false });
  });

  it("returns null without a document", () => {
    expect(installRest({})).toBeNull();
  });
});
