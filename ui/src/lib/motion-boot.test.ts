/* @vitest-environment jsdom */

// K6-17 motion boot: behaviour contract of the native PinkieMotion
// (laolao-motion.js): progress clamping, image cache, mode assets, readiness.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPinkieMotion, installPinkieMotion } from "./motion-boot.ts";

const ASSET_HOOK = "__pinkieAsset";

type FakeImage = {
  decoding: string;
  naturalWidth: number;
  src: string;
  fire: (type: "load" | "error") => void;
};

function makeRoot(
  options: { reduced?: boolean; decodeFails?: boolean; width?: number; asset?: boolean } = {},
) {
  const created: FakeImage[] = [];
  const callbacks: Array<(now: number) => void> = [];
  class FakeImageCtor {
    decoding = "";
    naturalWidth = options.width ?? 10;
    src = "";
    private handlers = new Map<string, Array<() => void>>();
    addEventListener(type: string, handler: () => void) {
      this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
    }
    fire(type: string) {
      this.handlers.get(type)?.forEach((fn) => fn());
    }
    decode = () => (options.decodeFails ? Promise.reject(new Error("x")) : Promise.resolve());
    constructor() {
      created.push(this as unknown as FakeImage);
    }
  }
  const root: Record<string, unknown> = {
    document,
    Image: FakeImageCtor,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (cb: (now: number) => void) => {
      callbacks.push(cb);
      return callbacks.length;
    },
    matchMedia: () => ({ matches: options.reduced === true }),
    getComputedStyle: (el: HTMLElement) => ({ transform: el.style.transform }),
  };
  if (options.asset) {
    root[ASSET_HOOK] = (p: string) => `/assets${p}`;
  }
  return { root, created, callbacks };
}

function bar() {
  const fill = document.createElement("div");
  const label = document.createElement("span");
  const track = document.createElement("div");
  return { fill, label, track };
}

afterEach(() => {
  vi.useRealTimers();
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-laolao-mode-pending");
  document.documentElement.removeAttribute("data-laolao-mode-enter");
  document.body.innerHTML = "";
});

describe("progress", () => {
  it("clamps, never goes backwards, updates label / aria / transform", () => {
    const { root } = makeRoot();
    const motion = createPinkieMotion(root as never);
    const { fill, label, track } = bar();
    expect(motion.progress(fill, label, track, 40.4)).toBe(40);
    expect(label.textContent).toBe("40%");
    expect(track.getAttribute("aria-valuenow")).toBe("40");
    expect(fill.style.transform).toBe("scaleX(0.4)");
    expect(motion.progress(fill, label, track, 10)).toBe(40);
    expect(motion.progress(fill, label, track, 250)).toBe(100);
    expect(motion.progress(fill, label, track, "bad")).toBe(100);
    const other = bar();
    expect(motion.progress(other.fill, other.label, other.track, -5)).toBe(0);
  });

  it("visual:false updates text but leaves the transform alone", () => {
    const motion = createPinkieMotion(makeRoot().root as never);
    const { fill, label, track } = bar();
    motion.progress(fill, label, track, 30, { visual: false });
    expect(label.textContent).toBe("30%");
    expect(fill.style.transform).toBe("");
  });

  it("keeps FX width ownership visual-only and resumes static at the same percentage", () => {
    const motion = createPinkieMotion(makeRoot().root as never);
    const { fill, label, track } = bar();
    const host = document.createElement("div");
    host.className = "laolao-splash";
    fill.className = "laolao-splash__progress-fill";
    host.append(fill);
    motion.progress(fill, label, track, 50);
    host.classList.add("laolao-splash--fx");
    motion.progress(fill, label, track, 63);
    expect(label.textContent).toBe("63%");
    expect(track.getAttribute("aria-valuenow")).toBe("63");
    expect(fill.style.transform).toBe("scaleX(0.5)");
    host.classList.remove("laolao-splash--fx");
    motion.progress(fill, label, track, 63);
    expect(fill.style.transform).toBe("scaleX(0.63)");
  });

  it("displayedProgress reads scaleX / matrix from computed style or inline style", () => {
    const motion = createPinkieMotion(makeRoot().root as never);
    const { fill } = bar();
    expect(motion.displayedProgress(fill)).toBeNull();
    fill.style.transform = "scaleX(0.25)";
    expect(motion.displayedProgress(fill)).toBe(25);
    const rootMatrix = makeRoot().root;
    rootMatrix.getComputedStyle = () => ({ transform: "matrix(0.5, 0, 0, 1, 0, 0)" });
    expect(createPinkieMotion(rootMatrix as never).displayedProgress(fill)).toBe(50);
  });

  it("animateProgress needs Web Animations and respects reduced motion", () => {
    const { fill, label, track } = bar();
    const animate = vi.fn(() => ({}) as Animation);
    (fill as unknown as { animate: unknown }).animate = animate;
    const motion = createPinkieMotion(makeRoot().root as never);
    expect(motion.animateProgress(fill, label, track, 10, 60, 500, "easeOutQuad")).not.toBeNull();
    const call = animate.mock.calls[0] as unknown as [
      Array<{ transform: string }>,
      KeyframeAnimationOptions,
    ];
    expect(call[0]).toHaveLength(25);
    expect(call[0][0].transform).toBe("scaleX(0.1)");
    expect(call[0].at(-1)?.transform).toBe("scaleX(0.6)");
    expect(call[1]).toMatchObject({ duration: 500, easing: "linear", fill: "forwards" });
    expect(label.textContent).toBe("10%");
    const linear = createPinkieMotion(makeRoot().root as never);
    animate.mockClear();
    linear.animateProgress(fill, null, null, 0, 50, 100);
    expect((animate.mock.calls[0] as unknown as [unknown[]])[0]).toHaveLength(2);
    const reduced = createPinkieMotion(makeRoot({ reduced: true }).root as never);
    expect(reduced.animateProgress(fill, label, track, 0, 100, 100)).toBeNull();
    const plain = bar();
    // Shared jsdom suites may install a Web Animations prototype polyfill.
    // This specific fixture represents a browser without that API.
    Object.defineProperty(plain.fill, "animate", { value: undefined });
    expect(motion.animateProgress(plain.fill, null, null, 0, 100, 100)).toBeNull();
  });

  it("finishProgress completes immediately under reduced motion", async () => {
    const motion = createPinkieMotion(makeRoot({ reduced: true }).root as never);
    const { fill, label, track } = bar();
    await motion.finishProgress(fill, label, track);
    expect(label.textContent).toBe("100%");
  });

  it("finishProgress eases to 100 over the duration without a Web Animation", async () => {
    const { root, callbacks } = makeRoot();
    const motion = createPinkieMotion(root as never);
    const { fill, label, track } = bar();
    Object.defineProperty(fill, "animate", { value: undefined });
    motion.progress(fill, label, track, 50);
    let done = false;
    const promise = motion.finishProgress(fill, label, track, 100).then(() => {
      done = true;
    });
    callbacks.shift()?.(0);
    callbacks.shift()?.(50);
    expect(done).toBe(false);
    expect(Number.parseInt(label.textContent ?? "0", 10)).toBeGreaterThan(50);
    callbacks.shift()?.(100);
    await promise;
    expect(label.textContent).toBe("100%");
    expect(fill.style.transform).toBe("scaleX(1)");
  });
});

describe("preload / modeAssets", () => {
  it("caches by source and resolves true after load + decode", async () => {
    const { root, created } = makeRoot();
    const motion = createPinkieMotion(root as never);
    const first = motion.preload("/a.png");
    expect(motion.preload("/a.png")).toBe(first);
    expect(created).toHaveLength(1);
    expect(created[0].decoding).toBe("async");
    created[0].fire("load");
    await expect(first).resolves.toBe(true);
  });

  it("falls back to naturalWidth when decode fails and drops failures from the cache", async () => {
    const ok = makeRoot({ decodeFails: true, width: 5 });
    const motion = createPinkieMotion(ok.root as never);
    const p = motion.preload("/a.png");
    ok.created[0].fire("load");
    await expect(p).resolves.toBe(true);
    const bad = makeRoot();
    const m2 = createPinkieMotion(bad.root as never);
    const failing = m2.preload("/b.png");
    bad.created[0].fire("error");
    await expect(failing).resolves.toBe(false);
    m2.preload("/b.png");
    expect(bad.created).toHaveLength(2);
  });

  it("times out after 10s", async () => {
    vi.useFakeTimers();
    const { root } = makeRoot();
    root.setTimeout = setTimeout;
    root.clearTimeout = clearTimeout;
    const motion = createPinkieMotion(root as never);
    const pending = motion.preload("/slow.png");
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toBe(false);
  });

  it("modeAssets preloads transition, portrait and wallpaper; chat uses the plain wallpaper; metre none", async () => {
    const { root, created } = makeRoot({ asset: true });
    const motion = createPinkieMotion(root as never);
    const chat = motion.modeAssets("chat");
    expect(created.map((i) => i.src)).toEqual([
      "/assets/laolao-mode-transition-chat.png",
      "/assets/laolao-mode-chat-hd.png",
      "/assets/laolao-wallpaper.png",
    ]);
    created.forEach((i) => i.fire("load"));
    await expect(chat).resolves.toEqual([true, true, true]);
    motion.modeAssets("learning");
    expect(created.at(-1)?.src).toBe("/assets/laolao-wallpaper-learning.png");
    await expect(motion.modeAssets("metre")).resolves.toEqual([]);
  });
});

describe("stable / frames / enter / chatReady", () => {
  it("stable is true only after the condition held for the duration", () => {
    const motion = createPinkieMotion(makeRoot().root as never);
    let on = true;
    const check = motion.stable(() => on, 240);
    expect(check(0)).toBe(false);
    expect(check(239)).toBe(false);
    expect(check(240)).toBe(true);
    on = false;
    expect(check(300)).toBe(false);
    on = true;
    expect(check(400)).toBe(false);
  });

  it("frames resolves after two animation frames", async () => {
    const { root, callbacks } = makeRoot();
    const motion = createPinkieMotion(root as never);
    const done = motion.frames();
    callbacks.shift()?.(0);
    callbacks.shift()?.(16);
    await done;
  });

  it("a previous mode's entrance timer cannot remove the current entrance", () => {
    vi.useFakeTimers();
    const motion = createPinkieMotion(makeRoot().root as never);
    motion.enter();
    vi.advanceTimersByTime(1000);
    motion.enter();
    vi.advanceTimersByTime(250);
    expect(document.documentElement.getAttribute("data-laolao-mode-enter")).toBe("1");
    vi.advanceTimersByTime(1000);
    expect(document.documentElement.hasAttribute("data-laolao-mode-enter")).toBe(false);
  });

  it("enter sets data-laolao-mode-enter and clears it after 1250ms", () => {
    vi.useFakeTimers();
    const { root } = makeRoot();
    root.setTimeout = setTimeout;
    createPinkieMotion(root as never).enter();
    expect(document.documentElement.getAttribute("data-laolao-mode-enter")).toBe("1");
    vi.advanceTimersByTime(1250);
    expect(document.documentElement.hasAttribute("data-laolao-mode-enter")).toBe(false);
  });

  it("chatReady needs the mode, an input, no skeleton and a loaded portrait", () => {
    const motion = createPinkieMotion(makeRoot().root as never);
    expect(motion.chatReady("chat")).toBe(false);
    document.documentElement.setAttribute("data-laolao-mode-pending", "chat");
    const input = document.createElement("textarea");
    input.className = "agent-chat__input";
    document.body.append(input);
    expect(motion.chatReady("chat")).toBe(true);
    const skeleton = document.createElement("div");
    skeleton.className = "chat-loading-skeleton";
    document.body.append(skeleton);
    expect(motion.chatReady("chat")).toBe(false);
    skeleton.remove();
    document.documentElement.setAttribute("data-laolao-mode", "project");
    document.documentElement.removeAttribute("data-laolao-mode-pending");
    expect(motion.chatReady("chat")).toBe(false);
    expect(motion.chatReady("project")).toBe(true);
  });
});

describe("installPinkieMotion", () => {
  it("publishes PinkieMotion and Pinkie.motion", () => {
    const { root } = makeRoot();
    const api = installPinkieMotion(root);
    expect(root.PinkieMotion).toBe(api);
    expect((root.Pinkie as { motion: unknown }).motion).toBe(api);
    expect(Object.isFrozen(api)).toBe(true);
  });

  it("keeps native-first motion aliases stable under a late legacy assignment", () => {
    const { root } = makeRoot();
    const api = installPinkieMotion(root);
    expect(() => {
      root.PinkieMotion = { legacy: true };
    }).not.toThrow();
    expect(root.PinkieMotion).toBe(api);
    expect((root.Pinkie as { motion: unknown }).motion).toBe(api);
  });

  it("is inert with a legacy PinkieMotion or without a document", () => {
    const { root } = makeRoot();
    const legacy = {};
    root.PinkieMotion = legacy;
    expect(installPinkieMotion(root)).toBeNull();
    expect(root.PinkieMotion).toBe(legacy);
    expect(installPinkieMotion({})).toBeNull();
  });
});

it("promotes the parser progress object without losing carried progress or its identity", () => {
  const { root } = makeRoot();
  document.body.innerHTML = `<div id="laolao-splash" data-handoff-bootstrapped="1">
    <div role="progressbar" aria-valuenow="83"><div id="laolao-splash-fill" style="transform:scaleX(0.83)"></div></div>
    <span id="laolao-splash-percentage">83%</span></div>`;
  const parserMarker = Symbol.for("pinkie.motion.parser-progress.v1");
  const early = { [parserMarker]: true, progress: () => 83 };
  root.PinkieMotion = early;
  const promoted = installPinkieMotion(root)!;
  const fill = document.getElementById("laolao-splash-fill")!;
  const label = document.getElementById("laolao-splash-percentage");
  const track = document.querySelector('[role="progressbar"]');
  expect(promoted).toBe(early);
  expect(root.PinkieMotion).toBe(early);
  expect(promoted.progress(fill, label, track, 68)).toBe(83);
  expect(label?.textContent).toBe("83%");
  expect(fill.style.transform).toBe("scaleX(0.83)");
  expect(promoted.progress(fill, label, track, 91)).toBe(91);
  expect(track?.getAttribute("aria-valuenow")).toBe("91");
  expect(typeof promoted.finishProgress).toBe("function");
  expect(Object.hasOwn(early, parserMarker)).toBe(false);
});
