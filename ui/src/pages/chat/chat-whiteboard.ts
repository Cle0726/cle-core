// C.le. chat-whiteboard pure engine (K6-13).
//
// Ported 1:1 from the Pinkie injection `ui/injections/laolao-whiteboard.js`
// (thinking-mode-only idea board: sticky notes, hand-drawn ink, grouping
// boxes, links between elements; synced through `pinkie.whiteboard.get` /
// `pinkie.whiteboard.apply`). This module carries only the parts of that
// script that have no DOM, no CSS, no localStorage, and no window globals:
// item geometry, ink-path smoothing, view zoom/fit math, text wrapping for
// the note/box label renderer, id generation, the gateway-key allow-list,
// the rev-based pull/merge reconciliation (`take()` in the source script),
// render stacking order, the keyboard-shortcut hint string, and the PNG
// export filename. DOM building, SVG painting, pointer gestures, the RPC
// transport, and localStorage view persistence stay with the native render
// controller/component that wraps this engine.
//
// Callers inject the clock, random source, and width-measuring function so
// every helper here stays a pure function: the same input always produces
// the same output.

export const WHITEBOARD_MIN_ZOOM = 0.25;
export const WHITEBOARD_MAX_ZOOM = 4;

export type WhiteboardActor = "user" | "pinkie";

interface WhiteboardItemBase {
  id: string;
  rev: number;
  by?: WhiteboardActor;
  updatedAt?: number;
  deleted?: boolean;
  group?: string;
}

export const WHITEBOARD_NOTE_COLORS = [
  { id: "sun", name: "黄" },
  { id: "mint", name: "绿" },
  { id: "sky", name: "蓝" },
  { id: "rose", name: "粉" },
  { id: "paper", name: "白" },
] as const;

export type WhiteboardNoteColorId = (typeof WHITEBOARD_NOTE_COLORS)[number]["id"];

export interface WhiteboardNoteItem extends WhiteboardItemBase {
  kind: "note";
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color: WhiteboardNoteColorId;
}

export interface WhiteboardBoxItem extends WhiteboardItemBase {
  kind: "box";
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
}

export interface WhiteboardInkItem extends WhiteboardItemBase {
  kind: "ink";
  points: Array<[number, number]>;
  width?: number;
}

export interface WhiteboardLinkItem extends WhiteboardItemBase {
  kind: "link";
  from: string;
  to: string;
  label?: string;
}

export type WhiteboardItem =
  | WhiteboardNoteItem
  | WhiteboardBoxItem
  | WhiteboardInkItem
  | WhiteboardLinkItem;

export type WhiteboardItemKind = WhiteboardItem["kind"];

export interface WhiteboardRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WhiteboardView {
  x: number;
  y: number;
  z: number;
}

export const WHITEBOARD_TOOLS = [
  { id: "select", label: "选择", key: "v", tip: "点选、拖动；拖空白处移动画布" },
  { id: "note", label: "便签", key: "n", tip: "点一下放一张便签" },
  { id: "ink", label: "手写", key: "p", tip: "按住拖动写字、画线" },
  { id: "box", label: "方框", key: "b", tip: "拖出一个方框，用来分组" },
  { id: "link", label: "连线", key: "l", tip: "先点一个元素，再点另一个" },
] as const;

// ---------- geometry ----------

export function whiteboardBbox(item: WhiteboardItem): WhiteboardRect | null {
  if (item.kind === "ink") {
    let a = Infinity;
    let b = Infinity;
    let c = -Infinity;
    let d = -Infinity;
    for (const [x, y] of item.points) {
      a = Math.min(a, x);
      b = Math.min(b, y);
      c = Math.max(c, x);
      d = Math.max(d, y);
    }
    return { x: a, y: b, w: c - a, h: d - b };
  }
  if (item.kind === "link") {
    return null;
  }
  return { x: item.x, y: item.y, w: item.w, h: item.h };
}

export function whiteboardCentre(rect: WhiteboardRect): [number, number] {
  return [rect.x + rect.w / 2, rect.y + rect.h / 2];
}

/** Point on (or just outside) a rect's edge, aimed from its centre toward (tx, ty). */
export function whiteboardEdgePoint(
  rect: WhiteboardRect,
  tx: number,
  ty: number,
): [number, number] {
  const [cx, cy] = whiteboardCentre(rect);
  const dx = tx - cx;
  const dy = ty - cy;
  if (!dx && !dy) {
    return [cx, cy];
  }
  const k = Math.min(
    (rect.w / 2 + 6) / (Math.abs(dx) || 1e-9),
    (rect.h / 2 + 6) / (Math.abs(dy) || 1e-9),
    1,
  );
  return [cx + dx * k, cy + dy * k];
}

export function whiteboardBounds(items: WhiteboardItem[]): WhiteboardRect | null {
  let a = Infinity;
  let b = Infinity;
  let c = -Infinity;
  let d = -Infinity;
  for (const item of items) {
    const box = whiteboardBbox(item);
    if (!box) {
      continue;
    }
    a = Math.min(a, box.x);
    b = Math.min(b, box.y);
    c = Math.max(c, box.x + box.w);
    d = Math.max(d, box.y + box.h);
  }
  return a === Infinity ? null : { x: a, y: b, w: c - a, h: d - b };
}

/** Matches the server's `cleanItem` coordinate rounding (one decimal place). */
export function roundToTenth(v: number): number {
  return Math.round(v * 10) / 10;
}

/** SVG path for a freehand stroke: straight for two points, quadratic-smoothed midpoints beyond that. */
export function whiteboardInkPath(points: Array<[number, number]>): string {
  if (points.length < 3) {
    return "M" + points.map((p) => p.join(" ")).join("L");
  }
  let d = `M${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += `Q${x} ${y} ${roundToTenth((x + nx) / 2)} ${roundToTenth((y + ny) / 2)}`;
  }
  const last = points[points.length - 1];
  return d + `L${last[0]} ${last[1]}`;
}

// ---------- view (zoom / fit / persistence) ----------

export function clampWhiteboardZoom(z: number): number {
  return Math.min(WHITEBOARD_MAX_ZOOM, Math.max(WHITEBOARD_MIN_ZOOM, z));
}

/** View that centres `bounds` in a `viewportWidth` x `viewportHeight` stage, zoomed to fit (capped at 1.5x). */
export function fitWhiteboardView(
  bounds: WhiteboardRect | null,
  viewportWidth: number,
  viewportHeight: number,
): WhiteboardView {
  if (!bounds) {
    return { x: 40, y: 40, z: 1 };
  }
  const z = clampWhiteboardZoom(
    Math.min(
      (viewportWidth - 64) / Math.max(bounds.w, 1),
      (viewportHeight - 64) / Math.max(bounds.h, 1),
      1.5,
    ),
  );
  return {
    x: viewportWidth / 2 - (bounds.x + bounds.w / 2) * z,
    y: viewportHeight / 2 - (bounds.y + bounds.h / 2) * z,
    z,
  };
}

/** Restores a persisted view, falling back to the default view for missing/malformed storage. */
export function parseWhiteboardView(raw: string | null): WhiteboardView {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<WhiteboardView> | null) : null;
    if (
      v &&
      typeof v === "object" &&
      [v.x, v.y, v.z].every((n): n is number => typeof n === "number" && Number.isFinite(n))
    ) {
      return { x: v.x as number, y: v.y as number, z: clampWhiteboardZoom(v.z as number) };
    }
  } catch {
    // Malformed JSON falls through to the default view below.
  }
  return { x: 40, y: 40, z: 1 };
}

// ---------- gateway key allow-list ----------

const GATEWAY_KEY_PATTERN = /^agent:(?:thinking|learning|project|metre):/u;
const ROUNDTABLE_KEY_PATTERN = /^[a-f0-9]{32}$/u;

/** Whiteboards exist for thinking, learning, project, and metre sessions (gateway host) or a 32-hex-char seat id (roundtable host). */
export function whiteboardKeyAllowed(
  key: string,
  host: "gateway" | "roundtable" = "gateway",
): boolean {
  const pattern = host === "roundtable" ? ROUNDTABLE_KEY_PATTERN : GATEWAY_KEY_PATTERN;
  return pattern.test(String(key || ""));
}

// ---------- id generation ----------

export interface WhiteboardIdSource {
  now?: () => number;
  random?: () => number;
}

export function generateWhiteboardId(
  kind: WhiteboardItemKind,
  source: WhiteboardIdSource = {},
): string {
  const now = source.now ?? Date.now;
  const random = source.random ?? Math.random;
  return kind.slice(0, 1) + now().toString(36) + random().toString(36).slice(2, 8);
}

// ---------- text wrapping (note/box label renderer) ----------

/**
 * Wraps `text` to `maxWidth` using the caller-supplied `measureWidth`
 * function, splitting on explicit newlines first. Lines beyond `maxLines`
 * are dropped and the last kept line is cut with an ellipsis.
 */
export function wrapWhiteboardText(
  text: string,
  maxWidth: number,
  maxLines: number,
  measureWidth: (s: string) => number,
): string[] {
  const lines: string[] = [];
  for (const para of String(text || "").split("\n")) {
    let line = "";
    for (const ch of para) {
      if (line && measureWidth(line + ch) > maxWidth) {
        lines.push(line);
        line = ch;
      } else {
        line += ch;
      }
    }
    lines.push(line);
  }
  if (lines.length <= maxLines) {
    return lines;
  }
  const cut = lines.slice(0, maxLines);
  // Match the wrapping loop: replace one code point, not one UTF-16 code unit.
  cut[maxLines - 1] =
    Array.from(cut[maxLines - 1])
      .slice(0, -1)
      .join("") + "…";
  return cut;
}

// ---------- render order ----------

const RENDER_ORDER: Record<WhiteboardItemKind, number> = { box: 0, ink: 1, link: 2, note: 3 };

/** Stacking order for the SVG layer: boxes under ink under links under notes, so links tuck under their endpoints and notes sit on top. */
export function sortWhiteboardItemsForRender(items: WhiteboardItem[]): WhiteboardItem[] {
  return items.toSorted((a, b) => RENDER_ORDER[a.kind] - RENDER_ORDER[b.kind]);
}

// ---------- pull / merge reconciliation ----------

export type WhiteboardReconcileAction =
  | { kind: "delete"; clearSelection: boolean }
  | { kind: "skip" }
  | { kind: "mergeLocal"; item: WhiteboardItem }
  | { kind: "replace"; item: WhiteboardItem };

export interface WhiteboardReconcileOptions {
  /** The locally-held item with this id, if any (used only when `keepLocal` is true). */
  existing?: WhiteboardItem;
  /** True when this id is in the local "already deleted here" set -- the pull is ignored. */
  isGone: boolean;
  /** True when a local edit to this item is in flight: keep local fields, adopt only rev/by/updatedAt. */
  keepLocal: boolean;
  /** Currently selected item id, to decide whether a delete should clear the selection. */
  selectedId: string;
}

/**
 * Pure counterpart of the source script's `take()`: decides what a pulled
 * (or applied) server item should do to local state, without mutating
 * anything itself.
 */
export function reconcileWhiteboardItem(
  incoming: WhiteboardItem,
  opts: WhiteboardReconcileOptions,
): WhiteboardReconcileAction {
  if (incoming.deleted) {
    return { kind: "delete", clearSelection: opts.selectedId === incoming.id };
  }
  if (opts.isGone) {
    return { kind: "skip" };
  }
  if (opts.keepLocal && opts.existing) {
    return {
      kind: "mergeLocal",
      item: {
        ...opts.existing,
        rev: incoming.rev,
        by: incoming.by,
        updatedAt: incoming.updatedAt,
      } as WhiteboardItem,
    };
  }
  return { kind: "replace", item: incoming };
}

// ---------- status hint ----------

/** Status-line hint: the active tool's tip plus the platform-appropriate zoom modifier. */
export function describeWhiteboardHint(toolId: string, isMacLike: boolean): string {
  const zoomKey = isMacLike ? "⌘" : "Ctrl";
  const tip = WHITEBOARD_TOOLS.find((t) => t.id === toolId)?.tip ?? "";
  return `${tip} · ${zoomKey} + 滚轮缩放`;
}

// ---------- export filename ----------

/** Sortable PNG export filename: 白板-YYYYMMDD-HHmm.png in local time. */
export function formatWhiteboardExportFilename(date: Date): string {
  const pad2 = (n: number): string => String(n).padStart(2, "0");
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const mm = pad2(date.getMinutes());
  return `白板-${y}${m}${d}-${hh}${mm}.png`;
}
