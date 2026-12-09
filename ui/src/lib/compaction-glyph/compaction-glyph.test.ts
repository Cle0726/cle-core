import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COMPACTION_GLYPH_CYCLE,
  COMPACTION_GLYPH_GATE,
  COMPACTION_GLYPH_HEIGHT,
  COMPACTION_GLYPH_NIGHT_QUERY,
  COMPACTION_GLYPH_PARTICLE_COUNT,
  COMPACTION_GLYPH_SETTLE,
  buildCompactionGlyphLayout,
  buildCompactionKnotPath,
  buildCompactionKnotStroke,
  clamp,
  createCompactionGlyph,
  createSeededRandom,
  ease,
  funnel,
  resolveCompactionGlyphPalette,
  span,
  type CompactionGlyphObserver,
  type CompactionGlyphOptions,
  type CompactionGlyphPath,
} from "./compaction-glyph.ts";

// Expected values below are the constants and formulas of super-pinkie
// ui/injections/laolao-compaction-glyph.js (compaction-knot:v2).

type Call = [string, ...unknown[]];

function createFakeRaf() {
  let nextId = 1;
  const queue = new Map<number, (time: number) => void>();
  return {
    requestAnimationFrame: (cb: (time: number) => void): number => {
      const id = nextId;
      nextId += 1;
      queue.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id: number): void => {
      queue.delete(id);
    },
    step(timestamp: number): number {
      const entries = [...queue.entries()];
      queue.clear();
      for (const [, cb] of entries) {
        cb(timestamp);
      }
      return entries.length;
    },
    pendingCount(): number {
      return queue.size;
    },
  };
}

/** A 2D context that records every call and property write. */
function createRecorder() {
  const calls: Call[] = [];
  const gradient = { addColorStop: () => {} };
  const state: Record<string | symbol, unknown> = {};
  const ctx = new Proxy(state, {
    get(target, key) {
      if (Object.hasOwn(target, key)) {
        return target[key];
      }
      return (...args: unknown[]) => {
        calls.push([String(key), ...args]);
        return key === "createRadialGradient" || key === "createLinearGradient"
          ? gradient
          : undefined;
      };
    },
    set(target, key, value) {
      target[key] = value;
      calls.push([`=${String(key)}`, value]);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return {
    ctx,
    calls,
    named: (name: string) => calls.filter((call) => call[0] === name),
    clear: () => calls.splice(0),
  };
}

function createFakePath() {
  const moves: Array<[number, number]> = [];
  const path: CompactionGlyphPath & { moves: typeof moves } = {
    moves,
    moveTo: (x, y) => moves.push([x, y]),
    lineTo: () => {},
    closePath: () => {},
  };
  return path;
}

const movesOf = (path: unknown): Array<[number, number]> =>
  (path as ReturnType<typeof createFakePath>).moves;

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-theme-mode");
});

describe("math helpers", () => {
  it("ease is the injection's cubic ease-in-out", () => {
    expect(ease(0)).toBe(0);
    expect(ease(0.25)).toBeCloseTo(0.0625, 10);
    expect(ease(0.5)).toBeCloseTo(0.5, 10);
    expect(ease(0.75)).toBeCloseTo(0.9375, 10);
    expect(ease(1)).toBe(1);
  });

  it("clamp and span", () => {
    expect(clamp(-1)).toBe(0);
    expect(clamp(2)).toBe(1);
    expect(clamp(5, 0, 10)).toBe(5);
    expect(span(0.5, 0, 1)).toBe(0.5);
    expect(span(0.7, 0.7, 0.74)).toBe(0);
    expect(span(0.72, 0.7, 0.74)).toBeCloseTo(0.5, 10);
    expect(span(2, 0, 1)).toBe(1);
  });

  it("createSeededRandom is the injection's Park-Miller generator", () => {
    const random = createSeededRandom(1);
    expect(random()).toBe(16807 / 2147483647);
    expect(random()).toBe(((16807 * 16807) % 2147483647) / 2147483647);
    const a = createSeededRandom(300 * 7 + 13);
    const b = createSeededRandom(300 * 7 + 13);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

describe("palette", () => {
  it("day and night match the injection", () => {
    expect(resolveCompactionGlyphPalette(false)).toEqual({
      ink: "#2c2945",
      thread: "#5d5872",
      glow: "#2f7bff",
      fail: "#a8743a",
      blend: "source-over",
    });
    expect(resolveCompactionGlyphPalette(true)).toEqual({
      ink: "#e9eeff",
      thread: "#a9b4d8",
      glow: "#62b4ff",
      fail: "#e2b27a",
      blend: "lighter",
    });
    expect(COMPACTION_GLYPH_NIGHT_QUERY).toBe('[data-pinkie-night],[data-theme-mode="dark"]');
  });
});

describe("knot geometry", () => {
  const path = buildCompactionKnotPath(180);

  it("samples 180 points from the entry stroke (-34, 4) to the swash end (31, 0)", () => {
    expect(path).toHaveLength(180);
    expect(path[0].x).toBeCloseTo(-34, 6);
    expect(path[0].y).toBeCloseTo(4, 6);
    expect(path[179].x).toBeCloseTo(31, 6);
    expect(path[179].y).toBeCloseTo(0, 6);
    // The loop rises above the centre line (y down).
    expect(Math.min(...path.map((p) => p.y))).toBeLessThan(-10);
  });

  it("has unit normals and pointed-pen widths with a short entry and long exit taper", () => {
    for (const p of path) {
      expect(Math.hypot(p.nx, p.ny)).toBeCloseTo(1, 6);
      expect(p.w).toBeGreaterThanOrEqual(0.4);
    }
    const heaviest = Math.max(...path.map((p) => p.w));
    expect(path[0].w).toBeLessThan(heaviest / 2);
    expect(path[179].w).toBe(0.4);
  });

  it("the stroke polygon grows with progress and is empty at 0", () => {
    expect(buildCompactionKnotStroke(0, 0, 0, path, createFakePath)).toBeNull();
    const half = buildCompactionKnotStroke(0.5, 10, 20, path, createFakePath);
    expect(half?.tip.x).toBeCloseTo((path[89].x + path[90].x) / 2, 1);
    const full = buildCompactionKnotStroke(1, 10, 20, path, createFakePath);
    expect(full?.tip).toBe(path[179]);
    const start = movesOf(full?.path)[0];
    expect(start[0]).toBeCloseTo(10 - 34 + (path[0].nx * path[0].w) / 2, 6);
  });
});

describe("threads and particles", () => {
  it("four rows of word dashes on each side, full reach on the middle rows", () => {
    const { threads, particles } = buildCompactionGlyphLayout(300, createSeededRandom(2113));
    const reach = 300 / 2 - COMPACTION_GLYPH_GATE - 6;
    expect(threads.map((t) => [t.side, t.y])).toEqual([
      [-1, -9],
      [-1, -3],
      [-1, 3],
      [-1, 9],
      [1, -9],
      [1, -3],
      [1, 3],
      [1, 9],
    ]);
    for (const [i, t] of threads.entries()) {
      const middle = i % 4 === 1 || i % 4 === 2;
      if (middle) {
        expect(t.length).toBe(reach);
      } else {
        expect(t.length).toBeGreaterThanOrEqual(reach * 0.55);
        expect(t.length).toBeLessThanOrEqual(reach * 0.85);
      }
      expect(t.speed).toBeGreaterThanOrEqual(10);
      expect(t.speed).toBeLessThan(18);
      for (const [from, to] of t.words) {
        expect(to - from).toBeLessThanOrEqual(28);
        expect(to).toBeLessThanOrEqual(t.length);
      }
    }
    expect(particles).toHaveLength(COMPACTION_GLYPH_PARTICLE_COUNT);
    expect(particles[9].thread).toBe(threads[1]);
    expect(particles.some((p) => p.glint)).toBe(true);
  });

  it("reach never drops below 30px on a narrow notice", () => {
    const { threads } = buildCompactionGlyphLayout(80, createSeededRandom(573));
    expect(threads[1].length).toBe(30);
  });

  it("funnel narrows a row toward the gate", () => {
    const thread = { side: 1 as const, y: 9, length: 100, words: [], speed: 10 };
    expect(funnel(thread, 0)).toBeCloseTo(9 * 0.28, 10);
    expect(funnel(thread, 100)).toBe(9);
    expect(funnel(thread, 500)).toBe(9);
  });
});

describe("renderer", () => {
  function setUp(opts: { reduced?: boolean; width?: number; extra?: CompactionGlyphOptions } = {}) {
    const raf = createFakeRaf();
    const recorders: Array<ReturnType<typeof createRecorder>> = [];
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((type: string) => {
      if (type !== "2d") {
        return null;
      }
      const recorder = createRecorder();
      recorders.push(recorder);
      return recorder.ctx;
    }) as never);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(opts.width ?? 300);
    const target = document.createElement("div");
    document.body.append(target);
    const handle = createCompactionGlyph({
      document,
      window,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      isReducedMotion: () => opts.reduced ?? false,
      createPath: createFakePath,
      getPixelRatio: () => 2,
      ...opts.extra,
    });
    return { raf, target, handle, rec: () => recorders[recorders.length - 1] };
  }

  it("wraps the canvas in span.pinkie-compaction-knot and replaces the icon's content", () => {
    const { raf, target, handle } = setUp();
    target.append(document.createElement("svg"), "↻");
    handle.mount(target, "active");
    expect(target.childNodes).toHaveLength(1);
    const host = target.firstElementChild as HTMLElement;
    expect(host.tagName).toBe("SPAN");
    expect(host.className).toBe("pinkie-compaction-knot");
    expect(host.dataset.mode).toBe("particles");
    const canvas = host.querySelector("canvas") as HTMLCanvasElement;
    expect(canvas).not.toBeNull();
    raf.step(1000);
    expect(canvas.style.width).toBe("300px");
    expect(canvas.style.height).toBe(`${COMPACTION_GLYPH_HEIGHT}px`);
    expect(canvas.width).toBe(600);
    expect(canvas.height).toBe(68);
  });

  it("draws the knot at the centre with threads on both sides of the gate", () => {
    const { raf, target, handle, rec } = setUp();
    handle.mount(target, "active");
    raf.step(1000);
    rec().clear();
    raf.step(1000 + COMPACTION_GLYPH_CYCLE * 0.5);
    const fills = rec().named("fill");
    const knotFill = fills.find((call) => call.length > 1);
    const start = movesOf(knotFill?.[1])[0];
    const cx = 150;
    const cy = COMPACTION_GLYPH_HEIGHT / 2 + 1;
    expect(start[0]).toBeCloseTo(cx - 34, 0);
    expect(start[1]).toBeCloseTo(cy + 4, 0);
    const rects = rec()
      .named("fillRect")
      .filter((call) => call[4] === 0.7);
    const left = rects.filter(
      (call) => (call[1] as number) + (call[3] as number) <= cx - COMPACTION_GLYPH_GATE + 0.01,
    );
    const right = rects.filter((call) => (call[1] as number) >= cx + COMPACTION_GLYPH_GATE - 0.01);
    expect(left.length).toBeGreaterThan(0);
    expect(right.length).toBeGreaterThan(0);
    expect(left.length + right.length).toBe(rects.length);
    expect(
      rec()
        .named("=fillStyle")
        .map((call) => call[1]),
    ).toContain("#2c2945");
  });

  it("retrying runs the same cycle at 0.7x the duration", () => {
    const arcsAt = (phase: string, elapsed: number) => {
      const { raf, target, handle, rec } = setUp();
      handle.mount(target, phase);
      raf.step(1000);
      rec().clear();
      raf.step(1000 + elapsed);
      const arcs = rec().named("arc");
      handle.dispose();
      vi.restoreAllMocks();
      return arcs;
    };
    const active = arcsAt("active", 1400);
    const retrying = arcsAt("retrying", 1400 * 0.7);
    expect(active.length).toBeGreaterThan(COMPACTION_GLYPH_PARTICLE_COUNT - 1);
    expect(retrying).toHaveLength(active.length);
    for (const [i, call] of active.entries()) {
      for (const [j, value] of call.entries()) {
        if (typeof value === "number") {
          expect(retrying[i][j]).toBeCloseTo(value, 6);
        } else {
          expect(retrying[i][j]).toBe(value);
        }
      }
    }
  });

  it("failed is static: the stroke stops at 56%, in the fail colour, with no period", () => {
    const { raf, target, handle, rec } = setUp();
    handle.mount(target, "failed");
    expect(raf.pendingCount()).toBe(0);
    expect(rec().named("arc")).toHaveLength(0);
    expect(
      rec()
        .named("=fillStyle")
        .map((call) => call[1]),
    ).toContain("#a8743a");
    const knot = buildCompactionKnotPath(180);
    const expected = buildCompactionKnotStroke(0.56, 150, 18, knot, createFakePath);
    const fill = rec()
      .named("fill")
      .find((call) => call.length > 1);
    expect(movesOf(fill?.[1])).toEqual(movesOf(expected?.path));
    expect(handle.status()).toMatchObject({ phase: "failed", visible: false, settled: false });
  });

  it("complete closes over SETTLE ms into a hairline, then stops", () => {
    const { raf, target, handle, rec } = setUp();
    handle.mount(target, "active");
    raf.step(1000);
    handle.mount(target, "complete");
    raf.step(2000);
    expect(handle.status().settled).toBe(false);
    rec().clear();
    raf.step(2000 + COMPACTION_GLYPH_SETTLE);
    expect(handle.status().settled).toBe(true);
    expect(raf.pendingCount()).toBe(0);
    expect(rec().named("createLinearGradient")).toHaveLength(2);
    // The period is down at full size.
    expect(
      rec()
        .named("arc")
        .some((call) => call[3] === 2),
    ).toBe(true);
  });

  it("skipped holds the closed picture immediately", () => {
    const { raf, target, handle, rec } = setUp();
    handle.mount(target, "skipped");
    expect(raf.pendingCount()).toBe(0);
    expect(handle.status().settled).toBe(true);
    expect(rec().named("createLinearGradient")).toHaveLength(2);
  });

  it("reduced motion paints the closed picture and never schedules a frame", () => {
    const { raf, target, handle, rec } = setUp({ reduced: true });
    handle.mount(target, "active");
    expect(raf.pendingCount()).toBe(0);
    expect(handle.status().mode).toBe("static");
    expect((target.firstElementChild as HTMLElement).dataset.mode).toBe("static");
    expect(rec().named("createLinearGradient")).toHaveLength(2);
  });

  it("follows the theme through the injected observer", () => {
    const watch = vi.fn<CompactionGlyphObserver["watch"]>();
    let notify: MutationCallback = () => {};
    const createObserver = vi.fn((callback: MutationCallback) => {
      notify = callback;
      return { watch, disconnect: vi.fn() };
    });
    const { target, handle, rec } = setUp({ extra: { createObserver } });
    handle.mount(target, "skipped");
    expect(createObserver).toHaveBeenCalledTimes(1);
    expect(watch).toHaveBeenCalledWith(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-pinkie-night", "data-theme-mode"],
    });
    expect(
      rec()
        .named("=fillStyle")
        .map((call) => call[1]),
    ).toContain("#2c2945");
    rec().clear();
    document.documentElement.setAttribute("data-theme-mode", "dark");
    notify([], {} as MutationObserver);
    const styles = rec()
      .named("=fillStyle")
      .map((call) => call[1]);
    expect(styles).toContain("#e9eeff");
    expect(styles).not.toContain("#2c2945");
    expect(
      rec()
        .named("=globalCompositeOperation")
        .map((call) => call[1]),
    ).toContain("lighter");
  });

  it("waits for a laid-out width before painting", () => {
    const { raf, target, handle } = setUp({ width: 0 });
    handle.mount(target, "active");
    raf.step(1000);
    expect(handle.status().frames).toBe(0);
    expect(raf.pendingCount()).toBe(1);
  });

  it("starts paused inside a paused notice; setVisible resumes and pauses", () => {
    const { raf, target, handle } = setUp();
    const notice = document.createElement("div");
    notice.className = "laolao-compaction-notice";
    notice.dataset.motion = "paused";
    notice.append(target);
    document.body.append(notice);
    handle.mount(target, "active");
    expect(raf.pendingCount()).toBe(0);
    handle.setVisible(target, true);
    expect(raf.pendingCount()).toBe(1);
    expect(handle.status().visible).toBe(true);
    handle.setVisible(target, false);
    expect(raf.pendingCount()).toBe(0);
    expect(handle.status().visible).toBe(false);
  });

  it("a hidden document pauses and visibilitychange resumes", () => {
    const { raf, target, handle } = setUp();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    handle.mount(target, "active");
    expect(raf.pendingCount()).toBe(0);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(raf.pendingCount()).toBe(1);
  });

  it("keeps one renderer: mounting another target moves it there", () => {
    const { target, handle } = setUp();
    handle.mount(target, "active");
    const other = document.createElement("div");
    document.body.append(other);
    handle.mount(other, "active");
    expect(target.childElementCount).toBe(0);
    expect(other.querySelectorAll("canvas")).toHaveLength(1);
    expect(handle.status().renderers).toBe(1);
  });

  it("dispose unhooks visibility and reduced-motion changes without scheduling a frame", () => {
    // Isolate the event sources so other handles in this document cannot affect the count.
    const doc = document.implementation.createHTMLDocument();
    const media = Object.assign(new EventTarget(), { matches: false });
    const fakeWindow = { matchMedia: () => media } as unknown as Window;
    const { handle, target, raf } = setUp({
      extra: { document: doc, window: fakeWindow, isReducedMotion: undefined },
    });
    doc.body.append(target);
    handle.mount(target, "active");
    const checkTheme = vi.spyOn(doc.documentElement, "matches");
    doc.dispatchEvent(new Event("visibilitychange"));
    media.dispatchEvent(new Event("change"));
    expect(checkTheme).toHaveBeenCalledTimes(2);

    handle.dispose();
    checkTheme.mockClear();
    doc.dispatchEvent(new Event("visibilitychange"));
    media.dispatchEvent(new Event("change"));
    expect(checkTheme).not.toHaveBeenCalled();
    expect(raf.pendingCount()).toBe(0);
  });

  it("park detaches from its target (keeping the canvas); dispose drops it", () => {
    const { raf, target, handle } = setUp();
    handle.mount(target, "active");
    handle.park(document.createElement("div"));
    expect(raf.pendingCount()).toBe(1);
    handle.park(target);
    expect(raf.pendingCount()).toBe(0);
    expect(target.childElementCount).toBe(0);
    expect(handle.status().renderers).toBe(1);
    handle.mount(target, "active");
    expect(target.querySelectorAll("canvas")).toHaveLength(1);
    handle.dispose();
    expect(raf.pendingCount()).toBe(0);
    expect(target.childElementCount).toBe(0);
    expect(handle.status()).toMatchObject({ renderers: 0, mode: "loading" });
  });
});
