import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUDDY_RIG_KEY,
  installBuddyRig,
  PINKIE_REST_KEY,
  type BuddyRigBoot,
} from "./buddy-rig-boot.ts";
import { BUDDY_RIG_GRID_X, BUDDY_RIG_GRID_Y, type BuddyRigAnalysis } from "./buddy-rig.ts";

type Host = Window & Record<string, unknown>;
const host = window as unknown as Host;

// Any WebGL call is a recorded no-op; the few the rig reads back get sane values.
function createProxyGl() {
  const loseContext = vi.fn<() => void>();
  const fns = new Map<PropertyKey, ReturnType<typeof vi.fn>>();
  const gl = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "then") {
          return undefined;
        }
        let fn = fns.get(prop);
        if (!fn) {
          let impl: (...args: unknown[]) => unknown = () => ({});
          if (prop === "getExtension") {
            impl = () => ({ loseContext });
          } else if (prop === "getAttribLocation") {
            impl = () => 0;
          } else if (prop === "getShaderParameter" || prop === "getProgramParameter") {
            impl = () => true;
          } else if (prop === "getShaderInfoLog" || prop === "getProgramInfoLog") {
            impl = () => "";
          }
          fn = vi.fn(impl);
          fns.set(prop, fn);
        }
        return fn;
      },
    },
  );
  return { gl: gl as WebGLRenderingContext, loseContext };
}

const fakeAnalysis = (): BuddyRigAnalysis => ({
  width: 120,
  height: 80,
  eyes: [{ box: [0.2, 0.3, 0.05, 0.05], cx: 0.22, cy: 0.32, lid: [1, 0.8, 0.9] }],
  head: { x: 0.33, y: 0.4 },
  weights: new Float32Array((BUDDY_RIG_GRID_X + 1) * (BUDDY_RIG_GRID_Y + 1) * 3),
  mask: {} as ImageData,
});

describe("K6-20 buddy-rig boot (laolao-buddy-rig.js)", () => {
  let boot: BuddyRigBoot | null = null;
  let loadImage: ReturnType<typeof vi.fn<(src: string) => Promise<HTMLImageElement>>>;
  let analyse: ReturnType<typeof vi.fn<(img: HTMLImageElement) => BuddyRigAnalysis>>;

  const install = (gl: WebGLRenderingContext | null = null) => {
    boot = installBuddyRig(host, { loadImage, analyse, getWebGLContext: () => gl });
    return boot;
  };
  const figure = () => {
    const el = document.createElement("button");
    document.body.append(el);
    return el;
  };

  beforeEach(() => {
    loadImage = vi.fn(
      async (src: string) =>
        ({ src, naturalWidth: 120, naturalHeight: 80 }) as unknown as HTMLImageElement,
    );
    analyse = vi.fn(fakeAnalysis);
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn(() => 1),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
  });

  afterEach(() => {
    boot?.dispose();
    boot = null;
    delete host.PinkieTuning;
    delete host[PINKIE_REST_KEY];
    delete host[BUDDY_RIG_KEY];
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it("publishes the legacy contract on window.__pinkieBuddyRig", () => {
    const installed = install();
    expect(installed).not.toBeNull();
    const api = host[BUDDY_RIG_KEY] as Record<string, unknown>;
    expect(api).toBe(installed?.api);
    expect(Object.keys(api).toSorted()).toEqual(
      ["GRID_X", "GRID_Y", "analyse", "attach", "prepare", "warm"].toSorted(),
    );
    expect(api.GRID_X).toBe(36);
    expect(api.GRID_Y).toBe(22);
    expect(Object.isFrozen(api)).toBe(true);
  });

  it("leaves an active legacy script in charge, but accepts disabled placeholders", () => {
    const script = document.createElement("script");
    script.src = "/laolao-buddy-rig.js";
    script.defer = true;
    document.head.append(script);
    try {
      expect(install()).toBeNull();
      script.type = "application/x-pinkie-legacy";
      expect(install()).not.toBeNull();
    } finally {
      script.remove();
    }
  });

  it("releases owned WebGL rigs and stops stale API handles on dispose", () => {
    const { gl, loseContext } = createProxyGl();
    const installed = install(gl)!;
    const node = figure();
    const rig = installed.api.attach(node);
    expect(rig?.canvas.isConnected).toBe(true);
    installed.dispose();
    expect(rig?.canvas.isConnected).toBe(false);
    expect(loseContext).toHaveBeenCalledTimes(1);
    expect(installed.api.attach(node)).toBeNull();
  });

  it("prepare resolves legacy-shaped data (W / H aliases) and analyses each picture once", async () => {
    const api = install()!.api;
    const first = await api.prepare("/buddy/rest.png");
    const again = await api.prepare("/buddy/rest.png");
    expect(again).toBe(first);
    expect(loadImage).toHaveBeenCalledTimes(1);
    expect(analyse).toHaveBeenCalledTimes(1);
    expect(first.W).toBe(120);
    expect(first.H).toBe(80);
    expect(first.width).toBe(120);
    expect(first.height).toBe(80);
    expect((first.img as unknown as { src: string }).src).toBe("/buddy/rest.png");
    expect(first.eyes).toHaveLength(1);
    expect(first.head).toEqual({ x: 0.33, y: 0.4 });
    expect(first.weights).toHaveLength((BUDDY_RIG_GRID_X + 1) * (BUDDY_RIG_GRID_Y + 1) * 3);
  });

  it("analyse adds the legacy size names too", () => {
    const api = install()!.api;
    const result = api.analyse({} as HTMLImageElement);
    expect(result.W).toBe(120);
    expect(result.H).toBe(80);
  });

  it("warm fills the same cache prepare reads from", async () => {
    const api = install()!.api;
    api.warm(["/buddy/happy.png"]);
    await vi.waitFor(() => expect(loadImage).toHaveBeenCalledWith("/buddy/happy.png"));
    await api.prepare("/buddy/happy.png");
    expect(loadImage).toHaveBeenCalledTimes(1);
  });

  it("attach builds a native rig on the shared cache, sized by PinkieTuning.pixelRatio", async () => {
    const pixelRatio = vi.fn((cap: number) => Math.min(cap, 1.25));
    host.PinkieTuning = { pixelRatio };
    const api = install(createProxyGl().gl)!.api;
    await api.prepare("/buddy/rest.png");

    const el = figure();
    const rig = api.attach(el);
    expect(rig).not.toBeNull();
    expect(el.querySelector("canvas.pinkie-buddy__rig")).toBe(rig?.canvas);
    expect(pixelRatio).toHaveBeenCalledWith(2);

    // Legacy companion sets these after attach.
    const onReady = vi.fn();
    rig!.onReady = onReady;
    await expect(rig!.setImage("/buddy/rest.png")).resolves.toBe(true);
    expect(loadImage).toHaveBeenCalledTimes(1);
    expect(rig!.isRunning()).toBe(true);

    rig!.destroy();
    expect(el.querySelector("canvas")).toBeNull();
  });

  it("attached rigs stay paused while window.__pinkieRest.rest is set", async () => {
    host[PINKIE_REST_KEY] = { rest: true };
    const api = install(createProxyGl().gl)!.api;
    const rig = api.attach(figure());
    await expect(rig!.setImage("/buddy/rest.png")).resolves.toBe(true);
    expect(rig!.isRunning()).toBe(false);
    rig!.destroy();
  });

  it("failed image swaps resolve false even for a synchronously broken loader and leave the last picture", async () => {
    loadImage.mockImplementation((src) => {
      if (src.endsWith("broken.png")) {
        return Promise.reject(new Error("synthetic broken image"));
      }
      if (src.endsWith("invalid.png")) {
        throw new Error("synthetic invalid source");
      }
      return Promise.resolve({
        src,
        naturalWidth: 120,
        naturalHeight: 80,
      } as unknown as HTMLImageElement);
    });
    const api = install(createProxyGl().gl)!.api;
    const rig = api.attach(figure())!;
    expect(await rig.setImage("/buddy/good.png")).toBe(true);
    // Existing companion callers deliberately do not await setImage.
    void rig.setImage("/buddy/broken.png");
    await expect(rig.setImage("/buddy/invalid.png")).resolves.toBe(false);
    await expect(rig.setImage("/buddy/broken.png")).resolves.toBe(false);
    expect(rig).toMatchObject({ front: { data: { img: { src: "/buddy/good.png" } } }, back: null });
    rig.destroy();
  });

  it("cancels a pending crossfade when the latest selection returns to the current image", async () => {
    let id = 0;
    const frames = new Map<number, FrameRequestCallback>();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frames.set(++id, cb);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (frame: number) => frames.delete(frame));
    loadImage.mockImplementation((src) =>
      Promise.resolve({
        src,
        naturalWidth: 120,
        naturalHeight: 80,
      } as unknown as HTMLImageElement),
    );
    const rig = install(createProxyGl().gl)!.api.attach(figure())!;
    expect(await rig.setImage("/buddy/a.png")).toBe(true);
    expect(await rig.setImage("/buddy/b.png")).toBe(true);
    expect(rig).toMatchObject({ back: { data: { img: { src: "/buddy/b.png" } } } });
    expect(await rig.setImage("/buddy/a.png")).toBe(true);
    const next = frames.entries().next().value!;
    frames.delete(next[0]);
    next[1](performance.now() + 3000);
    expect(rig).toMatchObject({ front: { data: { img: { src: "/buddy/a.png" } } }, back: null });
    rig.destroy();
  });

  it("schedules exactly one frame while attending, cancels every frame during rest, and resumes once", async () => {
    let id = 0;
    const frames = new Map<number, FrameRequestCallback>();
    const timers = new Map<number, { cb: () => void; ms: number }>();
    let timerId = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frames.set(++id, cb);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (frame: number) => frames.delete(frame));
    vi.stubGlobal("setTimeout", (cb: () => void, ms = 0) => {
      timers.set(++timerId, { cb, ms });
      return timerId;
    });
    vi.stubGlobal("clearTimeout", (t: number) => timers.delete(t));
    const api = install(createProxyGl().gl)!.api;
    const rig = api.attach(figure())!;
    await rig.setImage("/buddy/rest.png");
    rig.attend(45, 30, 100000);
    expect(frames.size).toBe(1);
    const next = frames.entries().next().value!;
    frames.delete(next[0]);
    next[1](performance.now() + 3000);
    // Paced via setTimeout -> single rAF (never synchronously re-queues rAF).
    expect(frames.size).toBe(0);
    expect(timers.size).toBe(1);
    expect(rig.isRunning()).toBe(true);
    const pendingTimer = timers.entries().next().value!;
    timers.delete(pendingTimer[0]);
    pendingTimer[1].cb();
    expect(frames.size).toBe(1);
    host[PINKIE_REST_KEY] = { rest: true };
    window.dispatchEvent(new Event("pinkie:rest-change"));
    expect(frames.size).toBe(0);
    expect(timers.size).toBe(0);
    expect(rig.isRunning()).toBe(false);
    rig.impulse("key");
    expect(frames.size).toBe(0);
    expect(timers.size).toBe(0);
    host[PINKIE_REST_KEY] = { rest: false };
    window.dispatchEvent(new Event("pinkie:rest-change"));
    window.dispatchEvent(new Event("pinkie:rest-change"));
    expect(frames.size).toBe(1);
    rig.destroy();
    expect(frames.size).toBe(0);
    expect(timers.size).toBe(0);
    window.dispatchEvent(new Event("pinkie:rest-change"));
    expect(frames.size).toBe(0);
  });

  it("paces BuddyRig at 20fps idle vs <=60fps lively/working and never calls checkVisibility per frame", async () => {
    let id = 0;
    let timerId = 0;
    const frames = new Map<number, FrameRequestCallback>();
    const timers = new Map<number, { cb: () => void; ms: number }>();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frames.set(++id, cb);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (frame: number) => frames.delete(frame));
    vi.stubGlobal("setTimeout", (cb: () => void, ms = 0) => {
      timers.set(++timerId, { cb, ms });
      return timerId;
    });
    vi.stubGlobal("clearTimeout", (t: number) => timers.delete(t));
    const el = figure();
    const checkVis = vi.fn(() => true);
    Object.defineProperty(el, "checkVisibility", { value: checkVis, configurable: true });
    const rig = install(createProxyGl().gl)!.api.attach(el)!;
    await rig.setImage("/buddy/rest.png");
    const runOne = (ts: number) => {
      const next = frames.entries().next().value!;
      frames.delete(next[0]);
      next[1](ts);
      const pending = timers.entries().next().value!;
      timers.delete(pending[0]);
      return pending[1];
    };
    const idleTimer = runOne(performance.now());
    expect(idleTimer.ms).toBeGreaterThanOrEqual(45);
    idleTimer.cb();
    rig.setMood("working");
    const workingTimer = runOne(performance.now() + 50);
    expect(workingTimer.ms).toBeLessThanOrEqual(17);
    expect(checkVis).not.toHaveBeenCalled();
    rig.destroy();
  });

  it("attach returns null under reduced motion or without WebGL", () => {
    const api = install(createProxyGl().gl)!.api;
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true })),
    );
    expect(api.attach(figure())).toBeNull();
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: false })),
    );
    boot?.dispose();
    const noGl = install(null)!.api;
    expect(noGl.attach(figure())).toBeNull();
  });

  it("is inert when the legacy injection already owns the global", () => {
    const legacy = { attach: () => null };
    host[BUDDY_RIG_KEY] = legacy;
    expect(installBuddyRig(host)).toBeNull();
    expect(host[BUDDY_RIG_KEY]).toBe(legacy);
  });

  it("keeps the global writable and configurable (#427)", () => {
    install();
    const descriptor = Object.getOwnPropertyDescriptor(host, BUDDY_RIG_KEY);
    expect(descriptor?.writable).toBe(true);
    expect(descriptor?.configurable).toBe(true);
    expect(() => {
      host[BUDDY_RIG_KEY] = { replaced: true };
    }).not.toThrow();
  });

  it("dispose removes the global so a later install can own it again", () => {
    install();
    boot?.dispose();
    boot = null;
    expect(Object.hasOwn(host, BUDDY_RIG_KEY)).toBe(false);
    expect(install()).not.toBeNull();
  });

  it("returns null without a document", () => {
    expect(installBuddyRig({} as Record<string, unknown>)).toBeNull();
  });

  it("skips eager background warming on Windows WebView2", async () => {
    document.documentElement.dataset.pinkiePlatform = "windows";
    try {
      const api = install(createProxyGl().gl)!.api;
      api.warm(["/buddy/rest.png", "/buddy/happy.png"]);
      await new Promise((r) => setTimeout(r, 400));
      expect(loadImage).not.toHaveBeenCalled();
    } finally {
      delete document.documentElement.dataset.pinkiePlatform;
    }
  });
});
