// C.le. chat-whiteboard controller (K6-13).
//
// Native port of the stateful half of `laolao-whiteboard.js`: the per-session
// RPC write queue, rev-based polling, localStorage view persistence, pointer
// and wheel gestures, the inline note/box editor, and the entry button. Pure
// math lives in `chat-whiteboard.ts`; DOM building and SVG painting live in
// `whiteboard-render.ts`.

import { insertRankedWorkspaceRailEntry } from "../../lib/entry-routes/party-entry.ts";
import { pinkieIconMarkup } from "../../lib/pinkie-icons.ts";
import {
  WHITEBOARD_MAX_ZOOM,
  WHITEBOARD_MIN_ZOOM,
  clampWhiteboardWindowBounds,
  clampWhiteboardZoom,
  defaultFloatingWhiteboardBounds,
  describeWhiteboardHint,
  fitWhiteboardView,
  generateWhiteboardId,
  parseWhiteboardView,
  parseWhiteboardWindowPreference,
  reconcileWhiteboardItem,
  resizeWhiteboardWindowBounds,
  roundToTenth,
  whiteboardBbox,
  whiteboardKeyAllowed,
  type WhiteboardItem,
  type WhiteboardNoteColorId,
  type WhiteboardResizeEdge,
  type WhiteboardView,
  type WhiteboardViewportMetrics,
  type WhiteboardWindowBounds,
} from "./chat-whiteboard.ts";
import {
  formatWhiteboardNoteText,
  layoutWhiteboardMarkdown,
  prepareMarkdownImportNotes,
  type MdMatchPoint,
} from "./whiteboard-markdown.ts";
import {
  createWhiteboardDom,
  exportWhiteboardPng,
  isWhiteboardNight,
  renderWhiteboardDraftOnly,
  renderWhiteboardScene,
  startWhiteboardDrag,
  renderWhiteboardViewTransform,
  resolveWhiteboardInkPreviewColor,
  styledMeasurer,
  type WhiteboardDomRefs,
  type WhiteboardDraft,
} from "./whiteboard-render.ts";
import {
  arrangeItems,
  copyItems,
  enclosedItems,
  moveItems,
  selectionWithLinks,
} from "./whiteboard-selection.ts";
import { decorateWhiteboardButton } from "./whiteboard-toolbar.ts";
import { createWhiteboardWindow } from "./whiteboard-window.ts";
import { onWorkspaceRailSync } from "./workspace-rail-entries.ts";

export const WHITEBOARD_ENTRY_ID = "pinkie-whiteboard-entry";

export type WhiteboardHostMode = "gateway" | "roundtable";

export interface WhiteboardControllerDeps {
  win: Window & Record<string, unknown>;
  doc: Document;
  host?: WhiteboardHostMode;
  request?: (method: string, params?: unknown, timeoutMs?: number) => Promise<unknown>;
  now?: () => Date;
  pollIntervalMs?: number;
}

export interface WhiteboardPublicApi {
  open: () => Promise<boolean>;
  close: () => void;
  toggle: () => Promise<boolean> | void;
  isOpen: () => boolean;
  exportPng: () => Promise<Blob | null>;
  allowed: (key: string) => boolean;
}

export interface WhiteboardController extends WhiteboardPublicApi {
  syncEntry: () => void;
  dispose: () => void;
}

type Request = (method: string, params?: unknown, timeoutMs?: number) => Promise<unknown>;
type Stop = () => void;
type Point = [number, number];
type Gesture =
  | { type: "pan"; sx: number; sy: number; vx: number; vy: number }
  | { type: "ink"; points: Point[]; straight: boolean; color: string; width: number }
  | { type: "box" | "marquee"; x0: number; y0: number; x1: number; y1: number }
  | {
      type: "move" | "resize";
      id: string;
      sx: number;
      sy: number;
      orig: WhiteboardItem;
      dx: number;
      dy: number;
      preview?: (dx: number, dy: number) => void;
      toggle: boolean;
      moved: boolean;
    };

type HistoryAction = {
  undo: () => void;
  redo: () => void;
};

const MAX_HISTORY = 60;

type ArchiveCounts = { note: number; box: number; ink: number; link: number; total: number };
type ArchiveMeta = {
  id: string;
  title: string;
  sourceKey: string;
  createdAt: number;
  updatedAt: number;
  autoBackup?: boolean;
  counts: ArchiveCounts;
};
type WhiteboardPageMeta = {
  id: string;
  key: string;
  title: string;
  primary: boolean;
  createdAt?: number;
};

const MAX_INK_POINTS = 2000;
const WINDOW_PREF_KEY = "pinkie-whiteboard-window";
const WINDOW_DETACH_PREF_KEY = "pinkie-whiteboard-detached";
const SERVER_FIELDS = new Set(["rev", "by", "updatedAt", "deleted"]);
// Single-key tool shortcuts, matching the legacy toolbar.
const TOOL_KEYS = new Map<string, Parameters<typeof describeWhiteboardHint>[0]>([
  ["v", "select"],
  ["m", "marquee"],
  ["n", "note"],
  ["p", "ink"],
  ["b", "box"],
  ["l", "link"],
]);
const ENTRY_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="13" rx="2"/><path d="M7.5 13.5c1.6-2.4 3-3.2 4.3-1.4 1.1 1.5 2.3 1.2 4.4-1.6"/><path d="M9 20.5h6"/></svg><span>白板</span>';
const RAIL_ENTRY_MARKUP = `${pinkieIconMarkup("whiteboard")}<span>白板</span>`;
const WORKSPACE_RAIL_SELECTOR = ".chat-workbench > .chat-workspace-rail, .chat-workspace-rail";

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};
const asItems = (v: unknown): WhiteboardItem[] => (Array.isArray(v) ? (v as WhiteboardItem[]) : []);
const sized = (it: WhiteboardItem) => (it.kind === "note" || it.kind === "box" ? it : null);

export function createWhiteboardController(deps: WhiteboardControllerDeps): WhiteboardController {
  const { win, doc } = deps;
  const host = deps.host ?? "gateway";
  const now = deps.now ?? (() => new Date());
  const request: Request =
    deps.request ??
    ((method, params, timeoutMs) => {
      const sidebar = win["__laolaoSidebar"] as { gwRequest?: Request } | undefined;
      return sidebar?.gwRequest
        ? sidebar.gwRequest(method, params, timeoutMs)
        : Promise.reject(new Error("网关未连接"));
    });
  const rpc = async (method: string, params: unknown): Promise<Record<string, unknown>> => {
    const result = asRecord(await request(method, params));
    if (result.ok === false) {
      throw new Error(typeof result.error === "string" && result.error ? result.error : "没有成功");
    }
    return result;
  };
  const idSource = { now: () => now().getTime() };
  let activeTool: Parameters<typeof describeWhiteboardHint>[0] = "select";
  let activeColor: WhiteboardNoteColorId = "sun";
  let activeInkColor: "ink" | WhiteboardNoteColorId = "ink";
  let activeInkWidth = 2;
  const refs: WhiteboardDomRefs = createWhiteboardDom(doc, {
    onTool: (id) => setTool(id as Parameters<typeof describeWhiteboardHint>[0]),
    onColor: (id) => {
      const current = selectedItems();
      if (activeTool === "ink" || current[0]?.kind === "ink") {
        activeInkColor =
          (current[0]?.kind === "ink" ? current[0].color : activeInkColor) === id ? "ink" : id;
      } else {
        activeColor = id;
      }
      const changed = current.filter((it) => it.kind === "note" || it.kind === "ink");
      if (changed.length) {
        change(
          changed,
          changed.map((it) =>
            Object.assign({}, it, {
              color: it.kind === "note" || current.length > 1 ? id : activeInkColor,
            }),
          ),
        );
      } else {
        render();
      }
    },
    onInkWidth: (width) => {
      activeInkWidth = width;
      const strokes = selectedItems().filter((it) => it.kind === "ink" && it.width !== width);
      if (strokes.length) {
        change(
          strokes,
          strokes.map((it) => Object.assign({}, it, { width })),
        );
      } else {
        render();
      }
    },
    onUndo: () => performUndo(),
    onRedo: () => performRedo(),
    onAddTab: () => void createDraftPage(),
    onFit: () => fit(),
    onZoom: (direction) =>
      zoomCentre(direction === "reset" ? 1 / view.z : direction === "in" ? 1.25 : 1 / 1.25),
    onDelete: deleteSelection,
    onDuplicate: () => duplicateSelection(),
    onFormatText: (all) => formatNotes(Boolean(all)),
    onArrange: (mode) => {
      const before = selectedItems().filter((it) => it.kind !== "link");
      if (before.length > 1) {
        change(before, arrangeItems(before, mode));
      }
    },
    onImportMd: () => refs.importMdInput.click(),
    onArchives: () => toggleArchivePanel(),
    onExport: () => {
      void exportPng();
    },
    onDetach:
      host === "gateway" && doc.documentElement.dataset.pinkieWhiteboardWindow === "1"
        ? () => {
            if (detached.current && currentKey() !== sessionKey) {
              say("请先切回原会话再收回，或关闭独立窗口");
              return;
            }
            const docking = Boolean(detached.current);
            saveDetachedPreference(!docking);
            void detached.toggle();
          }
        : undefined,
    onToggleWindowSize: () => toggleWindowSize(),
    onClose: () => close(),
  });
  const listeners = new AbortController();
  const on = { signal: listeners.signal };

  const items = new Map<string, WhiteboardItem>();
  const lastRev = new Map<string, number>();
  const pending = new Map<string, number>();
  const generation = new Map<string, number>();
  const gone = new Set<string>();
  let sessionKey = "";
  let key = "";
  let pages: WhiteboardPageMeta[] = [];
  let activePageId = "main";
  let renamingTabId = "";
  let pendingDeleteTabId = "";
  let pendingDeleteTabTimer = 0;
  let rev = 0;
  let loaded = false;
  let selected = new Set<string>();
  let linkFrom = "";
  let view: WhiteboardView = parseWhiteboardView(null);
  let gesture: Gesture | null = null;
  let draft: WhiteboardDraft | null = null;
  let press: { t: number; x: number; y: number; id: string } | null = null;
  let chain: Promise<void> = Promise.resolve();
  let stopPoll: Stop | null = null;
  let statusTimer = 0;
  let entry: HTMLButtonElement | null = null;
  let disposed = false;
  let lastPaintedNight: boolean | undefined;
  let archiveOpen = false;
  let archiveBusy = false;
  let archiveEntries: ArchiveMeta[] = [];
  let pendingDeleteArchiveId = "";
  let pendingDeleteTimer = 0;
  let renamingArchiveId = "";
  let keyword = "";
  let keywordMatches: MdMatchPoint[] = [];
  let keywordMatchIndex = -1;
  let dragDepth = 0;
  let spacePanning = false;
  let viewSaveTimer = 0;
  let moveRafId = 0;
  let pointerId: number | undefined;
  const frameWindow = () => detached.current ?? win;
  let clipboard: WhiteboardItem[] = [];
  const undoStack: HistoryAction[] = [];
  const redoStack: HistoryAction[] = [];
  const inerted = new Set<Element>();
  let windowFloating = false;
  let windowBounds: WhiteboardWindowBounds | null = null;
  let lastBarPress = -Infinity;
  let windowDrag:
    | {
        mode: "move";
        pointerId: number;
        sx: number;
        sy: number;
        start: WhiteboardWindowBounds;
      }
    | {
        mode: "resize";
        edge: WhiteboardResizeEdge;
        pointerId: number;
        sx: number;
        sy: number;
        start: WhiteboardWindowBounds;
      }
    | null = null;

  const detached = createWhiteboardWindow(win, refs, {
    commit: () => commitEdit(),
    close,
    releaseBackdrop: hideBackdrop,
    keyup,
    paste: onPaste,
    restore: () => {
      place();
      refs.dialog.focus({ preventScroll: true });
    },
    failed: () => say("独立窗口没能打开，可以继续在这里编辑"),
    night: () => isWhiteboardNight(doc),
  });

  function computeTopInset(): number {
    const bottoms = [
      doc.getElementById("pinkie-native-window-controls"),
      doc.getElementById("pinkie-native-drag-strip"),
      doc.querySelector(".topbar"),
    ]
      .map((node) => node?.getBoundingClientRect())
      .filter((rect): rect is DOMRect => Boolean(rect && rect.height > 0 && rect.top < 80))
      .map((rect) => rect.bottom);
    return bottoms.length ? Math.ceil(Math.max(...bottoms) + 8) : 0;
  }

  function viewportMetrics(): WhiteboardViewportMetrics {
    const width = win.innerWidth || doc.documentElement?.clientWidth || 1280;
    const height = win.innerHeight || doc.documentElement?.clientHeight || 800;
    return { width, height, topInset: computeTopInset() };
  }

  const supportsDetach =
    host === "gateway" && doc.documentElement.dataset.pinkieWhiteboardWindow === "1";

  function wantDetachedByDefault(): boolean {
    if (!supportsDetach) {
      return false;
    }
    try {
      return win.localStorage.getItem(WINDOW_DETACH_PREF_KEY) !== "0";
    } catch {
      return true;
    }
  }

  function saveDetachedPreference(value: boolean): void {
    try {
      win.localStorage.setItem(WINDOW_DETACH_PREF_KEY, value ? "1" : "0");
    } catch {
      // Storage blocked or full.
    }
  }

  function loadWindowPreference(): void {
    try {
      const pref = parseWhiteboardWindowPreference(win.localStorage.getItem(WINDOW_PREF_KEY));
      if (pref) {
        windowFloating = pref.floating;
        windowBounds = pref.bounds;
      }
    } catch {
      // Ignore blocked storage.
    }
  }

  function saveWindowPreference(): void {
    if (!windowBounds) {
      return;
    }
    try {
      win.localStorage.setItem(
        WINDOW_PREF_KEY,
        JSON.stringify({ floating: windowFloating, bounds: windowBounds }),
      );
    } catch {
      // Storage blocked or full.
    }
  }

  function syncWindowButtons(): void {
    refs.windowSizeBtn.textContent = windowFloating ? "铺满窗口" : "缩小窗口";
    refs.windowSizeBtn.title = windowFloating
      ? "还原铺满窗口"
      : "切换为可拖拽缩放的浮动窗口（可边聊边看白板）";
    decorateWhiteboardButton(refs.windowSizeBtn, windowFloating ? "expand" : "shrink");
    refs.windowSizeBtn.setAttribute("aria-pressed", String(windowFloating));
  }

  // Keep the desktop shell controls and the full topbar clear of the dialog.
  // Match the original injection's visible, near-top bounds and spacing.
  function place(): void {
    if (detached.current) {
      return;
    }
    const topInset = computeTopInset();
    if (windowFloating) {
      const vp = viewportMetrics();
      const target = clampWhiteboardWindowBounds(
        windowBounds ?? defaultFloatingWhiteboardBounds(vp),
        vp,
      );
      windowBounds = target;
      refs.dialog.classList.add("is-floating");
      refs.dialog.setAttribute("aria-modal", "false");
      refs.dialog.style.left = `${target.x}px`;
      refs.dialog.style.top = `${target.y}px`;
      refs.dialog.style.width = `${target.w}px`;
      refs.dialog.style.height = `${target.h}px`;
      refs.dialog.style.right = "auto";
      refs.dialog.style.bottom = "auto";
      hideBackdrop();
    } else {
      refs.dialog.classList.remove("is-floating");
      refs.dialog.setAttribute("aria-modal", "true");
      refs.dialog.style.left = "";
      refs.dialog.style.width = "";
      refs.dialog.style.height = "";
      refs.dialog.style.right = "";
      refs.dialog.style.bottom = "";
      refs.dialog.style.top = topInset ? `${topInset}px` : "";
      if (isOpen()) {
        showBackdrop();
      }
    }
    syncWindowButtons();
  }

  function toggleWindowSize(): void {
    if (!isOpen()) {
      return;
    }
    commitEdit();
    const vp = viewportMetrics();
    if (windowFloating) {
      windowFloating = false;
    } else {
      windowBounds = clampWhiteboardWindowBounds(
        windowBounds ?? defaultFloatingWhiteboardBounds(vp),
        vp,
      );
      windowFloating = true;
    }
    place();
    if (items.size) {
      fit();
    }
    saveWindowPreference();
    say(windowFloating ? "已切到浮动窗口，拖四边或角落可缩放，旁边可继续跟碧琪聊天" : hint());
  }

  function showBackdrop(): void {
    if (windowFloating) {
      hideBackdrop();
      return;
    }
    refs.scrim.hidden = false;
    const topInset = computeTopInset();
    refs.dialog.style.top = topInset ? `${topInset}px` : "";
    for (const el of doc.body.children) {
      if (
        el === refs.dialog ||
        el === refs.scrim ||
        el.hasAttribute("inert") ||
        el.matches(
          'script, style, link, [id^="pinkie-native-"], [id^="pinkie-update-"], [id^="laolao-native-"]',
        )
      ) {
        continue;
      }
      el.setAttribute("inert", "");
      inerted.add(el);
    }
  }

  function hideBackdrop(): void {
    refs.scrim.hidden = true;
    // Leave pre-existing inert siblings and shell window controls alone.
    for (const el of inerted) {
      el.removeAttribute("inert");
    }
    inerted.clear();
  }

  // Use the shared lifecycle scheduler, never a whiteboard-owned raw interval.
  function schedule(fn: () => void, ms: number): Stop {
    let alive = true;
    const tick = () => {
      if (alive && !disposed && !refs.dialog.ownerDocument.hidden) {
        fn();
      }
    };
    const watch = (
      win["Pinkie"] as
        | {
            domWatch?: {
              poll?: (f: () => void, ms: number, options?: { pauseWhenHidden: boolean }) => unknown;
            };
          }
        | undefined
    )?.domWatch;
    const quiet = win["__pinkieQuiet"] as
      | {
          interval?: (name: string, f: () => void, ms: number) => unknown;
          unregister?: (name: string) => unknown;
        }
      | undefined;
    let handle: unknown;
    let unregister: (() => unknown) | undefined;
    if (watch?.poll) {
      handle = watch.poll(tick, ms, { pauseWhenHidden: true });
    } else if (quiet?.interval && quiet.unregister) {
      const name = "whiteboard-content";
      quiet.interval(name, tick, ms);
      unregister = () => quiet.unregister?.(name);
    }
    return () => {
      if (!alive) {
        return;
      }
      alive = false;
      if (unregister) {
        unregister();
      } else if (typeof handle === "function") {
        (handle as Stop)();
      } else if (typeof asRecord(handle).stop === "function") {
        (handle as { stop: Stop }).stop();
      }
    };
  }

  function currentKey(): string {
    const url = new URL(win.location.href);
    if (host === "roundtable") {
      return (
        url.searchParams.get("r") ||
        url.searchParams.get("id") ||
        (/[a-f0-9]{32}/u.exec(url.pathname)?.[0] ?? "")
      );
    }
    const pane = doc.querySelector("openclaw-chat-pane") as
      | (Element & { state?: { sessionKey?: unknown } })
      | null;
    const paneKey = pane?.state?.sessionKey;
    return typeof paneKey === "string" && paneKey
      ? paneKey
      : (url.searchParams.get("session") ?? "");
  }
  const allowed = (k: string): boolean => whiteboardKeyAllowed(k, host);
  const isOpen = (): boolean => refs.dialog.isConnected && !refs.dialog.hidden;
  const editingId = (): string => (refs.editor.hidden ? "" : (refs.editor.dataset.id ?? ""));
  const hint = (): string =>
    describeWhiteboardHint(
      activeTool,
      /Mac|iPhone|iPad/iu.test(win.navigator.platform || win.navigator.userAgent || ""),
    );

  function say(text: string): void {
    refs.statusEl.textContent = text;
    win.clearTimeout(statusTimer);
    statusTimer = win.setTimeout(() => {
      if (refs.statusEl.textContent === text) {
        refs.statusEl.textContent = hint();
      }
    }, 6000);
  }
  function render(): void {
    keywordMatches = renderWhiteboardScene(doc, refs, {
      items,
      selected,
      view,
      draft,
      linkFrom,
      keyword,
    });
    const trimmedKeyword = keyword.trim();
    refs.searchBtn.setAttribute("aria-pressed", String(Boolean(trimmedKeyword)));
    refs.keywordClearBtn.hidden = !trimmedKeyword;
    refs.keywordCount.hidden = !trimmedKeyword;
    if (trimmedKeyword) {
      if (keywordMatches.length === 0) {
        keywordMatchIndex = -1;
        refs.keywordCount.textContent = "0 处";
      } else {
        const clamped =
          keywordMatchIndex >= 0 && keywordMatchIndex < keywordMatches.length
            ? keywordMatchIndex + 1
            : 0;
        refs.keywordCount.textContent = clamped
          ? `${clamped}/${keywordMatches.length}`
          : `${keywordMatches.length} 处`;
      }
    }
    refs.empty.hidden = !loaded || items.size > 0;
    refs.dialog.dataset.tool = activeTool;
    const selection = selectedItems();
    const item = selection.length === 1 ? selection[0] : undefined;
    const hasSelection = selection.length > 0;
    refs.colorsBox.hidden = !(
      activeTool === "note" ||
      activeTool === "ink" ||
      selection.some((it) => it.kind === "ink" || it.kind === "note")
    );
    refs.context.hidden = !hasSelection && refs.colorsBox.hidden;
    refs.formatBtn.hidden = !selection.some((it) => it.kind === "note");
    refs.arrange.hidden = selection.length < 2;
    refs.copyBtn.hidden = !hasSelection || item?.kind === "link";
    refs.delBtn.hidden = !hasSelection;
    for (const [toolId, btn] of refs.toolButtons) {
      btn.setAttribute("aria-pressed", String(toolId === activeTool));
    }
    const showInkControls = activeTool === "ink" || selection.some((it) => it.kind === "ink");
    refs.inkWidthBox.hidden = !showInkControls;
    const currentInkWidth = item?.kind === "ink" ? (item.width ?? 2) : activeInkWidth;
    for (const [w, btn] of refs.inkWidthButtons) {
      btn.setAttribute("aria-pressed", String(w === currentInkWidth));
    }
    const activeSwatch =
      selection.length > 1
        ? undefined
        : item?.kind === "note"
          ? item.color
          : item?.kind === "ink"
            ? item.color
            : activeTool === "ink"
              ? activeInkColor
              : activeColor;
    for (const [colorId, btn] of refs.colorButtons) {
      btn.disabled = Boolean(item && item.kind !== "note" && item.kind !== "ink");
      btn.setAttribute("aria-pressed", String(colorId === activeSwatch));
    }
    refs.undoBtn.disabled = undoStack.length === 0;
    refs.redoBtn.disabled = redoStack.length === 0;
    lastPaintedNight = isWhiteboardNight(doc);
    detached.syncTheme();
    refs.delBtn.disabled = !hasSelection;
    if (archiveOpen) {
      refs.archiveExportJsonBtn.disabled = archiveBusy || items.size === 0;
    }
  }
  function setTool(id: Parameters<typeof describeWhiteboardHint>[0]): void {
    activeTool = id;
    if (id !== "select") {
      selected.clear();
    }
    press = null;
    linkFrom = "";
    draft = null;
    say(hint());
    render();
  }

  // ---------- undo / redo history ----------
  function pushHistory(action: HistoryAction): void {
    undoStack.push(action);
    if (undoStack.length > MAX_HISTORY) {
      undoStack.shift();
    }
    redoStack.length = 0;
    refs.undoBtn.disabled = undoStack.length === 0;
    refs.redoBtn.disabled = true;
  }

  function selectedItems(): WhiteboardItem[] {
    return [...selected].flatMap((id) => items.get(id) ?? []);
  }

  // Items are immutable snapshots. History and the SVG cache share unchanged data.
  function put(batch: WhiteboardItem[], selection: Set<string>): void {
    for (const it of batch) {
      gone.delete(it.id);
      items.set(it.id, it);
    }
    selected = new Set(selection);
    persist(batch);
    render();
  }

  function erase(batch: WhiteboardItem[]): void {
    for (const it of batch) {
      items.delete(it.id);
      gone.add(it.id);
    }
    selected.clear();
    persist(batch, true);
    render();
  }

  function change(before: WhiteboardItem[], after: WhiteboardItem[]): void {
    const ids = new Set(selected);
    pushHistory({ undo: () => put(before, ids), redo: () => put(after, ids) });
    put(after, ids);
  }

  function deleteSelection(): void {
    if (!selected.size) {
      return;
    }
    const batch = selectionWithLinks(items, selected, true);
    const ids = new Set(selected);
    pushHistory({ undo: () => put(batch, ids), redo: () => erase(batch) });
    erase(batch);
  }

  function duplicateSelection(source = selectionWithLinks(items, selected)) {
    if (!source.length) {
      return [];
    }
    const copies = copyItems(source, (kind) => generateWhiteboardId(kind, idSource));
    const ids = new Set(copies.filter((it) => it.kind !== "link").map((it) => it.id));
    pushHistory({ undo: () => erase(copies), redo: () => put(copies, ids) });
    put(copies, ids);
    say("已复制一份");
    return copies;
  }

  function performUndo(): void {
    commitEdit();
    const action = undoStack.pop();
    if (!action) {
      return;
    }
    redoStack.push(action);
    action.undo();
    refs.undoBtn.disabled = undoStack.length === 0;
    refs.redoBtn.disabled = redoStack.length === 0;
    say("已撤销");
  }

  function performRedo(): void {
    commitEdit();
    const action = redoStack.pop();
    if (!action) {
      return;
    }
    undoStack.push(action);
    action.redo();
    refs.undoBtn.disabled = undoStack.length === 0;
    refs.redoBtn.disabled = redoStack.length === 0;
    say("已重做");
  }

  // ---------- Markdown file import & keyword highlight ----------
  function focusMatch(delta: 1 | -1): void {
    if (!keyword.trim() || keywordMatches.length === 0) {
      return;
    }
    if (keywordMatchIndex < 0) {
      keywordMatchIndex = delta > 0 ? 0 : keywordMatches.length - 1;
    } else {
      keywordMatchIndex =
        (keywordMatchIndex + delta + keywordMatches.length) % keywordMatches.length;
    }
    const target = keywordMatches[keywordMatchIndex];
    if (!target) {
      return;
    }
    const rect = stage();
    const z = Math.max(view.z, 1);
    view = {
      x: rect.width / 2 - target.x * z,
      y: rect.height / 2 - target.y * z,
      z,
    };
    saveView();
    render();
  }

  async function importMarkdownFiles(
    fileList: FileList | readonly File[],
    dropPoint?: Point,
  ): Promise<void> {
    const importKey = key;
    const files = Array.from(fileList);
    if (!files.length || !key) {
      return;
    }
    commitEdit();
    const wasEmpty = items.size === 0;
    const measure = styledMeasurer(doc);
    const rect = stage();
    let cursorX = dropPoint ? dropPoint[0] : (rect.width / 2 - view.x) / view.z - 260;
    let cursorY = dropPoint ? dropPoint[1] : (rect.height / 2 - view.y) / view.z - 180;
    if (!dropPoint && items.size > 0) {
      const boxes = [...items.values()].flatMap((it) => whiteboardBbox(it) ?? []);
      if (boxes.length) {
        cursorX = Math.max(...boxes.map((b) => b.x + b.w)) + 60;
        cursorY = Math.min(...boxes.map((b) => b.y));
      }
    }
    const imported: WhiteboardItem[] = [];
    let lastName = "";
    for (const file of files) {
      if (/\.json$/i.test(file.name)) {
        await importArchiveFile(file);
        continue;
      }
      if (
        !/\.(?:md|markdown|txt)$/i.test(file.name) &&
        file.type &&
        !file.type.startsWith("text/")
      ) {
        continue;
      }
      try {
        const raw = await file.text();
        if (importKey !== key || disposed) {
          return;
        }
        const notes = prepareMarkdownImportNotes(file.name, raw);
        for (const textContent of notes) {
          const cardW = 540;
          const layout = layoutWhiteboardMarkdown(textContent, {
            x: 0,
            y: 0,
            w: cardW,
            h: 4000,
            measure,
            unbounded: true,
          });
          const cardH = Math.max(180, Math.min(4800, layout.totalHeight + 12));
          imported.push({
            id: generateWhiteboardId("note", idSource),
            kind: "note",
            x: roundToTenth(cursorX),
            y: roundToTenth(cursorY),
            w: cardW,
            h: cardH,
            text: textContent,
            color: "paper",
            rev: 0,
            by: "user",
          });
          cursorX += cardW + 36;
          lastName = file.name;
        }
      } catch (error) {
        say(`读取 ${file.name} 失败：${errorText(error)}`);
      }
    }
    const addedCount = imported.length;
    if (addedCount > 0 && key === importKey && !disposed) {
      const ids = new Set(imported.map((it) => it.id));
      pushHistory({ undo: () => erase(imported), redo: () => put(imported, ids) });
      put(imported, ids);
      if (wasEmpty) {
        fit();
      }
      say(
        addedCount === 1
          ? `已放入「${lastName}」，标题和粗体关键字已高亮，可在上方搜索关键字`
          : `已放入 ${addedCount} 张 MD 文档卡片`,
      );
    }
  }

  function updateKeyword(): void {
    if (keyword === refs.keywordInput.value) {
      return;
    }
    keyword = refs.keywordInput.value;
    keywordMatchIndex = -1;
    render();
  }
  refs.keywordInput.addEventListener("compositionend", updateKeyword, on);
  refs.keywordInput.addEventListener(
    "input",
    (event) => {
      if (!(event as InputEvent).isComposing) {
        updateKeyword();
      }
    },
    on,
  );
  refs.keywordInput.addEventListener(
    "keydown",
    (ev) => {
      ev.stopPropagation();
      // oxlint-disable-next-line unicorn/prefer-keyboard-event-key
      if (ev.isComposing || ev.keyCode === 229) {
        return;
      }
      if (ev.key === "Enter") {
        ev.preventDefault();
        focusMatch(ev.shiftKey ? -1 : 1);
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        if (keyword) {
          keyword = "";
          refs.keywordInput.value = "";
          keywordMatchIndex = -1;
          render();
        } else {
          refs.closeMenus();
          refs.searchBtn.focus({ preventScroll: true });
        }
      }
    },
    on,
  );
  refs.keywordClearBtn.addEventListener(
    "click",
    () => {
      keyword = "";
      refs.keywordInput.value = "";
      keywordMatchIndex = -1;
      render();
      refs.keywordInput.focus({ preventScroll: true });
    },
    on,
  );
  refs.importMdInput.addEventListener(
    "change",
    () => {
      if (refs.importMdInput.files?.length) {
        void importMarkdownFiles(refs.importMdInput.files);
      }
      refs.importMdInput.value = "";
    },
    on,
  );
  refs.stageEl.addEventListener(
    "dragenter",
    (ev) => {
      if (!ev.dataTransfer?.types?.includes("Files")) {
        return;
      }
      ev.preventDefault();
      dragDepth += 1;
      refs.stageEl.classList.add("is-dragover");
    },
    on,
  );
  refs.stageEl.addEventListener(
    "dragover",
    (ev) => {
      if (!ev.dataTransfer?.types?.includes("Files")) {
        return;
      }
      ev.preventDefault();
      if (ev.dataTransfer) {
        ev.dataTransfer.dropEffect = "copy";
      }
    },
    on,
  );
  refs.stageEl.addEventListener(
    "dragleave",
    () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        refs.stageEl.classList.remove("is-dragover");
      }
    },
    on,
  );
  refs.stageEl.addEventListener(
    "drop",
    (ev) => {
      dragDepth = 0;
      refs.stageEl.classList.remove("is-dragover");
      if (!ev.dataTransfer?.files?.length) {
        return;
      }
      ev.preventDefault();
      const rect = stage();
      const dropPoint: Point = [
        (ev.clientX - rect.left - view.x) / view.z,
        (ev.clientY - rect.top - view.y) / view.z,
      ];
      void importMarkdownFiles(ev.dataTransfer.files, dropPoint);
    },
    on,
  );

  // ---------- multi-page draft tabs ----------
  refs.tabsBar.hidden = host !== "gateway";

  function renderTabs(): void {
    if (host !== "gateway") {
      return;
    }
    const list = refs.tabsList;
    list.replaceChildren();
    for (const page of pages) {
      const active = page.id === activePageId;
      const tab = doc.createElement("div");
      tab.className = `pk-whiteboard__tab${active ? " is-active" : ""}`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(active));
      tab.dataset.pageId = page.id;

      if (renamingTabId === page.id) {
        const input = doc.createElement("input");
        input.type = "text";
        input.className = "pk-whiteboard__tab-input";
        input.maxLength = 40;
        input.value = page.title;
        input.setAttribute("aria-label", "修改白板标签名");
        const finishRename = () => {
          const nextTitle = input.value.trim();
          renamingTabId = "";
          if (!nextTitle || nextTitle === page.title) {
            renderTabs();
            return;
          }
          void renameDraftPage(page.id, nextTitle);
        };
        input.addEventListener("keydown", (ev) => {
          ev.stopPropagation();
          if (ev.key === "Enter") {
            ev.preventDefault();
            finishRename();
          } else if (ev.key === "Escape") {
            ev.preventDefault();
            renamingTabId = "";
            renderTabs();
          }
        });
        input.addEventListener("blur", finishRename);
        tab.append(input);
        win.setTimeout(() => {
          input.focus({ preventScroll: true });
          input.select();
        }, 0);
      } else {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "pk-whiteboard__tab-btn";
        btn.textContent = page.title;
        btn.title = `${page.title}（双击可改名）`;
        btn.addEventListener("click", (ev) => {
          if (page.id !== activePageId) {
            void switchToPage(page);
          } else if (ev.detail === 2) {
            renamingTabId = page.id;
            renderTabs();
          }
        });
        tab.append(btn);
        if (!page.primary) {
          const del = doc.createElement("button");
          del.type = "button";
          const confirming = pendingDeleteTabId === page.id;
          del.className = `pk-whiteboard__tab-close${confirming ? " is-confirm" : ""}`;
          del.textContent = confirming ? "删?" : "×";
          del.title = confirming ? "再点一次删除这个草稿页" : "删除草稿页";
          del.setAttribute(
            "aria-label",
            confirming ? `确认删除${page.title}` : `删除${page.title}`,
          );
          del.addEventListener("click", (ev) => {
            ev.stopPropagation();
            if (pendingDeleteTabId === page.id) {
              pendingDeleteTabId = "";
              win.clearTimeout(pendingDeleteTabTimer);
              void deleteDraftPage(page.id);
            } else {
              pendingDeleteTabId = page.id;
              win.clearTimeout(pendingDeleteTabTimer);
              pendingDeleteTabTimer = win.setTimeout(() => {
                if (pendingDeleteTabId === page.id) {
                  pendingDeleteTabId = "";
                  renderTabs();
                }
              }, 3500);
              renderTabs();
            }
          });
          tab.append(del);
        }
      }
      list.append(tab);
    }
  }

  async function switchToPage(page: WhiteboardPageMeta): Promise<void> {
    if (!page || page.id === activePageId) {
      return;
    }
    commitEdit();
    saveView(true);
    await chain;
    activePageId = page.id;
    key = page.key;
    for (const store of [items, gone, lastRev, pending, generation]) {
      store.clear();
    }
    undoStack.length = 0;
    redoStack.length = 0;
    rev = 0;
    loaded = false;
    selected.clear();
    linkFrom = "";
    draft = null;
    view = loadView(key);
    renderTabs();
    render();
    await pull(true);
    say(`已切换到「${page.title}」`);
  }

  async function createDraftPage(): Promise<void> {
    if (host !== "gateway" || !sessionKey) {
      return;
    }
    try {
      const r = await rpc("pinkie.whiteboard.pages.create", { key: sessionKey });
      if (Array.isArray(r.pages)) {
        pages = r.pages as WhiteboardPageMeta[];
      }
      const created = r.page as WhiteboardPageMeta | undefined;
      renderTabs();
      if (created) {
        await switchToPage(created);
        say(`已新建草稿页「${created.title}」（双击标签可改名）`);
      }
    } catch (error) {
      say(`新建草稿页失败：${errorText(error)}`);
    }
  }

  async function renameDraftPage(id: string, title: string): Promise<void> {
    if (host !== "gateway" || !sessionKey) {
      return;
    }
    try {
      const r = await rpc("pinkie.whiteboard.pages.rename", { key: sessionKey, id, title });
      if (Array.isArray(r.pages)) {
        pages = r.pages as WhiteboardPageMeta[];
      } else {
        const local = pages.find((p) => p.id === id);
        if (local) {
          local.title = title;
        }
      }
      renderTabs();
      say(`标签已改名为「${title}」`);
    } catch (error) {
      say(`标签改名失败：${errorText(error)}`);
    }
  }

  async function deleteDraftPage(id: string): Promise<void> {
    if (host !== "gateway" || !sessionKey || id === "main") {
      return;
    }
    try {
      const r = await rpc("pinkie.whiteboard.pages.delete", { key: sessionKey, id });
      if (Array.isArray(r.pages) && r.pages.length > 0) {
        pages = r.pages as WhiteboardPageMeta[];
      } else {
        pages = pages.filter((p) => p.id !== id);
      }
      if (activePageId === id && pages.length > 0) {
        await switchToPage(pages[0]);
      } else {
        renderTabs();
      }
      say("已删除草稿页");
    } catch (error) {
      say(`删除草稿页失败：${errorText(error)}`);
    }
  }

  // ---------- archives ----------
  refs.archiveBtn.hidden = host !== "gateway";

  function formatArchiveTime(ts: number): string {
    const d = new Date(ts || Date.now());
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function formatArchiveCounts(counts: ArchiveCounts | undefined): string {
    if (!counts) {
      return "";
    }
    const parts: string[] = [];
    if (counts.note) {
      parts.push(`${counts.note} 便签`);
    }
    if (counts.box) {
      parts.push(`${counts.box} 方框`);
    }
    if (counts.ink) {
      parts.push(`${counts.ink} 手写`);
    }
    if (counts.link) {
      parts.push(`${counts.link} 连线`);
    }
    return parts.join(" · ") || `${counts.total} 个元素`;
  }

  function setArchiveOpen(openNext: boolean): void {
    archiveOpen = host === "gateway" && openNext;
    refs.archivePanel.hidden = !archiveOpen;
    refs.archiveBtn.setAttribute("aria-pressed", String(archiveOpen));
    if (!archiveOpen) {
      pendingDeleteArchiveId = "";
      renamingArchiveId = "";
      win.clearTimeout(pendingDeleteTimer);
      return;
    }
    commitEdit();
    renderArchiveList();
    void refreshArchives();
  }

  function toggleArchivePanel(): void {
    setArchiveOpen(!archiveOpen);
  }

  async function refreshArchives(): Promise<void> {
    if (host !== "gateway") {
      return;
    }
    try {
      const r = await rpc("pinkie.whiteboard.archive.list", {});
      archiveEntries = Array.isArray(r.archives) ? (r.archives as ArchiveMeta[]) : [];
      renderArchiveList();
    } catch (error) {
      say(`读取白板存档失败：${errorText(error)}`);
    }
  }

  function renderArchiveList(): void {
    const list = refs.archiveList;
    list.replaceChildren();
    refs.archiveSaveBtn.disabled = archiveBusy;
    refs.archiveExportJsonBtn.disabled = archiveBusy || items.size === 0;
    refs.archiveImportJsonBtn.disabled = archiveBusy;
    if (archiveEntries.length === 0) {
      const emptyNote = doc.createElement("p");
      emptyNote.className = "pk-whiteboard__archives-empty";
      emptyNote.textContent = "还没有存档。点上方「存当前白板」保存一份，随时可跨会话载入。";
      list.append(emptyNote);
      return;
    }
    for (const archive of archiveEntries) {
      const card = doc.createElement("div");
      card.className = "pk-whiteboard__archive-item";
      card.dataset.archiveId = archive.id;

      const top = doc.createElement("div");
      top.className = "pk-whiteboard__archive-top";
      if (renamingArchiveId === archive.id) {
        const input = doc.createElement("input");
        input.type = "text";
        input.className = "pk-whiteboard__archives-input pk-whiteboard__archive-rename";
        input.maxLength = 80;
        input.value = archive.title;
        input.setAttribute("aria-label", "修改存档名称");
        const confirmRename = () => {
          const nextTitle = input.value.trim();
          renamingArchiveId = "";
          if (!nextTitle || nextTitle === archive.title) {
            renderArchiveList();
            return;
          }
          void renameArchive(archive.id, nextTitle);
        };
        input.addEventListener("keydown", (ev) => {
          ev.stopPropagation();
          if (ev.key === "Enter") {
            ev.preventDefault();
            confirmRename();
          } else if (ev.key === "Escape") {
            ev.preventDefault();
            renamingArchiveId = "";
            renderArchiveList();
          }
        });
        input.addEventListener("blur", confirmRename);
        top.append(input);
        win.setTimeout(() => {
          input.focus({ preventScroll: true });
          input.select();
        }, 0);
      } else {
        const titleEl = doc.createElement("span");
        titleEl.className = "pk-whiteboard__archive-name";
        titleEl.textContent = archive.title;
        titleEl.title = archive.title;
        top.append(titleEl);
        if (archive.autoBackup) {
          const badge = doc.createElement("span");
          badge.className = "pk-whiteboard__archive-badge is-backup";
          badge.textContent = "自动备份";
          top.append(badge);
        } else if (archive.sourceKey && archive.sourceKey === key) {
          const badge = doc.createElement("span");
          badge.className = "pk-whiteboard__archive-badge";
          badge.textContent = "当前会话";
          top.append(badge);
        }
      }

      const meta = doc.createElement("div");
      meta.className = "pk-whiteboard__archive-meta";
      meta.textContent = `${formatArchiveTime(archive.updatedAt || archive.createdAt)} · ${formatArchiveCounts(archive.counts)}`;

      const actions = doc.createElement("div");
      actions.className = "pk-whiteboard__archive-actions";
      const mkBtn = (label: string, titleText: string, cls: string, handler: () => void) => {
        const b = doc.createElement("button");
        b.type = "button";
        b.className = `pk-whiteboard__btn pk-whiteboard__archive-btn ${cls}`.trim();
        b.textContent = label;
        b.title = titleText;
        b.disabled = archiveBusy;
        b.addEventListener("click", handler);
        return b;
      };
      actions.append(
        mkBtn("载入", "载入此存档替换当前白板（旧内容会自动备份）", "is-primary", () => {
          void loadArchive(archive.id, "replace");
        }),
        mkBtn("追加", "把存档内容放到当前白板旁边，不覆盖现有内容", "", () => {
          void loadArchive(archive.id, "append");
        }),
        mkBtn("改名", "重命名这个存档", "", () => {
          renamingArchiveId = archive.id;
          renderArchiveList();
        }),
        mkBtn(
          pendingDeleteArchiveId === archive.id ? "确认删" : "删除",
          pendingDeleteArchiveId === archive.id ? "再点一次确认删除" : "删除这个存档",
          pendingDeleteArchiveId === archive.id ? "is-danger" : "",
          () => {
            if (pendingDeleteArchiveId === archive.id) {
              pendingDeleteArchiveId = "";
              win.clearTimeout(pendingDeleteTimer);
              void deleteArchive(archive.id);
            } else {
              pendingDeleteArchiveId = archive.id;
              win.clearTimeout(pendingDeleteTimer);
              pendingDeleteTimer = win.setTimeout(() => {
                if (pendingDeleteArchiveId === archive.id) {
                  pendingDeleteArchiveId = "";
                  renderArchiveList();
                }
              }, 3500);
              renderArchiveList();
            }
          },
        ),
      );
      card.append(top, meta, actions);
      list.append(card);
    }
  }

  async function saveCurrentArchive(): Promise<void> {
    if (archiveBusy || !key) {
      return;
    }
    commitEdit();
    archiveBusy = true;
    renderArchiveList();
    try {
      await chain;
      if (!items.size) {
        say("白板还是空的，先画点什么再存档");
        return;
      }
      const title = refs.archiveTitleInput.value.trim();
      const r = await rpc("pinkie.whiteboard.archive.save", { key, title });
      refs.archiveTitleInput.value = "";
      const savedTitle =
        typeof asRecord(r.archive).title === "string" ? String(asRecord(r.archive).title) : title;
      say(`已存档「${savedTitle}」`);
      await refreshArchives();
    } catch (error) {
      say(`存档失败：${errorText(error)}`);
    } finally {
      archiveBusy = false;
      renderArchiveList();
    }
  }

  async function loadArchive(id: string, mode: "replace" | "append"): Promise<void> {
    if (archiveBusy || !key) {
      return;
    }
    commitEdit();
    archiveBusy = true;
    renderArchiveList();
    try {
      await chain;
      const r = await rpc("pinkie.whiteboard.archive.load", { key, id, mode });
      items.clear();
      gone.clear();
      lastRev.clear();
      for (const it of asItems(r.items)) {
        take(it);
      }
      if (typeof r.rev === "number") {
        rev = r.rev;
      }
      selected.clear();
      undoStack.length = 0;
      redoStack.length = 0;
      linkFrom = "";
      loaded = true;
      render();
      if (items.size) {
        fit();
      }
      setArchiveOpen(false);
      const title =
        typeof asRecord(r.archive).title === "string"
          ? String(asRecord(r.archive).title)
          : "白板存档";
      if (mode === "append") {
        const added = typeof r.added === "number" ? r.added : 0;
        say(`已追加存档「${title}」（新增 ${added} 个元素）`);
      } else {
        say(
          r.backupCreated ? `已载入存档「${title}」（原白板已自动备份）` : `已载入存档「${title}」`,
        );
      }
    } catch (error) {
      say(`载入存档失败：${errorText(error)}`);
    } finally {
      archiveBusy = false;
      if (archiveOpen) {
        renderArchiveList();
      }
    }
  }

  async function renameArchive(id: string, title: string): Promise<void> {
    archiveBusy = true;
    renderArchiveList();
    try {
      await rpc("pinkie.whiteboard.archive.rename", { id, title });
      say(`存档已改名为「${title}」`);
      await refreshArchives();
    } catch (error) {
      say(`改名失败：${errorText(error)}`);
    } finally {
      archiveBusy = false;
      renderArchiveList();
    }
  }

  async function deleteArchive(id: string): Promise<void> {
    archiveBusy = true;
    renderArchiveList();
    try {
      await rpc("pinkie.whiteboard.archive.delete", { id });
      say("已删除存档");
      await refreshArchives();
    } catch (error) {
      say(`删除存档失败：${errorText(error)}`);
    } finally {
      archiveBusy = false;
      renderArchiveList();
    }
  }

  function exportArchiveJson(): void {
    commitEdit();
    const live = [...items.values()]
      .filter((it) => !it.deleted)
      .map((it) =>
        Object.fromEntries(Object.entries(it).filter(([field]) => !SERVER_FIELDS.has(field))),
      );
    if (!live.length) {
      say("白板还是空的");
      return;
    }
    const title = refs.archiveTitleInput.value.trim() || "白板存档";
    const payload = {
      format: "pinkie-whiteboard-archive",
      version: 1,
      title,
      exportedAt: now().toISOString(),
      items: live,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const viewWin = win as unknown as Window & typeof globalThis;
    const href = viewWin.URL.createObjectURL(blob);
    const a = doc.createElement("a");
    a.href = href;
    const d = now();
    const pad = (n: number) => String(n).padStart(2, "0");
    a.download = `白板存档-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
    doc.body.append(a);
    a.click();
    a.remove();
    viewWin.setTimeout(() => viewWin.URL.revokeObjectURL(href), 0);
    say("已导出白板 JSON 存档文件");
  }

  async function importArchiveFile(file: File): Promise<void> {
    if (archiveBusy || !key) {
      return;
    }
    archiveBusy = true;
    renderArchiveList();
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const rawItems = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.items)
          ? parsed.items
          : null;
      if (!rawItems || rawItems.length === 0) {
        throw new Error("文件里没有有效的白板元素");
      }
      const fallbackTitle = file.name.replace(/\.json$/i, "").trim();
      const title =
        typeof parsed?.title === "string" && parsed.title.trim()
          ? parsed.title.trim()
          : fallbackTitle;
      const saved = await rpc("pinkie.whiteboard.archive.save", { key, title, items: rawItems });
      const savedRecord = asRecord(saved.archive);
      const savedId = typeof savedRecord.id === "string" ? savedRecord.id : "";
      const savedTitle = typeof savedRecord.title === "string" ? savedRecord.title : title;
      await refreshArchives();
      if (savedId && items.size === 0) {
        archiveBusy = false;
        await loadArchive(savedId, "replace");
        return;
      }
      say(`已导入存档「${savedTitle}」，点「载入」或「追加」即可使用`);
    } catch (error) {
      say(`导入失败：${errorText(error)}`);
    } finally {
      refs.archiveImportInput.value = "";
      archiveBusy = false;
      renderArchiveList();
    }
  }

  refs.archiveSaveBtn.addEventListener("click", () => void saveCurrentArchive(), on);
  refs.archiveTitleInput.addEventListener(
    "keydown",
    (ev) => {
      ev.stopPropagation();
      if (ev.key === "Enter") {
        ev.preventDefault();
        void saveCurrentArchive();
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        setArchiveOpen(false);
      }
    },
    on,
  );
  refs.archiveExportJsonBtn.addEventListener("click", () => exportArchiveJson(), on);
  refs.archiveImportJsonBtn.addEventListener("click", () => refs.archiveImportInput.click(), on);
  refs.archiveImportInput.addEventListener(
    "change",
    () => {
      const file = refs.archiveImportInput.files?.[0];
      if (file) {
        void importArchiveFile(file);
      }
    },
    on,
  );

  // ---------- sync ----------
  function take(it: WhiteboardItem, keepLocal = false): void {
    lastRev.set(it.id, it.rev);
    if (keepLocal && it.deleted && items.has(it.id)) {
      return;
    }
    const action = reconcileWhiteboardItem(it, {
      existing: items.get(it.id),
      isGone: gone.has(it.id),
      keepLocal,
      selectedId: selected.has(it.id) ? it.id : "",
    });
    if (action.kind === "delete") {
      items.delete(it.id);
      selected.delete(it.id);
    } else if (action.kind !== "skip") {
      items.set(it.id, action.item);
    }
  }
  const busy = (id: string): boolean =>
    pending.has(id) ||
    (gesture !== null && "id" in gesture && selected.has(id)) ||
    editingId() === id;

  // Both whiteboard backends accept up to 200 operations per request.
  function persist(batch: WhiteboardItem[], deleting = false): void {
    const k = key;
    for (let start = 0; start < batch.length; start += 200) {
      const chunk = batch.slice(start, start + 200);
      const versions = chunk.map(({ id }) => generation.get(id) ?? 0);
      for (const { id } of chunk) {
        pending.set(id, (pending.get(id) ?? 0) + 1);
      }
      chain = chain.then(async () => {
        if (k !== key) {
          return;
        }
        try {
          const ops: unknown[] = [];
          for (const [i, it] of chunk.entries()) {
            const id = it.id;
            if ((generation.get(id) ?? 0) !== versions[i]) {
              continue;
            }
            const baseRev = lastRev.get(id) ?? 0;
            if (deleting) {
              if (baseRev) {
                ops.push({ op: "del", id, baseRev });
              }
            } else {
              const item = Object.fromEntries(
                Object.entries(it).filter(([field]) => !SERVER_FIELDS.has(field)),
              );
              ops.push({ op: "put", baseRev, item });
            }
          }
          if (!ops.length) {
            return;
          }
          const r = await rpc("pinkie.whiteboard.apply", { key: k, ops });
          if (k !== key) {
            return;
          }
          for (const it of asItems(r.applied)) {
            take(it, (pending.get(it.id) ?? 0) > 1);
          }
          const conflicts = asItems(r.conflicts);
          for (const it of conflicts) {
            generation.set(it.id, (generation.get(it.id) ?? 0) + 1);
            gone.delete(it.id);
            take(it);
          }
          if (conflicts.length) {
            say("这处刚被改过，已换成最新的，没有盖掉别人的改动");
          }
        } catch (error) {
          if (k === key) {
            say(`没存上：${errorText(error)}`);
            await pull(true);
          }
        } finally {
          if (k === key) {
            for (const { id } of chunk) {
              const count = (pending.get(id) ?? 1) - 1;
              if (count) {
                pending.set(id, count);
              } else {
                pending.delete(id);
              }
            }
            if (!gesture && isOpen()) {
              render();
            }
          }
        }
      });
    }
  }
  function add<T extends WhiteboardItem>(item: T, recordHistory = false): T {
    const ids = new Set([item.id]);
    if (recordHistory) {
      pushHistory({ undo: () => erase([item]), redo: () => put([item], ids) });
    }
    put([item], ids);
    return item;
  }
  async function pull(full = false): Promise<void> {
    const k = key;
    if (!k) {
      return;
    }
    try {
      const r = await rpc("pinkie.whiteboard.get", { key: k, since: full ? 0 : rev });
      if (k !== key || (!full && gesture)) {
        return;
      }
      if (full) {
        items.clear();
        gone.clear();
        lastRev.clear();
        if (host === "gateway" && Array.isArray(r.pages) && r.pages.length > 0) {
          pages = r.pages as WhiteboardPageMeta[];
          renderTabs();
        }
      }
      const wasEmpty = items.size === 0;
      let changed = false;
      let deferred = false;
      let byPinkie = 0;
      for (const it of asItems(r.items)) {
        if (!full && (lastRev.get(it.id) ?? -1) >= it.rev) {
          continue;
        }
        if (!full && busy(it.id)) {
          deferred = true;
          continue;
        }
        changed = true;
        byPinkie += !full && loaded && it.by === "pinkie" ? 1 : 0;
        take(it);
      }
      const serverRev = typeof r.rev === "number" ? r.rev : 0;
      if (!deferred) {
        rev = full ? serverRev : Math.max(rev, serverRev);
      }
      if (!full && loaded && !changed) {
        return;
      }
      for (const id of selected) {
        if (!items.has(id)) {
          selected.delete(id);
        }
      }
      const first = !loaded;
      loaded = true;
      if (byPinkie) {
        if (wasEmpty && items.size > 0) {
          fit();
        }
        say(`碧琪刚动了白板上的 ${byPinkie} 处`);
      } else if (first) {
        if (items.size && [...items.values()].some((it) => it.by === "pinkie")) {
          try {
            if (!win.localStorage.getItem(viewKey(k))) {
              fit();
            }
          } catch {
            fit();
          }
        }
        say(hint());
      }
      render();
    } catch (error) {
      say(`白板没连上：${errorText(error)}`);
    }
  }

  // ---------- view ----------
  const viewKey = (k: string): string => `pinkie-whiteboard-view:${k}`;
  function loadView(k: string): WhiteboardView {
    try {
      return parseWhiteboardView(win.localStorage.getItem(viewKey(k)));
    } catch {
      return parseWhiteboardView(null);
    }
  }
  function saveView(immediate = false): void {
    const persistView = () => {
      try {
        win.localStorage.setItem(viewKey(key), JSON.stringify(view));
      } catch {
        // Storage blocked or full: the view just won't survive a reload.
      }
    };
    win.clearTimeout(viewSaveTimer);
    if (immediate) {
      persistView();
      return;
    }
    viewSaveTimer = win.setTimeout(persistView, 250);
  }
  const stage = (): DOMRect => refs.svg.getBoundingClientRect();
  function zoomAt(factor: number, cx: number, cy: number, fast = false): void {
    commitEdit();
    const { x, y, z } = view;
    if ((factor > 1 && z >= WHITEBOARD_MAX_ZOOM) || (factor < 1 && z <= WHITEBOARD_MIN_ZOOM)) {
      return;
    }
    const nz = clampWhiteboardZoom(z * factor);
    view = { x: cx - (cx - x) * (nz / z), y: cy - (cy - y) * (nz / z), z: nz };
    saveView(!fast);
    if (fast) {
      renderWhiteboardViewTransform(refs, view);
    } else {
      render();
    }
  }
  const zoomCentre = (factor: number): void =>
    zoomAt(factor, stage().width / 2, stage().height / 2);
  function fit(): void {
    commitEdit();
    const boxes = [...items.values()].flatMap((it) => whiteboardBbox(it) ?? []);
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    const bounds = boxes.length
      ? {
          x,
          y,
          w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
          h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
        }
      : null;
    view = fitWhiteboardView(bounds, stage().width, stage().height);
    saveView();
    render();
  }
  const toWorld = (ev: PointerEvent): Point => {
    const rect = stage();
    return [(ev.clientX - rect.left - view.x) / view.z, (ev.clientY - rect.top - view.y) / view.z];
  };

  // ---------- inline editor ----------
  function openEditor(it: WhiteboardItem | undefined): void {
    if (!it) {
      return;
    }
    const ta = refs.editor;
    const rect = stage();
    const { x, y, z } = view;
    if (it.kind === "link") {
      const a = items.get(it.from);
      const b = items.get(it.to);
      const ab = a && whiteboardBbox(a);
      const bb = b && whiteboardBbox(b);
      if (!ab || !bb) {
        return;
      }
      const mx = ((ab.x + ab.w / 2 + bb.x + bb.w / 2) / 2) * z + x;
      const my = ((ab.y + ab.h / 2 + bb.y + bb.h / 2) / 2) * z + y;
      const width = Math.min(rect.width, 180);
      const height = 34;
      ta.value = it.label || "";
      ta.dataset.id = it.id;
      ta.maxLength = 200;
      ta.placeholder = "连线说明";
      ta.setAttribute("aria-label", "连线说明");
      Object.assign(ta.style, {
        left: `${roundToTenth(Math.max(0, Math.min(mx - width / 2, rect.width - width)))}px`,
        top: `${roundToTenth(Math.max(0, Math.min(my - height / 2, rect.height - height)))}px`,
        width: `${roundToTenth(width)}px`,
        height: `${roundToTenth(height)}px`,
        fontSize: "13px",
      });
      ta.hidden = false;
      ta.focus({ preventScroll: true });
      ta.select();
      render();
      return;
    }
    const box = sized(it);
    if (!box) {
      return;
    }
    const isNote = box.kind === "note";
    ta.value = (box.kind === "note" ? box.text : box.label) || "";
    ta.dataset.id = box.id;
    ta.maxLength = isNote ? 20000 : 200;
    ta.placeholder = isNote ? "写点什么（支持 Markdown：**粗体**、`代码`、# 标题）" : "分组名字";
    ta.setAttribute("aria-label", isNote ? "便签内容" : "分组名字");
    // Constrain only the temporary editor. Moving the item would change its saved coordinates.
    const width = Math.min(rect.width, Math.max(120, box.w * z));
    const height = Math.min(rect.height, isNote ? Math.max(60, box.h * z) : 36);
    const left = Math.max(0, Math.min(box.x * z + x, rect.width - width));
    const top = Math.max(0, Math.min(box.y * z + y, rect.height - height));
    Object.assign(ta.style, {
      left: `${roundToTenth(left)}px`,
      top: `${roundToTenth(top)}px`,
      width: `${roundToTenth(width)}px`,
      height: `${roundToTenth(height)}px`,
      fontSize: `${roundToTenth(Math.max(12, 14 * z))}px`,
    });
    ta.hidden = false;
    ta.focus({ preventScroll: true });
    ta.select();
    render();
  }
  function commitEdit(cancel = false): void {
    const ta = refs.editor;
    if (ta.hidden) {
      return;
    }
    ta.hidden = true;
    const it = items.get(ta.dataset.id ?? "");
    if (it?.kind === "note" && !cancel && ta.value !== it.text) {
      change([it], [{ ...it, text: ta.value.slice(0, 20000) }]);
    } else if (
      (it?.kind === "box" || it?.kind === "link") &&
      !cancel &&
      ta.value !== (it.label ?? "")
    ) {
      change([it], [{ ...it, label: ta.value.slice(0, 200) }]);
    }
    render();
    refs.dialog.focus({ preventScroll: true });
  }

  // ---------- pointer / wheel / keys ----------
  const newNote = ([wx, wy]: Point) =>
    add(
      {
        id: generateWhiteboardId("note", idSource),
        kind: "note",
        rev: 0,
        x: roundToTenth(wx - 80),
        y: roundToTenth(wy - 60),
        w: 160,
        h: 120,
        text: "",
        color: activeColor,
      },
      true,
    );

  function autoFitNoteHeight(note: Extract<WhiteboardItem, { kind: "note" }>): void {
    const layout = layoutWhiteboardMarkdown(note.text, {
      x: 0,
      y: 0,
      w: note.w,
      h: 4800,
      measure: styledMeasurer(doc),
      unbounded: true,
    });
    change(
      [note],
      [{ ...note, h: roundToTenth(Math.max(120, Math.min(4800, layout.totalHeight + 12))) }],
    );
  }

  function down(ev: PointerEvent): void {
    if (ev.pointerType === "mouse" && ev.button !== 0 && ev.button !== 1) {
      return;
    }
    if (gesture) {
      return;
    }
    ev.preventDefault();
    commitEdit();
    refs.dialog.focus({ preventScroll: true });
    const world = toWorld(ev);
    const target = targetElement(ev.target);
    const item = items.get(target?.closest("[data-id]")?.getAttribute("data-id") ?? "");
    const handle = items.get(target?.closest("[data-handle]")?.getAttribute("data-handle") ?? "");
    const t = win.performance.now();
    const last = press;
    press = {
      t,
      x: ev.clientX,
      y: ev.clientY,
      id: handle ? `handle:${handle.id}` : (item?.id ?? ""),
    };
    if (
      activeTool === "select" &&
      ev.button === 0 &&
      !spacePanning &&
      !ev.shiftKey &&
      last?.id === press.id &&
      t - last.t < 450 &&
      Math.hypot(ev.clientX - last.x, ev.clientY - last.y) < 8
    ) {
      press = null;
      gesture = null;
      if (handle?.kind === "note") {
        autoFitNoteHeight(handle);
        say("已按文字高度自动展开便签");
        return;
      }
      if (!handle) {
        openEditor(item ?? newNote(world));
      }
      return;
    }
    refs.svg.setPointerCapture?.(ev.pointerId);
    pointerId = ev.pointerId;
    const base = { sx: ev.clientX, sy: ev.clientY, moved: false, dx: 0, dy: 0, toggle: false };
    gesture = null;
    if (
      ev.button === 0 &&
      !spacePanning &&
      (activeTool === "marquee" || (activeTool === "select" && ev.shiftKey && !item && !handle))
    ) {
      press = null;
      gesture = { type: "marquee", x0: world[0], y0: world[1], x1: world[0], y1: world[1] };
    } else if (
      ev.button === 1 ||
      spacePanning ||
      (activeTool === "select" && !item && !handle && ev.pointerType !== "pen")
    ) {
      if (activeTool === "select" && !spacePanning) {
        selected.clear();
      }
      gesture = { type: "pan", sx: ev.clientX, sy: ev.clientY, vx: view.x, vy: view.y };
      refs.dialog.classList.add("is-panning");
    } else if (activeTool === "ink" || (ev.pointerType === "pen" && !item && !handle)) {
      gesture = {
        type: "ink",
        points: [[roundToTenth(world[0]), roundToTenth(world[1])]],
        straight: ev.shiftKey,
        color: activeInkColor,
        width: activeInkWidth,
      };
    } else if (activeTool === "box") {
      gesture = { type: "box", x0: world[0], y0: world[1], x1: world[0], y1: world[1] };
    } else if (activeTool === "note") {
      const it = newNote(world);
      setTool("select");
      openEditor(it);
      return;
    } else if (activeTool === "link") {
      if (!item || item.kind === "link") {
        linkFrom = "";
        draft = null;
        say("连线取消了");
      } else if (!linkFrom) {
        linkFrom = item.id;
        draft = { kind: "link", from: linkFrom, tx: world[0], ty: world[1] };
        say("再点要连到的那个（移动鼠标可预览连线）");
      } else if (linkFrom !== item.id) {
        add(
          {
            id: generateWhiteboardId("link", idSource),
            kind: "link",
            rev: 0,
            from: linkFrom,
            to: item.id,
            label: "",
          },
          true,
        );
        linkFrom = "";
        draft = null;
        say("连上了（双击连线可加标注）");
      }
    } else if (handle) {
      gesture = { type: "resize", id: handle.id, orig: handle, ...base };
    } else if (item) {
      const wasSelected = selected.has(item.id);
      if (ev.shiftKey && item.kind !== "link") {
        press = null;
        for (const id of selected) {
          if (items.get(id)?.kind === "link") {
            selected.delete(id);
          }
        }
        selected.add(item.id);
      } else if (!wasSelected) {
        selected = new Set([item.id]);
      }
      if (item.kind !== "link") {
        gesture = {
          type: "move",
          id: item.id,
          orig: item,
          ...base,
          toggle: ev.shiftKey && wasSelected,
        };
      }
    }
    if (gesture?.type === "ink") {
      draft = {
        kind: "ink",
        color: resolveWhiteboardInkPreviewColor(doc, gesture.color),
        width: gesture.width,
        straight: gesture.straight,
        points: gesture.points,
      };
      renderWhiteboardDraftOnly(doc, refs, draft, items);
      return;
    }
    if (gesture?.type === "box" || gesture?.type === "marquee") {
      draft = {
        kind: gesture.type,
        x: Math.min(gesture.x0, gesture.x1),
        y: Math.min(gesture.y0, gesture.y1),
        w: Math.abs(gesture.x1 - gesture.x0),
        h: Math.abs(gesture.y1 - gesture.y0),
      };
      renderWhiteboardDraftOnly(doc, refs, draft, items);
      return;
    }
    if (activeTool !== "link") {
      draft = null;
    }
    render();
  }
  function paintMove(): void {
    moveRafId = 0;
    const g = gesture;
    if (g?.type === "move") {
      g.preview ??= startWhiteboardDrag(refs, items, selected);
      g.preview(g.dx, g.dy);
    } else if (draft) {
      renderWhiteboardDraftOnly(doc, refs, draft, items);
    }
  }
  function scheduleMoveRender(): void {
    if (moveRafId) {
      return;
    }
    const frame = frameWindow();
    if (typeof frame.requestAnimationFrame === "function") {
      moveRafId = frame.requestAnimationFrame(paintMove);
    } else {
      paintMove();
    }
  }
  function cancelPreview(): void {
    if (moveRafId) {
      frameWindow().cancelAnimationFrame?.(moveRafId);
    }
    moveRafId = 0;
    if (gesture && "preview" in gesture) {
      gesture.preview?.(0, 0);
    }
    gesture = null;
    pointerId = undefined;
    refs.dialog.classList.remove("is-panning");
    if (activeTool !== "link") {
      draft = null;
    }
  }
  function move(ev: PointerEvent): void {
    if (gesture && pointerId !== ev.pointerId) {
      return;
    }
    const g = gesture;
    if (!g) {
      if (activeTool === "link" && linkFrom) {
        const [wx, wy] = toWorld(ev);
        const target = targetElement(ev.target);
        const hovered = items.get(target?.closest("[data-id]")?.getAttribute("data-id") ?? "");
        const toId =
          hovered && hovered.kind !== "link" && hovered.id !== linkFrom ? hovered.id : undefined;
        draft = { kind: "link", from: linkFrom, to: toId, tx: wx, ty: wy };
        scheduleMoveRender();
      }
      return;
    }
    if (g.type === "pan") {
      if (Math.hypot(ev.clientX - g.sx, ev.clientY - g.sy) > 2) {
        press = null;
      }
      view = { ...view, x: g.vx + ev.clientX - g.sx, y: g.vy + ev.clientY - g.sy };
      renderWhiteboardViewTransform(refs, view);
      return;
    }
    if (g.type === "ink") {
      const [x, y] = toWorld(ev);
      if (ev.shiftKey || g.straight) {
        g.straight = ev.shiftKey;
        const start = g.points[0];
        if (g.straight) {
          g.points = [start, [roundToTenth(x), roundToTenth(y)]];
        } else {
          const [lx, ly] = g.points[g.points.length - 1];
          if (Math.hypot(x - lx, y - ly) * view.z < 1.5) {
            return;
          }
          g.points.push([roundToTenth(x), roundToTenth(y)]);
        }
      } else {
        const [lx, ly] = g.points[g.points.length - 1];
        if (Math.hypot(x - lx, y - ly) * view.z < 1.5) {
          return;
        }
        g.points.push([roundToTenth(x), roundToTenth(y)]);
      }
      draft = {
        kind: "ink",
        color: draft?.kind === "ink" ? draft.color : resolveWhiteboardInkPreviewColor(doc, g.color),
        width: g.width,
        straight: g.straight,
        points: g.points,
      };
      scheduleMoveRender();
      return;
    }
    if (g.type === "box" || g.type === "marquee") {
      [g.x1, g.y1] = toWorld(ev);
      draft = {
        kind: g.type,
        x: Math.min(g.x0, g.x1),
        y: Math.min(g.y0, g.y1),
        w: Math.abs(g.x1 - g.x0),
        h: Math.abs(g.y1 - g.y0),
      };
      scheduleMoveRender();
      return;
    }
    if (!("id" in g)) {
      return;
    }
    g.moved ||= Math.hypot(ev.clientX - g.sx, ev.clientY - g.sy) > 2;
    if (!g.moved) {
      return;
    }
    press = null;
    const dx = (ev.clientX - g.sx) / view.z;
    const dy = (ev.clientY - g.sy) / view.z;
    const snap = (v: number): number => (ev.shiftKey ? Math.round(v / 12) * 12 : roundToTenth(v));
    const orig = sized(g.orig);
    if (g.type === "resize" && orig) {
      draft = {
        kind: "box",
        x: orig.x,
        y: orig.y,
        w: Math.max(48, snap(orig.w + dx)),
        h: Math.max(32, snap(orig.h + dy)),
      };
    } else {
      g.dx = orig ? roundToTenth(snap(orig.x + dx) - orig.x) : roundToTenth(dx);
      g.dy = orig ? roundToTenth(snap(orig.y + dy) - orig.y) : roundToTenth(dy);
    }
    scheduleMoveRender();
  }
  function up(ev: PointerEvent): void {
    const g = gesture;
    if (!g || pointerId !== ev.pointerId) {
      return;
    }
    const preview = draft;
    cancelPreview();
    if (ev.type === "pointercancel") {
      press = null;
      render();
      return;
    }
    if (g.type === "marquee" && preview?.kind === "marquee") {
      selected = enclosedItems(items.values(), preview);
      setTool("select");
      if (selected.size) {
        say(`选中 ${selected.size} 个 · 拖动移动 · Shift 点选增减 · ⌘D / Ctrl+D 复制`);
      }
      return;
    }
    if (g?.type === "pan") {
      saveView(true);
      render();
      return;
    }
    if (g?.type === "ink" && g.points.length >= 2) {
      const points =
        g.points.length <= MAX_INK_POINTS
          ? g.points
          : Array.from(
              { length: MAX_INK_POINTS },
              (_, i) => g.points[Math.round((i * (g.points.length - 1)) / (MAX_INK_POINTS - 1))],
            );
      add(
        {
          id: generateWhiteboardId("ink", idSource),
          kind: "ink",
          rev: 0,
          points,
          width: g.width,
          ...(g.color !== "ink" ? { color: g.color } : {}),
          ...(g.straight ? { straight: true } : {}),
        },
        true,
      );
      selected.clear();
    } else if (g?.type === "box") {
      let x = Math.min(g.x0, g.x1);
      let y = Math.min(g.y0, g.y1);
      let w = Math.abs(g.x1 - g.x0);
      let h = Math.abs(g.y1 - g.y0);
      // A click (or a tiny drag) drops a default-sized group at the press point.
      if (w < 24 || h < 24) {
        x = g.x0;
        y = g.y0;
        w = 280;
        h = 180;
      }
      const it = add(
        {
          id: generateWhiteboardId("box", idSource),
          kind: "box",
          rev: 0,
          x: roundToTenth(x),
          y: roundToTenth(y),
          w: roundToTenth(w),
          h: roundToTenth(h),
          label: "",
        },
        true,
      );
      setTool("select");
      openEditor(it);
    } else if (g.type === "move") {
      if (g.moved && (g.dx || g.dy)) {
        const before = selectedItems();
        change(before, moveItems(before, g.dx, g.dy));
        return;
      }
      if (g.toggle && !g.moved) {
        selected.delete(g.id);
      }
    } else if (g.type === "resize" && g.moved && preview?.kind === "box") {
      const it = items.get(g.id);
      if (it && (it.kind === "note" || it.kind === "box")) {
        change([it], [{ ...it, w: preview.w, h: preview.h }]);
        return;
      }
    }
    render();
  }
  function wheel(ev: WheelEvent): void {
    ev.preventDefault();
    if (gesture) {
      return;
    }
    if (ev.ctrlKey || ev.metaKey) {
      const rect = stage();
      zoomAt(Math.exp(-ev.deltaY / 260), ev.clientX - rect.left, ev.clientY - rect.top, true);
      return;
    }
    commitEdit();
    view = { ...view, x: view.x - ev.deltaX, y: view.y - ev.deltaY };
    saveView(false);
    renderWhiteboardViewTransform(refs, view);
  }
  function keydown(ev: KeyboardEvent): void {
    const target = targetElement(ev.target);
    if (ev.target === refs.editor || ev.altKey || ev.isComposing) {
      return;
    }
    if (target?.closest("input, textarea, select")) {
      if (ev.key === "Escape" && archiveOpen) {
        ev.preventDefault();
        setArchiveOpen(false);
      }
      return;
    }
    if (gesture) {
      if (ev.key === "Escape") {
        ev.preventDefault();
        cancelPreview();
        render();
      }
      return;
    }
    const mod = ev.metaKey || ev.ctrlKey;
    const lower = ev.key.toLowerCase();
    if (mod && lower === "z") {
      ev.preventDefault();
      if (ev.shiftKey) {
        performRedo();
      } else {
        performUndo();
      }
      return;
    }
    if (mod && lower === "y") {
      ev.preventDefault();
      performRedo();
      return;
    }
    if (mod && lower === "a") {
      ev.preventDefault();
      selected = new Set([...items.values()].filter((it) => it.kind !== "link").map((it) => it.id));
      setTool("select");
      return;
    }
    if (mod && ev.shiftKey && lower === "f") {
      ev.preventDefault();
      formatNotes(!selectedItems().some((it) => it.kind === "note"));
      return;
    }
    if (mod && lower === "d" && selected.size) {
      ev.preventDefault();
      duplicateSelection();
      return;
    }
    if (mod && lower === "c" && selected.size) {
      clipboard = selectionWithLinks(items, selected);
      return;
    }
    if (mod && lower === "v" && clipboard.length) {
      ev.preventDefault();
      clipboard = duplicateSelection(clipboard);
      say("已粘贴");
      return;
    }
    if (!mod && ev.key === "Enter" && selected.size === 1 && !target?.closest("button")) {
      ev.preventDefault();
      openEditor(selectedItems()[0]);
      return;
    }
    if (ev.code === "Space" && !ev.repeat && !target?.closest("button")) {
      ev.preventDefault();
      spacePanning = true;
      refs.dialog.classList.add("is-space-pan");
      return;
    }
    if (
      !mod &&
      selected.size &&
      (ev.key === "ArrowUp" ||
        ev.key === "ArrowDown" ||
        ev.key === "ArrowLeft" ||
        ev.key === "ArrowRight")
    ) {
      const before = selectedItems().filter((it) => it.kind !== "link");
      if (before.length) {
        ev.preventDefault();
        const step = ev.shiftKey ? 20 : 4;
        const dx = ev.key === "ArrowLeft" ? -step : ev.key === "ArrowRight" ? step : 0;
        const dy = ev.key === "ArrowUp" ? -step : ev.key === "ArrowDown" ? step : 0;
        change(before, moveItems(before, dx, dy));
        return;
      }
    }
    const tool = mod ? undefined : TOOL_KEYS.get(lower);
    if (ev.key === "Escape") {
      ev.preventDefault();
      if (archiveOpen) {
        setArchiveOpen(false);
      } else if (linkFrom) {
        linkFrom = "";
        draft = null;
        render();
      } else if (activeTool !== "select") {
        setTool("select");
      } else if (selected.size) {
        selected.clear();
        render();
      } else {
        close();
      }
    } else if ((ev.key === "Delete" || ev.key === "Backspace") && selected.size) {
      ev.preventDefault();
      deleteSelection();
    } else if (!mod && (ev.key === "+" || ev.key === "=" || ev.key === "-")) {
      zoomCentre(ev.key === "-" ? 1 / 1.25 : 1.25);
    } else if (!mod && ev.key === "0") {
      fit();
    } else if (tool) {
      setTool(tool);
    }
  }
  function formatNotes(all: boolean): void {
    commitEdit();
    const candidates = (all ? [...items.values()] : selectedItems()).filter(
      (it): it is Extract<WhiteboardItem, { kind: "note" }> =>
        it.kind === "note" && Boolean(it.text.trim()),
    );
    if (!candidates.length) {
      say(all ? "白板上还没有可排版的便签文字" : "先选中一张带文字的便签再点排版整理");
      return;
    }
    const measure = styledMeasurer(doc);
    const ordered = [...candidates].sort((a, b) => a.y - b.y || a.x - b.x);
    const nextList = ordered.map((note) => {
      const nextText = formatWhiteboardNoteText(note.text);
      let nextW = Math.round(note.w);
      if (nextW > 480) {
        nextW = nextText.length > 140 ? 440 : 400;
      } else if (nextW < 340 && nextText.length > 44) {
        nextW = 380;
      } else {
        nextW = Math.max(300, Math.min(460, nextW));
      }
      const layout = layoutWhiteboardMarkdown(nextText, {
        x: 0,
        y: 0,
        w: nextW,
        h: 4000,
        measure,
        unbounded: true,
      });
      const nextH = Math.max(96, Math.min(3600, Math.ceil(layout.totalHeight + 12)));
      return {
        ...note,
        text: nextText,
        w: nextW,
        h: nextH,
      };
    });
    // Gently push vertically stacked notes apart when formatting increases card height.
    for (let i = 1; i < nextList.length; i++) {
      const cur = nextList[i];
      let minY = cur.y;
      for (let j = 0; j < i; j++) {
        const prev = nextList[j];
        const horizOverlap = Math.min(prev.x + prev.w, cur.x + cur.w) > Math.max(prev.x, cur.x) + 8;
        if (horizOverlap && prev.y + prev.h + 18 > minY) {
          minY = prev.y + prev.h + 18;
        }
      }
      if (minY !== cur.y) {
        nextList[i] = { ...cur, y: Math.round(minY) };
      }
    }
    const changedBefore: WhiteboardItem[] = [];
    const changedAfter: WhiteboardItem[] = [];
    for (let i = 0; i < ordered.length; i++) {
      const b = ordered[i];
      const a = nextList[i];
      if (b.text !== a.text || b.w !== a.w || b.h !== a.h || b.y !== a.y) {
        changedBefore.push(b);
        changedAfter.push(a);
      }
    }
    if (!changedAfter.length) {
      say("排版已经很规整了");
      return;
    }
    change(changedBefore, changedAfter);
    say(`已整理 ${changedAfter.length} 张便签排版（⌘Z 可撤销）`);
  }

  function keyup(ev: KeyboardEvent): void {
    if (ev.code === "Space" && spacePanning) {
      spacePanning = false;
      refs.dialog.classList.remove("is-space-pan");
    }
  }
  function onPaste(ev: ClipboardEvent): void {
    if (!isOpen() || !ev.composedPath().includes(refs.dialog)) {
      return;
    }
    const target = targetElement(ev.target);
    if (ev.target === refs.editor || target?.closest("input, textarea, select")) {
      return;
    }
    const text = ev.clipboardData?.getData("text/plain")?.trim();
    if (!text) {
      return;
    }
    ev.preventDefault();
    const trimmed = text.slice(0, 20000);
    const rect = stage();
    const cardW = trimmed.length > 160 || trimmed.includes("\n") ? 460 : 220;
    const layout = layoutWhiteboardMarkdown(trimmed, {
      x: 0,
      y: 0,
      w: cardW,
      h: 4000,
      measure: styledMeasurer(doc),
      unbounded: true,
    });
    const cardH = Math.max(120, Math.min(3600, layout.totalHeight + 12));
    const cx = (rect.width / 2 - view.x) / view.z - cardW / 2;
    const cy = (rect.height / 2 - view.y) / view.z - Math.min(cardH, 360) / 2;
    add(
      {
        id: generateWhiteboardId("note", idSource),
        kind: "note",
        rev: 0,
        x: roundToTenth(cx),
        y: roundToTenth(cy),
        w: cardW,
        h: cardH,
        text: trimmed,
        color: trimmed.length > 160 ? "paper" : activeColor,
      },
      true,
    );
    say("已从剪贴板贴入便签");
  }

  const targetElement = (target: EventTarget | null): Element | null =>
    target && typeof (target as { closest?: unknown }).closest === "function"
      ? (target as Element)
      : null;

  function startWindowMove(ev: PointerEvent): void {
    if (detached.current || (ev.pointerType === "mouse" && ev.button !== 0)) {
      return;
    }
    const target = targetElement(ev.target);
    if (target?.closest("button, input, textarea, [data-win-resize]")) {
      return;
    }
    const nowMs = win.performance.now();
    if (nowMs - lastBarPress < 400) {
      lastBarPress = -Infinity;
      ev.preventDefault();
      toggleWindowSize();
      return;
    }
    lastBarPress = nowMs;
    if (!windowFloating) {
      return;
    }
    ev.preventDefault();
    commitEdit();
    const rect = refs.dialog.getBoundingClientRect();
    windowDrag = {
      mode: "move",
      pointerId: ev.pointerId,
      sx: ev.clientX,
      sy: ev.clientY,
      start: { x: rect.left, y: rect.top, w: rect.width, h: rect.height },
    };
    refs.dialog.classList.add("is-resizing");
  }

  function startWindowResize(ev: PointerEvent): void {
    if (detached.current || (ev.pointerType === "mouse" && ev.button !== 0)) {
      return;
    }
    const target = targetElement(ev.target);
    const edge = target
      ?.closest("[data-win-resize]")
      ?.getAttribute("data-win-resize") as WhiteboardResizeEdge | null;
    if (!edge) {
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    commitEdit();
    const rect = refs.dialog.getBoundingClientRect();
    const start: WhiteboardWindowBounds = {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      w: Math.round(rect.width),
      h: Math.round(rect.height),
    };
    windowBounds = start;
    if (!windowFloating) {
      windowFloating = true;
      place();
    }
    windowDrag = {
      mode: "resize",
      edge,
      pointerId: ev.pointerId,
      sx: ev.clientX,
      sy: ev.clientY,
      start,
    };
    refs.dialog.classList.add("is-resizing");
  }

  function onWindowPointerMove(ev: PointerEvent): void {
    if (!windowDrag || ev.pointerId !== windowDrag.pointerId) {
      return;
    }
    const dx = ev.clientX - windowDrag.sx;
    const dy = ev.clientY - windowDrag.sy;
    const vp = viewportMetrics();
    if (Math.abs(dx) + Math.abs(dy) > 4) {
      lastBarPress = -Infinity;
    }
    if (windowDrag.mode === "move") {
      windowBounds = clampWhiteboardWindowBounds(
        {
          x: windowDrag.start.x + dx,
          y: windowDrag.start.y + dy,
          w: windowDrag.start.w,
          h: windowDrag.start.h,
        },
        vp,
      );
    } else {
      windowBounds = resizeWhiteboardWindowBounds(windowDrag.start, windowDrag.edge, dx, dy, vp);
    }
    place();
  }

  function endWindowDrag(ev: PointerEvent): void {
    if (!windowDrag || ev.pointerId !== windowDrag.pointerId) {
      return;
    }
    const mode = windowDrag.mode;
    const resized = mode === "resize";
    windowDrag = null;
    refs.dialog.classList.remove("is-resizing");
    if (mode === "move" && supportsDetach && !detached.current) {
      const vp = viewportMetrics();
      const draggedOutside =
        ev.clientX < -16 ||
        ev.clientX > vp.width + 16 ||
        ev.clientY < -16 ||
        ev.clientY > vp.height + 16;
      if (draggedOutside) {
        saveDetachedPreference(true);
        void detached.open();
        return;
      }
    }
    if (resized && items.size) {
      fit();
    }
    saveWindowPreference();
  }

  refs.bar.addEventListener("pointerdown", startWindowMove, on);
  refs.dialog.addEventListener("pointerdown", startWindowResize, on);
  win.addEventListener("pointermove", onWindowPointerMove, on);
  win.addEventListener("pointerup", endWindowDrag, on);
  win.addEventListener("pointercancel", endWindowDrag, on);
  refs.svg.addEventListener("pointerdown", down, on);
  refs.svg.addEventListener("pointermove", move, on);
  refs.svg.addEventListener("pointerup", up, on);
  refs.svg.addEventListener("pointercancel", up, on);
  refs.svg.addEventListener("wheel", wheel, { ...on, passive: false });
  refs.dialog.addEventListener("keydown", keydown, on);
  win.addEventListener("keyup", keyup, on);
  win.addEventListener("paste", onPaste, on);
  refs.editor.addEventListener("blur", () => commitEdit(), on);
  refs.editor.addEventListener(
    "keydown",
    (ev) => {
      ev.stopPropagation();
      // IME candidates own Enter/Escape until composition has ended.
      // oxlint-disable-next-line unicorn/prefer-keyboard-event-key
      if (ev.isComposing || ev.keyCode === 229) {
        return;
      }
      const kind = items.get(refs.editor.dataset.id ?? "")?.kind;
      const singleLine = kind === "box" || kind === "link";
      if (ev.key === "Escape" || (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey || singleLine))) {
        ev.preventDefault();
        commitEdit(ev.key === "Escape");
      }
    },
    on,
  );
  win.addEventListener(
    "resize",
    () => {
      if (detached.current) {
        return;
      }
      commitEdit();
      if (isOpen()) {
        place();
      }
    },
    on,
  );

  // ---------- lifecycle ----------
  async function exportPng(): Promise<Blob | null> {
    if (!items.size) {
      say("白板还是空的");
      return null;
    }
    try {
      const blob = await exportWhiteboardPng(doc, win, items, now, keyword);
      say(blob ? "已导出 PNG" : "导出没成功");
      return blob;
    } catch (error) {
      say(`导出没成功：${errorText(error)}`);
      return null;
    }
  }
  async function open(): Promise<boolean> {
    if (detached.current) {
      if (currentKey() !== sessionKey) {
        say("独立白板仍属于原来的会话，关闭后可打开新会话的白板");
      }
      // Re-raising through the same trusted popup URL also deminiaturizes on macOS.
      if (supportsDetach) {
        try {
          win.open("about:blank#pinkie-whiteboard", "_blank", "popup");
        } catch {
          // Fallback to plain focus below.
        }
      }
      detached.current.focus();
      return true;
    }
    if (disposed) {
      return false;
    }
    const k = currentKey();
    if (!allowed(k)) {
      return false;
    }
    if (!refs.dialog.isConnected) {
      doc.body.append(refs.scrim, refs.dialog);
    }
    // Open the native OS window synchronously inside the click gesture (before any await)
    // when the host supports it and the user hasn't explicitly docked the board inside.
    let openingDetached: Promise<boolean> | null = null;
    if (wantDetachedByDefault()) {
      refs.dialog.hidden = false;
      openingDetached = detached.open();
    }
    if (k !== sessionKey) {
      cancelPreview();
      commitEdit();
      if (key) {
        saveView(true);
        await chain;
        if (disposed || currentKey() !== k) {
          if (openingDetached) {
            detached.dock();
          }
          return false;
        }
      }
      sessionKey = k;
      key = k;
      activePageId = "main";
      pages = [{ id: "main", key: k, title: "主白板", primary: true }];
      renamingTabId = "";
      pendingDeleteTabId = "";
      for (const store of [items, gone, lastRev, pending, generation]) {
        store.clear();
      }
      undoStack.length = 0;
      redoStack.length = 0;
      rev = 0;
      loaded = false;
      selected.clear();
      linkFrom = "";
      press = null;
      view = loadView(k);
      renderTabs();
      say("正在打开白板…");
    }
    loadWindowPreference();
    refs.dialog.hidden = false;
    if (openingDetached) {
      await openingDetached;
    }
    if (!detached.current) {
      place();
      if (!windowFloating) {
        showBackdrop();
      }
    }
    stopPoll?.();
    stopPoll = schedule(() => {
      if (gesture || refs.dialog.ownerDocument.hidden) {
        return;
      }
      // Theme changes must repaint even when the gateway is offline or slow.
      if (lastPaintedNight !== isWhiteboardNight(doc)) {
        render();
      }
      void pull();
    }, deps.pollIntervalMs ?? 2000);
    render();
    refs.dialog.focus({ preventScroll: true });
    syncEntry();
    await pull(true);
    return !disposed && sessionKey === k && isOpen();
  }
  function close(): void {
    if (!isOpen() && !stopPoll && refs.scrim.hidden) {
      return;
    }
    cancelPreview();
    refs.closeMenus();
    detached.dock();
    windowDrag = null;
    spacePanning = false;
    refs.dialog.classList.remove("is-resizing", "is-panning", "is-space-pan");
    setArchiveOpen(false);
    commitEdit();
    refs.dialog.hidden = true;
    hideBackdrop();
    stopPoll?.();
    stopPoll = null;
    gesture = null;
    draft = null;
    syncEntry();
    if (entry && !entry.hidden) {
      entry.focus({ preventScroll: true });
    }
  }
  const toggle = (): Promise<boolean> | void => (isOpen() && !detached.current ? close() : open());

  function placeEntryInRail(rail: Element, button: HTMLButtonElement): void {
    const domWatch = (
      win.Pinkie as { domWatch?: { placeInRail?: (r: Element, el: Element) => unknown } } | null
    )?.domWatch;
    if (typeof domWatch?.placeInRail === "function") {
      domWatch.placeInRail(rail, button);
      return;
    }
    insertRankedWorkspaceRailEntry(rail, button);
  }

  function syncEntry(): void {
    if (disposed || !doc.body) {
      return;
    }
    const k = currentKey();
    const show = allowed(k);
    const rail = host === "gateway" ? doc.querySelector(WORKSPACE_RAIL_SELECTOR) : null;
    if (show && !entry) {
      entry = doc.createElement("button");
      entry.type = "button";
      entry.className = "pk-whiteboard-entry";
      if (host === "gateway") {
        entry.id = WHITEBOARD_ENTRY_ID;
      }
      entry.title = "打开这个会话的白板";
      entry.setAttribute("aria-haspopup", "dialog");
      entry.innerHTML = host === "gateway" ? RAIL_ENTRY_MARKUP : ENTRY_ICON;
      entry.addEventListener("click", toggle);
    }
    if (entry) {
      if (show) {
        if (host === "roundtable") {
          // Roundtable's top-right is the seat bar, so the entry joins the row above the composer.
          const row = doc.querySelector(".compose-context");
          entry.classList.toggle("is-inline", Boolean(row));
          entry.classList.remove("is-in-rail");
          const target = row ?? doc.body;
          if (entry.parentElement !== target) {
            target.append(entry);
          }
        } else if (rail) {
          entry.classList.toggle("is-in-rail", true);
          entry.classList.toggle("is-inline", false);
          if (entry.parentElement !== rail) {
            placeEntryInRail(rail, entry);
          }
        } else {
          entry.classList.remove("is-in-rail", "is-inline");
          if (entry.parentElement !== doc.body) {
            doc.body.append(entry);
          }
        }
        entry.hidden = false;
        const expanded = String(isOpen());
        if (entry.getAttribute("aria-expanded") !== expanded) {
          entry.setAttribute("aria-expanded", expanded);
        }
      } else {
        entry.hidden = true;
        entry.setAttribute("aria-expanded", "false");
        if (host === "gateway" && entry.classList.contains("is-in-rail")) {
          entry.remove();
        }
      }
    }
    if (!refs.scrim.hidden && !isOpen()) {
      // The host removed or hid the dialog without using the bridge.
      close();
    } else if (isOpen() && !detached.current && k !== sessionKey) {
      if (show) {
        void open();
      } else {
        close();
      }
    }
  }

  const stopRailSync =
    host === "gateway"
      ? onWorkspaceRailSync((targetDoc) => {
          if (targetDoc === doc) {
            syncEntry();
          }
        })
      : null;
  if (host === "gateway") {
    win.addEventListener("laolao:modechange", syncEntry, on);
    win.addEventListener("popstate", syncEntry, on);
  }

  if (doc.body) {
    syncEntry();
  } else {
    doc.addEventListener("DOMContentLoaded", syncEntry, { ...on, once: true });
  }

  function dispose(): void {
    disposed = true;
    stopRailSync?.();
    close();
    listeners.abort();
    win.clearTimeout(statusTimer);
    win.clearTimeout(pendingDeleteTimer);
    win.clearTimeout(pendingDeleteTabTimer);
    win.clearTimeout(viewSaveTimer);
    entry?.remove();
    entry = null;
    refs.dialog.remove();
    refs.scrim.remove();
  }

  return { open, close, toggle, isOpen, exportPng, allowed, syncEntry, dispose };
}
