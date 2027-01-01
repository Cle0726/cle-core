/**
 * K6 metre-outputs boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-outputs.js` (+ `.css`; T3 #23 / L35) -- the Metre
 * workbench page 「本会话文件」 listing every file this session wrote or edited.
 *
 * - Entry: a 「文件 N」 button in the workbench status bar (`wb.extraStatus`)
 *   that opens the page through `wb.openPage`, the same interface the 「PR」
 *   page uses.
 * - Rows: write/edit tool calls from the chat history merged by path with this
 *   session's artifact-library items (`pinkie.artifacts.list {sessionKey}`),
 *   fetched only when the page opens, on 「刷新」, and when a turn ends while
 *   the page is open. The derivation lives in `./metre-outputs.ts`.
 * - Clicking a row: images / PDF / Office files the library knows open in the
 *   library viewer, edited files open the workbench diff, anything else a
 *   pinned workbench tab.
 *
 * The workbench (`window.__pinkieWorkbench`) and the library viewer
 * (`window.PinkieArtifacts`) belong to other injections and are looked up on
 * every use. No timers and no observers: the status item is registered right
 * away, on DOMContentLoaded unless the document is already complete, and
 * again on the window events the injection already listened to. Styles live in
 * `ui/src/styles/metre-outputs.css` (imported from `ui/src/styles.css`).
 *
 * Inert when a legacy injection already owns `Pinkie.metreOutputs`; when this
 * boot publishes first the injection sees the slot taken
 * (`if (ns.metreOutputs) return;`) and stays inert itself.
 */
import {
  baseName,
  dirName,
  isTurnEnd,
  isViewerPath,
  mergeOutputRows,
  outputRowLabel,
  outputRowWhen,
  sessionOutputs,
  type ArtifactItem,
  type HistoryItem,
  type OutputRow,
  type TurnEventPayload,
} from "./metre-outputs.ts";

export const OUTPUTS_PAGE = "outputs";
const PAGE_TITLE = "本会话文件";
/** Owned by laolao-workbench.js (read only, never written here). */
const WORKBENCH_KEY = "__pinkieWorkbench";
/** Owned by the artifact-library injection (read only). */
const ARTIFACTS_KEY = "PinkieArtifacts";
/** metre-outputs.css hides 「文件 N」 together with the 「PR」 item, so it must come after it. */
const PR_STATUS_KEY = "pr";

export type StatusItemFactory = (tab?: unknown) => Node | null;

export interface OutputsWorkbench {
  state?: { visible?: boolean; active?: string };
  extraStatus?: Map<string, StatusItemFactory>;
  renderStatus?: () => void;
  refreshPage?: (id: string) => void;
  openPage?: (
    id: string,
    title: string,
    iconName: string,
    render: (box: HTMLElement) => void,
  ) => unknown;
  rpc?: (method: string, params: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>;
  rel?: (path: string) => string;
  diff?: (path: string) => unknown;
  open?: (path: string, options?: { pinned?: boolean }) => unknown;
  show?: () => unknown;
}

export interface MetreOutputsState {
  art: { key: string; items: ArtifactItem[] } | null;
  error: string;
  busy: boolean;
}

export type OutputsOpenResult = "viewer" | "diff" | "open" | "unavailable";

/** The frozen object published on `Pinkie.metreOutputs` (same shape as the injection's). */
export type PublishedMetreOutputs = Readonly<{
  sessionOutputs: typeof sessionOutputs;
  rowsNow: () => OutputRow[];
  open: () => Promise<boolean>;
  openRow: (row: OutputRow) => Promise<OutputsOpenResult>;
  render: (box: HTMLElement) => void;
  state: MetreOutputsState;
}>;

export interface MetreOutputsHandle {
  api: PublishedMetreOutputs;
  /** Registers the status item if the workbench is there (idempotent). */
  attach: () => void;
  load: () => Promise<void>;
  dispose: () => void;
}

type ChatPaneLike = Element & {
  state?: { sessionKey?: unknown; chatMessages?: unknown } | null;
};

type ListResult = { ok?: unknown; error?: unknown; items?: unknown } | null | undefined;

type OutputsTarget = Record<string, unknown> & {
  document?: Document;
  location?: { search?: string };
  addEventListener?: (type: string, listener: EventListener) => void;
  removeEventListener?: (type: string, listener: EventListener) => void;
};

/** Installs the 「本会话文件」 page. Returns it, or null (no document / already owned). */
export function installMetreOutputs(
  target: OutputsTarget = globalThis as unknown as OutputsTarget,
): MetreOutputsHandle | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  const existing = target.Pinkie as Record<string, unknown> | null | undefined;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  if (existing && existing.metreOutputs) {
    return null;
  }

  const root = doc.documentElement;
  const isMetre = (): boolean => root.getAttribute("data-laolao-mode") === "metre";
  const s: MetreOutputsState = { art: null, error: "", busy: false };
  let disposed = false;

  const wb = (): OutputsWorkbench | undefined =>
    target[WORKBENCH_KEY] as OutputsWorkbench | undefined;
  const pane = (): ChatPaneLike | null =>
    doc.querySelector<ChatPaneLike>("openclaw-chat-pane[active]") ??
    doc.querySelector<ChatPaneLike>("openclaw-chat-pane");
  const sessionNow = (): string => {
    const key = pane()?.state?.sessionKey;
    if (key) {
      return String(key);
    }
    return new URLSearchParams(target.location?.search ?? "").get("session") || "";
  };
  const historyNow = (): HistoryItem[] => {
    const history = pane()?.state?.chatMessages;
    return Array.isArray(history) ? (history as HistoryItem[]) : [];
  };
  const relOf = (path: string): string => {
    try {
      const bench = wb();
      return bench?.rel ? bench.rel(path) || path : path;
    } catch {
      return path;
    }
  };
  const rowsNow = (): OutputRow[] =>
    mergeOutputRows(
      sessionOutputs(historyNow()),
      s.art && s.art.key === sessionNow() ? s.art.items : [],
      relOf,
    );

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };
  const btn = (label: string, run: () => void, cls = "pk-mout__btn"): HTMLButtonElement => {
    const button = el("button", cls, label);
    button.type = "button";
    button.addEventListener("click", run);
    return button;
  };

  const pageOpen = (): boolean => wb()?.state?.active === `page:${OUTPUTS_PAGE}`;
  const repaint = (): void => {
    const bench = wb();
    bench?.renderStatus?.();
    if (pageOpen()) {
      bench?.refreshPage?.(OUTPUTS_PAGE);
    }
  };

  // A stale failure must not replace a newer list or clear its loading indicator.
  let revision = 0;
  function invalidate() {
    revision++;
    s.busy = false;
    s.art = null;
    s.error = "";
  }
  async function load(): Promise<void> {
    const bench = wb();
    const key = sessionNow();
    if (disposed || !bench?.rpc || !key || !isMetre()) {
      return;
    }
    const ticket = ++revision;
    const current = () => ticket === revision && !disposed && isMetre() && sessionNow() === key;
    s.busy = true;
    s.error = "";
    bench.refreshPage?.(OUTPUTS_PAGE);
    try {
      const result = (await bench.rpc(
        "pinkie.artifacts.list",
        { sessionKey: key, mode: "all", limit: 200 },
        15000,
      )) as ListResult;
      if (result?.ok === false) {
        throw new Error(String(result.error || "没有成功"));
      }
      if (current()) {
        s.art = {
          key,
          items: Array.isArray(result?.items) ? (result.items as ArtifactItem[]) : [],
        };
      }
    } catch (error) {
      if (!current()) {
        return;
      }
      const message = (error as { message?: unknown } | null)?.message;
      s.error = String(message || error);
    } finally {
      if (ticket === revision) {
        s.busy = false;
      }
    }
    if (!current()) {
      return;
    }
    bench.refreshPage?.(OUTPUTS_PAGE);
    bench.renderStatus?.();
  }

  async function openRow(row: OutputRow): Promise<OutputsOpenResult> {
    const bench = wb();
    if (!bench) {
      return "unavailable";
    }
    const viewer = (target[ARTIFACTS_KEY] as { openViewer?: unknown } | undefined)?.openViewer;
    const id = row.artifact?.id;
    if (id && isViewerPath(row.path) && typeof viewer === "function") {
      (viewer as (artifactId: unknown) => void)(id);
      return "viewer";
    }
    const path = relOf(row.path);
    if (row.edits && typeof bench.diff === "function") {
      await bench.diff(path);
      return "diff";
    }
    await bench.open?.(path, { pinned: true });
    return "open";
  }

  const metaText = (rows: OutputRow[]): string => {
    if (s.busy) {
      return "正在看作品库…";
    }
    return rows.length ? `${rows.length} 个文件` : "";
  };

  function render(box: HTMLElement): void {
    if (disposed || !isMetre()) {
      return;
    }
    const page = el("div", "pk-wb-page pk-mout");
    page.append(el("h1", "pk-wb-page__title", PAGE_TITLE));
    const rows = rowsNow();
    const bar = el("div", "pk-mout__bar");
    bar.append(btn("刷新", () => void load()));
    bar.append(el("span", "pk-mout__meta", metaText(rows)));
    page.append(bar);
    if (s.error) {
      page.append(
        el(
          "p",
          "pk-mout__msg pk-mout__msg--error",
          `作品库没取到，下面只列聊天里改过的文件：${s.error}`,
        ),
      );
    }
    if (!rows.length) {
      page.append(el("p", "pk-mout__msg", "暂无文件"));
      box.append(page);
      return;
    }
    const list = el("ul", "pk-mout__list");
    list.setAttribute("aria-label", "本会话产出的文件");
    for (const row of rows) {
      const li = el("li", "pk-mout__row");
      li.dataset.path = row.path;
      const name = btn(baseName(row.path), () => void openRow(row), "pk-mout__name");
      name.title = row.path;
      name.setAttribute("aria-label", outputRowLabel(row));
      li.append(
        name,
        el("span", "pk-mout__dir", dirName(relOf(row.path))),
        el("span", "pk-mout__when", outputRowWhen(row)),
      );
      list.append(li);
    }
    page.append(list);
    box.append(page);
  }

  async function open(): Promise<boolean> {
    const bench = wb();
    if (!isMetre() || !bench?.openPage) {
      return false;
    }
    if (
      bench.state &&
      !bench.state.visible &&
      typeof bench.show === "function" &&
      !(await bench.show())
    ) {
      return false;
    }
    await bench.openPage(OUTPUTS_PAGE, PAGE_TITLE, "files", render);
    await load();
    return true;
  }

  // Status-bar entry, Metre only; the workbench calls this on every status repaint.
  function statusItem(): HTMLElement | null {
    if (!isMetre()) {
      return null;
    }
    const count = rowsNow().length;
    const button = el("button", "pk-wb-status__item pk-mout__status");
    button.type = "button";
    button.title = "本会话产出的文件";
    const icon = el("i", "codicon codicon-files");
    icon.setAttribute("aria-hidden", "true");
    button.append(icon, el("span", "", count ? `文件 ${count}` : "文件"));
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      void open();
    });
    return button;
  }

  function attach(): void {
    const bench = wb();
    const items = bench?.extraStatus;
    if (disposed || !items || typeof items.has !== "function") {
      return;
    }
    if (!items.has(OUTPUTS_PAGE)) {
      items.set(OUTPUTS_PAGE, statusItem);
      bench.renderStatus?.();
      return;
    }
    // The injection relied on loading after laolao-metre-pr.js; the native boot
    // may register first, so move 「文件 N」 behind 「PR」 once that appears.
    if (items.get(OUTPUTS_PAGE) === statusItem && items.has(PR_STATUS_KEY)) {
      const keys = [...items.keys()];
      if (keys.indexOf(OUTPUTS_PAGE) < keys.indexOf(PR_STATUS_KEY)) {
        items.delete(OUTPUTS_PAGE);
        items.set(OUTPUTS_PAGE, statusItem);
        bench.renderStatus?.();
      }
    }
  }

  // A turn of this session ended: the count and the list follow; with the page
  // open the library is fetched again. Other sessions' (child sessions') events don't count.
  const onGatewayEvent: EventListener = (event) => {
    attach();
    const detail = (event as CustomEvent<{ event?: unknown; payload?: TurnEventPayload | null }>)
      .detail;
    if (!isMetre() || !isTurnEnd(detail?.event, detail?.payload, sessionNow())) {
      return;
    }
    if (pageOpen()) {
      void load();
    } else {
      repaint();
    }
  };
  // The contribution is absent on both sides of a non-Metre mode switch.
  // Repainting it would rebuild and synchronously size even a hidden workbench.
  let wasMetre = isMetre();
  const onSessionSelected: EventListener = () => {
    attach();
    invalidate();
    if (pageOpen() && isMetre()) {
      void load();
    } else if (isMetre() || wasMetre || pageOpen()) {
      repaint();
    }
  };
  const onModeChange: EventListener = () => {
    attach();
    const metre = isMetre();
    if (!metre) {
      invalidate();
    }
    if (metre || wasMetre || pageOpen()) {
      repaint();
    }
    wasMetre = metre;
  };
  const onReady: EventListener = () => attach();

  const listeners: Array<[string, EventListener]> = [];
  const listen = (type: string, listener: EventListener): void => {
    target.addEventListener?.(type, listener);
    listeners.push([type, listener]);
  };

  const api: PublishedMetreOutputs = Object.freeze({
    sessionOutputs,
    rowsNow,
    open,
    openRow,
    render,
    state: s,
  });
  const pinkie = existing ?? {};
  if (pinkie !== existing) {
    target.Pinkie = pinkie;
  }
  Object.defineProperty(pinkie, "metreOutputs", {
    value: api,
    enumerable: true,
    configurable: true,
    writable: false,
  });

  listen("pinkie:gateway-event", onGatewayEvent);
  listen("pinkie:session-selected", onSessionSelected);
  listen("laolao:modechange", onModeChange);
  listen("laolao:splash-cleared", onReady);
  // Module scripts run while readyState is "interactive", before DOMContentLoaded;
  // only a "complete" document has nothing left to wait for (attach() above covers it).
  attach();
  if (!wb()?.extraStatus && doc.readyState !== "complete") {
    doc.addEventListener("DOMContentLoaded", onReady, { once: true });
  }

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    for (const [type, listener] of listeners) {
      target.removeEventListener?.(type, listener);
    }
    listeners.length = 0;
    doc.removeEventListener("DOMContentLoaded", onReady);
    const bench = wb();
    if (bench?.extraStatus?.get(OUTPUTS_PAGE) === statusItem) {
      bench.extraStatus.delete(OUTPUTS_PAGE);
      bench.renderStatus?.();
    }
    const current = target.Pinkie as Record<string, unknown> | undefined;
    if (current && current.metreOutputs === api) {
      delete current.metreOutputs;
    }
  };

  return { api, attach, load, dispose };
}
