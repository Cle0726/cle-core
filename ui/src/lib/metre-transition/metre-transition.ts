/* laolao-metre-transition —— typed 版本。
 * 逐字迁自 /Users/Admin/pinkie-mac/tmp-src/metre-transition.js（217 行，2026-11-24 第九版）。
 * 保留原始时间线数值、像素图形常量与绘制逻辑；仅做 TypeScript 化与依赖注入——
 * 所有 window / document / matchMedia / performance / requestAnimationFrame / CustomEvent 访问
 * 都通过 createMetreTransition(deps) 的 deps 传入，不直接触碰全局对象（便于测试注入假对象）。 */

export interface Palette {
  bg: string;
  line: string;
  on: string;
  dim: string;
  accent: string;
  lamp: string;
  warm: string;
}

export interface MetreDeps {
  win: Window & Pick<typeof globalThis, "MutationObserver" | "ResizeObserver" | "CustomEvent">;
  doc: Document;
}

export interface Point {
  x: number;
  y: number;
}

export interface PlayResult {
  overlay: HTMLElement;
  ready: Promise<void>;
  covered: Promise<void>;
  waiting: () => void;
  finish: () => Promise<void>;
  abort: () => void;
}

export interface LeaveHandoff {
  hold: Promise<void>;
  intro: number;
}

export interface LeaveResult {
  overlay: HTMLElement;
  covered: Promise<void>;
  release: () => void;
  handoff: LeaveHandoff;
}

export interface MetreTransition {
  play: () => PlayResult | null;
  leave: (to?: string) => LeaveResult | null;
}

// 13×11 的像素 M（和 laolao-metre-brand.js 的 LOGO 同一张图；@ = 摆锤的位置，这里另画会摆的摆）
export const LOGO: readonly string[] = [
  "...##...##...",
  "...##...##...",
  "...##...##...",
  "..#..#.@@.#..",
  "..#..#.@@.#..",
  "..#..#.#..#..",
  "..#...#...#..",
  ".#....#....#.",
  ".#....#....#.",
  ".#....#....#.",
  "#############",
];

// 音符头；落地那一下压扁成矮一格、宽两格
export const HEAD: readonly string[] = [".##.", "####", ".##."];
export const SQUASH: readonly string[] = [".####.", "######"];

// 时间线（毫秒）。进场 = 第 1 版原样；离场：合上、收拍、音符一个个离开（隔 HOP）、五线收拢、收空
export const COVER = 380;
export const OPEN = 420;
export const B = 250;
export const FIRST = 450;
export const HOLD = 1250;
export const CLOSE = 280;
export const CUT = 360;
export const HOP = 60;
export const CLEAR = 540;
export const GONE = 760;
export const CUE = 620;
export const INTRO = 100;

export function palette(dark: boolean): Palette {
  return dark
    ? {
        bg: "#151514",
        line: "#6E6B63",
        on: "#ECEAE4",
        dim: "#34332F",
        accent: "#93A5EE",
        lamp: "#E9C77A",
        warm: "255,214,140",
      }
    : {
        bg: "#F7F6F3",
        line: "#9C988F",
        on: "#1B1A18",
        dim: "#DDDAD3",
        accent: "#2F4BB0",
        lamp: "#D89A2C",
        warm: "232,168,60",
      };
}

export function clamp(v: number, a = 0, b = 1): number {
  return Math.max(a, Math.min(b, v));
}

export function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

export function easeOut(t: number): number {
  return 1 - (1 - t) ** 3;
}

export function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

export function backOut(t: number, s = 2): number {
  return 1 + (s + 1) * (t - 1) ** 3 + s * (t - 1) ** 2;
}

interface TimedPoint extends Point {
  t: number;
}

interface TrailPoint extends Point {
  t: number;
}

interface ScoreState {
  t: number;
  ex: number;
  dyTop: number;
  dyBot: number;
  open: number;
}

interface ScoreHandle {
  overlay: HTMLElement;
  st: ScoreState;
  paint: () => void;
  mid: number;
  H: number;
}

export function createMetreTransition(deps: MetreDeps): MetreTransition {
  const { win, doc } = deps;
  const root = doc.documentElement;

  const isReduced = (): boolean =>
    root.hasAttribute("data-pinkie-reduce-motion") ||
    Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

  const isDark = (): boolean =>
    root.getAttribute("data-theme") === "dark" || root.hasAttribute("data-pinkie-night");

  const wait = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      win.setTimeout(resolve, ms);
    });
  const frame = (): Promise<void> =>
    doc.hidden
      ? wait(32)
      : new Promise((resolve) => {
          win.requestAnimationFrame(() => resolve());
        });

  function buildScore(label: string): ScoreHandle | null {
    if (isReduced()) {
      return null;
    }
    const overlay = doc.createElement("section");
    overlay.className = "pk-metre-transition";
    overlay.setAttribute("role", "status");
    overlay.setAttribute("aria-live", "polite");
    overlay.setAttribute("aria-label", label);
    const cv = doc.createElement("canvas") as HTMLCanvasElement;
    const ctx = cv.getContext?.("2d");
    if (!ctx) {
      return null;
    }
    const g = ctx;
    overlay.append(cv);
    Object.assign(overlay.style, {
      position: "fixed",
      inset: "0",
      zIndex: "2147483000",
      pointerEvents: "auto",
      background: "transparent",
    });
    Object.assign(cv.style, {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      display: "block",
    });
    doc.body.append(overlay);
    const W = win.innerWidth,
      H = win.innerHeight,
      dpr = Math.min(2, win.devicePixelRatio || 1);
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const C = palette(isDark());
    const P = Math.max(4, Math.round(Math.min(W, H) / 140));
    const sn = (v: number): number => Math.round(v / P) * P;
    const GAP = 3 * P,
      TH = Math.max(1, Math.round(P / 2));
    const mid = sn(H / 2);
    const lineY = [-2, -1, 0, 1, 2].map((k) => mid + k * GAP);
    const sx0 = sn(W * 0.16),
      sx1 = sn(W * 0.84),
      cx = sn(W / 2);
    const LS = Math.max(2, Math.round((4 * GAP + 2 * P) / 11));
    const lx = sx0 + 2 * P,
      ly = Math.round(mid - (11 * LS) / 2),
      clefEnd = lx + 13 * LS + 3 * P;
    const barX = sn(clefEnd + (sx1 - clefEnd) * 0.7);
    const notesX = [0, 1, 2, 3].map((k) => sn(clefEnd + ((barX - clefEnd) * (k + 0.5)) / 4));
    const PITCH = [1, 3, 5, 7];
    const noteY = PITCH.map((p) => sn(lineY[4] - (p * GAP) / 2));
    const ictus = [0, 1, 2, 3].map((k) => FIRST + k * B);
    const lampY = lineY[0] - 7 * GAP;
    const trail: TrailPoint[] = [];
    const st: ScoreState = { t: 0, ex: -1, dyTop: -mid, dyBot: H - mid, open: 0 };
    const box = (x: number, y: number, w: number, h: number, color: string): void => {
      g.fillStyle = color;
      g.fillRect(x, y, w, h);
    };

    const pts: TimedPoint[] = [
      { x: clefEnd - P, y: lineY[0] - 5 * GAP, t: COVER },
      ...ictus.map((ti, k) => ({ x: notesX[k], y: noteY[k] - 2 * P, t: ti })),
      { x: barX + 2 * P, y: lineY[0] - 4 * GAP, t: ictus[3] + B },
    ];
    const rest = pts[pts.length - 1];

    function batonAt(t: number, ex: number): Point | null {
      if (ex >= 0) {
        if (ex < 120) {
          return { x: rest.x, y: sn(rest.y + Math.sin((ex / B) * Math.PI) * P) };
        }
        const u = easeInOut(clamp((ex - 120) / (CUT - 120))),
          a = Math.PI / 2 - u * Math.PI * 1.8,
          r = 2 * GAP * (1 - 0.35 * u);
        return {
          x: sn(rest.x + Math.cos(a) * r),
          y: sn(rest.y - 2 * GAP + Math.sin(a) * r + 2 * GAP * u * 0.5),
        };
      }
      if (t < pts[0].t) {
        return null;
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i],
          b = pts[i + 1];
        if (t > b.t) {
          continue;
        }
        const u = (t - a.t) / (b.t - a.t),
          x = a.x + (b.x - a.x) * easeInOut(u);
        const y =
          i === 0
            ? a.y + (b.y - a.y) * u * u
            : a.y + (b.y - a.y) * u - Math.sin(Math.PI * u ** 0.8) * 3 * GAP;
        return { x: sn(x), y: sn(y) };
      }
      return { x: rest.x, y: sn(rest.y + Math.sin(((t - rest.t) / B) * Math.PI) * P) };
    }

    function content(tArg: number, ex: number): void {
      const out = ex >= 0;
      const t = out ? 1e4 : tArg;
      const fade = 1 - clamp(st.open / 0.35);
      const shut = out ? easeInOut(clamp((ex - CLEAR) / 200)) : 0;
      const mAlpha = out ? 1 - clamp((ex - CLEAR - 60) / 140) : 1;
      let drawn = 0;
      g.globalAlpha = mAlpha;
      lineY.forEach((y, k) => {
        const p = easeOut(clamp((t - COVER - k * 24) / 260));
        if (k === 4) {
          drawn = p;
        }
        const a = sn(lerp(sx0, cx, shut)),
          b = sn(lerp(sx0 + (sx1 - sx0) * p, cx, shut));
        if (b > a) {
          box(a, y - Math.floor(TH / 2), b - a, TH, C.line);
        }
      });
      const a0 = sn(lerp(sx0, cx, shut)),
        a1 = sn(lerp(sx1, cx, shut));
      if (drawn > 0 && shut < 1) {
        box(a0, lineY[0] - Math.floor(TH / 2), TH, 4 * GAP + TH, C.line);
      }
      if (drawn * (sx1 - sx0) > barX - sx0 && barX > a0 && barX < a1) {
        box(barX, lineY[0] - Math.floor(TH / 2), TH, 4 * GAP + TH, C.line);
      }
      if (drawn >= 1 && shut < 1) {
        box(a1 - 3 * P, lineY[0], TH, 4 * GAP, C.line);
        box(a1 - P, lineY[0], P, 4 * GAP + TH, C.line);
      }
      g.globalAlpha = 1;
      notesX.forEach((x, k) => {
        if (t < COVER + 120) {
          return;
        }
        const leaveAt = CUT + (3 - k) * HOP,
          on = out ? ex < leaveAt : t >= ictus[k],
          k2 = on ? (!out && t - ictus[k] < 90 ? 1.6 : 1) : 0;
        g.globalAlpha = clamp((t - COVER - 120) / 160) * mAlpha;
        box(x - TH / 2, lampY - 3 * P, TH, 3 * P, C.dim);
        if (on) {
          const gr = g.createLinearGradient(0, lampY, 0, noteY[k]);
          gr.addColorStop(0, `rgba(${C.warm},${0.2 * k2})`);
          gr.addColorStop(1, `rgba(${C.warm},0)`);
          g.fillStyle = gr;
          g.beginPath();
          g.moveTo(x - 2 * P, lampY + 2 * P);
          g.lineTo(x + 2 * P, lampY + 2 * P);
          g.lineTo(x + 6 * P, noteY[k]);
          g.lineTo(x - 6 * P, noteY[k]);
          g.closePath();
          g.fill();
        }
        box(x - 2 * P, lampY, 4 * P, 2 * P, on ? C.lamp : C.dim);
        if (k2 > 1) {
          box(x - 3 * P, lampY + 2 * P, 6 * P, P, C.lamp);
        }
        g.globalAlpha = 1;
      });

      const lit = out
        ? 13 - Math.ceil(clamp((ex - CLEAR) / 180) * 13)
        : clamp(Math.ceil(((t - 260) / 240) * 13), 0, 13);
      const mDy = out
        ? 0
        : t < 500
          ? -P
          : Math.round(-1.5 * P * (1 - backOut(clamp((t - 500) / 220))));
      g.globalAlpha = mAlpha;
      if (t > 260) {
        for (let gy = 0; gy < 11; gy++) {
          for (let gx = 0; gx < 13; gx++) {
            const c = LOGO[gy][gx];
            if (c === "." || c === "@") {
              continue;
            }
            const inner = gx >= 5 && gx <= 7 && gy >= 3 && gy <= 9;
            box(lx + gx * LS, ly + gy * LS + mDy, LS, LS, !inner && gx < lit ? C.on : C.dim);
          }
        }
      }
      if (lit >= 13) {
        const a = out || t < FIRST ? 0 : 0.36 * Math.cos((Math.PI * (t - FIRST)) / B);
        const px = lx + 6.5 * LS,
          py = ly + 10 * LS + mDy,
          L = 8 * LS,
          q = Math.max(2, Math.round(LS * 0.5));
        for (let i = 0; i <= 16; i++) {
          const f = i / 16;
          box(
            Math.round((px + Math.sin(a) * L * f) / q) * q - q / 2,
            Math.round((py - Math.cos(a) * L * f) / q) * q - q / 2,
            q,
            q,
            C.on,
          );
        }
        box(
          Math.round(px + Math.sin(a) * L - LS),
          Math.round(py - Math.cos(a) * L - LS),
          2 * LS,
          2 * LS,
          C.accent,
        );
      }
      g.font = `600 ${Math.max(10, Math.round(P * 2.4))}px ui-monospace, "Cascadia Mono", Consolas, monospace`;
      g.textAlign = "center";
      g.textBaseline = "top";
      g.fillStyle = t > 700 && lit > 6 ? C.on : C.dim;
      g.fillText("METRE", lx + (13 * LS) / 2, lineY[4] + 4 * P);
      g.globalAlpha = 1;

      ictus.forEach((ti, k) => {
        if (t < ti) {
          return;
        }
        const d = t - ti,
          u = out ? ex - (CUT + (3 - k) * HOP) : -1;
        let dy = d < 45 ? -2 * P : d < 85 ? -P : 0;
        let head: readonly string[] = d >= 85 && d < 135 ? SQUASH : HEAD;
        let color = d < B ? C.accent : C.on;
        let alpha = 1;
        if (u >= 0) {
          head = u < 40 ? SQUASH : HEAD;
          color = C.accent;
          dy =
            u < 40
              ? 0
              : u < 70
                ? -P
                : u < 100
                  ? -2 * P
                  : -sn((2 + 0.004 * (u - 100) * (u - 100)) * P);
          alpha = 1 - clamp((u - 100) / 110);
        }
        if (alpha <= 0) {
          return;
        }
        g.globalAlpha = alpha;
        const hx = notesX[k] - 2 * P,
          hy = sn(noteY[k] - 1.5 * P) + dy,
          sq = head === SQUASH;
        head.forEach((row, ry) =>
          [...row].forEach((ch, rx) => {
            if (ch === "#") {
              box(hx + (rx - (sq ? 1 : 0)) * P, hy + (ry + (sq ? 1 : 0)) * P, P, P, color);
            }
          }),
        );
        if (PITCH[k] < 4) {
          box(hx + 4 * P - TH, hy - 6 * P + (sq ? P : 0), TH, 7 * P - (sq ? P : 0), color);
        } else {
          box(hx, hy + P, TH, 7 * P - (sq ? P : 0), color);
        }
        if (!out && d < 90) {
          g.globalAlpha = 1 - d / 90;
          const o = Math.floor(d / 45) * P;
          box(hx - 2 * P - o, hy + 2 * P - o, P, P, C.accent);
          box(hx + 5 * P + o, hy + 2 * P - o, P, P, C.accent);
        }
        g.globalAlpha = 1;
      });

      const bf = out ? 1 - clamp((ex - CUT - 60) / 100) : fade;
      if (bf > 0) {
        const now = out ? ex : t;
        for (const p of trail) {
          g.globalAlpha = bf * clamp(1 - (now - p.t) / 260) * 0.8;
          box(p.x, p.y, P, P, C.accent);
        }
        const tip = trail[trail.length - 1],
          big = out && ex >= CUT && ex < CUT + 60 ? P : 0;
        if (tip) {
          g.globalAlpha = bf;
          box(tip.x - P / 2 - big / 2, tip.y - P / 2 - big / 2, 2 * P + big, 2 * P + big, C.accent);
        }
        g.globalAlpha = 1;
      }
    }

    function paint(): void {
      const out = st.ex >= 0,
        now = out ? st.ex : st.t,
        tip = out && st.ex > CUT ? null : batonAt(st.t, st.ex);
      if (tip) {
        const last = trail[trail.length - 1];
        if (!last || last.x !== tip.x || last.y !== tip.y) {
          trail.push({ ...tip, t: now });
        }
      }
      while (trail.length && now - trail[0].t > 260) {
        trail.shift();
      }
      g.clearRect(0, 0, W, H);
      const bands: Array<[number, number, number]> = [
        [st.dyTop, 0, mid],
        [st.dyBot, mid, H - mid],
      ];
      for (const [dy, y0, h] of bands) {
        g.save();
        g.translate(0, sn(dy));
        g.beginPath();
        g.rect(0, y0, W, h);
        g.clip();
        box(0, y0, W, h, C.bg);
        {
          const k = st.ex >= 0 ? easeInOut(clamp((st.ex - CLEAR) / 200)) : 0,
            a = sn(cx * k);
          if (k < 1) {
            box(a, y0 === 0 ? mid - 1 : mid, W - 2 * a, 1, C.dim);
          }
        }
        content(st.t, st.ex);
        g.restore();
      }
    }
    return { overlay, st, paint, mid, H };
  }

  function play(): PlayResult | null {
    const s = buildScore("正在切换到 Metre");
    if (!s) {
      return null;
    }
    const { overlay, st, paint, mid, H } = s;
    let alive = true,
      leaving = false,
      t0 = 0;
    const ready = frame();
    const covered = (async (): Promise<void> => {
      await ready;
      t0 = win.performance.now();
      // oxlint-disable-next-line no-unmodified-loop-condition -- alive 由 abort() 从外部闭包修改
      while (alive && st.t < COVER) {
        st.t = win.performance.now() - t0;
        const e = easeInOut(clamp(st.t / COVER));
        st.dyTop = -mid * (1 - e);
        st.dyBot = (H - mid) * (1 - e);
        paint();
        await frame();
      }
      if (!alive) {
        throw new Error("aborted");
      }
      st.dyTop = 0;
      st.dyBot = 0;
    })();
    const counted = (async (): Promise<void> => {
      try {
        await covered;
      } catch {
        return;
      }
      // oxlint-disable-next-line no-unmodified-loop-condition -- alive 由 abort() 从外部闭包修改
      while (alive) {
        st.t = win.performance.now() - t0;
        if (leaving && st.t >= HOLD) {
          return;
        }
        paint();
        await frame();
      }
    })();
    async function finish(): Promise<void> {
      leaving = true;
      await counted;
      if (!alive) {
        return;
      }
      win.dispatchEvent(new win.CustomEvent("pinkie:metre-sweep", { detail: { ms: OPEN } }));
      const o0 = win.performance.now();
      let d: number;
      // oxlint-disable-next-line no-unmodified-loop-condition -- alive 由 abort()/finish() 自身从外部闭包修改
      while (alive && (d = win.performance.now() - o0) < OPEN) {
        const e = easeInOut(d / OPEN);
        st.open = d / OPEN;
        st.t = win.performance.now() - t0;
        st.dyTop = -mid * e;
        st.dyBot = (H - mid) * e;
        paint();
        await frame();
      }
      alive = false;
      overlay.remove();
    }
    function abort(): void {
      alive = false;
      overlay.remove();
    }
    return { overlay, ready, covered, waiting() {}, finish, abort };
  }

  function leave(to?: string): LeaveResult | null {
    const s = buildScore("正在离开 Metre");
    if (!s) {
      return null;
    }
    const { overlay, st, paint, mid, H } = s;
    let alive = true;
    let cued!: () => void;
    st.ex = 0;
    const release = (): void => {
      alive = false;
      overlay.remove();
    };
    const cue = new Promise<void>((resolve) => {
      cued = resolve;
    });
    const covered = (async (): Promise<void> => {
      await frame();
      const t0 = win.performance.now();
      // oxlint-disable-next-line no-unmodified-loop-condition -- alive 由 release() 从外部闭包修改
      while (alive && st.ex < GONE) {
        st.ex = win.performance.now() - t0;
        if (st.ex >= CUE) {
          cued();
        }
        const e = easeInOut(clamp(st.ex / CLOSE));
        st.dyTop = -mid * (1 - e);
        st.dyBot = (H - mid) * (1 - e);
        paint();
        await frame();
      }
      cued();
      if (!alive) {
        throw new Error("aborted");
      }
      st.ex = GONE;
      st.dyTop = 0;
      st.dyBot = 0;
      paint();
      win.setTimeout(release, 15000);
    })();
    covered.catch(() => {});
    return {
      overlay,
      covered,
      release,
      handoff: { hold: cue, intro: to === "unrestricted" ? 0 : INTRO },
    };
  }

  return Object.freeze({ play, leave });
}
