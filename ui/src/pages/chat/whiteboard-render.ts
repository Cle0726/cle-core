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
  type WhiteboardRect,
  type WhiteboardView,
} from "./chat-whiteboard.ts";
import {
  layoutWhiteboardMarkdown,
  looksLikeMarkdown,
  type MdMatchPoint,
} from "./whiteboard-markdown.ts";
import { decorateWhiteboardButton, setupWhiteboardMenus } from "./whiteboard-toolbar.ts";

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
  boldBg: string;
  boldText: string;
  codeBg: string;
  codeText: string;
  markBg: string;
  markText: string;
  matchBg: string;
  matchText: string;
  codeBlockBg: string;
  hr: string;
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
    boldBg: "#FCE8B2",
    boldText: "#1E1B18",
    codeBg: "#ECE8DF",
    codeText: "#8C2D52",
    markBg: "#FFF07A",
    markText: "#1E1B18",
    matchBg: "#FFD83D",
    matchText: "#1A1714",
    codeBlockBg: "#F2EFE8",
    hr: "#D7D2C8",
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
    boldBg: "#5A461C",
    boldText: "#FFF5D6",
    codeBg: "#35353C",
    codeText: "#F6A8C4",
    markBg: "#6E5B14",
    markText: "#FFF7CC",
    matchBg: "#F2C938",
    matchText: "#1A1714",
    codeBlockBg: "#27272C",
    hr: "#44444C",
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
  | {
      kind: "ink";
      color: string;
      width?: number;
      straight?: boolean;
      points: Array<[number, number]>;
    }
  | { kind: "box" | "marquee"; x: number; y: number; w: number; h: number }
  | { kind: "link"; from: string; to?: string; tx: number; ty: number };

export interface WhiteboardDomHandlers {
  onTool: (id: string) => void;
  onColor: (id: WhiteboardNoteColorId) => void;
  onInkWidth?: (width: number) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onAddTab?: () => void;
  onFit: () => void;
  onZoom: (direction: "in" | "out" | "reset") => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onFormatText?: (all?: boolean) => void;
  onArrange: (mode: string) => void;
  onDetach?: () => void;
  onImportMd?: () => void;
  onArchives?: () => void;
  onExport: () => void;
  onToggleWindowSize?: () => void;
  onClose: () => void;
}

export interface WhiteboardDomRefs {
  scrim: HTMLDivElement;
  dialog: HTMLDivElement;
  stageEl: HTMLDivElement;
  tabsBar: HTMLDivElement;
  tabsList: HTMLDivElement;
  addTabBtn: HTMLButtonElement;
  svg: SVGSVGElement;
  bg: SVGRectElement;
  world: SVGGElement;
  itemsLayer: SVGGElement;
  painted: Map<string, PaintedItem>;
  draftLayer: SVGGElement;
  overlayLayer: SVGGElement;
  editor: HTMLTextAreaElement;
  bar: HTMLElement;
  colorsBox: HTMLDivElement;
  inkWidthBox: HTMLDivElement;
  inkWidthButtons: Map<number, HTMLButtonElement>;
  undoBtn: HTMLButtonElement;
  redoBtn: HTMLButtonElement;
  delBtn: HTMLButtonElement;
  copyBtn: HTMLButtonElement;
  formatBtn: HTMLButtonElement;
  arrange: HTMLSelectElement;
  context: HTMLElement;
  detachBtn: HTMLButtonElement;
  searchBtn: HTMLButtonElement;
  closeMenus: () => void;
  keywordInput: HTMLInputElement;
  keywordCount: HTMLSpanElement;
  keywordClearBtn: HTMLButtonElement;
  importMdBtn: HTMLButtonElement;
  importMdInput: HTMLInputElement;
  archiveBtn: HTMLButtonElement;
  archivePanel: HTMLElement;
  archiveCloseBtn: HTMLButtonElement;
  archiveTitleInput: HTMLInputElement;
  archiveSaveBtn: HTMLButtonElement;
  archiveExportJsonBtn: HTMLButtonElement;
  archiveImportJsonBtn: HTMLButtonElement;
  archiveImportInput: HTMLInputElement;
  archiveList: HTMLDivElement;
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

export function styledMeasurer(
  doc: Document,
): (s: string, fontSize: number, bold: boolean) => number {
  measureCtx ??= doc.createElement("canvas").getContext("2d");
  const ctx = measureCtx;
  if (!ctx) {
    return (s, fontSize) => {
      let width = 0;
      for (const ch of s) {
        width += ch.charCodeAt(0) > 127 ? fontSize : fontSize * 0.56;
      }
      return width;
    };
  }
  let lastFont = "";
  return (s, fontSize, bold) => {
    const font = `${bold ? "700 " : ""}${fontSize}px ${WHITEBOARD_FONT}`;
    if (font !== lastFont) {
      ctx.font = font;
      lastFont = font;
    }
    return ctx.measureText(s).width;
  };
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
  const archivePanel = htmlEl(doc, "aside", "pk-whiteboard__archives");
  setAttrs(archivePanel, { role: "region", "aria-label": "白板存档" });
  archivePanel.hidden = true;
  const archiveHead = htmlEl(doc, "div", "pk-whiteboard__archives-head");
  archiveHead.append(htmlEl(doc, "strong", "pk-whiteboard__archives-title", "白板存档"));
  const archiveCloseBtn = button(
    doc,
    "pk-whiteboard__btn pk-whiteboard__archives-close",
    "收起",
    "收起存档面板",
    () => handlers.onArchives?.(),
  );
  archiveHead.append(archiveCloseBtn);
  const archiveForm = htmlEl(doc, "div", "pk-whiteboard__archives-form");
  const archiveTitleInput = htmlEl(doc, "input", "pk-whiteboard__archives-input");
  archiveTitleInput.type = "text";
  archiveTitleInput.maxLength = 80;
  archiveTitleInput.placeholder = "存档名称（留空自动命名）";
  archiveTitleInput.setAttribute("aria-label", "存档名称");
  const archiveSaveBtn = htmlEl(
    doc,
    "button",
    "pk-whiteboard__btn pk-whiteboard__archives-save",
    "存当前白板",
  );
  archiveSaveBtn.type = "button";
  archiveForm.append(archiveTitleInput, archiveSaveBtn);
  const archiveTools = htmlEl(doc, "div", "pk-whiteboard__archives-tools");
  const archiveExportJsonBtn = htmlEl(
    doc,
    "button",
    "pk-whiteboard__btn pk-whiteboard__archives-subbtn",
    "导出文件",
  );
  archiveExportJsonBtn.type = "button";
  archiveExportJsonBtn.title = "把当前白板导出成 JSON 存档文件";
  const archiveImportJsonBtn = htmlEl(
    doc,
    "button",
    "pk-whiteboard__btn pk-whiteboard__archives-subbtn",
    "导入文件",
  );
  archiveImportJsonBtn.type = "button";
  archiveImportJsonBtn.title = "从本地 JSON 文件导入白板存档";
  const archiveImportInput = htmlEl(doc, "input", "pk-whiteboard__archives-file");
  archiveImportInput.type = "file";
  archiveImportInput.accept = ".json,application/json";
  archiveImportInput.hidden = true;
  archiveTools.append(archiveExportJsonBtn, archiveImportJsonBtn, archiveImportInput);
  const archiveList = htmlEl(doc, "div", "pk-whiteboard__archives-list");
  archivePanel.append(archiveHead, archiveForm, archiveTools, archiveList);
  stage.append(svg, editor, empty, archivePanel);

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
    decorateWhiteboardButton(b, tool.id, true);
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
  const inkWidthBox = htmlEl(doc, "div", "pk-whiteboard__group pk-whiteboard__ink-widths");
  setAttrs(inkWidthBox, { role: "group", "aria-label": "画笔粗细" });
  const inkWidthButtons = new Map<number, HTMLButtonElement>();
  for (const [w, label] of [
    [2, "细"],
    [4, "中"],
    [8, "粗"],
  ] as const) {
    const b = button(
      doc,
      "pk-whiteboard__btn pk-whiteboard__width-btn",
      label,
      `笔迹粗细：${label}（按住 Shift 画直线）`,
      () => handlers.onInkWidth?.(w),
    );
    setAttrs(b, { "data-ink-width": w, "aria-pressed": String(w === 2) });
    inkWidthButtons.set(w, b);
    inkWidthBox.append(b);
  }
  inkWidthBox.hidden = true;

  const historyBox = htmlEl(doc, "div", "pk-whiteboard__group");
  const undoBtn = button(doc, "pk-whiteboard__btn", "撤销", "撤销上一步（⌘Z / Ctrl+Z）", () =>
    handlers.onUndo?.(),
  );
  undoBtn.disabled = true;
  const redoBtn = button(doc, "pk-whiteboard__btn", "重做", "重做（⌘⇧Z / Ctrl+Y）", () =>
    handlers.onRedo?.(),
  );
  redoBtn.disabled = true;
  decorateWhiteboardButton(undoBtn, "undo");
  decorateWhiteboardButton(redoBtn, "redo");
  historyBox.append(undoBtn, redoBtn);

  const delBtn = button(
    doc,
    "pk-whiteboard__btn",
    "删除",
    "删除选中的元素（Delete）",
    handlers.onDelete,
  );
  delBtn.disabled = true;
  decorateWhiteboardButton(delBtn, "delete");
  const copyBtn = button(
    doc,
    "pk-whiteboard__btn",
    "复制一份",
    "复制一份（⌘D / Ctrl+D）",
    handlers.onDuplicate,
  );
  decorateWhiteboardButton(copyBtn, "copy");
  const formatBtn = button(
    doc,
    "pk-whiteboard__btn pk-whiteboard__format",
    "排版整理",
    "自动分段、提炼标题与重点高亮，并调整卡片尺寸（⌘⇧F / Ctrl+Shift+F）",
    () => handlers.onFormatText?.(false),
  );
  setAttrs(formatBtn, { "data-action": "format-text" });
  decorateWhiteboardButton(formatBtn, "format", true);
  const context = htmlEl(doc, "div", "pk-whiteboard__context");
  const arrange = htmlEl(doc, "select", "pk-whiteboard__arrange");
  arrange.setAttribute("aria-label", "排列选中元素");
  for (const [value, label] of [
    ["", "排列"],
    ["left", "左对齐"],
    ["top", "顶对齐"],
    ["row", "横向排开"],
    ["column", "纵向排开"],
  ]) {
    const option = htmlEl(doc, "option", "", label);
    option.value = value;
    option.disabled = !value;
    arrange.append(option);
  }
  arrange.selectedIndex = 0;
  arrange.addEventListener("change", () => {
    handlers.onArrange(arrange.value);
    arrange.selectedIndex = 0;
    dialog.focus({ preventScroll: true });
  });
  context.append(colorsBox, inkWidthBox, formatBtn, arrange, copyBtn, delBtn);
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
  const findBox = htmlEl(doc, "div", "pk-whiteboard__group pk-whiteboard__find");
  const keywordInput = htmlEl(doc, "input", "pk-whiteboard__find-input");
  keywordInput.type = "search";
  keywordInput.placeholder = "高亮关键字…";
  keywordInput.setAttribute("aria-label", "高亮白板关键字");
  const keywordCount = htmlEl(doc, "span", "pk-whiteboard__find-count", "");
  keywordCount.hidden = true;
  const keywordClearBtn = htmlEl(doc, "button", "pk-whiteboard__find-clear", "×");
  keywordClearBtn.type = "button";
  keywordClearBtn.title = "清除关键字高亮";
  keywordClearBtn.setAttribute("aria-label", "清除关键字高亮");
  keywordClearBtn.hidden = true;
  findBox.append(keywordInput, keywordCount, keywordClearBtn);

  const importMdBtn = button(
    doc,
    "pk-whiteboard__btn",
    "导入 MD",
    "把本地 Markdown 文件放到白板上显示（也可直接拖进白板）",
    () => handlers.onImportMd?.(),
  );
  setAttrs(importMdBtn, { "data-action": "import-md" });
  const importMdInput = htmlEl(doc, "input", "pk-whiteboard__md-file");
  importMdInput.type = "file";
  importMdInput.accept = ".md,.markdown,.txt,text/markdown,text/plain";
  importMdInput.multiple = true;
  importMdInput.hidden = true;

  const archiveBtn = button(doc, "pk-whiteboard__btn", "存档", "保存或载入白板存档", () =>
    handlers.onArchives?.(),
  );
  setAttrs(archiveBtn, { "data-action": "archives", "aria-pressed": "false" });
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
  const searchBtn = button(doc, "pk-whiteboard__btn", "搜索", "搜索白板（⌘F / Ctrl+F）", () => {});
  const moreBtn = button(doc, "pk-whiteboard__btn", "更多", "更多操作", () => {});
  const detachBtn = button(
    doc,
    "pk-whiteboard__btn pk-whiteboard__detach",
    "独立窗口",
    "在独立窗口打开白板",
    () => handlers.onDetach?.(),
  );
  detachBtn.hidden = !handlers.onDetach;
  decorateWhiteboardButton(searchBtn, "search");
  decorateWhiteboardButton(moreBtn, "more");
  decorateWhiteboardButton(archiveBtn, "archive", true);
  decorateWhiteboardButton(detachBtn, "detach", true);
  decorateWhiteboardButton(closeBtn, "close");
  const formatAllBtn = button(
    doc,
    "pk-whiteboard__btn",
    "整理全部便签排版",
    "一键整理白板上所有便签的标题、分段、重点高亮与尺寸",
    () => handlers.onFormatText?.(true),
  );
  setAttrs(formatAllBtn, { "data-action": "format-all" });
  const files = htmlEl(doc, "div", "pk-whiteboard__files");
  files.append(formatAllBtn, importMdBtn, importMdInput, exportBtn);
  actionsBox.append(
    searchBtn,
    findBox,
    archiveBtn,
    moreBtn,
    files,
    detachBtn,
    windowSizeBtn,
    closeBtn,
  );
  const tabsBar = htmlEl(doc, "div", "pk-whiteboard__tabs");
  setAttrs(tabsBar, { role: "tablist", "aria-label": "白板页面标签" });
  const tabsList = htmlEl(doc, "div", "pk-whiteboard__tabs-list");
  const addTabBtn = button(
    doc,
    "pk-whiteboard__tab-add",
    "+ 草稿页",
    "新建一张空白草稿页（双击标签可改名）",
    () => handlers.onAddTab?.(),
  );
  tabsBar.append(tabsList, addTabBtn);

  const statusEl = htmlEl(doc, "p", "pk-whiteboard__status");
  setAttrs(statusEl, { role: "status", "aria-live": "polite" });
  bar.append(title, toolsBox, historyBox, actionsBox);
  const strip = htmlEl(doc, "div", "pk-whiteboard__strip");
  strip.append(tabsBar, context);
  const footer = htmlEl(doc, "footer", "pk-whiteboard__footer");
  footer.append(statusEl, zoomBox);
  dialog.append(bar, strip, stage, footer);
  const closeMenus = setupWhiteboardMenus(bar, searchBtn, findBox, keywordInput, moreBtn, files);
  const resizeEdges: WhiteboardResizeEdge[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];
  for (const edge of resizeEdges) {
    const grip = htmlEl(doc, "div", `pk-whiteboard__win-resize pk-whiteboard__win-resize--${edge}`);
    setAttrs(grip, { "data-win-resize": edge, "aria-hidden": "true" });
    dialog.append(grip);
  }
  return {
    scrim,
    dialog,
    stageEl: stage,
    tabsBar,
    tabsList,
    addTabBtn,
    svg,
    bg,
    world,
    itemsLayer,
    painted: new Map(),
    draftLayer,
    overlayLayer,
    editor,
    bar,
    colorsBox,
    inkWidthBox,
    inkWidthButtons,
    undoBtn,
    redoBtn,
    delBtn,
    copyBtn,
    formatBtn,
    arrange,
    context,
    detachBtn,
    searchBtn,
    closeMenus,
    keywordInput,
    keywordCount,
    keywordClearBtn,
    importMdBtn,
    importMdInput,
    archiveBtn,
    archivePanel,
    archiveCloseBtn,
    archiveTitleInput,
    archiveSaveBtn,
    archiveExportJsonBtn,
    archiveImportJsonBtn,
    archiveImportInput,
    archiveList,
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

const MONO_FONT = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

function renderRichNoteContent(
  doc: Document,
  g: SVGGElement,
  it: Extract<WhiteboardItem, { kind: "note" }>,
  p: WhiteboardPalette,
  keyword: string,
  matchSink?: MdMatchPoint[],
): void {
  const layout = layoutWhiteboardMarkdown(it.text, {
    x: it.x,
    y: it.y,
    w: it.w,
    h: it.h,
    measure: styledMeasurer(doc),
    keyword,
  });
  if (matchSink && layout.matches.length > 0) {
    matchSink.push(...layout.matches);
  }
  const font = { "font-family": WHITEBOARD_FONT };
  for (const line of layout.lines) {
    if (line.kind === "code-bg") {
      g.append(
        svgEl(doc, "rect", {
          x: r1(line.x),
          y: r1(line.y),
          width: r1(line.w),
          height: r1(line.h),
          rx: 5,
          fill: p.codeBlockBg,
          "pointer-events": "none",
        }),
      );
      continue;
    }
    if (line.kind === "hr") {
      g.append(
        svgEl(doc, "line", {
          x1: r1(line.x),
          y1: r1(line.y),
          x2: r1(line.x + line.w),
          y2: r1(line.y),
          stroke: p.hr,
          "stroke-width": 1,
          "pointer-events": "none",
        }),
      );
      continue;
    }
    if (line.kind === "quote-bar") {
      g.append(
        svgEl(doc, "rect", {
          x: r1(line.x),
          y: r1(line.y),
          width: r1(line.w),
          height: r1(line.h),
          rx: 1.5,
          fill: p.pinkie,
          opacity: 0.7,
          "pointer-events": "none",
        }),
      );
      continue;
    }
    const fontSize = line.fontSize ?? 13.5;
    if (line.prefix) {
      g.append(
        svgEl(
          doc,
          "text",
          {
            x: r1(it.x + 14),
            y: r1(line.y),
            fill: p.pinkie,
            "font-size": fontSize,
            "font-weight": 700,
            "pointer-events": "none",
            ...font,
          },
          line.prefix,
        ),
      );
    }
    const segs = line.segments ?? [];
    for (const seg of segs) {
      const hasHighlight =
        seg.match || seg.style === "bold" || seg.style === "code" || seg.style === "mark";
      if (hasHighlight) {
        const bg = seg.match
          ? p.matchBg
          : seg.style === "mark"
            ? p.markBg
            : seg.style === "code"
              ? p.codeBg
              : p.boldBg;
        g.append(
          svgEl(doc, "rect", {
            class: seg.match
              ? "pk-wb-md-match"
              : seg.style === "bold"
                ? "pk-wb-md-bold"
                : seg.style === "code"
                  ? "pk-wb-md-code"
                  : "pk-wb-md-mark",
            x: r1(seg.x - 1.5),
            y: r1(line.y - fontSize + 1.5),
            width: r1(Math.max(4, seg.w + 3)),
            height: r1(fontSize + 3.5),
            rx: 3.5,
            fill: bg,
            "pointer-events": "none",
          }),
        );
      }
      const fill = seg.match
        ? p.matchText
        : seg.style === "mark"
          ? p.markText
          : seg.style === "code"
            ? p.codeText
            : seg.style === "bold"
              ? p.boldText
              : seg.style === "link"
                ? p.pick
                : line.muted
                  ? p.muted
                  : p.text;
      const weight = line.fontWeight === 700 || seg.style === "bold" || seg.match ? 700 : 400;
      const textNode = svgEl(
        doc,
        "text",
        {
          x: r1(seg.x),
          y: r1(line.y),
          fill,
          "font-size": fontSize,
          "font-weight": weight,
          "font-style": line.italic || seg.style === "italic" ? "italic" : undefined,
          "text-decoration": seg.style === "link" ? "underline" : undefined,
          "font-family": line.mono || seg.style === "code" ? MONO_FONT : WHITEBOARD_FONT,
          "pointer-events": "none",
        },
        seg.text,
      );
      g.append(textNode);
    }
  }
  if (layout.truncated) {
    g.append(
      svgEl(
        doc,
        "text",
        {
          x: r1(it.x + it.w - 14),
          y: r1(it.y + it.h - 8),
          "text-anchor": "end",
          fill: p.muted,
          "font-size": 12,
          "pointer-events": "none",
          ...font,
        },
        "… 拖右下角可展开",
      ),
    );
  }
}

function linkGeometry(A: WhiteboardRect, B: WhiteboardRect) {
  const [x1, y1] = whiteboardEdgePoint(A, ...whiteboardCentre(B));
  const [x2, y2] = whiteboardEdgePoint(B, ...whiteboardCentre(A));
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const tip = (da: number): string =>
    `${r1(x2 - 10 * Math.cos(ang + da))} ${r1(y2 - 10 * Math.sin(ang + da))}`;
  const line = { x1: r1(x1), y1: r1(y1), x2: r1(x2), y2: r1(y2) };
  return {
    line,
    arrow: `M${r1(x2)} ${r1(y2)}L${tip(-0.45)}L${tip(0.45)}Z`,
    label: { x: r1((x1 + x2) / 2), y: r1((y1 + y2) / 2 - 6) },
  };
}

function itemNode(
  doc: Document,
  it: WhiteboardItem,
  p: WhiteboardPalette,
  items: Map<string, WhiteboardItem>,
  selected: string,
  keyword = "",
  matchSink?: MdMatchPoint[],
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
    const isRich = looksLikeMarkdown(it.text) || keyword.trim().length > 0;
    if (isRich) {
      g.setAttribute("data-markdown", "true");
    }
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
    if (isRich) {
      renderRichNoteContent(doc, g, it, p, keyword, matchSink);
    } else {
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
    }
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
    const { line, arrow, label } = linkGeometry(A, B);
    const color = picked ? p.pick : mine ? p.pinkie : p.link;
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
        d: arrow,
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
            ...label,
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
    const k = 14 / z;
    nodes.push(
      svgEl(doc, "rect", {
        class: "pk-whiteboard__handle",
        "data-handle": it.id,
        x: b.x + b.w - k / 2,
        y: b.y + b.h - k / 2,
        width: k,
        height: k,
        rx: 3 / z,
        fill: p.bg,
        stroke: p.pick,
        "stroke-width": 2 / z,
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
        d: whiteboardInkPath(draft.points, draft.straight),
        fill: "none",
        stroke: draft.color || p.ink,
        "stroke-width": draft.width ?? 2,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    ];
  }
  if (draft.kind === "box" || draft.kind === "marquee") {
    return [
      svgEl(doc, "rect", {
        x: draft.x,
        y: draft.y,
        width: draft.w,
        height: draft.h,
        rx: draft.kind === "marquee" ? 2 : 12,
        fill: draft.kind === "marquee" ? p.pick : "none",
        "fill-opacity": 0.09,
        stroke: draft.kind === "marquee" ? p.pick : p.box,
        "stroke-width": 1.6,
        "stroke-dasharray": "6 4",
      }),
    ];
  }
  if (draft.kind !== "link") {
    return [];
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

export function renderWhiteboardViewTransform(refs: WhiteboardDomRefs, view: WhiteboardView): void {
  const { x, y, z } = view;
  const pattern = refs.svg.querySelector("pattern");
  const dot = pattern?.querySelector("circle");
  if (pattern && dot) {
    setAttrs(pattern, { x: r1(x), y: r1(y), width: r1(24 * z), height: r1(24 * z) });
    setAttrs(dot, { r: Math.max(0.6, 1.1 * z) });
  }
  refs.world.setAttribute("transform", `translate(${r1(x)} ${r1(y)}) scale(${z})`);
  refs.zoomLabel.textContent = `${Math.round(z * 100)}%`;
}

export function renderWhiteboardDraftOnly(
  doc: Document,
  refs: WhiteboardDomRefs,
  draft: WhiteboardDraft | null,
  items: Map<string, WhiteboardItem>,
): void {
  const path = refs.draftLayer.firstElementChild;
  if (draft?.kind === "ink" && path?.localName === "path") {
    path.setAttribute("d", whiteboardInkPath(draft.points, draft.straight));
    return;
  }
  refs.draftLayer.replaceChildren(...draftNodes(doc, draft, getWhiteboardPalette(doc), items));
}

export function resolveWhiteboardInkPreviewColor(doc: Document, color: string | undefined): string {
  return resolveInkStrokeColor(color, getWhiteboardPalette(doc), false);
}

interface PaintedItem {
  item: WhiteboardItem;
  node: SVGGElement;
  palette: WhiteboardPalette;
  keyword: string;
  picked: boolean;
  matches: MdMatchPoint[];
  from?: WhiteboardItem;
  to?: WhiteboardItem;
}

// Resolve neighbours once at pointer-down. Moving a long note or stroke never
// reflows its text or recreates its points until pointer-up.
export function startWhiteboardDrag(
  refs: WhiteboardDomRefs,
  items: Map<string, WhiteboardItem>,
  ids: Set<string>,
) {
  const moving = [refs.overlayLayer];
  const edges: Array<(dx: number, dy: number) => void> = [];
  for (const { item, node } of refs.painted.values()) {
    if (item.kind !== "link") {
      if (ids.has(item.id)) {
        moving.push(node);
      }
      continue;
    }
    const from = ids.has(item.from),
      to = ids.has(item.to);
    if (!from && !to) {
      continue;
    }
    if (from && to) {
      moving.push(node);
      continue;
    }
    const start = items.get(item.from),
      end = items.get(item.to);
    const a = start && whiteboardBbox(start);
    const b = end && whiteboardBbox(end);
    if (!a || !b) {
      continue;
    }
    const lines = node.querySelectorAll("line");
    const tip = node.querySelector("path")!;
    const text = node.querySelector("text");
    edges.push((dx, dy) => {
      const { line, arrow, label } = linkGeometry(
        from ? { ...a, x: a.x + dx, y: a.y + dy } : a,
        to ? { ...b, x: b.x + dx, y: b.y + dy } : b,
      );
      for (const segment of lines) {
        setAttrs(segment, line);
      }
      tip.setAttribute("d", arrow);
      if (text) {
        setAttrs(text, label);
      }
    });
  }
  return (dx: number, dy: number) => {
    const translation = `translate(${dx} ${dy})`;
    for (const node of moving) {
      if (dx || dy) {
        node.setAttribute("transform", translation);
      } else {
        node.removeAttribute("transform");
      }
    }
    for (const update of edges) {
      update(dx, dy);
    }
  };
}

// Unmatched notes keep their original line wrapping, measurements and SVG nodes.
function noteKeyword(it: WhiteboardItem, query: string, needle: string): string {
  return needle && it.kind === "note" && it.text.toLowerCase().includes(needle) ? query : "";
}

export function renderWhiteboardScene(
  doc: Document,
  refs: WhiteboardDomRefs,
  state: {
    items: Map<string, WhiteboardItem>;
    selected: Set<string>;
    view: WhiteboardView;
    draft: WhiteboardDraft | null;
    linkFrom: string;
    keyword?: string;
  },
): MdMatchPoint[] {
  const p = getWhiteboardPalette(doc);
  const { z } = state.view;
  refs.bg.setAttribute("fill", p.bg);
  refs.svg.querySelector("pattern circle")?.setAttribute("fill", p.dot);
  renderWhiteboardViewTransform(refs, state.view);
  const matches: MdMatchPoint[] = [];
  const { painted, itemsLayer } = refs;
  const query = state.keyword?.trim() ?? "";
  const needle = query.toLowerCase();
  for (const [id, old] of painted) {
    const it = state.items.get(id);
    if (!it || it.deleted) {
      old.node.remove();
      painted.delete(id);
    }
  }
  let cursor = itemsLayer.firstChild;
  for (const it of sortWhiteboardItemsForRender([...state.items.values()])) {
    if (it.deleted) {
      continue;
    }
    const picked = (it.kind === "ink" || it.kind === "link") && state.selected.has(it.id);
    const keyword = noteKeyword(it, query, needle);
    const from = it.kind === "link" ? state.items.get(it.from) : undefined;
    const to = it.kind === "link" ? state.items.get(it.to) : undefined;
    let entry = painted.get(it.id);
    if (
      !entry ||
      entry.item !== it ||
      entry.palette !== p ||
      entry.picked !== picked ||
      entry.keyword !== keyword ||
      entry.from !== from ||
      entry.to !== to
    ) {
      const hits: MdMatchPoint[] = [];
      const node = itemNode(doc, it, p, state.items, picked ? it.id : "", keyword, hits);
      if (entry) {
        if (cursor === entry.node) {
          cursor = cursor.nextSibling;
        }
        entry.node.remove();
        painted.delete(it.id);
      }
      if (!node) {
        continue;
      }
      entry = { item: it, node, palette: p, picked, keyword, matches: hits, from, to };
      painted.set(it.id, entry);
    }
    if (entry.node !== cursor) {
      itemsLayer.insertBefore(entry.node, cursor);
    } else {
      cursor = cursor.nextSibling;
    }
    if (entry.matches.length) {
      matches.push(...entry.matches);
    }
  }
  const linkFrom = state.linkFrom;
  refs.overlayLayer.replaceChildren(
    ...[...state.selected].flatMap((id) =>
      outline(doc, state.items.get(id), p, z, "5 4", state.selected.size === 1),
    ),
    ...(linkFrom && !state.selected.has(linkFrom)
      ? outline(doc, state.items.get(linkFrom), p, z, "2 3", false)
      : []),
  );
  refs.draftLayer.replaceChildren(...draftNodes(doc, state.draft, p, state.items));
  return matches;
}

export async function exportWhiteboardPng(
  doc: Document,
  win: Window,
  items: Map<string, WhiteboardItem>,
  now: () => Date = () => new Date(),
  keyword = "",
): Promise<Blob | null> {
  const needle = keyword.trim().toLowerCase();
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
    const node = itemNode(doc, it, p, items, "", noteKeyword(it, keyword, needle));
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
