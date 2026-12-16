/**
 * K6 compaction-knot glyph ("收束"): a line-for-line port of super-pinkie
 * `ui/injections/laolao-compaction-glyph.js` (compaction-knot:v2), the Canvas 2D
 * animation shown in the context-compaction notice.
 *
 * Borrows C.le.'s animation language (pointed-pen pressure, particles flowing
 * along the stroke, light sweeping the stroke, a period with an ink bloom)
 * without copying the signature: rows of conversation threads on both sides
 * pour particles toward the centre, a pen ties them into a knot and drops a
 * period; when done the threads close into a single hairline.
 *
 *   active / retrying  loop: threads flow in -> knot written -> period bloom ->
 *                      light sweep -> fade (retrying runs the cycle at 0.7x)
 *   complete / skipped close once, then hold still and stop rendering
 *   failed             static: the stroke stops short, no period
 *
 * One renderer per document; paused while hidden. Nothing runs until
 * `createCompactionGlyph()` is called. Every browser dependency (document,
 * window, animation frames, reduced motion, Path2D, the theme observer,
 * ResizeObserver, the pixel ratio) can be injected; the theme observer comes
 * from the shared `Pinkie.domWatch` (no private MutationObserver).
 */

export interface CompactionGlyphPath {
  moveTo: (x: number, y: number) => void;
  lineTo: (x: number, y: number) => void;
  closePath: () => void;
}

export type CompactionGlyphPhase =
  | "idle"
  | "active"
  | "retrying"
  | "complete"
  | "skipped"
  | "failed";

export interface CompactionGlyphPalette {
  ink: string;
  thread: string;
  glow: string;
  fail: string;
  blend: GlobalCompositeOperation;
}

export interface CompactionKnotPoint {
  x: number;
  y: number;
  nx: number;
  ny: number;
  w: number;
}

export interface CompactionKnotStroke {
  path: CompactionGlyphPath;
  /** Last point written, relative to the knot centre. */
  tip: CompactionKnotPoint;
}

export interface CompactionGlyphThread {
  side: -1 | 1;
  y: number;
  length: number;
  /** Word-length dashes as [from, to] along the thread. */
  words: Array<[number, number]>;
  speed: number;
}

export interface CompactionGlyphParticle {
  thread: CompactionGlyphThread;
  phase: number;
  lane: number;
  size: number;
  to: number;
  glint: boolean;
}

export interface CompactionGlyphLayout {
  threads: CompactionGlyphThread[];
  particles: CompactionGlyphParticle[];
}

export interface CompactionGlyphStatus {
  renderers: number;
  mode: "particles" | "static" | "loading";
  phase: string;
  /** True while an animation frame is pending. */
  visible: boolean;
  settled: boolean;
  frames: number;
}

/** The shared `Pinkie.domWatch.createObserver` result, as used here. */
export interface CompactionGlyphObserver {
  watch: (target: Node, options?: MutationObserverInit) => void;
  disconnect: () => void;
}

type ResizeObserverLike = {
  observe: (target: Element) => void;
  disconnect: () => void;
};

export interface CompactionGlyphOptions {
  document?: Document;
  window?: Window;
  requestAnimationFrame?: (callback: (time: number) => void) => number;
  cancelAnimationFrame?: (handle: number) => void;
  /** Overrides `matchMedia("(prefers-reduced-motion: reduce)")` (then no change listener). */
  isReducedMotion?: () => boolean;
  createPath?: () => CompactionGlyphPath;
  random?: (seed: number) => () => number;
  getPixelRatio?: (cap: number) => number;
  /** Theme watcher (night attributes on <html>); null/undefined = none. */
  createObserver?: (callback: MutationCallback) => CompactionGlyphObserver | null | undefined;
  ResizeObserver?: new (callback: () => void) => ResizeObserverLike;
}

export interface CompactionGlyphHandle {
  mount: (target: HTMLElement, phase?: CompactionGlyphPhase | string) => void;
  setVisible: (target: HTMLElement, visible: boolean) => void;
  park: (target: HTMLElement) => void;
  dispose: () => void;
  status: () => CompactionGlyphStatus;
}

export const COMPACTION_GLYPH_HEIGHT = 34;
export const COMPACTION_GLYPH_PARTICLE_COUNT = 96;
export const COMPACTION_GLYPH_NIGHT_QUERY = '[data-pinkie-night],[data-theme-mode="dark"]';
export const COMPACTION_GLYPH_CYCLE = 2800;
export const COMPACTION_GLYPH_SETTLE = 2200;
/** Distance from the centre to where the threads end and the knot begins. */
export const COMPACTION_GLYPH_GATE = 52;
export const COMPACTION_GLYPH_KNOT_SAMPLES = 180;
/** The period, relative to the knot centre. */
export const COMPACTION_GLYPH_DOT = Object.freeze({ x: 37, y: 2, r: 2 });

const THEME_ATTRIBUTES = ["data-pinkie-night", "data-theme-mode"];
const TAU = Math.PI * 2;

const PALETTE: Readonly<Record<"day" | "night", CompactionGlyphPalette>> = Object.freeze({
  day: Object.freeze({
    ink: "#2c2945",
    thread: "#5d5872",
    glow: "#2f7bff",
    fail: "#a8743a",
    blend: "source-over" as GlobalCompositeOperation,
  }),
  night: Object.freeze({
    ink: "#e9eeff",
    thread: "#a9b4d8",
    glow: "#62b4ff",
    fail: "#e2b27a",
    blend: "lighter" as GlobalCompositeOperation,
  }),
});

// The knot, in px around the centre (y down): an entry stroke rising into a
// loop, crossing itself and leaving as a tapering swash; the period follows.
const KNOT: ReadonlyArray<readonly [number, number]> = [
  [-34, 4],
  [-22, 6],
  [-12, 6],
  [-4, 2],
  [4, -3],
  [8, -11],
  [3, -13],
  [-2, -15],
  [-8, -9],
  [-5, -3],
  [-2, 3],
  [8, 6],
  [16, 5],
  [22, 4],
  [27, 2],
  [31, 0],
];

// ---------------------------------------------------------------------------
// Math helpers (same formulas as the injection)
// ---------------------------------------------------------------------------

export function ease(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

export function clamp(v: number, a = 0, b = 1): number {
  return Math.min(b, Math.max(a, v));
}

export function span(t: number, a: number, b: number): number {
  return clamp((t - a) / (b - a));
}

/** Rows narrow toward the knot, so the threads read as being gathered. */
export function funnel(thread: CompactionGlyphThread, along: number): number {
  return thread.y * (0.28 + 0.72 * clamp(along / thread.length));
}

export function createSeededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

export function resolveCompactionGlyphPalette(isNight: boolean): CompactionGlyphPalette {
  return isNight ? PALETTE.night : PALETTE.day;
}

// ---------------------------------------------------------------------------
// Knot geometry
// ---------------------------------------------------------------------------

/** Samples the knot into `n` arc-length-even points with pointed-pen widths. */
export function buildCompactionKnotPath(n: number): CompactionKnotPoint[] {
  const raw: Array<[number, number]> = [];
  for (let i = 0; i + 3 < KNOT.length; i += 3) {
    const [p0, p1, p2, p3] = KNOT.slice(i, i + 4);
    for (let k = i ? 1 : 0; k <= 40; k++) {
      const t = k / 40;
      const u = 1 - t;
      raw.push([
        u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
      ]);
    }
  }
  const lengths = [0];
  for (let i = 1; i < raw.length; i++) {
    lengths.push(lengths[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
  }
  const total = lengths[lengths.length - 1];
  const points: CompactionKnotPoint[] = [];
  for (let i = 0, j = 1; i < n; i++) {
    const s = (total * i) / (n - 1);
    while (j < raw.length - 1 && lengths[j] < s) {
      j++;
    }
    const f = (s - lengths[j - 1]) / (lengths[j] - lengths[j - 1] || 1);
    points.push({
      x: raw[j - 1][0] + (raw[j][0] - raw[j - 1][0]) * f,
      y: raw[j - 1][1] + (raw[j][1] - raw[j - 1][1]) * f,
      nx: 0,
      ny: 0,
      w: 0,
    });
  }
  // Pointed-pen pressure, as in C.le.: heavy on down strokes, a hairline up,
  // a short entry and a long exit taper.
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(n - 1, i + 1)];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const tx = (b.x - a.x) / len;
    const ty = (b.y - a.y) / len;
    const t = i / (n - 1);
    let w = 2.5 * (0.2 + 1.05 * Math.max(0, ty) ** 1.4 + 0.16 * (1 - Math.abs(ty)));
    w *= 0.35 + 0.65 * Math.min(1, t / 0.07);
    if (t > 0.7) {
      w *= 1 - 0.88 * ((t - 0.7) / 0.3) ** 1.2;
    }
    Object.assign(points[i], { nx: -ty, ny: tx, w: Math.max(0.4, w) });
  }
  return points;
}

let knotCache: CompactionKnotPoint[] | null = null;
function knotPath(): CompactionKnotPoint[] {
  knotCache ??= buildCompactionKnotPath(COMPACTION_GLYPH_KNOT_SAMPLES);
  return knotCache;
}

/** The written part of the knot (0..1) as a filled outline around (cx, cy). */
export function buildCompactionKnotStroke(
  progress: number,
  cx: number,
  cy: number,
  path: readonly CompactionKnotPoint[],
  createPath: () => CompactionGlyphPath,
): CompactionKnotStroke | null {
  const end = progress * (path.length - 1);
  const last = Math.floor(end);
  if (end <= 0) {
    return null;
  }
  const pts = path.slice(0, last + 1);
  if (last < path.length - 1) {
    const a = path[last];
    const b = path[last + 1];
    const f = end - last;
    pts.push({
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      nx: a.nx,
      ny: a.ny,
      w: a.w + (b.w - a.w) * f,
    });
  }
  const outline = createPath();
  pts.forEach((p, i) => {
    const x = cx + p.x + (p.nx * p.w) / 2;
    const y = cy + p.y + (p.ny * p.w) / 2;
    if (i) {
      outline.lineTo(x, y);
    } else {
      outline.moveTo(x, y);
    }
  });
  for (let i = pts.length - 1; i >= 0; i--) {
    outline.lineTo(
      cx + pts[i].x - (pts[i].nx * pts[i].w) / 2,
      cy + pts[i].y - (pts[i].ny * pts[i].w) / 2,
    );
  }
  outline.closePath();
  return { path: outline, tip: pts[pts.length - 1] };
}

// ---------------------------------------------------------------------------
// Threads and particles
// ---------------------------------------------------------------------------

/**
 * Threads are "lines of conversation": word-length dashes on four rows each
 * side, longer toward the middle rows, ending at the knot's gate.
 */
export function buildCompactionGlyphLayout(
  width: number,
  random: () => number,
): CompactionGlyphLayout {
  const gate = COMPACTION_GLYPH_GATE;
  const reach = Math.max(30, width / 2 - gate - 6);
  const threads: CompactionGlyphThread[] = [];
  for (const side of [-1, 1] as const) {
    for (const [row, y] of [-9, -3, 3, 9].entries()) {
      const words: Array<[number, number]> = [];
      let x = 0;
      const length = reach * (row === 1 || row === 2 ? 1 : 0.55 + random() * 0.3);
      while (x < length) {
        const word = 6 + random() * 22;
        words.push([x, Math.min(length, x + word)]);
        x += word + 3 + random() * 4;
      }
      threads.push({ side, y, length, words, speed: 10 + random() * 8 });
    }
  }
  const particles = Array.from({ length: COMPACTION_GLYPH_PARTICLE_COUNT }, (_, i) => {
    const thread = threads[i % threads.length];
    const phase = random();
    const lane = (random() - 0.5) * 1.2;
    const size = 0.45 + random() * 0.6;
    const to = random();
    const glint = random() < 0.22;
    return { thread, phase, lane, size, to, glint };
  });
  return { threads, particles };
}

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

export function createCompactionGlyph(options: CompactionGlyphOptions = {}): CompactionGlyphHandle {
  const doc = options.document ?? document;
  const win = options.window ?? window;
  const raf =
    options.requestAnimationFrame ??
    ((callback: (time: number) => void) => win.requestAnimationFrame(callback));
  const cancelRaf =
    options.cancelAnimationFrame ?? ((handle: number) => win.cancelAnimationFrame(handle));
  const media = options.isReducedMotion
    ? null
    : (win.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null);
  const reduced = options.isReducedMotion ?? ((): boolean => Boolean(media?.matches));
  const createPath = options.createPath ?? ((): CompactionGlyphPath => new Path2D());
  const seeded = options.random ?? createSeededRandom;
  const pixelRatio =
    options.getPixelRatio ?? ((cap: number) => Math.min(cap, win.devicePixelRatio || 1));
  const ResizeObserverCtor =
    options.ResizeObserver ??
    (typeof (win as { ResizeObserver?: unknown }).ResizeObserver === "function"
      ? (win as unknown as { ResizeObserver: new (callback: () => void) => ResizeObserverLike })
          .ResizeObserver
      : undefined);
  const height = COMPACTION_GLYPH_HEIGHT;
  const dot = COMPACTION_GLYPH_DOT;

  let host: HTMLElement | null = null;
  let owner: HTMLElement | null = null;
  let phase = "idle";
  let visible = true;
  let frame = 0;
  let frames = 0;
  let started = 0;
  let settleAt = 0;
  let settled = false;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let width = 0;
  let dpr = 1;
  let palette = PALETTE.day;
  let threads: CompactionGlyphThread[] = [];
  let particles: CompactionGlyphParticle[] = [];
  let themeObserver: CompactionGlyphObserver | null = null;
  let resizeObserver: ResizeObserverLike | null = null;

  const night = (): boolean => doc.documentElement.matches(COMPACTION_GLYPH_NIGHT_QUERY);
  const stop = (): void => {
    cancelRaf(frame);
    frame = 0;
  };

  function layout(): boolean {
    if (!canvas || !host) {
      return false;
    }
    const w = Math.round(host.clientWidth);
    if (!w) {
      return false;
    }
    if (w === width && canvas.width) {
      return true;
    }
    width = w;
    dpr = pixelRatio(2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${height}px`;
    ({ threads, particles } = buildCompactionGlyphLayout(w, seeded(width * 7 + 13)));
    return true;
  }

  // One picture for a moment of the animation. `cycle` runs 0->1 while
  // working; `end` runs 0->1 through the closing sequence.
  function paint(cycle: number, end: number, now: number): void {
    const c = ctx;
    if (!c) {
      return;
    }
    const path = knotPath();
    const cx = width / 2;
    const cy = height / 2 + 1;
    const gate = COMPACTION_GLYPH_GATE;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, width, height);
    c.globalCompositeOperation = palette.blend;
    const failed = phase === "failed";
    const closing = end > 0;
    const threadAlpha = failed ? 0.22 : closing ? 0.4 * (1 - span(end, 0.15, 0.55)) : 0.4;

    // Threads drift inward and dissolve at the gate.
    if (threadAlpha > 0.01) {
      c.fillStyle = palette.thread;
      for (const t of threads) {
        const shift = failed ? 0 : ((now / 1000) * t.speed) % 40;
        for (const [a, b] of t.words) {
          for (const offset of [shift, shift - 40]) {
            const from = a + offset;
            const to = b + offset;
            if (to < 0 || from > t.length) {
              continue;
            }
            const lo = Math.max(0, from);
            const hi = Math.min(t.length, to);
            const mid = (lo + hi) / 2;
            const fade = Math.min(1, (t.length - mid) / 56) * Math.min(1, mid / 22);
            c.globalAlpha =
              threadAlpha * fade * (closing ? 1 - span(end, 0, 0.5) * (mid / t.length) : 1);
            const x0 = cx + t.side * (gate + lo);
            const x1 = cx + t.side * (gate + hi);
            c.fillRect(Math.min(x0, x1), cy + funnel(t, mid) - 0.35, Math.abs(x1 - x0), 0.7);
          }
        }
      }
    }

    // Particles leave the threads and pour into the knot.
    if (!failed && (!closing || end < 0.45)) {
      for (const p of particles) {
        c.fillStyle = p.glint ? palette.glow : palette.ink;
        const life = (cycle + p.phase) % 1;
        const travel = ease(life);
        const t = p.thread;
        const from = gate + t.length * (1 - p.to * 0.9);
        const x = cx + t.side * (from - (from - gate + 10) * travel);
        const y =
          cy + funnel(t, Math.abs(x - cx) - gate) * (1 - travel * travel) + p.lane * (1 - travel);
        c.globalAlpha =
          Math.sin(Math.PI * life) * (p.glint ? 0.8 : 0.55) * (closing ? 1 - end / 0.45 : 1);
        c.beginPath();
        c.arc(x, y, p.size * (1 - travel * 0.4), 0, TAU);
        c.fill();
      }
    }

    // The knot: written, swept by light, then faded for the next round.
    const write = closing ? 1 : failed ? 0.56 : ease(span(cycle, 0.14, 0.68));
    const knotAlpha = closing || failed ? 1 : 1 - span(cycle, 0.88, 1);
    const knot = buildCompactionKnotStroke(write, cx, cy, path, createPath);
    if (knot) {
      const outline = knot.path as unknown as Path2D;
      c.globalAlpha = knotAlpha;
      c.fillStyle = failed ? palette.fail : palette.ink;
      c.fill(outline);
      if (!failed && !closing && write < 1) {
        const tx = cx + knot.tip.x;
        const ty = cy + knot.tip.y;
        const g = c.createRadialGradient(tx, ty, 0, tx, ty, 9);
        g.addColorStop(0, palette.glow);
        g.addColorStop(1, "transparent");
        c.globalAlpha = 0.55;
        c.fillStyle = g;
        c.fillRect(tx - 9, ty - 9, 18, 18);
      }
      const sweep = closing ? span(end, 0.05, 0.45) : span(cycle, 0.7, 0.88);
      if (!failed && sweep > 0 && sweep < 1) {
        const at = path[Math.round(sweep * (path.length - 1))];
        const g = c.createRadialGradient(cx + at.x, cy + at.y, 0, cx + at.x, cy + at.y, 7);
        g.addColorStop(0, palette.glow);
        g.addColorStop(1, "transparent");
        c.save();
        c.clip(outline);
        c.globalAlpha = 0.9 * knotAlpha;
        c.fillStyle = g;
        c.fillRect(cx + at.x - 7, cy + at.y - 7, 14, 14);
        c.restore();
      }
    }

    // The period and its ink bloom.
    const drop = closing ? span(end, 0.3, 0.42) : span(cycle, 0.7, 0.74);
    if (!failed && drop > 0) {
      c.globalAlpha = knotAlpha;
      c.fillStyle = palette.ink;
      c.beginPath();
      c.arc(cx + dot.x, cy + dot.y, dot.r * ease(drop), 0, TAU);
      c.fill();
      const bloom = closing ? span(end, 0.34, 0.75) : span(cycle, 0.72, 0.96);
      if (bloom > 0 && bloom < 1) {
        c.globalAlpha = 0.45 * (1 - bloom) * knotAlpha;
        c.strokeStyle = palette.glow;
        c.lineWidth = 0.8;
        c.beginPath();
        c.arc(cx + dot.x, cy + dot.y, 2 + 8 * ease(bloom), 0, TAU);
        c.stroke();
      }
    }

    // Closing: the threads have become one hairline drawn out from the knot.
    if (closing) {
      const reach = ease(span(end, 0.45, 1)) * (width / 2 - gate - 6);
      for (const side of [-1, 1]) {
        // Left meets the knot's entry stroke, right leaves from the period.
        const x0 = side < 0 ? cx - 35 : cx + dot.x + 4;
        const x1 = x0 + side * reach;
        const y = cy + (side < 0 ? 3.6 : dot.y - 0.4);
        const g = c.createLinearGradient(x0, 0, x1, 0);
        g.addColorStop(0, palette.thread);
        g.addColorStop(1, "transparent");
        c.globalAlpha = 0.55;
        c.fillStyle = g;
        c.fillRect(Math.min(x0, x1), y, Math.abs(x1 - x0), 0.8);
      }
    }
    c.globalAlpha = 1;
    c.globalCompositeOperation = "source-over";
    frames++;
  }

  function running(): boolean {
    return Boolean(owner) && visible && !doc.hidden && !reduced() && !settled && phase !== "failed";
  }

  function tick(now: number): void {
    frame = 0;
    if (!running()) {
      return;
    }
    // Not laid out yet (just mounted, or in a collapsed pane): try next frame.
    if (!layout()) {
      frame = raf(tick);
      return;
    }
    if (!started) {
      started = now;
    }
    const active = phase === "active" || phase === "retrying";
    if (active) {
      paint(
        ((now - started) /
          (phase === "retrying" ? COMPACTION_GLYPH_CYCLE * 0.7 : COMPACTION_GLYPH_CYCLE)) %
          1,
        0,
        now,
      );
    } else {
      settleAt ||= now;
      const end = Math.min(1, (now - settleAt) / COMPACTION_GLYPH_SETTLE);
      paint(1, Math.max(0.001, end), now);
      if (end >= 1) {
        settled = true;
        return;
      }
    }
    frame = raf(tick);
  }

  function still(): void {
    if (!owner || !layout()) {
      return;
    }
    if (phase === "failed") {
      paint(0, 0, 0);
    } else {
      paint(1, 1, 0);
    }
  }

  function refresh(): void {
    palette = night() ? PALETTE.night : PALETTE.day;
    if (!owner) {
      return;
    }
    if (reduced() || phase === "failed" || settled) {
      stop();
      still();
      return;
    }
    if (running() && !frame) {
      frame = raf(tick);
    }
  }

  const modeName = (): "static" | "particles" => (reduced() ? "static" : "particles");

  function mount(target: HTMLElement, nextPhase?: CompactionGlyphPhase | string): void {
    if (owner !== target) {
      owner = target;
      settled = false;
      started = 0;
      settleAt = 0;
      if (!host) {
        host = doc.createElement("span");
        host.className = "pinkie-compaction-knot";
      }
      if (!canvas) {
        canvas = doc.createElement("canvas");
        ctx = canvas.getContext("2d");
        host.append(canvas);
      }
      target.replaceChildren(host);
      width = 0;
      resizeObserver ??= ResizeObserverCtor
        ? new ResizeObserverCtor(() => {
            width = 0;
            if (settled || reduced() || phase === "failed") {
              still();
            }
          })
        : null;
      resizeObserver?.disconnect();
      resizeObserver?.observe(target);
      themeObserver ??= options.createObserver?.(() => refresh()) ?? null;
      themeObserver?.disconnect();
      themeObserver?.watch(doc.documentElement, {
        attributes: true,
        attributeFilter: THEME_ATTRIBUTES,
      });
    }
    const was = phase;
    phase = String(nextPhase || "active");
    const working = phase === "active" || phase === "retrying";
    if (was !== phase) {
      if (working) {
        settled = false;
        settleAt = 0;
      } else if (phase === "complete" || phase === "skipped") {
        settled = phase === "skipped";
        settleAt = 0;
      }
    }
    if (host) {
      host.dataset.mode = modeName();
    }
    visible = target.closest<HTMLElement>(".laolao-compaction-notice")?.dataset.motion !== "paused";
    refresh();
  }

  function setVisible(target: HTMLElement, on: boolean): void {
    if (owner !== target) {
      return;
    }
    visible = on;
    if (on) {
      refresh();
    } else {
      stop();
    }
  }

  function park(target: HTMLElement): void {
    if (owner !== target) {
      return;
    }
    stop();
    resizeObserver?.disconnect();
    owner = null;
    host?.remove();
  }

  function dispose(): void {
    doc.removeEventListener("visibilitychange", refresh);
    media?.removeEventListener?.("change", onMotionChange);
    stop();
    resizeObserver?.disconnect();
    themeObserver?.disconnect();
    owner = null;
    host?.remove();
    host = null;
    canvas = null;
    ctx = null;
  }

  function status(): CompactionGlyphStatus {
    return {
      renderers: canvas ? 1 : 0,
      mode: (host?.dataset.mode as CompactionGlyphStatus["mode"] | undefined) || "loading",
      phase,
      visible: Boolean(frame),
      settled,
      frames,
    };
  }

  function onMotionChange(): void {
    if (host) {
      host.dataset.mode = modeName();
    }
    refresh();
  }
  media?.addEventListener?.("change", onMotionChange);
  doc.addEventListener("visibilitychange", refresh);

  return { mount, setVisible, park, dispose, status };
}
