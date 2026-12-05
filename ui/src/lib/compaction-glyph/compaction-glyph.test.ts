import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COMPACTION_GLYPH_HEIGHT,
  COMPACTION_GLYPH_NIGHT_QUERY,
  COMPACTION_GLYPH_PARTICLE_COUNT,
  buildCompactionGlyphLayout,
  buildCompactionKnotPath,
  buildCompactionKnotStroke,
  clamp,
  createCompactionGlyph,
  createSeededRandom,
  ease,
  funnelDepth,
  resolveCompactionGlyphPalette,
  span,
  type CompactionGlyphPath,
} from "./compaction-glyph.ts";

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

function createMock2DContext(): CanvasRenderingContext2D {
  const gradient = { addColorStop: vi.fn<() => void>() };
  return {
    setTransform: vi.fn<() => void>(),
    clearRect: vi.fn<() => void>(),
    save: vi.fn<() => void>(),
    restore: vi.fn<() => void>(),
    beginPath: vi.fn<() => void>(),
    closePath: vi.fn<() => void>(),
    moveTo: vi.fn<() => void>(),
    lineTo: vi.fn<() => void>(),
    arc: vi.fn<() => void>(),
    fill: vi.fn<() => void>(),
    stroke: vi.fn<() => void>(),
    fillRect: vi.fn<() => void>(),
    clip: vi.fn<() => void>(),
    createRadialGradient: vi.fn<() => typeof gradient>(() => gradient),
    createLinearGradient: vi.fn<() => typeof gradient>(() => gradient),
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D;
}

function createFakePath(): CompactionGlyphPath {
  return {
    moveTo: vi.fn<(x: number, y: number) => void>(),
    lineTo: vi.fn<(x: number, y: number) => void>(),
    closePath: vi.fn<() => void>(),
  };
}

function stubClientWidth(element: HTMLElement, width: number): void {
  Object.defineProperty(element, "clientWidth", { value: width, configurable: true });
}

describe("math helpers", () => {
  it("clamp restricts to the [min, max] range and defaults to [0, 1]", () => {
    expect(clamp(-1)).toBe(0);
    expect(clamp(2)).toBe(1);
    expect(clamp(0.5)).toBe(0.5);
    expect(clamp(-5, -10, -1)).toBe(-5);
  });

  it("span maps a value's position between two bounds, clamped to [0, 1]", () => {
    expect(span(5, 0, 10)).toBe(0.5);
    expect(span(-5, 0, 10)).toBe(0);
    expect(span(50, 0, 10)).toBe(1);
  });

  it("ease is a monotonic easing curve that starts and ends at the bounds", () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeCloseTo(0.5, 5);
    expect(ease(0.25)).toBeLessThan(0.5);
    expect(ease(0.75)).toBeGreaterThan(0.5);
  });

  it("createSeededRandom is deterministic for a given seed and varies by seed", () => {
    const a = createSeededRandom(1234);
    const b = createSeededRandom(1234);
    const c = createSeededRandom(4321);
    const aValues = [a(), a(), a()];
    const bValues = [b(), b(), b()];
    const cValue = c();
    expect(aValues).toStrictEqual(bValues);
    expect(aValues.every((value) => value >= 0 && value < 1)).toBe(true);
    expect(cValue).not.toBe(aValues[0]);
  });
});

describe("palette selection", () => {
  it("resolves the day palette when not in night mode", () => {
    const palette = resolveCompactionGlyphPalette(false);
    expect(palette.blend).toBe("source-over");
    expect(palette.ink).not.toBe(resolveCompactionGlyphPalette(true).ink);
  });

  it("resolves the night palette (additive blend) when in night mode", () => {
    const palette = resolveCompactionGlyphPalette(true);
    expect(palette.blend).toBe("lighter");
  });

  it("exposes the night-mode query used to detect the theme attribute", () => {
    expect(COMPACTION_GLYPH_NIGHT_QUERY).toContain('data-theme-mode="dark"');
  });
});

describe("knot path geometry", () => {
  it("samples the requested number of points, each with a unit-ish normal and positive width", () => {
    const path = buildCompactionKnotPath(40);
    expect(path).toHaveLength(40);
    for (const point of path) {
      expect(point.w).toBeGreaterThan(0);
      const normalLength = Math.hypot(point.nx, point.ny);
      expect(normalLength).toBeCloseTo(1, 1);
    }
  });

  it("tapers to a narrow width at both the entry and the exit of the stroke", () => {
    const path = buildCompactionKnotPath(180);
    const first = path.at(0);
    const last = path.at(-1);
    const widest = Math.max(...path.map((point) => point.w));
    expect(first).toBeDefined();
    expect(last).toBeDefined();
    if (first && last) {
      expect(first.w).toBeLessThan(widest);
      expect(last.w).toBeLessThan(widest);
    }
  });

  it("builds a filled stroke polygon that grows with progress and stops at the last sample", () => {
    const path = buildCompactionKnotPath(20);
    const fakePath = createFakePath();
    const createPath = vi.fn<() => CompactionGlyphPath>(() => fakePath);
    const none = buildCompactionKnotStroke(0, 0, 0, path, createPath);
    const partial = buildCompactionKnotStroke(0.5, 0, 0, path, createPath);
    const full = buildCompactionKnotStroke(1, 0, 0, path, createPath);
    expect(none).toBeNull();
    expect(partial?.tip).toBeDefined();
    expect(full?.tip).toBeDefined();
    expect(createPath).toHaveBeenCalledTimes(2);
    expect(fakePath.moveTo).toHaveBeenCalled();
    expect(fakePath.closePath).toHaveBeenCalled();
  });
});

describe("thread/particle layout", () => {
  it("lays out threads on both sides and the configured particle count", () => {
    const random = createSeededRandom(99);
    const layout = buildCompactionGlyphLayout(400, random);
    expect(layout.threads.length).toBeGreaterThan(0);
    expect(layout.threads.some((thread) => thread.side === -1)).toBe(true);
    expect(layout.threads.some((thread) => thread.side === 1)).toBe(true);
    expect(layout.particles).toHaveLength(COMPACTION_GLYPH_PARTICLE_COUNT);
  });

  it("funnelDepth narrows toward zero near the gate and approaches the row's y at a distance", () => {
    const layout = buildCompactionGlyphLayout(400, createSeededRandom(7));
    const thread = layout.threads[0];
    expect(thread).toBeDefined();
    if (thread) {
      expect(Math.abs(funnelDepth(thread, 0))).toBeLessThan(Math.abs(thread.y));
      expect(funnelDepth(thread, thread.length)).toBeCloseTo(thread.y, 5);
    }
  });
});

describe("renderer lifecycle and state machine", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function setUp(reduced = false) {
    const raf = createFakeRaf();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((type) =>
      type === "2d" ? createMock2DContext() : null,
    );
    const target = document.createElement("div");
    stubClientWidth(target, 300);
    document.body.append(target);
    const handle = createCompactionGlyph({
      document,
      window,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      isReducedMotion: () => reduced,
      createPath: createFakePath,
    });
    return { raf, target, handle };
  }

  it("active phase schedules a looping paint via requestAnimationFrame", () => {
    const { raf, target, handle } = setUp();
    handle.mount(target, "active");
    expect(raf.pendingCount()).toBe(1);
    const ran = raf.step(16);
    expect(ran).toBe(1);
    expect(raf.pendingCount()).toBe(1);
    expect(handle.status().phase).toBe("active");
    expect(handle.status().settled).toBe(false);
  });

  it("retrying phase also loops", () => {
    const { raf, target, handle } = setUp();
    handle.mount(target, "retrying");
    raf.step(16);
    expect(raf.pendingCount()).toBe(1);
    expect(handle.status().phase).toBe("retrying");
  });

  it("complete settles once and then stops scheduling frames", () => {
    const { raf, target, handle } = setUp();
    handle.mount(target, "active");
    raf.step(0);
    handle.mount(target, "complete");
    let guard = 0;
    while (raf.pendingCount() > 0 && guard < 500) {
      raf.step(guard * 50);
      guard += 1;
    }
    expect(raf.pendingCount()).toBe(0);
    expect(handle.status().settled).toBe(true);
    expect(handle.status().phase).toBe("complete");
  });

  it("skipped settles immediately without looping", () => {
    const { raf, target, handle } = setUp();
    handle.mount(target, "skipped");
    let guard = 0;
    while (raf.pendingCount() > 0 && guard < 500) {
      raf.step(guard * 50);
      guard += 1;
    }
    expect(handle.status().settled).toBe(true);
    expect(handle.status().phase).toBe("skipped");
  });

  it("failed is static: no frame is scheduled and the status reports the phase", () => {
    const { raf, target, handle } = setUp();
    handle.mount(target, "failed");
    expect(raf.pendingCount()).toBe(0);
    expect(handle.status().phase).toBe("failed");
    expect(handle.status().visible).toBe(false);
  });

  it("reduced motion renders statically and never schedules a frame", () => {
    const { raf, target, handle } = setUp(true);
    handle.mount(target, "active");
    expect(raf.pendingCount()).toBe(0);
    expect(handle.status().mode).toBe("static");
  });

  it("setVisible(false) cancels the pending frame and setVisible(true) resumes it", () => {
    const { raf, target, handle } = setUp();
    handle.mount(target, "active");
    expect(raf.pendingCount()).toBe(1);
    handle.setVisible(target, false);
    expect(raf.pendingCount()).toBe(0);
    expect(handle.status().visible).toBe(false);
    handle.setVisible(target, true);
    expect(raf.pendingCount()).toBe(1);
    expect(handle.status().visible).toBe(true);
  });

  it("a hidden document pauses scheduling and visibilitychange resumes it", () => {
    const { raf, target, handle } = setUp();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    handle.mount(target, "active");
    expect(raf.pendingCount()).toBe(0);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(raf.pendingCount()).toBe(1);
  });

  it("mounting a second target parks the first renderer (single-renderer lifecycle)", () => {
    const { target, handle } = setUp();
    handle.mount(target, "active");
    expect(target.childElementCount).toBe(1);
    const other = document.createElement("div");
    stubClientWidth(other, 300);
    document.body.append(other);
    handle.mount(other, "active");
    expect(target.childElementCount).toBe(0);
    expect(other.childElementCount).toBe(1);
    expect(handle.status().renderers).toBe(1);
  });

  it("park removes the renderer from its target and stops the loop", () => {
    const { raf, target, handle } = setUp();
    handle.mount(target, "active");
    handle.park(target);
    expect(raf.pendingCount()).toBe(0);
    expect(target.childElementCount).toBe(0);
    expect(handle.status().renderers).toBe(0);
  });

  it("dispose cancels any pending frame and leaves the renderer detached", () => {
    const { raf, target, handle } = setUp();
    handle.mount(target, "active");
    expect(raf.pendingCount()).toBe(1);
    handle.dispose();
    expect(raf.pendingCount()).toBe(0);
    expect(target.childElementCount).toBe(0);
    expect(handle.status().renderers).toBe(0);
  });

  it("uses COMPACTION_GLYPH_HEIGHT as the canvas's logical height", () => {
    const { target, handle } = setUp();
    handle.mount(target, "active");
    const canvas = target.querySelector("canvas");
    expect(canvas).not.toBeNull();
    expect(canvas?.style.height).toBe(`${COMPACTION_GLYPH_HEIGHT}px`);
  });
});
