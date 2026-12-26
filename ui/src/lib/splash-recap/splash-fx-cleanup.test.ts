// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { mountSplashFx, SPLASH_FX_TIMINGS, type SplashFxEnv } from "./splash-fx.ts";

afterEach(() => document.body.replaceChildren());

function setup(hidden = true) {
  let now = 0;
  const events: string[] = [];
  const timers = new Map<number, { callback: () => void; delay: number }>();
  const frames = new Map<number, (time: number) => void>();
  let nextId = 0;
  const resize = new Set<() => void>();
  // Model a driver that synchronously drains queued GPU commands on loss.
  const loseContext = vi.fn(() => {
    events.push("driver-loss");
    now += 480;
  });
  const getExtension = vi.fn(() => ({ loseContext }));
  const glMethods: Record<string, unknown> = {
    getExtension,
    createShader: () => ({}),
    createProgram: () => ({}),
    createTexture: () => ({}),
    createBuffer: () => ({}),
    getUniformLocation: () => ({}),
    getAttribLocation: () => 0,
    getShaderParameter: () => true,
    getProgramParameter: () => true,
  };
  const gl = new Proxy(glMethods, {
    get(target, name) {
      if (typeof name !== "string") {
        return undefined;
      }
      return target[name] ?? (/^[A-Z]/.test(name) ? 1 : () => undefined);
    },
  }) as unknown as WebGLRenderingContext;
  const ctx = new Proxy<Record<string, unknown>>(
    { globalAlpha: 1, createRadialGradient: () => ({ addColorStop() {} }) },
    { get: (target, key) => target[String(key)] ?? (() => undefined) },
  ) as unknown as CanvasRenderingContext2D;
  const noopImage = () => {
    const image = document.createElement("img");
    Object.defineProperties(image, {
      naturalWidth: { value: 1672 },
      naturalHeight: { value: 1000 },
      src: {
        set() {
          queueMicrotask(() => image.dispatchEvent(new Event("load")));
        },
      },
    });
    return image;
  };
  const env: SplashFxEnv = {
    window: {
      devicePixelRatio: 1,
      requestAnimationFrame(callback) {
        frames.set(++nextId, callback);
        return nextId;
      },
      cancelAnimationFrame(id) {
        frames.delete(id);
      },
      addEventListener(_event, listener) {
        resize.add(listener);
      },
      removeEventListener(_event, listener) {
        resize.delete(listener);
      },
      setTimeout(callback, delay) {
        timers.set(++nextId, { callback, delay });
        return nextId;
      },
      clearTimeout(id) {
        timers.delete(id);
      },
      now: () => now,
      getComputedStyle: () => ({ filter: "blur(18px)" }) as CSSStyleDeclaration,
    },
    document: {
      hidden,
      createElement: (tag) => document.createElement(tag),
      createImageElement: noopImage,
    },
    canvas: { getWebGLContext: () => gl, getContext2D: () => ctx, isWebglAvailable: () => true },
    motion: { prefersReducedMotion: () => false, isDisabledByPreference: () => false },
  };
  const host = document.body.appendChild(document.createElement("div"));
  host.innerHTML = `<div class="laolao-splash__progress-shell" aria-valuenow="50">
    <div class="laolao-splash__progress-fill"></div></div>
    <span class="laolao-splash__message">正在打开</span>`;
  const onImpact = vi.fn(() => events.push("impact"));
  const handle = mountSplashFx(env, { host, onImpact })!;
  function runTask(delay: number) {
    const item = [...timers].find(([, timer]) => timer.delay === delay);
    expect(item).toBeDefined();
    const [id, timer] = item!;
    timers.delete(id);
    timer.callback();
  }
  return {
    handle,
    host,
    timers,
    frames,
    resize,
    loseContext,
    getExtension,
    onImpact,
    events,
    now: () => now,
    runTask,
  };
}

it("settles a hidden finish before any blocking WebGL context loss, preserving immediate impact and cancellation", async () => {
  const f = setup();
  await f.handle.ready;
  expect(f.handle.active).toBe(true);
  expect(f.frames.size).toBe(1);
  expect(f.resize.size).toBe(1);
  expect(f.timers.size).toBe(0);
  const start = f.now();
  const finished = f.handle.finish();
  expect(f.handle.active).toBe(false);
  expect(f.frames.size).toBe(0);
  expect(f.resize.size).toBe(0);
  expect(f.onImpact).toHaveBeenCalledTimes(1);
  expect(f.host.querySelector(".laolao-splash__gl,.laolao-splash__particles")).toBeNull();
  expect(f.now() - start).toBeLessThan(50);
  await finished;
  f.events.push("finished");
  expect(f.now() - start).toBeLessThan(50);
  expect(f.getExtension).not.toHaveBeenCalled();
  expect(f.events).toEqual(["impact", "finished"]);
  expect([...f.timers.values()].map((timer) => timer.delay)).toEqual([0]);
  expect(f.handle.finish()).toBe(finished);
  f.handle.dispose();
  expect(f.timers.size).toBe(1);
  f.runTask(0);
  expect(f.events).toEqual(["impact", "finished", "driver-loss"]);
  expect(f.loseContext).toHaveBeenCalledTimes(1);
  expect(f.timers.size).toBe(0);
});

it("keeps abort DOM restoration synchronous and releases the same GPU handle once afterward", async () => {
  const f = setup(false);
  await f.handle.ready;
  expect(f.host.querySelector(".laolao-splash__gl")).not.toBeNull();
  expect(f.host.classList.contains("laolao-splash--fx")).toBe(true);
  const start = f.now();
  f.handle.dispose();
  expect(f.handle.active).toBe(false);
  expect(f.host.querySelector(".laolao-splash__gl")).toBeNull();
  expect(f.host.classList.contains("laolao-splash--fx")).toBe(false);
  expect(f.frames.size).toBe(0);
  expect(f.resize.size).toBe(0);
  await f.handle.finish();
  expect(f.onImpact).not.toHaveBeenCalled();
  expect(f.now() - start).toBeLessThan(50);
  expect(f.loseContext).not.toHaveBeenCalled();
  f.runTask(0);
  expect(f.loseContext).toHaveBeenCalledTimes(1);
  expect(f.timers.size).toBe(0);
});

it("settles stalled animation fallback exactly once without waiting for GPU loss", async () => {
  const f = setup(false);
  await f.handle.ready;
  const finished = f.handle.finish();
  const fallback =
    SPLASH_FX_TIMINGS.FINISH +
    SPLASH_FX_TIMINGS.EXIT_DELAY +
    SPLASH_FX_TIMINGS.IMPACT +
    SPLASH_FX_TIMINGS.HOLE +
    1500;
  expect([...f.timers.values()].map((timer) => timer.delay)).toEqual([fallback]);
  f.runTask(fallback);
  expect(f.handle.active).toBe(false);
  await finished;
  expect(f.onImpact).toHaveBeenCalledTimes(1);
  expect(f.host.querySelector(".laolao-splash__gl")).not.toBeNull();
  expect(f.loseContext).not.toHaveBeenCalled();
  expect(f.frames.size).toBe(0);
  expect(f.resize.size).toBe(0);
  expect([...f.timers.values()].map((timer) => timer.delay)).toEqual([0]);
  f.runTask(0);
  expect(f.loseContext).toHaveBeenCalledTimes(1);
  expect(f.timers.size).toBe(0);
});

it("keeps hidden teardown and deferred release safe when the external impact callback throws", async () => {
  const f = setup();
  await f.handle.ready;
  let detachedAtImpact = false;
  f.onImpact.mockImplementationOnce(() => {
    detachedAtImpact = !f.host.querySelector(".laolao-splash__gl,.laolao-splash__particles");
    throw new Error("synthetic impact failure");
  });
  await f.handle.finish();
  expect(detachedAtImpact).toBe(true);
  expect(f.handle.active).toBe(false);
  expect(f.onImpact).toHaveBeenCalledTimes(1);
  expect(f.loseContext).not.toHaveBeenCalled();
  f.runTask(0);
  expect(f.loseContext).toHaveBeenCalledTimes(1);
  expect(f.timers.size).toBe(0);
});
