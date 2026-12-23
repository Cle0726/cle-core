// In-message explore labs (concept / logic / timing / sequence): live formula,
// figure, readouts and controls. Ported section by section from the legacy
// laolao-learning-explore.js drawing and render code; the maths stays in
// explore.ts. DOM, ResizeObserver and timers are injected, so the module has no
// globals.

import type { DeviceHost, ResizeObserverLike } from "./devices-view.ts";
import {
  EXPLORE_BASE_UNITS,
  EXPLORE_UNIT_FACTORS,
  LEARNING_EXPLORE_CONCEPTS,
  LEARNING_EXPLORE_KINDS,
  clampExplore as clamp,
  computeTimingWave,
  evalLogicTree,
  fillSequenceTemplate as fill,
  formatExploreNumber as num,
  formatExploreUnit as fmt,
  sigExplore as sig,
  type ConceptComputeResult,
  type LogicAstNode,
  type TimingLabDefinition,
  type TimingLabState,
} from "./explore.ts";

type Rec = Record<string, unknown>;
type Num = Record<string, number>;
type Fn = (x: number) => number;
type Tick = [number, string];
type Range = [number, number];

export interface ExploreRecord {
  kind: string;
  title: string;
  definition: Rec;
  state: Rec;
}

export interface ExploreView {
  body: HTMLElement;
  element: Element;
  data: { visual: ExploreRecord };
  ref: { sessionKey: string; id: string };
  loaded?: boolean;
  visible: boolean;
  expanded: boolean;
  disposed: boolean;
  draw?: () => void;
  resize?: ResizeObserverLike;
  stopTimer?: (() => void) | null;
  scheduleDraw: () => void;
  enqueue: (key: string, patch: unknown) => void;
  flush: () => Promise<boolean>;
  say: (message: string, isError?: boolean) => void;
}

export interface ExploreViewDeps {
  document: Document;
  createResizeObserver: (callback: () => void) => ResizeObserverLike | null;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
}

export type ConceptDraw = (svg: SVGElement, W: number, H: number, p: Num, r: Rec) => void;

export interface ExploreViewApi {
  kinds: readonly string[];
  render: (view: ExploreView, h: DeviceHost) => void;
  cleanup: (view: ExploreView) => void;
  fmt: typeof fmt;
  wave: (def: TimingLabDefinition, state: TimingLabState) => number[];
  CONCEPTS: Readonly<
    Record<string, { compute: (p: Rec) => ConceptComputeResult; draw: ConceptDraw }>
  >;
}

interface FrameOptions {
  logx?: boolean;
  xticks?: Tick[];
  yticks?: Tick[];
  xlabel?: string;
  ylabel?: string;
}

interface Plot {
  sx: Fn;
  sy: Fn;
  curve: (fn: Fn, cls: string, from?: number, to?: number, samples?: number) => SVGElement;
  clipId: string;
}

interface VarEntry {
  key: string;
  label: string;
  unit?: string;
  min: number;
  max: number;
  step?: number;
  log?: boolean;
  type?: string;
  options?: Array<[unknown, string]>;
}

interface LogicTerm {
  v: string;
  neg?: boolean;
}

interface LogicDefinition {
  variables: string[];
  expression: string;
  sop: LogicTerm[][];
  outputs: number[];
  tree: LogicAstNode;
}

interface SequenceMessage {
  from: number;
  to: number;
  label: string;
  detail?: string;
  states?: string[];
}

interface SequenceDefinition {
  actors: string[];
  messages: SequenceMessage[];
  seeds?: Num;
  start?: string[];
  why?: string;
}

interface LimitSpec {
  f: Fn;
  to: number;
}

interface CalculusSpec {
  f: Fn;
  d: Fn;
  dom: Range;
}

const NS = "http://www.w3.org/2000/svg";
const FACTOR = EXPLORE_UNIT_FACTORS;
const BASE = EXPLORE_BASE_UNITS;
const exp = Math.exp;
const PI = Math.PI;
const RICH = /([_^])(\(([^()]*)\)|([A-Za-z0-9]+))/g;
const GRAY = [[0], [0, 1], [0, 1, 3, 2]];
const EQUATION: Readonly<Record<string, string>> = {
  d: "Qⁿ⁺¹ = D",
  jk: "Qⁿ⁺¹ = J·Q̄ⁿ + K̄·Qⁿ",
  t: "Qⁿ⁺¹ = T ⊕ Qⁿ",
  rs: "Qⁿ⁺¹ = S + R̄·Qⁿ（约束 SR = 0）",
};
const GATE_TEXT: Readonly<Record<string, string>> = { and: "&", or: "≥1", not: "1", xor: "=1" };
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

export function createExploreView(deps: ExploreViewDeps): ExploreViewApi {
  const doc = deps.document;

  const S = (tag: string, attrs: Record<string, unknown> = {}, text?: unknown): SVGElement => {
    const el = doc.createElementNS(NS, tag) as SVGElement;
    for (const [key, value] of Object.entries(attrs)) {
      if (value !== undefined && value !== null) {
        el.setAttribute(key, String(value));
      }
    }
    if (text !== undefined) {
      el.textContent = String(text);
    }
    return el;
  };
  const E = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: unknown,
  ): HTMLElementTagNameMap[K] => {
    const el = doc.createElement(tag);
    if (className) {
      el.className = className;
    }
    if (text !== undefined) {
      el.textContent = String(text);
    }
    return el;
  };

  // 把 u_C、e^(−t/τ) 这样的写法变成真正的下标、上标。
  function rich<T extends Element>(el: T, input: unknown, svg = false): T {
    const text = String(input);
    el.textContent = "";
    let last = 0;
    for (const match of text.matchAll(RICH)) {
      const [whole, mark, , group, word] = match;
      const body = group ?? word;
      if (mark === "_" && group !== undefined) {
        continue;
      }
      const index = match.index ?? 0;
      if (index > last) {
        el.append(text.slice(last, index));
      }
      if (svg) {
        const t = S(
          "tspan",
          { "baseline-shift": mark === "_" ? "sub" : "super", "font-size": "75%" },
          body,
        );
        el.append(t, S("tspan", {}, "​"));
      } else {
        el.append(E(mark === "_" ? "sub" : "sup", "", body));
      }
      last = index + whole.length;
    }
    if (last < text.length) {
      el.append(text.slice(last));
    }
    return el;
  }

  // ---------- 画图工具 ----------
  function ticks(min: number, max: number, count: number, log?: boolean): Tick[] {
    if (log) {
      const out: Tick[] = [];
      for (let e = Math.ceil(Math.log10(min)); e <= Math.floor(Math.log10(max)); e++) {
        out.push([10 ** e, fmt(10 ** e).replace(/ $/, "")]);
      }
      return out;
    }
    const raw = (max - min) / Math.max(1, count - 1);
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
    const out: Tick[] = [];
    for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) {
      out.push([Number(v.toPrecision(10)), num(v, 3)]);
    }
    return out;
  }
  function frame(
    svg: SVGElement,
    box: number[],
    xr: Range,
    yr: Range,
    opts: FrameOptions = {},
  ): Plot {
    const [x0, y0, w, h] = box;
    const [xmin, xmax] = xr;
    const [ymin, ymax] = yr;
    const lx = opts.logx;
    const tx = (x: number): number => (lx ? Math.log10(x) : x);
    const sx = (x: number): number => x0 + ((tx(x) - tx(xmin)) / (tx(xmax) - tx(xmin))) * w;
    const sy = (y: number): number => y0 + h - ((y - ymin) / (ymax - ymin)) * h;
    const g = S("g", { class: "pil-frame" });
    g.append(S("rect", { x: x0, y: y0, width: w, height: h, class: "pil-plot-bg" }));
    const xt = opts.xticks || ticks(xmin, xmax, w < 260 ? 3 : 5, lx);
    const yt = opts.yticks || ticks(ymin, ymax, h < 140 ? 3 : 5);
    for (const [x, text] of xt) {
      g.append(S("line", { x1: sx(x), x2: sx(x), y1: y0, y2: y0 + h, class: "pil-grid" }));
      g.append(
        S("text", { x: sx(x), y: y0 + h + 14, "text-anchor": "middle", class: "pil-tick" }, text),
      );
    }
    for (const [y, text] of yt) {
      g.append(S("line", { x1: x0, x2: x0 + w, y1: sy(y), y2: sy(y), class: "pil-grid" }));
      g.append(
        S("text", { x: x0 - 5, y: sy(y) + 4, "text-anchor": "end", class: "pil-tick" }, text),
      );
    }
    if (!lx && xmin < 0 && xmax > 0) {
      g.append(S("line", { x1: sx(0), x2: sx(0), y1: y0, y2: y0 + h, class: "pil-axis" }));
    }
    if (ymin < 0 && ymax > 0) {
      g.append(S("line", { x1: x0, x2: x0 + w, y1: sy(0), y2: sy(0), class: "pil-axis" }));
    }
    if (opts.xlabel) {
      g.append(
        S(
          "text",
          { x: x0 + w, y: y0 + h + 28, "text-anchor": "end", class: "pil-axis-label" },
          opts.xlabel,
        ),
      );
    }
    if (opts.ylabel) {
      g.append(
        S(
          "text",
          { x: x0, y: y0 - 7, "text-anchor": "start", class: "pil-axis-label" },
          opts.ylabel,
        ),
      );
    }
    const clipId = `pil-clip-${Math.random().toString(36).slice(2)}`;
    const clip = S("clipPath", { id: clipId });
    clip.append(S("rect", { x: x0, y: y0 - 2, width: w, height: h + 4 }));
    g.append(clip);
    svg.append(g);
    const curve = (fn: Fn, cls: string, from = xmin, to = xmax, samples = 240): SVGElement => {
      let d = "";
      let pen = false;
      for (let i = 0; i <= samples; i++) {
        const x = lx
          ? 10 ** (Math.log10(from) + ((Math.log10(to) - Math.log10(from)) * i) / samples)
          : from + ((to - from) * i) / samples;
        const y = fn(x);
        if (!Number.isFinite(y) || Math.abs(y) > 1e6) {
          pen = false;
          continue;
        }
        d += `${pen ? "L" : "M"}${sx(x).toFixed(1)},${sy(clamp(y, ymin - (ymax - ymin) * 2, ymax + (ymax - ymin) * 2)).toFixed(1)}`;
        pen = true;
      }
      const path = S("path", { d, class: cls, "clip-path": `url(#${clipId})` });
      svg.append(path);
      return path;
    };
    return { sx, sy, curve, clipId };
  }
  const dot = (svg: SVGElement, x: number, y: number, cls = "pil-dot", r = 4.5): void => {
    svg.append(S("circle", { cx: x, cy: y, r, class: cls }));
  };
  const label = (
    svg: SVGElement,
    x: number,
    y: number,
    text: unknown,
    cls = "pil-label",
    anchor = "start",
  ): SVGElement => {
    const t = rich(S("text", { x, y, class: cls, "text-anchor": anchor }), text, true);
    svg.append(t);
    return t;
  };
  const line = (
    svg: SVGElement,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    cls = "pil-wire",
  ): void => {
    svg.append(S("line", { x1, y1, x2, y2, class: cls }));
  };
  const poly = (svg: SVGElement, points: number[][], cls = "pil-wire"): void => {
    svg.append(S("polyline", { points: points.map((p) => p.join(",")).join(" "), class: cls }));
  };
  // 国标符号：电阻是矩形，电容两块板，电感半圆，电源长短线。
  function resistor(
    svg: SVGElement,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    text: string,
    cls = "",
  ): void {
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const horizontal = Math.abs(x2 - x1) > Math.abs(y2 - y1);
    const L = 34;
    const T = 12;
    if (horizontal) {
      line(svg, x1, y1, mx - L / 2, my);
      line(svg, mx + L / 2, my, x2, y2);
      svg.append(
        S("rect", {
          x: mx - L / 2,
          y: my - T / 2,
          width: L,
          height: T,
          rx: 2,
          class: `pil-part ${cls}`,
        }),
      );
      if (text) {
        label(svg, mx, my - T / 2 - 6, text, "pil-label", "middle");
      }
    } else {
      line(svg, x1, y1, mx, my - L / 2);
      line(svg, mx, my + L / 2, x2, y2);
      svg.append(
        S("rect", {
          x: mx - T / 2,
          y: my - L / 2,
          width: T,
          height: L,
          rx: 2,
          class: `pil-part ${cls}`,
        }),
      );
      if (text) {
        label(svg, mx + T / 2 + 6, my + 4, text);
      }
    }
  }
  function battery(svg: SVGElement, x: number, y1: number, y2: number, text: string): void {
    const my = (y1 + y2) / 2;
    line(svg, x, y1, x, my - 5);
    line(svg, x, my + 5, x, y2);
    svg.append(S("line", { x1: x - 13, x2: x + 13, y1: my - 5, y2: my - 5, class: "pil-plate" }));
    svg.append(
      S("line", { x1: x - 7, x2: x + 7, y1: my + 5, y2: my + 5, class: "pil-plate pil-thick" }),
    );
    label(svg, x - 18, my - 8, "+", "pil-label", "end");
    if (text) {
      label(svg, x - 18, my + 12, text, "pil-label", "end");
    }
  }
  // 电流方向的流动虚线，速度随电流大小变化。
  function flow(svg: SVGElement, d: string, strength: number): void {
    if (!(strength > 0)) {
      return;
    }
    const path = S("path", { d, class: "pil-current" });
    path.style.animationDuration = `${clamp(1.6 / Math.sqrt(strength), 0.35, 8).toFixed(2)}s`;
    svg.prepend(path);
  }
  function bar(
    svg: SVGElement,
    x: number,
    y: number,
    w: number,
    h: number,
    parts: Array<{ value: number; cls: string; text: string }>,
  ): void {
    const total = parts.reduce((sum, p) => sum + Math.max(0, p.value), 0) || 1;
    let cursor = x;
    for (const part of parts) {
      const width = (w * Math.max(0, part.value)) / total;
      svg.append(
        S("rect", {
          x: cursor,
          y,
          width: Math.max(0, width - 2),
          height: h,
          rx: 4,
          class: part.cls,
        }),
      );
      if (width > 46) {
        label(svg, cursor + width / 2, y + h / 2 + 4, part.text, "pil-bar-label", "middle");
      }
      cursor += width;
    }
  }
  const svgBox = (W: number, H: number): SVGElement =>
    S("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", height: H, class: "pil-svg", role: "img" });
  const range = (fn: Fn, a: number, b: number): Range => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i <= 200; i++) {
      const y = fn(a + ((b - a) * i) / 200);
      if (Number.isFinite(y)) {
        lo = Math.min(lo, y);
        hi = Math.max(hi, y);
      }
    }
    const pad = (hi - lo) * 0.12 || 1;
    return [lo - pad, hi + pad];
  };
  function transient(
    svg: SVGElement,
    W: number,
    H: number,
    shape: Fn,
    k: number,
    scale: number,
    name: string,
    unit: string,
    other: Fn,
    otherName: string,
  ): void {
    const p = frame(svg, [52, 22, W - 72, H - 56], [0, 5], [other(0) < 0 ? -1.1 : 0, 1.1], {
      xlabel: "t",
      xticks: [0, 1, 2, 3, 4, 5].map((m): Tick => [m, m ? `${m}τ` : "0"]),
      yticks: [
        [0, "0"],
        [1, fmt(scale, unit)],
        [0.632, "63.2%"],
        ...(other(0) < 0 ? [[-1, "−"] as Tick] : []),
      ],
    });
    p.curve(other, "pil-curve-faint");
    p.curve(shape, "pil-curve");
    line(svg, p.sx(k), 22, p.sx(k), H - 34, "pil-guide");
    dot(svg, p.sx(k), p.sy(shape(k)));
    label(svg, 58, 38, name, "pil-label pil-a");
    label(svg, 58, 54, `${otherName}（浅色）`, "pil-tick");
  }

  // ---------- 概念实验的图 ----------
  const charging = (mode: unknown): boolean => String(mode) === "charge";
  const DRAW: Record<string, ConceptDraw> = {
    ohm(svg, W, H, { U, R }, r) {
      const I = r.I as number;
      const wide = W >= 520;
      const cw = wide ? W * 0.42 : W;
      const ch = wide ? H : H * 0.5;
      const L = 50;
      const Rt = cw - 30;
      const T = 30;
      const B = ch - 24;
      battery(svg, L, B, T, fmt(U, "V"));
      line(svg, L, T, Rt, T);
      resistor(svg, Rt, T, Rt, B, `R = ${fmt(R, "Ω")}`);
      line(svg, Rt, B, L, B);
      flow(svg, `M${L},${T} L${Rt},${T} L${Rt},${B} L${L},${B}`, I * 10);
      label(svg, (L + Rt) / 2, T - 8, `I = ${fmt(I, "A")}`, "pil-label pil-strong", "middle");
      const px = wide ? cw + 50 : 46;
      const py = wide ? 22 : ch + 24;
      const pw = wide ? W - cw - 66 : W - 62;
      const ph = wide ? H - 56 : H - ch - 58;
      const imax = (36 / R) * 1.05;
      const p = frame(svg, [px, py, pw, ph], [0, 36], [0, imax], {
        xlabel: "U / V",
        ylabel: "I",
        yticks: ticks(0, imax, 4).map(([y]): Tick => [y, fmt(y, "A")]),
      });
      p.curve((u) => u / R, "pil-curve");
      dot(svg, p.sx(U), p.sy(U / R));
    },
    series_divider(svg, W, H, { U, R1, R2 }, r) {
      const L = 50;
      const Rt = Math.min(W - 150, 330);
      const T = 30;
      const B = H - 60;
      const M = (T + B) / 2;
      battery(svg, L, B, T, fmt(U, "V"));
      line(svg, L, T, Rt, T);
      resistor(svg, Rt, T, Rt, M, `R₁ ${fmt(R1, "Ω")}`);
      resistor(svg, Rt, M, Rt, B, `R₂ ${fmt(R2, "Ω")}`);
      line(svg, Rt, B, L, B);
      svg.append(S("circle", { cx: Rt, cy: M, r: 3, class: "pil-node" }));
      flow(svg, `M${L},${T} L${Rt},${T} L${Rt},${B} L${L},${B}`, (r.I as number) * 10);
      const bx = 24;
      const bw = W - 48;
      label(svg, bx, H - 34, "电源电压被分成两份", "pil-tick");
      const U1 = r.U1 as number;
      const U2 = r.U2 as number;
      bar(svg, bx, H - 28, bw, 22, [
        { value: U1, cls: "pil-seg-a", text: `U₁ ${fmt(U1, "V")}` },
        { value: U2, cls: "pil-seg-b", text: `U₂ ${fmt(U2, "V")}` },
      ]);
    },
    parallel_divider(svg, W, H, { U, R1, R2 }, r) {
      const L = 50;
      const A = Math.min(W - 190, 240);
      const Bx = A + 110;
      const T = 30;
      const B = H - 60;
      battery(svg, L, B, T, fmt(U, "V"));
      line(svg, L, T, Bx, T);
      line(svg, L, B, Bx, B);
      resistor(svg, A, T, A, B, `R₁ ${fmt(R1, "Ω")}`);
      resistor(svg, Bx, T, Bx, B, `R₂ ${fmt(R2, "Ω")}`);
      for (const x of [A]) {
        svg.append(S("circle", { cx: x, cy: T, r: 3, class: "pil-node" }));
        svg.append(S("circle", { cx: x, cy: B, r: 3, class: "pil-node" }));
      }
      const I1 = r.I1 as number;
      const I2 = r.I2 as number;
      flow(svg, `M${L},${T} L${A},${T} L${A},${B} L${L},${B}`, I1 * 10);
      flow(svg, `M${A},${T} L${Bx},${T} L${Bx},${B} L${A},${B}`, I2 * 10);
      label(svg, 24, H - 34, "总电流被分成两路", "pil-tick");
      bar(svg, 24, H - 28, W - 48, 22, [
        { value: I1, cls: "pil-seg-a", text: `I₁ ${fmt(I1, "A")}` },
        { value: I2, cls: "pil-seg-b", text: `I₂ ${fmt(I2, "A")}` },
      ]);
    },
    rc_transient(svg, W, H, { mode, U, k }) {
      const on = charging(mode);
      transient(
        svg,
        W,
        H,
        on ? (x) => 1 - exp(-x) : (x) => exp(-x),
        k,
        U,
        "u_C",
        "V",
        on ? (x) => exp(-x) : (x) => -exp(-x),
        "i_C",
      );
    },
    rl_transient(svg, W, H, { mode, U, R, k }) {
      const on = charging(mode);
      transient(
        svg,
        W,
        H,
        on ? (x) => 1 - exp(-x) : (x) => exp(-x),
        k,
        U / R,
        "i_L",
        "A",
        on ? (x) => exp(-x) : (x) => -exp(-x),
        "u_L",
      );
    },
    sine_ac(svg, W, H, { Im, f, pu, pi }, r) {
      const wide = W >= 560;
      const pw = wide ? W - 230 : W - 70;
      const T = 2 / f;
      const p = frame(svg, [46, 22, pw, H - 56], [0, T], [-1.15, 1.15], {
        xlabel: "t",
        yticks: [
          [-1, "−Um"],
          [0, "0"],
          [1, "Um"],
        ],
        xticks: [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
          .filter((_, i) => wide || i % 2 === 0)
          .map((m): Tick => [m / f, m === 0 ? "0" : `${num(m)}T`]),
      });
      const w = 2 * PI * f;
      const rad = (d: number): number => (d * PI) / 180;
      p.curve((t) => Math.sin(w * t + rad(pu)), "pil-curve");
      p.curve((t) => Math.sin(w * t + rad(pi)), "pil-curve-b");
      label(svg, 52 + pw - 4, 38, "u", "pil-label pil-a", "end");
      label(svg, 52 + pw - 4, 54, "i", "pil-label pil-b", "end");
      if (wide) {
        const cx = W - 92;
        const cy = (H - 20) / 2;
        const R0 = Math.min(76, cy - 14);
        svg.append(S("circle", { cx, cy, r: R0, class: "pil-grid" }));
        line(svg, cx - R0 - 6, cy, cx + R0 + 6, cy, "pil-axis");
        const arrow = (deg: number, len: number, cls: string): void => {
          const x = cx + len * Math.cos(rad(deg));
          const y = cy - len * Math.sin(rad(deg));
          line(svg, cx, cy, x, y, cls);
          dot(svg, x, y, cls === "pil-phasor" ? "pil-dot" : "pil-dot-b", 3.5);
        };
        arrow(pu, R0, "pil-phasor");
        arrow(pi, R0 * clamp(Im / 10, 0.35, 1), "pil-phasor-b");
        label(svg, cx, H - 8, `相量图 · φ = ${num(r.phi as number)}°`, "pil-tick", "middle");
      }
    },
    rlc_series(svg, W, H, { U, R, L, C, f }, r) {
      const XL = r.XL as number;
      const XC = r.XC as number;
      const Z = r.Z as number;
      const f0 = r.f0 as number;
      const wide = W >= 560;
      const tw = wide ? 190 : 0;
      if (wide) {
        const X = XL - XC;
        const scale = 120 / Math.max(R, Math.abs(X), Z);
        const ox = 26;
        const oy = H / 2 + (X > 0 ? 50 : -50) * Math.min(1, (Math.abs(X) * scale) / 100);
        const rx = ox + R * scale;
        const ry = oy - X * scale;
        line(svg, ox, oy, rx, oy, "pil-phasor");
        line(svg, rx, oy, rx, ry, "pil-phasor-b");
        line(svg, ox, oy, rx, ry, "pil-wire pil-strong-line");
        label(svg, (ox + rx) / 2, oy + (X >= 0 ? 16 : -8), "R", "pil-label", "middle");
        label(svg, rx + 6, (oy + ry) / 2 + 4, "X");
        label(svg, (ox + rx) / 2 - 8, (oy + ry) / 2 - 6, "|Z|", "pil-label pil-strong", "end");
        label(svg, 20, 18, "阻抗三角形", "pil-tick");
      }
      const lo = 10;
      const hi = 2000;
      const Ifn = (fx: number): number => {
        const w = 2 * PI * fx;
        return U / Math.hypot(R, w * L - 1 / (w * C));
      };
      let imax = 0;
      for (let i = 0; i <= 200; i++) {
        imax = Math.max(imax, Ifn(10 ** (1 + (Math.log10(200) * i) / 200)));
      }
      const p = frame(svg, [tw + 52, 22, W - tw - 70, H - 56], [lo, hi], [0, imax * 1.1], {
        logx: true,
        xlabel: "f / Hz",
        ylabel: "I",
        yticks: ticks(0, imax * 1.1, 4).map(([y]): Tick => [y, fmt(y, "A")]),
      });
      p.curve(Ifn, "pil-curve", lo, hi);
      if (f0 >= lo && f0 <= hi) {
        line(svg, p.sx(f0), 22, p.sx(f0), H - 34, "pil-guide");
        label(svg, p.sx(f0) + 4, 34, "f₀", "pil-label pil-b");
      }
      dot(svg, p.sx(clamp(f, lo, hi)), p.sy(r.I as number));
    },
    rectifier(svg, W, H, { type, filter, U2 }, r) {
      const bridge = String(type) === "bridge";
      const k = r.k as number;
      const Um = Math.SQRT2 * U2;
      const p = frame(svg, [46, 22, W - 66, H - 56], [0, 3], [-Um * 1.1, Um * 1.15], {
        xlabel: "周期",
        ylabel: "u",
        yticks: [
          [-Um, `−${fmt(Um, "V")}`],
          [0, "0"],
          [Um, fmt(Um, "V")],
        ],
        xticks: [
          [0, "0"],
          [1, "T"],
          [2, "2T"],
          [3, "3T"],
        ],
      });
      p.curve((t) => Um * Math.sin(2 * PI * t), "pil-curve-faint");
      const raw = (t: number): number => {
        const s = Math.sin(2 * PI * t);
        return bridge ? Um * Math.abs(s) : Um * Math.max(0, s);
      };
      let out = raw;
      if (String(filter) === "cap") {
        const period = bridge ? 0.5 : 1;
        const decay = bridge ? 2.2 : 3.4;
        out = (t) => {
          const tp = Math.floor((t - 0.25) / period) * period + 0.25;
          const held = tp >= 0 ? Um * exp(-(t - tp) / decay) : 0;
          return Math.max(raw(t), held);
        };
      }
      p.curve(out, "pil-curve", 0, 3, 480);
      line(svg, 46, p.sy(k * U2), W - 20, p.sy(k * U2), "pil-guide");
      label(svg, W - 24, p.sy(k * U2) - 6, `U_O ≈ ${fmt(k * U2, "V")}`, "pil-label pil-b", "end");
      label(svg, 52, H - 40, "浅色：u₂；深色：输出 u_O", "pil-tick");
    },
    bjt_bias(svg, W, H, { Vcc, Rc, beta }, r) {
      const IB = r.IB as number;
      const icmax = (Vcc / Rc) * 1.15;
      const p = frame(svg, [58, 22, W - 78, H - 56], [0, Vcc * 1.05], [0, icmax], {
        xlabel: "U_CE / V",
        ylabel: "I_C",
        yticks: ticks(0, icmax, 4).map(([y]): Tick => [y, fmt(y, "A")]),
      });
      const step = IB > 0 ? IB / 2 : (Vcc - 0.7) / 300 / 2;
      for (let k = 1; k <= 5; k++) {
        const ib = step * k;
        const ic = beta * ib;
        if (ic > icmax) {
          break;
        }
        p.curve(
          (u) => ic * (1 - exp(-u / 0.25)) * (1 + u / 60),
          "pil-curve-faint",
          0,
          Vcc * 1.05,
          80,
        );
        label(
          svg,
          p.sx(Vcc * 1.03),
          p.sy(ic * (1 + Vcc / 60)) - 3,
          `${fmt(ib, "A")}`,
          "pil-tick",
          "end",
        );
      }
      line(svg, p.sx(0), p.sy(Vcc / Rc), p.sx(Vcc), p.sy(0), "pil-guide");
      label(svg, p.sx(Vcc * 0.78) + 6, p.sy((Vcc / Rc) * 0.22) - 8, "直流负载线", "pil-tick");
      const UCE = r.UCE as number;
      const IC = r.IC as number;
      dot(svg, p.sx(UCE), p.sy(IC), r.region === "放大区" ? "pil-dot" : "pil-dot-warn", 6);
      label(svg, p.sx(UCE) + 9, p.sy(IC) - 8, `Q（${String(r.region)}）`, "pil-label pil-strong");
    },
    opamp(svg, W, H, { mode, ui, Vsat }, r) {
      const wide = W >= 540;
      const sw = wide ? 230 : 0;
      if (wide) {
        const x = 60;
        const y = H / 2;
        const tri = [
          [x + 60, y - 40],
          [x + 60, y + 40],
          [x + 130, y],
        ];
        poly(svg, [...tri, tri[0]], "pil-part");
        label(svg, x + 68, y - 14, "−");
        label(svg, x + 68, y + 22, "+");
        const inv = String(mode) === "inverting";
        resistor(svg, x - 40, y - 20, x + 60, y - 20, "R₁");
        if (!inv) {
          line(svg, x - 40, y - 20, x - 40, y + 60);
        }
        line(svg, x + 60, y + 20, inv ? x + 40 : x - 10, y + 20);
        if (inv) {
          line(svg, x + 40, y + 20, x + 40, y + 50);
          label(svg, x + 40, y + 64, "⏚", "pil-label", "middle");
        } else {
          label(svg, x - 14, y + 24, "u_I", "pil-label", "end");
        }
        if (inv) {
          label(svg, x - 44, y - 16, "u_I", "pil-label", "end");
        } else {
          label(svg, x - 44, y + 74, "⏚", "pil-label", "middle");
        }
        line(svg, x + 10, y - 20, x + 10, y - 66);
        resistor(svg, x + 10, y - 66, x + 160, y - 66, "R_f");
        line(svg, x + 160, y - 66, x + 160, y);
        line(svg, x + 130, y, x + 175, y);
        label(svg, x + 180, y + 4, "u_O");
      }
      const Au = r.Au as number;
      const p = frame(
        svg,
        [sw + 52, 22, W - sw - 70, H - 56],
        [-5, 5],
        [-Vsat * 1.15, Vsat * 1.15],
        {
          xlabel: "u_I / V",
          ylabel: "u_O / V",
        },
      );
      p.curve((x) => clamp(Au * x, -Vsat, Vsat), "pil-curve");
      dot(svg, p.sx(ui), p.sy(r.uo as number));
    },
    limit(svg, W, H, { fn }, r) {
      const L = r.L as LimitSpec;
      const x = r.x as number;
      const y = r.y as number;
      const name = String(fn);
      if (name === "e") {
        const p = frame(svg, [52, 22, W - 72, H - 56], [1, 1e4], [1.9, 2.85], {
          logx: true,
          xlabel: "n",
        });
        p.curve(L.f, "pil-curve", 1, 1e4);
        line(svg, 52, p.sy(Math.E), W - 20, p.sy(Math.E), "pil-guide");
        label(svg, W - 24, p.sy(Math.E) - 6, "e", "pil-label pil-b", "end");
        dot(svg, p.sx(x), p.sy(y));
        return;
      }
      const yr: Range = name === "cos" ? [0, 0.7] : name === "exp" ? [0, 3.4] : [-0.3, 1.2];
      const p = frame(svg, [46, 22, W - 66, H - 56], [-3, 3], yr, { xlabel: "x" });
      p.curve(L.f, "pil-curve");
      line(svg, 46, p.sy(L.to), W - 20, p.sy(L.to), "pil-guide");
      svg.append(S("circle", { cx: p.sx(0), cy: p.sy(L.to), r: 5, class: "pil-hollow" }));
      dot(svg, p.sx(x), p.sy(y));
      dot(svg, p.sx(-x), p.sy(L.f(-x)), "pil-dot-b", 4);
    },
    derivative(svg, W, H, { h }, r) {
      const g = r.g as CalculusSpec;
      const x0 = r.x as number;
      const y0 = r.y as number;
      const k = r.k as number;
      const ks = r.ks as number;
      const yr = range(g.f, g.dom[0], g.dom[1]);
      const p = frame(svg, [46, 22, W - 66, H - 56], g.dom, yr, { xlabel: "x" });
      // 单调区间：f′ > 0 涂一层，f′ < 0 另一层。
      const N = 120;
      for (let i = 0; i < N; i++) {
        const a = g.dom[0] + ((g.dom[1] - g.dom[0]) * i) / N;
        const b = g.dom[0] + ((g.dom[1] - g.dom[0]) * (i + 1)) / N;
        const s = g.d((a + b) / 2);
        svg.append(
          S("rect", {
            x: p.sx(a),
            y: H - 38,
            width: p.sx(b) - p.sx(a) + 0.5,
            height: 4,
            class: s > 0 ? "pil-up" : "pil-down",
          }),
        );
      }
      p.curve(g.f, "pil-curve");
      p.curve((t) => y0 + k * (t - x0), "pil-tangent");
      if (h > 0.01) {
        const x2 = x0 + h;
        p.curve((t) => y0 + ks * (t - x0), "pil-secant");
        dot(svg, p.sx(x2), p.sy(g.f(x2)), "pil-dot-b", 4);
      }
      dot(svg, p.sx(x0), p.sy(y0));
      label(svg, 52, 36, "切线", "pil-label pil-a");
      label(svg, 88, 36, "割线", "pil-label pil-b");
      label(svg, W - 24, H - 42, "底部色条：增 / 减", "pil-tick", "end");
    },
    integral(svg, W, H, { n, method }, r) {
      const g = r.g as CalculusSpec;
      const lo = r.lo as number;
      const hi = r.hi as number;
      const dx = r.dx as number;
      const m = String(method);
      const yr = range(g.f, g.dom[0], g.dom[1]);
      yr[0] = Math.min(yr[0], 0);
      yr[1] = Math.max(yr[1], 0);
      const p = frame(svg, [46, 22, W - 66, H - 56], g.dom, yr, { xlabel: "x" });
      for (let i = 0; i < n; i++) {
        const x = lo + dx * i;
        const y = g.f(lo + dx * (i + (m === "left" ? 0 : m === "right" ? 1 : 0.5)));
        svg.append(
          S("rect", {
            x: p.sx(x),
            y: Math.min(p.sy(y), p.sy(0)),
            width: Math.max(0.5, p.sx(x + dx) - p.sx(x)),
            height: Math.abs(p.sy(y) - p.sy(0)),
            class: y >= 0 ? "pil-area" : "pil-area-neg",
          }),
        );
      }
      p.curve(g.f, "pil-curve");
      for (const x of [lo, hi]) {
        line(svg, p.sx(x), 22, p.sx(x), H - 34, "pil-guide");
      }
    },
    ode(svg, W, H, { k, y0 }) {
      const p = frame(svg, [46, 22, W - 66, H - 56], [-3, 3], [-4, 4], { xlabel: "x" });
      for (let x = -2.75; x <= 2.8; x += 0.5) {
        for (let y = -3.5; y <= 3.6; y += 0.7) {
          const s = k * y;
          const len = 9;
          const ang = Math.atan((s * (p.sy(0) - p.sy(1))) / (p.sx(1) - p.sx(0)));
          line(
            svg,
            p.sx(x) - len * Math.cos(ang),
            p.sy(y) + len * Math.sin(ang),
            p.sx(x) + len * Math.cos(ang),
            p.sy(y) - len * Math.sin(ang),
            "pil-field",
          );
        }
      }
      p.curve((x) => y0 * exp(k * x), "pil-curve");
      dot(svg, p.sx(0), p.sy(y0));
    },
    subnet(svg, W, H, { prefix }, r) {
      // 宽屏一行 32 位；窄屏拆成两行，每行 16 位，保证每一位都看得清。
      const per = W < 560 ? 16 : 32;
      const lines = 32 / per;
      const rows: Array<[string, number]> = [
        ["IP", r.n as number],
        ["掩码", r.mask as number],
        ["网络", r.net as number],
      ];
      const left = 44;
      const cell = (W - left - 14 - (per / 8 - 1) * 6) / per;
      const top = 26;
      const rowH = 30;
      const block = rows.length * rowH + 12;
      const at = (i: number): number => {
        const k = i % per;
        return left + k * cell + Math.floor(k / 8) * 6;
      };
      for (let part = 0; part < lines; part++) {
        rows.forEach(([name, value], row) => {
          const y = top + part * block + row * rowH;
          label(svg, left - 6, y + 16, name, "pil-tick", "end");
          for (let i = part * per; i < (part + 1) * per; i++) {
            const x = at(i);
            const bit = (value >>> (31 - i)) & 1;
            svg.append(
              S("rect", {
                x,
                y,
                width: cell - 1.5,
                height: 22,
                rx: 3,
                class: i < prefix ? "pil-bit-net" : "pil-bit-host",
              }),
            );
            if (cell >= 9) {
              label(svg, x + (cell - 1.5) / 2, y + 15, bit, "pil-bit", "middle");
            }
          }
        });
      }
      const part = Math.floor(Math.min(prefix, 31.5) / per);
      const within = prefix - part * per;
      const split =
        within === per
          ? at(per - 1) + cell - 0.75
          : at(part * per + within) - (within % 8 === 0 && within ? 3.75 : 0.75);
      line(
        svg,
        split,
        top + part * block - 8,
        split,
        top + part * block + rows.length * rowH - 6,
        "pil-split",
      );
      label(svg, split, top + part * block - 12, `/${prefix}`, "pil-label pil-strong", "middle");
      label(svg, left, H - 6, "■ 网络号", "pil-tick pil-a");
      label(svg, left + 70, H - 6, "■ 主机号", "pil-tick pil-b");
    },
  };
  const CONCEPTS = Object.freeze(
    Object.fromEntries(
      Object.entries(LEARNING_EXPLORE_CONCEPTS)
        .filter(([name]) => Object.hasOwn(DRAW, name))
        .map(([name, spec]) => [name, { compute: spec.compute, draw: DRAW[name] }]),
    ),
  );

  // ---------- 渲染 ----------
  function enableRadioKeys(group: HTMLElement): void {
    const radios = [...group.querySelectorAll<HTMLButtonElement>('button[role="radio"]')];
    const syncTabStop = () => {
      const active = radios.find((b) => b.getAttribute("aria-checked") === "true") ?? radios[0];
      for (const radio of radios) {
        radio.tabIndex = radio === active ? 0 : -1;
      }
    };
    // Let the existing click handlers select, enqueue and redraw exactly once.
    syncTabStop();
    group.addEventListener("click", syncTabStop);
    group.addEventListener("keydown", (event) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return;
      }
      let step: number;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        step = 1;
      } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        step = -1;
      } else {
        return;
      }
      const index = radios.findIndex((radio) => radio === event.target);
      if (index < 0 || radios.length < 2) {
        return;
      }
      event.preventDefault();
      const next = radios[(index + step + radios.length) % radios.length];
      next.click();
      next.focus();
    });
  }

  function slider(
    entry: VarEntry,
    value: unknown,
    onInput: (value: unknown, input?: HTMLInputElement) => void,
  ): { wrap: HTMLElement; set: (x: number) => void } {
    const wrap = E(entry.options ? "div" : "label", "pil-control");
    const head = E("span", "pil-control-head");
    const out = E("output", "pil-control-value");
    head.append(rich(E("span"), entry.label), out);
    wrap.append(head);
    if (entry.options) {
      const group = E("div", "pil-segmented");
      group.setAttribute("role", "radiogroup");
      group.setAttribute("aria-label", entry.label);
      for (const [optionValue, text] of entry.options) {
        const b = E("button", "pil-seg", text);
        b.type = "button";
        b.setAttribute("role", "radio");
        b.setAttribute("aria-checked", String(optionValue === value));
        b.addEventListener("click", () => {
          for (const other of group.children) {
            other.setAttribute("aria-checked", String(other === b));
          }
          onInput(optionValue);
        });
        group.append(b);
      }
      enableRadioKeys(group);
      head.lastChild?.remove();
      wrap.append(group);
      return { wrap, set() {} };
    }
    if (entry.type === "text") {
      const input = E("input", "pil-text");
      input.value = String(value);
      input.spellcheck = false;
      input.setAttribute("aria-label", entry.label);
      input.addEventListener("change", () => onInput(input.value.trim(), input));
      head.lastChild?.remove();
      wrap.append(input);
      return { wrap, set() {} };
    }
    const input = E("input", "pil-range");
    input.type = "range";
    input.setAttribute("aria-label", entry.label);
    const toPos = (x: number): number =>
      entry.log
        ? Math.round((1000 * Math.log(x / entry.min)) / Math.log(entry.max / entry.min))
        : x;
    const fromPos = (p: string): number =>
      entry.log ? sig(entry.min * (entry.max / entry.min) ** (Number(p) / 1000), 3) : Number(p);
    if (entry.log) {
      input.min = "0";
      input.max = "1000";
      input.step = "1";
    } else {
      input.min = String(entry.min);
      input.max = String(entry.max);
      input.step = String(entry.step || "any");
    }
    const show = (x: number): void => {
      const unit = entry.unit;
      out.textContent =
        unit && FACTOR[unit] ? fmt(x * FACTOR[unit], BASE[unit]) : unit ? fmt(x, unit) : num(x);
    };
    input.value = String(toPos(value as number));
    show(value as number);
    input.addEventListener("input", () => {
      const x = fromPos(input.value);
      show(x);
      onInput(x);
    });
    wrap.append(input);
    return {
      wrap,
      set(x) {
        input.value = String(toPos(x));
        show(x);
      },
    };
  }
  function readouts(host: HTMLElement, rows: ConceptComputeResult["readouts"]): void {
    host.replaceChildren(
      ...rows.map(([name, value, strong]) => {
        const chip = E("div", strong ? "pil-readout pil-readout-strong" : "pil-readout");
        chip.append(rich(E("span"), name), rich(E("b"), value));
        return chip;
      }),
    );
  }
  function askButton(view: ExploreView, h: DeviceHost, describe: () => string): HTMLButtonElement {
    return h.button(
      "问碧琪",
      async () => {
        try {
          if (!(await view.flush())) {
            return;
          }
          await h.call("chat.send", {
            sessionKey: view.ref.sessionKey,
            idempotencyKey: h.uid(),
            message: `请结合我现在的实验状态讲一讲。\nactivity_id: ${view.ref.id}\n${describe()}\n按实际参数解释为什么是这个结果；拖动参数只算操作，不算掌握。`,
          });
          view.say("已把当前状态交给碧琪");
        } catch (error) {
          view.say((error as Error).message || "暂时无法发送问题");
        }
      },
      "pinkie-il-quiet pil-ask",
    );
  }
  function figureLoop(view: ExploreView, figure: HTMLElement, paint: (W: number) => void): void {
    view.draw = () => {
      if (!view.loaded || !view.visible || !view.expanded || view.disposed) {
        return;
      }
      const W = Math.max(280, Math.floor(figure.clientWidth || 560));
      paint(W);
    };
    let last = 0;
    const observer = deps.createResizeObserver(() => {
      const w = Math.floor(figure.clientWidth);
      if (w && w !== last) {
        last = w;
        view.scheduleDraw();
      }
    });
    if (observer) {
      view.resize = observer;
      observer.observe(figure);
    }
  }

  function renderConcept(view: ExploreView, h: DeviceHost): void {
    const record = view.data.visual;
    const d = record.definition as { concept: string; vars: VarEntry[] };
    // The host can replace the visual record without remounting these controls.
    const currentValues = () => (view.data.visual.state as { values: Rec }).values;
    const concept = Object.hasOwn(CONCEPTS, d.concept) ? CONCEPTS[d.concept] : undefined;
    if (!concept) {
      view.body.append(E("p", "pinkie-il-error", "这个实验需要更新碧琪后才能显示"));
      return;
    }
    const root = E("div", "pil-x");
    const formula = E("div", "pil-formula");
    const figure = E("div", "pil-figure");
    const stats = E("div", "pil-readouts");
    const hint = E("p", "pil-hint");
    const controls = E("div", "pil-controls");
    formula.setAttribute("aria-live", "off");
    hint.setAttribute("aria-live", "polite");
    root.append(formula, figure, stats, hint, controls);
    view.body.append(root);
    const values = (): Rec =>
      Object.fromEntries(
        d.vars.map((entry) => {
          const raw = currentValues()[entry.key];
          return [
            entry.key,
            entry.unit && FACTOR[entry.unit] ? (raw as number) * FACTOR[entry.unit] : raw,
          ];
        }),
      );
    for (const entry of d.vars) {
      const control = slider(entry, currentValues()[entry.key], (value, input) => {
        if (entry.type === "text" && !IPV4.test(String(value))) {
          view.say("请输入有效的 IPv4 地址，例如 192.168.10.34", true);
          if (input) {
            input.value = String(currentValues()[entry.key]);
          }
          return;
        }
        currentValues()[entry.key] = value;
        view.enqueue("visual", { state: { values: { [entry.key]: value } } });
        view.scheduleDraw();
      });
      controls.append(control.wrap);
    }
    figureLoop(view, figure, (W) => {
      const v = values();
      const r = concept.compute(v);
      const H =
        d.concept === "subnet" ? (W < 560 ? 250 : 140) : W < 480 && d.concept === "ohm" ? 420 : 250;
      rich(formula, r.formula);
      readouts(stats, r.readouts);
      rich(hint, `注意看：${r.hint}`);
      const svg = svgBox(W, H);
      svg.setAttribute("aria-label", `${record.title}：${r.formula}`);
      concept.draw(svg, W, H, v as Num, r);
      figure.replaceChildren(svg);
    });
    root.append(
      askButton(
        view,
        h,
        () =>
          `实验：${record.title}（${d.concept}）\n参数：${JSON.stringify(currentValues())}\n当前结果：${concept
            .compute(values())
            .readouts.map(([a, b]) => `${a}=${b}`)
            .join("，")}`,
      ),
    );
    view.draw?.();
  }

  // ---------- 逻辑函数 ----------
  function literal(term: LogicTerm[]): HTMLElement {
    const span = E("span", "pil-sop");
    if (!term.length) {
      span.textContent = "1";
      return span;
    }
    for (const { v, neg } of term) {
      span.append(E("span", neg ? "pil-bar" : "", v));
    }
    return span;
  }
  function renderLogic(view: ExploreView, h: DeviceHost): void {
    const record = view.data.visual;
    const d = record.definition as unknown as LogicDefinition;
    const currentState = () => view.data.visual.state as { inputs: Num; view: string };
    const vars = d.variables;
    const root = E("div", "pil-x");
    const formula = E("div", "pil-formula");
    const switches = E("div", "pil-switches");
    const tabs = E("div", "pil-segmented pil-tabs");
    const panel = E("div", "pil-figure");
    const hint = E("p", "pil-hint");
    const sop = E("div", "pil-readouts");
    root.append(formula, switches, tabs, panel, sop, hint);
    view.body.append(root);
    formula.textContent = `Y = ${d.expression}`;
    const chip = E("div", "pil-readout pil-readout-strong");
    chip.append(E("span", "", "最简与或式"));
    const expr = E("b");
    expr.append("Y = ");
    if (!d.sop.length) {
      expr.append("0");
    } else {
      d.sop.forEach((term, i) => {
        if (i) {
          expr.append(" + ");
        }
        expr.append(literal(term));
      });
    }
    chip.append(expr);
    sop.append(chip);
    const ones = d.outputs.flatMap((o, m) => (o ? [m] : []));
    const mchip = E("div", "pil-readout");
    mchip.append(
      E("span", "", "最小项"),
      E("b", "", ones.length ? `Σm(${ones.join(", ")})` : "无"),
    );
    sop.append(mchip);
    const lamp = E("div", "pil-lamp");
    const paint = (): void => {
      const state = currentState();
      const env = state.inputs;
      const m = vars.reduce((acc, name) => acc * 2 + env[name], 0);
      const y = evalLogicTree(d.tree, env);
      for (const b of switches.querySelectorAll<HTMLElement>("button[data-var]")) {
        const on = env[b.dataset.var ?? ""] === 1;
        b.setAttribute("aria-pressed", String(on));
        const bit = b.querySelector("b");
        if (bit) {
          bit.textContent = on ? "1" : "0";
        }
      }
      lamp.dataset.on = String(y === 1);
      if (lamp.lastChild) {
        lamp.lastChild.textContent = String(y);
      }
      hint.textContent = `注意看：输入 ${vars.map((name) => `${name}=${env[name]}`).join("、")} 是第 ${m} 号最小项 m${m}，输出 Y=${y}。${state.view === "kmap" ? "卡诺图里相邻格只差一个变量，圈越大消去的变量越多。" : state.view === "gates" ? "亮色导线是 1，灰色是 0。" : "点上面的开关切换输入，对应行会高亮。"}`;
      panel.replaceChildren(
        state.view === "kmap"
          ? kmap(d, m)
          : state.view === "gates"
            ? gates(d, env, panel.clientWidth || 520)
            : truthTable(d, m),
      );
    };
    for (const name of vars) {
      const b = E("button", "pil-switch");
      b.type = "button";
      b.dataset.var = name;
      b.append(E("span", "", name), E("b", "", "0"));
      b.setAttribute("aria-label", `输入 ${name}`);
      b.addEventListener("click", () => {
        const state = currentState();
        state.inputs[name] = 1 - state.inputs[name];
        view.enqueue("visual", { state: { inputs: { [name]: state.inputs[name] } } });
        paint();
      });
      switches.append(b);
    }
    lamp.append(E("span", "", "Y"), E("b", "", "0"));
    switches.append(E("span", "pil-arrow", "→"), lamp);
    for (const [key, text] of [
      ["table", "真值表"],
      ["kmap", "卡诺图"],
      ["gates", "逻辑图"],
    ]) {
      const b = E("button", "pil-seg", text);
      b.type = "button";
      b.setAttribute("aria-checked", String(currentState().view === key));
      b.setAttribute("role", "radio");
      b.addEventListener("click", () => {
        currentState().view = key;
        for (const other of tabs.children) {
          other.setAttribute("aria-checked", String(other === b));
        }
        view.enqueue("visual", { state: { view: key } });
        paint();
      });
      tabs.append(b);
    }
    tabs.setAttribute("role", "radiogroup");
    tabs.setAttribute("aria-label", "视图");
    enableRadioKeys(tabs);
    view.draw = paint;
    root.append(
      askButton(
        view,
        h,
        () =>
          `逻辑函数 Y = ${d.expression}\n当前输入：${JSON.stringify(currentState().inputs)}，视图：${currentState().view}`,
      ),
    );
    paint();
  }
  function truthTable(d: LogicDefinition, current: number): HTMLElement {
    const wrap = E("div", "pil-table-wrap");
    const table = E("table", d.variables.length >= 4 ? "pil-table pil-table-compact" : "pil-table");
    const head = E("tr");
    for (const name of [...d.variables, "Y"]) {
      head.append(E("th", "", name));
    }
    head.prepend(E("th", "pil-muted", "m"));
    table.append(head);
    d.outputs.forEach((y, m) => {
      const row = E("tr");
      if (m === current) {
        row.className = "pil-row-current";
      }
      row.append(E("td", "pil-muted", m));
      d.variables.forEach((_, i) =>
        row.append(E("td", "", (m >> (d.variables.length - 1 - i)) & 1)),
      );
      row.append(E("td", y ? "pil-one" : "", y));
      table.append(row);
    });
    wrap.append(table);
    return wrap;
  }
  function kmap(d: LogicDefinition, current: number): HTMLElement {
    const vars = d.variables;
    const n = vars.length;
    const rowsVars = vars.slice(0, Math.floor(n / 2));
    const colVars = vars.slice(Math.floor(n / 2));
    const rows = GRAY[rowsVars.length];
    const cols = GRAY[colVars.length];
    const wrap = E("div", "pil-table-wrap");
    const table = E("table", "pil-kmap");
    const bits = (value: number, width: number): string =>
      width ? value.toString(2).padStart(width, "0") : "";
    const head = E("tr");
    head.append(E("th", "pil-muted", `${rowsVars.join("") || " "}\\${colVars.join("")}`));
    for (const c of cols) {
      head.append(E("th", "", bits(c, colVars.length)));
    }
    table.append(head);
    const groups = d.sop.map((term) =>
      d.outputs.flatMap((_, m) =>
        term.every(({ v, neg }) => ((m >> (n - 1 - vars.indexOf(v))) & 1) === (neg ? 0 : 1))
          ? [m]
          : [],
      ),
    );
    for (const r of rows) {
      const tr = E("tr");
      tr.append(E("th", "", bits(r, rowsVars.length) || "—"));
      for (const c of cols) {
        const m = (r << colVars.length) | c;
        const cell = E("td", d.outputs[m] ? "pil-one" : "", d.outputs[m]);
        const inGroups = groups.flatMap((g, i) => (g.includes(m) ? [i] : []));
        if (inGroups.length) {
          cell.dataset.group = String(inGroups[0] % 4);
          cell.style.setProperty("--rings", String(inGroups.length));
        }
        if (m === current) {
          cell.classList.add("pil-cell-current");
        }
        cell.append(E("small", "", `m${m}`));
        tr.append(cell);
      }
      table.append(tr);
    }
    wrap.append(table);
    if (groups.length) {
      const legend = E("div", "pil-kmap-legend");
      d.sop.forEach((term, i) => {
        const item = E("span", "pil-kmap-key");
        item.dataset.group = String(i % 4);
        item.append(literal(term));
        legend.append(item);
      });
      wrap.append(legend);
    }
    return wrap;
  }
  function gates(d: LogicDefinition, env: Num, width: number): SVGElement {
    // 国标矩形门：与 &，或 ≥1，非 1（输出带圈），异或 =1。从右往左按树深度排列。
    const kids = (node: LogicAstNode): LogicAstNode[] | null => ("args" in node ? node.args : null);
    const depth = (node: LogicAstNode): number => {
      const args = kids(node);
      return args ? 1 + Math.max(...args.map(depth)) : 0;
    };
    const leaves = (node: LogicAstNode): number => {
      const args = kids(node);
      return args ? args.reduce((s, a) => s + leaves(a), 0) : 1;
    };
    const leafText = (node: LogicAstNode): string =>
      node.op === "var" ? node.name : node.op === "const" ? String(node.value) : "";
    const D = depth(d.tree);
    const rowsCount = leaves(d.tree);
    const W = Math.max(300, width);
    const colW = (W - 90) / Math.max(1, D);
    const rowH = 34;
    const H = Math.max(120, rowsCount * rowH + 24);
    const svg = svgBox(W, H);
    let next = 0;
    const place = (node: LogicAstNode, level: number): { x: number; y: number; value: number } => {
      const args = kids(node);
      if (!args) {
        const y = 18 + (next++ + 0.5) * rowH;
        return { x: 50, y, value: evalLogicTree(node, env) };
      }
      const placed = args.map((arg) => place(arg, level + 1));
      const x = 50 + (D - level) * colW;
      const y = placed.reduce((s, k) => s + k.y, 0) / placed.length;
      const value = evalLogicTree(node, env);
      const gh = Math.max(28, placed.length * 18);
      const gx = x - 34;
      placed.forEach((k, i) => {
        const iy = args.length === 1 ? y : y - gh / 2 + (gh * (i + 0.5)) / placed.length;
        const mid = (k.x + gx) / 2;
        poly(
          svg,
          [
            [k.x, k.y],
            [mid, k.y],
            [mid, iy],
            [gx, iy],
          ],
          k.value ? "pil-wire-on" : "pil-wire-off",
        );
      });
      svg.append(
        S("rect", { x: gx, y: y - gh / 2, width: 30, height: gh, rx: 3, class: "pil-gate" }),
      );
      label(svg, gx + 15, y + 4, GATE_TEXT[node.op], "pil-gate-text", "middle");
      if (node.op === "not") {
        svg.append(S("circle", { cx: gx + 34, cy: y, r: 4, class: "pil-gate" }));
      }
      return { x: gx + (node.op === "not" ? 38 : 30), y, value };
    };
    const out = place(d.tree, 0);
    line(svg, out.x, out.y, W - 30, out.y, out.value ? "pil-wire-on" : "pil-wire-off");
    label(svg, W - 26, out.y + 4, `Y=${out.value}`, "pil-label pil-strong");
    let row = 0;
    const walk = (node: LogicAstNode): void => {
      const args = kids(node);
      if (args) {
        args.forEach(walk);
        return;
      }
      const y = 18 + (row++ + 0.5) * rowH;
      const value = evalLogicTree(node, env);
      label(
        svg,
        40,
        y + 4,
        `${leafText(node)}=${value}`,
        value ? "pil-label pil-a" : "pil-tick",
        "end",
      );
    };
    walk(d.tree);
    return svg;
  }

  // ---------- 时序 ----------
  const wave = (def: TimingLabDefinition, state: TimingLabState): number[] =>
    computeTimingWave(def, state);
  function renderTiming(view: ExploreView, h: DeviceHost): void {
    const record = view.data.visual;
    const d = record.definition as unknown as TimingLabDefinition & {
      bits: number;
      edge: string;
      name: string;
      inputNames: string[];
    };
    const state = record.state as unknown as TimingLabState & { cursor: number };
    const root = E("div", "pil-x");
    const formula = E("div", "pil-formula");
    const figure = E("div", "pil-figure");
    const stats = E("div", "pil-readouts");
    const hint = E("p", "pil-hint");
    const controls = E("div", "pil-controls");
    root.append(formula, figure, stats, hint, controls);
    view.body.append(root);
    formula.textContent =
      d.device === "counter"
        ? `${d.bits} 位${d.direction === "up" ? "加法" : "减法"}计数器：每个${d.edge === "rising" ? "上升沿" : "下降沿"}计 1，模 ${1 << d.bits}`
        : `${d.name}特性方程：${EQUATION[d.device]}，${d.edge === "rising" ? "上升沿" : "下降沿"}触发`;
    if (d.device !== "counter") {
      const q0 = E("button", "pinkie-il-button pil-inline-button", "");
      q0.type = "button";
      const sync = (): void => {
        q0.textContent = `初态 Q = ${state.q0}（点击切换）`;
      };
      q0.addEventListener("click", () => {
        state.q0 = 1 - state.q0;
        sync();
        view.enqueue("visual", { state: { q0: state.q0 } });
        view.scheduleDraw();
      });
      sync();
      controls.append(q0);
    }
    figureLoop(view, figure, (W) => {
      const q = wave(d, state);
      const rows = d.device === "counter" ? d.bits : d.inputNames.length + 1;
      const left = 46;
      const P = (W - left - 14) / d.clocks;
      const rowH = 40;
      const H = 30 + (rows + 1) * rowH;
      const svg = svgBox(W, H);
      const rise = d.edge === "rising";
      const level = (y: number, v: number): number => y + (v ? 6 : rowH - 14);
      // 时钟
      let path = `M${left},${level(10, rise ? 0 : 1)}`;
      for (let i = 0; i < d.clocks; i++) {
        const x = left + i * P;
        const a = rise ? 0 : 1;
        path += ` L${x + P / 2},${level(10, a)} L${x + P / 2},${level(10, 1 - a)} L${x + P},${level(10, 1 - a)} L${x + P},${level(10, a)}`;
      }
      svg.append(S("path", { d: path, class: "pil-wave-clk" }));
      label(svg, left - 8, 10 + rowH / 2 + 2, "CP", "pil-tick", "end");
      for (let i = 0; i < d.clocks; i++) {
        const x = left + i * P + P / 2;
        line(svg, x, 4, x, H - 6, i === state.cursor ? "pil-edge-current" : "pil-edge");
        svg.append(
          S("path", {
            d: `M${x - 4},${rise ? 16 : 26} L${x},${rise ? 10 : 32} L${x + 4},${rise ? 16 : 26}`,
            class: "pil-wave-clk",
          }),
        );
        label(svg, x, H - 2, i + 1, "pil-tick", "middle");
      }
      const drawBits = (
        y: number,
        values: number[],
        cls: string,
        clickable: boolean,
        name: string,
      ): void => {
        let d2 = "";
        values.forEach((v, i) => {
          const x = left + i * P;
          d2 += `${i ? "L" : "M"}${x},${level(y, v)} L${x + P},${level(y, v)}`;
        });
        svg.append(S("path", { d: d2, class: cls }));
        if (clickable) {
          values.forEach((v, i) => {
            const hit = S("rect", {
              x: left + i * P + 1,
              y: y + 2,
              width: P - 2,
              height: rowH - 6,
              class: "pil-hit",
              tabindex: 0,
              role: "button",
              "aria-label": `${name} 第 ${i + 1} 个周期 = ${v}，点击切换`,
            });
            const toggle = (): void => {
              state.inputs[name][i] = 1 - state.inputs[name][i];
              state.cursor = i;
              view.enqueue("visual", {
                state: { inputs: { [name]: state.inputs[name] }, cursor: i },
              });
              view.scheduleDraw();
            };
            hit.addEventListener("click", toggle);
            hit.addEventListener("keydown", (e) => {
              const event = e as KeyboardEvent;
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                if (!event.repeat) {
                  toggle();
                }
              }
            });
            svg.append(hit);
            label(svg, left + i * P + P / 4, y + rowH / 2 + 3, v, "pil-bit-label", "middle");
          });
        }
      };
      let y = 10 + rowH;
      if (d.device === "counter") {
        for (let b = 0; b < d.bits; b++) {
          const values = Array.from({ length: d.clocks }, (_, i) => [
            (q[i] >> b) & 1,
            (q[i + 1] >> b) & 1,
          ]);
          let p2 = "";
          values.forEach(([a, c], i) => {
            const x = left + i * P;
            p2 += `${i ? "L" : "M"}${x},${level(y, a)} L${x + P / 2},${level(y, a)} L${x + P / 2},${level(y, c)} L${x + P},${level(y, c)}`;
          });
          svg.append(S("path", { d: p2, class: "pil-wave-q" }));
          label(svg, left - 8, y + rowH / 2 + 2, `Q${b}`, "pil-tick", "end");
          y += rowH;
        }
        q.slice(1).forEach((v, i) =>
          label(svg, left + i * P + P * 0.75, y + 14, v, "pil-label pil-strong", "middle"),
        );
      } else {
        for (const name of d.inputNames) {
          drawBits(y, state.inputs[name], "pil-wave-in", true, name);
          label(svg, left - 8, y + rowH / 2 + 2, name, "pil-tick", "end");
          y += rowH;
        }
        let p2 = `M${left},${level(y, q[0])}`;
        for (let i = 0; i < d.clocks; i++) {
          const x = left + i * P + P / 2;
          p2 += ` L${x},${level(y, q[i])} L${x},${level(y, q[i + 1])} L${left + (i + 1) * P},${level(y, q[i + 1])}`;
        }
        svg.append(S("path", { d: p2, class: "pil-wave-q" }));
        label(svg, left - 8, y + rowH / 2 + 2, "Q", "pil-tick pil-strong", "end");
      }
      const rootNode = figure.getRootNode();
      const active =
        "activeElement" in rootNode
          ? (rootNode as { activeElement: Element | null }).activeElement
          : doc.activeElement;
      const focusedCell = [...figure.querySelectorAll<SVGElement>(".pil-hit")].indexOf(
        active as SVGElement,
      );
      figure.replaceChildren(svg);
      if (focusedCell >= 0) {
        svg.querySelectorAll<SVGElement>(".pil-hit")[focusedCell]?.focus({ preventScroll: true });
      }
      const i = state.cursor;
      if (d.device === "counter") {
        readouts(stats, [
          [
            "第 " + (i + 1) + " 个脉冲后",
            `${q[i + 1].toString(2).padStart(d.bits, "0")}₂ = ${q[i + 1]}`,
            true,
          ],
          ["模", String(1 << d.bits)],
        ]);
        hint.textContent =
          "注意看：Q0 每个脉冲翻转一次，Q1 每 2 个、Q2 每 4 个——高位是低位的二分频。";
      } else {
        const x = (name: string): number => state.inputs[name][i];
        const inputsText = d.inputNames.map((name) => `${name}=${x(name)}`).join("、");
        const rsBad = d.device === "rs" && state.inputs.S.some((s, k) => s && state.inputs.R[k]);
        readouts(stats, [
          [`第 ${i + 1} 个${rise ? "上升沿" : "下降沿"}前`, `${inputsText}，Qⁿ=${q[i]}`],
          ["沿后 Qⁿ⁺¹", String(q[i + 1]), true],
        ]);
        hint.textContent = rsBad
          ? "注意看：出现了 S=R=1，同步 RS 触发器的约束 SR=0 被违反，触发后状态不定（这里按保持画）。"
          : `注意看：Q 只在${rise ? "上升沿" : "下降沿"}（竖线处）按特性方程更新，两个沿之间输入怎么变都不影响 Q。点输入波形的格子可以翻转 0/1。`;
      }
    });
    root.append(
      askButton(
        view,
        h,
        () =>
          `时序实验：${d.name}，${d.edge}\n输入：${JSON.stringify(state.inputs)}，初态 ${state.q0}\nQ 序列：${wave(d, state).join("")}`,
      ),
    );
    view.draw?.();
  }

  // ---------- 协议时序图 ----------
  function renderSequence(view: ExploreView, h: DeviceHost): void {
    const record = view.data.visual;
    const d = record.definition as unknown as SequenceDefinition;
    const state = record.state as { step: number; seeds: Num };
    const root = E("div", "pil-x");
    const figure = E("div", "pil-figure");
    const detail = E("div", "pil-detail");
    const nav = E("div", "pil-nav");
    const controls = E("div", "pil-controls");
    root.append(figure, detail, nav, controls);
    view.body.append(root);
    let timer: unknown = 0;
    const go = (step: number): void => {
      state.step = clamp(step, 0, d.messages.length);
      view.enqueue("visual", { state: { step: state.step } });
      view.scheduleDraw();
    };
    const prev = h.button("上一步", () => go(state.step - 1));
    const next = h.button("下一步", () => go(state.step + 1), "pinkie-il-primary");
    const play = h.button("自动播放", () => {
      if (timer) {
        deps.clearInterval(timer);
        timer = 0;
        play.textContent = "自动播放";
        return;
      }
      if (state.step >= d.messages.length) {
        go(0);
      }
      play.textContent = "暂停";
      timer = deps.setInterval(() => {
        if (!view.element.isConnected || state.step >= d.messages.length) {
          deps.clearInterval(timer);
          timer = 0;
          play.textContent = "重新播放";
          return;
        }
        go(state.step + 1);
      }, 1300);
    });
    const counter = E("span", "pil-tick");
    nav.append(prev, counter, next, play);
    view.stopTimer = () => {
      deps.clearInterval(timer);
      timer = 0;
    };
    for (const name of Object.keys(d.seeds || {})) {
      const wrap = E("label", "pil-control");
      const input = E("input", "pil-text");
      input.type = "number";
      input.min = "0";
      input.value = String(state.seeds[name]);
      wrap.append(
        E(
          "span",
          "pil-control-head",
          `初始序号 ${name}（${name === "x" ? d.actors[0] : d.actors[1]}）`,
        ),
        input,
      );
      input.addEventListener("change", () => {
        const value = Math.floor(Number(input.value));
        if (!Number.isInteger(value) || value < 0) {
          input.value = String(state.seeds[name]);
          return;
        }
        state.seeds[name] = value;
        view.enqueue("visual", { state: { seeds: { [name]: value } } });
        view.scheduleDraw();
      });
      controls.append(wrap);
    }
    figureLoop(view, figure, (W) => {
      const n = d.actors.length;
      const top = 40;
      const gap = 46;
      const H = top + d.messages.length * gap + 40;
      const xs = d.actors.map((_, i) => 16 + ((W - 32) * (i + 0.5)) / n);
      const svg = svgBox(W, H);
      d.actors.forEach((actor, i) => {
        const w = Math.min((W - 32) / n - 8, 120);
        svg.append(
          S("rect", { x: xs[i] - w / 2, y: 6, width: w, height: 24, rx: 6, class: "pil-actor" }),
        );
        label(svg, xs[i], 22, actor, "pil-label pil-strong", "middle");
        line(svg, xs[i], 30, xs[i], H - 8, "pil-lifeline");
      });
      d.messages.forEach((m, i) => {
        const y = top + (i + 0.7) * gap;
        const shown = i < state.step;
        const current = i === state.step - 1;
        const x1 = xs[m.from];
        const x2 = xs[m.to];
        const dir = Math.sign(x2 - x1);
        const g = S("g", {
          class: shown
            ? current
              ? "pil-msg pil-msg-current"
              : "pil-msg"
            : "pil-msg pil-msg-future",
        });
        g.append(S("line", { x1, y1: y - 10, x2: x2 - dir * 2, y2: y + 6, class: "pil-msg-line" }));
        g.append(
          S("path", {
            d: `M${x2},${y + 6} l${-dir * 9},${-6} l${dir},${8} z`,
            class: "pil-msg-head",
          }),
        );
        if (shown) {
          g.append(
            S(
              "text",
              { x: (x1 + x2) / 2, y: y - 14, "text-anchor": "middle", class: "pil-msg-text" },
              fill(m.label, state.seeds),
            ),
          );
        } else {
          g.append(
            S(
              "text",
              { x: (x1 + x2) / 2, y: y - 14, "text-anchor": "middle", class: "pil-msg-text" },
              `第 ${i + 1} 步`,
            ),
          );
        }
        svg.append(g);
        if (shown && m.states && W >= 420) {
          m.states.forEach((s, k) => {
            if (s) {
              label(
                svg,
                xs[k] + (k === 0 ? -6 : 6),
                y + 18,
                s,
                "pil-state",
                k === 0 ? "end" : "start",
              );
            }
          });
        }
      });
      if (d.start?.some(Boolean) && W >= 420) {
        d.start.forEach((s, k) => {
          if (s) {
            label(
              svg,
              xs[k] + (k === 0 ? -6 : 6),
              top + 2,
              s,
              "pil-state",
              k === 0 ? "end" : "start",
            );
          }
        });
      }
      figure.replaceChildren(svg);
      counter.textContent = `${state.step} / ${d.messages.length}`;
      prev.disabled = state.step <= 0;
      next.disabled = state.step >= d.messages.length;
      const m = d.messages[state.step - 1];
      detail.replaceChildren();
      if (m) {
        detail.append(
          E(
            "strong",
            "",
            `第 ${state.step} 步：${d.actors[m.from]} → ${d.actors[m.to]}  ${fill(m.label, state.seeds)}`,
          ),
        );
        if (m.detail) {
          detail.append(E("p", "", m.detail));
        }
      } else {
        detail.append(E("p", "pil-hint", "点“下一步”或“自动播放”，一条一条看报文怎么走。"));
      }
      if (state.step >= d.messages.length && d.why) {
        detail.append(E("p", "pil-keypoint", d.why));
      }
    });
    root.append(
      askButton(
        view,
        h,
        () =>
          `时序图：${record.title}\n当前第 ${state.step}/${d.messages.length} 步${d.seeds && Object.keys(d.seeds).length ? `，初始序号 ${JSON.stringify(state.seeds)}` : ""}`,
      ),
    );
    view.draw?.();
  }

  function render(view: ExploreView, h: DeviceHost): void {
    const kind = view.data.visual.kind;
    if (kind === "concept_lab") {
      renderConcept(view, h);
    } else if (kind === "logic_lab") {
      renderLogic(view, h);
    } else if (kind === "timing_lab") {
      renderTiming(view, h);
    } else {
      renderSequence(view, h);
    }
  }
  function cleanup(view: ExploreView): void {
    view.stopTimer?.();
    view.stopTimer = null;
  }

  return { kinds: LEARNING_EXPLORE_KINDS, render, cleanup, fmt, wave, CONCEPTS };
}
