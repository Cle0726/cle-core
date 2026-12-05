/* K6-22a: Study Game Signature Motifs Engine (migrated from laolao-game-sig.js).
 * 24 unique per-form Canvas2D motifs overlaid on ultimate cut-in timelines and hit points.
 * Clock is owned by the FX engine (frame(time, cine, density)); spawns no rAF loop of its own.
 */

import type {
  RgbTuple,
  SigCineRef,
  SigEnv,
  SigFormRef,
  SigInstance,
  SigMotif,
  SigMotifId,
  SigStartOptions,
  SigStateSnapshot,
  StudyGameSigEngine,
  StudyGameSigOptions,
  Vec2Tuple,
} from "./types.ts";

const TAU = Math.PI * 2;
const RELEASE_T = 0.84;
const TAIL_SECONDS = 0.7;
const WHITE: RgbTuple = [255, 255, 255];
const SPECTRUM: readonly RgbTuple[] = [
  [255, 70, 140],
  [255, 214, 90],
  [70, 230, 200],
  [110, 140, 255],
];
const CONSTELLATION_PTS: readonly Vec2Tuple[] = [
  [0, 0],
  [0.18, -0.2],
  [0.42, -0.14],
  [0.58, -0.34],
  [0.78, -0.22],
  [0.66, 0.02],
  [0.9, 0.12],
];

type PathFn = (g: CanvasRenderingContext2D) => void;

export function clamp(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, v));
}

export function seg(t: number, a: number, b: number): number {
  return clamp((t - a) / (b - a), 0, 1);
}

export function eo(t: number): number {
  return 1 - (1 - t) ** 4;
}

export function ei(t: number): number {
  return t * t * t;
}

export function win(t: number, a: number, b: number, c: number, d: number): number {
  return Math.min(seg(t, a, b), 1 - seg(t, c, d));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function mulberry(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hexToRgb(h: string | undefined | null): RgbTuple {
  const s = String(h || "#ffffff").replace("#", "");
  const normalized = s.length === 3 ? s.replace(/./g, (ch) => ch + ch) : s.slice(0, 6);
  const n = Number.parseInt(normalized, 16);
  if (Number.isNaN(n)) {
    return [255, 255, 255];
  }
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgba(c: RgbTuple, a = 1): string {
  return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a, 0, 1).toFixed(3)})`;
}

export function mixRgb(a: RgbTuple, b: RgbTuple, t: number): RgbTuple {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

export function lum(c: RgbTuple): number {
  return (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
}

export function sat(c: RgbTuple): number {
  return (Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2])) / 255;
}

export function paperToneRgb(c: RgbTuple, pal: readonly RgbTuple[]): RgbTuple {
  const vivid = pal.reduce((a, b) => (sat(b) > sat(a) ? b : a), pal[0] ?? WHITE);
  const target: RgbTuple =
    sat(vivid) < 0.12
      ? [199, 33, 102]
      : [
          vivid[0] * Math.min(1, 0.42 / Math.max(0.05, lum(vivid))),
          vivid[1] * Math.min(1, 0.42 / Math.max(0.05, lum(vivid))),
          vivid[2] * Math.min(1, 0.42 / Math.max(0.05, lum(vivid))),
        ];
  const l = lum(c);
  const w = clamp((l - 0.55) / 0.3, 0, 1) * 0.9;
  const boosted: RgbTuple = [
    clamp(l * 255 + (c[0] - l * 255) * 1.4, 0, 255) * 0.9,
    clamp(l * 255 + (c[1] - l * 255) * 1.4, 0, 255) * 0.9,
    clamp(l * 255 + (c[2] - l * 255) * 1.4, 0, 255) * 0.9,
  ];
  return mixRgb(boosted, target, w);
}

function tone(env: SigEnv, c: RgbTuple): RgbTuple {
  return env.dark ? c : paperToneRgb(c, env.pal);
}

function glow(env: SigEnv, path: PathFn, c: RgbTuple, w = 1.4, a = 1): void {
  const g = env.g;
  if (a <= 0.004) {
    return;
  }
  g.lineCap = "round";
  g.lineJoin = "round";
  if (env.dark) {
    g.globalCompositeOperation = "lighter";
    const passes: Array<[number, number, RgbTuple]> = [
      [7, 0.07, c],
      [2.8, 0.26, c],
      [1, 0.95, mixRgb(c, WHITE, 0.7)],
    ];
    for (const [k, al, cc] of passes) {
      path(g);
      g.strokeStyle = rgba(cc, a * al);
      g.lineWidth = w * k * env.k;
      g.stroke();
    }
  } else {
    g.globalCompositeOperation = "source-over";
    const t = tone(env, c);
    const passes: Array<[number, number]> = [
      [4, 0.09],
      [1, 0.92],
    ];
    for (const [k, al] of passes) {
      path(g);
      g.strokeStyle = rgba(t, a * al);
      g.lineWidth = w * k * env.k;
      g.stroke();
    }
  }
  g.globalCompositeOperation = "source-over";
}

function solid(
  env: SigEnv,
  path: PathFn,
  c: RgbTuple,
  w = 1.4,
  a = 1,
  cap: CanvasLineCap = "round",
): void {
  const g = env.g;
  if (a <= 0.004) {
    return;
  }
  g.globalCompositeOperation = "source-over";
  g.lineCap = cap;
  g.lineJoin = "round";
  path(g);
  g.strokeStyle = rgba(env.dark ? c : tone(env, c), a);
  g.lineWidth = w * env.k;
  g.stroke();
}

function fill(env: SigEnv, path: PathFn, c: string | RgbTuple, a = 1, light = false): void {
  const g = env.g;
  if (a <= 0.004) {
    return;
  }
  g.globalCompositeOperation = light && env.dark ? "lighter" : "source-over";
  path(g);
  g.fillStyle = typeof c === "string" ? c : rgba(env.dark || !light ? c : tone(env, c), a);
  g.fill();
  g.globalCompositeOperation = "source-over";
}

function bloom(env: SigEnv, x: number, y: number, r: number, c: RgbTuple, a = 1): void {
  const g = env.g;
  if (a <= 0.004 || r <= 0.5) {
    return;
  }
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  if (env.dark) {
    g.globalCompositeOperation = "lighter";
    gr.addColorStop(0, rgba(mixRgb(c, WHITE, 0.85), a));
    gr.addColorStop(0.18, rgba(c, a * 0.55));
    gr.addColorStop(1, rgba(c, 0));
  } else {
    const t = tone(env, c);
    gr.addColorStop(0, rgba(t, a * 0.55));
    gr.addColorStop(0.3, rgba(t, a * 0.22));
    gr.addColorStop(1, rgba(t, 0));
  }
  g.fillStyle = gr;
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fill();
  g.globalCompositeOperation = "source-over";
}

function glint(env: SigEnv, x: number, y: number, r: number, c: RgbTuple, a = 1, rot = 0): void {
  const g = env.g;
  if (a <= 0.004) {
    return;
  }
  const axes: Array<[number, number]> = [
    [rot, r],
    [rot + Math.PI / 2, r * 0.62],
  ];
  for (const [ang, len] of axes) {
    const dx = Math.cos(ang) * len;
    const dy = Math.sin(ang) * len;
    const gr = g.createLinearGradient(x - dx, y - dy, x + dx, y + dy);
    const cc = env.dark ? mixRgb(c, WHITE, 0.6) : tone(env, c);
    gr.addColorStop(0, rgba(cc, 0));
    gr.addColorStop(0.5, rgba(cc, a));
    gr.addColorStop(1, rgba(cc, 0));
    g.globalCompositeOperation = env.dark ? "lighter" : "source-over";
    g.strokeStyle = gr;
    g.lineWidth = 1.3 * env.k;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(x - dx, y - dy);
    g.lineTo(x + dx, y + dy);
    g.stroke();
  }
  bloom(env, x, y, r * 0.28, c, a * 0.8);
  g.globalCompositeOperation = "source-over";
}

function streak(
  env: SigEnv,
  x: number,
  y: number,
  ang: number,
  len: number,
  c: RgbTuple,
  a = 1,
  w = 1.6,
): void {
  const g = env.g;
  const dx = Math.cos(ang) * len;
  const dy = Math.sin(ang) * len;
  const gr = g.createLinearGradient(x - dx, y - dy, x, y);
  const cc = env.dark ? mixRgb(c, WHITE, 0.55) : tone(env, c);
  gr.addColorStop(0, rgba(cc, 0));
  gr.addColorStop(1, rgba(cc, a));
  g.globalCompositeOperation = env.dark ? "lighter" : "source-over";
  g.strokeStyle = gr;
  g.lineWidth = w * env.k;
  g.lineCap = "round";
  g.beginPath();
  g.moveTo(x - dx, y - dy);
  g.lineTo(x, y);
  g.stroke();
  g.globalCompositeOperation = "source-over";
}

export function partial(pts: readonly Vec2Tuple[], p: number): Vec2Tuple[] {
  if (p >= 1) {
    return pts.slice();
  }
  if (p <= 0) {
    return pts.slice(0, 1);
  }
  let total = 0;
  const d = [0];
  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1];
    const curr = pts[i];
    if (prev && curr) {
      total += Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);
    }
    d.push(total);
  }
  const want = total * p;
  const first = pts[0];
  if (!first) {
    return [];
  }
  const out: Vec2Tuple[] = [first];
  for (let i = 1; i < pts.length; i += 1) {
    const di = d[i] ?? 0;
    const prevD = d[i - 1] ?? 0;
    const curr = pts[i];
    const prev = pts[i - 1];
    if (!curr || !prev) {
      continue;
    }
    if (di <= want) {
      out.push(curr);
    } else {
      const f = (want - prevD) / Math.max(1e-6, di - prevD);
      out.push([lerp(prev[0], curr[0], f), lerp(prev[1], curr[1], f)]);
      break;
    }
  }
  return out;
}

function poly(pts: readonly Vec2Tuple[], close = false): PathFn {
  return (g) => {
    g.beginPath();
    pts.forEach((p, i) => {
      if (i > 0) {
        g.lineTo(p[0], p[1]);
      } else {
        g.moveTo(p[0], p[1]);
      }
    });
    if (close) {
      g.closePath();
    }
  };
}

function circle(x: number, y: number, r: number, a0 = 0, a1 = TAU): PathFn {
  return (g) => {
    g.beginPath();
    g.arc(x, y, Math.max(0.1, r), a0, a1);
  };
}

function ellipse(
  x: number,
  y: number,
  rx: number,
  ry: number,
  rot: number,
  a0 = 0,
  a1 = TAU,
): PathFn {
  return (g) => {
    g.beginPath();
    g.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot, a0, a1);
  };
}

function sample(n: number, fn: (s: number) => Vec2Tuple): Vec2Tuple[] {
  return Array.from({ length: n + 1 }, (_, i) => fn(i / n));
}

function scaleRgb(c: RgbTuple, factor: number): RgbTuple {
  return [c[0] * factor, c[1] * factor, c[2] * factor];
}

function ribbon(
  env: SigEnv,
  pts: readonly Vec2Tuple[],
  width: number,
  twist: (s: number) => number,
  c: RgbTuple,
  a = 1,
  back = 0.7,
): void {
  const g = env.g;
  if (a <= 0.004 || pts.length < 2) {
    return;
  }
  g.globalCompositeOperation = "source-over";
  for (let i = 1; i < pts.length; i += 1) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    if (!p0 || !p1) {
      continue;
    }
    const [x0, y0] = p0;
    const [x1, y1] = p1;
    const ang = Math.atan2(y1 - y0, x1 - x0) + Math.PI / 2;
    const tw = twist(i / (pts.length - 1));
    const cs = Math.cos(tw);
    const w = (width * env.k * Math.max(0.08, Math.abs(cs))) / 2;
    const nx = Math.cos(ang) * w;
    const ny = Math.sin(ang) * w;
    let col: RgbTuple = cs < 0 ? scaleRgb(c, back) : c;
    if (cs > 0.94) {
      col = mixRgb(col, WHITE, ((cs - 0.94) / 0.06) * 0.6);
    }
    if (!env.dark) {
      col = paperToneRgb(col, env.pal);
    }
    g.fillStyle = rgba(col, a);
    g.beginPath();
    g.moveTo(x0 - nx, y0 - ny);
    g.lineTo(x1 - nx, y1 - ny);
    g.lineTo(x1 + nx, y1 + ny);
    g.lineTo(x0 + nx, y0 + ny);
    g.closePath();
    g.fill();
  }
}

/* ───────────────────────── 24 Per-Form Motifs ───────────────────────── */

function streamer(
  env: SigEnv,
  ox: number,
  oy: number,
  ang: number,
  speed: number,
  curl: number,
  len: number,
  p: number,
  c: RgbTuple,
  w: number,
  phase: number,
): void {
  const pts = sample(26, (s) => {
    const u = s * p * len;
    return [
      ox + Math.cos(ang) * u * speed + Math.sin(u * curl + phase) * 18 * env.k,
      oy + Math.sin(ang) * u * speed + u * u * 120 + Math.cos(u * curl * 0.8 + phase) * 10 * env.k,
    ];
  });
  ribbon(env, pts, w, (s) => s * 9 + phase, c, 1);
}

function nibStroke(
  env: SigEnv,
  pts: readonly Vec2Tuple[],
  p: number,
  c: RgbTuple,
  w: number,
): void {
  const part = partial(pts, p);
  if (part.length < 2) {
    return;
  }
  for (let i = 1; i < part.length; i += 1) {
    const s = i / pts.length;
    const prev = part[i - 1];
    const curr = part[i];
    if (prev && curr) {
      solid(env, poly([prev, curr]), c, w * (1.6 - s * 1.2), 1);
    }
  }
  const head = part[0];
  if (head) {
    bloom(env, head[0], head[1], w * 2.4 * env.k, c, 0.5);
  }
}

function noteCard(
  env: SigEnv,
  x: number,
  y: number,
  s: number,
  rot: number,
  c: RgbTuple,
  a: number,
): void {
  const g = env.g;
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  g.globalAlpha = a;
  g.fillStyle = rgba(env.dark ? mixRgb(c, WHITE, 0.25) : mixRgb(c, WHITE, 0.55), 0.92);
  g.fillRect(-s / 2, -s / 2, s, s);
  g.fillStyle = rgba([0, 0, 0], 0.08);
  g.fillRect(-s / 2, s / 2 - 4, s, 4);
  g.strokeStyle = rgba(env.dark ? [255, 255, 255] : [60, 40, 60], 0.35);
  g.lineWidth = 1;
  for (let i = 1; i <= 3; i += 1) {
    g.beginPath();
    g.moveTo(-s * 0.36, -s / 2 + s * i * 0.24);
    g.lineTo(s * (0.36 - i * 0.07), -s / 2 + s * i * 0.24);
    g.stroke();
  }
  g.restore();
}

interface LatticeGraph {
  nodes: Vec2Tuple[];
  edges: Array<[number, number]>;
}

function buildLattice(
  env: SigEnv,
  n: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  salt: number,
): LatticeGraph {
  const nodes: Vec2Tuple[] = Array.from({ length: n }, (_, i) => {
    const a = env.r(salt + i) * TAU;
    const rad = Math.sqrt(env.r(salt + i + 50));
    return [cx + Math.cos(a) * rx * rad, cy + Math.sin(a) * ry * rad];
  });
  const edges: Array<[number, number]> = [];
  nodes.forEach((p, i) => {
    const near = nodes
      .map((q, j): [number, number] => [Math.hypot(p[0] - q[0], p[1] - q[1]), j])
      .filter((e) => e[1] !== i)
      .toSorted((a, b) => a[0] - b[0])
      .slice(0, 2);
    for (const [, j] of near) {
      if (i < j || !edges.some((e) => e[0] === j && e[1] === i)) {
        edges.push([i, j]);
      }
    }
  });
  return { nodes, edges };
}

function prismRing(env: SigEnv, x: number, y: number, r: number, a: number, w = 1.4): void {
  const offsets: Array<[number, number]> = [
    [-3, 0],
    [0, 0],
    [3, 0],
  ];
  offsets.forEach(([dx], i) => {
    const specColor = SPECTRUM[(i * 2) % 4] ?? WHITE;
    glow(
      env,
      circle(x + dx * env.k * (r / 200), y, r + i * 2),
      i === 1 ? env.pal[2] : specColor,
      w,
      a,
    );
  });
}

function magnifier(env: SigEnv, x: number, y: number, r: number, a: number): void {
  glow(env, circle(x, y, r), env.pal[2], 2, a);
  glow(env, circle(x, y, r - 7 * env.k), env.pal[2], 0.6, a * 0.6);
  fill(env, circle(x, y, r - 2), env.dark ? "rgba(255,248,236,.06)" : "rgba(255,255,255,.18)");
  const h0 = Math.PI * 0.25;
  glow(
    env,
    poly([
      [x + Math.cos(h0) * r, y + Math.sin(h0) * r],
      [x + Math.cos(h0) * r * 1.65, y + Math.sin(h0) * r * 1.65],
    ]),
    env.pal[1],
    4.5,
    a,
  );
  glow(env, circle(x, y, r * 0.7, Math.PI * 1.1, Math.PI * 1.45), WHITE, 1.2, a * 0.8);
}

function compass(env: SigEnv, x: number, y: number, r: number, needle: number, a: number): void {
  const c = env.pal[0];
  const d: RgbTuple = env.dark ? [240, 225, 200] : [70, 50, 40];
  glow(env, circle(x, y, r), c, 1.1, a);
  glow(env, circle(x, y, r * 0.82), c, 0.6, a * 0.6);
  for (let i = 0; i < 32; i += 1) {
    const an = (i / 32) * TAU;
    const tickLen = i % 8 ? (i % 4 ? 0.06 : 0.1) : 0.16;
    glow(
      env,
      poly([
        [x + Math.cos(an) * r, y + Math.sin(an) * r],
        [x + Math.cos(an) * r * (1 - tickLen), y + Math.sin(an) * r * (1 - tickLen)],
      ]),
      c,
      0.7,
      a,
    );
  }
  for (let i = 0; i < 8; i += 1) {
    const an = (i / 8) * TAU - Math.PI / 2;
    const armLen = i % 2 ? 0.4 : 0.7;
    solid(
      env,
      poly(
        [
          [x, y],
          [x + Math.cos(an - 0.12) * r * 0.14, y + Math.sin(an - 0.12) * r * 0.14],
          [x + Math.cos(an) * r * armLen, y + Math.sin(an) * r * armLen],
          [x + Math.cos(an + 0.12) * r * 0.14, y + Math.sin(an + 0.12) * r * 0.14],
        ],
        true,
      ),
      d,
      0.8,
      a * 0.7,
    );
  }
  const nx = Math.cos(needle - Math.PI / 2);
  const ny = Math.sin(needle - Math.PI / 2);
  fill(
    env,
    poly(
      [
        [x + nx * r * 0.74, y + ny * r * 0.74],
        [x - ny * 5 * env.k, y + nx * 5 * env.k],
        [x + ny * 5 * env.k, y - nx * 5 * env.k],
      ],
      true,
    ),
    env.pal[2],
    a,
    true,
  );
}

function wing(
  env: SigEnv,
  x: number,
  y: number,
  s: number,
  flap: number,
  c: string,
  a: number,
): void {
  const g = env.g;
  g.save();
  g.translate(x, y);
  g.scale(s, s * (1 - flap * 0.35));
  g.globalAlpha = a;
  g.fillStyle = c;
  g.beginPath();
  g.moveTo(0, 0);
  g.bezierCurveTo(60, -80, 180, -110, 300, -60);
  g.lineTo(250, -20);
  g.lineTo(270, 10);
  g.lineTo(200, 0);
  g.lineTo(215, 34);
  g.lineTo(140, 16);
  g.lineTo(140, 50);
  g.bezierCurveTo(90, 20, 40, 10, 0, 0);
  g.moveTo(0, 0);
  g.bezierCurveTo(-60, -80, -180, -110, -300, -60);
  g.lineTo(-250, -20);
  g.lineTo(-270, 10);
  g.lineTo(-200, 0);
  g.lineTo(-215, 34);
  g.lineTo(-140, 16);
  g.lineTo(-140, 50);
  g.bezierCurveTo(-90, 20, -40, 10, 0, 0);
  g.fill();
  g.restore();
}

function flame(
  env: SigEnv,
  x: number,
  y: number,
  r: number,
  a0: number,
  a1: number,
  a: number,
): void {
  const n = 28;
  for (let i = 0; i < n; i += 1) {
    const s = i / n;
    const ang = lerp(a0, a1, s);
    const jitter = Math.sin(s * 40 + env.now * 30) * 0.06;
    const c = mixRgb(env.pal[2], env.pal[1], s);
    const w = (1 - Math.abs(s - 0.6) * 1.2) * 34 * env.k;
    glow(
      env,
      circle(x, y, r * (1 + jitter), ang, ang + ((a1 - a0) / n) * 1.3),
      c,
      w / 7,
      a * (1 - s * 0.4),
    );
  }
  glow(env, circle(x, y, r, a0, a1), WHITE, 1.4, a * 0.9);
}

function crown(env: SigEnv, x: number, y: number, s: number, a: number): void {
  const raw: Vec2Tuple[] = [
    [-1, 0.5],
    [-1, -0.2],
    [-0.55, 0.12],
    [0, -0.6],
    [0.55, 0.12],
    [1, -0.2],
    [1, 0.5],
  ];
  const pts: Vec2Tuple[] = raw.map(([u, v]) => [x + u * s, y + v * s]);
  glow(env, poly(pts), env.pal[1], 1.6, a);
  glow(
    env,
    poly([
      [x - s, y + 0.5 * s + 8 * env.k],
      [x + s, y + 0.5 * s + 8 * env.k],
    ]),
    env.pal[1],
    1.2,
    a,
  );
  const tips: Vec2Tuple[] = [
    [-1, -0.2],
    [0, -0.6],
    [1, -0.2],
  ];
  for (const [u, v] of tips) {
    bloom(env, x + u * s, y + v * s, 9 * env.k, env.pal[2], a);
  }
}

function roseCurve(env: SigEnv, x: number, y: number, r: number, p: number, a: number): void {
  const pts = sample(220, (s) => {
    const th = s * TAU * 2 * p;
    const rr = r * Math.cos(2.5 * th) * (1 - s * 0.3);
    return [x + Math.cos(th) * rr, y + Math.sin(th) * rr];
  });
  glow(env, poly(pts), env.pal[1], 1, a);
}

function petal(
  env: SigEnv,
  x: number,
  y: number,
  s: number,
  rot: number,
  c: RgbTuple,
  a: number,
): void {
  const g = env.g;
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  fill(
    env,
    (gg) => {
      gg.beginPath();
      gg.ellipse(0, 0, s, s * 0.55, 0, 0, TAU);
    },
    rgba(env.dark ? c : mixRgb(c, WHITE, 0.1), a),
  );
  g.restore();
}

function shield(env: SigEnv, x: number, y: number, s: number, a: number, glare: number): void {
  const outline: [Vec2Tuple, Vec2Tuple, Vec2Tuple, Vec2Tuple, Vec2Tuple] = [
    [x - s * 0.82, y - s * 0.7],
    [x + s * 0.82, y - s * 0.7],
    [x + s * 0.82, y - s * 0.05],
    [x, y + s],
    [x - s * 0.82, y - s * 0.05],
  ];
  const path: PathFn = (gg) => {
    gg.beginPath();
    gg.moveTo(outline[0][0], outline[0][1]);
    gg.lineTo(outline[1][0], outline[1][1]);
    gg.lineTo(outline[2][0], outline[2][1]);
    gg.quadraticCurveTo(x + s * 0.7, y + s * 0.6, x, y + s);
    gg.quadraticCurveTo(x - s * 0.7, y + s * 0.6, outline[4][0], outline[4][1]);
    gg.closePath();
  };
  const g = env.g;
  g.save();
  path(g);
  g.clip();
  if (glare >= 0 && glare <= 1) {
    const gx = lerp(x - s * 1.6, x + s * 1.6, glare);
    const gr = g.createLinearGradient(gx - s * 0.3, y - s, gx + s * 0.3, y + s);
    gr.addColorStop(0, "rgba(255,255,255,0)");
    gr.addColorStop(0.5, env.dark ? "rgba(255,255,255,.55)" : "rgba(140,155,176,.35)");
    gr.addColorStop(1, "rgba(255,255,255,0)");
    g.globalCompositeOperation = env.dark ? "lighter" : "source-over";
    g.fillStyle = gr;
    g.fillRect(x - s * 2, y - s * 2, s * 4, s * 4);
  }
  g.restore();
  glow(env, path, env.pal[1], 1.5, a);
}

function blades(env: SigEnv, x: number, y: number, s: number, p: number, a: number): void {
  for (const sg of [-1, 1]) {
    const ang = -Math.PI / 2 + sg * 0.62;
    const ex = x + Math.cos(ang) * s;
    const ey = y + Math.sin(ang) * s;
    const sx = x - Math.cos(ang) * s * 0.7;
    const sy = y - Math.sin(ang) * s * 0.7;
    const q = eo(p);
    glow(
      env,
      poly([
        [sx, sy],
        [lerp(sx, ex, q), lerp(sy, ey, q)],
      ]),
      WHITE,
      1.8,
      a,
    );
    glow(
      env,
      poly([
        [sx - Math.sin(ang) * 14 * env.k, sy + Math.cos(ang) * 14 * env.k],
        [sx + Math.sin(ang) * 14 * env.k, sy - Math.cos(ang) * 14 * env.k],
      ]),
      env.pal[1],
      2,
      a * q,
    );
  }
}

function piping(
  env: SigEnv,
  x: number,
  y: number,
  r: number,
  turns: number,
  p: number,
  a: number,
  w = 13,
): void {
  const pts = sample(120, (s) => {
    const th = s * TAU * turns;
    const rr = r * (1 - s * 0.85);
    return [x + Math.cos(th) * rr, y + Math.sin(th) * rr * 0.62 - s * r * 0.5];
  });
  const part = partial(pts, p);
  const cream: RgbTuple = env.dark ? [255, 244, 224] : [250, 236, 214];
  const edge = env.pal[1];
  solid(env, poly(part), cream, w * 0.9, a * (env.dark ? 0.07 : 0.12));
  glow(env, poly(part), edge, 0.9, a * 0.75);
  for (const off of [-0.45, -0.15, 0.15, 0.45]) {
    const g = env.g;
    g.save();
    g.translate(off * w * env.k * 0.6, -off * 3);
    glow(env, poly(part), cream, 0.55, a * 0.8);
    g.restore();
  }
}

function sprinkle(env: SigEnv, x: number, y: number, rot: number, c: RgbTuple, a: number): void {
  const g = env.g;
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  solid(
    env,
    poly([
      [-4 * env.k, 0],
      [4 * env.k, 0],
    ]),
    c,
    2.6,
    a,
  );
  g.restore();
}

function helix(
  env: SigEnv,
  x: number,
  y0: number,
  y1: number,
  r: number,
  turns: number,
  phase: number,
  p: number,
  c: RgbTuple,
  w: number,
  a: number,
): void {
  const pts = sample(70, (s) => [x + Math.cos(s * TAU * turns + phase) * r, lerp(y0, y1, s * p)]);
  ribbon(env, pts, w, (s) => s * TAU * turns + phase + Math.PI / 2, c, a);
}

function astrolabe(env: SigEnv, x: number, y: number, r: number, rot: number, a: number): void {
  glow(env, circle(x, y, r), env.pal[1], 0.9, a);
  glow(env, circle(x, y, r * 0.9), env.pal[1], 0.5, a * 0.6);
  for (let i = 0; i < 72; i += 1) {
    const an = (i / 72) * TAU + rot;
    const tickLen = i % 6 ? 0.03 : 0.07;
    glow(
      env,
      poly([
        [x + Math.cos(an) * r, y + Math.sin(an) * r],
        [x + Math.cos(an) * r * (1 - tickLen), y + Math.sin(an) * r * (1 - tickLen)],
      ]),
      env.pal[1],
      0.5,
      a,
    );
  }
  glow(env, ellipse(x, y, r * 0.9, r * 0.36, rot * 0.5), env.pal[2], 0.6, a * 0.5);
}

function brushRing(env: SigEnv, x: number, y: number, r: number, p: number, a: number): void {
  const pts = sample(80, (s) => {
    const th = -Math.PI * 0.6 + s * TAU * 0.92 * p;
    return [x + Math.cos(th) * r * (1 + Math.sin(s * 7) * 0.02), y + Math.sin(th) * r * 0.9];
  });
  for (let i = 1; i < pts.length; i += 1) {
    const s = i / pts.length;
    const prev = pts[i - 1];
    const curr = pts[i];
    if (prev && curr) {
      solid(
        env,
        poly([prev, curr]),
        [196, 18, 47],
        (1 - Math.abs(s - 0.3) * 0.9) * 14,
        a * (1 - s * 0.25),
      );
    }
  }
}

function cone(
  env: SigEnv,
  x: number,
  y: number,
  tx: number,
  ty: number,
  w: number,
  c: RgbTuple,
  a: number,
): void {
  const g = env.g;
  const ang = Math.atan2(ty - y, tx - x);
  const nx = -Math.sin(ang) * w;
  const ny = Math.cos(ang) * w;
  const gr = g.createLinearGradient(x, y, tx, ty);
  const cc = env.dark ? c : paperToneRgb(c, env.pal);
  gr.addColorStop(0, rgba(env.dark ? mixRgb(cc, WHITE, 0.7) : cc, 0.5 * a));
  gr.addColorStop(1, rgba(cc, 0));
  g.globalCompositeOperation = env.dark ? "lighter" : "source-over";
  g.fillStyle = gr;
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(tx + nx, ty + ny);
  g.lineTo(tx - nx, ty - ny);
  g.closePath();
  g.fill();
  g.globalCompositeOperation = "source-over";
}

function slices(
  env: SigEnv,
  x: number,
  y: number,
  w: number,
  h: number,
  n: number,
  amp: number,
  a: number,
  salt: number,
): void {
  const g = env.g;
  g.globalCompositeOperation = env.dark ? "lighter" : "source-over";
  for (let i = 0; i < n; i += 1) {
    const r = env.r(salt + i + Math.floor(env.now * 16) * 7);
    const yy = y + (r - 0.5) * h;
    const hh = (2 + env.r(salt + i * 3) * 10) * env.k;
    const dx = (env.r(salt + i * 5 + Math.floor(env.now * 12)) - 0.5) * amp;
    g.fillStyle = rgba(env.dark ? env.pal[1] : paperToneRgb(env.pal[1], env.pal), 0.45 * a);
    g.fillRect(x - w / 2 + dx, yy, w * (0.2 + r * 0.6), hh);
    g.fillStyle = rgba(env.dark ? env.pal[2] : paperToneRgb(env.pal[2], env.pal), 0.45 * a);
    g.fillRect(x - w / 2 + dx + 6 * env.k, yy + hh * 0.5, w * (0.15 + r * 0.5), hh * 0.5);
  }
  g.globalCompositeOperation = "source-over";
}

function smokeCloud(env: SigEnv, x: number, y: number, r: number, a: number): void {
  const g = env.g;
  const c: RgbTuple = env.dark ? [200, 192, 205] : [150, 140, 155];
  for (let i = 0; i < 6; i += 1) {
    const an = env.r(i + x) * TAU;
    const d = r * 0.45;
    const px = x + Math.cos(an) * d;
    const py = y + Math.sin(an) * d;
    const gr = g.createRadialGradient(px, py, 0, px, py, r * 0.7);
    gr.addColorStop(0, rgba(c, 0.32 * a));
    gr.addColorStop(1, rgba(c, 0));
    g.fillStyle = gr;
    g.beginPath();
    g.arc(px, py, r * 0.7, 0, TAU);
    g.fill();
  }
}

function crescentCut(
  env: SigEnv,
  x: number,
  y: number,
  r: number,
  rot: number,
  a: number,
  c: RgbTuple,
): void {
  const cutPath: PathFn = (g) => {
    g.beginPath();
    g.arc(x, y, r, rot - 1.1, rot + 1.1);
    g.arc(
      x + Math.cos(rot) * r * 0.22,
      y + Math.sin(rot) * r * 0.22,
      r * 0.86,
      rot + 0.95,
      rot - 0.95,
      true,
    );
    g.closePath();
  };
  glow(env, cutPath, c, 1.1, a);
  fill(env, cutPath, c, a * 0.35, true);
}

function lanternDraw(env: SigEnv, x: number, y: number, s: number, a: number, on: number): void {
  const warm: RgbTuple = [255, 150, 60];
  bloom(env, x, y, s * (2.2 + on), warm, a * (0.5 + on * 0.5));
  fill(env, ellipse(x, y, s * 0.8, s, 0), rgba(env.dark ? [220, 60, 40] : [200, 50, 40], a * 0.85));
  for (const u of [-0.5, 0, 0.5]) {
    solid(
      env,
      ellipse(x, y, s * 0.8 * Math.abs(Math.cos(u * 1.2)), s, 0, -Math.PI / 2, Math.PI / 2),
      [255, 190, 120],
      0.7,
      a * 0.5,
    );
  }
  solid(
    env,
    poly([
      [x - s * 0.3, y - s],
      [x + s * 0.3, y - s],
    ]),
    [80, 40, 30],
    2.4,
    a,
  );
  solid(
    env,
    poly([
      [x, y + s],
      [x, y + s * 1.5],
    ]),
    [255, 190, 90],
    1,
    a,
  );
}

function wisp(
  env: SigEnv,
  x: number,
  y: number,
  h: number,
  phase: number,
  a: number,
  c: RgbTuple,
): void {
  glow(
    env,
    poly(sample(24, (s) => [x + Math.sin(s * 6 + phase) * 10 * env.k * s, y - s * h])),
    c,
    0.8,
    a,
  );
}

function crystalSnow(
  env: SigEnv,
  x: number,
  y: number,
  r: number,
  p: number,
  rot: number,
  a: number,
  c: RgbTuple,
): void {
  for (let k = 0; k < 6; k += 1) {
    const an = rot + (k * Math.PI) / 3;
    const ex = x + Math.cos(an) * r * p;
    const ey = y + Math.sin(an) * r * p;
    glow(
      env,
      poly([
        [x, y],
        [ex, ey],
      ]),
      c,
      0.9,
      a,
    );
    for (const f of [0.45, 0.7]) {
      if (p < f) {
        continue;
      }
      const bx = x + Math.cos(an) * r * f;
      const by = y + Math.sin(an) * r * f;
      const branchLen = r * (1 - f) * 0.55 * seg(p, f, 1);
      for (const sg of [-1, 1]) {
        glow(
          env,
          poly([
            [bx, by],
            [bx + Math.cos(an + sg * 0.9) * branchLen, by + Math.sin(an + sg * 0.9) * branchLen],
          ]),
          c,
          0.7,
          a,
        );
      }
    }
  }
  glow(
    env,
    poly(
      sample(6, (s) => [
        x + Math.cos(rot + s * TAU) * r * 0.16 * p,
        y + Math.sin(rot + s * TAU) * r * 0.16 * p,
      ]),
    ),
    c,
    0.7,
    a,
  );
}

function auroraCurtain(
  env: SigEnv,
  x0: number,
  x1: number,
  y: number,
  h: number,
  tVal: number,
  a: number,
  n = 3,
): void {
  const g = env.g;
  g.globalCompositeOperation = env.dark ? "lighter" : "source-over";
  const cols: [RgbTuple, RgbTuple, RgbTuple] = [env.pal[1], [120, 220, 255], env.pal[2]];
  for (let layerIdx = 0; layerIdx < n; layerIdx += 1) {
    for (let i = 0; i <= 60; i += 1) {
      const s = i / 60;
      const x = lerp(x0, x1, s);
      const wave =
        Math.sin(s * 5 + tVal * 3 + layerIdx * 1.7) * h * 0.25 +
        Math.sin(s * 13 + tVal * 5) * h * 0.05;
      const yy = y + wave + layerIdx * h * 0.2;
      const c = cols[layerIdx % 3] ?? cols[0];
      const gr = g.createLinearGradient(x, yy - h * 0.6, x, yy + h * 0.2);
      const base = env.dark ? c : paperToneRgb(c, env.pal);
      const k = (0.5 + 0.5 * Math.sin(s * 40 + layerIdx)) * a * 0.35;
      gr.addColorStop(0, rgba(base, 0));
      gr.addColorStop(0.75, rgba(base, k));
      gr.addColorStop(1, rgba(base, 0));
      g.fillStyle = gr;
      g.fillRect(x, yy - h * 0.6, (x1 - x0) / 60 + 1, h * 0.8);
    }
  }
  g.globalCompositeOperation = "source-over";
}

function mortarCap(
  env: SigEnv,
  x: number,
  y: number,
  s: number,
  rot: number,
  flip: number,
  a: number,
): void {
  const g = env.g;
  const sq = Math.max(0.15, Math.abs(Math.cos(flip)));
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  g.scale(1, sq);
  const darkCol: RgbTuple = env.dark ? [36, 34, 56] : [26, 26, 46];
  const diamond: Vec2Tuple[] = [
    [-s, 0],
    [0, -s * 0.5],
    [s, 0],
    [0, s * 0.5],
  ];
  fill(env, poly(diamond, true), rgba(darkCol, a));
  glow(env, poly(diamond, true), env.pal[1], 0.7, a * 0.7);
  g.restore();
  const tx = x + Math.cos(rot) * s * 0.2;
  const ty = y + Math.sin(rot) * s * 0.2;
  glow(
    env,
    poly([
      [tx, ty],
      [tx + Math.sin(flip) * s * 0.4, ty + s * 0.7],
    ]),
    env.pal[1],
    1.2,
    a,
  );
  bloom(env, tx + Math.sin(flip) * s * 0.4, ty + s * 0.7, 5 * env.k, env.pal[1], a);
}

function guilloche(
  env: SigEnv,
  x: number,
  y: number,
  r: number,
  p: number,
  rot: number,
  a: number,
): void {
  const gold = env.pal[0];
  glow(env, circle(x, y, r), gold, 1.6, a);
  glow(env, circle(x, y, r * 0.93), gold, 0.6, a * 0.7);
  for (let layerIdx = 0; layerIdx < 3; layerIdx += 1) {
    const k = 12 + layerIdx * 6;
    const rr = r * (0.8 - layerIdx * 0.17);
    const amp = r * 0.07;
    const pts = sample(240, (s) => {
      const th = s * TAU * p + rot;
      const q = rr + Math.sin(th * k) * amp;
      return [x + Math.cos(th) * q, y + Math.sin(th) * q];
    });
    glow(env, poly(pts), layerIdx === 1 ? env.pal[1] : gold, 0.55, a);
  }
  for (let i = 0; i < 60; i += 1) {
    const an = (i / 60) * TAU + rot;
    if (i / 60 > p) {
      break;
    }
    glow(
      env,
      poly([
        [x + Math.cos(an) * r * 0.93, y + Math.sin(an) * r * 0.93],
        [x + Math.cos(an) * r, y + Math.sin(an) * r],
      ]),
      gold,
      0.6,
      a,
    );
  }
}

function goldLeaf(
  env: SigEnv,
  x: number,
  y: number,
  s: number,
  flip: number,
  c: RgbTuple,
  a: number,
): void {
  const w = Math.max(0.12, Math.abs(Math.cos(flip)));
  const cs = Math.cos(flip);
  const col = cs > 0.9 ? mixRgb(c, WHITE, 0.5) : cs < 0 ? scaleRgb(c, 0.7) : c;
  fill(env, ellipse(x, y, s * w, s * 0.7, flip * 0.3), rgba(col, a));
}

export const SIG_MOTIFS: Readonly<Record<SigMotifId, SigMotif>> = {
  party: {
    ult(env, T) {
      const { W, H, pal } = env;
      const volleys: Array<[number, number]> = [
        [0, 0.04],
        [1, RELEASE_T - 0.02],
      ];
      for (const [vol, t0] of volleys) {
        const p = eo(seg(T, t0, t0 + 0.32));
        const a = 1 - seg(T, t0 + 0.5, t0 + 0.7 > 1 ? 1 : t0 + 0.7);
        if (p <= 0 || a <= 0) {
          continue;
        }
        for (let side = 0; side < 2; side += 1) {
          for (let i = 0; i < 7; i += 1) {
            const rv = env.r(vol * 100 + side * 10 + i);
            const ox = side ? W * 0.97 : W * 0.03;
            const oy = H * 0.98;
            const base = side ? -Math.PI * 0.72 : -Math.PI * 0.28;
            env.g.globalAlpha = a;
            streamer(
              env,
              ox,
              oy,
              base + (rv - 0.5) * 0.6,
              H * (0.9 + rv * 0.7),
              6 + rv * 6,
              1,
              p,
              pal[i % 3] ?? pal[0],
              7 + rv * 5,
              rv * 6,
            );
            env.g.globalAlpha = 1;
          }
        }
        bloom(
          env,
          W * 0.03,
          H * 0.98,
          H * 0.18 * (1 - seg(T, t0, t0 + 0.12)),
          pal[2],
          1 - seg(T, t0, t0 + 0.14),
        );
        bloom(
          env,
          W * 0.97,
          H * 0.98,
          H * 0.18 * (1 - seg(T, t0, t0 + 0.12)),
          pal[2],
          1 - seg(T, t0, t0 + 0.14),
        );
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const p = eo(seg(t, 0, 0.55));
      const a = 1 - seg(t, 0.55, 1);
      env.g.globalAlpha = a;
      const count = env.crit ? 9 : 6;
      for (let i = 0; i < count; i += 1) {
        const rv = env.r(i);
        streamer(
          env,
          x,
          y,
          -Math.PI / 2 + (i / 5 - 0.5) * 2.4,
          260 * env.k,
          9,
          0.9,
          p,
          pal[i % 3] ?? pal[0],
          5,
          rv * 6,
        );
      }
      env.g.globalAlpha = 1;
      glow(env, circle(x, y, 70 * env.k * eo(seg(t, 0, 0.4))), pal[2], 1.1, 1 - seg(t, 0, 0.45));
    },
  },

  pen: {
    ult(env, T) {
      const { W, H, cx, cy, pal } = env;
      const ink = env.dark ? mixRgb(pal[0], WHITE, 0.4) : pal[1];
      const line = sample(40, (s) => [
        lerp(W * 0.06, W * 0.94, s),
        cy + H * 0.24 + Math.sin(s * 5) * 4 + s * -14,
      ]);
      nibStroke(env, line, eo(seg(T, 0.06, 0.34)), ink, 3.2);
      const tick: [Vec2Tuple, Vec2Tuple, Vec2Tuple] = [
        [cx + H * 0.5, cy - H * 0.02],
        [cx + H * 0.58, cy + H * 0.08],
        [cx + H * 0.8, cy - H * 0.2],
      ];
      nibStroke(env, tick, eo(seg(T, RELEASE_T - 0.02, RELEASE_T + 0.08)), pal[2], 5);
      for (let i = 0; i < 3; i += 1) {
        const p = eo(seg(T, 0.12 + i * 0.06, 0.42 + i * 0.06));
        noteCard(
          env,
          lerp(W + 80, W * (0.8 - i * 0.07), p),
          H * (0.18 + i * 0.2),
          70 * env.k,
          (i - 1) * 0.14 + (1 - p) * 0.6,
          pal[i % 3] ?? pal[0],
          p * (1 - seg(T, 0.9, 1)),
        );
      }
      if (T > RELEASE_T) {
        for (let i = 0; i < 8; i += 1) {
          const ang = env.r(i) * TAU;
          const dist = 60 * eo(seg(T, RELEASE_T, 1));
          streak(
            env,
            tick[2][0] + Math.cos(ang) * dist,
            tick[2][1] + Math.sin(ang) * dist,
            ang,
            24,
            pal[2],
            1 - seg(T, RELEASE_T, 1),
          );
        }
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const ink = env.dark ? mixRgb(pal[0], WHITE, 0.4) : pal[1];
      const a = 1 - seg(t, 0.6, 1);
      env.g.globalAlpha = a;
      nibStroke(
        env,
        sample(16, (s) => [x - 80 * env.k + s * 160 * env.k, y + 40 * env.k + Math.sin(s * 4) * 2]),
        eo(seg(t, 0, 0.35)),
        ink,
        2.6,
      );
      nibStroke(
        env,
        [
          [x - 16 * env.k, y],
          [x - 2 * env.k, y + 14 * env.k],
          [x + 26 * env.k, y - 20 * env.k],
        ],
        eo(seg(t, 0.2, 0.45)),
        pal[2],
        3.6,
      );
      env.g.globalAlpha = 1;
      if (env.crit) {
        noteCard(
          env,
          x + 70 * env.k,
          y - 50 * env.k,
          46 * env.k,
          0.2,
          pal[0],
          eo(seg(t, 0.1, 0.3)) * a,
        );
      }
    },
  },

  blueprint: {
    ult(env, T) {
      const { W, H, cy, pal } = env;
      const c = env.dark ? mixRgb(pal[1], WHITE, 0.45) : pal[1];
      const sweepPos = eo(seg(T, 0.02, 0.3)) * W;
      const a = 0.35 * (1 - seg(T, 0.92, 1));
      const step = 34 * env.k;
      for (let gx = 0; gx < sweepPos; gx += step) {
        glow(
          env,
          poly([
            [gx, 0],
            [gx, H],
          ]),
          c,
          0.45,
          a * (gx % (step * 4) < 1 ? 1.8 : 1),
        );
      }
      for (let gy = 0; gy < H; gy += step) {
        glow(
          env,
          poly([
            [0, gy],
            [sweepPos, gy],
          ]),
          c,
          0.45,
          a * (Math.round(gy / step) % 4 ? 1 : 1.8),
        );
      }
      glow(
        env,
        poly([
          [sweepPos, 0],
          [sweepPos, H],
        ]),
        pal[2],
        1.4,
        T < 0.32 ? 1 : 0,
      );
      const d = eo(seg(T, 0.22, 0.4));
      const y0 = cy - H * 0.28;
      const x0 = W * 0.1;
      const x1 = lerp(x0, W * 0.9, d);
      glow(
        env,
        poly([
          [x0, y0],
          [x1, y0],
        ]),
        pal[2],
        1,
        0.9 * (1 - seg(T, 0.92, 1)),
      );
      for (const xx of [x0, x1]) {
        glow(
          env,
          poly([
            [xx, y0 - 9],
            [xx, y0 + 9],
          ]),
          pal[2],
          1,
          0.9 * d * (1 - seg(T, 0.92, 1)),
        );
      }
      const ty = cy + H * 0.3;
      const tl = eo(seg(T, RELEASE_T - 0.1, RELEASE_T + 0.02));
      glow(
        env,
        poly([
          [W * 0.12, ty],
          [lerp(W * 0.12, W * 0.88, tl), ty],
        ]),
        c,
        1.1,
        1 - seg(T, 0.94, 1),
      );
      for (let i = 0; i < 5; i += 1) {
        const fx = lerp(W * 0.16, W * 0.84, i / 4);
        const p = eo(seg(T, RELEASE_T - 0.04 + i * 0.025, RELEASE_T + 0.06 + i * 0.025));
        const aa = 1 - seg(T, 0.95, 1);
        if (p <= 0) {
          continue;
        }
        glow(
          env,
          poly([
            [fx, ty],
            [fx, ty - 54 * env.k * p],
          ]),
          c,
          1,
          aa,
        );
        fill(
          env,
          poly(
            [
              [fx, ty - 54 * env.k * p],
              [fx + 26 * env.k * p, ty - 46 * env.k * p],
              [fx, ty - 38 * env.k * p],
            ],
            true,
          ),
          i === 4 ? pal[2] : pal[0],
          aa * 0.95,
          true,
        );
        bloom(
          env,
          fx,
          ty,
          16 * env.k,
          pal[2],
          aa * (1 - seg(T, RELEASE_T + i * 0.025, RELEASE_T + 0.1 + i * 0.025)),
        );
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const c = env.dark ? mixRgb(pal[1], WHITE, 0.5) : pal[1];
      const p = eo(seg(t, 0, 0.3));
      const a = 1 - seg(t, 0.55, 1);
      const s = lerp(110, 54, p) * env.k;
      const corners: Vec2Tuple[] = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
      for (const [sx, sy] of corners) {
        glow(
          env,
          poly([
            [x + sx * s, y + sy * (s - 18 * env.k)],
            [x + sx * s, y + sy * s],
            [x + sx * (s - 18 * env.k), y + sy * s],
          ]),
          pal[2],
          1.3,
          a,
        );
      }
      for (let i = -2; i <= 2; i += 1) {
        glow(
          env,
          poly([
            [x + i * 20 * env.k, y - s * 0.8],
            [x + i * 20 * env.k, y + s * 0.8],
          ]),
          c,
          0.5,
          a * 0.5 * p,
        );
        glow(
          env,
          poly([
            [x - s * 0.8, y + i * 20 * env.k],
            [x + s * 0.8, y + i * 20 * env.k],
          ]),
          c,
          0.5,
          a * 0.5 * p,
        );
      }
      bloom(env, x, y, 26 * env.k, pal[2], 1 - seg(t, 0.2, 0.6));
    },
  },

  lattice: {
    ult(env, T) {
      const { W, H, cx, cy, pal } = env;
      const graph = env.memo("lat", () =>
        buildLattice(env, 22, W / 2, H / 2, W * 0.48, H * 0.44, 7),
      );
      const fade = 1 - seg(T, 0.92, 1);
      graph.edges.forEach(([i, j], k) => {
        const p = eo(seg(T, 0.04 + k * 0.012, 0.2 + k * 0.012));
        if (p <= 0) {
          return;
        }
        const aPt = graph.nodes[i];
        const bPt = graph.nodes[j];
        if (!aPt || !bPt) {
          return;
        }
        glow(
          env,
          poly([aPt, [lerp(aPt[0], bPt[0], p), lerp(aPt[1], bPt[1], p)]]),
          pal[1],
          0.8,
          fade *
            (0.55 +
              0.45 * seg(T, RELEASE_T, RELEASE_T + 0.03) * (1 - seg(T, RELEASE_T + 0.03, 0.95))),
        );
        const q = (T * 2.2 + k * 0.37) % 1;
        if (T > 0.3 && T < 0.9) {
          bloom(env, lerp(aPt[0], bPt[0], q), lerp(aPt[1], bPt[1], q), 7 * env.k, pal[2], 0.8);
        }
      });
      graph.nodes.forEach((p, i) => {
        const on = seg(T, 0.04 + i * 0.01, 0.1 + i * 0.01);
        glow(env, circle(p[0], p[1], 3.2 * env.k), pal[2], 1, on * fade);
        if (T > RELEASE_T) {
          bloom(env, p[0], p[1], 30 * env.k, pal[2], 1 - seg(T, RELEASE_T, 0.96));
        }
      });
      const f = seg(T, RELEASE_T, RELEASE_T + 0.02) * (1 - seg(T, RELEASE_T + 0.02, 0.98));
      glow(
        env,
        poly([
          [cx - H * 0.3, 0],
          [cx - H * 0.3, H],
        ]),
        pal[2],
        2,
        f,
      );
      glint(env, cx - H * 0.3, cy, H * 0.35, pal[2], f);
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const graph = env.memo("lat", () => buildLattice(env, 7, x, y, 90 * env.k, 80 * env.k, 3));
      const a = 1 - seg(t, 0.6, 1);
      graph.edges.forEach(([i, j], k) => {
        const p = eo(seg(t, k * 0.03, 0.3 + k * 0.03));
        const aPt = graph.nodes[i];
        const bPt = graph.nodes[j];
        if (aPt && bPt) {
          glow(
            env,
            poly([aPt, [lerp(aPt[0], bPt[0], p), lerp(aPt[1], bPt[1], p)]]),
            pal[1],
            0.8,
            a,
          );
        }
      });
      graph.nodes.forEach((p) => {
        glow(env, circle(p[0], p[1], 2.6 * env.k), pal[2], 1, a);
      });
      glint(env, x, y, 70 * env.k * eo(seg(t, 0.1, 0.4)), pal[2], 1 - seg(t, 0.25, 0.7));
    },
  },

  prism: {
    ult(env, T) {
      const { H, cx, cy } = env;
      for (let i = 0; i < 4; i += 1) {
        const p = seg(T, 0.03 + i * 0.08, 0.5 + i * 0.08);
        if (p > 0 && p < 1) {
          prismRing(env, cx, cy, H * 1.1 * eo(p), (1 - p) * 0.9);
        }
      }
      const r = seg(T, RELEASE_T, 1);
      if (r > 0) {
        prismRing(env, cx, cy, H * 1.5 * eo(r), 1 - r, 3);
      }
      const f = seg(T, RELEASE_T - 0.04, RELEASE_T + 0.04) * (1 - seg(T, RELEASE_T + 0.05, 0.98));
      const px = cx + H * 0.55;
      const py = cy - H * 0.05;
      glow(
        env,
        poly(
          [
            [px, py - 40 * env.k],
            [px + 40 * env.k, py + 30 * env.k],
            [px - 40 * env.k, py + 30 * env.k],
          ],
          true,
        ),
        WHITE,
        1.2,
        f,
      );
      glow(
        env,
        poly([
          [0, py + 10],
          [px - 20 * env.k, py + 6],
        ]),
        WHITE,
        1.6,
        f,
      );
      SPECTRUM.forEach((c, i) => {
        glow(
          env,
          poly([
            [px + 22 * env.k, py + 8],
            [env.W, py - H * 0.2 + i * H * 0.1],
          ]),
          c,
          1.5,
          f,
        );
      });
    },
    hit(env, t) {
      const { x, y } = env;
      const p = eo(seg(t, 0, 0.7));
      prismRing(env, x, y, 120 * env.k * p, 1 - seg(t, 0.2, 1));
      if (env.crit) {
        prismRing(env, x, y, 70 * env.k * p, 1 - seg(t, 0.1, 0.8), 2);
      }
      SPECTRUM.forEach((c, i) => {
        const ang = -0.5 + i * 0.33;
        streak(
          env,
          x + Math.cos(ang) * 130 * env.k * p,
          y + Math.sin(ang) * 130 * env.k * p,
          ang,
          50 * env.k,
          c,
          1 - seg(t, 0.3, 0.9),
        );
      });
    },
  },

  lens: {
    ult(env, T) {
      const { W, H, pal } = env;
      const red: RgbTuple = [200, 40, 60];
      const pins = env.memo("pins", () =>
        Array.from(
          { length: 6 },
          (_, i): Vec2Tuple => [W * (0.1 + 0.8 * env.r(i + 9)), H * (0.14 + 0.72 * env.r(i + 19))],
        ),
      );
      const sx = lerp(
        -H * 0.2,
        W + H * 0.2,
        ei(seg(T, 0.05, 0.8)) * 0.5 + eo(seg(T, 0.05, 0.8)) * 0.5,
      );
      const sy = H * 0.4 + Math.sin(T * 6) * H * 0.06;
      if (T < RELEASE_T) {
        magnifier(env, sx, sy, H * 0.14, 1 - seg(T, 0.74, 0.82));
      }
      const fade = 1 - seg(T, 0.94, 1);
      const conv = eo(seg(T, RELEASE_T, RELEASE_T + 0.1));
      const midX = W * 0.5;
      const midY = H * 0.5;
      const pts: Vec2Tuple[] = pins.map((p) => [
        lerp(p[0], midX, conv * 0.85),
        lerp(p[1], midY, conv * 0.85),
      ]);
      pts.forEach((p, i) => {
        const on = seg(T, 0.1 + i * 0.08, 0.14 + i * 0.08);
        if (on <= 0) {
          return;
        }
        const prev = i > 0 ? pts[i - 1] : undefined;
        if (prev) {
          const d = eo(seg(T, 0.1 + i * 0.08, 0.2 + i * 0.08));
          solid(
            env,
            poly([
              prev,
              [lerp(prev[0], p[0], d), lerp(prev[1], p[1], d) + Math.sin(d * Math.PI) * 14],
            ]),
            red,
            1.4,
            0.9 * fade,
          );
        }
        fill(env, circle(p[0], p[1], 5 * env.k), rgba(red, fade));
        bloom(
          env,
          p[0],
          p[1],
          22 * env.k,
          pal[2],
          on * (1 - seg(T, 0.1 + i * 0.08, 0.3 + i * 0.08)) +
            (T > RELEASE_T ? 1 - seg(T, RELEASE_T, 0.95) : 0),
        );
      });
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const p = eo(seg(t, 0, 0.35));
      const a = 1 - seg(t, 0.55, 1);
      const red: RgbTuple = [200, 40, 60];
      magnifier(env, x, y, lerp(140, 58, p) * env.k, a);
      for (let i = 0; i < 4; i += 1) {
        const ang = (i * Math.PI) / 2;
        glow(
          env,
          poly([
            [x + Math.cos(ang) * 70 * env.k, y + Math.sin(ang) * 70 * env.k],
            [x + Math.cos(ang) * 86 * env.k, y + Math.sin(ang) * 86 * env.k],
          ]),
          pal[2],
          1,
          a * p,
        );
      }
      const pins: Vec2Tuple[] = [
        [x - 120 * env.k, y - 40 * env.k],
        [x + 130 * env.k, y + 30 * env.k],
      ];
      const d = eo(seg(t, 0.15, 0.5));
      for (const q of pins) {
        solid(
          env,
          poly([
            [x, y],
            [lerp(x, q[0], d), lerp(y, q[1], d)],
          ]),
          red,
          1.2,
          a * 0.9,
        );
        fill(env, circle(q[0], q[1], 4 * env.k), rgba(red, a * d));
      }
    },
  },

  chart: {
    ult(env, T) {
      const { W, H, pal } = env;
      const ink: RgbTuple = env.dark ? [236, 214, 178] : [74, 50, 36];
      const fade = 1 - seg(T, 0.93, 1);
      const route = env.memo("route", () =>
        sample(60, (s) => [
          lerp(W * 0.05, W * 0.82, s),
          H * (0.8 - 0.5 * s) + Math.sin(s * 9) * H * 0.07,
        ]),
      );
      const part = partial(route, eo(seg(T, 0.05, 0.62)));
      const g = env.g;
      g.setLineDash([10 * env.k, 9 * env.k]);
      solid(env, poly(part), ink, 2.2, 0.9 * fade);
      g.setLineDash([]);
      const end = route[route.length - 1];
      const crossP = eo(seg(T, 0.6, 0.7));
      if (end && crossP > 0) {
        const s = 22 * env.k;
        solid(
          env,
          poly([
            [end[0] - s, end[1] - s],
            [end[0] - s + 2 * s * crossP, end[1] - s + 2 * s * crossP],
          ]),
          pal[2],
          4,
          fade,
        );
        const crossQ = seg(T, 0.66, 0.74);
        solid(
          env,
          poly([
            [end[0] + s, end[1] - s],
            [end[0] + s - 2 * s * crossQ, end[1] - s + 2 * s * crossQ],
          ]),
          pal[2],
          4,
          fade,
        );
      }
      const swing = Math.sin(T * 28) * 1.4 * (1 - eo(seg(T, 0.1, 0.7))) + 0.6;
      compass(env, W * 0.86, H * 0.22, H * 0.13, swing, eo(seg(T, 0.04, 0.2)) * fade);
      if (end && T > RELEASE_T) {
        bloom(env, end[0], end[1], H * 0.2, pal[0], 1 - seg(T, RELEASE_T, 0.98));
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const s = 20 * env.k;
      const a = 1 - seg(t, 0.55, 1);
      const p = seg(t, 0, 0.2);
      const q = seg(t, 0.12, 0.32);
      solid(
        env,
        poly([
          [x - s, y - s],
          [x - s + 2 * s * p, y - s + 2 * s * p],
        ]),
        pal[2],
        4,
        a,
      );
      solid(
        env,
        poly([
          [x + s, y - s],
          [x + s - 2 * s * q, y - s + 2 * s * q],
        ]),
        pal[2],
        4,
        a,
      );
      env.g.setLineDash([7 * env.k, 7 * env.k]);
      glow(
        env,
        circle(
          x,
          y,
          70 * env.k,
          -Math.PI * 0.9,
          -Math.PI * 0.9 + Math.PI * 1.4 * eo(seg(t, 0, 0.45)),
        ),
        pal[0],
        1.2,
        a,
      );
      env.g.setLineDash([]);
      if (env.crit) {
        compass(env, x, y, 64 * env.k, Math.sin(t * 30) * (1 - t), a * 0.8);
      }
    },
  },

  orbit: {
    ult(env, T) {
      const { W, H, cx, cy, pal } = env;
      const fade = 1 - seg(T, 0.93, 1);
      const rings: Array<[number, number, number]> = [
        [0.62, 0.2, -0.22],
        [0.48, 0.14, 0.34],
        [0.8, 0.26, 0.05],
      ];
      rings.forEach(([rx, ry, rot], i) => {
        const p = eo(seg(T, 0.03 + i * 0.07, 0.32 + i * 0.07));
        const ox = cx + H * 0.2;
        const oy = cy;
        glow(
          env,
          ellipse(ox, oy, H * rx, H * ry, rot, 0, TAU * p),
          i === 1 ? pal[2] : pal[0],
          0.9,
          0.8 * fade,
        );
        if (p >= 1) {
          const ang = T * (5 + i * 2) + i;
          const ux = Math.cos(ang) * H * rx;
          const uy = Math.sin(ang) * H * ry;
          const px = ox + ux * Math.cos(rot) - uy * Math.sin(rot);
          const py = oy + ux * Math.sin(rot) + uy * Math.cos(rot);
          bloom(env, px, py, 14 * env.k, pal[2], fade);
          glint(env, px, py, 18 * env.k, pal[2], 0.8 * fade);
          glow(env, ellipse(ox, oy, H * rx, H * ry, rot, ang - 0.5, ang), pal[2], 1.6, 0.7 * fade);
        }
      });
      const b = seg(T, RELEASE_T - 0.02, RELEASE_T + 0.1);
      if (b > 0 && b < 1) {
        const bx = lerp(-W * 0.2, W * 1.2, eo(b));
        const by = cy + H * 0.32 - b * H * 0.5;
        const angle = -Math.atan2(H * 0.5, W * 1.4);
        streak(env, bx, by, angle, W * 0.45, pal[2], 1, 6);
        streak(env, bx, by, angle, W * 0.3, WHITE, 1, 2.2);
        bloom(env, bx, by, 40 * env.k, pal[2], 1);
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const p = eo(seg(t, 0, 0.4));
      const a = 1 - seg(t, 0.6, 1);
      const rx = 92 * env.k;
      const ry = 30 * env.k;
      const rot = -0.3;
      glow(env, ellipse(x, y, rx, ry, rot, 0, TAU * p), pal[0], 1, a);
      const ang = t * 14;
      const ux = Math.cos(ang) * rx;
      const uy = Math.sin(ang) * ry;
      bloom(
        env,
        x + ux * Math.cos(rot) - uy * Math.sin(rot),
        y + ux * Math.sin(rot) + uy * Math.cos(rot),
        12 * env.k,
        pal[2],
        a,
      );
      glow(
        env,
        circle(x, y, 40 * env.k + 90 * env.k * eo(seg(t, 0.1, 0.7))),
        pal[2],
        1,
        1 - seg(t, 0.1, 0.7),
      );
    },
  },

  dragon: {
    ult(env, T) {
      const { W, H, cx, cy, pal } = env;
      const p = seg(T, 0.06, 0.6);
      if (p > 0 && p < 1) {
        wing(
          env,
          lerp(W * 1.3, -W * 0.3, p),
          H * 0.3 + Math.sin(p * Math.PI) * -H * 0.1,
          H / 520,
          Math.abs(Math.sin(p * 9)),
          env.dark ? "rgba(10,4,8,.55)" : "rgba(60,20,30,.18)",
          Math.sin(p * Math.PI),
        );
      }
      const f = seg(T, RELEASE_T - 0.03, RELEASE_T + 0.1);
      const fade = 1 - seg(T, RELEASE_T + 0.06, 0.98);
      if (f > 0) {
        flame(
          env,
          cx - H * 0.9,
          cy + H * 0.9,
          H * 1.35,
          -Math.PI * 0.5,
          lerp(-Math.PI * 0.5, -Math.PI * 0.02, eo(f)),
          fade,
        );
      }
      if (T > RELEASE_T) {
        const u = seg(T, RELEASE_T, 1);
        for (let i = 0; i < 18; i += 1) {
          const rv = env.r(i);
          bloom(
            env,
            W * rv,
            H * (1 - u * (0.4 + env.r(i + 40) * 0.5)),
            4 * env.k,
            pal[2],
            (1 - u) * 0.9,
          );
        }
      }
    },
    hit(env, t) {
      const { x, y } = env;
      const p = eo(seg(t, 0, 0.35));
      const a = 1 - seg(t, 0.4, 1);
      flame(
        env,
        x - 110 * env.k,
        y + 90 * env.k,
        150 * env.k,
        -Math.PI * 0.55,
        lerp(-Math.PI * 0.55, -Math.PI * 0.02, p),
        a,
      );
    },
  },

  carpet: {
    ult(env, T) {
      const { W, H, cx, cy, pal } = env;
      const p = eo(seg(T, 0.04, 0.4));
      const fade = 1 - seg(T, 0.93, 1);
      const red = pal[0];
      const gold = pal[1];
      const bx = W / 2;
      const top = lerp(H, H * 0.52, p);
      const wb = W * 0.2;
      const wt = W * 0.045;
      const g = env.g;
      const gr = g.createLinearGradient(0, H, 0, top);
      const base = env.dark ? red : paperToneRgb(red, pal);
      gr.addColorStop(0, rgba(base, (env.dark ? 0.34 : 0.2) * fade));
      gr.addColorStop(0.7, rgba(base, (env.dark ? 0.14 : 0.08) * fade));
      gr.addColorStop(1, rgba(base, 0));
      g.globalCompositeOperation = "source-over";
      g.fillStyle = gr;
      poly(
        [
          [bx - wb, H],
          [bx - lerp(wb, wt, p), top],
          [bx + lerp(wb, wt, p), top],
          [bx + wb, H],
        ],
        true,
      )(g);
      g.fill();
      for (let i = 1; i < 6; i += 1) {
        const yy = lerp(H, top, (i / 6) ** 1.6);
        const hw = lerp(wb, lerp(wb, wt, p), (H - yy) / Math.max(1, H - top)) * 0.9;
        glow(
          env,
          poly([
            [bx - hw, yy],
            [bx + hw, yy],
          ]),
          gold,
          0.5,
          fade * 0.45 * (1 - i / 7),
        );
      }
      for (const sgn of [-1, 1]) {
        glow(
          env,
          poly([
            [bx + sgn * wb * 0.94, H],
            [bx + sgn * lerp(wb, wt, p) * 0.94, top],
          ]),
          gold,
          1.2,
          fade,
        );
      }
      const c = eo(seg(T, RELEASE_T - 0.04, RELEASE_T + 0.06));
      if (c > 0) {
        crown(env, cx - H * 0.02, cy - H * 0.38, H * 0.07 * (1.3 - 0.3 * c), c * fade);
        const pillar = 1 - seg(T, RELEASE_T + 0.02, 0.98);
        glow(
          env,
          poly([
            [cx - H * 0.02, 0],
            [cx - H * 0.02, H],
          ]),
          gold,
          3,
          pillar * 0.7,
        );
        bloom(env, cx - H * 0.02, cy - H * 0.38, H * 0.3, gold, pillar * 0.6);
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const p = eo(seg(t, 0, 0.35));
      const a = 1 - seg(t, 0.55, 1);
      crown(env, x, y - 70 * env.k * p, 26 * env.k, a);
      for (const sgn of [-1, 1]) {
        glow(
          env,
          poly([
            [x + sgn * 20 * env.k, y + 30 * env.k],
            [x + sgn * 150 * env.k * p, y + 30 * env.k],
          ]),
          pal[1],
          1.2,
          a,
        );
      }
    },
  },

  rose: {
    ult(env, T) {
      const { W, H, cx, cy, pal } = env;
      const fade = 1 - seg(T, 0.93, 1);
      for (let i = 0; i < 3; i += 1) {
        const p = seg(T, 0.03 + i * 0.08, 0.7 + i * 0.08);
        const off = lerp(-W * 0.4, W * 0.4, eo(p));
        const pts = sample(30, (s) => [
          s * W,
          H * (0.2 + i * 0.28) + Math.sin(s * 5 + T * 4 + i) * H * 0.05,
        ]);
        env.g.save();
        env.g.translate(off * 0.3, 0);
        env.g.globalAlpha = Math.sin(p * Math.PI) * 0.5;
        solid(env, poly(pts), mixRgb(pal[0], WHITE, 0.4), 44, 0.16);
        env.g.restore();
        env.g.globalAlpha = 1;
      }
      for (let i = 0; i < 30; i += 1) {
        const rv = env.r(i);
        const u = seg(T, 0.05 + rv * 0.2, 0.95);
        const th = rv * TAU + u * 5;
        const rr = lerp(H * 0.05, H * 0.7, u);
        if (u > 0 && u < 1) {
          petal(
            env,
            cx + Math.cos(th) * rr * 1.4,
            cy + Math.sin(th) * rr * 0.8,
            9 * env.k,
            th * 2,
            pal[i % 2] ?? pal[0],
            (1 - u) * 0.9,
          );
        }
      }
      const b = eo(seg(T, RELEASE_T - 0.05, RELEASE_T + 0.1));
      if (b > 0) {
        roseCurve(env, cx + H * 0.42, cy - H * 0.1, H * 0.2 * b, b, fade);
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const a = 1 - seg(t, 0.55, 1);
      roseCurve(env, x, y, 54 * env.k, eo(seg(t, 0, 0.45)), a);
      for (let i = 0; i < 6; i += 1) {
        const u = eo(seg(t, 0, 0.8));
        const th = (i / 6) * TAU + u * 2.5;
        petal(
          env,
          x + Math.cos(th) * 100 * env.k * u,
          y + Math.sin(th) * 100 * env.k * u,
          8 * env.k,
          th,
          pal[i % 2] ?? pal[0],
          a,
        );
      }
    },
  },

  aegis: {
    ult(env, T) {
      const { H, cx, cy, pal } = env;
      const fade = 1 - seg(T, 0.93, 1);
      const sx = cx + H * 0.5;
      const sy = cy - H * 0.04;
      shield(
        env,
        sx,
        sy,
        H * 0.2 * (1.08 - 0.08 * eo(seg(T, 0.05, 0.3))),
        eo(seg(T, 0.05, 0.25)) * fade,
        seg(T, 0.3, 0.62),
      );
      const b = seg(T, RELEASE_T - 0.04, RELEASE_T + 0.03);
      if (b > 0) {
        blades(env, sx, sy + H * 0.02, H * 0.36, b, fade);
      }
      if (T > RELEASE_T) {
        const u = eo(seg(T, RELEASE_T, 0.98));
        for (let i = 0; i < 16; i += 1) {
          const an = env.r(i) * TAU;
          streak(
            env,
            sx + Math.cos(an) * u * H * 0.3,
            sy + Math.sin(an) * u * H * 0.3,
            an,
            30 * env.k,
            i % 2 ? pal[2] : WHITE,
            1 - u,
          );
        }
        bloom(env, sx, sy, H * 0.2, pal[2], 1 - seg(T, RELEASE_T, 0.95));
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const a = 1 - seg(t, 0.5, 1);
      shield(env, x, y, 44 * env.k, a * 0.5, seg(t, 0, 0.5));
      blades(env, x, y, 90 * env.k, seg(t, 0, 0.22), a);
      for (let i = 0; i < 10; i += 1) {
        const an = env.r(i) * TAU;
        const u = eo(seg(t, 0.15, 0.8));
        streak(
          env,
          x + Math.cos(an) * u * 90 * env.k,
          y + Math.sin(an) * u * 90 * env.k + u * u * 30,
          an,
          16 * env.k,
          pal[2],
          1 - u,
        );
      }
    },
  },

  piping: {
    ult(env, T) {
      const { W, H, cx, cy, pal } = env;
      const fade = 1 - seg(T, 0.93, 1);
      piping(env, W * 0.14, H * 0.9, H * 0.3, 3, eo(seg(T, 0.05, 0.5)), fade);
      piping(env, W * 0.86, H * 0.9, H * 0.26, 2.6, eo(seg(T, 0.12, 0.55)), fade);
      for (let i = 0; i < 46; i += 1) {
        const rv = env.r(i);
        const u = seg(T, rv * 0.5, rv * 0.5 + 0.45);
        if (u > 0 && u < 1) {
          sprinkle(
            env,
            W * env.r(i + 70),
            lerp(-20, H * 0.8, u),
            rv * 7 + u * 4,
            pal[i % 3] ?? pal[0],
            (1 - u) * 0.95,
          );
        }
      }
      const b = eo(seg(T, RELEASE_T - 0.04, RELEASE_T + 0.1));
      if (b > 0) {
        piping(env, cx + H * 0.45, cy + H * 0.06, H * 0.14, 2.4, b, fade, 10);
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const a = 1 - seg(t, 0.6, 1);
      piping(env, x, y + 30 * env.k, 46 * env.k, 2.2, eo(seg(t, 0, 0.45)), a, 8);
      for (let i = 0; i < 12; i += 1) {
        const an = env.r(i) * TAU;
        const u = eo(seg(t, 0.05, 0.8));
        sprinkle(
          env,
          x + Math.cos(an) * u * 110 * env.k,
          y + Math.sin(an) * u * 110 * env.k + u * u * 40,
          an + u * 6,
          pal[i % 3] ?? pal[0],
          a,
        );
      }
    },
  },

  ribbon: {
    ult(env, T) {
      const { H, cx, cy, pal } = env;
      const p = eo(seg(T, 0.04, 0.55));
      const fade = 1 - seg(T, RELEASE_T, RELEASE_T + 0.06);
      const axisX = cx + H * 0.3;
      const radius = H * 0.3 * (1 - 0.3 * seg(T, 0.6, RELEASE_T));
      helix(env, axisX, H * 1.05, -H * 0.05, radius, 2.2, T * 6, p, pal[0], 16, fade);
      helix(env, axisX, H * 1.05, -H * 0.05, radius, 2.2, T * 6 + Math.PI, p, pal[2], 12, fade);
      const b = seg(T, RELEASE_T - 0.02, RELEASE_T + 0.1);
      const bf = 1 - seg(T, 0.9, 1);
      if (b > 0) {
        const s = H * 0.1 * eo(b);
        const by = cy - H * 0.05;
        glow(
          env,
          (g) => {
            g.beginPath();
            g.moveTo(axisX, by);
            g.bezierCurveTo(
              axisX - s * 1.6,
              by - s * 1.1,
              axisX - s * 1.8,
              by + s * 0.9,
              axisX,
              by,
            );
            g.bezierCurveTo(
              axisX + s * 1.6,
              by - s * 1.1,
              axisX + s * 1.8,
              by + s * 0.9,
              axisX,
              by,
            );
          },
          pal[0],
          2,
          bf,
        );
        glow(
          env,
          poly([
            [axisX, by],
            [axisX - s * 0.7, by + s * 1.6],
          ]),
          pal[0],
          2,
          bf,
        );
        glow(
          env,
          poly([
            [axisX, by],
            [axisX + s * 0.8, by + s * 1.5],
          ]),
          pal[0],
          2,
          bf,
        );
        bloom(env, axisX, by, H * 0.35 * eo(b), pal[2], 1 - seg(T, RELEASE_T, 0.97));
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const a = 1 - seg(t, 0.55, 1);
      helix(
        env,
        x,
        y + 70 * env.k,
        y - 70 * env.k,
        60 * env.k,
        1.2,
        t * 8,
        eo(seg(t, 0, 0.4)),
        pal[0],
        9,
        a,
      );
      bloom(env, x, y, 60 * env.k, pal[2], 1 - seg(t, 0.1, 0.6));
    },
  },

  zodiac: {
    ult(env, T) {
      const { H, cx, cy, pal } = env;
      const fade = 1 - seg(T, 0.93, 1);
      const ox = cx + H * 0.3;
      const oy = cy - H * 0.02;
      astrolabe(env, ox, oy, H * 0.42, T * 0.9, eo(seg(T, 0.03, 0.25)) * fade * 0.8);
      const pts: Vec2Tuple[] = CONSTELLATION_PTS.map(([u, v]) => [
        ox - H * 0.36 + u * H * 0.72,
        oy + v * H * 0.72 + H * 0.06,
      ]);
      pts.forEach((p, i) => {
        const on = seg(T, 0.12 + i * 0.075, 0.16 + i * 0.075);
        if (on <= 0) {
          return;
        }
        const prev = i > 0 ? pts[i - 1] : undefined;
        if (prev) {
          const d = eo(seg(T, 0.12 + i * 0.075, 0.2 + i * 0.075));
          glow(
            env,
            poly([prev, [lerp(prev[0], p[0], d), lerp(prev[1], p[1], d)]]),
            pal[2],
            0.8,
            fade * 0.9,
          );
        }
        glint(
          env,
          p[0],
          p[1],
          (14 + 10 * (1 - seg(T, 0.12 + i * 0.075, 0.3 + i * 0.075))) * env.k,
          pal[2],
          fade,
        );
      });
      if (T > RELEASE_T) {
        pts.forEach((p) => {
          glint(
            env,
            p[0],
            p[1],
            H * 0.08 * eo(seg(T, RELEASE_T, 0.9)),
            pal[2],
            1 - seg(T, RELEASE_T, 0.97),
          );
        });
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const a = 1 - seg(t, 0.6, 1);
      astrolabe(env, x, y, 76 * env.k, t * 2, a * 0.6 * eo(seg(t, 0, 0.3)));
      const raw: Vec2Tuple[] = [
        [-50, 20],
        [-14, -26],
        [24, -8],
        [54, -40],
      ];
      const pts: Vec2Tuple[] = raw.map(([u, v]) => [x + u * env.k, y + v * env.k]);
      pts.forEach((p, i) => {
        const on = seg(t, i * 0.08, 0.06 + i * 0.08);
        const prev = i > 0 ? pts[i - 1] : undefined;
        if (prev) {
          glow(env, poly([prev, p]), pal[2], 0.8, a * on);
        }
        glint(env, p[0], p[1], 14 * env.k, pal[2], a * on);
      });
    },
  },

  scroll: {
    ult(env, T) {
      const { W, H, cy, pal } = env;
      const p = eo(seg(T, 0.04, 0.4));
      const fade = 1 - seg(T, 0.93, 1);
      const half = W * 0.42 * p;
      const y0 = cy - H * 0.36;
      const y1 = cy - H * 0.26;
      const paper: RgbTuple = env.dark ? [70, 52, 24] : [242, 214, 140];
      fill(
        env,
        poly(
          [
            [W / 2 - half, y0],
            [W / 2 + half, y0],
            [W / 2 + half, y1],
            [W / 2 - half, y1],
          ],
          true,
        ),
        rgba(paper, (env.dark ? 0.12 : 0.22) * fade),
      );
      for (const yy of [y0, y1]) {
        glow(
          env,
          poly([
            [W / 2 - half, yy],
            [W / 2 + half, yy],
          ]),
          pal[2],
          0.7,
          fade * 0.8,
        );
      }
      for (let gx = W / 2 - half + 22; gx < W / 2 + half; gx += 22 * env.k) {
        glow(
          env,
          poly([
            [gx, y0 + 4],
            [gx, y1 - 4],
          ]),
          pal[2],
          0.5,
          0.55 * fade,
        );
      }
      for (const sg of [-1, 1]) {
        const rx = W / 2 + sg * half;
        solid(
          env,
          poly([
            [rx, y0 - 10 * env.k],
            [rx, y1 + 10 * env.k],
          ]),
          env.dark ? [150, 96, 44] : [90, 50, 25],
          3.2,
          fade,
        );
        bloom(env, rx, y0 - 10 * env.k, 8 * env.k, pal[2], fade * 0.6);
      }
      const r = eo(seg(T, RELEASE_T - 0.05, RELEASE_T + 0.08));
      if (r > 0) {
        brushRing(env, W * 0.78, cy - H * 0.02, H * 0.14, r, fade);
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const a = 1 - seg(t, 0.6, 1);
      brushRing(env, x, y, 48 * env.k, eo(seg(t, 0, 0.4)), a);
      for (let i = -1; i <= 1; i += 1) {
        glow(
          env,
          poly([
            [x + i * 70 * env.k, y - 60 * env.k],
            [x + i * 70 * env.k, y - 60 * env.k + 120 * env.k * eo(seg(t, 0.1, 0.4))],
          ]),
          pal[2],
          0.6,
          a * 0.7,
        );
      }
    },
  },

  spotlight: {
    ult(env, T) {
      const { W, H, cx, cy, pal } = env;
      const fade = 1 - seg(T, 0.94, 1);
      const conv = eo(seg(T, RELEASE_T - 0.1, RELEASE_T));
      [0.15, 0.5, 0.85].forEach((u, i) => {
        const sw = Math.sin(T * 7 + i * 2) * W * 0.22 * (1 - conv);
        const tx = lerp(W * u + sw, cx + H * 0.3, conv);
        const ty = lerp(H * 0.95, cy, conv);
        cone(
          env,
          W * u,
          -10,
          tx,
          ty,
          H * (0.16 - 0.06 * conv),
          i === 1 ? WHITE : i === 0 ? pal[0] : pal[1],
          eo(seg(T, 0.03 + i * 0.05, 0.2)) * fade,
        );
      });
      const beat = Math.abs(Math.sin(T * 18));
      const rows = 3;
      for (let row = 0; row < rows; row += 1) {
        for (let i = 0; i < 26; i += 1) {
          const sx = ((i + (row % 2) * 0.5) / 26) * W;
          const sy = H * (0.9 + row * 0.045);
          const ang = -Math.PI / 2 + Math.sin(T * 10 + i * 0.6 + row) * 0.35 * (0.4 + beat * 0.6);
          const col = pal[(i + row) % 3] ?? pal[0];
          glow(
            env,
            poly([
              [sx, sy],
              [sx + Math.cos(ang) * 26 * env.k, sy + Math.sin(ang) * 26 * env.k],
            ]),
            col,
            1.6,
            eo(seg(T, 0.1, 0.3)) * fade * (0.5 + row * 0.2),
          );
        }
      }
      if (T > RELEASE_T) {
        bloom(env, cx + H * 0.3, cy, H * 0.5, WHITE, (1 - seg(T, RELEASE_T, 0.97)) * 0.7);
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const a = 1 - seg(t, 0.55, 1);
      cone(
        env,
        x + 40 * env.k,
        y - 260 * env.k,
        x,
        y + 30 * env.k,
        64 * env.k,
        WHITE,
        a * eo(seg(t, 0, 0.2)),
      );
      for (let i = 0; i < 7; i += 1) {
        const sx = x + (i - 3) * 26 * env.k;
        const ang = -Math.PI / 2 + Math.sin(t * 20 + i) * 0.4;
        glow(
          env,
          poly([
            [sx, y + 80 * env.k],
            [sx + Math.cos(ang) * 22 * env.k, y + 80 * env.k + Math.sin(ang) * 22 * env.k],
          ]),
          pal[i % 3] ?? pal[0],
          1.4,
          a,
        );
      }
    },
  },

  datamosh: {
    ult(env, T) {
      const { W, H, cx, cy, pal } = env;
      const fade = 1 - seg(T, 0.93, 1);
      const sy = ((T * 2.2) % 1) * H;
      glow(
        env,
        poly([
          [0, sy],
          [W, sy],
        ]),
        pal[2],
        1.2,
        0.9 * fade,
      );
      for (let gy = 0; gy < H; gy += 4) {
        env.g.fillStyle = env.dark ? "rgba(0,0,0,.08)" : "rgba(40,20,60,.03)";
        env.g.fillRect(0, gy, W, 1);
      }
      const isBurst = (T > 0.05 && T < 0.2) || (T > RELEASE_T - 0.02 && T < RELEASE_T + 0.1);
      if (isBurst) {
        slices(env, W / 2, H / 2, W, H, 22, W * 0.2, 1, 3);
      }
      const brackets: Array<[number, number, number]> = [
        [W * 0.1, H * 0.14, 1],
        [W * 0.9, H * 0.86, -1],
      ];
      for (const [bx, by, s] of brackets) {
        const p = eo(seg(T, 0.05, 0.2));
        glow(
          env,
          poly([
            [bx, by + s * 40 * env.k * p],
            [bx, by],
            [bx + s * 140 * env.k * p, by],
          ]),
          pal[2],
          1.4,
          fade,
        );
        glow(
          env,
          poly([
            [bx + s * 10, by + s * 10],
            [bx + s * 90 * env.k * p, by + s * 10],
          ]),
          pal[1],
          0.7,
          fade * 0.7,
        );
      }
      if (T > RELEASE_T) {
        for (let i = 0; i < 5; i += 1) {
          const ly = H * env.r(i + Math.floor(T * 30));
          glow(
            env,
            poly([
              [0, ly],
              [W, ly],
            ]),
            i % 2 ? pal[1] : pal[2],
            1.2,
            1 - seg(T, RELEASE_T, 0.96),
          );
        }
        bloom(env, cx + H * 0.3, cy, H * 0.3, pal[2], 1 - seg(T, RELEASE_T, 0.9));
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const a = 1 - seg(t, 0.5, 1);
      const s = 70 * env.k;
      slices(env, x, y, 220 * env.k, 120 * env.k, env.crit ? 12 : 7, 60 * env.k, a, 11);
      const corners: Vec2Tuple[] = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
      for (const [sx, sy] of corners) {
        glow(
          env,
          poly([
            [x + sx * s, y + sy * (s - 14 * env.k)],
            [x + sx * s, y + sy * s],
            [x + sx * (s - 14 * env.k), y + sy * s],
          ]),
          pal[2],
          1.2,
          a,
        );
      }
    },
  },

  smokeclone: {
    ult(env, T) {
      const { W, H, cx, cy, pal } = env;
      const fade = 1 - seg(T, 0.94, 1);
      for (let i = 0; i < 5; i += 1) {
        const p = seg(T, 0.04 + i * 0.09, 0.4 + i * 0.09);
        if (p > 0 && p < 1) {
          smokeCloud(
            env,
            W * (0.1 + 0.8 * env.r(i + 3)),
            H * (0.2 + 0.6 * env.r(i + 13)),
            H * 0.16 * eo(p),
            1 - p,
          );
        }
      }
      const c = seg(T, RELEASE_T - 0.06, RELEASE_T + 0.04);
      if (c > 0) {
        for (let k = 3; k >= 0; k -= 1) {
          const lag = k * 0.045;
          const q = eo(seg(T, RELEASE_T - 0.06 + lag, RELEASE_T + 0.04 + lag));
          crescentCut(
            env,
            cx + H * 0.35 - k * 40 * env.k,
            cy,
            H * 0.28,
            -0.5 + q * 0.9,
            (k ? 0.25 / k : 1) * (1 - seg(T, RELEASE_T + 0.04, 0.97)),
            k ? pal[1] : WHITE,
          );
        }
      }
      if (T > RELEASE_T) {
        smokeCloud(
          env,
          cx + H * 0.3,
          cy,
          H * 0.45 * eo(seg(T, RELEASE_T, 1)),
          (1 - seg(T, RELEASE_T, 1)) * 0.8 * fade,
        );
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const a = 1 - seg(t, 0.5, 1);
      smokeCloud(env, x, y, 90 * env.k * eo(seg(t, 0, 0.7)), 1 - seg(t, 0.2, 1));
      for (let k = 2; k >= 0; k -= 1) {
        crescentCut(
          env,
          x - k * 26 * env.k,
          y,
          70 * env.k,
          -0.4 + eo(seg(t, k * 0.05, 0.25 + k * 0.05)) * 0.8,
          a * (k ? 0.3 / k : 1),
          k ? pal[1] : WHITE,
        );
      }
    },
  },

  lantern: {
    ult(env, T) {
      const { W, H, pal } = env;
      const fade = 1 - seg(T, 0.94, 1);
      for (let i = 0; i < 9; i += 1) {
        const u = (T * 0.6 + env.r(i)) % 1;
        wisp(
          env,
          W * (0.05 + 0.9 * env.r(i + 30)),
          H * (1.05 - u * 0.3),
          H * 0.3,
          T * 8 + i,
          Math.sin(u * Math.PI) * 0.6 * fade,
          mixRgb(pal[1], WHITE, 0.3),
        );
      }
      for (let i = 0; i < 6; i += 1) {
        const rv = env.r(i + 50);
        const rise = eo(seg(T, 0.04 + rv * 0.2, 1));
        lanternDraw(
          env,
          W * (0.08 + i * 0.17 + rv * 0.04),
          lerp(H * 1.1, H * (0.25 + rv * 0.4), rise),
          (16 + rv * 10) * env.k,
          fade * seg(T, 0.04, 0.2),
          seg(T, RELEASE_T - 0.02, RELEASE_T + 0.05) * (1 - seg(T, RELEASE_T + 0.05, 0.98)),
        );
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const a = 1 - seg(t, 0.6, 1);
      lanternDraw(env, x, y - 20 * env.k * eo(t), 18 * env.k, a, 1 - seg(t, 0, 0.5));
      for (let i = 0; i < 4; i += 1) {
        wisp(
          env,
          x + (i - 1.5) * 22 * env.k,
          y + 40 * env.k,
          120 * env.k * eo(seg(t, 0, 0.8)),
          t * 10 + i,
          a * 0.7,
          mixRgb(pal[1], WHITE, 0.3),
        );
      }
    },
  },

  firstsnow: {
    ult(env, T) {
      const { W, H, cx, cy } = env;
      const fade = 1 - seg(T, 0.94, 1);
      const c: RgbTuple = env.dark ? [230, 242, 255] : [62, 118, 186];
      for (let i = 0; i < 7; i += 1) {
        const rv = env.r(i);
        const g0 = 0.03 + rv * 0.3;
        const p = eo(seg(T, g0, g0 + 0.3));
        const fall = T * H * (0.08 + rv * 0.06);
        if (p > 0) {
          crystalSnow(
            env,
            W * (0.06 + 0.88 * env.r(i + 20)),
            H * (0.1 + 0.6 * env.r(i + 40)) + fall,
            (26 + rv * 34) * env.k,
            p,
            rv + T * 0.4,
            fade * (0.6 + rv * 0.4),
            c,
          );
        }
      }
      if (T > RELEASE_T) {
        const u = eo(seg(T, RELEASE_T, 1));
        for (let k = 0; k < 12; k += 1) {
          const an = (k / 12) * TAU + env.r(k) * 0.2;
          const pts = sample(5, (s) => [
            cx + H * 0.3 + Math.cos(an + Math.sin(s * 9) * 0.08) * s * H * 0.5 * u,
            cy + Math.sin(an + Math.sin(s * 9) * 0.08) * s * H * 0.5 * u,
          ]);
          glow(env, poly(pts), c, 0.7, 1 - seg(T, RELEASE_T + 0.05, 1));
        }
      }
    },
    hit(env, t) {
      const { x, y } = env;
      const c: RgbTuple = env.dark ? [230, 242, 255] : [62, 118, 186];
      crystalSnow(
        env,
        x,
        y + 10 * env.k * t,
        54 * env.k,
        eo(seg(t, 0, 0.45)),
        t * 0.5,
        1 - seg(t, 0.55, 1),
        c,
      );
    },
  },

  aurora: {
    ult(env, T) {
      const { W, H } = env;
      const a =
        eo(seg(T, 0.03, 0.35)) *
        (1 - seg(T, 0.93, 1)) *
        (1 + seg(T, RELEASE_T, RELEASE_T + 0.04) * (1 - seg(T, RELEASE_T + 0.04, 0.95)) * 0.9);
      auroraCurtain(env, 0, W, H * 0.3, H * 0.5, T * 2, a);
    },
    hit(env, t) {
      const { x, y } = env;
      auroraCurtain(
        env,
        x - 120 * env.k,
        x + 120 * env.k,
        y - 30 * env.k,
        120 * env.k,
        t * 3,
        Math.sin(seg(t, 0, 1) * Math.PI),
        2,
      );
      glow(
        env,
        circle(x, y, 30 * env.k + 70 * env.k * eo(seg(t, 0, 0.6))),
        env.pal[1],
        1,
        1 - seg(t, 0, 0.6),
      );
    },
  },

  mortarboard: {
    ult(env, T) {
      const { W, H, cx, cy, pal } = env;
      const fade = 1 - seg(T, 0.95, 1);
      const volleys: Array<[number, number, number]> = [
        [0, 0.03, 6],
        [1, RELEASE_T - 0.03, 9],
      ];
      for (const [vol, t0, n] of volleys) {
        for (let i = 0; i < n; i += 1) {
          const rv = env.r(vol * 50 + i);
          const u = seg(T, t0 + rv * 0.05, t0 + 0.55 + rv * 0.05);
          if (u <= 0 || u >= 1) {
            continue;
          }
          const bx = W * (0.1 + 0.8 * env.r(vol * 50 + i + 20)) + (rv - 0.5) * u * W * 0.2;
          const by = H * 1.1 - (u * 2 - u * u) * H * (0.7 + rv * 0.3);
          mortarCap(
            env,
            bx,
            by,
            (26 + rv * 16) * env.k,
            (rv - 0.5) * 1.2 + u * 3,
            u * 12 + rv * 6,
            fade * (1 - seg(u, 0.8, 1)),
          );
        }
      }
      if (T > RELEASE_T) {
        bloom(env, cx + H * 0.3, cy, H * 0.45, pal[1], (1 - seg(T, RELEASE_T, 0.96)) * 0.8);
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const u = eo(seg(t, 0, 0.7));
      mortarCap(env, x, y - u * 120 * env.k, 24 * env.k, u * 2, u * 10, 1 - seg(t, 0.55, 1));
      glow(env, circle(x, y, 40 * env.k + 60 * env.k * u), pal[1], 1.1, 1 - seg(t, 0, 0.55));
    },
  },

  goldseal: {
    ult(env, T) {
      const { W, H, cx, cy, pal } = env;
      const fade = 1 - seg(T, 0.94, 1);
      const ox = cx + H * 0.45;
      const oy = cy - H * 0.02;
      const p = eo(seg(T, 0.05, 0.7));
      const press = seg(T, RELEASE_T - 0.02, RELEASE_T + 0.02);
      const s = lerp(1.25, 1, eo(press));
      guilloche(env, ox, oy, H * 0.2 * s, p, T * 0.3, fade * (0.6 + 0.4 * press));
      if (T > RELEASE_T) {
        glow(
          env,
          circle(ox, oy, H * 0.2 + H * 0.3 * eo(seg(T, RELEASE_T, 1))),
          pal[0],
          2,
          1 - seg(T, RELEASE_T, 0.96),
        );
        bloom(env, ox, oy, H * 0.3, pal[0], (1 - seg(T, RELEASE_T, 0.9)) * 0.7);
      }
      for (let i = 0; i < 26; i += 1) {
        const rv = env.r(i);
        const u = seg(T, 0.1 + rv * 0.5, 0.6 + rv * 0.5);
        if (u > 0 && u < 1) {
          goldLeaf(
            env,
            W * env.r(i + 60) + Math.sin(u * 6 + i) * 30,
            lerp(-20, H, u),
            (6 + rv * 5) * env.k,
            u * 14 + i,
            pal[0],
            (1 - seg(u, 0.8, 1)) * 0.95,
          );
        }
      }
    },
    hit(env, t) {
      const { x, y, pal } = env;
      const a = 1 - seg(t, 0.55, 1);
      guilloche(env, x, y, 50 * env.k * lerp(1.3, 1, eo(seg(t, 0, 0.2))), eo(seg(t, 0, 0.4)), t, a);
      for (let i = 0; i < 8; i += 1) {
        const an = env.r(i) * TAU;
        const u = eo(seg(t, 0.1, 0.9));
        goldLeaf(
          env,
          x + Math.cos(an) * u * 90 * env.k,
          y + Math.sin(an) * u * 60 * env.k + u * u * 50 * env.k,
          5 * env.k,
          u * 12 + i,
          pal[0],
          a,
        );
      }
    },
  },
};

export const SIG_BY_FORM: Readonly<Record<string, SigMotifId>> = {
  daily: "party",
  learning: "pen",
  project: "blueprint",
  thinking: "lattice",
  unrestricted: "prism",
  detective: "lens",
  pirate: "chart",
  astronaut: "orbit",
  "dragon-rider": "dragon",
  queen: "carpet",
  princess: "rose",
  knight: "aegis",
  chef: "piping",
  "magical-girl": "ribbon",
  astrologer: "zodiac",
  zhuangyuan: "scroll",
  idol: "spotlight",
  cyber: "datamosh",
  ninja: "smokeclone",
  lidong: "lantern",
  xiaoxue: "firstsnow",
  daxue: "aurora",
  graduate: "mortarboard",
  "gold-master": "goldseal",
};

export const SIG_LABEL: Readonly<Record<SigMotifId, string>> = {
  party: "派对拉炮",
  pen: "钢笔批注",
  blueprint: "蓝图里程碑",
  lattice: "思维晶格",
  prism: "色散波",
  lens: "放大镜与红线",
  chart: "藏宝图与罗盘",
  orbit: "轨道",
  dragon: "龙影吐息",
  carpet: "红毯王冠",
  rose: "玫瑰薄纱",
  aegis: "盾光交剑",
  piping: "奶油裱花",
  ribbon: "缎带变身",
  zodiac: "星盘星座",
  scroll: "金榜朱批",
  spotlight: "追光荧光海",
  datamosh: "数据错位",
  smokeclone: "烟遁残影",
  lantern: "热气灯笼",
  firstsnow: "初雪冰晶",
  aurora: "极光幕",
  mortarboard: "抛帽",
  goldseal: "金章压印",
};

export const SIG_IDS: readonly SigMotifId[] = Object.keys(SIG_MOTIFS) as SigMotifId[];

export function isSigMotifId(value: string | undefined | null): value is SigMotifId {
  return Boolean(value && Object.hasOwn(SIG_MOTIFS, value));
}

export function resolveSigId(form: SigFormRef): SigMotifId | null {
  if (!form) {
    return null;
  }
  const id = typeof form === "string" ? form : form.sig || form.id;
  if (isSigMotifId(id)) {
    return id;
  }
  if (id && Object.hasOwn(SIG_BY_FORM, id)) {
    return SIG_BY_FORM[id] ?? null;
  }
  if (typeof form === "object" && form.id && Object.hasOwn(SIG_BY_FORM, form.id)) {
    return SIG_BY_FORM[form.id] ?? null;
  }
  return null;
}

function computeUltT(inst: SigInstance, time: number, cine: SigCineRef | null | undefined): number {
  if (cine && inst.tR == null) {
    const T = clamp(cine.t / Math.max(1e-6, cine.dur), 0, 1);
    if (T < RELEASE_T) {
      return T;
    }
    inst.tR = time - (T - RELEASE_T) * cine.dur;
    inst.span = cine.dur * (1 - RELEASE_T) + TAIL_SECONDS;
  }
  if (inst.tR == null || inst.span == null) {
    return 2;
  }
  return RELEASE_T + ((1 - RELEASE_T) * (time - inst.tR)) / inst.span;
}

export function createStudyGameSig(options: StudyGameSigOptions = {}): StudyGameSigEngine {
  const doc = options.document ?? (typeof document !== "undefined" ? document : undefined);
  const winRef = options.window ?? (typeof window !== "undefined" ? window : undefined);
  const getRes = options.getResolutionScale ?? (() => 1);
  const randFn = options.random ?? Math.random;

  const st: SigStateSnapshot = {
    canvas: null,
    ctx: null,
    dpr: 1,
    list: [],
    w: 0,
    h: 0,
  };

  function ensureCanvas(layer?: HTMLElement | null): CanvasRenderingContext2D | null {
    if (!doc) {
      return null;
    }
    if (!st.canvas) {
      const c = doc.createElement("canvas");
      c.className = "pk-gamefx-sig";
      c.setAttribute("aria-hidden", "true");
      st.canvas = c;
      st.ctx = c.getContext("2d");
    }
    if (layer && st.canvas.parentElement !== layer) {
      layer.append(st.canvas);
    }
    const baseDpr = Math.min(2, winRef?.devicePixelRatio || 1);
    const dpr = baseDpr * (getRes() || 1);
    const w = winRef?.innerWidth || 1280;
    const h = winRef?.innerHeight || 720;
    if (w !== st.w || h !== st.h || dpr !== st.dpr) {
      st.w = w;
      st.h = h;
      st.dpr = dpr;
      st.canvas.width = Math.round(w * dpr);
      st.canvas.height = Math.round(h * dpr);
      st.canvas.style.width = `${w}px`;
      st.canvas.style.height = `${h}px`;
    }
    return st.ctx;
  }

  function clear(): void {
    if (!st.ctx || !st.canvas) {
      return;
    }
    st.ctx.setTransform(1, 0, 0, 1, 0, 0);
    st.ctx.clearRect(0, 0, st.canvas.width, st.canvas.height);
    st.canvas.dataset.live = "0";
  }

  function start(o: SigStartOptions): SigInstance | null {
    const id = resolveSigId(o.id);
    if (!id) {
      return null;
    }
    const ctx = ensureCanvas(o.layer);
    if (!ctx || !st.canvas) {
      return null;
    }
    if (o.kind === "ult") {
      st.list = st.list.filter((item) => item.kind !== "ult");
    }
    const seed = Math.floor(randFn() * 1e9);
    const prng = mulberry(seed);
    const rs: number[] = [];
    const rawPal = o.palette?.length ? o.palette : ["#F7A8C8", "#DB1F74", "#FFD36E"];
    const p0 = hexToRgb(rawPal[0]);
    const p1 = hexToRgb(rawPal[1] ?? rawPal[0]);
    const p2 = hexToRgb(rawPal[2] ?? rawPal[0]);
    const inst: SigInstance = {
      kind: o.kind,
      id,
      t0: o.time,
      dur: o.dur || (o.crit ? 0.85 : 0.62),
      x: o.x ?? 0,
      y: o.y ?? 0,
      crit: Boolean(o.crit),
      pal: [p0, p1, p2],
      dark: o.dark,
      geo: o.cineGeo,
      memo: new Map(),
      r: (index: number) => {
        while (rs.length <= index) {
          rs.push(prng());
        }
        return rs[index] ?? 0;
      },
    };
    if (st.list.length > 24) {
      st.list.shift();
    }
    st.list.push(inst);
    st.canvas.dataset.live = "1";
    return inst;
  }

  function stopUlt(): void {
    st.list = st.list.filter((item) => item.kind !== "ult");
    if (!st.list.length) {
      clear();
    }
  }

  function frame(time: number, cine?: SigCineRef | null, density = 1): boolean {
    if (!st.ctx || !st.canvas) {
      return false;
    }
    const g = st.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, st.canvas.width, st.canvas.height);
    if (!st.list.length) {
      st.canvas.dataset.live = "0";
      return false;
    }
    g.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
    const W = st.w;
    const H = st.h;
    st.list = st.list.filter((inst) => {
      const T = inst.kind === "ult" ? computeUltT(inst, time, cine) : (time - inst.t0) / inst.dur;
      if (T >= 1 || (T < 0 && inst.kind !== "ult")) {
        return T < 0;
      }
      const geo = inst.geo || cine?.geo || { c: [0, 0] as Vec2Tuple };
      const k =
        inst.kind === "ult"
          ? Math.max(0.8, H / 900)
          : (inst.crit ? 1.3 : 1) * Math.max(0.75, Math.min(1.2, H / 900));
      const env: SigEnv = {
        g,
        W,
        H,
        cx: W / 2 + geo.c[0] * H,
        cy: H / 2 - geo.c[1] * H,
        x: inst.x,
        y: inst.y,
        crit: inst.crit,
        pal: inst.pal,
        dark: inst.dark,
        k,
        now: time,
        r: inst.r,
        density,
        memo: <T>(key: string, factory: () => T): T => {
          if (!inst.memo.has(key)) {
            inst.memo.set(key, factory());
          }
          return inst.memo.get(key) as T;
        },
      };
      try {
        g.save();
        const motif = SIG_MOTIFS[inst.id];
        if (inst.kind === "ult") {
          motif.ult(env, clamp(T, 0, 1));
        } else {
          motif.hit(env, clamp(T, 0, 1));
        }
      } catch {
        // One motif failing must not disrupt other active motifs.
      } finally {
        g.restore();
        g.globalAlpha = 1;
        g.globalCompositeOperation = "source-over";
      }
      return true;
    });
    if (!st.list.length) {
      st.canvas.dataset.live = "0";
    }
    return st.list.length > 0;
  }

  function destroy(): void {
    st.list = [];
    clear();
    st.canvas?.remove();
    st.canvas = null;
    st.ctx = null;
    st.w = 0;
    st.h = 0;
  }

  return {
    of: resolveSigId,
    start,
    frame,
    stopUlt,
    clear,
    alive: () => st.list.length > 0,
    destroy,
    getState: () => st,
    ids: SIG_IDS,
    byForm: SIG_BY_FORM,
    label: SIG_LABEL,
  };
}
