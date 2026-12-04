/* cle-kit:v1 —— C.le. 连笔动画的底层：签名拆笔、取样、画笔
 *
 * 每颗粒子一辈子属于签名的同一笔、同一段（part / u / order）。所有形态都按这个身份摆放，
 * 所以任意两个形态之间插值，都是一根墨线在弯，不是一团粉末在换位置。
 * 这里没有 DOM、没有 three，可在纯 Node / jsdom 中直接运行。
 */

import type {
  CenterlinePoint,
  CenterlineResult,
  CleSignatureGeometry,
  PathStrokeSpec,
  Point2D,
} from "./signature-geometry.ts";

export const TAU = Math.PI * 2;
export const clamp = (x: number, a = 0, b = 1): number => (x < a ? a : x > b ? b : x);
export const fract = (x: number): number => x - Math.floor(x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const bump = (x: number, w: number): number => Math.exp(-((x / w) * (x / w)));

/** 0 → 1 → 2 → 1 → 0：三个位置来回走，不从头跳回去。返回连续的位置。 */
export function pingPong3(t: number): number {
  const k = ((t % 4) + 4) % 4;
  const i = Math.floor(k);
  const e = smooth(0.3, 1, k - i);
  return i < 2 ? i + e : 4 - i - e;
}

// 签名画布 200×96 ↔ three 世界坐标
export const VIEW = Object.freeze({ cx: 96, cy: 54, scale: 19 });
export const viewX = (x: number): number => x * VIEW.scale + VIEW.cx;
export const viewY = (y: number): number => VIEW.cy - y * VIEW.scale;
export const worldX = (x: number): number => (x - VIEW.cx) / VIEW.scale;
export const worldY = (y: number): number => -(y - VIEW.cy) / VIEW.scale;

// 每颗粒子每帧的 8 个量
export const X = 0;
export const Y = 1;
export const Z = 2;
export const W = 3;
export const GLOW = 4;
export const ALPHA = 5;
export const SIZE = 6;
export const RED = 7;
export const STRIDE = 8;

// 签名的 6 个部件
export const PART = Object.freeze({
  C: 0,
  DOT1: 1,
  L: 2,
  E: 3,
  TAIL: 4,
  DOT2: 5,
} as const);

export type ClePartId = (typeof PART)[keyof typeof PART];

// 「l·e·花式下划线」这一笔里 l、e 各在哪里结束（按弧长）
export const L_END = 0.3236;
export const E_END = 0.5493;

export interface PolylineSampler {
  readonly length: number;
  at: (u: number, to: [number, number]) => [number, number];
}

export interface BuiltDotSegment {
  readonly i: number;
  readonly dot: true;
  readonly c: Point2D;
  readonly r: number;
  readonly letter: number;
  readonly len: number;
  o0: number;
  o1: number;
}

export interface BuiltPathSegment {
  readonly i: number;
  readonly dot: false;
  readonly pts: CenterlinePoint[];
  readonly letter: number;
  readonly len: number;
  o0: number;
  o1: number;
}

export type BuiltSignatureSegment = BuiltDotSegment | BuiltPathSegment;

export interface BuiltSignature {
  segs: BuiltSignatureSegment[];
  total: number;
  outline?: string[];
}

export type TimelineStep =
  | { readonly kind: "enter"; readonly t0: number; readonly t1: number }
  | {
      readonly kind: "air";
      readonly t0: number;
      readonly t1: number;
      readonly from: number;
      readonly to: number;
    }
  | {
      readonly kind: "draw" | "dab";
      readonly seg: number;
      readonly t0: number;
      readonly t1: number;
    }
  | {
      readonly kind: "hold" | "leave" | "fade";
      readonly t0: number;
      readonly t1: number;
    };

export interface SignatureTimeline {
  readonly steps: TimelineStep[];
  readonly period: number;
  readonly end: number;
}

export interface ParticleBuffers {
  readonly n: number;
  readonly part: Uint8Array;
  readonly letter: Uint8Array;
  readonly quill: Uint8Array;
  readonly u: Float32Array;
  readonly order: Float32Array;
  readonly local: Float32Array;
  readonly cx: Float32Array;
  readonly cy: Float32Array;
  readonly off: Float32Array;
  readonly width: Float32Array;
  readonly text: Float32Array;
  readonly seed: Float32Array;
  readonly discX: Float32Array;
  readonly discY: Float32Array;
  readonly size: Float32Array;
  readonly alpha: Float32Array;
  readonly before: Int32Array;
  readonly after: Int32Array;
}

export type SignatureKitInput = Pick<CleSignatureGeometry, "skew" | "width">;
export type SignatureBuildInput = Pick<CleSignatureGeometry, "strokes" | "skew" | "width">;

/* ── 画笔 ── */
// 只认签名用到的写法：M x y (C x1 y1 x2 y2 x y)*
export function flattenPath(d: string): number[] {
  const n = (d.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number);
  const out: number[] = [n[0] ?? 0, n[1] ?? 0];
  let x = out[0];
  let y = out[1];
  for (let j = 2; j + 5 < n.length; j += 6) {
    for (let k = 1; k <= 48; k++) {
      const t = k / 48;
      const m = 1 - t;
      const a = m * m * m;
      const b = 3 * m * m * t;
      const c = 3 * m * t * t;
      const e = t * t * t;
      out.push(
        a * x + b * n[j] + c * n[j + 2] + e * n[j + 4],
        a * y + b * n[j + 1] + c * n[j + 3] + e * n[j + 5],
      );
    }
    x = n[j + 4];
    y = n[j + 5];
  }
  return out;
}

/** 折线按弧长取点：u ∈ [0, 1] → 写进 to[0..1]。 */
export function polyline(flat: readonly number[]): PolylineSampler {
  const n = flat.length / 2;
  const acc = new Float64Array(n);
  for (let k = 1; k < n; k++) {
    acc[k] =
      acc[k - 1] + Math.hypot(flat[k * 2] - flat[k * 2 - 2], flat[k * 2 + 1] - flat[k * 2 - 1]);
  }
  const length = acc[n - 1] ?? 0;
  const at = (u: number, to: [number, number]): [number, number] => {
    const s = clamp(u) * length;
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (acc[mid] <= s) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    const f = clamp((s - acc[lo]) / (acc[hi] - acc[lo] || 1));
    to[0] = lerp(flat[lo * 2], flat[hi * 2], f);
    to[1] = lerp(flat[lo * 2 + 1], flat[hi * 2 + 1], f);
    return to;
  };
  return { length, at };
}

/** 和 CleSignature.centerline 同一支笔（12° 斜度、下重上轻、入锋与出锋），但不需要 DOM。 */
export function centerline(
  sig: SignatureKitInput,
  stroke: Pick<PathStrokeSpec, "d" | "w" | "id">,
  step = 0.5,
): CenterlineResult {
  const line = polyline(flattenPath(stroke.d));
  const totalLen = line.length;
  const n = Math.max(24, Math.round(totalLen / step));
  const pts: CenterlinePoint[] = [];
  const a: [number, number] = [0, 0];
  const b: [number, number] = [0, 0];
  for (let k = 0; k <= n; k++) {
    const last = k === n;
    line.at(k / n, a);
    line.at(
      (last ? Math.max(0, totalLen - 0.7) : Math.min(totalLen, (k / n) * totalLen + 0.7)) /
        totalLen,
      b,
    );
    const p = sig.skew(a[0], a[1]);
    const q = sig.skew(b[0], b[1]);
    let tx = last ? p.x - q.x : q.x - p.x;
    let ty = last ? p.y - q.y : q.y - p.y;
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;
    pts.push({
      x: p.x,
      y: p.y,
      nx: -ty,
      ny: tx,
      t: k / n,
      w: sig.width(stroke.w, ty, k / n, stroke.id === "le"),
    });
  }
  return { pts, len: totalLen };
}

/** 一笔 → [x, y, 笔宽] × n，给形态反复取样用。hair：末端拖成发丝（和花式下划线一样）。 */
export function pen(sig: SignatureKitInput, d: string, w: number, hair = false): Float32Array {
  const { pts } = centerline(sig, { d, w, id: hair ? "le" : "form" });
  const out = new Float32Array(pts.length * 3);
  pts.forEach((p, k) => {
    out.set([p.x, p.y, p.w], k * 3);
  });
  return out;
}

/* ── 签名几何与笔顺时间线 ── */
export function buildSignature(
  sig: SignatureBuildInput,
  line: (stroke: PathStrokeSpec) => CenterlineResult = (s) => centerline(sig, s),
): BuiltSignature {
  const segs: BuiltSignatureSegment[] = sig.strokes.map((s, i) => {
    if (s.dot) {
      return {
        i,
        dot: true,
        c: sig.skew(s.dot[0], s.dot[1]),
        r: s.r,
        letter: 3,
        len: 16,
        o0: 0,
        o1: 0,
      };
    }
    const cl = line(s);
    return {
      i,
      dot: false,
      pts: cl.pts,
      letter: s.id === "C" ? 0 : 1,
      len: cl.len,
      o0: 0,
      o1: 0,
    };
  });
  const total = segs.reduce((sum, s) => sum + s.len, 0);
  let acc = 0;
  for (const s of segs) {
    s.o0 = acc / total;
    acc += s.len;
    s.o1 = acc / total;
  }
  return { segs, total };
}

/* 落笔时长按笔画长度分配；段间提笔划弧；点用「顿」 */
export function buildTimeline(
  sig: BuiltSignature,
  speed: number,
  loop: boolean,
): SignatureTimeline {
  const drawTotal = 3.4 / speed;
  const airDur = 0.22 / speed;
  const dabDur = 0.28 / speed;
  const steps: TimelineStep[] = [];
  let t = 0.3;
  steps.push({ kind: "enter", t0: 0, t1: t });
  sig.segs.forEach((s, i) => {
    if (i) {
      steps.push({ kind: "air", t0: t, t1: t + airDur, from: i - 1, to: i });
      t += airDur;
    }
    const d = s.dot ? dabDur : drawTotal * (s.len / sig.total) * 1.3;
    steps.push({ kind: s.dot ? "dab" : "draw", seg: i, t0: t, t1: t + d });
    t += d;
  });
  const end = t;
  if (loop) {
    steps.push({ kind: "hold", t0: t, t1: t + 0.9 });
    t += 0.9;
    steps.push({ kind: "leave", t0: t, t1: t + 0.45 });
    t += 0.45;
    steps.push({ kind: "fade", t0: t, t1: t + 0.55 });
    t += 0.55;
  } else {
    steps.push({ kind: "hold", t0: t, t1: t + 99 });
  }
  return { steps, period: loop ? t : Number.POSITIVE_INFINITY, end };
}

/* ── 粒子 ── */
export function buildParticles(
  sig: BuiltSignature,
  n: number,
  random: () => number = Math.random,
): ParticleBuffers {
  const f32 = (k = 1) => new Float32Array(n * k);
  const u8 = () => new Uint8Array(n);
  const P: ParticleBuffers = {
    n,
    part: u8(),
    letter: u8(),
    quill: u8(),
    u: f32(), // 在这个部件里的位置
    order: f32(), // 在整枚签名里的笔顺
    local: f32(), // 在这一笔里的位置
    cx: f32(),
    cy: f32(), // 笔画中心线（画布坐标）
    off: f32(),
    width: f32(),
    text: f32(3), // 落在签名笔画里的原位（世界坐标）
    seed: f32(4),
    discX: f32(),
    discY: f32(),
    size: f32(),
    alpha: f32(),
    before: new Int32Array(n),
    after: new Int32Array(n), // 算法向用的前后邻居
  };
  for (let i = 0; i < n; i++) {
    const o = (i + random() * 0.5) / n;
    const seg = sig.segs.find((s) => o <= s.o1 + 1e-6) ?? sig.segs[sig.segs.length - 1];
    const local = (o - seg.o0) / (seg.o1 - seg.o0);
    let x: number;
    let y: number;
    let cx: number;
    let cy: number;
    let letter = seg.letter;
    if (seg.dot) {
      const th = random() * TAU;
      const r = seg.r * Math.sqrt(random());
      x = seg.c.x + Math.cos(th) * r;
      y = seg.c.y + Math.sin(th) * r * 0.86;
      cx = seg.c.x;
      cy = seg.c.y;
      P.part[i] = seg.i === 1 ? PART.DOT1 : PART.DOT2;
    } else {
      const f = local * (seg.pts.length - 1);
      const j = Math.floor(f);
      const m = f - j;
      const p = seg.pts[j];
      const q = seg.pts[Math.min(seg.pts.length - 1, j + 1)];
      cx = lerp(p.x, q.x, m);
      cy = lerp(p.y, q.y, m);
      P.width[i] = lerp(p.w, q.w, m);
      P.off[i] = random() - 0.5;
      x = cx + p.nx * P.off[i] * P.width[i];
      y = cy + p.ny * P.off[i] * P.width[i];
      if (seg.i === 2 && cx > 100) {
        letter = 2; // e 及之后
      }
      P.part[i] =
        seg.i === 0 ? PART.C : local < L_END ? PART.L : local < E_END ? PART.E : PART.TAIL;
    }
    P.text.set([worldX(x), worldY(y), (random() - 0.5) * 0.05], i * 3);
    P.cx[i] = cx;
    P.cy[i] = cy;
    P.order[i] = o;
    P.local[i] = local;
    P.letter[i] = letter;
  }
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 4; k++) {
      P.seed[i * 4 + k] = random();
    }
    P.quill[i] = random() < 0.34 ? 1 : 0;
  }
  // 部件内的序号、圆盘里的位置、点大小与透明度
  const size = [0, 0, 0, 0, 0, 0];
  const seen = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    size[P.part[i]]++;
  }
  const reach = Math.max(1, Math.round(n / 365)); // 1100 颗时 ±3
  for (let i = 0; i < n; i++) {
    const p = P.part[i];
    const k = seen[p]++;
    P.u[i] = k / Math.max(1, size[p] - 1);
    P.before[i] = i - Math.min(reach, k);
    P.after[i] = i + Math.min(reach, size[p] - 1 - k);
    const a = P.seed[i * 4] * TAU;
    const r = Math.sqrt(P.seed[i * 4 + 1]);
    const w = P.seed[i * 4 + 3];
    P.discX[i] = Math.cos(a) * r;
    P.discY[i] = Math.sin(a) * r * 0.86;
    P.size[i] = 0.55 + w * 0.9;
    P.alpha[i] = 0.55 + 0.45 * w;
  }
  return P;
}

/**
 * 同一堆点，只换「哪颗粒子去哪个点」：members 按笔顺排着，seeds 按形状上的先后排好，一一对应。
 * 停下来看到的点一个不差，变形时却是连着的。
 */
export function assign(
  perm: Int32Array,
  members: readonly number[],
  key: (index: number) => number,
): void {
  const sorted = members
    .map((i): [number, number] => [key(i), i])
    .toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
  members.forEach((i, k) => {
    perm[i] = sorted[k][1];
  });
}
