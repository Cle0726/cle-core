// C.le. chat-whiteboard SVG renderer (K6-13).
//
// DOM half of the whiteboard ported from the Pinkie injection
// `ui/injections/laolao-whiteboard.js`: the day/night palette, the modal and
// toolbar DOM, SVG painting of items / selection overlay / live draft, and PNG
// export. Geometry, text wrapping, and stacking order come from the pure
// engine in `./chat-whiteboard.ts`; pointer gestures, sync, and view
// persistence stay with `whiteboard-controller.ts`.

import { pngOf, type CanvasLike } from "../../lib/rich-chart/rich-chart.ts";
import {
  WHITEBOARD_NOTE_COLORS,
  WHITEBOARD_TOOLS,
  formatWhiteboardExportFilename,
  isValidWhiteboardInkColor,
  sortWhiteboardItemsForRender,
  whiteboardBbox,
  whiteboardBounds,
  whiteboardCentre,
  whiteboardEdgePoint,
  whiteboardInkPath,
  wrapWhiteboardText,
  type WhiteboardItem,
  type WhiteboardNoteColorId,
  type WhiteboardResizeEdge,
  type WhiteboardView,
} from "./chat-whiteboard.ts";

export const WHITEBOARD_SVG_NS = "http://www.w3.org/2000/svg";
export const WHITEBOARD_FONT =
  'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';

export interface WhiteboardPalette {
  bg: string;
  dot: string;
  ink: string;
  text: string;
  muted: string;
  box: string;
  link: string;
  edge: string;
  pick: string;
  pinkie: string;
  onPinkie: string;
  note: Record<WhiteboardNoteColorId, string>;
  inkColor: Record<WhiteboardNoteColorId, string>;
}

export const WHITEBOARD_PALETTE: Record<"day" | "night", WhiteboardPalette> = {
  day: {
    bg: "#FBFAF7",
    dot: "#D6D2C8",
    ink: "#2B2A33",
    text: "#2B2A33",
    muted: "#6B675F",
    box: "#6E6A62",
    link: "#5E5A66",
    edge: "#8F897E",
    pick: "#2F5FD0",
    pinkie: "#B0476E",
    onPinkie: "#FFFFFF",
    note: { sun: "#FFF1B8", mint: "#D9F2E3", sky: "#DCEBFA", rose: "#FBE0E6", paper: "#FFFFFF" },
    inkColor: {
      sun: "#C48400",
      mint: "#208658",
      sky: "#256CC2",
      rose: "#C64572",
      paper: "#6B675F",
    },
  },
  night: {
    bg: "#1B1B1E",
    dot: "#3A3A3F",
    ink: "#ECEAE4",
    text: "#F1EFE9",
    muted: "#A8A49B",
    box: "#A9A59C",
    link: "#B9B5C0",
    edge: "#7A766E",
    pick: "#8FB0FF",
    pinkie: "#F09AB8",
    onPinkie: "#1B1B1E",
    note: { sun: "#4A4123", mint: "#203D2E", sky: "#1F3247", rose: "#4A2630", paper: "#2C2C30" },
    inkColor: {
      sun: "#F5CF5F",
      mint: "#64D49E",
      sky: "#7BB8FF",
      rose: "#F493B5",
      paper: "#C8C4BC",
    },
  },
};

function resolveInkStrokeColor(
  color: string | undefined,
  p: WhiteboardPalette,
  mine: boolean,
): string {
  if (!color || !isValidWhiteboardInkColor(color)) {
    return mine ? p.pinkie : p.ink;
  }
  if (color === "ink") {
    return p.ink;
  }
  if (color === "pinkie") {
    return p.pinkie;
  }
  if (color in p.inkColor) {
    return p.inkColor[color as WhiteboardNoteColorId];
  }
  return color;
}

export function isWhiteboardNight(doc: Document): boolean {
  return doc.querySelector('[data-pinkie-night],[data-theme-mode="dark"]') !== null;
}

export function getWhiteboardPalette(doc: Document): WhiteboardPalette {
  return WHITEBOARD_PALETTE[isWhiteboardNight(doc) ? "night" : "day"];
}

export type WhiteboardDraft =
  | { kind: "ink"; color: string; points: Array<[number, number]> }
  | { kind: "box"; x: number; y: number; w: number; h: number }
  | { kind: "link"; from: string; to?: string; tx: number; ty: number };

export interface WhiteboardDomHandlers {
  onTool: (id: string) => void;
  onColor: (id: WhiteboardNoteColorId) => void;
  onFit: () => void;
  onZoom: (direction: "in" | "out" | "reset") => void;
  onDelete: () => void;
  onExport: () => void;
  onToggleWindowSize?: () => void;
  onClose: () => void;
}

export interface WhiteboardDomRefs {
  scrim: HTMLDivElement;
  dialog: HTMLDivElement;
  svg: SVGSVGElement;
  bg: SVGRectElement;
  world: SVGGElement;
  itemsLayer: SVGGElement;
  draftLayer: SVGGElement;
  overlayLayer: SVGGElement;
  editor: HTMLTextAreaElement;
  bar: HTMLElement;
  colorsBox: HTMLDivElement;
  delBtn: HTMLButtonElement;
  exportBtn: HTMLButtonElement;
  windowSizeBtn: HTMLButtonElement;
  closeBtn: HTMLButtonElement;
  zoomLabel: HTMLButtonElement;
  empty: HTMLParagraphElement;
  statusEl: HTMLParagraphElement;
  toolButtons: Map<string, HTMLButtonElement>;
  colorButtons: Map<WhiteboardNoteColorId, HTMLButtonElement>;
}

type Attrs = Record<string, string | number | undefined>;

const r1 = (v: number): number => Math.round(v * 10) / 10;

function setAttrs(node: Element, attrs: Attrs): void {
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined) {
      node.setAttribute(k, String(v));
    }
  }
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  tag: K,
  attrs: Attrs = {},
  text?: string,
): SVGElementTagNameMap[K] {
  const node = doc.createElementNS(WHITEBOARD_SVG_NS, tag);
  setAttrs(node, attrs);
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function htmlEl<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  cls: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  node.className = cls;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function button(doc: Document, cls: string, text: string, title: string, onClick: () => void) {
  const node = htmlEl(doc, "button", cls, text);
  node.type = "button";
  node.title = title;
  node.addEventListener("click", onClick);
  return node;
}

let measureCtx: CanvasRenderingContext2D | null | undefined;
function measurer(doc: Document): (s: string) => number {
  measureCtx ??= doc.createElement("canvas").getContext("2d");
  const ctx = measureCtx;
  if (!ctx) {
    return (s) => s.length * 14;
  }
  ctx.font = `14px ${WHITEBOARD_FONT}`;
  return (s) => ctx.measureText(s).width;
}

let patternSeq = 0;

export function createWhiteboardDom(
  doc: Document,
  handlers: WhiteboardDomHandlers,
): WhiteboardDomRefs {
  const scrim = htmlEl(doc, "div", "pk-whiteboard__scrim");
  scrim.hidden = true;
  scrim.setAttribute("aria-hidden", "true");
  scrim.addEventListener("click", handlers.onClose);
  const dialog = htmlEl(doc, "div", "pk-whiteboard");
  setAttrs(dialog, { role: "dialog", "aria-modal": "true", "aria-label": "白板" });
  dialog.tabIndex = -1;
  dialog.dataset.tool = "select";
  dialog.hidden = true;
  const stage = htmlEl(doc, "div", "pk-whiteboard__stage");
  const svg = svgEl(doc, "svg", {
    class: "pk-whiteboard__svg",
    role: "img",
    "aria-label": "白板画布",
  });
  const patternId = `pk-wb-dots-${++patternSeq}`;
  const pattern = svgEl(doc, "pattern", {
    id: patternId,
    patternUnits: "userSpaceOnUse",
    width: 24,
    height: 24,
  });
  pattern.append(svgEl(doc, "circle", { cx: 1.5, cy: 1.5, r: 1.1 }));
  const defs = svgEl(doc, "defs");
  defs.append(pattern);
  const bg = svgEl(doc, "rect", { width: "100%", height: "100%" });
  const dots = svgEl(doc, "rect", {
    width: "100%",
    height: "100%",
    fill: `url(#${patternId})`,
    "pointer-events": "none",
  });
  const world = svgEl(doc, "g", { class: "pk-wb-world" });
  const itemsLayer = svgEl(doc, "g", { class: "pk-wb-items" });
  const draftLayer = svgEl(doc, "g", { class: "pk-wb-draft", "pointer-events": "none" });
  const overlayLayer = svgEl(doc, "g", { class: "pk-wb-overlay", "pointer-events": "none" });
  world.append(itemsLayer, draftLayer, overlayLayer);
  svg.append(defs, bg, dots, world);
  const editor = htmlEl(doc, "textarea", "pk-whiteboard__edit");
  editor.setAttribute("aria-label", "编辑文字");
  editor.hidden = true;
  const empty = htmlEl(
    doc,
    "p",
    "pk-whiteboard__empty",
    "白板是空的。选「便签」点一下放一张，选「手写」直接写；双击空白处也能放便签。",
  );
  empty.hidden = true;
  stage.append(svg, editor, empty);

  const bar = htmlEl(doc, "header", "pk-whiteboard__bar");
  const title = htmlEl(doc, "strong", "pk-whiteboard__title", "白板");
  const toolButtons = new Map<string, HTMLButtonElement>();
  const toolsBox = htmlEl(doc, "div", "pk-whiteboard__group pk-whiteboard__tools");
  setAttrs(toolsBox, { role: "toolbar", "aria-label": "白板工具" });
  for (const tool of WHITEBOARD_TOOLS) {
    const b = button(
      doc,
      "pk-whiteboard__btn",
      tool.label,
      `${tool.tip}（${tool.key.toUpperCase()}）`,
      () => handlers.onTool(tool.id),
    );
    setAttrs(b, { "data-tool": tool.id, "aria-pressed": "false" });
    toolButtons.set(tool.id, b);
    toolsBox.append(b);
  }
  const colorButtons = new Map<WhiteboardNoteColorId, HTMLButtonElement>();
  const colorsBox = htmlEl(doc, "div", "pk-whiteboard__group");
  setAttrs(colorsBox, { role: "group", "aria-label": "便签颜色" });
  for (const color of WHITEBOARD_NOTE_COLORS) {
    const b = button(
      doc,
      "pk-whiteboard__btn pk-whiteboard__swatch",
      "",
      `便签颜色：${color.name}`,
      () => handlers.onColor(color.id),
    );
    setAttrs(b, {
      "data-color": color.id,
      "aria-pressed": "false",
      "aria-label": `便签颜色：${color.name}`,
    });
    b.style.setProperty("--sw", WHITEBOARD_PALETTE.day.note[color.id]);
    b.style.setProperty("--sw-night", WHITEBOARD_PALETTE.night.note[color.id]);
    colorButtons.set(color.id, b);
    colorsBox.append(b);
  }
  const delBtn = button(
    doc,
    "pk-whiteboard__btn",
    "删除",
    "删除选中的元素（Delete）",
    handlers.onDelete,
  );
  delBtn.disabled = true;
  const zoomLabel = button(doc, "pk-whiteboard__btn pk-whiteboard__zoom", "100%", "回到 100%", () =>
    handlers.onZoom("reset"),
  );
  const fitBtn = button(doc, "pk-whiteboard__btn", "全部", "显示全部内容", handlers.onFit);
  const zoomBox = htmlEl(doc, "div", "pk-whiteboard__group");
  zoomBox.append(
    button(doc, "pk-whiteboard__btn", "−", "缩小", () => handlers.onZoom("out")),
    zoomLabel,
    button(doc, "pk-whiteboard__btn", "+", "放大", () => handlers.onZoom("in")),
    fitBtn,
  );
  const exportBtn = button(
    doc,
    "pk-whiteboard__btn",
    "导出 PNG",
    "把白板导出成图片",
    handlers.onExport,
  );
  const windowSizeBtn = button(
    doc,
    "pk-whiteboard__btn pk-whiteboard__win-toggle",
    "缩小窗口",
    "切换为可拖拽缩放的浮动窗口",
    () => handlers.onToggleWindowSize?.(),
  );
  setAttrs(windowSizeBtn, { "data-action": "toggle-window-size", "aria-pressed": "false" });
  const closeBtn = button(doc, "pk-whiteboard__btn", "关闭", "关闭白板（Esc）", handlers.onClose);
  closeBtn.setAttribute("aria-label", "关闭白板");
  const actionsBox = htmlEl(doc, "div", "pk-whiteboard__group pk-whiteboard__actions");
  actionsBox.append(exportBtn, windowSizeBtn, closeBtn);
  const statusEl = htmlEl(doc, "p", "pk-whiteboard__status");
  setAttrs(statusEl, { role: "status", "aria-live": "polite" });
  bar.append(title, toolsBox, colorsBox, delBtn, zoomBox, actionsBox);
  dialog.append(bar, stage, statusEl);
  const resizeEdges: WhiteboardResizeEdge[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];
  for (const edge of resizeEdges) {
    const grip = htmlEl(doc, "div", `pk-whiteboard__win-resize pk-whiteboard__win-resize--${edge}`);
    setAttrs(grip, { "data-win-resize": edge, "aria-hidden": "true" });
    dialog.append(grip);
  }
  return {
    scrim,
    dialog,
    svg,
    bg,
    world,
    itemsLayer,
    draftLayer,
    overlayLayer,
    editor,
    bar,
    colorsBox,
    delBtn,
    exportBtn,
    windowSizeBtn,
    closeBtn,
    zoomLabel,
    empty,
    statusEl,
    toolButtons,
    colorButtons,
  };
}

function itemNode(
  doc: Document,
  it: WhiteboardItem,
  p: WhiteboardPalette,
  items: Map<string, WhiteboardItem>,
  selected: string,
): SVGGElement | null {
  const mine = it.by === "pinkie";
  const picked = selected === it.id;
  const cls = `pk-whiteboard__item${mine ? " is-pinkie" : ""}`;
  const g = svgEl(doc, "g", {
    class: cls,
    "data-id": it.id,
    "data-kind": it.kind,
    "data-by": it.by ?? "user",
  });
  if (mine) {
    g.append(svgEl(doc, "title", {}, "碧琪做的"));
  }
  const font = { "font-family": WHITEBOARD_FONT };
  if (it.kind === "note") {
    const fill = p.note[it.color] ?? p.note.sun;
    g.append(
      svgEl(doc, "rect", {
        x: it.x,
        y: it.y,
        width: it.w,
        height: it.h,
        rx: 6,
        fill,
        stroke: p.edge,
        "stroke-width": 1,
      }),
    );
    const t = svgEl(doc, "text", {
      x: it.x + 10,
      y: it.y + 24,
      fill: p.text,
      "font-size": 14,
      ...font,
    });
    const maxLines = Math.max(1, Math.floor((it.h - 16) / 20));
    wrapWhiteboardText(it.text, it.w - 20, maxLines, measurer(doc)).forEach((line, i) => {
      t.append(svgEl(doc, "tspan", { x: it.x + 10, dy: i ? 20 : 0 }, line || " "));
    });
    g.append(t);
  } else if (it.kind === "box") {
    const r = { x: it.x, y: it.y, width: it.w, height: it.h, rx: 12, fill: "none" };
    g.append(
      svgEl(doc, "rect", {
        ...r,
        stroke: "transparent",
        "stroke-width": 14,
        "pointer-events": "stroke",
      }),
      svgEl(doc, "rect", {
        ...r,
        stroke: mine ? p.pinkie : p.box,
        "stroke-width": 1.6,
        "pointer-events": "none",
      }),
      svgEl(
        doc,
        "text",
        {
          x: it.x + 14,
          y: it.y + 5,
          fill: it.label ? p.text : p.muted,
          stroke: p.bg,
          "stroke-width": 6,
          "paint-order": "stroke",
          "font-size": 13,
          "font-weight": 600,
          ...font,
        },
        it.label || "未命名分组",
      ),
    );
  } else if (it.kind === "ink") {
    const d = whiteboardInkPath(it.points, it.straight);
    const stroke = picked ? p.pick : resolveInkStrokeColor(it.color, p, mine);
    g.append(
      svgEl(doc, "path", {
        d,
        fill: "none",
        stroke: "transparent",
        "stroke-width": 14,
        "stroke-linecap": "round",
        "pointer-events": "stroke",
      }),
      svgEl(doc, "path", {
        d,
        fill: "none",
        stroke,
        "stroke-width": it.width ?? 2,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "pointer-events": "none",
      }),
    );
  } else {
    const a = items.get(it.from);
    const b = items.get(it.to);
    const A = a && whiteboardBbox(a);
    const B = b && whiteboardBbox(b);
    if (!A || !B) {
      return null;
    }
    const [x1, y1] = whiteboardEdgePoint(A, ...whiteboardCentre(B));
    const [x2, y2] = whiteboardEdgePoint(B, ...whiteboardCentre(A));
    const color = picked ? p.pick : mine ? p.pinkie : p.link;
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const tip = (da: number): string =>
      `${r1(x2 - 10 * Math.cos(ang + da))} ${r1(y2 - 10 * Math.sin(ang + da))}`;
    const line = { x1: r1(x1), y1: r1(y1), x2: r1(x2), y2: r1(y2) };
    g.append(
      svgEl(doc, "line", {
        ...line,
        stroke: "transparent",
        "stroke-width": 14,
        "pointer-events": "stroke",
      }),
      svgEl(doc, "line", {
        ...line,
        stroke: color,
        "stroke-width": 1.6,
        "stroke-linecap": "round",
        "pointer-events": "none",
      }),
      svgEl(doc, "path", {
        d: `M${r1(x2)} ${r1(y2)}L${tip(-0.45)}L${tip(0.45)}Z`,
        fill: color,
        "pointer-events": "none",
      }),
    );
    if (it.label) {
      g.append(
        svgEl(
          doc,
          "text",
          {
            x: r1((x1 + x2) / 2),
            y: r1((y1 + y2) / 2 - 6),
            "text-anchor": "middle",
            fill: p.text,
            stroke: p.bg,
            "stroke-width": 4,
            "paint-order": "stroke",
            "font-size": 12,
            ...font,
          },
          it.label,
        ),
      );
    }
  }
  if (mine && (it.kind === "note" || it.kind === "box")) {
    const tx = it.x + it.w - 40;
    const ty = it.y - 9;
    g.append(
      svgEl(doc, "rect", { x: tx, y: ty, width: 34, height: 18, rx: 9, fill: p.pinkie }),
      svgEl(
        doc,
        "text",
        {
          x: tx + 17,
          y: ty + 13,
          "text-anchor": "middle",
          fill: p.onPinkie,
          "font-size": 11,
          "font-weight": 600,
          ...font,
        },
        "碧琪",
      ),
    );
  }
  return g;
}

function outline(
  doc: Document,
  it: WhiteboardItem | undefined,
  p: WhiteboardPalette,
  z: number,
  dash: string,
  handle: boolean,
): SVGElement[] {
  const b = it && whiteboardBbox(it);
  if (!it || !b) {
    return [];
  }
  const nodes: SVGElement[] = [
    svgEl(doc, "rect", {
      x: b.x - 6,
      y: b.y - 6,
      width: b.w + 12,
      height: b.h + 12,
      rx: 8,
      fill: "none",
      stroke: p.pick,
      "stroke-width": 1.5 / z,
      "stroke-dasharray": dash,
    }),
  ];
  if (handle && (it.kind === "note" || it.kind === "box")) {
    const k = 12 / z;
    nodes.push(
      svgEl(doc, "rect", {
        class: "pk-whiteboard__handle",
        "data-handle": it.id,
        x: b.x + b.w - k / 2,
        y: b.y + b.h - k / 2,
        width: k,
        height: k,
        rx: 2,
        fill: p.pick,
        "pointer-events": "all",
      }),
    );
  }
  return nodes;
}

function draftNodes(
  doc: Document,
  draft: WhiteboardDraft | null,
  p: WhiteboardPalette,
  items: Map<string, WhiteboardItem>,
): SVGElement[] {
  if (!draft) {
    return [];
  }
  if (draft.kind === "ink") {
    return [
      svgEl(doc, "path", {
        d: whiteboardInkPath(draft.points),
        fill: "none",
        stroke: draft.color || p.ink,
        "stroke-width": 2,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    ];
  }
  if (draft.kind === "box") {
    return [
      svgEl(doc, "rect", {
        x: draft.x,
        y: draft.y,
        width: draft.w,
        height: draft.h,
        rx: 12,
        fill: "none",
        stroke: p.box,
        "stroke-width": 1.6,
        "stroke-dasharray": "6 4",
      }),
    ];
  }
  const from = items.get(draft.from);
  const A = from && whiteboardBbox(from);
  if (!A) {
    return [];
  }
  const to = draft.to ? items.get(draft.to) : undefined;
  const B = to && draft.to !== draft.from ? whiteboardBbox(to) : null;
  const [tx, ty] = B ? whiteboardEdgePoint(B, ...whiteboardCentre(A)) : [draft.tx, draft.ty];
  const [x1, y1] = whiteboardEdgePoint(A, tx, ty);
  return [
    svgEl(doc, "line", {
      x1: r1(x1),
      y1: r1(y1),
      x2: r1(tx),
      y2: r1(ty),
      stroke: p.link,
      "stroke-width": 1.6,
      "stroke-linecap": "round",
      "stroke-dasharray": "6 4",
    }),
  ];
}

export function renderWhiteboardScene(
  doc: Document,
  refs: WhiteboardDomRefs,
  state: {
    items: Map<string, WhiteboardItem>;
    selected: string;
    view: WhiteboardView;
    draft: WhiteboardDraft | null;
    linkFrom: string;
  },
): void {
  const p = getWhiteboardPalette(doc);
  const { x, y, z } = state.view;
  refs.bg.setAttribute("fill", p.bg);
  const pattern = refs.svg.querySelector("pattern");
  const dot = pattern?.querySelector("circle");
  if (pattern && dot) {
    setAttrs(pattern, { x: r1(x), y: r1(y), width: r1(24 * z), height: r1(24 * z) });
    setAttrs(dot, { r: Math.max(0.6, 1.1 * z), fill: p.dot });
  }
  refs.world.setAttribute("transform", `translate(${r1(x)} ${r1(y)}) scale(${z})`);
  const live = [...state.items.values()].filter((it) => !it.deleted);
  const nodes = sortWhiteboardItemsForRender(live)
    .map((it) => itemNode(doc, it, p, state.items, state.selected))
    .filter((n): n is SVGGElement => n !== null);
  refs.itemsLayer.replaceChildren(...nodes);
  const linkFrom = state.linkFrom;
  refs.overlayLayer.replaceChildren(
    ...outline(doc, state.items.get(state.selected), p, z, "5 4", true),
    ...(linkFrom && linkFrom !== state.selected
      ? outline(doc, state.items.get(linkFrom), p, z, "2 3", false)
      : []),
  );
  refs.draftLayer.replaceChildren(...draftNodes(doc, state.draft, p, state.items));
  refs.zoomLabel.textContent = `${Math.round(z * 100)}%`;
  refs.delBtn.disabled = !state.items.has(state.selected);
  for (const [id, b] of refs.colorButtons) {
    b.style.setProperty("--sw", WHITEBOARD_PALETTE.day.note[id]);
    b.style.setProperty("--sw-night", WHITEBOARD_PALETTE.night.note[id]);
  }
}

export async function exportWhiteboardPng(
  doc: Document,
  win: Window,
  items: Map<string, WhiteboardItem>,
  now: () => Date = () => new Date(),
): Promise<Blob | null> {
  const live = [...items.values()].filter((it) => !it.deleted);
  const b = whiteboardBounds(live);
  if (!b) {
    return null;
  }
  const view = win as Window & typeof globalThis;
  const pad = 32;
  const w = Math.ceil(b.w + pad * 2);
  const h = Math.ceil(b.h + pad * 2);
  const scale = Math.min(2, 8000 / Math.max(w, h));
  const canvas = doc.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }
  const p = getWhiteboardPalette(doc);
  const svg = svgEl(doc, "svg", {
    xmlns: WHITEBOARD_SVG_NS,
    width: w,
    height: h,
    viewBox: `0 0 ${w} ${h}`,
  });
  const g = svgEl(doc, "g", { transform: `translate(${r1(pad - b.x)} ${r1(pad - b.y)})` });
  for (const it of sortWhiteboardItemsForRender(live)) {
    const node = itemNode(doc, it, p, items, "");
    if (node) {
      g.append(node);
    }
  }
  svg.append(svgEl(doc, "rect", { width: w, height: h, fill: p.bg }), g);
  const xml = new view.XMLSerializer().serializeToString(svg);
  const img = new view.Image();
  const loaded = await new Promise<boolean>((resolve) => {
    img.addEventListener("load", () => resolve(true), { once: true });
    img.addEventListener("error", () => resolve(false), { once: true });
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  });
  if (!loaded) {
    return null;
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  // Use the same resilient encoder as chart export: some WebKit canvases
  // return null from toBlob even though a data URL or raw pixels are available.
  const blob = await pngOf(canvas as unknown as CanvasLike);
  const href = view.URL.createObjectURL(blob);
  const a = doc.createElement("a");
  a.href = href;
  a.download = formatWhiteboardExportFilename(now());
  doc.body.append(a);
  a.click();
  a.remove();
  view.setTimeout(() => view.URL.revokeObjectURL(href), 0);
  return blob;
}
