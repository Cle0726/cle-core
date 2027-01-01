/* cle-signature:v1 —— 「C.le.」签名字形
 * 中心线（手绘贝塞尔）+ 程序化笔压 → 可变宽度轮廓。签名与粒子共用同一份几何。
 *   strokes        笔顺：C → 点 → l·e·花式下划线 → 点
 *   outline(svg)   生成填充轮廓 path 字符串数组
 *   centerline()   沿笔画取样（中心点、法向、进度、笔宽）
 */

export interface Point2D {
  x: number;
  y: number;
}

export interface PathStrokeSpec {
  readonly id: string;
  readonly d: string;
  readonly w: number;
  readonly dot?: undefined;
  readonly r?: undefined;
}

export interface DotStrokeSpec {
  readonly id: string;
  readonly dot: readonly [number, number];
  readonly r: number;
  readonly d?: undefined;
  readonly w?: undefined;
}

export type StrokeSpec = PathStrokeSpec | DotStrokeSpec;

export interface CenterlinePoint {
  x: number;
  y: number;
  nx: number;
  ny: number;
  t: number;
  w: number;
}

export interface CenterlineResult {
  pts: CenterlinePoint[];
  len: number;
}

export interface CleSignatureView {
  readonly w: number;
  readonly h: number;
}

export interface CleSignatureGeometry {
  readonly view: CleSignatureView;
  readonly strokes: readonly StrokeSpec[];
  skew: (x: number, y: number) => Point2D;
  width: (base: number, dirY: number, t: number, tailLong?: boolean) => number;
  centerline: (stroke: PathStrokeSpec, host?: SVGElement | null, step?: number) => CenterlineResult;
  outline: (host?: SVGElement | null) => string[];
}

export const CLE_SIGNATURE_VIEW: CleSignatureView = Object.freeze({ w: 200, h: 96 });
export const VIEW: CleSignatureView = CLE_SIGNATURE_VIEW;

export const CLE_SIGNATURE_SLANT = Math.tan((12 * Math.PI) / 180);
export const CLE_SIGNATURE_BASE = 64;

export function skewSignaturePoint(x: number, y: number): Point2D {
  return { x: x + (CLE_SIGNATURE_BASE - y) * CLE_SIGNATURE_SLANT, y };
}
export const skew = skewSignaturePoint;

export const CLE_SIGNATURE_STROKES: readonly StrokeSpec[] = Object.freeze([
  // C：右上起笔带小钩，逆时针大弧，收笔上挑
  Object.freeze({
    id: "C",
    d: "M55 25C53 17 44 13 34 16C20 20 12 36 15 52C18 67 33 74 47 68C53 65 57 60 59 55",
    w: 5.2,
  }),
  Object.freeze({ id: "d1", dot: Object.freeze([67, 64] as const), r: 3.9 }),
  // l·e 连笔：从基线入笔，l 上冲成环，落下接 e 的小环，再甩出花式下划线回勾到字底
  Object.freeze({
    id: "le",
    d:
      "M73 64C82 55 95 37 97 24C98.5 14 91 11 88 19C84 30 85 50 88 59C90 65 96 66 102 61" +
      "C108 56 118 50 118 44C118 39 111 38 107 44C103 51 104 62 113 65C120 67 128 63 134 59" +
      "C142 54 157 55 161 61C164 66 152 73 120 76.5C88 79.5 50 78 24 84",
    w: 4.6,
  }),
  Object.freeze({ id: "d2", dot: Object.freeze([168, 64] as const), r: 3.9 }),
]);
export const STROKES: readonly StrokeSpec[] = CLE_SIGNATURE_STROKES;
export const strokes: readonly StrokeSpec[] = CLE_SIGNATURE_STROKES;

const SVG_NS = "http://www.w3.org/2000/svg";

function createPathElement(d: string, doc: Document): SVGPathElement {
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", d);
  return path;
}

// 笔压：下行重、上行轻；入锋由细到粗、出锋渐细（花式下划线拖成发丝）
export function signatureStrokeWidth(
  base: number,
  dirY: number,
  t: number,
  tailLong = false,
): number {
  const down = Math.max(0, dirY);
  let w = base * (0.16 + 1.12 * down ** 1.4 + 0.12 * (1 - Math.abs(dirY)));
  w *= 0.35 + 0.65 * Math.min(1, t / 0.06);
  const tail = tailLong ? 0.58 : 0.85;
  if (t > tail) {
    w *= 1 - 0.9 * ((t - tail) / (1 - tail)) ** 1.2;
  }
  return Math.max(0.35, w);
}
export const width = signatureStrokeWidth;

/**
 * Pure-math fallback sampler for cubic Bezier paths (M x y (C x1 y1 x2 y2 x y)*)
 * used when DOM SVGPathElement geometry methods are unavailable (e.g. jsdom).
 */
function sampleCubicFallback(d: string): {
  length: number;
  pointAtLength: (s: number) => Point2D;
} {
  const nums = (d.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number);
  const flat: number[] = [nums[0] ?? 0, nums[1] ?? 0];
  let x = flat[0];
  let y = flat[1];
  for (let j = 2; j + 5 < nums.length; j += 6) {
    for (let k = 1; k <= 48; k++) {
      const t = k / 48;
      const m = 1 - t;
      const a = m * m * m;
      const b = 3 * m * m * t;
      const c = 3 * m * t * t;
      const e = t * t * t;
      flat.push(
        a * x + b * nums[j] + c * nums[j + 2] + e * nums[j + 4],
        a * y + b * nums[j + 1] + c * nums[j + 3] + e * nums[j + 5],
      );
    }
    x = nums[j + 4];
    y = nums[j + 5];
  }
  const n = flat.length / 2;
  const acc = new Float64Array(n);
  for (let k = 1; k < n; k++) {
    acc[k] =
      acc[k - 1] + Math.hypot(flat[k * 2] - flat[k * 2 - 2], flat[k * 2 + 1] - flat[k * 2 - 1]);
  }
  const length = acc[n - 1] ?? 0;
  return {
    length,
    pointAtLength(s: number): Point2D {
      const clamped = Math.max(0, Math.min(length, s));
      let lo = 0;
      let hi = n - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (acc[mid] <= clamped) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      const span = acc[hi] - acc[lo] || 1;
      const f = Math.max(0, Math.min(1, (clamped - acc[lo]) / span));
      return {
        x: flat[lo * 2] + (flat[hi * 2] - flat[lo * 2]) * f,
        y: flat[lo * 2 + 1] + (flat[hi * 2 + 1] - flat[lo * 2 + 1]) * f,
      };
    },
  };
}

// Sampling a stroke takes thousands of getPointAtLength calls, and every new
// space asks again for the same fixed strokes. Callers only read the result.
const sampledStrokes = new Map<string, CenterlineResult>();

function strokeKey(stroke: PathStrokeSpec, step: number) {
  return `${stroke.id}|${stroke.w}|${step}|${stroke.d}`;
}

// Yield at point boundaries so an idle slice and an immediate render can
// use exactly the same native path samples, normals and pen pressure.
function* sampleStroke(
  stroke: PathStrokeSpec,
  sampleStep: number,
  totalLen: number,
  getPoint: (s: number) => Point2D,
): Generator<CenterlinePoint> {
  const n = Math.max(24, Math.round(totalLen / sampleStep));
  for (let i = 0; i <= n; i++) {
    const s = (i / n) * totalLen;
    const aRaw = getPoint(s);
    const bRaw = getPoint(Math.min(totalLen, s + 0.7));
    const cRaw = i === n ? getPoint(Math.max(0, s - 0.7)) : null;
    const a = skewSignaturePoint(aRaw.x, aRaw.y);
    const b = skewSignaturePoint(bRaw.x, bRaw.y);
    const c = cRaw ? skewSignaturePoint(cRaw.x, cRaw.y) : null;
    let tx = c ? a.x - c.x : b.x - a.x;
    let ty = c ? a.y - c.y : b.y - a.y;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    yield {
      x: a.x,
      y: a.y,
      nx: -ty,
      ny: tx,
      t: i / n,
      w: signatureStrokeWidth(stroke.w, ty, i / n, stroke.id === "le"),
    };
  }
}

export function* prepareSignatureSamples(doc: Document): Generator<void> {
  // Only the two resolutions used by outline() and CleSpace.buildSignature().
  // Keep the measuring path detached: warming must never dirty chat layout.
  for (const step of [0.8, 0.5]) {
    for (const stroke of CLE_SIGNATURE_STROKES) {
      if (stroke.dot) {
        continue;
      }
      const key = strokeKey(stroke, step);
      if (sampledStrokes.has(key)) {
        continue;
      }
      const path = createPathElement(stroke.d, doc);
      const len = path.getTotalLength?.();
      if (!(len > 0) || !Number.isFinite(len) || !path.getPointAtLength) {
        return;
      }
      const pts: CenterlinePoint[] = [];
      for (const point of sampleStroke(stroke, step, len, (s) => path.getPointAtLength(s))) {
        pts.push(point);
        yield;
        // A real request always wins. Never publish or overwrite a partial line.
        if (sampledStrokes.has(key)) {
          break;
        }
      }
      if (!sampledStrokes.has(key)) {
        sampledStrokes.set(key, { len, pts });
      }
    }
  }
}

export function computeDomCenterline(
  stroke: PathStrokeSpec,
  host?: SVGElement | null,
  step = 0.8,
): CenterlineResult {
  const sampleStep = step || 0.8;
  const key = host ? strokeKey(stroke, sampleStep) : "";
  const known = key ? sampledStrokes.get(key) : undefined;
  if (known) {
    return known;
  }
  let totalLen: number;
  let getPoint: (s: number) => Point2D;
  let cleanup: (() => void) | null = null;

  if (host) {
    const doc = host.ownerDocument;
    const el = createPathElement(stroke.d, doc);
    host.append(el);
    cleanup = () => {
      el.remove();
    };
    if (typeof el.getTotalLength === "function" && typeof el.getPointAtLength === "function") {
      totalLen = el.getTotalLength();
      getPoint = (s: number) => {
        const pt = el.getPointAtLength(s);
        return { x: pt.x, y: pt.y };
      };
    } else {
      const fallback = sampleCubicFallback(stroke.d);
      totalLen = fallback.length;
      getPoint = fallback.pointAtLength;
    }
  } else {
    const fallback = sampleCubicFallback(stroke.d);
    totalLen = fallback.length;
    getPoint = fallback.pointAtLength;
  }

  try {
    const pts = Array.from(sampleStroke(stroke, sampleStep, totalLen, getPoint));
    const result = { pts, len: totalLen };
    if (key && totalLen > 0) {
      sampledStrokes.set(key, result);
    }
    return result;
  } finally {
    cleanup?.();
  }
}
export const centerline = computeDomCenterline;

export function buildSignatureOutline(host?: SVGElement | null): string[] {
  return CLE_SIGNATURE_STROKES.map((s) => {
    if (s.dot) {
      const r = s.r;
      const q = skewSignaturePoint(s.dot[0], s.dot[1]);
      return `M${q.x - r} ${q.y}a${r} ${r * 0.86} -28 1 0 ${2 * r} 0a${r} ${r * 0.86} -28 1 0 ${-2 * r} 0Z`;
    }
    const { pts } = computeDomCenterline(s, host);
    const left: string[] = [];
    const right: string[] = [];
    for (const p of pts) {
      left.push(`${(p.x + (p.nx * p.w) / 2).toFixed(2)} ${(p.y + (p.ny * p.w) / 2).toFixed(2)}`);
      right.push(`${(p.x - (p.nx * p.w) / 2).toFixed(2)} ${(p.y - (p.ny * p.w) / 2).toFixed(2)}`);
    }
    return `M${left.join("L")}L${right.toReversed().join("L")}Z`;
  });
}
export const outline = buildSignatureOutline;

export const CLE_SIGNATURE: CleSignatureGeometry = Object.freeze({
  view: CLE_SIGNATURE_VIEW,
  skew: skewSignaturePoint,
  strokes: CLE_SIGNATURE_STROKES,
  outline: buildSignatureOutline,
  centerline: computeDomCenterline,
  width: signatureStrokeWidth,
});
