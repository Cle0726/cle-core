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
  createWhiteboardDom,
  exportWhiteboardPng,
  getWhiteboardPalette,
  isWhiteboardNight,
  renderWhiteboardScene,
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
  | { type: "ink"; points: Point[] }
  | { type: "box"; x0: number; y0: number; x1: number; y1: number }
  | {
      type: "move" | "resize";
      id: string;
      sx: number;
      sy: number;
      orig: WhiteboardItem;
      moved: boolean;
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
  const refs: WhiteboardDomRefs = createWhiteboardDom(doc, {
    onTool: (id) => setTool(id as Parameters<typeof describeWhiteboardHint>[0]),
    onColor: (id) => {
      activeColor = id;
      const it = items.get(selected);
      if (it?.kind === "note") {
        it.color = id;
        save(it.id);
      }
      for (const [colorId, btn] of refs.colorButtons) {
        btn.setAttribute("aria-pressed", String(colorId === id));
      }
      render();
    },
    onFit: () => fit(),
    onZoom: (direction) =>
      zoomCentre(direction === "reset" ? 1 / view.z : direction === "in" ? 1.25 : 1 / 1.25),
    onDelete: () => {
      if (selected) {
        removeItem(selected);
      }
    },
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
  let key = "";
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
    renderWhiteboardScene(doc, refs, { items, selected, view, draft, linkFrom });
    refs.empty.hidden = !loaded || items.size > 0;
    refs.dialog.dataset.tool = activeTool;
    const item = items.get(selected);
    for (const [toolId, btn] of refs.toolButtons) {
      btn.setAttribute("aria-pressed", String(toolId === activeTool));
    }
    for (const [colorId, btn] of refs.colorButtons) {
      btn.disabled = Boolean(item && item.kind !== "note");
      btn.setAttribute(
        "aria-pressed",
        String(colorId === (item?.kind === "note" ? item.color : activeColor)),
      );
    }
    lastPaintedNight = isWhiteboardNight(doc);
    refs.delBtn.disabled = !item;
    refs.zoomLabel.textContent = `${Math.round(view.z * 100)}%`;
  }
  function setTool(id: Parameters<typeof describeWhiteboardHint>[0]): void {
    activeTool = id;
    linkFrom = "";
    for (const [toolId, btn] of refs.toolButtons) {
      btn.setAttribute("aria-pressed", String(toolId === id));
    }
    say(hint());
    render();
  }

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
  function add<T extends WhiteboardItem>(item: T): T {
    items.set(item.id, item);
    selected = item.id;
    save(item.id);
    render();
    return item;
  }
  function removeItem(id: string): void {
    if (!items.delete(id)) {
      return;
    }
    gone.add(id);
    for (const l of items.values()) {
      if (l.kind === "link" && (l.from === id || l.to === id)) {
        items.delete(l.id);
      }
    }
    selected = selected === id ? "" : selected;
    queue(() => {
      const baseRev = lastRev.get(id) ?? 0;
      return baseRev ? [{ op: "del", id, baseRev }] : [];
    }, id);
    render();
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
  function saveView(): void {
    try {
      win.localStorage.setItem(viewKey(key), JSON.stringify(view));
    } catch {
      // Storage blocked or full: the view just won't survive a reload.
    }
  }
  const stage = (): DOMRect => refs.svg.getBoundingClientRect();
  function zoomAt(factor: number, cx: number, cy: number): void {
    commitEdit();
    const { x, y, z } = view;
    if ((factor > 1 && z >= WHITEBOARD_MAX_ZOOM) || (factor < 1 && z <= WHITEBOARD_MIN_ZOOM)) {
      return;
    }
    const nz = clampWhiteboardZoom(z * factor);
    view = { x: cx - (cx - x) * (nz / z), y: cy - (cy - y) * (nz / z), z: nz };
    saveView();
    render();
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
    const box = it && sized(it);
    if (!box) {
      return;
    }
    const ta = refs.editor;
    const isNote = box.kind === "note";
    const { x, y, z } = view;
    ta.value = (box.kind === "note" ? box.text : box.label) || "";
    ta.dataset.id = box.id;
    ta.maxLength = isNote ? 2000 : 200;
    ta.placeholder = isNote ? "写点什么" : "分组名字";
    ta.setAttribute("aria-label", isNote ? "便签内容" : "分组名字");
    // Constrain only the temporary editor. Moving the item would change its saved coordinates.
    const rect = stage();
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
      it.text = ta.value.slice(0, 2000);
      save(it.id);
    } else if (it?.kind === "box" && !cancel && ta.value !== it.label) {
      it.label = ta.value.slice(0, 200);
      save(it.id);
    }
    render();
    refs.dialog.focus({ preventScroll: true });
  }

  // ---------- pointer / wheel / keys ----------
  const newNote = ([wx, wy]: Point) =>
    add({
      id: generateWhiteboardId("note", idSource),
      kind: "note",
      rev: 0,
      x: roundToTenth(wx - 80),
      y: roundToTenth(wy - 60),
      w: 160,
      h: 120,
      text: "",
      color: activeColor,
    });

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
    press = { t, x: ev.clientX, y: ev.clientY, id: item?.id ?? "" };
    if (
      activeTool === "select" &&
      ev.button === 0 &&
      !handle &&
      last?.id === press.id &&
      t - last.t < 450 &&
      Math.hypot(ev.clientX - last.x, ev.clientY - last.y) < 8
    ) {
      press = null;
      gesture = null;
      openEditor(item ?? newNote(world));
      return;
    }
    refs.svg.setPointerCapture?.(ev.pointerId);
    const base = { sx: ev.clientX, sy: ev.clientY, moved: false };
    gesture = null;
    if (ev.button === 1 || (activeTool === "select" && !item && !handle)) {
      if (activeTool === "select") {
        selected = "";
      }
      gesture = { type: "pan", sx: ev.clientX, sy: ev.clientY, vx: view.x, vy: view.y };
    } else if (activeTool === "ink" || (ev.pointerType === "pen" && !item && !handle)) {
      gesture = { type: "ink", points: [[roundToTenth(world[0]), roundToTenth(world[1])]] };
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
        say("连线取消了");
      } else if (!linkFrom) {
        linkFrom = item.id;
        say("再点要连到的那个");
      } else if (linkFrom !== item.id) {
        add({
          id: generateWhiteboardId("link", idSource),
          kind: "link",
          rev: 0,
          from: linkFrom,
          to: item.id,
          label: "",
        });
        linkFrom = "";
        say("连上了");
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
      draft = { kind: "ink", color: getWhiteboardPalette(doc).ink, points: gesture.points };
    } else if (gesture?.type === "box") {
      draft = {
        kind: "box",
        x: Math.min(gesture.x0, gesture.x1),
        y: Math.min(gesture.y0, gesture.y1),
        w: Math.abs(gesture.x1 - gesture.x0),
        h: Math.abs(gesture.y1 - gesture.y0),
      };
    } else {
      draft = null;
    }
    render();
  }
  function move(ev: PointerEvent): void {
    const g = gesture;
    if (g?.type === "pan") {
      view = { ...view, x: g.vx + ev.clientX - g.sx, y: g.vy + ev.clientY - g.sy };
    } else if (g?.type === "ink") {
      const [x, y] = toWorld(ev);
      const [lx, ly] = g.points[g.points.length - 1];
      if (Math.hypot(x - lx, y - ly) * view.z < 2) {
        return;
      }
      g.points.push([roundToTenth(x), roundToTenth(y)]);
    } else if (g?.type === "box") {
      [g.x1, g.y1] = toWorld(ev);
      draft = {
        kind: "box",
        x: Math.min(g.x0, g.x1),
        y: Math.min(g.y0, g.y1),
        w: Math.abs(g.x1 - g.x0),
        h: Math.abs(g.y1 - g.y0),
      };
    } else if (g) {
      const it = items.get(g.id);
      g.moved ||= Math.hypot(ev.clientX - g.sx, ev.clientY - g.sy) > 2;
      if (!it || !g.moved) {
        return;
      }
      const dx = (ev.clientX - g.sx) / view.z;
      const dy = (ev.clientY - g.sy) / view.z;
      const box = sized(it);
      const orig = sized(g.orig);
      if (it.kind === "ink" && g.orig.kind === "ink") {
        it.points = g.orig.points.map(
          ([x, y]): Point => [roundToTenth(x + dx), roundToTenth(y + dy)],
        );
      } else if (box && orig && g.type === "resize") {
        box.w = roundToTenth(Math.max(48, orig.w + dx));
        box.h = roundToTenth(Math.max(32, orig.h + dy));
      } else if (box && orig) {
        box.x = roundToTenth(orig.x + dx);
        box.y = roundToTenth(orig.y + dy);
      }
    } else {
      return;
    }
    render();
  }
  function up(): void {
    const g = gesture;
    gesture = null;
    draft = null;
    if (g?.type === "pan") {
      saveView();
    } else if (g?.type === "ink" && g.points.length >= 2) {
      const step = Math.ceil(g.points.length / MAX_INK_POINTS);
      const points = g.points.filter((point, i) => i % step === 0 || i === g.points.length - 1);
      add({ id: generateWhiteboardId("ink", idSource), kind: "ink", rev: 0, points, width: 2 });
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
      const it = add({
        id: generateWhiteboardId("box", idSource),
        kind: "box",
        rev: 0,
        x: roundToTenth(x),
        y: roundToTenth(y),
        w: roundToTenth(w),
        h: roundToTenth(h),
        label: "",
      });
      setTool("select");
      openEditor(it);
    } else if (g && g.type !== "ink" && g.moved) {
      save(g.id);
    }
    render();
  }
  function wheel(ev: WheelEvent): void {
    ev.preventDefault();
    if (ev.ctrlKey || ev.metaKey) {
      zoomAt(Math.exp(-ev.deltaY / 300), ev.clientX - stage().left, ev.clientY - stage().top);
      return;
    }
    commitEdit();
    view = { ...view, x: view.x - ev.deltaX, y: view.y - ev.deltaY };
    saveView();
    render();
  }
  function keydown(ev: KeyboardEvent): void {
    if (ev.target === refs.editor || ev.altKey) {
      return;
    }
    const tool = ev.ctrlKey || ev.metaKey ? undefined : TOOL_KEYS.get(ev.key.toLowerCase());
    if (ev.key === "Escape") {
      ev.preventDefault();
      if (selected) {
        selected = "";
        render();
      } else {
        close();
      }
    } else if ((ev.key === "Delete" || ev.key === "Backspace") && selected) {
      ev.preventDefault();
      removeItem(selected);
    } else if (!ev.ctrlKey && !ev.metaKey && (ev.key === "+" || ev.key === "=" || ev.key === "-")) {
      zoomCentre(ev.key === "-" ? 1 / 1.25 : 1.25);
    } else if (!ev.ctrlKey && !ev.metaKey && ev.key === "0") {
      fit();
    } else if (tool) {
      setTool(tool);
    }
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
      const isBox = items.get(refs.editor.dataset.id ?? "")?.kind === "box";
      if (ev.key === "Escape" || (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey || isBox))) {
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
      const blob = await exportWhiteboardPng(doc, win, items, now);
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
    if (k !== key) {
      key = k;
      for (const store of [items, gone, lastRev, pending, generation]) {
        store.clear();
      }
      rev = 0;
      loaded = false;
      selected = "";
      linkFrom = "";
      press = null;
      view = loadView(k);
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
    return !disposed && key === k && isOpen();
  }
  function close(): void {
    if (!isOpen() && !stopPoll && refs.scrim.hidden) {
      return;
    }
    windowDrag = null;
    refs.dialog.classList.remove("is-resizing");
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
    } else if (isOpen() && k !== key) {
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
    entry?.remove();
    entry = null;
    refs.dialog.remove();
    refs.scrim.remove();
  }

  return { open, close, toggle, isOpen, exportPng, allowed, syncEntry, dispose };
}
