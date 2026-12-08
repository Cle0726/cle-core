/* cle-classic:v1 —— 原有的形态，原样搬到连笔引擎里
 *
 *   think  思绪流：∞ 形流线两瓣轮流鼓起，念头追赶、核心心跳   read   铺成倾斜书页，扫描光逐行掠过
 *   write  羽毛笔按笔顺书写签名（循环）      edit   体素化分层错位，e 炸开重组
 *   done   落款：羽毛笔快速签名 → 句点墨晕 → 光沿笔顺流过 → 羽毛化开 → 收拢为矢量签名
 *
 * 公式、随机分布都和原来着色器里的一样，停下来时是同一堆点；只是点和粒子的对应关系按笔顺排过，
 * 于是进出这些形态时也是一根线在变。
 */

import type { CleInkForm } from "./forms.ts";
import {
  ALPHA,
  GLOW,
  SIZE,
  STRIDE,
  TAU,
  VIEW,
  W,
  X,
  Y,
  Z,
  assign,
  buildTimeline,
  clamp,
  fract,
  lerp,
  smooth,
  viewX,
  viewY,
  worldX,
  worldY,
  type BuiltSignature,
  type ParticleBuffers,
  type SignatureTimeline,
} from "./kit.ts";
import type { Point2D } from "./signature-geometry.ts";

// The legacy laolao-cle-classic.js writes this literal (not Math.PI) in four arcs; kept so
// the particle positions match the injection exactly.
// oxlint-disable-next-line approx-constant -- the injection's own value, ported verbatim
const ARC_PI = 3.14159;

// 原着色器 hash() 在显卡上算出来的值。JS 的双精度 sin 算不出同样的数，所以直接记下来
const READ_LEN = [0.2036, 0.4258, 0.8633, 0.1748, 0.7578, 0.8789].map((h) => 0.55 + 0.45 * h);
const FORKED = [new Set([51]), new Set([17, 29, 42, 47, 51])]; // 分叉的羽枝：左、右
const hash = (n: number): number => fract(Math.sin(n) * 43758.5453);
const step = (edge: number, x: number): number => (x < edge ? 0 : 1);
const ease = (x: number): number => x * x * (3 - 2 * x);

export interface CleDoneFormFx {
  ring: number;
  ringAlpha: number;
  alpha: number;
  paper: number;
  settled: boolean;
}

export interface CleDoneForm extends CleInkForm {
  readonly fx: CleDoneFormFx;
}

export interface ClassicFormsOptions {
  P: ParticleBuffers;
  sig: BuiltSignature;
  out: Float32Array;
}

export interface ClassicFormsResult {
  idle: CleInkForm;
  think: CleInkForm;
  read: CleInkForm;
  edit: CleInkForm;
  write: CleInkForm;
  done: CleDoneForm;
  ringAt: Point2D;
}

export function classicForms({ P, sig, out }: ClassicFormsOptions): ClassicFormsResult {
  const { n, seed, text } = P;
  const sx = (i: number): number => seed[i * 4];
  const sy = (i: number): number => seed[i * 4 + 1];
  const sz = (i: number): number => seed[i * 4 + 2];
  const sw = (i: number): number => seed[i * 4 + 3];
  const all = Array.from({ length: n }, (_, i) => i);
  const identity = (): Int32Array => Int32Array.from(all);

  // 世界坐标写回画布坐标：和其它形态在同一个空间里插值
  function world(i: number, x: number, y: number, z: number, g: number, dens = 1, size = 1): void {
    const o = i * STRIDE;
    out[o + X] = viewX(x);
    out[o + Y] = viewY(y);
    out[o + Z] = z;
    out[o + W] = 0;
    out[o + GLOW] = g;
    out[o + ALPHA] = dens;
    out[o + SIZE] = size;
  }

  /* 待机：签名本身（中心线 + 笔宽） */
  const idle: CleInkForm = {
    place(i) {
      const o = i * STRIDE;
      const dot = P.width[i] === 0;
      out[o + X] = dot ? viewX(text[i * 3]) : P.cx[i];
      out[o + Y] = dot ? viewY(text[i * 3 + 1]) : P.cy[i];
      out[o + Z] = text[i * 3 + 2];
      out[o + W] = P.width[i];
    },
  };

  /* 思考：思绪流。两瓣轮流鼓起，两颗念头追赶，穿过交叉点时点亮核心 */
  const thinkSeed = identity();
  // C 走左瓣（和 C 一样逆时针），l·e·下划线走右瓣；核心和火花不动
  assign(
    thinkSeed,
    all.filter((i) => sw(i) >= 0.26),
    (i) => fract(sx(i) + 0.5),
  );
  const cX = Math.cos(0.42);
  const sX = Math.sin(0.42);
  const cY = Math.cos(-0.1);
  const sY = Math.sin(-0.1);
  let weigh = 0;
  let beat = 0;
  let flash = 0;
  let h1 = 0;
  let h2 = 0;
  let px = 0;
  let py = 0;
  let pz = 0;

  function thinkPath(s: number, t: number): void {
    const a = s * TAU;
    const side = Math.sin(a);
    px = 3.25 * side * (1 + 0.17 * weigh * side);
    py = 1.22 * Math.sin(2 * a) * (1 + 0.22 * weigh * side) + 0.13 * Math.sin(a * 6 - t * 3.6);
    pz = 0.9 * Math.cos(2 * a);
  }

  function tilted(
    i: number,
    x: number,
    y: number,
    z: number,
    g: number,
    d: number,
    size: number,
  ): void {
    const x1 = cY * x + sY * z;
    const z1 = -sY * x + cY * z;
    world(i, x1, cX * y - sX * z1, sX * y + cX * z1, g, d, size);
  }

  const think: CleInkForm = {
    seeds: thinkSeed,
    frame(t) {
      weigh = Math.sin(t * 1.05);
      const ph = fract(t / 1.3);
      beat = Math.exp(-(((ph - 0.08) * 15) ** 2)) + 0.6 * Math.exp(-(((ph - 0.27) * 15) ** 2));
      h1 = fract(t * 0.17);
      h2 = fract(t * 0.115 + 0.41);
      const c1 = Math.abs(fract(h1 * 2 + 0.5) - 0.5);
      const c2 = Math.abs(fract(h2 * 2 + 0.5) - 0.5);
      flash = Math.exp(-c1 * c1 * 900) + Math.exp(-c2 * c2 * 900);
    },
    place(i, t) {
      const j = thinkSeed[i];
      const a = sx(j);
      const b = sy(j);
      const c = sz(j);
      const w = sw(j);
      if (w < 0.1) {
        // 核心
        const dx = a - 0.5 + 1e-4;
        const dy = b - 0.5 + 1e-4;
        const dz = c - 0.5 + 1e-4;
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const r = (0.2 + 0.16 * beat + 0.12 * flash) * Math.sqrt(fract(w * 37.1));
        tilted(
          i,
          (dx / len) * r + 0.02 * Math.sin(t * 19 + a * 80),
          (dy / len) * r + 0.02 * Math.sin(t * 19 + b * 80),
          (dz / len) * r + 0.02 * Math.sin(t * 19 + c * 80),
          0.55 + 0.7 * beat + 0.9 * flash,
          0.9,
          1.1 + 0.4 * beat,
        );
      } else if (w < 0.26) {
        // 火花：核心 → 流线
        const k = t * (0.5 + 0.35 * a) + c;
        const f = fract(k);
        const e = 1 - (1 - f) ** 3;
        const arc = Math.sin(f * ARC_PI);
        thinkPath(fract(b + Math.floor(k) * 0.618), t);
        tilted(
          i,
          px * e,
          py * e + 0.5 * (a - 0.5) * arc,
          pz * e + 0.7 * (b - 0.5) * arc,
          0.3 + 1.1 * (1 - f),
          smooth(0, 0.06, f) * (1 - smooth(0.7, 1, f)) * 0.85,
          0.75,
        );
      } else {
        // 流线
        let s = fract(a + t * 0.06);
        s = fract(s + 0.035 * Math.sin(TAU * (2 * s - t * 0.32)));
        const d1 = fract(h1 - s);
        const d2 = fract(h2 - s);
        const lead = Math.max(Math.exp(-(1 - d1) * 70), Math.exp(-(1 - d2) * 70));
        const hot = Math.max(Math.exp(-d1 * 16), Math.exp(-d2 * 16));
        const spread = 1 - 0.6 * hot;
        thinkPath(s, t);
        tilted(
          i,
          px,
          py + (b - 0.5) * 0.24 * spread,
          pz + (c - 0.5) * 0.24 * spread,
          0.1 + 1.25 * hot + 0.6 * lead,
          0.45 + 0.55 * Math.max(hot, lead),
          0.85 + 0.75 * hot,
        );
      }
    },
  };

  /* 读：倾斜书页。笔顺对应成一行行来回折的连续折线 */
  const readSeed = identity();
  assign(readSeed, all, (i) => {
    const line = Math.floor(sy(i) * 6);
    return line + (line % 2 ? 1 - sx(i) : sx(i)) * 0.999;
  });
  const rc = Math.cos(-0.32);
  const rs = Math.sin(-0.32);
  const yc = Math.cos(-0.42);
  const ys = Math.sin(-0.42);
  let cur = 0;
  let along = 0;
  const read: CleInkForm = {
    seeds: readSeed,
    frame(t) {
      cur = Math.floor(t * 0.7) % 6;
      along = fract(t * 0.7);
    },
    place(i) {
      const j = readSeed[i];
      const line = Math.min(5, Math.floor(sy(j) * 6));
      const len = READ_LEN[line];
      const u = sx(j) * len;
      const x = (u + Math.floor(u * 9) * 0.012 - 0.5) * 6.2;
      const scan = lerp(-3.3, 3.3 * len, along);
      const here = line === cur;
      const hot = here ? smooth(0.75, 0, Math.abs(x - scan)) : 0;
      const read0 = step(line, cur - 0.5) + (here ? step(x, scan) : 0);
      const y = (2.5 - line) * 0.42 + hot * 0.08;
      const z = (sz(j) - 0.5) * 0.06 + hot * 0.55;
      const y1 = rc * y - rs * z;
      const z1 = rs * y + rc * z;
      world(i, yc * x + ys * z1, y1 + 0.1, -ys * x + yc * z1, hot + read0 * 0.12);
    },
  };

  /* 改：体素化分层错位，e 炸开重组 */
  const cell = 0.2;
  let burst = 0;
  const edit: CleInkForm = {
    frame(t) {
      burst = smooth(0.15, 0.85, 0.5 + 0.5 * Math.sin(t * 2.1));
    },
    place(i, t) {
      const ax = text[i * 3];
      const ay = text[i * 3 + 1];
      const az = text[i * 3 + 2];
      const row = Math.floor(ay / 0.55);
      const ph = t * 1.8 + row * 1.9;
      let x = Math.floor(ax / cell) * cell + cell * 0.5;
      let y = Math.floor(ay / cell) * cell + cell * 0.5;
      let z = Math.floor(az / cell) * cell + cell * 0.5;
      let g = 0.15;
      let d = 1;
      x += Math.sin(ph) * 0.22 * (((row % 2) + 2) % 2);
      z += Math.cos(ph) * 0.45;
      if (P.letter[i] === 2) {
        const k = burst * burst;
        x += (sx(i) - 0.5) * 1.5 * k;
        y += (sy(i) - 0.5) * 1.5 * k;
        z += (sz(i) - 0.5) * 2.4 * k;
        g = 0.3 + burst * 0.4;
        d = 1 - burst * 0.55;
      }
      world(i, x, y, z, g, d);
    },
  };

  /* 写与落款 */
  const quillSeed = identity();
  // 羽毛从上往下铺：C 去羽梢，下划线落到笔尖
  assign(
    quillSeed,
    all.filter((i) => Boolean(P.quill[i])),
    (i) => {
      const k = sx(i);
      const b = sy(i);
      if (k < 0.09) {
        return 3 + (1 - b) * 0.99; // 笔尖
      }
      if (k < 0.21) {
        return 2 + (1 - b) * 0.99; // 羽杆
      }
      return sz(i) < 0.58 ? (1 - b) * 0.99 : 1 + b * 0.99; // 左羽片向下、右羽片向上
    },
  );
  const loopTL = buildTimeline(sig, 1, true);
  const signTL = buildTimeline(sig, 2, false);
  const signEnd = signTL.end + 0.55;
  // 从签名变进来时 C 已经在纸上：笔从 l 起笔接着写，不先缩成一个点再从头来
  const resumeStep = loopTL.steps.find((s) => s.kind === "air" && s.to === 2);
  const resume = resumeStep ? resumeStep.t1 : 0;
  const segs = sig.segs;
  const last = segs.length - 1;
  const penState = { x: 0, y: 2, z: 0, press: 0, write: 1.1, ink: 1 };
  const prev = { x: 0, y: 0 };
  const drag = { x: 0, y: 0 };
  const qm = new Float64Array(9);

  function point(k: number, f: number, to: Point2D): Point2D {
    const s = segs[k];
    const p = s.dot ? s.c : s.pts[clamp(Math.round(f * (s.pts.length - 1)), 0, s.pts.length - 1)];
    to.x = worldX(p.x);
    to.y = worldY(p.y);
    return to;
  }

  const a0: Point2D = { x: 0, y: 0 };
  const b0: Point2D = { x: 0, y: 0 };

  function penAt(tl: SignatureTimeline, time: number): void {
    // 笔顺 → 笔尖位置、笔压、已写进度
    const t = Number.isFinite(tl.period) ? time % tl.period : time;
    let st = tl.steps[tl.steps.length - 1];
    for (const s of tl.steps) {
      if (t < s.t1) {
        st = s;
        break;
      }
    }
    const f = clamp((t - st.t0) / (st.t1 - st.t0));
    penState.press = 1;
    penState.write = 0;
    penState.ink = 1;
    switch (st.kind) {
      case "enter": {
        point(0, 0, penState);
        penState.press = ease(f);
        break;
      }
      case "draw": {
        const s = segs[st.seg];
        const k = ease(f) * 0.2 + f * 0.8;
        point(st.seg, k, penState);
        penState.write = s.o0 + (s.o1 - s.o0) * k;
        penState.press = 0.85 + 0.15 * Math.sin(f * Math.PI);
        break;
      }
      case "dab": {
        const s = segs[st.seg];
        point(st.seg, 0, penState);
        penState.write = s.o0 + (s.o1 - s.o0) * ease(f);
        penState.press = Math.sin(f * Math.PI) * 1.25;
        break;
      }
      case "air": {
        point(st.from, 1, a0);
        point(st.to, 0, b0);
        penState.x = lerp(a0.x, b0.x, ease(f));
        penState.y = lerp(a0.y, b0.y, ease(f));
        penState.write = segs[st.from].o1;
        penState.press = 1 - Math.sin(f * Math.PI) * 1.1;
        break;
      }
      case "hold": {
        point(last, 1, penState);
        penState.write = 1.02;
        penState.press = Math.max(0, 1 - f * 3);
        break;
      }
      case "leave": {
        point(last, 1, penState);
        penState.x += ease(f) * 1.2;
        penState.y += ease(f) * 0.6;
        penState.write = 1.02;
        penState.press = 0;
        break;
      }
      default: {
        point(last, 1, a0);
        point(0, 0, b0);
        penState.x = lerp(a0.x + 1.2, b0.x, ease(f));
        penState.y = lerp(a0.y + 0.6, b0.y, ease(f));
        penState.write = 1.02;
        penState.press = 0;
        penState.ink = 1 - ease(f);
      }
    }
    penState.press = Math.max(0, penState.press);
  }

  function holdPen(tl: SignatureTimeline, t: number, dt: number, from: number): void {
    penAt(tl, Math.max(0, t + from));
    if (dt > 0 && t > dt) {
      const vx = (penState.x - prev.x) / dt;
      const vy = (penState.y - prev.y) / dt;
      const k = Math.min(1, dt * 8);
      drag.x += (clamp(vx * 0.22, -1, 1) - drag.x) * k;
      drag.y += (clamp(vy * 0.22, -1, 1) - drag.y) * k;
    } else {
      drag.x = 0;
      drag.y = 0;
    }
    prev.x = penState.x;
    prev.y = penState.y;
    // rotZ · rotX · rotY
    const rz = -0.86 - drag.x * 0.14;
    const rx = -0.22 + drag.y * 0.1;
    const ry = 0.35 + Math.sin(t * 0.8) * 0.3;
    const cosZ = Math.cos(rz);
    const sinZ = Math.sin(rz);
    const cosX = Math.cos(rx);
    const sinX = Math.sin(rx);
    const cosY = Math.cos(ry);
    const sinY = Math.sin(ry);
    qm[0] = cosZ * cosY - sinZ * sinX * sinY;
    qm[1] = -sinZ * cosX;
    qm[2] = cosZ * sinY + sinZ * sinX * cosY;
    qm[3] = sinZ * cosY + cosZ * sinX * sinY;
    qm[4] = cosZ * cosX;
    qm[5] = sinZ * sinY - cosZ * sinX * cosY;
    qm[6] = -cosX * sinY;
    qm[7] = sinX;
    qm[8] = cosX * cosY;
  }

  let sweep = -1;
  let released = 0;

  function writing(i: number, t: number): void {
    // 已写出的墨
    const order = P.order[i];
    const seedX = sx(i);
    const dry = smooth(0.8, 1, P.local[i]) * step(0.5, hash(seedX * 91));
    let dens = penState.ink * (1 - dry * 0.7);
    let g =
      smooth(0.05, 0, penState.write - order) * 1.1 +
      smooth(0.045, 0, Math.abs(order - sweep)) * 1.4;
    let x = text[i * 3] + 0.006 * Math.sin(t * 0.9 + seedX * 40);
    let y = text[i * 3 + 1] + 0.006 * Math.cos(t * 0.7 + sy(i) * 40);
    let z = text[i * 3 + 2] + 0.006 * Math.sin(t * 0.8 + sz(i) * 40);
    if (!P.quill[i]) {
      if (order > penState.write) {
        // 未写到：藏在笔尖
        x = penState.x;
        y = penState.y;
        z = penState.z;
        g = 0;
        dens = 0;
      }
      world(i, x, y, z, g, dens);
      return;
    }
    // 羽毛笔：笔尖、羽杆、56 根离散羽枝
    const j = quillSeed[i];
    const k = sx(j);
    const b = sy(j);
    const c = sz(j);
    const w = sw(j);
    let qx: number;
    let qy: number;
    let qz: number;
    let qg: number;
    let qd: number;
    if (k < 0.09) {
      const h = b * 0.34;
      const r = 0.055 * (h / 0.34);
      const side = c < 0.5 ? -1 : 1;
      qx = side * (r * (0.35 + 0.65 * w) + 0.006 * smooth(0, 0.22, h)) * (1 + penState.press * 0.8);
      qy = h;
      qz = (w - 0.5) * 0.012;
      qg = 0.95 * (1 - h / 0.34);
      qd = 0.95;
    } else if (k < 0.21) {
      const h = 0.3 + b * 3.3;
      const a = c * TAU;
      qx = (0.06 * h * h) / 3.4 + Math.cos(a) * 0.018;
      qy = h;
      qz = Math.sin(a) * 0.018;
      qd = 0.7;
      qg = 0.1;
    } else {
      const left = c < 0.58;
      const side = left ? -1 : 1;
      const bi = Math.floor(b * 56);
      const f = (bi + 0.5) / 56;
      const y0 = 0.62 + f * 2.85;
      const width =
        (left ? 0.74 : 0.4) *
        Math.sin(ARC_PI * Math.min(1, f * 1.02 + 0.04)) ** 0.55 *
        (1 - 0.18 * f);
      const u = fract(w * 7.13);
      const barbLen = width * u * (FORKED[left ? 0 : 1].has(bi) ? 0.55 : 1);
      qx = (0.06 * y0 * y0) / 3.4 + side * barbLen;
      qy = y0 + barbLen * 0.55 + u * u * width * 0.22;
      qz = Math.sin(u * ARC_PI) * 0.04 * side + (hash(bi * 3.1) - 0.5) * 0.03;
      qd = 0.62 + 0.3 * (1 - u);
      qg = 0.04;
    }
    qx = (qx + Math.sin(t * 3 + qy * 2) * 0.01 * qy) * 1.5;
    qy *= 1.5;
    qz *= 1.5;
    const lifted = 1 - penState.press;
    let fx = penState.x + qm[0] * qx + qm[1] * qy + qm[2] * qz;
    let fy = penState.y + lifted * 0.3 + qm[3] * qx + qm[4] * qy + qm[5] * qz;
    let fz = penState.z + lifted * 0.22 + qm[6] * qx + qm[7] * qy + qm[8] * qz;
    if (released > 0) {
      // 羽毛一缕缕化开，落回笔画
      const m = smooth(b * 0.5, b * 0.5 + 0.5, released);
      const puff = Math.sin(m * ARC_PI) * 0.9;
      fx = lerp(fx, x, m) + puff * (sx(j) - 0.5);
      fy = lerp(fy, y, m) + puff * (b - 0.5);
      fz = lerp(fz, z, m) + puff * (c - 0.5);
      qg = lerp(qg, g, m);
      qd = lerp(qd, dens, m);
    }
    world(i, fx, fy, fz, qg, qd, 0.58);
  }

  const write: CleInkForm = {
    live: true,
    seeds: quillSeed,
    frame(t, dt) {
      holdPen(loopTL, t, dt, resume);
      sweep = -1;
      released = 0;
    },
    place: writing,
  };

  const doneFx: CleDoneFormFx = { ring: 0.05, ringAlpha: 0, alpha: 1, paper: 0, settled: false };
  const done: CleDoneForm = {
    live: true,
    seeds: quillSeed,
    fx: doneFx,
    frame(t, dt) {
      holdPen(signTL, t, dt, -0.5);
      const d = t - signEnd;
      const r = clamp(d / 0.9);
      const power2 = (x: number): number => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);
      const s = clamp((d - 0.1) / 1.1);
      sweep = d < 0.1 ? -1 : -0.05 + 1.13 * (0.5 - 0.5 * Math.cos(Math.PI * s));
      released = power2(clamp((d - 0.55) / 0.9));
      doneFx.ring = 0.05 + 1.55 * (1 - (1 - r) * (1 - r));
      doneFx.ringAlpha = d < 0 ? 0 : 0.9 * (1 - r * r);
      doneFx.paper = clamp((d - 1.45) / 0.5);
      doneFx.alpha = 1 - clamp((d - 1.55) / 0.6);
      doneFx.settled = d >= 2.2;
    },
    place: writing,
  };

  const lastSeg = segs[last];
  const dot = lastSeg.dot ? lastSeg.c : lastSeg.pts[lastSeg.pts.length - 1];
  return {
    idle,
    think,
    read,
    edit,
    write,
    done,
    ringAt: { x: (dot.x - VIEW.cx) / VIEW.scale, y: -(dot.y - VIEW.cy) / VIEW.scale },
  };
}
