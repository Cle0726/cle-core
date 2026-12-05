/**
 * K6 compaction-knot glyph — pure, explicit-DI port of the original
 * Canvas 2D "compaction-knot" animation.
 *
 * Zero module-load side effects: nothing below runs until
 * `createCompactionGlyph()` is called by a consumer. All browser/DOM/
 * timing dependencies (document, window, requestAnimationFrame,
 * reduced-motion detection, path construction) are passed in through an
 * options object so the module has no global footprint and is fully
 * unit-testable under jsdom, where some of these globals are either
 * unavailable or need to be swapped for deterministic fakes.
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
  tip: { x: number; y: number };
}

export interface CompactionGlyphThread {
  side: -1 | 1;
  row: number;
  y: number;
  length: number;
  dash: number[];
}

export interface CompactionGlyphParticle {
  side: -1 | 1;
  row: number;
  phase: number;
  lane: number;
  size: number;
  to: number;
  glint: number;
}

export interface CompactionGlyphLayout {
  threads: CompactionGlyphThread[];
  particles: CompactionGlyphParticle[];
}

export interface CompactionGlyphStatus {
  renderers: number;
  mode: "animated" | "static";
  phase: CompactionGlyphPhase;
  visible: boolean;
  settled: boolean;
  frames: number;
}

export interface CompactionGlyphOptions {
  document?: Document;
  window?: Window;
  requestAnimationFrame?: (callback: (time: number) => void) => number;
  cancelAnimationFrame?: (handle: number) => void;
  isReducedMotion?: () => boolean;
  createPath?: () => CompactionGlyphPath;
  now?: () => number;
  random?: (seed: number) => () => number;
  getPixelRatio?: (cap: number) => number;
}

export interface CompactionGlyphHandle {
  mount: (target: HTMLElement, phase: CompactionGlyphPhase) => void;
  setVisible: (target: HTMLElement, visible: boolean) => void;
  park: (target: HTMLElement) => void;
  dispose: () => void;
  status: () => CompactionGlyphStatus;
}

export const COMPACTION_GLYPH_HEIGHT = 34;
export const COMPACTION_GLYPH_PARTICLE_COUNT = 96;
export const COMPACTION_GLYPH_NIGHT_QUERY = '[data-pinkie-night],[data-theme-mode="dark"]';

const COMPACTION_GLYPH_CYCLE = 2800;
const COMPACTION_GLYPH_SETTLE = 2200;
const COMPACTION_GLYPH_KNOT_SAMPLES = 180;
const COMPACTION_GLYPH_KNOT_MARGIN = 6;
const COMPACTION_GLYPH_THREAD_ROWS = 4;
const COMPACTION_GLYPH_GATE_MARGIN = 40;

// ---------------------------------------------------------------------------
// Math helpers
// ---------------------------------------------------------------------------

export function clamp(value: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, value));
}

export function span(value: number, min: number, max: number): number {
  if (max === min) {
    return 0;
  }
  return clamp((value - min) / (max - min));
}

export function ease(t: number): number {
  const clamped = clamp(t);
  return clamped * clamped * (3 - 2 * clamped);
}

export function createSeededRandom(seed: number): () => number {
  let state = seed % 2147483647;
  if (state <= 0) {
    state += 2147483646;
  }
  return (): number => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

const DAY_PALETTE: CompactionGlyphPalette = {
  ink: "#2a2a2a",
  thread: "rgba(40, 40, 40, 0.35)",
  glow: "rgba(255, 200, 120, 0.55)",
  fail: "#b23b3b",
  blend: "source-over",
};

const NIGHT_PALETTE: CompactionGlyphPalette = {
  ink: "#f5e6c8",
  thread: "rgba(245, 230, 200, 0.35)",
  glow: "rgba(255, 220, 160, 0.65)",
  fail: "#ff6b6b",
  blend: "lighter",
};

export function resolveCompactionGlyphPalette(isNight: boolean): CompactionGlyphPalette {
  return isNight ? NIGHT_PALETTE : DAY_PALETTE;
}

// ---------------------------------------------------------------------------
// Knot path geometry
// ---------------------------------------------------------------------------

interface RawKnotPoint {
  x: number;
  y: number;
}

// Chained cubic-bezier control points for the knot stroke, ending at the
// period dot position (37, 2). Every third point after the first starts a
// new segment that shares its anchor with the previous one.
const KNOT: readonly RawKnotPoint[] = [
  { x: 1, y: 17 },
  { x: 1, y: 6 },
  { x: 10, y: 1 },
  { x: 16, y: 9 },
  { x: 21, y: 17 },
  { x: 26, y: 25 },
  { x: 31, y: 17 },
  { x: 31, y: 9 },
  { x: 31, y: 2 },
  { x: 37, y: 2 },
];

const KNOT_SAMPLES_PER_SEGMENT = 24;

function cubicPoint(
  p0: RawKnotPoint,
  p1: RawKnotPoint,
  p2: RawKnotPoint,
  p3: RawKnotPoint,
  t: number,
): RawKnotPoint {
  const mt = 1 - t;
  const x = mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x;
  const y = mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y;
  return { x, y };
}

function buildRawKnotPoints(): RawKnotPoint[] {
  const raw: RawKnotPoint[] = [];
  const segments = (KNOT.length - 1) / 3;
  for (let segment = 0; segment < segments; segment += 1) {
    const p0 = KNOT[segment * 3];
    const p1 = KNOT[segment * 3 + 1];
    const p2 = KNOT[segment * 3 + 2];
    const p3 = KNOT[segment * 3 + 3];
    const startIndex = segment === 0 ? 0 : 1;
    for (let i = startIndex; i <= KNOT_SAMPLES_PER_SEGMENT; i += 1) {
      const t = i / KNOT_SAMPLES_PER_SEGMENT;
      raw.push(cubicPoint(p0, p1, p2, p3, t));
    }
  }
  return raw;
}

function resampleByArcLength(raw: RawKnotPoint[], n: number): RawKnotPoint[] {
  const lengths: number[] = [0];
  for (let i = 1; i < raw.length; i += 1) {
    const previous = raw[i - 1];
    const current = raw[i];
    const segmentLength = Math.hypot(current.x - previous.x, current.y - previous.y);
    lengths.push(lengths[i - 1] + segmentLength);
  }
  const total = lengths[lengths.length - 1];
  const result: RawKnotPoint[] = [];
  for (let i = 0; i < n; i += 1) {
    const target = n === 1 ? 0 : (total * i) / (n - 1);
    let lo = 0;
    let hi = lengths.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (lengths[mid] < target) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const upperIndex = Math.max(1, lo);
    const lowerIndex = upperIndex - 1;
    const lowerLength = lengths[lowerIndex];
    const upperLength = lengths[upperIndex];
    const segmentSpan = upperLength - lowerLength;
    const localT = segmentSpan > 0 ? (target - lowerLength) / segmentSpan : 0;
    const lowerPoint = raw[lowerIndex];
    const upperPoint = raw[upperIndex];
    result.push({
      x: lowerPoint.x + (upperPoint.x - lowerPoint.x) * localT,
      y: lowerPoint.y + (upperPoint.y - lowerPoint.y) * localT,
    });
  }
  return result;
}

export function buildCompactionKnotPath(n: number): CompactionKnotPoint[] {
  const raw = buildRawKnotPoints();
  const sampled = resampleByArcLength(raw, n);
  const points: CompactionKnotPoint[] = sampled.map((point) => ({
    x: point.x,
    y: point.y,
    nx: 0,
    ny: 0,
    w: 0,
  }));
  for (let i = 0; i < n; i += 1) {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(n - 1, i + 1)];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const tx = (b.x - a.x) / len;
    const ty = (b.y - a.y) / len;
    const t = n === 1 ? 0 : i / (n - 1);
    let w = 2.5 * (0.2 + 1.05 * Math.max(0, ty) ** 1.4 + 0.16 * (1 - Math.abs(ty)));
    w *= 0.35 + 0.65 * Math.min(1, t / 0.07);
    if (t > 0.7) {
      w *= 1 - 0.88 * ((t - 0.7) / 0.3) ** 1.2;
    }
    const point = points[i];
    point.nx = -ty;
    point.ny = tx;
    point.w = Math.max(0.4, w);
  }
  return points;
}

function interpolateKnotPoint(
  a: CompactionKnotPoint,
  b: CompactionKnotPoint,
  t: number,
): CompactionKnotPoint {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    nx: b.nx,
    ny: b.ny,
    w: a.w + (b.w - a.w) * t,
  };
}

export function buildCompactionKnotStroke(
  progress: number,
  cx: number,
  cy: number,
  points: CompactionKnotPoint[],
  createPath: () => CompactionGlyphPath,
): CompactionKnotStroke | null {
  const clamped = clamp(progress);
  if (clamped <= 0 || points.length === 0) {
    return null;
  }
  const lastIndex = points.length - 1;
  const exactIndex = clamped * lastIndex;
  const endIndex = Math.min(lastIndex, Math.ceil(exactIndex));
  const slice = points.slice(0, endIndex + 1);
  const last = slice[slice.length - 1];
  const previous = slice.length > 1 ? slice[slice.length - 2] : last;
  const localT = endIndex > 0 ? clamp(exactIndex - (endIndex - 1)) : 0;
  const tipPoint = endIndex === 0 ? last : interpolateKnotPoint(previous, last, localT);
  const outline = [...slice.slice(0, -1), tipPoint];
  const path = createPath();
  const firstPoint = outline[0];
  path.moveTo(
    cx + firstPoint.x + (firstPoint.nx * firstPoint.w) / 2,
    cy + firstPoint.y + (firstPoint.ny * firstPoint.w) / 2,
  );
  for (const point of outline.slice(1)) {
    path.lineTo(cx + point.x + (point.nx * point.w) / 2, cy + point.y + (point.ny * point.w) / 2);
  }
  for (let i = outline.length - 1; i >= 0; i -= 1) {
    const point = outline[i];
    path.lineTo(cx + point.x - (point.nx * point.w) / 2, cy + point.y - (point.ny * point.w) / 2);
  }
  path.closePath();
  return { path, tip: { x: cx + tipPoint.x, y: cy + tipPoint.y } };
}

// ---------------------------------------------------------------------------
// Thread / particle layout
// ---------------------------------------------------------------------------

const COMPACTION_GLYPH_SIDES: readonly (-1 | 1)[] = [-1, 1];

export function buildCompactionGlyphLayout(
  width: number,
  random: () => number,
): CompactionGlyphLayout {
  const threads: CompactionGlyphThread[] = [];
  for (const side of COMPACTION_GLYPH_SIDES) {
    for (let row = 0; row < COMPACTION_GLYPH_THREAD_ROWS; row += 1) {
      const y = side * (4 + row * 6);
      const length = Math.max(20, width - COMPACTION_GLYPH_GATE_MARGIN - row * 8);
      const dashCount = 3 + Math.floor(random() * 3);
      const dash: number[] = [];
      for (let i = 0; i < dashCount; i += 1) {
        dash.push(6 + random() * 18);
      }
      threads.push({ side, row, y, length, dash });
    }
  }
  const particles: CompactionGlyphParticle[] = [];
  for (let i = 0; i < COMPACTION_GLYPH_PARTICLE_COUNT; i += 1) {
    const thread = threads[i % threads.length];
    particles.push({
      side: thread.side,
      row: thread.row,
      phase: random(),
      lane: random() * 2 - 1,
      size: 0.6 + random() * 1.2,
      to: thread.length,
      glint: random(),
    });
  }
  return { threads, particles };
}

export function funnelDepth(thread: CompactionGlyphThread, distanceFromGate: number): number {
  const t = span(distanceFromGate, 0, thread.length);
  return thread.y * ease(t);
}

// ---------------------------------------------------------------------------
// Renderer lifecycle (explicit-DI, zero global footprint)
// ---------------------------------------------------------------------------

function isLooping(phase: CompactionGlyphPhase): boolean {
  return phase === "active" || phase === "retrying";
}

function isSettling(phase: CompactionGlyphPhase): boolean {
  return phase === "complete" || phase === "skipped";
}

export function createCompactionGlyph(options: CompactionGlyphOptions = {}): CompactionGlyphHandle {
  const doc = options.document ?? document;
  const win = options.window ?? window;
  const raf =
    options.requestAnimationFrame ??
    ((callback: (time: number) => void) => win.requestAnimationFrame(callback));
  const cancelRaf =
    options.cancelAnimationFrame ?? ((handle: number) => win.cancelAnimationFrame(handle));
  const reducedMotion =
    options.isReducedMotion ??
    (() => Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)").matches));
  const createPath = options.createPath ?? ((): CompactionGlyphPath => new Path2D());
  const now = options.now ?? (() => Date.now());
  const randomFactory = options.random ?? createSeededRandom;

  let host: HTMLElement | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let phase: CompactionGlyphPhase = "idle";
  let visible = true;
  let settled = false;
  let frames = 0;
  let frameHandle: number | null = null;
  let startedAt = 0;
  let settleAt: number | null = null;
  let rendererWidth = 0;
  let knotPath: CompactionKnotPoint[] = [];
  let glyphLayout: CompactionGlyphLayout = { threads: [], particles: [] };

  function cancelScheduled(): void {
    if (frameHandle !== null) {
      cancelRaf(frameHandle);
      frameHandle = null;
    }
  }

  function schedule(): void {
    if (frameHandle !== null) {
      return;
    }
    if (!visible || doc.hidden) {
      return;
    }
    if (reducedMotion()) {
      return;
    }
    if (!isLooping(phase) && !(isSettling(phase) && !settled)) {
      return;
    }
    frameHandle = raf(tick);
  }

  function drawThreads(
    context: CanvasRenderingContext2D,
    palette: CompactionGlyphPalette,
    progress: number,
  ): void {
    context.save();
    context.strokeStyle = palette.thread;
    context.lineWidth = 1;
    context.globalAlpha = clamp(1 - progress);
    for (const thread of glyphLayout.threads) {
      const depth = funnelDepth(thread, thread.length * (1 - progress));
      context.beginPath();
      context.moveTo(rendererWidth, COMPACTION_GLYPH_HEIGHT / 2 + thread.y);
      context.lineTo(rendererWidth - thread.length, COMPACTION_GLYPH_HEIGHT / 2 + depth);
      context.stroke();
    }
    context.restore();
  }

  function drawParticles(
    context: CanvasRenderingContext2D,
    palette: CompactionGlyphPalette,
    progress: number,
  ): void {
    context.save();
    context.fillStyle = palette.thread;
    for (const particle of glyphLayout.particles) {
      const travel = clamp(progress + particle.phase * 0.2);
      const x = rendererWidth - particle.to * (1 - travel);
      const y = COMPACTION_GLYPH_HEIGHT / 2 + particle.lane * 4;
      context.globalAlpha = clamp(particle.glint * (1 - travel) + 0.2);
      context.beginPath();
      context.arc(x, y, particle.size, 0, Math.PI * 2);
      context.fill();
    }
    context.restore();
  }

  function drawKnot(
    context: CanvasRenderingContext2D,
    palette: CompactionGlyphPalette,
    progress: number,
  ): void {
    const stroke = buildCompactionKnotStroke(
      progress,
      rendererWidth - COMPACTION_GLYPH_KNOT_MARGIN,
      COMPACTION_GLYPH_HEIGHT / 2,
      knotPath,
      createPath,
    );
    if (!stroke) {
      return;
    }
    context.save();
    context.globalAlpha = 1;
    context.fillStyle = phase === "failed" ? palette.fail : palette.ink;
    context.fill(stroke.path as unknown as Path2D);
    const gradient = context.createRadialGradient(
      stroke.tip.x,
      stroke.tip.y,
      0,
      stroke.tip.x,
      stroke.tip.y,
      6,
    );
    gradient.addColorStop(0, palette.glow);
    gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(stroke.tip.x, stroke.tip.y, 6, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }

  function paint(timestamp: number, settleProgress: number): void {
    if (!ctx || !canvas) {
      return;
    }
    const pixelRatio = options.getPixelRatio
      ? options.getPixelRatio(2)
      : Math.min(2, win.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(rendererWidth * pixelRatio));
    canvas.height = Math.max(1, Math.round(COMPACTION_GLYPH_HEIGHT * pixelRatio));
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.clearRect(0, 0, rendererWidth, COMPACTION_GLYPH_HEIGHT);
    const palette = resolveCompactionGlyphPalette(
      doc.documentElement.matches(COMPACTION_GLYPH_NIGHT_QUERY),
    );
    ctx.globalCompositeOperation = palette.blend;
    const cycleProgress = isLooping(phase)
      ? ease(((timestamp - startedAt) % COMPACTION_GLYPH_CYCLE) / COMPACTION_GLYPH_CYCLE)
      : ease(settleProgress);
    const knotProgress = phase === "failed" ? 1 : cycleProgress;
    drawThreads(ctx, palette, cycleProgress);
    drawParticles(ctx, palette, cycleProgress);
    drawKnot(ctx, palette, knotProgress);
  }

  function paintOnce(): void {
    paint(now(), isSettling(phase) ? 1 : 0);
  }

  function tick(timestamp: number): void {
    frameHandle = null;
    frames += 1;
    if (startedAt === 0) {
      startedAt = timestamp;
    }
    if (isSettling(phase)) {
      if (settleAt === null) {
        settleAt = timestamp;
      }
      const elapsed = timestamp - settleAt;
      paint(timestamp, clamp(elapsed / COMPACTION_GLYPH_SETTLE));
      if (elapsed >= COMPACTION_GLYPH_SETTLE) {
        settled = true;
      }
    } else {
      paint(timestamp, 0);
    }
    schedule();
  }

  function computeInitialVisible(target: HTMLElement, nextPhase: CompactionGlyphPhase): boolean {
    if (nextPhase === "failed") {
      return false;
    }
    const notice = target.closest(".laolao-compaction-notice");
    if (notice && notice.getAttribute("data-motion") === "paused") {
      return false;
    }
    return true;
  }

  function attachRenderer(target: HTMLElement): void {
    host = target;
    canvas = doc.createElement("canvas");
    canvas.style.height = `${COMPACTION_GLYPH_HEIGHT}px`;
    canvas.style.width = "100%";
    host.append(canvas);
    ctx = canvas.getContext("2d");
    rendererWidth = host.clientWidth;
    const seed = rendererWidth > 0 ? rendererWidth : 1;
    glyphLayout = buildCompactionGlyphLayout(rendererWidth, randomFactory(seed));
    knotPath = buildCompactionKnotPath(COMPACTION_GLYPH_KNOT_SAMPLES);
    frames = 0;
    startedAt = 0;
  }

  function parkInternal(): void {
    cancelScheduled();
    if (host && canvas && canvas.parentNode === host) {
      host.removeChild(canvas);
    }
    host = null;
    canvas = null;
    ctx = null;
  }

  function mount(target: HTMLElement, nextPhase: CompactionGlyphPhase): void {
    if (host !== target) {
      if (host) {
        parkInternal();
      }
      attachRenderer(target);
    }
    phase = nextPhase;
    settled = false;
    settleAt = null;
    visible = computeInitialVisible(target, nextPhase);
    cancelScheduled();
    if (reducedMotion() || (!isLooping(nextPhase) && !isSettling(nextPhase))) {
      paintOnce();
      settled = true;
      return;
    }
    schedule();
  }

  function setVisible(target: HTMLElement, nextVisible: boolean): void {
    if (host !== target) {
      return;
    }
    visible = nextVisible;
    if (visible) {
      schedule();
    } else {
      cancelScheduled();
    }
  }

  function park(target: HTMLElement): void {
    if (host !== target) {
      return;
    }
    parkInternal();
    phase = "idle";
    settled = false;
  }

  function onVisibilityChange(): void {
    if (!doc.hidden) {
      schedule();
    }
  }

  doc.addEventListener("visibilitychange", onVisibilityChange);

  function dispose(): void {
    parkInternal();
    phase = "idle";
    settled = false;
    doc.removeEventListener("visibilitychange", onVisibilityChange);
  }

  function status(): CompactionGlyphStatus {
    return {
      renderers: host ? 1 : 0,
      mode: reducedMotion() ? "static" : "animated",
      phase,
      visible,
      settled,
      frames,
    };
  }

  return { mount, setVisible, park, dispose, status };
}
