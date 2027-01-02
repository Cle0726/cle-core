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
  layoutWhiteboardMarkdown,
  prepareMarkdownImportNotes,
  type MdMatchPoint,
} from "./whiteboard-markdown.ts";
import {
  createWhiteboardDom,
  exportWhiteboardPng,
  getWhiteboardPalette,
  isWhiteboardNight,
  renderWhiteboardDraftOnly,
  renderWhiteboardScene,
  renderWhiteboardViewTransform,
  resolveWhiteboardInkPreviewColor,
  styledMeasurer,
  type WhiteboardDomRefs,
  type WhiteboardDraft,
} from "./whiteboard-render.ts";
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
  | { type: "box"; x0: number; y0: number; x1: number; y1: number }
  | {
      type: "move" | "resize";
      id: string;
      sx: number;
      sy: number;
      orig: WhiteboardItem;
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
const SERVER_FIELDS = new Set(["rev", "by", "updatedAt", "deleted"]);
// Single-key tool shortcuts, matching the legacy toolbar.
const TOOL_KEYS = new Map<string, Parameters<typeof describeWhiteboardHint>[0]>([
  ["v", "select"],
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
      const it = items.get(selected);
      if (it?.kind === "ink") {
        const before = structuredClone(it);
        const nextColor = it.color === id ? "ink" : id;
        it.color = nextColor;
        activeInkColor = nextColor;
        save(it.id);
        pushItemChangeHistory(before, structuredClone(it));
      } else if (activeTool === "ink" && !it) {
        activeInkColor = activeInkColor === id ? "ink" : id;
      } else {
        activeColor = id;
        if (it?.kind === "note") {
          const before = structuredClone(it);
          it.color = id;
          save(it.id);
          pushItemChangeHistory(before, structuredClone(it));
        }
      }
      render();
    },
    onInkWidth: (w) => {
      activeInkWidth = w;
      const it = items.get(selected);
      if (it?.kind === "ink" && it.width !== w) {
        const before = structuredClone(it);
        it.width = w;
        save(it.id);
        pushItemChangeHistory(before, structuredClone(it));
      }
      render();
    },
    onUndo: () => performUndo(),
    onRedo: () => performRedo(),
    onAddTab: () => void createDraftPage(),
    onFit: () => fit(),
    onZoom: (direction) =>
      zoomCentre(direction === "reset" ? 1 / view.z : direction === "in" ? 1.25 : 1 / 1.25),
    onDelete: () => {
      if (selected) {
        removeItem(selected);
      }
    },
    onImportMd: () => refs.importMdInput.click(),
    onArchives: () => toggleArchivePanel(),
    onExport: () => {
      void exportPng();
    },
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
  let selected = "";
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
  let clipboardItem: WhiteboardItem | null = null;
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
    refs.windowSizeBtn.setAttribute("aria-pressed", String(windowFloating));
  }

  // Keep the desktop shell controls and the full topbar clear of the dialog.
  // Match the original injection's visible, near-top bounds and spacing.
  function place(): void {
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
      if (alive && !disposed && !doc.hidden) {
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
    const sessionKey = pane?.state?.sessionKey;
    return typeof sessionKey === "string" && sessionKey
      ? sessionKey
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
    const item = items.get(selected);
    for (const [toolId, btn] of refs.toolButtons) {
      btn.setAttribute("aria-pressed", String(toolId === activeTool));
    }
    const showInkControls = activeTool === "ink" || item?.kind === "ink";
    refs.inkWidthBox.hidden = !showInkControls;
    const currentInkWidth = item?.kind === "ink" ? (item.width ?? 2) : activeInkWidth;
    for (const [w, btn] of refs.inkWidthButtons) {
      btn.setAttribute("aria-pressed", String(w === currentInkWidth));
    }
    const activeSwatch =
      item?.kind === "note"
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
    refs.delBtn.disabled = !item;
    refs.zoomLabel.textContent = `${Math.round(view.z * 100)}%`;
    if (archiveOpen) {
      refs.archiveExportJsonBtn.disabled = archiveBusy || items.size === 0;
    }
  }
  function setTool(id: Parameters<typeof describeWhiteboardHint>[0]): void {
    activeTool = id;
    linkFrom = "";
    draft = null;
    for (const [toolId, btn] of refs.toolButtons) {
      btn.setAttribute("aria-pressed", String(toolId === id));
    }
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

  function applyLocalPut(snapshot: WhiteboardItem): void {
    const clone = structuredClone(snapshot);
    gone.delete(clone.id);
    items.set(clone.id, clone);
    selected = clone.id;
    save(clone.id);
    render();
  }

  function applyLocalDelete(id: string): void {
    if (!items.delete(id)) {
      return;
    }
    gone.add(id);
    for (const l of items.values()) {
      if (l.kind === "link" && (l.from === id || l.to === id)) {
        items.delete(l.id);
      }
    }
    if (selected === id) {
      selected = "";
    }
    queue(() => {
      const baseRev = lastRev.get(id) ?? 0;
      return baseRev ? [{ op: "del", id, baseRev }] : [];
    }, id);
    render();
  }

  function pushItemChangeHistory(before: WhiteboardItem, after: WhiteboardItem): void {
    const b = structuredClone(before);
    const a = structuredClone(after);
    pushHistory({
      undo: () => applyLocalPut(b),
      redo: () => applyLocalPut(a),
    });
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

  function duplicateItem(source: WhiteboardItem, offset = 24): WhiteboardItem | null {
    const clone = structuredClone(source);
    if (clone.kind === "link") {
      return null;
    }
    clone.id = generateWhiteboardId(clone.kind, idSource);
    clone.rev = 0;
    clone.by = "user";
    if (clone.kind === "ink") {
      clone.points = clone.points.map(
        ([px, py]): Point => [roundToTenth(px + offset), roundToTenth(py + offset)],
      );
    } else {
      clone.x = roundToTenth(clone.x + offset);
      clone.y = roundToTenth(clone.y + offset);
    }
    return add(clone, true);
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
    let addedCount = 0;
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
          const created = add({
            id: generateWhiteboardId("n", idSource),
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
          selected = created.id;
          cursorX += cardW + 36;
          addedCount += 1;
          lastName = file.name;
        }
      } catch (error) {
        say(`读取 ${file.name} 失败：${errorText(error)}`);
      }
    }
    if (addedCount > 0) {
      if (wasEmpty) {
        fit();
      } else {
        render();
      }
      say(
        addedCount === 1
          ? `已放入「${lastName}」，标题和粗体关键字已高亮，可在上方搜索关键字`
          : `已放入 ${addedCount} 张 MD 文档卡片`,
      );
    }
  }

  refs.keywordInput.addEventListener(
    "input",
    () => {
      keyword = refs.keywordInput.value;
      keywordMatchIndex = -1;
      render();
    },
    on,
  );
  refs.keywordInput.addEventListener(
    "keydown",
    (ev) => {
      ev.stopPropagation();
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
          refs.keywordInput.blur();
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
          if (ev.detail >= 2) {
            ev.preventDefault();
            ev.stopPropagation();
            renamingTabId = page.id;
            renderTabs();
            return;
          }
          if (page.id !== activePageId) {
            void switchToPage(page);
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

  async function refreshPages(): Promise<void> {
    if (host !== "gateway" || !sessionKey) {
      return;
    }
    try {
      const r = await rpc("pinkie.whiteboard.pages.list", { key: sessionKey });
      if (Array.isArray(r.pages) && r.pages.length > 0) {
        pages = r.pages as WhiteboardPageMeta[];
        if (!pages.some((p) => p.id === activePageId)) {
          const main = pages[0];
          activePageId = main.id;
          key = main.key;
        }
        renderTabs();
      }
    } catch {
      // Keep default main tab when backend does not support pages yet.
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
    selected = "";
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
    for (const entry of archiveEntries) {
      const card = doc.createElement("div");
      card.className = "pk-whiteboard__archive-item";
      card.dataset.archiveId = entry.id;

      const top = doc.createElement("div");
      top.className = "pk-whiteboard__archive-top";
      if (renamingArchiveId === entry.id) {
        const input = doc.createElement("input");
        input.type = "text";
        input.className = "pk-whiteboard__archives-input pk-whiteboard__archive-rename";
        input.maxLength = 80;
        input.value = entry.title;
        input.setAttribute("aria-label", "修改存档名称");
        const confirmRename = () => {
          const nextTitle = input.value.trim();
          renamingArchiveId = "";
          if (!nextTitle || nextTitle === entry.title) {
            renderArchiveList();
            return;
          }
          void renameArchive(entry.id, nextTitle);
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
        titleEl.textContent = entry.title;
        titleEl.title = entry.title;
        top.append(titleEl);
        if (entry.autoBackup) {
          const badge = doc.createElement("span");
          badge.className = "pk-whiteboard__archive-badge is-backup";
          badge.textContent = "自动备份";
          top.append(badge);
        } else if (entry.sourceKey && entry.sourceKey === key) {
          const badge = doc.createElement("span");
          badge.className = "pk-whiteboard__archive-badge";
          badge.textContent = "当前会话";
          top.append(badge);
        }
      }

      const meta = doc.createElement("div");
      meta.className = "pk-whiteboard__archive-meta";
      meta.textContent = `${formatArchiveTime(entry.updatedAt || entry.createdAt)} · ${formatArchiveCounts(entry.counts)}`;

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
          void loadArchive(entry.id, "replace");
        }),
        mkBtn("追加", "把存档内容放到当前白板旁边，不覆盖现有内容", "", () => {
          void loadArchive(entry.id, "append");
        }),
        mkBtn("改名", "重命名这个存档", "", () => {
          renamingArchiveId = entry.id;
          renderArchiveList();
        }),
        mkBtn(
          pendingDeleteArchiveId === entry.id ? "确认删" : "删除",
          pendingDeleteArchiveId === entry.id ? "再点一次确认删除" : "删除这个存档",
          pendingDeleteArchiveId === entry.id ? "is-danger" : "",
          () => {
            if (pendingDeleteArchiveId === entry.id) {
              pendingDeleteArchiveId = "";
              win.clearTimeout(pendingDeleteTimer);
              void deleteArchive(entry.id);
            } else {
              pendingDeleteArchiveId = entry.id;
              win.clearTimeout(pendingDeleteTimer);
              pendingDeleteTimer = win.setTimeout(() => {
                if (pendingDeleteArchiveId === entry.id) {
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
      selected = "";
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
    const viewWin = win as Window & typeof globalThis;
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
    const action = reconcileWhiteboardItem(it, {
      existing: items.get(it.id),
      isGone: gone.has(it.id),
      keepLocal,
      selectedId: selected,
    });
    if (action.kind === "delete") {
      items.delete(it.id);
      selected = action.clearSelection ? "" : selected;
    } else if (action.kind !== "skip") {
      items.set(it.id, action.item);
    }
  }
  const busy = (id: string): boolean =>
    pending.has(id) ||
    (gesture !== null && "id" in gesture && gesture.id === id) ||
    editingId() === id;

  function queue(build: () => unknown[], id: string): void {
    const k = key;
    const gen = generation.get(id) ?? 0;
    pending.set(id, (pending.get(id) ?? 0) + 1);
    chain = chain.then(async () => {
      try {
        const ops = k === key && (generation.get(id) ?? 0) === gen ? build() : [];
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
        const n = (pending.get(id) ?? 1) - 1;
        if (n) {
          pending.set(id, n);
        } else {
          pending.delete(id);
        }
        render();
      }
    });
  }
  function save(id: string): void {
    queue(() => {
      const it = items.get(id);
      if (!it || gone.has(id)) {
        return [];
      }
      const item = Object.fromEntries(
        Object.entries(it).filter(([field]) => !SERVER_FIELDS.has(field)),
      );
      return [{ op: "put", baseRev: lastRev.get(id) ?? 0, item }];
    }, id);
  }
  function add<T extends WhiteboardItem>(item: T, recordHistory = false): T {
    items.set(item.id, item);
    selected = item.id;
    save(item.id);
    if (recordHistory) {
      const snap = structuredClone(item);
      pushHistory({
        undo: () => applyLocalDelete(snap.id),
        redo: () => applyLocalPut(snap),
      });
    }
    render();
    return item;
  }
  function removeItem(id: string, recordHistory = true): void {
    const existing = items.get(id);
    if (!existing) {
      return;
    }
    const removedLinks = [...items.values()]
      .filter((l) => l.kind === "link" && (l.from === id || l.to === id))
      .map((l) => structuredClone(l));
    const snap = structuredClone(existing);
    applyLocalDelete(id);
    if (recordHistory) {
      pushHistory({
        undo: () => {
          applyLocalPut(snap);
          for (const link of removedLinks) {
            applyLocalPut(link);
          }
        },
        redo: () => applyLocalDelete(snap.id),
      });
    }
  }
  async function pull(full = false): Promise<void> {
    const k = key;
    if (!k) {
      return;
    }
    try {
      const r = await rpc("pinkie.whiteboard.get", { key: k, since: full ? 0 : rev });
      if (k !== key) {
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
      let byPinkie = 0;
      for (const it of asItems(r.items)) {
        if (!full && busy(it.id)) {
          continue;
        }
        byPinkie += !full && loaded && it.by === "pinkie" ? 1 : 0;
        take(it);
      }
      const serverRev = typeof r.rev === "number" ? r.rev : 0;
      rev = full ? serverRev : Math.max(rev, serverRev);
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
    const persist = () => {
      try {
        win.localStorage.setItem(viewKey(key), JSON.stringify(view));
      } catch {
        // Storage blocked or full: the view just won't survive a reload.
      }
    };
    win.clearTimeout(viewSaveTimer);
    if (immediate) {
      persist();
      return;
    }
    viewSaveTimer = win.setTimeout(persist, 250);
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
  const toWorld = (ev: PointerEvent): Point => [
    (ev.clientX - stage().left - view.x) / view.z,
    (ev.clientY - stage().top - view.y) / view.z,
  ];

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
      const before = structuredClone(it);
      it.text = ta.value.slice(0, 20000);
      save(it.id);
      pushItemChangeHistory(before, structuredClone(it));
    } else if (
      (it?.kind === "box" || it?.kind === "link") &&
      !cancel &&
      ta.value !== (it.label ?? "")
    ) {
      const before = structuredClone(it);
      it.label = ta.value.slice(0, 200);
      save(it.id);
      pushItemChangeHistory(before, structuredClone(it));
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
    const before = structuredClone(note);
    const layout = layoutWhiteboardMarkdown(note.text, {
      x: 0,
      y: 0,
      w: note.w,
      h: 4800,
      measure: styledMeasurer(doc),
      unbounded: true,
    });
    note.h = roundToTenth(Math.max(120, Math.min(4800, layout.totalHeight + 12)));
    save(note.id);
    pushItemChangeHistory(before, structuredClone(note));
    render();
  }

  function down(ev: PointerEvent): void {
    if (ev.pointerType === "mouse" && ev.button !== 0 && ev.button !== 1) {
      return;
    }
    // Re-rendering swaps the pressed node, so focus and double-click are handled here, not natively.
    ev.preventDefault();
    commitEdit();
    refs.dialog.focus({ preventScroll: true });
    const world = toWorld(ev);
    const target = ev.target instanceof Element ? ev.target : null;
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
      openEditor(item ?? newNote(world));
      return;
    }
    refs.svg.setPointerCapture?.(ev.pointerId);
    const base = { sx: ev.clientX, sy: ev.clientY, moved: false };
    gesture = null;
    if (ev.button === 1 || spacePanning || (activeTool === "select" && !item && !handle)) {
      if (activeTool === "select" && !spacePanning) {
        selected = "";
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
      gesture = { type: "resize", id: handle.id, orig: structuredClone(handle), ...base };
    } else if (item) {
      selected = item.id;
      gesture =
        item.kind === "link"
          ? null
          : { type: "move", id: item.id, orig: structuredClone(item), ...base };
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
    if (gesture?.type === "box") {
      draft = {
        kind: "box",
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
  function scheduleMoveRender(): void {
    if (moveRafId) {
      return;
    }
    if (typeof win.requestAnimationFrame !== "function") {
      render();
      return;
    }
    moveRafId = win.requestAnimationFrame(() => {
      moveRafId = 0;
      render();
    });
  }
  function move(ev: PointerEvent): void {
    const g = gesture;
    if (!g) {
      if (activeTool === "link" && linkFrom) {
        const [wx, wy] = toWorld(ev);
        const target = ev.target instanceof Element ? ev.target : null;
        const hovered = items.get(target?.closest("[data-id]")?.getAttribute("data-id") ?? "");
        const toId =
          hovered && hovered.kind !== "link" && hovered.id !== linkFrom ? hovered.id : undefined;
        draft = { kind: "link", from: linkFrom, to: toId, tx: wx, ty: wy };
        renderWhiteboardDraftOnly(doc, refs, draft, items);
      }
      return;
    }
    if (g.type === "pan") {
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
        color: resolveWhiteboardInkPreviewColor(doc, g.color),
        width: g.width,
        straight: g.straight,
        points: g.points,
      };
      renderWhiteboardDraftOnly(doc, refs, draft, items);
      return;
    }
    if (g.type === "box") {
      [g.x1, g.y1] = toWorld(ev);
      draft = {
        kind: "box",
        x: Math.min(g.x0, g.x1),
        y: Math.min(g.y0, g.y1),
        w: Math.abs(g.x1 - g.x0),
        h: Math.abs(g.y1 - g.y0),
      };
      renderWhiteboardDraftOnly(doc, refs, draft, items);
      return;
    }
    const it = items.get(g.id);
    g.moved ||= Math.hypot(ev.clientX - g.sx, ev.clientY - g.sy) > 2;
    if (!it || !g.moved) {
      return;
    }
    const dx = (ev.clientX - g.sx) / view.z;
    const dy = (ev.clientY - g.sy) / view.z;
    const snap = (v: number): number => (ev.shiftKey ? Math.round(v / 12) * 12 : roundToTenth(v));
    const box = sized(it);
    const orig = sized(g.orig);
    if (it.kind === "ink" && g.orig.kind === "ink") {
      it.points = g.orig.points.map(
        ([x, y]): Point => [roundToTenth(x + dx), roundToTenth(y + dy)],
      );
    } else if (box && orig && g.type === "resize") {
      box.w = Math.max(48, snap(orig.w + dx));
      box.h = Math.max(32, snap(orig.h + dy));
    } else if (box && orig) {
      box.x = snap(orig.x + dx);
      box.y = snap(orig.y + dy);
    }
    scheduleMoveRender();
  }
  function up(): void {
    const g = gesture;
    gesture = null;
    if (moveRafId && typeof win.cancelAnimationFrame === "function") {
      win.cancelAnimationFrame(moveRafId);
      moveRafId = 0;
    }
    refs.dialog.classList.remove("is-panning");
    if (activeTool !== "link") {
      draft = null;
    }
    if (g?.type === "pan") {
      saveView(true);
      render();
      return;
    }
    if (g?.type === "ink" && g.points.length >= 2) {
      const step = Math.ceil(g.points.length / MAX_INK_POINTS);
      const points = g.points.filter((_point, i) => i % step === 0 || i === g.points.length - 1);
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
      selected = "";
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
    } else if (g && g.type !== "ink" && g.moved) {
      const current = items.get(g.id);
      if (current) {
        pushItemChangeHistory(g.orig, current);
      }
      save(g.id);
    }
    render();
  }
  function wheel(ev: WheelEvent): void {
    ev.preventDefault();
    if (ev.ctrlKey || ev.metaKey) {
      zoomAt(Math.exp(-ev.deltaY / 260), ev.clientX - stage().left, ev.clientY - stage().top, true);
      return;
    }
    commitEdit();
    view = { ...view, x: view.x - ev.deltaX, y: view.y - ev.deltaY };
    saveView(false);
    renderWhiteboardViewTransform(refs, view);
  }
  function keydown(ev: KeyboardEvent): void {
    const target = targetElement(ev.target);
    if (ev.target === refs.editor || ev.altKey) {
      return;
    }
    if (target?.closest("input, textarea, select")) {
      if (ev.key === "Escape" && archiveOpen) {
        ev.preventDefault();
        setArchiveOpen(false);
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
    if (mod && lower === "d") {
      const current = items.get(selected);
      if (current && current.kind !== "link") {
        ev.preventDefault();
        duplicateItem(current);
        say("已复制一份");
      }
      return;
    }
    if (mod && lower === "c") {
      const current = items.get(selected);
      if (current && current.kind !== "link") {
        clipboardItem = structuredClone(current);
      }
      return;
    }
    if (mod && lower === "v" && clipboardItem) {
      ev.preventDefault();
      const created = duplicateItem(clipboardItem);
      if (created) {
        clipboardItem = structuredClone(created);
        say("已粘贴");
      }
      return;
    }
    if (ev.code === "Space" && !ev.repeat) {
      ev.preventDefault();
      spacePanning = true;
      refs.dialog.classList.add("is-space-pan");
      return;
    }
    if (
      !mod &&
      selected &&
      (ev.key === "ArrowUp" ||
        ev.key === "ArrowDown" ||
        ev.key === "ArrowLeft" ||
        ev.key === "ArrowRight")
    ) {
      const it = items.get(selected);
      if (it && it.kind !== "link") {
        ev.preventDefault();
        const step = ev.shiftKey ? 20 : 4;
        const dx = ev.key === "ArrowLeft" ? -step : ev.key === "ArrowRight" ? step : 0;
        const dy = ev.key === "ArrowUp" ? -step : ev.key === "ArrowDown" ? step : 0;
        const before = structuredClone(it);
        if (it.kind === "ink") {
          it.points = it.points.map(
            ([px, py]): Point => [roundToTenth(px + dx), roundToTenth(py + dy)],
          );
        } else {
          it.x = roundToTenth(it.x + dx);
          it.y = roundToTenth(it.y + dy);
        }
        save(it.id);
        pushItemChangeHistory(before, structuredClone(it));
        render();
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
      } else if (selected) {
        selected = "";
        render();
      } else {
        close();
      }
    } else if ((ev.key === "Delete" || ev.key === "Backspace") && selected) {
      ev.preventDefault();
      removeItem(selected);
    } else if (!mod && (ev.key === "+" || ev.key === "=" || ev.key === "-")) {
      zoomCentre(ev.key === "-" ? 1 / 1.25 : 1.25);
    } else if (!mod && ev.key === "0") {
      fit();
    } else if (tool) {
      setTool(tool);
    }
  }
  function keyup(ev: KeyboardEvent): void {
    if (ev.code === "Space" && spacePanning) {
      spacePanning = false;
      refs.dialog.classList.remove("is-space-pan");
    }
  }
  function onPaste(ev: ClipboardEvent): void {
    if (!isOpen()) {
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
    if (ev.pointerType === "mouse" && ev.button !== 0) {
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
    if (ev.pointerType === "mouse" && ev.button !== 0) {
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
    const resized = windowDrag.mode === "resize";
    windowDrag = null;
    refs.dialog.classList.remove("is-resizing");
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
  // Toolbar buttons rendered by whiteboard-render.ts carry `data-action`.
  refs.dialog.addEventListener(
    "click",
    (ev) => {
      const action =
        ev.target instanceof Element
          ? ev.target.closest("[data-action]")?.getAttribute("data-action")
          : null;
      const actions: Record<string, () => void> = {
        close,
        fit,
        export: () => void exportPng(),
        "zoom-in": () => zoomCentre(1.25),
        "zoom-out": () => zoomCentre(1 / 1.25),
        "toggle-window-size": toggleWindowSize,
      };
      actions[action ?? ""]?.();
    },
    on,
  );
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
    if (k !== sessionKey) {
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
      selected = "";
      linkFrom = "";
      press = null;
      view = loadView(k);
      renderTabs();
      say("正在打开白板…");
    }
    loadWindowPreference();
    refs.dialog.hidden = false;
    place();
    if (!windowFloating) {
      showBackdrop();
    }
    stopPoll?.();
    stopPoll = schedule(() => {
      if (gesture || doc.hidden) {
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
    windowDrag = null;
    spacePanning = false;
    refs.dialog.classList.remove("is-resizing", "is-panning", "is-space-pan");
    if (moveRafId && typeof win.cancelAnimationFrame === "function") {
      win.cancelAnimationFrame(moveRafId);
      moveRafId = 0;
    }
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
  const toggle = (): Promise<boolean> | void => (isOpen() ? close() : open());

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
    } else if (isOpen() && k !== sessionKey) {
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
