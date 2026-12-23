/**
 * Metre stage FX — explicit-DI port of the legacy `laolao-metre-stagefx.js`
 * injection. Four moments, each invoked directly by an existing caller at
 * exactly that moment (no observers, no idle timers — only a
 * `requestAnimationFrame` loop while an animation is actually in flight,
 * which stops itself the moment the animation ends):
 *
 *  - `turn(rect)` — session switch = turning the score page
 *    (`laolao-metre-home.js`'s `onSwitch`). Over <= 600ms: the old session's
 *    page gets a sheet of Metre staff paper, then turns about a spine on the
 *    left (perspective, the back face darkening, a highlight on the lifted
 *    edge, a shadow cast on the new page), and a cobalt baton draws the new
 *    page's first bar line.
 *  - `lights()` — the home screen "lights up" before the show starts
 *    (`home.js`'s `enter`, home screen only). The pixel stage itself doesn't
 *    change; the backdrop brightens middle-out, the floor lamps come on one
 *    by one on a thirty-second-note beat, the podium lights last (read from
 *    the anchor `laolao-metre-backdrop.js`'s `buildScene` recorded), then the
 *    whole stage is lit.
 *  - `melody(line)` — an onboarding line: each word first rests at its own
 *    height (like pitch, 6px per step), then falls back into place on the
 *    beat with a small bounce. Only a copy overlaid on top of the line
 *    animates; the real layout never moves.
 *  - `lowStaff(canvas, on)` — collapse the home screen's backdrop strip to a
 *    single staff line when it is shorter than 180px (144px at its
 *    shortest); all other stage decoration is handled by `backdrop.js`'s
 *    `layout`.
 *
 * `turn`, `lights`, and `melody` are all no-ops under reduced motion (or the
 * `data-pinkie-reduce-motion` attribute); `lowStaff` is static and always
 * runs. Zero module-load side effects: nothing below runs until
 * `createMetreStageFx()` is called. All DOM/timer/animation-frame/random
 * dependencies are passed in through an options object so the module has no
 * global footprint and is fully unit-testable under jsdom.
 */

export interface MetreStageFxDOMRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface MetreStageFx {
  turn: (rect: MetreStageFxDOMRect | null | undefined) => Promise<void>;
  lights: () => Promise<void>;
  melody: (line: HTMLElement | null | undefined, quick?: boolean) => void;
  lowStaff: (canvas: HTMLElement | null | undefined, on: boolean) => void;
  finishLine: () => void;
}

export interface MetreIlluminateParams {
  src: HTMLCanvasElement;
  cv: HTMLCanvasElement;
  cols: number;
  rows: number;
  cellCss: number;
  cellDev: number;
  Q: number;
  E8: number;
  S32: number;
  frame: () => Promise<void>;
  clamp: (value: number, min?: number, max?: number) => number;
  anchor: number;
  active: () => boolean;
}

export type MetreIlluminateFn = (params: MetreIlluminateParams) => Promise<void> | void;

export interface MetreStageFxOptions {
  document?: Document;
  window?: Window;
  now?: () => number;
  requestAnimationFrame?: (callback: () => void) => number;
  setTimeout?: (callback: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  isReducedMotion?: () => boolean;
  /** Raw `window.devicePixelRatio`-equivalent (unclamped); `turn` caps it by 2 and pixel budget. */
  devicePixelRatio?: () => number;
  random?: (index: number, salt?: number) => number;
  /** Override for `window.Pinkie.metreInteraction.illuminate`. */
  illuminate?: MetreIlluminateFn;
  /** Optional abort signal to remove the `settle()` listeners registered on `window`/`document`. */
  signal?: AbortSignal;
}

// ---------------------------------------------------------------------------
// Shared tempo constants (quarter note = 72 BPM) and small math helpers.
// ---------------------------------------------------------------------------

export const QUARTER_MS = 60000 / 72;
export const EIGHTH_MS = QUARTER_MS / 2;
export const THIRTYSECOND_MS = QUARTER_MS / 8;
export const PODIUM_AT_MS = QUARTER_MS * 1.5;

export function clamp(value: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, value));
}

export function easeOut(t: number): number {
  return 1 - (1 - t) ** 3;
}

/** Deterministic pseudo-random in [0, 1) from an index and a salt — the same hash the legacy script used, so visuals (lamp order jitter, melody word heights) don't shift on migration. */
export function seededRandom(index: number, salt = 1): number {
  const x = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export function isReducedMotionDefault(win: Window): boolean {
  return Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

export function isMetreMode(doc: Document): boolean {
  return doc.documentElement.getAttribute("data-laolao-mode") === "metre";
}

export function isDarkTheme(doc: Document): boolean {
  const root = doc.documentElement;
  return root.getAttribute("data-theme") === "dark" || root.hasAttribute("data-pinkie-night");
}

export function isLowBand(doc: Document): boolean {
  return doc.documentElement.hasAttribute("data-metre-band-low");
}

export function parseRgbTriplet(value: string | null | undefined): [number, number, number] | null {
  const match = String(value ?? "").match(/[\d.]+/g);
  if (!match || match.length < 3) {
    return null;
  }
  return [Number(match[0]), Number(match[1]), Number(match[2])];
}

// ---------------------------------------------------------------------------
// `turn`: page-turn transition.
// ---------------------------------------------------------------------------

export interface TurnPalette {
  paper: string;
  back: string;
  line: string;
  ink: string;
  accent: string;
  spot: string;
  warm: string;
  shade: string;
  edge: string;
  fold: string;
}

export function turnPalette(dark: boolean): TurnPalette {
  return dark
    ? {
        paper: "#1F2230",
        back: "#141620",
        line: "#5A6280",
        ink: "#C9D2F5",
        accent: "#93A5EE",
        spot: "rgba(147,165,238,.20)",
        warm: "rgba(233,199,122,.07)",
        shade: "0,0,0",
        edge: "rgba(214,222,255,.55)",
        fold: "rgba(0,0,0,.55)",
      }
    : {
        paper: "#F5F2EB",
        back: "#DCD5C6",
        line: "#9E998E",
        ink: "#26408F",
        accent: "#2F4BB0",
        spot: "rgba(255,244,214,.75)",
        warm: "rgba(214,170,80,.10)",
        shade: "60,48,26",
        edge: "rgba(255,255,255,.95)",
        fold: "rgba(60,48,26,.30)",
      };
}

export const TURN_DURATION_MS = 580;
export const TURN_REAL_DURATION_MS = 320;
export const TURN_RAPID_WINDOW_MS = 360;
export const TURN_MAX_PIXELS = 2_200_000;
export const TURN_STAVE_GAP_PX = 8;
export const TURN_STAVE_ROW_STEP_PX = 112;
export const TURN_STAVE_TOP_PX = 40;
export const TURN_STAVE_BOTTOM_MARGIN_PX = 16;
export const TURN_STRIP_COUNT = 40;
export const TURN_FIRST_COLUMN_PX = 44;
export const TURN_LAST_COLUMN_MARGIN_PX = 28;

/** The staff-line y positions shared by the old page, the turning page, and the new page, so the lines never jump between them. */
export function buildStaveRows(height: number): number[] {
  const rows: number[] = [];
  for (
    let y = TURN_STAVE_TOP_PX;
    y + 4 * TURN_STAVE_GAP_PX < height - TURN_STAVE_BOTTOM_MARGIN_PX;
    y += TURN_STAVE_ROW_STEP_PX
  ) {
    rows.push(y);
  }
  return rows;
}

export interface TurnFrame {
  /** 0..1 reveal of the pre-rendered "old page" sheet, only during the first 90ms. */
  sheetAlpha: number;
  /** True once the page has started turning (t >= 90ms). */
  turning: boolean;
  /** 0..1 progress of the turn itself (90..430ms), eased. */
  turnProgress: number;
  /** Turn angle in radians, 0 (flat) .. PI/2 (edge-on). */
  angle: number;
  cosAngle: number;
  sinAngle: number;
  /** X position (px) of the turning edge. */
  edgeX: number;
  /** 0..1 fade applied globally over the last 80ms (500..580ms). */
  overallAlpha: number;
  /** True while the new page's first bar line is being drawn (t >= 380ms). */
  showBar: boolean;
  /** 0..1 eased progress of the bar line's draw-down (380..520ms). */
  barProgress: number;
}

/** All per-frame state for `turn`'s draw step, computed purely from elapsed time and page width — the single source the canvas drawing reads from frame to frame. */
export function turnFrame(elapsedMs: number, width: number): TurnFrame {
  const t = elapsedMs;
  const overallAlpha = 1 - clamp((t - 500) / 80);
  const u = clamp((t - 90) / 340);
  const angle = (u * u * (3 - 2 * u) * Math.PI) / 2;
  const cosAngle = Math.cos(angle);
  const sinAngle = Math.sin(angle);
  return {
    sheetAlpha: clamp(t / 90),
    turning: t >= 90,
    turnProgress: u,
    angle,
    cosAngle,
    sinAngle,
    edgeX: width * cosAngle,
    overallAlpha,
    showBar: t >= 380,
    barProgress: easeOut(clamp((t - 380) / 140)),
  };
}

function paintStaves(
  ctx: CanvasRenderingContext2D,
  palette: TurnPalette,
  x0: number,
  x1: number,
  alpha: number,
  rows: number[],
): void {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = palette.line;
  for (const y of rows) {
    for (let k = 0; k < 5; k += 1) {
      ctx.fillRect(x0, y + k * TURN_STAVE_GAP_PX, Math.max(0, x1 - x0), 1);
    }
  }
  ctx.globalAlpha = 1;
}

function paintTurnSheet(
  ctx: CanvasRenderingContext2D,
  palette: TurnPalette,
  width: number,
  height: number,
  pixelRatio: number,
  rows: number[],
  endColumnX: number,
): void {
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, width, height);
  const spot = ctx.createRadialGradient(
    width * 0.55,
    -height * 0.1,
    0,
    width * 0.55,
    -height * 0.1,
    height * 1.15,
  );
  spot.addColorStop(0, palette.spot);
  spot.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = spot;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = palette.warm;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = palette.line;
  for (const y of rows) {
    for (let k = 0; k < 5; k += 1) {
      ctx.fillRect(0, y + k * TURN_STAVE_GAP_PX, width, 1);
    }
    for (const fraction of [0.25, 0.5, 0.75]) {
      ctx.fillRect(Math.round(width * fraction), y, 1, 4 * TURN_STAVE_GAP_PX + 1);
    }
  }
  ctx.fillStyle = palette.ink;
  for (const y of rows) {
    ctx.fillRect(endColumnX - 6, y, 1, 4 * TURN_STAVE_GAP_PX + 1);
    ctx.fillRect(endColumnX - 2, y, 3, 4 * TURN_STAVE_GAP_PX + 1);
  }
}

interface TurnPaintContext {
  width: number;
  height: number;
  rows: number[];
  sheet: HTMLCanvasElement;
  sheetWidthPx: number;
  sheetHeightPx: number;
}

function paintTurnFrame(
  ctx: CanvasRenderingContext2D,
  palette: TurnPalette,
  state: TurnFrame,
  paintCtx: TurnPaintContext,
): void {
  const { width, height, rows, sheet, sheetWidthPx, sheetHeightPx } = paintCtx;
  ctx.clearRect(0, 0, width, height);
  if (state.turning) {
    paintStaves(ctx, palette, Math.max(0, state.edgeX), width, 0.65 * state.overallAlpha, rows);
  }
  if (!state.turning) {
    ctx.globalAlpha = state.sheetAlpha;
    ctx.drawImage(sheet, 0, 0, width, height);
    ctx.globalAlpha = 1;
  } else if (state.turnProgress < 1) {
    const { edgeX, sinAngle, cosAngle, angle } = state;
    const shadowWidth = 18 + 90 * sinAngle;
    const shadow = ctx.createLinearGradient(edgeX, 0, edgeX + shadowWidth, 0);
    shadow.addColorStop(
      0,
      `rgba(${palette.shade},${0.42 * Math.sin(angle * 2) + 0.12 * sinAngle})`,
    );
    shadow.addColorStop(1, `rgba(${palette.shade},0)`);
    ctx.fillStyle = shadow;
    ctx.fillRect(edgeX, 0, shadowWidth, height);

    const strips = Math.min(TURN_STRIP_COUNT, Math.ceil(width / 32));
    for (let i = 0; i < strips; i += 1) {
      const a0 = i / strips;
      const a1 = (i + 1) / strips;
      const x0 = width * a0 * cosAngle;
      const x1 = width * a1 * cosAngle;
      const grow = 1 + 0.24 * a1 * sinAngle;
      const stripHeight = height * grow;
      const y0 = (height - stripHeight) / 2;
      if (x1 - x0 < 0.3) {
        continue;
      }
      ctx.drawImage(
        sheet,
        a0 * sheetWidthPx,
        0,
        (a1 - a0) * sheetWidthPx,
        sheetHeightPx,
        x0,
        y0,
        x1 - x0 + 0.6,
        stripHeight,
      );
      ctx.fillStyle = `rgba(${palette.shade},${(0.12 + 0.5 * a1) * sinAngle * (palette.paper === "#1F2230" ? 1.2 : 1)})`;
      ctx.fillRect(x0, y0, x1 - x0 + 0.6, stripHeight);
    }

    const edgeHighlightX = Math.max(0, edgeX - 3);
    const edgeHighlightHeight = height * (1 + 0.24 * sinAngle);
    ctx.fillStyle = palette.edge;
    ctx.fillRect(edgeHighlightX, (height - edgeHighlightHeight) / 2, 3, edgeHighlightHeight);
    const fold = ctx.createLinearGradient(0, 0, 22, 0);
    fold.addColorStop(0, palette.fold);
    fold.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = fold;
    ctx.fillRect(0, 0, 22, height);
  }

  if (state.showBar) {
    const top = rows[0] ?? 0;
    const bottom = (rows[rows.length - 1] ?? 0) + 4 * TURN_STAVE_GAP_PX + 1;
    const y = top + (bottom - top) * state.barProgress;
    ctx.globalAlpha = state.overallAlpha;
    ctx.fillStyle = state.barProgress < 1 ? palette.accent : palette.ink;
    ctx.fillRect(TURN_FIRST_COLUMN_PX - 2, top, 4, y - top);
    ctx.fillRect(TURN_FIRST_COLUMN_PX + 4, top, 1, y - top);
    if (state.barProgress < 1) {
      ctx.fillStyle = palette.accent;
      ctx.fillRect(TURN_FIRST_COLUMN_PX - 5, y - 5, 10, 10);
      for (let k = 1; k <= 8; k += 1) {
        ctx.fillRect(TURN_FIRST_COLUMN_PX + 3 + k * 3, y - 6 - k * 6, 5, 5);
      }
    }
    ctx.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------------------
// `lights`: home-screen stage lights sweep.
// ---------------------------------------------------------------------------

export interface StageLamp {
  x: number;
  y: number;
  rx: number;
  ry: number;
  /** Elapsed ms (from the `lights()` call) at which this lamp switches on. */
  at: number;
}

export interface LightsLayoutParams {
  cols: number;
  rows: number;
  floorY: number;
  podiumX: number;
}

/** The 8 floor lamps (skipping any that would overlap the podium) plus the podium lamp itself, in stage-pixel coordinates. */
export function buildLightsLayout(params: LightsLayoutParams): { lamps: StageLamp[] } {
  const { cols, rows, floorY, podiumX } = params;
  const floorHeight = rows - floorY;
  const fy = floorY + floorHeight * 0.55;
  const lamps: StageLamp[] = [];
  for (let k = 0; k < 8; k += 1) {
    const x = ((k + 0.5) / 8) * cols;
    if (Math.abs(x - podiumX) <= cols * 0.08) {
      continue;
    }
    lamps.push({
      x,
      y: fy,
      rx: (cols / 8) * 0.9,
      ry: floorHeight * 0.9,
      at: EIGHTH_MS + k * THIRTYSECOND_MS,
    });
  }
  lamps.push({ x: podiumX, y: fy, rx: cols * 0.1, ry: floorHeight * 1.05, at: PODIUM_AT_MS });
  return { lamps };
}

export interface LightsPixelMap {
  zone: Uint8Array;
  wallAt: Float32Array;
  near: Uint8Array;
  dist: Float32Array;
}

/** Precomputed per-pixel classification: above the floor line a pixel just tracks the side-wall sweep by its distance from center; on the floor it belongs to whichever lamp's light pool reaches it first. */
export function classifyLightsPixels(
  cols: number,
  rows: number,
  floorY: number,
  lamps: StageLamp[],
): LightsPixelMap {
  const count = cols * rows;
  const zone = new Uint8Array(count);
  const wallAt = new Float32Array(count);
  const near = new Uint8Array(count);
  const dist = new Float32Array(count);
  const centerX = cols / 2;
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const p = y * cols + x;
      if (y < floorY) {
        wallAt[p] = (Math.abs(x - centerX) / centerX) * 260;
        continue;
      }
      zone[p] = 1;
      let best = 9;
      let bestIndex = 0;
      lamps.forEach((lamp, i) => {
        const d = Math.hypot((x - lamp.x) / lamp.rx, (y - lamp.y) / lamp.ry);
        if (d < best) {
          best = d;
          bestIndex = i;
        }
      });
      near[p] = bestIndex;
      dist[p] = best;
    }
  }
  return { zone, wallAt, near, dist };
}

const LIGHTS_OFF_LEVEL = 0.12;
export const LIGHTS_DURATION_MS = PODIUM_AT_MS + 380;

export function softWall(wallDelta: number): number {
  if (wallDelta < 0) {
    return LIGHTS_OFF_LEVEL;
  }
  if (wallDelta < 70) {
    return 0.4;
  }
  if (wallDelta < 140) {
    return 0.75;
  }
  return 1;
}

export function lampPop(sinceOn: number): number {
  if (sinceOn < 0) {
    return 0;
  }
  if (sinceOn < 50) {
    return 0.6;
  }
  if (sinceOn < 130) {
    return 1.25;
  }
  return 1;
}

export function poolFactor(dist: number): number {
  if (dist < 0.45) {
    return 1;
  }
  if (dist < 0.75) {
    return 0.62;
  }
  if (dist < 1) {
    return 0.34;
  }
  return 0;
}

export function mixChannel(
  colorChannel: number,
  backgroundChannel: number,
  factor: number,
): number {
  return Math.max(
    0,
    Math.min(255, backgroundChannel + (colorChannel - backgroundChannel) * factor),
  );
}

export interface LightFactorParams {
  inZone: boolean;
  elapsedMs: number;
  wallAt: number;
  lampAt: number;
  poolDist: number;
}

/** How lit a single pixel is (0..1, floor LIGHTS_OFF_LEVEL) at a given elapsed time — the per-pixel core of the lamp-by-lamp "lights up" sweep. */
export function lightFactor(params: LightFactorParams): number {
  const { inZone, elapsedMs, wallAt, lampAt, poolDist } = params;
  if (!inZone) {
    return softWall(elapsedMs - wallAt);
  }
  const allOn = clamp((elapsedMs - PODIUM_AT_MS - 60) / 240);
  return Math.max(
    LIGHTS_OFF_LEVEL + (1 - LIGHTS_OFF_LEVEL) * allOn,
    LIGHTS_OFF_LEVEL + (1 - LIGHTS_OFF_LEVEL) * poolFactor(poolDist) * lampPop(elapsedMs - lampAt),
  );
}

// ---------------------------------------------------------------------------
// `melody`: word-by-word intro line animation.
// ---------------------------------------------------------------------------

export const MELODY_PUNCTUATION = /[，。、！？；：,.!?…—]/;
export const MELODY_PITCH_STEP_PX = 5;
export const MELODY_QUICK_PITCH_STEP_PX = 2;

export interface MelodyCharLike {
  text: string;
  /** Identity of the enclosing `.pk-metre-kw` element, or null outside one. Consecutive chars sharing the same (non-null) identity stay grouped as one word regardless of punctuation/length rules. */
  keywordGroup: unknown;
}

/** Splits a line's characters into "words" for the falling-into-place animation: a run inside the same keyword wrapper is always one word; otherwise a word ends at punctuation or after 2-3 characters (alternating, so the rhythm doesn't feel mechanical). */
export function groupMelodyChars<T extends MelodyCharLike>(chars: T[]): T[][] {
  const words: T[][] = [];
  let current: T[] = [];
  let currentKeywordGroup: unknown = null;
  const flush = (): void => {
    if (current.length) {
      words.push(current);
    }
    current = [];
    currentKeywordGroup = null;
  };
  for (const ch of chars) {
    if (ch.keywordGroup !== null && ch.keywordGroup !== undefined) {
      if (currentKeywordGroup !== ch.keywordGroup) {
        flush();
        currentKeywordGroup = ch.keywordGroup;
      }
      current.push(ch);
      continue;
    }
    if (currentKeywordGroup !== null) {
      flush();
    }
    current.push(ch);
    if (MELODY_PUNCTUATION.test(ch.text) || current.length > 2 + (words.length % 2)) {
      flush();
    }
  }
  flush();
  return words;
}

export interface MelodyWordTiming {
  /** Resting offset (px, negative = up) before the word falls into place. */
  y: number;
  appear: number;
  fall: number;
  land: number;
  settle: number;
}

/** Scales a melody phrase's duration so normal lines fit within ~1120ms and quick swaps within ~420ms. */
export function melodySpeed(wordCount: number, quick = false): number {
  const step = Math.min(THIRTYSECOND_MS, 640 / Math.max(1, wordCount));
  const fallStart = wordCount * 30 + 180;
  return Math.min(1, (quick ? 420 : 1120) / (fallStart + wordCount * step + 280));
}

/** When word `index` (of `wordCount`) appears, falls, lands, and settles, and how far "up" it rests beforehand — all derived from the same per-line beat so the words read as one phrase. */
export function melodyWordTiming(
  index: number,
  wordCount: number,
  random: (index: number, salt?: number) => number,
  quick = false,
): MelodyWordTiming {
  const step = Math.min(THIRTYSECOND_MS, 640 / Math.max(1, wordCount));
  const fallStart = wordCount * 30 + 180;
  const pitchStep = quick ? MELODY_QUICK_PITCH_STEP_PX : MELODY_PITCH_STEP_PX;
  const y = -(Math.round(random(index, 13) * 4) + 1) * pitchStep;
  const appear = index * 30;
  const fall = fallStart + index * step;
  const land = fall + 190;
  const settle = land + 90;
  return { y, appear, fall, land, settle };
}

// ---------------------------------------------------------------------------
// Factory: wires the pure logic above to DOM/timer/animation-frame deps.
// ---------------------------------------------------------------------------

export function createMetreStageFx(options: MetreStageFxOptions = {}): MetreStageFx {
  const doc = options.document ?? document;
  const win = options.window ?? window;
  const now = options.now ?? (() => performance.now());
  const raf =
    options.requestAnimationFrame ??
    ((callback: () => void) => win.requestAnimationFrame(callback));
  const setTimer =
    options.setTimeout ?? ((callback: () => void, ms: number) => win.setTimeout(callback, ms));
  const clearTimer =
    options.clearTimeout ?? ((handle: unknown) => win.clearTimeout(handle as number));
  const reducedMotion = options.isReducedMotion ?? (() => isReducedMotionDefault(win));
  const rawDevicePixelRatio = options.devicePixelRatio ?? (() => win.devicePixelRatio || 1);
  const random = options.random ?? seededRandom;

  // 三个舞台各只有一个拥有者；中断当帧就还原真内容，旧 rAF 不会清掉新实例。
  let stopTurn: (() => void) | null = null;
  let stopLights: (() => void) | null = null;
  let stopMelody: (() => void) | null = null;
  let lastTurn = -Infinity;

  function settle(): void {
    stopTurn?.();
    stopLights?.();
    stopMelody?.();
  }

  const listenerOpts = options.signal ? { signal: options.signal } : undefined;
  if (typeof win?.addEventListener === "function") {
    win.addEventListener("laolao:modechange", settle, listenerOpts);
    win.addEventListener("pinkie:metre-board-open", settle, listenerOpts);
    win.addEventListener("pinkie:metre-board-closed", settle, listenerOpts);
    win.addEventListener(
      "pinkie:motion-change",
      () => {
        if (reducedMotion()) {
          settle();
        }
      },
      listenerOpts,
    );
    win.addEventListener(
      "resize",
      (event) => {
        if (event.isTrusted) {
          settle();
        }
      },
      listenerOpts,
    );
  }
  if (typeof doc?.addEventListener === "function") {
    doc.addEventListener(
      "visibilitychange",
      () => {
        if (doc.hidden) {
          settle();
        }
      },
      listenerOpts,
    );
    for (const eventName of ["pointerdown", "keydown", "wheel"] as const) {
      doc.addEventListener(
        eventName,
        () => {
          stopTurn?.();
        },
        { capture: true, passive: true, ...(options.signal ? { signal: options.signal } : {}) },
      );
    }
  }

  function frame(): Promise<void> {
    return new Promise((resolve) => {
      if (doc.hidden) {
        setTimer(() => resolve(), 32);
      } else {
        raf(() => resolve());
      }
    });
  }

  async function turn(rect: MetreStageFxDOMRect | null | undefined): Promise<void> {
    const wasTurning = Boolean(stopTurn);
    settle();
    if (
      !isMetreMode(doc) ||
      reducedMotion() ||
      doc.hidden ||
      !rect ||
      rect.width < 80 ||
      rect.height < 90 ||
      doc.querySelector(".pk-metre-transition")
    ) {
      return;
    }
    // 连续浏览只展示最终会话，不重叠翻页、不让上一张纸盖着下一页。
    const tNow = now();
    const rapid = wasTurning || tNow - lastTurn < TURN_RAPID_WINDOW_MS;
    lastTurn = tNow;
    if (rapid) {
      return;
    }
    const canvas = doc.createElement("canvas");
    // 被下一次选择打断时，旧循环的 finally 也会执行。
    // 先核对所有者，避免删除后来会话的画布。
    const stop = (stopTurn = () => {
      if (stopTurn !== stop) {
        return;
      }
      stopTurn = null;
      canvas.remove();
    });
    try {
      const palette = turnPalette(isDarkTheme(doc));
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      const pixelRatio = Math.min(
        2,
        rawDevicePixelRatio(),
        Math.sqrt(TURN_MAX_PIXELS / (width * height)),
      );
      canvas.className = "pk-metre-turn";
      canvas.setAttribute("aria-hidden", "true");
      Object.assign(canvas.style, {
        position: "fixed",
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${width}px`,
        height: `${height}px`,
        zIndex: "45",
        pointerEvents: "none",
      });
      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return;
      }
      ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      doc.body.append(canvas);

      const rows = buildStaveRows(height);
      const endColumnX = width - TURN_LAST_COLUMN_MARGIN_PX;

      const sheet = doc.createElement("canvas");
      sheet.width = canvas.width;
      sheet.height = canvas.height;
      const sheetCtx = sheet.getContext("2d");
      if (sheetCtx) {
        paintTurnSheet(sheetCtx, palette, width, height, pixelRatio, rows, endColumnX);
      }

      const start = now();
      let elapsed = 0;
      const isTurnActive = (): boolean => stopTurn === stop && isMetreMode(doc) && !reducedMotion();
      // 保留翻页和指挥棒的相对节拍，实际总时长 320ms。
      while (
        isTurnActive() &&
        (elapsed = ((now() - start) * TURN_DURATION_MS) / TURN_REAL_DURATION_MS) < TURN_DURATION_MS
      ) {
        paintTurnFrame(ctx, palette, turnFrame(elapsed, width), {
          width,
          height,
          rows,
          sheet,
          sheetWidthPx: canvas.width,
          sheetHeightPx: canvas.height,
        });
        await frame();
      }
    } finally {
      stop();
    }
  }

  async function defaultIlluminate(params: MetreIlluminateParams): Promise<void> {
    const { src, cv, cols, rows, cellCss, cellDev, active } = params;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    const low = doc.createElement("canvas");
    low.width = cols;
    low.height = rows;
    const lowCtx = low.getContext("2d", { willReadFrequently: true });
    if (!ctx || !lowCtx || !cols || !rows) {
      return;
    }
    lowCtx.imageSmoothingEnabled = false;
    const computed = win.getComputedStyle(doc.documentElement);
    const [br, bgc, bb] = parseRgbTriplet(computed.backgroundColor) ?? [247, 246, 243];
    const bandCss =
      Number.parseFloat(computed.getPropertyValue("--metre-band")) || rows * cellCss * 0.4;
    const bandRows = Math.round(bandCss / cellCss);
    const floorY = rows - bandRows + Math.round(bandRows * 0.4);
    const centerX = cols / 2;
    const podiumX = Number.isFinite(params.anchor) ? params.anchor : centerX;
    const { lamps } = buildLightsLayout({ cols, rows, floorY, podiumX });
    const { zone, wallAt, near, dist } = classifyLightsPixels(cols, rows, floorY, lamps);
    const pixelCount = cols * rows;
    src.style.opacity = "0";
    const start = now();
    let elapsed = 0;
    let prev = -Infinity;
    while (active() && src.isConnected && (elapsed = now() - start) < LIGHTS_DURATION_MS) {
      // 像素灯只需 30fps，不能在高刷屏每帧都回读整张底图。
      if (elapsed - prev < 32) {
        await frame();
        continue;
      }
      prev = elapsed;
      lowCtx.clearRect(0, 0, cols, rows);
      lowCtx.drawImage(src, 0, 0, cols * cellDev, rows * cellDev, 0, 0, cols, rows);
      const image = lowCtx.getImageData(0, 0, cols, rows);
      const data = image.data;
      for (let p = 0, i = 0; p < pixelCount; p += 1, i += 4) {
        if (!data[i + 3]) {
          continue;
        }
        const f = lightFactor({
          inZone: zone[p] === 1,
          elapsedMs: elapsed,
          wallAt: wallAt[p],
          lampAt: lamps[near[p]]?.at ?? 0,
          poolDist: dist[p],
        });
        if (f === 1) {
          continue;
        }
        data[i] = mixChannel(data[i], br, f);
        data[i + 1] = mixChannel(data[i + 1], bgc, f);
        data[i + 2] = mixChannel(data[i + 2], bb, f);
      }
      ctx.putImageData(image, 0, 0);
      await frame();
    }
  }

  async function lights(): Promise<void> {
    const src = doc.querySelector<HTMLCanvasElement>("canvas.pk-metre-backdrop");
    if (
      stopLights ||
      doc.hidden ||
      !isMetreMode(doc) ||
      reducedMotion() ||
      !src ||
      !src.width ||
      isLowBand(doc)
    ) {
      return;
    }
    const ratio = rawDevicePixelRatio();
    const cellDev = Math.max(2, Math.round(2 * ratio));
    const cellCss = cellDev / ratio;
    const cols = Math.round(src.width / cellDev);
    const rows = Math.round(src.height / cellDev);
    const cv = doc.createElement("canvas");
    cv.className = "pk-metre-lights";
    cv.setAttribute("aria-hidden", "true");
    cv.width = cols;
    cv.height = rows;
    Object.assign(cv.style, {
      position: "fixed",
      left: src.style.left,
      top: src.style.top,
      bottom: src.style.bottom,
      width: src.style.width,
      height: src.style.height,
      zIndex: "-1",
      pointerEvents: "none",
      imageRendering: "pixelated",
    });
    const prior = src.style.opacity;
    const stop = (stopLights = () => {
      if (stopLights !== stop) {
        return;
      }
      stopLights = null;
      src.style.opacity = prior;
      cv.remove();
    });
    try {
      src.after(cv);
      const windowIlluminate = (
        win as unknown as {
          Pinkie?: { metreInteraction?: { illuminate?: MetreIlluminateFn } };
        }
      )?.Pinkie?.metreInteraction?.illuminate;
      const illuminate =
        options.illuminate ??
        (typeof windowIlluminate === "function" ? windowIlluminate : defaultIlluminate);
      await illuminate({
        src,
        cv,
        cols,
        rows,
        cellCss,
        cellDev,
        Q: QUARTER_MS,
        E8: EIGHTH_MS,
        S32: THIRTYSECOND_MS,
        frame,
        clamp,
        anchor: Number.parseFloat(src.dataset.podX ?? ""),
        active: () => stopLights === stop && isMetreMode(doc) && !reducedMotion(),
      });
    } finally {
      stop();
    }
  }

  function melody(line: HTMLElement | null | undefined, quick = false): void {
    stopMelody?.();
    if (
      !line?.isConnected ||
      doc.hidden ||
      reducedMotion() ||
      !isMetreMode(doc) ||
      typeof line.animate !== "function"
    ) {
      return;
    }
    const charElements = Array.from(line.querySelectorAll<HTMLElement>(".pk-metre-ch"));
    if (!charElements.length) {
      return;
    }
    interface MelodyChar {
      text: string;
      keywordGroup: unknown;
      element: HTMLElement;
    }
    const chars: MelodyChar[] = charElements.map((ch) => ({
      text: ch.textContent ?? "",
      keywordGroup: ch.parentElement?.classList.contains("pk-metre-kw") ? ch.parentElement : null,
      element: ch,
    }));
    const words = groupMelodyChars(chars);

    const layer = doc.createElement("div");
    layer.className = "pk-metre-fly";
    layer.setAttribute("aria-hidden", "true");
    layer.style.zIndex = "0";
    (doc.querySelector("openclaw-app") ?? doc.body).append(layer);
    line.classList.add("is-sung");
    line.style.visibility = "hidden";
    let timer: unknown = null;
    const stop = (stopMelody = () => {
      if (stopMelody !== stop) {
        return;
      }
      stopMelody = null;
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      line.style.visibility = "";
      layer.remove();
    });
    // 集中读完每个字的位置再写入，避免每个字交替触发布局。
    const metrics = new Map(
      charElements.map((ch) => {
        const cs = win.getComputedStyle(ch);
        return [
          ch,
          {
            rect: ch.getBoundingClientRect(),
            font: cs.font,
            color: cs.color,
            letterSpacing: cs.letterSpacing,
          },
        ];
      }),
    );
    const speed = melodySpeed(words.length, quick);
    let total = 0;
    words.forEach((word, i) => {
      const timing = melodyWordTiming(i, words.length, random, quick);
      total = Math.max(total, timing.settle);
      const transform = `translateY(${timing.y}px)`;
      word.forEach((ch) => {
        const measured = metrics.get(ch.element);
        if (!measured || !measured.rect.width) {
          return;
        }
        const { rect } = measured;
        const clone = doc.createElement("span");
        clone.textContent = ch.text;
        Object.assign(clone.style, {
          position: "fixed",
          left: `${rect.left}px`,
          top: `${rect.top}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
          lineHeight: `${rect.height}px`,
          font: measured.font,
          color: measured.color,
          letterSpacing: measured.letterSpacing,
          whiteSpace: "pre",
        });
        layer.append(clone);
        clone.animate(
          [
            { offset: 0, opacity: 0, transform },
            { offset: timing.appear / timing.settle, opacity: 0, transform },
            { offset: (timing.appear + 80) / timing.settle, opacity: 1, transform },
            {
              offset: timing.fall / timing.settle,
              opacity: 1,
              transform,
              easing: "cubic-bezier(.55,0,1,.45)",
            },
            {
              offset: timing.land / timing.settle,
              opacity: 1,
              transform: "translateY(2px)",
              easing: "ease-out",
            },
            { offset: 1, opacity: 1, transform: "none" },
          ],
          { duration: timing.settle * speed, fill: "both" },
        );
      });
    });
    line.style.setProperty("--metre-reveal", `${Math.round(total)}ms`);
    timer = setTimer(stop, total * speed + 24);
  }

  function lowStaff(canvas: HTMLElement | null | undefined, on: boolean): void {
    const existing =
      canvas?.parentElement?.querySelector<HTMLElement>(":scope > .pk-metre-lowstaff") ?? null;
    if (!on || !canvas) {
      existing?.remove();
      return;
    }
    const staff = existing ?? doc.createElement("div");
    if (!existing) {
      staff.className = "pk-metre-lowstaff";
      staff.setAttribute("aria-hidden", "true");
      canvas.after(staff);
    }
    staff.style.left = canvas.style.left;
    staff.style.width = canvas.style.width;
  }

  return {
    turn,
    lights,
    melody,
    lowStaff,
    finishLine: () => {
      stopMelody?.();
    },
  };
}
