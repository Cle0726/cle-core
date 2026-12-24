/**
 * Metre 侧栏工作区：会话状态筛选、会话快捷键导航与命令面板动作。
 *
 * 纯新增模块：DOM、窗口、计时器与定时刷新全部通过 deps 注入，
 * 模块加载时不做任何事，也不在顶层挂全局或启动轮询。
 */

export interface MetreFilter {
  readonly id: string;
  readonly label: string;
}

export const FILTERS: ReadonlyArray<MetreFilter> = Object.freeze([
  { id: "", label: "全部会话" },
  { id: "running", label: "在跑" },
  { id: "waiting", label: "等你回复" },
  { id: "unread", label: "未读" },
  { id: "error", label: "上一轮出错" },
]);

export const MARK: Readonly<Record<"running" | "waiting" | "error" | "unread", string>> =
  Object.freeze({
    running: ".pinkie-session-status--running",
    waiting: ".pinkie-session-status--waiting",
    error: ".pinkie-session-status--error",
    unread: ".pinkie-session-unread",
  });

export const ROW = "#laolao-session-manager .session-row-host";
const NATIVE_ROOT = ".laolao-session-manager[data-k6-sidebar-native]";
const NATIVE_MARK: Readonly<Record<keyof typeof MARK, string>> = Object.freeze({
  running:
    '[data-pinkie-session-status="running"], .session-row-host--running:not([data-pinkie-session-status]), [data-pinkie-run="running"]:not([data-pinkie-session-status])',
  waiting: '[data-pinkie-session-status="waiting"]',
  error: '[data-pinkie-session-status="error"]',
  unread: '[data-pinkie-run="unread"]',
});
export const LINK = "a.sidebar-recent-session__link";
export const LAYERS =
  '.slash-menu, [aria-modal="true"], [role="dialog"], .chat-reply-pill, .chat-side-result, .agent-chat__search-bar, .pk-wb-quick, .pk-mw-filter-menu, details[open] > .chat-controls__inline-select-menu';
export const EDITOR =
  ".monaco-editor, .monaco-diff-editor, .cm-editor, .pk-wb, .pk-wb-host, [data-workbench-editor]";
export const DOUBLE_ESC_MS = 500;

export const EMPTY_TEXT: Readonly<Record<string, string>> = Object.freeze({
  running: "暂无在跑",
  waiting: "暂无等你回复",
  unread: "暂无未读",
  error: "暂无出错",
});

export type PaletteSessionItem = Record<string, unknown>;

export interface CommandPaletteLike {
  open?: boolean;
  activeIndex?: number;
  sessionItems?: Array<PaletteItem | PaletteSessionItem>;
  searchSessions?: ((this: CommandPaletteLike, query: string) => unknown) & {
    pkMetreWorkspace?: boolean;
  };
  onNavigate?: ((route: string) => unknown) & { pkMetreWorkspace?: boolean };
}

export interface SessionToolsLike {
  openExport?: () => void;
}

export interface ActionContext {
  readonly doc: Document;
  readonly win: Window;
  readonly sessionTools: SessionToolsLike | null;
  readonly clickFirst: (selector: string) => boolean;
  readonly putDraft: (text: string) => boolean;
}

export interface MetreAction {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly target?: string;
  readonly available?: (ctx: ActionContext) => boolean;
  readonly run: (ctx: ActionContext) => boolean;
}

const MODEL =
  "details.chat-controls__model > summary, details.chat-controls__model-picker > summary";
const SPLIT = '[aria-label="分屏工作区：在右侧打开另一个模式"]';
const NEW = ".sidebar-new-session:not(.sidebar-new-session--worktree)";
const BOX = ".agent-chat__input textarea";

export const ACTIONS: ReadonlyArray<MetreAction> = Object.freeze([
  {
    id: "new-session",
    label: "新会话",
    icon: "plus",
    target: NEW,
    run: (ctx) => ctx.clickFirst(NEW),
  },
  {
    id: "model",
    label: "换模型",
    icon: "brain",
    target: MODEL,
    run: (ctx) => ctx.clickFirst(MODEL),
  },
  {
    id: "board",
    label: "打开总谱",
    icon: "barChart",
    target: ".pk-metre-nav--board",
    // 侧栏入口是切换；「打开总谱」只在尚未打开或正在收起时点击它。
    run: (ctx) =>
      Boolean(ctx.doc.querySelector("#pk-metre-board:not([hidden]):not(.is-leaving)")) ||
      ctx.clickFirst(".pk-metre-nav--board"),
  },
  {
    id: "workbench",
    label: "打开工作台（文件、终端）",
    icon: "folder",
    target: ".pk-wb-reopen",
    run: (ctx) => ctx.clickFirst(".pk-wb-reopen"),
  },
  {
    id: "split",
    label: "分屏：在右侧打开另一个模式",
    icon: "panelRightOpen",
    target: SPLIT,
    run: (ctx) => ctx.clickFirst(SPLIT),
  },
  {
    id: "export",
    label: "导出这段会话…",
    icon: "download",
    available: (ctx) => typeof ctx.sessionTools?.openExport === "function",
    run: (ctx) => {
      const tools = ctx.sessionTools;
      if (!tools || typeof tools.openExport !== "function") {
        return false;
      }
      tools.openExport();
      return true;
    },
  },
  {
    id: "filter",
    label: "会话筛选",
    icon: "search",
    target: ".pk-metre-nav--filter",
    run: (ctx) => ctx.clickFirst(".pk-metre-nav--filter"),
  },
  {
    id: "btw",
    label: "旁问一句（/btw，不进主线）",
    icon: "messageSquare",
    target: BOX,
    run: (ctx) => ctx.putDraft("/btw "),
  },
  {
    id: "goal",
    label: "设一个目标（/goal）",
    icon: "target",
    target: BOX,
    run: (ctx) => ctx.putDraft("/goal "),
  },
]);

const RECENT_KEY = "pinkie.metre.palette.recent.v1";
const NAV = "pinkie-mw:";

export interface PaletteItem {
  id: string;
  label: string;
  icon: string;
  category: string;
  action: string;
  description: string;
}

export interface MetreWorkspaceDeps {
  readonly doc: Document;
  readonly win: Window;
  readonly isMac?: boolean;
  readonly now?: () => number;
  readonly setTimeout?: (handler: () => void, timeout?: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeout?: (handle: ReturnType<typeof setTimeout>) => void;
  readonly getPalette?: () => CommandPaletteLike | null;
  readonly getKeymap?: () => unknown;
  readonly poll?: (refresh: () => void, interval: number) => () => void;
  readonly clickAction?: (node: HTMLElement) => void;
  readonly storage?: Pick<Storage, "getItem" | "setItem"> | null;
  readonly getSessionTools?: () => SessionToolsLike | null;
}

type TimerHandle = ReturnType<typeof setTimeout>;

export interface MetreWorkspace {
  readonly FILTERS: ReadonlyArray<MetreFilter>;
  readonly ACTIONS: ReadonlyArray<MetreAction>;
  readonly filter: string;
  setFilter(id: string): string;
  counts(): Record<string, number>;
  handleKey(event: KeyboardEvent): false | string;
  menuEscape(event: KeyboardEvent): boolean;
  ensure(): void;
  ensurePalette(): void;
  paletteItems(query: string): PaletteItem[];
  runAction(id: string): boolean;
  refresh(): void;
  attach(): void;
  detach(): void;
  destroy(): void;
}

// Track the current native filter writer so disposal cannot clear a successor's
// identical filter value. The public bridge also protects a legacy takeover.
const filterOwners = new WeakMap<Element, symbol>();

export function createMetreWorkspace(deps: MetreWorkspaceDeps): MetreWorkspace {
  const doc = deps.doc;
  const win = deps.win;
  const isMac =
    deps.isMac ?? /Mac|iPhone|iPad/i.test((win.navigator && win.navigator.platform) || "");
  const now = deps.now ?? (() => Date.now());
  const schedule = deps.setTimeout ?? ((handler, timeout) => setTimeout(handler, timeout));
  const cancel = deps.clearTimeout ?? ((handle) => clearTimeout(handle));
  const storage = deps.storage !== undefined ? deps.storage : win.localStorage;
  const getPalette =
    deps.getPalette ??
    (() => doc.querySelector("openclaw-command-palette") as CommandPaletteLike | null);
  const poll = deps.poll ?? (() => () => {});
  const clickAction = deps.clickAction ?? ((node: HTMLElement) => node.click());
  const getSessionTools = deps.getSessionTools ?? (() => null);

  const root = doc.documentElement;
  const isMetre = (): boolean => root.getAttribute("data-laolao-mode") === "metre";

  const ownerToken = Symbol("metreWorkspaceFilter");
  let ownedButton: HTMLElement | null = null;
  let ownedEmpty: HTMLElement | null = null;
  let filter = "";
  let lastEsc = 0;
  let menu: HTMLElement | null = null;
  let pollCancel: (() => void) | null = null;
  let pendingRefresh: TimerHandle | null = null;
  let attached = false;
  let destroyed = false;
  let outsideHandler: ((event: Event) => void) | null = null;
  let sessionsChangedHandler: (() => void) | null = null;

  const shown = (node: Element | null): boolean => {
    if (!node) {
      return false;
    }
    const rects = (
      node as Element & { getClientRects?: () => { length: number } }
    ).getClientRects?.();
    if (!rects || !rects.length) {
      return false;
    }
    const withVisibility = node as Element & { checkVisibility?: () => boolean };
    if (typeof withVisibility.checkVisibility === "function") {
      return withVisibility.checkVisibility();
    }
    return !node.closest?.("details:not([open]) > :not(summary)");
  };

  const el = (tag: string, cls: string, text?: string): HTMLElement => {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text != null) {
      node.textContent = text;
    }
    return node;
  };

  const labelOf = (id: string): string => (FILTERS.find((f) => f.id === id) || FILTERS[0]).label;

  // The Lit-managed list does not publish the old injection's host ID.
  // If a legacy host is still present, let it remain the single list owner.
  const managedHost = (): Element | null =>
    doc.querySelector("aside.sidebar #laolao-session-manager") ??
    doc.querySelector(`aside.sidebar ${NATIVE_ROOT}`);

  const allRows = (): HTMLElement[] =>
    Array.from(managedHost()?.querySelectorAll<HTMLElement>(".session-row-host") ?? []).filter(
      (node) => !node.classList.contains("pinkie-session-part") && node.querySelector(LINK),
    );

  const matchesFilter = (node: HTMLElement, id: keyof typeof MARK): boolean => {
    if (node.querySelector(MARK[id])) {
      return true;
    }
    if (!node.closest(NATIVE_ROOT)) {
      return false;
    }
    // A generic attention mark is not evidence of either waiting or failure.
    return (
      node.matches(NATIVE_MARK[id]) ||
      (id === "unread" && Boolean(node.querySelector(".session-unread-dot")))
    );
  };

  const counts = (): Record<string, number> => {
    const rows = allRows();
    const out: Record<string, number> = { "": rows.length };
    for (const id of Object.keys(MARK) as (keyof typeof MARK)[]) {
      out[id] = rows.filter((node) => matchesFilter(node, id)).length;
    }
    return out;
  };

  const filterButton = (): HTMLElement | null =>
    doc.querySelector("aside.sidebar .pk-metre-nav--filter");

  const paintButton = (): void => {
    const btn = filterButton();
    if (!btn) {
      return;
    }
    const label = btn.querySelector("span") || btn;
    label.textContent = filter ? "筛选 · " + labelOf(filter) : "筛选";
    btn.setAttribute("aria-pressed", String(Boolean(filter)));
    btn.setAttribute(
      "aria-label",
      filter ? "会话筛选：只看" + labelOf(filter) + "，点开换一种" : "会话筛选：全部会话",
    );
  };

  const ensureEmpty = (): HTMLElement | null => {
    const host = managedHost();
    if (!host) {
      return null;
    }
    let box = host.querySelector<HTMLElement>(".pk-mw-filter-empty");
    if (!box) {
      box = el("div", "pk-mw-filter-empty");
      ownedEmpty?.remove();
      ownedEmpty = box;
      box.setAttribute("role", "status");
      const show = el("button", "pk-mw-filter-empty__all", "显示全部") as HTMLButtonElement;
      show.type = "button";
      show.addEventListener("click", () => {
        setFilter("");
        filterButton()?.focus();
      });
      box.append(el("span", "pk-mw-filter-empty__text", ""), show);
      if (typeof host.prepend === "function") {
        host.prepend(box);
      } else {
        host.append(box);
      }
    }
    const text = box.querySelector(".pk-mw-filter-empty__text");
    if (text) {
      text.textContent = EMPTY_TEXT[filter] || "";
    }
    return box;
  };

  const setFilter = (id: string): string => {
    if (destroyed) {
      return "";
    }
    const next = Object.hasOwn(MARK, id) ? id : "";
    filter = isMetre() ? next : "";
    if (filter) {
      root.setAttribute("data-pk-mw-filter", filter);
      filterOwners.set(root, ownerToken);
    } else {
      root.removeAttribute("data-pk-mw-filter");
      if (filterOwners.get(root) === ownerToken) {
        filterOwners.delete(root);
      }
    }
    paintButton();
    ensureEmpty();
    return filter;
  };

  const closeMenu = (focusButton: boolean): void => {
    if (!menu) {
      return;
    }
    menu.remove();
    menu = null;
    if (outsideHandler) {
      doc.removeEventListener("pointerdown", outsideHandler, true);
      outsideHandler = null;
    }
    const btn = destroyed ? ownedButton : filterButton();
    if (btn) {
      btn.setAttribute("aria-expanded", "false");
      if (focusButton) {
        btn.focus();
      }
    }
  };

  const outside = (event: Event): void => {
    if (!menu) {
      return;
    }
    const target = event.target as (Element & { closest?: (sel: string) => Element | null }) | null;
    if (menu.contains(target) || target?.closest?.(".pk-metre-nav--filter")) {
      return;
    }
    closeMenu(false);
  };

  const openMenu = (btn: HTMLElement): void => {
    if (menu) {
      closeMenu(true);
      return;
    }
    const n = counts();
    const panel = el("div", "pk-mw-filter-menu");
    menu = panel;
    panel.setAttribute("role", "menu");
    panel.setAttribute("aria-label", "会话筛选");
    for (const f of FILTERS) {
      const item = el("button", "pk-mw-filter-menu__item") as HTMLButtonElement;
      item.type = "button";
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String(f.id === filter));
      item.dataset.filter = f.id;
      item.append(
        el("span", "pk-mw-filter-menu__label", f.label),
        el("span", "pk-mw-filter-menu__count", String(n[f.id] ?? 0)),
      );
      item.addEventListener("click", () => {
        setFilter(f.id);
        closeMenu(true);
      });
      panel.append(item);
    }
    panel.addEventListener("keydown", (event) => {
      const items = Array.from(panel.querySelectorAll<HTMLElement>(".pk-mw-filter-menu__item"));
      const at = items.indexOf(doc.activeElement as HTMLElement);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        items[(at + delta + items.length) % items.length]?.focus();
      }
    });
    panel.style.left = "0px";
    panel.style.top = "0px";
    (doc.querySelector("aside.sidebar") || doc.body).append(panel);
    const r = btn.getBoundingClientRect();
    const o = panel.getBoundingClientRect();
    panel.style.left = Math.round(r.left - (o.left || 0)) + "px";
    panel.style.width = Math.round(r.width) + "px";
    panel.style.top = Math.round(r.bottom + 4 - (o.top || 0)) + "px";
    btn.setAttribute("aria-expanded", "true");
    outsideHandler = outside;
    doc.addEventListener("pointerdown", outsideHandler, true);
    (
      panel.querySelector<HTMLElement>('[aria-checked="true"]') ||
      panel.querySelector<HTMLElement>(".pk-mw-filter-menu__item")
    )?.focus();
  };

  const ensure = (): void => {
    if (destroyed) {
      return;
    }
    if (!isMetre()) {
      if (filter || root.hasAttribute("data-pk-mw-filter")) {
        setFilter("");
      }
      closeMenu(false);
      return;
    }
    ensureEmpty();
    const controls = doc.querySelector("aside.sidebar .laolao-session-controls");
    if (!controls || controls.querySelector(".pk-metre-nav--filter")) {
      return;
    }
    const btn = el(
      "button",
      "pinkie-sidebar-entry pk-metre-nav pk-metre-nav--filter",
    ) as HTMLButtonElement;
    btn.type = "button";
    btn.setAttribute("aria-haspopup", "menu");
    btn.setAttribute("aria-expanded", "false");
    btn.append(el("span", "", "筛选"));
    btn.addEventListener("click", () => openMenu(btn));
    ownedButton?.remove();
    ownedButton = btn;
    controls.append(btn);
    paintButton();
  };

  const navRows = (): HTMLElement[] => {
    const rows = allRows().filter(
      (node) => !filter || matchesFilter(node, filter as keyof typeof MARK),
    );
    const visible = rows.filter(shown);
    return visible.length ? visible : rows;
  };

  const openRow = (node: HTMLElement | undefined): boolean => {
    const link = node?.querySelector<HTMLElement>(LINK);
    if (!link) {
      return false;
    }
    clickAction(link);
    return true;
  };

  type Shortcut = { index: number } | { step: number };

  const shortcut = (event: KeyboardEvent): Shortcut | null => {
    const target = event.target as (Element & { closest?: (sel: string) => Element | null }) | null;
    if (event.altKey || target?.closest?.(EDITOR)) {
      return null;
    }
    const mod = isMac ? event.metaKey : event.ctrlKey;
    if (mod && !event.shiftKey && /^Digit[1-9]$/.test(event.code || "")) {
      return { index: Number(event.code.slice(5)) - 1 };
    }
    if (event.ctrlKey && !event.metaKey && event.key === "Tab") {
      return { step: event.shiftKey ? -1 : 1 };
    }
    return null;
  };

  const jump = (cmd: Shortcut): boolean => {
    const rows = navRows();
    if (!rows.length) {
      return false;
    }
    if ("index" in cmd) {
      return cmd.index < rows.length ? openRow(rows[cmd.index]) : false;
    }
    const at = rows.findIndex((node) => node.classList.contains("sidebar-recent-session--active"));
    const next =
      at < 0 ? (cmd.step > 0 ? 0 : rows.length - 1) : (at + cmd.step + rows.length) % rows.length;
    return next === at ? false : openRow(rows[next]);
  };

  const layerOpen = (): boolean =>
    Array.from(doc.querySelectorAll(LAYERS)).some((node) => shown(node));

  const escape = (event: KeyboardEvent): false | string => {
    if (layerOpen()) {
      return false;
    }
    const stop = doc.querySelector<HTMLElement & { disabled?: boolean }>(
      ".agent-chat__input .chat-send-btn--stop",
    );
    if (stop && !stop.disabled && shown(stop)) {
      event.preventDefault();
      lastEsc = 0;
      clickAction(stop);
      return "stop";
    }
    const box = doc.querySelector<HTMLTextAreaElement>(".agent-chat__input textarea");
    if (!box || event.target !== box || !box.value) {
      lastEsc = 0;
      return false;
    }
    const stamp = event.timeStamp > 0 ? event.timeStamp : now();
    if (lastEsc && stamp - lastEsc >= 0 && stamp - lastEsc <= DOUBLE_ESC_MS) {
      event.preventDefault();
      lastEsc = 0;
      box.value = "";
      box.dispatchEvent(new Event("input", { bubbles: true }));
      return "clear";
    }
    lastEsc = stamp;
    return false;
  };

  const handleKey = (event: KeyboardEvent): false | string => {
    if (!isMetre() || event.defaultPrevented || event.isComposing || event.keyCode === 229) {
      return false;
    }
    if (
      event.key === "Escape" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey
    ) {
      return escape(event);
    }
    const cmd = shortcut(event);
    if (!cmd) {
      return false;
    }
    event.preventDefault();
    return jump(cmd) ? "jump" : false;
  };

  const putDraft = (text: string): boolean => {
    const box = doc.querySelector<HTMLTextAreaElement>(".agent-chat__input textarea");
    if (!box) {
      return false;
    }
    box.value = text;
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.focus();
    return true;
  };

  const clickFirst = (selector: string): boolean => {
    if (!selector) {
      return false;
    }
    const node = Array.from(
      doc.querySelectorAll<HTMLElement & { disabled?: boolean }>(selector),
    ).find((n) => !n.disabled);
    if (!node) {
      return false;
    }
    clickAction(node);
    return true;
  };

  const makeContext = (): ActionContext => ({
    doc,
    win,
    sessionTools: getSessionTools(),
    clickFirst,
    putDraft,
  });

  const recent = (): string[] => {
    try {
      const raw = storage?.getItem(RECENT_KEY) || "[]";
      const list: unknown = JSON.parse(raw);
      return Array.isArray(list)
        ? list.filter((id): id is string => ACTIONS.some((a) => a.id === id)).slice(0, 5)
        : [];
    } catch {
      return [];
    }
  };

  const remember = (id: string): void => {
    try {
      storage?.setItem(
        RECENT_KEY,
        JSON.stringify([id, ...recent().filter((x) => x !== id)].slice(0, 5)),
      );
    } catch {
      // 存不进去就算了，不影响动作本身。
    }
  };

  const available = (action: MetreAction): boolean => {
    if (action.available) {
      return Boolean(action.available(makeContext()));
    }
    const selector = action.target;
    if (!selector) {
      return false;
    }
    return Array.from(doc.querySelectorAll<HTMLElement & { disabled?: boolean }>(selector)).some(
      (n) => !n.disabled,
    );
  };

  const paletteItems = (query: string): PaletteItem[] => {
    if (!isMetre()) {
      return [];
    }
    const q = String(query || "")
      .trim()
      .toLowerCase();
    const used = recent();
    const rank = (a: MetreAction): number => {
      const i = used.indexOf(a.id);
      return i < 0 ? used.length : i;
    };
    return ACTIONS.filter(
      (a) => available(a) && (!q || a.label.toLowerCase().includes(q) || a.id.includes(q)),
    )
      .toSorted((a, b) => rank(a) - rank(b))
      .map((a) => ({
        id: "pinkie-mw-" + a.id,
        label: a.label,
        icon: a.icon,
        category: "navigation",
        action: "nav:" + NAV + a.id,
        description: used.includes(a.id) ? "最近用过" : "Metre",
      }));
  };

  const runAction = (id: string): boolean => {
    const action = ACTIONS.find((a) => a.id === id);
    if (!action || !isMetre() || !available(action)) {
      return false;
    }
    remember(id);
    return Boolean(action.run(makeContext()));
  };

  const ensurePalette = (): void => {
    const palette = getPalette();
    if (!palette) {
      return;
    }
    const search = palette.searchSessions;
    if (typeof search === "function" && !search.pkMetreWorkspace) {
      const wrapped = async function (this: CommandPaletteLike, query: string): Promise<unknown> {
        const result = await search.call(this, query);
        const mine = paletteItems(query);
        if (mine.length && this.open) {
          const rest = (this.sessionItems || []).filter(
            (item) => !String(item?.action || "").startsWith("nav:" + NAV),
          );
          this.sessionItems = [...mine, ...rest];
          this.activeIndex = 0;
        }
        return result;
      };
      wrapped.pkMetreWorkspace = true;
      palette.searchSessions = wrapped;
    }
    const navigate = palette.onNavigate;
    if (typeof navigate === "function" && !navigate.pkMetreWorkspace) {
      const wrapped = (route: string): unknown =>
        String(route).startsWith(NAV)
          ? void runAction(String(route).slice(NAV.length))
          : navigate(route);
      wrapped.pkMetreWorkspace = true;
      palette.onNavigate = wrapped;
    }
  };

  const menuEscape = (event: KeyboardEvent): boolean => {
    if (!menu || event.key !== "Escape" || event.isComposing) {
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    closeMenu(true);
    return true;
  };

  const refresh = (): void => {
    if (destroyed) {
      return;
    }
    ensure();
    ensurePalette();
  };

  const onMenuEscape: EventListener = (event) => {
    menuEscape(event as KeyboardEvent);
  };
  const onHandleKey: EventListener = (event) => {
    handleKey(event as KeyboardEvent);
  };

  const detach = (): void => {
    if (!attached) {
      return;
    }
    attached = false;
    win.removeEventListener("keydown", onMenuEscape, true);
    doc.removeEventListener("keydown", onHandleKey, false);
    if (sessionsChangedHandler) {
      win.removeEventListener("laolao:sessions-changed", sessionsChangedHandler);
      sessionsChangedHandler = null;
    }
    if (pendingRefresh !== null) {
      cancel(pendingRefresh);
      pendingRefresh = null;
    }
    if (pollCancel) {
      pollCancel();
      pollCancel = null;
    }
  };

  const attach = (): void => {
    if (attached || destroyed) {
      return;
    }
    attached = true;
    win.addEventListener("keydown", onMenuEscape, true);
    doc.addEventListener("keydown", onHandleKey, false);
    sessionsChangedHandler = () => {
      if (pendingRefresh !== null) {
        cancel(pendingRefresh);
      }
      pendingRefresh = schedule(() => {
        pendingRefresh = null;
        refresh();
      }, 0);
    };
    win.addEventListener("laolao:sessions-changed", sessionsChangedHandler);
    pollCancel = poll(refresh, 1500);
    refresh();
  };

  const destroy = (): void => {
    detach();
    destroyed = true;
    closeMenu(false);
    ownedButton?.remove();
    ownedButton = null;
    ownedEmpty?.remove();
    ownedEmpty = null;
    if (filterOwners.get(root) === ownerToken) {
      const publicOwner = (win as unknown as { Pinkie?: { metreWorkspace?: unknown } }).Pinkie
        ?.metreWorkspace;
      if (
        (!publicOwner || publicOwner === instance) &&
        filter &&
        root.getAttribute("data-pk-mw-filter") === filter
      ) {
        root.removeAttribute("data-pk-mw-filter");
      }
      filterOwners.delete(root);
    }
    filter = "";
    lastEsc = 0;
  };

  const instance: MetreWorkspace = Object.freeze({
    FILTERS,
    ACTIONS,
    get filter(): string {
      return filter;
    },
    setFilter,
    counts,
    handleKey,
    menuEscape,
    ensure,
    ensurePalette,
    paletteItems,
    runAction,
    refresh,
    attach,
    detach,
    destroy,
  });
  return instance;
}
