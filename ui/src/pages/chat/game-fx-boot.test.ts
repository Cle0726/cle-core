/* @vitest-environment jsdom */

// K6 game-fx boot: native replacement for laolao-game-fx.js.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StudyGameFxEngine, StudyGameFxOptions } from "../../lib/study-game/types.ts";
import { installGameFx, type GameFxBridge, type GameFxTarget } from "./game-fx-boot.ts";

const FX = "__pinkieGameFx";
const SIG = "__pinkieGameSig";
const VENDORS = "__pinkieDeskVendors";

function makeTarget(extra: Record<string, unknown> = {}): GameFxTarget & EventTarget {
  const events = new EventTarget();
  return Object.assign(events, {
    document,
    location: { href: "https://pinkie.local/chat?session=main" },
    localStorage: window.localStorage,
    ...extra,
  }) as unknown as GameFxTarget & EventTarget;
}

const alias = (fx: GameFxBridge, name: string) =>
  (fx as unknown as Record<string, (arg?: unknown) => unknown>)[name];

function fakeEngine(): StudyGameFxEngine {
  return {
    forceTier: vi.fn(),
    getRenderer: vi.fn(() => null),
    kick: vi.fn(),
    setTimeScale: vi.fn(),
    kinds: ["stars"],
  } as unknown as StudyGameFxEngine;
}

function harness(
  extra: Record<string, unknown> = {},
  importModule?: (url: string) => Promise<unknown>,
) {
  const target = makeTarget(extra);
  const seen: StudyGameFxOptions[] = [];
  const engine = fakeEngine();
  const create = vi.fn((options: StudyGameFxOptions) => {
    seen.push(options);
    return engine;
  });
  const ok = installGameFx(target, { create, importModule });
  const read = () => (target as Record<string, unknown>)[FX] as GameFxBridge;
  return { target, create, engine, seen, ok, read };
}

beforeEach(() => {
  document.body.replaceChildren();
  delete document.documentElement.dataset.pinkieGamefx;
  document.documentElement.removeAttribute("data-pinkie-gamefx-flat");
  window.localStorage.clear();
});

describe("installGameFx", () => {
  it("stays inert when the legacy injection (or anything else) already owns the name", () => {
    const legacy = { burst() {} };
    const { ok, create, read } = harness({ __pinkieGameFx: legacy });
    expect(ok).toBe(false);
    expect(read()).toBe(legacy);
    expect(create).not.toHaveBeenCalled();
  });

  it("does nothing without a document", () => {
    const target = { location: { href: "https://pinkie.local/" } } as GameFxTarget;
    expect(installGameFx(target, { create: vi.fn() })).toBe(false);
    expect(Object.hasOwn(target, "__pinkieGameFx")).toBe(false);
  });

  it("creates nothing until the bridge is read, then exactly one engine", async () => {
    const { ok, create, read, target } = harness();
    const ready = vi.fn();
    target.addEventListener("pinkie:gamefx-ready", ready);
    expect(ok).toBe(true);
    expect(create).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();

    const first = read();
    expect(read()).toBe(first);
    expect(create).toHaveBeenCalledTimes(1);
    expect(ready).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it("ignores late writes and is not reconfigurable", () => {
    const { target, read } = harness();
    const first = read();
    (target as Record<string, unknown>)[FX] = { burst() {} };
    expect(read()).toBe(first);
    expect(Object.getOwnPropertyDescriptor(target, "__pinkieGameFx")?.configurable).toBe(false);
    expect(installGameFx(target, { create: vi.fn() })).toBe(false);
  });

  it("keeps the injection's QA aliases pointing at the native methods", () => {
    const { read, engine } = harness();
    const fx = read();
    expect(fx.kinds).toEqual(["stars"]);
    alias(fx, "_timeScale")(0.2);
    alias(fx, "_forceTier")("quiet");
    alias(fx, "_kick")();
    alias(fx, "_renderer")();
    expect(engine.setTimeScale).toHaveBeenCalledWith(0.2);
    expect(engine.forceTier).toHaveBeenCalledWith("quiet");
    expect(engine.kick).toHaveBeenCalled();
    expect(engine.getRenderer).toHaveBeenCalled();
  });

  it("only borrows the running desk timeline and releases that exact instance", () => {
    const { read, seen, target } = harness();
    read();
    const [options] = seen;
    expect(options.getSig?.()).toBeNull();
    const sig = { alive: () => false };
    (target as Record<string, unknown>)[SIG] = sig;
    expect(options.getSig?.()).toBe(sig);

    expect(() => options.gsap?.globalTimeline?.pause()).not.toThrow();
    const timeline = (paused = false) => ({
      paused: () => paused,
      pause: vi.fn(),
      resume: vi.fn(),
    });
    const pageGsap = { globalTimeline: timeline() };
    (target as Record<string, unknown>).gsap = pageGsap;
    document.body.innerHTML = '<div id="pinkie-study-desk"></div>';
    options.gsap?.globalTimeline?.pause();
    expect(pageGsap.globalTimeline.pause).not.toHaveBeenCalled();
    const deskGsap = { globalTimeline: timeline() };
    (target as Record<string, unknown>)[VENDORS] = { gsap: deskGsap };
    options.gsap?.globalTimeline?.pause();
    options.gsap?.globalTimeline?.pause();
    expect(deskGsap.globalTimeline.pause).toHaveBeenCalledTimes(1);
    const replacement = { globalTimeline: timeline(true) };
    (target as Record<string, unknown>)[VENDORS] = { gsap: replacement };
    options.gsap?.globalTimeline?.resume();
    expect(deskGsap.globalTimeline.resume).toHaveBeenCalledTimes(1);
    options.gsap?.globalTimeline?.pause();
    options.gsap?.globalTimeline?.resume();
    expect(replacement.globalTimeline.pause).not.toHaveBeenCalled();
    expect(replacement.globalTimeline.resume).not.toHaveBeenCalled();
    expect(pageGsap.globalTimeline.resume).not.toHaveBeenCalled();
  });

  it("loads the vendored Three.js from the bundle root and falls back to null", async () => {
    const three = { REVISION: "160" };
    const importModule = vi.fn(async (url: string) => {
      if (url.endsWith("three.module.min.js")) {
        return three;
      }
      throw new Error("404");
    });
    const { read, seen } = harness({}, importModule);
    read();
    const [options] = seen;
    expect(options.baseUrl).toBe("https://pinkie.local/");
    await expect(options.loadThree?.()).resolves.toBe(three);
    await expect(options.loadAddons?.()).resolves.toBeNull();
    expect(importModule.mock.calls.map(([url]) => url)).toEqual([
      "https://pinkie.local/laolao-vendor-three.module.min.js",
      "https://pinkie.local/laolao-vendor-three-addons.module.min.js",
    ]);
  });

  it("shakes the study desk content by default, like the injection", () => {
    const { read, seen } = harness();
    read();
    const [options] = seen;
    expect(options.defaultShakeTarget?.()).toBeNull();
    document.body.innerHTML =
      '<div id="pinkie-study-desk"><div class="desk-content" id="content"></div></div>';
    expect(options.defaultShakeTarget?.()?.id).toBe("content");
    document.getElementById("content")!.remove();
    expect(options.defaultShakeTarget?.()?.id).toBe("pinkie-study-desk");
  });

  it("wires the real engine: settings applied to <html> only after first read", () => {
    const target = makeTarget({ importModule: undefined });
    expect(installGameFx(target, { importModule: async () => null })).toBe(true);
    expect(document.documentElement.dataset.pinkieGamefx).toBeUndefined();
    const fx = (target as Record<string, unknown>)[FX] as GameFxBridge;
    try {
      expect(document.documentElement.dataset.pinkieGamefx).toBe("cinematic");
      expect(fx.tiers.map((tier) => tier.id)).toEqual(["cinematic", "lush", "standard", "quiet"]);
      fx.setTier("quiet");
      expect(document.documentElement.dataset.pinkieGamefx).toBe("quiet");
      expect(JSON.parse(window.localStorage.getItem("pinkie.gamefx.v1") ?? "{}").tier).toBe(
        "quiet",
      );
    } finally {
      fx.destroy();
    }
  });

  it("pauses actual desk animations for overlapping hitstops without resuming ones already paused", async () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const desk = document.createElement("div");
    desk.id = "pinkie-study-desk";
    document.body.append(desk);
    const animation = {
      playState: "running",
      pause: vi.fn(() => {
        animation.playState = "paused";
      }),
      play: vi.fn(() => {
        animation.playState = "running";
      }),
    };
    const alreadyPaused = { playState: "paused", pause: vi.fn(), play: vi.fn() };
    const getAnimations = vi.fn(() => [animation, alreadyPaused]);
    Object.defineProperty(desk, "getAnimations", { value: getAnimations });
    const target = makeTarget();
    installGameFx(target);
    const fx = (target as Record<string, unknown>)[FX] as GameFxBridge;
    try {
      const first = fx.hitstop(70);
      expect(getAnimations).toHaveBeenCalledWith({ subtree: true });
      expect(animation.pause).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(40);
      const second = fx.hitstop(70);
      await vi.advanceTimersByTimeAsync(32);
      await expect(first).resolves.toBe(true);
      expect(animation.play).not.toHaveBeenCalled();
      expect(document.documentElement.dataset.pinkieHitstop).toBe("1");
      await vi.advanceTimersByTimeAsync(38);
      await expect(second).resolves.toBe(true);
      expect(animation.play).toHaveBeenCalledTimes(1);
      expect(alreadyPaused.pause).not.toHaveBeenCalled();
      expect(alreadyPaused.play).not.toHaveBeenCalled();
      expect(document.documentElement.dataset.pinkieHitstop).toBeUndefined();

      const leaving = fx.hitstop(160);
      expect(animation.playState).toBe("paused");
      target.dispatchEvent(new Event("pinkie:study-desk-unmount"));
      expect(document.documentElement.dataset.pinkieHitstop).toBeUndefined();
      expect(animation.playState).toBe("running");
      expect(alreadyPaused.play).not.toHaveBeenCalled();
      desk.remove();
      await vi.advanceTimersByTimeAsync(160);
      await expect(leaving).resolves.toBe(true);
      expect(animation.play).toHaveBeenCalledTimes(2);
    } finally {
      fx.destroy();
      desk.remove();
      hidden.mockRestore();
      vi.useRealTimers();
    }
  });
});

it("guards scripted award pulses and CSS animations using the presence of the reduced-motion attribute", async () => {
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const { dirname, resolve } = await import("node:path");
  const src = dirname(fileURLToPath(import.meta.url));
  const fx = readFileSync(resolve(src, "../../lib/study-game/fx.ts"), "utf8");
  expect(fx).toContain('hasAttribute("data-pinkie-reduce-motion")');
  expect(fx).not.toMatch(/dataset\.pinkieReduceMotion === "1"/);
  expect(fx).toMatch(
    /function pulse\([^]*?if \(settings\(\)\.reduced \|\| typeof node.animate !== "function"\) \{\s*return;\s*\}\s*node\.animate\(/,
  );
  const css = readFileSync(resolve(src, "../../styles/boot/896-study-game-fx.css"), "utf8");
  expect(css).toContain("html[data-pinkie-reduce-motion] .pk-gamefx-layer *");
});
