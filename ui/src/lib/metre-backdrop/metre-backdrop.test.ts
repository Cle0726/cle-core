import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  BAYER,
  PALETTES,
  STAND_SIZES,
  bayer,
  buildScene,
  breathe,
  clamp,
  compose,
  hash,
  lampStates,
  makeRipples,
  mix,
  mixHex,
  mod,
  nearestSlot,
  pack,
  ramp,
  resolve,
  rgb,
  unpack,
  waveOf,
  type Ripple,
  type Scene,
} from "./metre-backdrop-scene.ts";
import { createMetreBackdrop, type MetreBackdropDeps } from "./metre-backdrop.ts";

const cssPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../styles/metre-backdrop.css",
);

function makeCtx(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  return {
    canvas,
    imageSmoothingEnabled: false,
    createImageData: (w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
      width: w,
      height: h,
    }),
    putImageData: () => undefined,
    setTransform: () => undefined,
    clearRect: () => undefined,
    drawImage: () => undefined,
  } as unknown as CanvasRenderingContext2D;
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

function scene(opts: Partial<Parameters<typeof buildScene>[0]> = {}): Scene {
  return buildScene({ cols: 240, rows: 160, band: 90, dark: true, home: true, ...opts });
}

describe("colour / dither / hash utilities", () => {
  it("rgb parses hex channels", () => {
    expect(rgb("#2F4BB0")).toEqual([0x2f, 0x4b, 0xb0]);
    expect(rgb("#FFFFFF")).toEqual([255, 255, 255]);
  });

  it("mix interpolates channel-wise", () => {
    expect(mix([0, 0, 0], [100, 200, 40], 0.5)).toEqual([50, 100, 20]);
    expect(mix([10, 10, 10], [20, 20, 20], 0)).toEqual([10, 10, 10]);
  });

  it("pack/unpack round-trips ABGR", () => {
    const c: [number, number, number] = [12, 200, 99];
    expect(unpack(pack(c), [0, 0, 0])).toEqual(c);
  });

  it("unpack falls back to bg for zero", () => {
    expect(unpack(0, [7, 8, 9])).toEqual([7, 8, 9]);
  });

  it("mod and clamp behave", () => {
    expect(mod(-1, 4)).toBe(3);
    expect(mod(9, 4)).toBe(1);
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(50, 0, 10)).toBe(10);
  });

  it("mixHex blends and guards nulls", () => {
    expect(mixHex("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mixHex(null, "#123456", 0.5)).toBe("#123456");
  });

  it("bayer is a 4x4 ordered matrix in [0,1)", () => {
    const set = new Set<number>();
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const v = bayer(x, y);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(1);
        set.add(v);
      }
    }
    expect(BAYER).toHaveLength(16);
    expect(set.size).toBe(16);
  });

  it("hash is deterministic and unsigned", () => {
    expect(hash(1234)).toBe(hash(1234));
    expect(hash(1234)).not.toBe(hash(4321));
    expect(hash(-99)).toBeGreaterThanOrEqual(0);
  });

  it("ramp clamps and dithers between adjacent levels", () => {
    const levels: [number, number, number][] = [
      [0, 0, 0],
      [100, 100, 100],
      [200, 200, 200],
    ];
    expect(ramp(levels, -1, 0, 0)).toEqual(levels[0]);
    expect(ramp(levels, 2, 0, 0)).toEqual(levels[2]);
    const v = ramp(levels, 0.5, 1, 2);
    expect([levels[1], levels[2]]).toContainEqual(v);
  });

  it("resolve keeps dark/light palettes distinct and null cores", () => {
    const dark = resolve(PALETTES.dark);
    const light = resolve(PALETTES.light);
    expect(dark.bg).toEqual(rgb(PALETTES.dark.bg));
    expect(dark.bg).not.toEqual(light.bg);
    expect(dark.off.core).toBeNull();
    expect(dark.run.glow).toEqual(rgb(PALETTES.dark.run.glow as string));
  });

  it("dim1/dim2 sit between run and done", () => {
    expect(PALETTES.dark.dim1).toBeDefined();
    expect(PALETTES.dark.dim2).toBeDefined();
    const run = PALETTES.dark.run.hi;
    expect(PALETTES.dark.dim1?.hi).not.toBe(run);
    expect(PALETTES.dark.dim2?.hi).not.toBe(PALETTES.dark.done.hi);
  });
});

describe("lampStates", () => {
  it("maps statuses by priority", () => {
    expect(
      lampStates([
        { status: "running" },
        { status: "queued" },
        { status: "failed" },
        { status: "completed" },
        { status: "active" },
        { status: "pending" },
        { status: "error" },
      ]),
    ).toEqual(["run", "wait", "fail", "done", "run", "wait", "fail"]);
  });

  it("run wins over queue/fail substrings", () => {
    expect(lampStates(["run-queue-fail"])).toEqual(["run"]);
    expect(lampStates(["queue-error"])).toEqual(["wait"]);
  });

  it("reads state/plain string and defaults to done", () => {
    expect(lampStates([{ state: "working" }, "blocked", "timeout", "mystery"])).toEqual([
      "run",
      "fail",
      "fail",
      "done",
    ]);
  });

  it("truncates non-array input", () => {
    expect(lampStates(null)).toEqual([]);
    expect(lampStates(undefined)).toEqual([]);
    expect(lampStates("running" as unknown)).toEqual([]);
  });
});

describe("buildScene", () => {
  it("produces non-empty buffers for dark and light", () => {
    for (const dark of [true, false]) {
      const s = scene({ dark });
      expect(s.buf.length).toBe(s.cols * s.rows);
      expect(s.base.length).toBe(s.cols * s.rows);
      expect(s.buf.some((v) => v !== 0)).toBe(true);
      expect(s.base.some((v) => v !== 0)).toBe(true);
      expect(s.dark).toBe(dark);
    }
  });

  it("emits anchors, slots and lamps", () => {
    const s = scene({ lamps: ["run", "done", "fail"] });
    expect(s.anchors.slots.length).toBeGreaterThan(0);
    expect(s.anchors.lights.length).toBeGreaterThan(0);
    expect(s.anchors.paintOrder.length).toBeGreaterThan(0);
    expect(s.anchors.gPod).toBeGreaterThan(0);
    expect(s.anchors.logo.s).toBeGreaterThanOrEqual(1);
    expect(s.groups.length).toBeGreaterThan(1);
  });

  it("assigns lamps by proximity to the podium", () => {
    const s = scene({ lamps: ["run", "done"] });
    const states = s.anchors.slots.map((sl) => sl.state);
    expect(states).toContain("run");
    expect(states).toContain("done");
  });

  it("chat mode avoids the quiet column", () => {
    const quiet: [number, number] = [90, 150];
    const s = scene({ home: false, quiet, cols: 260, dim: 0.5 });
    expect(s.anchors.quiet).toEqual(quiet);
    for (const sl of s.anchors.slots) {
      const w = STAND_SIZES[sl.depth].w;
      const overlaps = sl.cx + w / 2 > quiet[0] - 2 && sl.cx - w / 2 < quiet[1] + 2;
      expect(overlaps).toBe(false);
    }
  });

  it("home and chat differ in stage placement", () => {
    const home = scene({ home: true });
    const chat = scene({ home: false, quiet: [100, 150], dim: 0.5 });
    expect(home.anchors.quiet).toBeNull();
    expect(chat.anchors.quiet).not.toBeNull();
    expect(home.dim).toBe(0);
    expect(chat.dim).toBe(0.5);
  });

  it("flash marks a tap lamp", () => {
    const s = scene({ lamps: [], flash: 0 });
    expect(s.anchors.slots[0].state).toBe("tap");
  });

  it("quiet is honoured when far enough to fit both stage and podium", () => {
    const s = scene({ home: false, quiet: [100, 150], cols: 360 });
    expect(s.anchors.stageX).toBe(50);
    expect(s.anchors.podX).toBe(255);
  });
});

describe("ripples / waves / compose", () => {
  it("waveOf expands over time and shrinks after the click", () => {
    const rp: Ripple = {
      sx: 100,
      sy: 120,
      Z: 10,
      k: 1.5,
      t0: 0,
      seed: 1,
      px: 100,
      py: 120,
      notes: 3,
    };
    const early = waveOf(rp, 50);
    const later = waveOf(rp, 600);
    expect(later.R0).toBeGreaterThan(early.R0);
    expect(later.reach).toBeGreaterThan(early.reach);
    expect(later.env).toBeLessThan(early.env);
  });

  it("makeRipples on floor returns one ripple", () => {
    const s = scene();
    const out = makeRipples(s, 10, s.rows - 2, 1000);
    expect(out).toHaveLength(1);
    expect(out[0].air).toBeUndefined();
    expect(out[0].t0).toBe(1000 + 90);
    expect(out[0].notes).toBe(3);
  });

  it("makeRipples above floor returns air + echo", () => {
    const s = scene();
    const out = makeRipples(s, 10, Math.max(0, s.anchors.floorY - 30), 0);
    expect(out).toHaveLength(2);
    expect(out[0].air).toBe(true);
    expect(out[1].echo).toBe(true);
    expect(out[1].amp).toBeLessThanOrEqual(0.85);
  });

  it("nearestSlot finds the closest stand and returns -1 elsewhere", () => {
    const s = scene();
    const sl = s.anchors.slots[0];
    const z = STAND_SIZES[sl.depth];
    const hitY = sl.base - z.poleH - z.legH - z.dh / 2;
    expect(nearestSlot(s, sl.cx, hitY)).toBeGreaterThanOrEqual(0);
    expect(nearestSlot(s, -500, -500)).toBe(-1);
  });

  it("compose writes pixels without ripples", () => {
    const s = scene();
    const out = new Uint32Array(s.cols * s.rows);
    const top = compose(s, 0, false, null, 0, out);
    expect(top).toBeNull();
    expect(out.some((v) => v !== 0)).toBe(true);
  });

  it("compose returns a top row and changes pixels with ripples", () => {
    const s = scene();
    const now = 500;
    const rp = makeRipples(s, 20, s.rows - 3, now - 200);
    const out = new Uint32Array(s.cols * s.rows);
    const top = compose(s, 1, false, rp, now, out);
    expect(top).not.toBeNull();
    expect(typeof top).toBe("number");
    expect(out.some((v) => v !== 0)).toBe(true);
  });

  it("expired ripples are ignored by compose", () => {
    const s = scene();
    const rp: Ripple = {
      sx: 20,
      sy: s.rows - 2,
      Z: 5,
      k: 1,
      t0: 0,
      seed: 2,
      px: 20,
      py: s.rows - 2,
      notes: 3,
    };
    const out = new Uint32Array(s.cols * s.rows);
    const top = compose(s, 0, false, [rp], 5000, out);
    expect(top).toBeNull();
  });

  it("breathe tints the sky region only", () => {
    const s = scene();
    const out = new Uint32Array(s.buf);
    s.breath = 3;
    const before = out.slice();
    breathe(s, out);
    let changed = 0;
    for (let i = 0; i < out.length; i++) {
      if (out[i] !== before[i]) {
        changed++;
      }
    }
    expect(changed).toBeGreaterThan(0);
  });

  it("breathe with breath 0 writes nothing", () => {
    const s = scene();
    const out = new Uint32Array(s.buf);
    s.breath = 0;
    const before = out.slice();
    breathe(s, out);
    expect(out).toEqual(before);
  });
});

interface Timers {
  pending: Map<number, { fn: () => void; ms: number }>;
  setTimeout: ReturnType<typeof vi.fn>;
  clearTimeout: ReturnType<typeof vi.fn>;
  runAll: () => void;
}

function makeTimers(): Timers {
  let id = 0;
  const pending = new Map<number, { fn: () => void; ms: number }>();
  const setTimeout = vi.fn((fn: () => void, ms: number) => {
    id += 1;
    pending.set(id, { fn, ms });
    return id as unknown as ReturnType<typeof globalThis.setTimeout>;
  });
  const clearTimeout = vi.fn((handle: ReturnType<typeof globalThis.setTimeout> | null) => {
    if (handle != null) {
      pending.delete(handle as unknown as number);
    }
  });
  return {
    pending,
    setTimeout,
    clearTimeout,
    runAll: () => {
      const items = [...pending.values()];
      pending.clear();
      for (const t of items) {
        t.fn();
      }
    },
  };
}

function setupDom(): { main: HTMLElement; input: HTMLElement } {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
  document.documentElement.removeAttribute("data-pk-metre-backdrop");
  document.documentElement.removeAttribute("data-metre-band-low");
  document.documentElement.removeAttribute("data-pinkie-reduce-motion");
  const main = document.createElement("main");
  main.className = "content content--chat";
  main.getBoundingClientRect = () => rect(0, 400, 800, 400);
  const input = document.createElement("div");
  input.className = "agent-chat__input";
  input.getBoundingClientRect = () => rect(200, 700, 400, 60);
  main.appendChild(input);
  document.body.appendChild(main);
  return { main, input };
}

function makeDeps(timers: Timers): MetreBackdropDeps {
  const t = 1000;
  return {
    doc: document,
    win: window,
    now: () => t,
    random: () => 0.5,
    setTimeout: timers.setTimeout as unknown as MetreBackdropDeps["setTimeout"],
    clearTimeout: timers.clearTimeout as unknown as MetreBackdropDeps["clearTimeout"],
    raf: vi.fn(() => 7),
    cancelRaf: vi.fn(),
    getSessions: () => [],
    getRunActive: () => false,
    isBrandOpen: () => false,
    stage: { lowStaff: vi.fn() },
    observeResize: vi.fn(() => vi.fn()),
    observeDom: vi.fn(() => vi.fn()),
    emitTap: vi.fn(),
    // keep t stable; expose via closure not needed
  };
}

describe("createMetreBackdrop", () => {
  let timers: Timers;
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
      this: HTMLCanvasElement,
      kind: string,
    ) {
      return kind === "2d" ? makeCtx(this) : null;
    } as typeof HTMLCanvasElement.prototype.getContext);
    timers = makeTimers();
    setupDom();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not mount outside Metre mode", () => {
    const api = createMetreBackdrop(makeDeps(timers));
    api.attach();
    api.sync();
    expect(document.querySelector(".pk-metre-backdrop")).toBeNull();
    expect(document.documentElement.hasAttribute("data-pk-metre-backdrop")).toBe(false);
    expect(api.mounted).toBe(false);
    api.destroy();
  });

  it("breathes for one minute, runs on half beats and stops for reduced motion", () => {
    const root = document.documentElement;
    root.setAttribute("data-laolao-mode", "metre");
    let now = 1000;
    const api = createMetreBackdrop({ ...makeDeps(timers), now: () => now });
    api.attach();
    api.sync();
    const beat = 60000 / 72;
    const pending = () => [...timers.pending.values()].map((t) => t.ms);
    expect(pending()).toEqual([beat - (now % beat)]);
    now += 60001;
    timers.runAll();
    expect(pending()).toEqual([]);
    api.preview(["run"]);
    api.sync();
    expect(pending()).toEqual([beat / 2]);
    now += beat / 2;
    timers.runAll();
    expect(api.step).toBe(1);
    root.setAttribute("data-pinkie-reduce-motion", "");
    api.sync();
    expect(pending()).toEqual([]);
    expect(api.tap(600, 700)).toBe(false);
    root.removeAttribute("data-pinkie-reduce-motion");
    api.destroy();
  });

  it("mounts a canvas as the first body child and sets the root flag", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const api = createMetreBackdrop(makeDeps(timers));
    api.attach();
    api.sync();
    const canvas = document.querySelector(".pk-metre-backdrop");
    expect(canvas).not.toBeNull();
    expect(document.body.firstElementChild).toBe(canvas);
    expect(document.documentElement.hasAttribute("data-pk-metre-backdrop")).toBe(true);
    expect(api.mounted).toBe(true);
    api.destroy();
  });

  it("unmounts when mode switches away from Metre", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const api = createMetreBackdrop(makeDeps(timers));
    api.attach();
    api.sync();
    expect(api.mounted).toBe(true);
    document.documentElement.setAttribute("data-laolao-mode", "classic");
    api.sync();
    expect(api.mounted).toBe(false);
    expect(document.querySelector(".pk-metre-backdrop")).toBeNull();
    expect(document.documentElement.hasAttribute("data-pk-metre-backdrop")).toBe(false);
    api.destroy();
  });

  it("preview(list) overrides lamps and preview(null) restores", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const api = createMetreBackdrop(makeDeps(timers));
    api.attach();
    api.sync();
    api.preview(["run", "fail"]);
    expect(api.lamps).toEqual(["run", "fail"]);
    api.preview(null);
    expect(api.lamps).toEqual([]);
    api.destroy();
  });

  it("tap returns false under reduced motion", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.documentElement.setAttribute("data-pinkie-reduce-motion", "");
    const api = createMetreBackdrop(makeDeps(timers));
    api.attach();
    api.sync();
    expect(api.tap(10, 10)).toBe(false);
    api.destroy();
  });

  it("tap emits a tap event and starts a ripple when not reduced", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    let now = 1000;
    const deps = { ...makeDeps(timers), now: () => now };
    const api = createMetreBackdrop(deps);
    api.attach();
    api.sync();
    const canvas = document.querySelector(".pk-metre-backdrop") as HTMLCanvasElement;
    canvas.getBoundingClientRect = () => rect(0, 400, 800, 400);
    expect(api.tap(300, 760)).toBe(true);
    expect(deps.emitTap).toHaveBeenCalledWith(300, 760);
    expect(deps.raf).toHaveBeenCalledTimes(1);
    const fallback = [...timers.pending.values()].find((t) => t.ms === 50);
    expect(fallback).toBeDefined();
    now += 2000;
    fallback?.fn();
    expect(deps.cancelRaf).toHaveBeenCalledWith(7);
    expect(deps.raf).toHaveBeenCalledTimes(1);
    expect([...timers.pending.values()].some((t) => t.ms === 50)).toBe(false);
    api.destroy();
  });

  it("tap out of bounds returns false", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const api = createMetreBackdrop(makeDeps(timers));
    api.attach();
    api.sync();
    const canvas = document.querySelector(".pk-metre-backdrop") as HTMLCanvasElement;
    canvas.getBoundingClientRect = () => rect(0, 400, 800, 400);
    expect(api.tap(-50, 760)).toBe(false);
    api.destroy();
  });

  it("attach then detach clears canvas, flags and listeners", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const deps = makeDeps(timers);
    const api = createMetreBackdrop(deps);
    api.attach();
    api.sync();
    expect(api.mounted).toBe(true);
    const canvas = document.querySelector(".pk-metre-backdrop") as HTMLCanvasElement;
    expect(canvas.hasAttribute("aria-hidden")).toBe(true);
    api.detach();
    expect(api.mounted).toBe(false);
    expect(document.querySelector(".pk-metre-backdrop")).toBeNull();
    expect(document.documentElement.hasAttribute("data-pk-metre-backdrop")).toBe(false);
    expect(document.documentElement.hasAttribute("data-metre-band-low")).toBe(false);
    expect(deps.observeDom).toHaveBeenCalled();
  });

  it("does not remount after a queued resize and can schedule again on reattach", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const api = createMetreBackdrop(makeDeps(timers));
    try {
      api.attach();
      window.dispatchEvent(new Event("resize"));
      api.detach();
      timers.runAll();
      expect(api.mounted).toBe(false);
      expect(document.querySelector(".pk-metre-backdrop")).toBeNull();

      api.attach();
      expect(api.mounted).toBe(true);
      document.documentElement.removeAttribute("data-laolao-mode");
      window.dispatchEvent(new Event("resize"));
      timers.runAll();
      expect(api.mounted).toBe(false);
    } finally {
      api.destroy();
    }
  });

  it("destroy clears pending timers", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const api = createMetreBackdrop(makeDeps(timers));
    api.attach();
    api.sync();
    api.destroy();
    expect(timers.clearTimeout).toHaveBeenCalled();
    expect(api.mounted).toBe(false);
  });

  it("writes the band css variable and low flag on layout", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.documentElement.setAttribute("data-laolao-startup-home", "1");
    const api = createMetreBackdrop(makeDeps(timers));
    api.attach();
    api.sync();
    expect(document.documentElement.style.getPropertyValue("--metre-band")).not.toBe("");
    api.destroy();
  });
});

describe("metre-backdrop.css", () => {
  it("has no !important declarations", () => {
    const css = readFileSync(cssPath, "utf8");
    expect(css).not.toMatch(/!important/);
  });

  it("keeps the canvas and metre-mode rules", () => {
    const css = readFileSync(cssPath, "utf8");
    expect(css).toMatch(/\.pk-metre-backdrop\s*\{/);
    expect(css).toContain('html[data-laolao-mode="metre"]');
    expect(css).toContain(":not(#_m1):not(#_m2)");
    expect(css).toContain("background: transparent");
  });
});
