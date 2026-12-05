/**
 * Workbench — extensions panel, built-in terminal bridge, bottom panel
 * (Problems / Terminal tabs), and terminal theme helpers.
 *
 * Ported from the legacy workbench slice (extensions list + Homebrew
 * search, terminal session bridge, bottom panel). All browser/runtime
 * collaborators (RPC, toast, DOM builders, event bus, session module) are
 * injected as typed dependencies — this module holds no module-level
 * mutable state and touches no custom legacy window globals globals.
 */

import type { FsStatusInfo } from "./types.ts";

/** A clickable toast action, shown alongside a toast message. */
export interface ToastAction {
  label: string;
  run: () => void;
}

/** Shows a toast message, optionally with one action button. */
export type ToastFn = (message: string, action?: ToastAction | null) => void;

/** Builds one DOM element, optionally with a class name and text content. */
export type ElFactory = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
) => HTMLElementTagNameMap[K];

/** Builds one named icon element. */
export type IconFactory = (name: string, className?: string) => HTMLElement;

/* ───────── 扩展面板 ───────── */

/** Progress/result of an install or uninstall job for one extension or brew package. */
export interface ExtensionJobLog {
  state?: string;
  action?: string;
  ok?: boolean;
  log?: string[];
}

/** One entry in the extensions list (language service, formatter, tool, …). */
export interface ExtensionItem {
  id: string;
  name: string;
  desc: string;
  kind: string;
  langs?: string[];
  installed?: boolean;
  removable?: boolean;
  source?: string;
  brew?: boolean;
  job?: ExtensionJobLog;
  jobObj?: ExtensionJobLog;
}

/** One Homebrew search result, before it is merged into an extension-row shape. */
export interface BrewSearchResult {
  name: string;
  installed?: boolean;
  jobObj?: ExtensionJobLog;
}

/** Mutable UI state for the extensions side panel (owned by the caller, not this module). */
export interface ExtensionsPanelState {
  query: string;
  filter: string;
  items: ExtensionItem[] | null;
  error?: string;
  open?: string;
  brew: "loading" | BrewSearchResult[] | null;
}

/** Workbench state slice the extensions panel reads to decide whether to render. */
export interface ExtensionsHostState {
  view: string;
  sideOpen: boolean;
  ext: ExtensionsPanelState;
  files?: unknown;
}

/** Progress payload for a `plugin.pinkie.ext.progress` gateway event. */
export interface ExtensionProgressPayload {
  id?: string;
  state?: string;
  action?: string;
  ok?: boolean;
  line?: string;
}

/** Collaborators the extensions panel needs; all injected, none read from globals. */
export interface WorkbenchExtensionsDeps {
  sideBody: HTMLElement;
  el: ElFactory;
  icon: IconFactory;
  toast: ToastFn;
  /** `[filterId, label]` pairs shown as the filter chips, in display order. */
  extFilters: ReadonlyArray<readonly [string, string]>;
  /** Extension `kind` -> section title. */
  extKinds: Readonly<Record<string, string>>;
  rpc: <T = unknown>(method: string, params?: unknown, timeoutMs?: number) => Promise<T>;
  loadExtensions: (force?: boolean) => Promise<void>;
  updateExtBadge: () => void;
  openView: (view: string) => void;
  recommended: (items: ExtensionItem[]) => ExtensionItem[];
  extRow: (item: ExtensionItem) => HTMLElement;
  dispatchExtChanged: (payload: ExtensionProgressPayload) => void;
}

/** Renders the extensions side-panel shell (search field, filter chips, list container). */
export function renderExtensions(state: ExtensionsHostState, deps: WorkbenchExtensionsDeps): void {
  if (state.view !== "extensions" || !state.sideOpen) {
    return;
  }
  const sideBody = deps.sideBody;
  const scrollTop = sideBody.scrollTop;
  const activeInput =
    document.activeElement instanceof HTMLInputElement &&
    document.activeElement.classList.contains("pk-wb-ext__search")
      ? document.activeElement
      : null;
  const caret = activeInput ? (activeInput.selectionStart ?? 0) : 0;
  sideBody.replaceChildren();
  const box = deps.el("div", "pk-wb-exts");
  const search = deps.el("div", "pk-wb-field pk-wb-ext__field");
  const q = deps.el("input", "pk-wb-ext__search");
  q.placeholder = "搜索扩展（回车也在 Homebrew 里找）";
  q.value = state.ext.query;
  q.spellcheck = false;
  q.addEventListener("input", () => {
    state.ext.query = q.value;
    state.ext.brew = null;
    renderExtList(state, deps);
  });
  q.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      void brewSearch(state, deps);
    }
  });
  search.append(deps.icon("search"), q);
  const filters = deps.el("div", "pk-wb-ext__filters");
  for (const [id, label] of deps.extFilters) {
    const f = deps.el(
      "button",
      "pk-wb-ext__filter" + (state.ext.filter === id ? " is-on" : ""),
      label,
    );
    f.type = "button";
    f.addEventListener("click", () => {
      state.ext.filter = id;
      renderExtensions(state, deps);
    });
    filters.append(f);
  }
  const list = deps.el("div", "pk-wb-ext__list");
  box.append(search, filters, list);
  sideBody.append(box);
  renderExtList(state, deps);
  if (activeInput) {
    q.focus();
    q.setSelectionRange(caret, caret);
  }
  sideBody.scrollTop = scrollTop;
}

/** Builds the extension-row shape for one Homebrew search result (id follows the
 *  gateway's own `brew:<name>` job-id scheme so progress events and the "看输出"
 *  action line up with it). */
function brewResultToExtensionItem(result: BrewSearchResult): ExtensionItem {
  return {
    id: "brew:" + result.name,
    name: result.name,
    desc: "",
    kind: "tool",
    installed: result.installed,
    removable: result.installed,
    source: "Homebrew",
    brew: true,
    job: result.jobObj,
  };
}

/** Renders the filtered/sectioned extension list plus the Homebrew sub-box. */
export function renderExtList(state: ExtensionsHostState, deps: WorkbenchExtensionsDeps): void {
  const list = deps.sideBody.querySelector(".pk-wb-ext__list");
  if (!(list instanceof HTMLElement)) {
    return;
  }
  list.replaceChildren();
  if (!state.ext.items) {
    list.append(deps.el("div", "pk-wb-progress"));
    if (state.ext.error) {
      list.append(deps.el("p", "pk-wb-msg pk-wb-msg--error", state.ext.error));
    }
    void deps.loadExtensions();
    return;
  }
  const query = state.ext.query.trim().toLowerCase();
  let items = state.ext.items;
  if (query) {
    items = items.filter((i) =>
      (i.name + " " + i.id + " " + i.desc + " " + (i.langs ?? []).join(" "))
        .toLowerCase()
        .includes(query),
    );
  }
  const rec = deps.recommended(state.ext.items);
  const section = (title: string, group: ExtensionItem[], hint?: string): void => {
    if (!group.length) {
      return;
    }
    const h = deps.el("div", "pk-wb-ext__section");
    h.append(deps.el("span", "", title), deps.el("span", "pk-wb-count", String(group.length)));
    if (hint) {
      h.title = hint;
    }
    list.append(h);
    for (const item of group) {
      list.append(deps.extRow(item));
    }
  };
  const f = state.ext.filter;
  if (f === "installed") {
    section(
      "已安装",
      items.filter((i) => i.installed),
    );
  } else if (f === "recommended") {
    section(
      "推荐给这个项目",
      rec.filter((i) => items.includes(i)),
      "根据项目里的文件类型",
    );
    if (!rec.length) {
      list.append(deps.el("p", "pk-wb-msg", "这个项目需要的语言服务和格式化工具都装好了。"));
    }
  } else if (deps.extKinds[f]) {
    section(
      deps.extKinds[f],
      items.filter((i) => i.kind === f),
    );
  } else {
    if (!query && rec.length) {
      section("推荐给这个项目", rec, "根据项目里的文件类型");
    }
    for (const [kind, title] of Object.entries(deps.extKinds)) {
      section(
        title,
        items.filter((i) => i.kind === kind && (Boolean(query) || !rec.includes(i))),
      );
    }
  }
  if (query) {
    const brewBox = deps.el("div", "pk-wb-ext__brew");
    if (state.ext.brew === "loading") {
      brewBox.append(deps.el("div", "pk-wb-progress"));
    } else if (Array.isArray(state.ext.brew)) {
      const h = deps.el("div", "pk-wb-ext__section");
      h.append(
        deps.el("span", "", "Homebrew 里的结果"),
        deps.el("span", "pk-wb-count", String(state.ext.brew.length)),
      );
      brewBox.append(h);
      if (!state.ext.brew.length) {
        brewBox.append(deps.el("p", "pk-wb-msg", "没找到。"));
      }
      for (const r of state.ext.brew) {
        brewBox.append(deps.extRow(brewResultToExtensionItem(r)));
      }
    } else {
      const b = deps.el("button", "pk-wb-btn pk-wb-ext__brewbtn");
      b.type = "button";
      b.append(
        deps.icon("package"),
        deps.el("span", "", "在 Homebrew 里搜索「" + state.ext.query.trim() + "」"),
      );
      b.addEventListener("click", () => void brewSearch(state, deps));
      brewBox.append(b);
    }
    list.append(brewBox);
  }
}

/** Searches Homebrew for the current query string and re-renders the list. */
export async function brewSearch(
  state: ExtensionsHostState,
  deps: WorkbenchExtensionsDeps,
): Promise<void> {
  const query = state.ext.query.trim();
  if (!query) {
    return;
  }
  state.ext.brew = "loading";
  renderExtList(state, deps);
  try {
    const result = await deps.rpc<{ results: BrewSearchResult[] }>(
      "pinkie.ext.brewSearch",
      { query },
      40000,
    );
    state.ext.brew = result.results;
  } catch (error) {
    state.ext.brew = [];
    deps.toast(error instanceof Error ? error.message : String(error));
  }
  if (state.ext.query.trim() === query) {
    renderExtList(state, deps);
  }
}

/** Applies one progress update to a job log (shared by extension items and brew results). */
function applyProgress(job: ExtensionJobLog, payload: ExtensionProgressPayload): void {
  if (payload.state) {
    job.state = payload.state;
    if (payload.action) {
      job.action = payload.action;
    }
    if (payload.state === "done") {
      job.ok = payload.ok;
    }
  }
  if (payload.line) {
    job.log = [...(job.log ?? []), payload.line].slice(-40);
  }
}

/** Handles one `plugin.pinkie.ext.progress` gateway-event payload: updates the matching
 *  item's job log, toasts on completion, reloads the list, and dispatches the
 *  `pinkie:wb-ext-changed` follow-up event. Caller is responsible for filtering the
 *  gateway event to this event name before invoking this. */
export function handleExtensionJobEvent(
  payload: ExtensionProgressPayload,
  state: ExtensionsHostState,
  deps: WorkbenchExtensionsDeps,
): void {
  const id = String(payload.id ?? "");
  const isBrew = id.startsWith("brew:");
  const target: ExtensionItem | BrewSearchResult | undefined = isBrew
    ? Array.isArray(state.ext.brew)
      ? state.ext.brew.find((r) => "brew:" + r.name === id)
      : undefined
    : state.ext.items?.find((i) => i.id === id);
  if (target) {
    if (isBrew) {
      const brewTarget = target as BrewSearchResult;
      applyProgress((brewTarget.jobObj ??= { log: [] }), payload);
    } else {
      const itemTarget = target as ExtensionItem;
      applyProgress((itemTarget.job ??= { log: [] }), payload);
    }
  }
  if (payload.state === "done") {
    const name = target?.name ?? id;
    const verb = payload.action === "uninstall" ? " 已卸载" : " 安装好了";
    const message = (payload.ok ? "" : "没有成功：") + name + (payload.ok ? verb : "");
    deps.toast(
      message,
      payload.ok
        ? null
        : {
            label: "看输出",
            run: () => {
              deps.openView("extensions");
              state.ext.open = id;
              renderExtensions(state, deps);
            },
          },
    );
    void deps.loadExtensions(true).then(() => deps.dispatchExtChanged(payload));
    state.files = null;
  }
  if (state.view === "extensions" && state.sideOpen) {
    const focused =
      document.activeElement instanceof HTMLElement &&
      document.activeElement.classList.contains("pk-wb-ext__search");
    if (focused) {
      renderExtList(state, deps);
    } else {
      renderExtensions(state, deps);
    }
  }
  deps.updateExtBadge();
}

/* ───────── 终端桥接 ───────── */

/** One tab inside the `<openclaw-terminal-panel>` custom element. */
export interface TerminalTab {
  id: string;
  status: "live" | "exited" | string;
  gatewaySessionId?: string;
  cancelled?: boolean;
}

/** The `<openclaw-terminal-panel>` custom element's scriptable surface. */
export interface TerminalPanelElement extends HTMLElement {
  fullscreen: boolean;
  client: TerminalClient;
  agentId: string;
  themeMode: "light" | "dark";
  available: boolean;
  tabs: TerminalTab[];
  activeId: string;
  errorText?: string;
  booting?: boolean;
}

/** Result of a `terminal.open` / `terminal.attach` gateway RPC. */
export interface TerminalOpenResult {
  sessionId?: string;
  cwd?: string;
  buffer?: unknown;
}

/** A `pinkie:gateway-event` payload carrying terminal I/O or lifecycle data. */
export interface TerminalGatewayEvent {
  event: "terminal.data" | "terminal.exit";
  payload: unknown;
}

/** The client surface `<openclaw-terminal-panel>` drives to talk to the gateway. */
export interface TerminalClient {
  request: (method: string, params: Record<string, unknown>) => Promise<TerminalOpenResult>;
  addEventListener: (callback: (event: TerminalGatewayEvent) => void) => () => void;
}

/** One session's parked/empty-state view, as reported by the terminal session module. */
export interface TerminalSessionView {
  busy?: boolean;
  notice?: string;
}

/** The terminal-session lifecycle module (DI surface for the legacy global `TERM`). */
export interface TerminalSessionModule {
  noticeForError: (error: unknown) => string | null;
  createSession: (options: {
    request: (method: string, params: Record<string, unknown>) => Promise<unknown>;
    toast: ToastFn;
    render: () => void;
    nameOf: (key: string) => string;
  }) => TerminalSessionController;
  TEXT: {
    open: string;
    title: (name: string) => string;
  };
}

/** The per-app terminal-session controller `termModule.createSession(...)` returns. */
export interface TerminalSessionController {
  control: {
    opened: (
      key: string,
      rootDir: string,
      result: TerminalOpenResult | undefined,
    ) => { text?: string; refuse?: string } | undefined;
  };
  park: (key: string, terminalId: string, rootDir: string) => void;
  view: (key: string) => TerminalSessionView | undefined;
  start: (key: string) => void;
  want: (key: string) => void;
}

/** Generic DOM-event-target surface (`window`, in the legacy code) for the custom
 *  `pinkie:gateway-event` channel; injected so this module never touches `window` itself. */
export interface GatewayEventTarget {
  addEventListener: (
    type: "pinkie:gateway-event",
    handler: (event: CustomEvent<{ event: string; payload: unknown }>) => void,
  ) => void;
  removeEventListener: (
    type: "pinkie:gateway-event",
    handler: (event: CustomEvent<{ event: string; payload: unknown }>) => void,
  ) => void;
  dispatchEvent: (event: CustomEvent) => void;
}

/** Host state the terminal bridge reads (narrowed from the full workbench state). */
export interface WorkbenchTerminalHostState {
  key: string;
  root: string;
  panelOpen: boolean;
  panelTab: string;
  info: FsStatusInfo | null;
  /** The currently-open tab/file identifier, used to cancel an in-flight `terminalType`
   *  wait-loop if the user switches files mid-run. */
  active: string;
  /** Whether the workbench surface itself is visible (cancels the wait-loop if hidden). */
  visible: boolean;
}

/** Collaborators the terminal bridge needs; all injected, none read from globals. */
export interface WorkbenchTerminalDeps {
  el: ElFactory;
  icon: IconFactory;
  toast: ToastFn;
  termModule: TerminalSessionModule;
  eventTarget: GatewayEventTarget;
  renderPanel: () => void;
  sessionNameOf: (key: string) => string;
  gwRequest: (
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
  ) => Promise<unknown>;
  basename: (path: string) => string;
  getState: () => WorkbenchTerminalHostState;
  trackTerminalInput: (sessionId: string, data: string) => boolean;
  scheduleContextSync: () => void;
  adoptTerminalSession: (
    sessionId: string,
    key: string,
    rootDir: string,
    cwd: string,
    buffer: unknown,
  ) => void;
  /** Hashed-asset URL of the ghostty-web bundle to monkey-patch for theme injection
   *  (follows the host app's own packaged asset filename). */
  ghosttyModuleUrl: string;
  /** Reads the host app's current theme colors, used at terminal-open time. */
  getThemeColors: () => ThemeColors;
  /** Opens/closes the bottom panel and selects its active tab. */
  togglePanel: (tab: string, open: boolean) => void;
  /** Shell-quotes a path for the active terminal's shell. */
  shellQuote: (path: string) => string;
  /** Resolves a path to its absolute form against the current project root. */
  absolute: (path: string) => string;
  /** Reads the session key fresh (not from a possibly-stale state snapshot), used by
   *  `terminalType`'s wait-loop to detect a session switch mid-wait. */
  currentSessionKey: () => string;
}

/** Options accepted by `terminalType` to control how it waits for the terminal to
 *  become writable before sending input. */
export interface TerminalTypeOptions {
  /** When set, this call already represents a waiting retry (internal recursion guard). */
  wait?: boolean;
  /** Expected project root; the wait-loop aborts if the host state's root changes. */
  root?: string;
  /** Expected session key; the wait-loop aborts if the host state's key changes. */
  sessionKey?: string;
  /** Expected active tab/file; the wait-loop aborts if it changes. */
  active?: string;
  /** Wait-loop timeout in ms, clamped to [100, 30000]. Defaults to 10000. */
  timeoutMs?: number;
}

/** Theme color tokens the host app derives from its current skin (dark/light aware). */
export interface ThemeColors {
  bg: string;
  text: string;
  accent: string;
  cle: string;
  dark: boolean;
}

/** The xterm-style 16-color ANSI palette plus base colors `terminalTheme` produces. */
export interface TerminalThemePalette {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}

/** Minimal surface of the dynamically-imported ghostty-web `Terminal` class this module
 *  monkey-patches (it does not support theme switching after `open()` natively). */
interface GhosttyTerminalInstance {
  options: { theme?: Record<string, string> };
}
interface GhosttyTerminalProto extends GhosttyTerminalInstance {
  open: (parent?: Node) => unknown;
  pkThemed?: boolean;
}
interface GhosttyTerminalCtor {
  prototype: GhosttyTerminalProto;
}

/** The terminal bridge's external surface. Owns what used to be the module-level
 *  `terminalEl` as a private field inside this factory's closure instead. */
export interface WorkbenchTerminalBridge {
  client: TerminalClient;
  liveTerminalIds: () => string[];
  activeTerminalId: () => string;
  parkTerminal: (oldKey: string, oldRoot: string) => void;
  handleBeforeUnload: () => void;
  terminalCard: (card: HTMLElement) => boolean;
  terminalAvailable: () => boolean;
  getTerminalElement: () => TerminalPanelElement | null;
  createTerminalElement: (agentId: string, themeMode: "light" | "dark") => TerminalPanelElement;
  clearTerminalElement: () => void;
  terminalTheme: () => TerminalThemePalette;
  patchGhostty: () => Promise<void>;
  terminalType: (
    data: string,
    options?: TerminalTypeOptions,
  ) => Promise<TerminalOpenResult | undefined>;
  terminalCd: (path: string) => void;
}

/** Builds the terminal bridge: the gateway-backed client `<openclaw-terminal-panel>`
 *  drives, plus the session-park/attach lifecycle around it. All former module-level
 *  `let terminalEl = null` state now lives as private closure variables owned by this
 *  factory's single call site, per instance. */
export function createWorkbenchTerminalBridge(
  deps: WorkbenchTerminalDeps,
): WorkbenchTerminalBridge {
  let terminalEl: TerminalPanelElement | null = null;
  const session = deps.termModule.createSession({
    request: (method, params) => deps.gwRequest(method, params, 30000),
    toast: deps.toast,
    render: () => deps.renderPanel(),
    nameOf: deps.sessionNameOf,
  });

  const client: TerminalClient = {
    async request(method, params) {
      const hostState = deps.getState();
      const key = hostState.key;
      const rootDir = hostState.root;
      if (method === "terminal.input") {
        const sessionId = typeof params.sessionId === "string" ? params.sessionId : "";
        const data = typeof params.data === "string" ? params.data : "";
        if (deps.trackTerminalInput(sessionId, data)) {
          deps.scheduleContextSync();
        }
      }
      let result: TerminalOpenResult;
      try {
        result = (await deps.gwRequest(method, params, 30000)) as TerminalOpenResult;
      } catch (error) {
        const notice = deps.termModule.noticeForError(error);
        if (notice) {
          deps.toast(notice);
        }
        throw error;
      }
      if (method === "terminal.open" || method === "terminal.attach") {
        const sessionId =
          result.sessionId ?? (typeof params.sessionId === "string" ? params.sessionId : "");
        deps.adoptTerminalSession(sessionId, key, rootDir, result.cwd ?? rootDir, result.buffer);
      }
      if (method === "terminal.open") {
        const cd = session.control.opened(key, rootDir, result);
        if (cd?.text && result.sessionId) {
          void deps
            .gwRequest("terminal.input", { sessionId: result.sessionId, data: cd.text }, 8000)
            .catch(() => {});
        } else if (cd?.refuse) {
          deps.toast(cd.refuse);
        }
      }
      return result;
    },
    addEventListener(callback) {
      const handler = (event: CustomEvent<{ event: string; payload: unknown }>): void => {
        const detail = event.detail;
        if (detail.event === "terminal.data" || detail.event === "terminal.exit") {
          callback({ event: detail.event, payload: detail.payload });
        }
      };
      deps.eventTarget.addEventListener("pinkie:gateway-event", handler);
      return () => deps.eventTarget.removeEventListener("pinkie:gateway-event", handler);
    },
  };

  function liveTerminalIds(): string[] {
    try {
      return (terminalEl?.tabs ?? [])
        .filter((t) => t.status === "live" && t.gatewaySessionId)
        .map((t) => t.gatewaySessionId as string);
    } catch {
      return [];
    }
  }

  function activeTerminalId(): string {
    try {
      const live = liveTerminalIds();
      const tab = terminalEl?.tabs.find((t) => t.id === terminalEl?.activeId);
      const tabSessionId = tab?.gatewaySessionId;
      return tabSessionId && live.includes(tabSessionId) ? tabSessionId : (live[0] ?? "");
    } catch {
      return "";
    }
  }

  function parkTerminal(oldKey: string, oldRoot: string): void {
    if (terminalEl) {
      session.park(oldKey, activeTerminalId(), oldRoot);
      terminalEl.parentElement?.remove();
      terminalEl = null;
    } else {
      session.park("", "", "");
    }
    const hostState = deps.getState();
    if (hostState.panelOpen && hostState.panelTab === "terminal") {
      setTimeout(deps.renderPanel, 0);
    }
  }

  function handleBeforeUnload(): void {
    const hostState = deps.getState();
    if (terminalEl && hostState.key) {
      session.park(hostState.key, activeTerminalId(), hostState.root);
    }
  }

  function terminalCard(card: HTMLElement): boolean {
    const hostState = deps.getState();
    const view = session.view(hostState.key);
    if (!view) {
      return false;
    }
    const go = deps.el("button", "pk-wb-btn", deps.termModule.TEXT.open);
    go.type = "button";
    go.disabled = Boolean(view.busy);
    go.addEventListener("click", () => session.start(hostState.key));
    card.append(
      deps.icon("terminal", "pk-wb-empty__icon"),
      deps.el(
        "p",
        "",
        hostState.root
          ? deps.termModule.TEXT.title(deps.basename(hostState.root))
          : deps.termModule.TEXT.open,
      ),
      go,
    );
    if (view.notice) {
      card.append(deps.el("p", "pk-wb-msg", view.notice));
    }
    return true;
  }

  function terminalAvailable(): boolean {
    const hostState = deps.getState();
    return (
      Boolean(session) &&
      (hostState.info?.terminal?.enabled === true ||
        document.documentElement.dataset.openclawTerminalEnabled === "true")
    );
  }

  function getTerminalElement(): TerminalPanelElement | null {
    return terminalEl;
  }

  function createTerminalElement(
    agentId: string,
    themeMode: "light" | "dark",
  ): TerminalPanelElement {
    const created = document.createElement(
      "openclaw-terminal-panel",
    ) as unknown as TerminalPanelElement;
    created.fullscreen = true;
    created.client = client;
    created.agentId = agentId;
    created.themeMode = themeMode;
    created.available = true;
    terminalEl = created;
    return created;
  }

  function clearTerminalElement(): void {
    terminalEl = null;
  }

  let ghosttyPatchPromise: Promise<void> | null = null;

  function terminalTheme(): TerminalThemePalette {
    const c = deps.getThemeColors();
    const dark = c.dark;
    return {
      background: c.bg,
      foreground: c.text,
      cursor: c.accent,
      cursorAccent: c.bg,
      selectionBackground: c.accent,
      black: dark ? "#2a2130" : "#3b3340",
      red: "#ff6b81",
      green: dark ? "#5fd3a8" : "#0f9f72",
      yellow: dark ? "#f6c76f" : "#b7791f",
      blue: c.cle,
      magenta: c.accent,
      cyan: dark ? "#7bd3dd" : "#0e8a96",
      white: dark ? "#e9e2e7" : "#5c5360",
      brightBlack: dark ? "#6f6070" : "#8a7f8c",
      brightRed: "#ff8fa0",
      brightGreen: "#7fe0bb",
      brightYellow: "#ffd98a",
      brightBlue: "#8ccaff",
      brightMagenta: "#ff9cbc",
      brightCyan: "#9be3ea",
      brightWhite: dark ? "#ffffff" : "#2a2130",
    };
  }

  // ghostty-web 的终端打开后不支持换配色（源码里明确写了），所以在 Terminal.prototype.open 前面套一层：
  // 打开在工作台卡片里的终端先换成 C.le. 配色；应用自带的终端面板不受影响。模块地址跟随 OpenClaw 打包文件名。
  function patchGhostty(): Promise<void> {
    if (!ghosttyPatchPromise) {
      ghosttyPatchPromise = import(deps.ghosttyModuleUrl)
        .then((mod: { Terminal?: GhosttyTerminalCtor }) => {
          const ctor = mod.Terminal;
          if (!ctor || ctor.prototype.pkThemed) {
            return;
          }
          const open = ctor.prototype.open;
          ctor.prototype.open = function (this: GhosttyTerminalProto, parent?: Node): unknown {
            try {
              const host =
                parent instanceof Node
                  ? ((parent.getRootNode() as { host?: Element }).host ?? null)
                  : null;
              if (host?.closest(".pk-wb-term")) {
                this.options.theme = { ...this.options.theme, ...terminalTheme() };
              }
            } catch {
              /* ghostty-web internals vary by build; theme injection is best-effort. */
            }
            return open.call(this, parent);
          };
          ctor.prototype.pkThemed = true;
        })
        .catch(() => {});
    }
    return ghosttyPatchPromise;
  }

  function terminalType(
    data: string,
    options: TerminalTypeOptions = {},
  ): Promise<TerminalOpenResult | undefined> {
    const activeTab = (): TerminalTab | undefined =>
      terminalEl?.tabs.find((t) => t.id === terminalEl?.activeId);
    const writable = (tab: TerminalTab | undefined): boolean =>
      Boolean(tab?.gatewaySessionId && tab.status === "live" && !tab.cancelled);
    // 本会话还没有终端：人点出来的运行 / 在终端中打开 先给本会话开一个，再等它就绪（不自动开别的会话的）。
    if (!terminalEl) {
      session.want(deps.getState().key);
      if (!options.wait) {
        return terminalType(data, { ...options, wait: true }).catch((): undefined => {
          deps.toast("终端还没准备好");
          return undefined;
        });
      }
    }
    if (!options.wait) {
      const tab = activeTab();
      if (writable(tab) && tab?.gatewaySessionId) {
        return client
          .request("terminal.input", { sessionId: tab.gatewaySessionId, data })
          .catch(() => undefined);
      }
      deps.toast("终端还没准备好");
      return Promise.resolve(undefined);
    }
    const hostState = deps.getState();
    const expectedRoot = options.root ?? hostState.root;
    const expectedKey = options.sessionKey ?? hostState.key;
    const deadline =
      performance.now() + Math.min(30000, Math.max(100, Number(options.timeoutMs) || 10000));
    return (async (): Promise<TerminalOpenResult | undefined> => {
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const current = deps.getState();
        if (
          current.root !== expectedRoot ||
          current.key !== expectedKey ||
          deps.currentSessionKey() !== expectedKey
        ) {
          throw new Error("项目或会话已切换，请在当前工作台重新运行");
        }
        if (options.active !== undefined && current.active !== options.active) {
          throw new Error("当前文件已切换，运行已取消");
        }
        if (!current.visible || !current.panelOpen || current.panelTab !== "terminal") {
          throw new Error("终端已收起，运行已取消");
        }
        if (!terminalAvailable()) {
          throw new Error("终端未开启，无法运行");
        }
        const tab = activeTab();
        // The production panel marks a tab live before terminal.open resolves.
        // A real gatewaySessionId is assigned by adoptSession only after that RPC.
        if (terminalEl?.isConnected && writable(tab) && tab?.gatewaySessionId) {
          return client.request("terminal.input", { sessionId: tab.gatewaySessionId, data });
        }
        if (terminalEl?.errorText && !terminalEl.booting) {
          throw new Error(terminalEl.errorText);
        }
        if (tab?.status === "exited") {
          throw new Error("当前终端已退出，请新建终端后运行");
        }
        if (performance.now() >= deadline) {
          throw new Error("终端连接超时，请重试");
        }
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 40);
        });
      }
    })();
  }

  function terminalCd(path: string): void {
    deps.togglePanel("terminal", true);
    const delay = (terminalEl?.tabs.length ?? 0) ? 50 : 1200;
    setTimeout(() => {
      void terminalType(" cd " + deps.shellQuote(deps.absolute(path)) + "\r");
    }, delay);
  }

  return {
    client,
    liveTerminalIds,
    activeTerminalId,
    parkTerminal,
    handleBeforeUnload,
    terminalCard,
    terminalAvailable,
    getTerminalElement,
    createTerminalElement,
    clearTerminalElement,
    terminalTheme,
    patchGhostty,
    terminalType,
    terminalCd,
  };
}

/* ───────── 面板：终端 / 问题 ───────── */

/** Monaco's `editor.getModelMarkers` marker shape (severity: 8 = error, 4 = warning). */
export interface MonacoMarker {
  severity: number;
  message: string;
  startLineNumber: number;
  startColumn: number;
  endColumn: number;
  resource: { path: string };
}

/** Minimal Monaco surface this module reads (markers only). */
export interface MonacoLike {
  editor: {
    getModelMarkers: (filter: Record<string, unknown>) => MonacoMarker[];
  };
}

/** Options accepted by the host's `openFile` when jumping to a Problems-list entry. */
export interface OpenFileOptions {
  pinned?: boolean;
  line?: number;
  column?: number;
  length?: number;
}

/** Host state the bottom panel reads (narrowed from the full workbench state). */
export interface WorkbenchPanelHostState {
  panelTab: string;
  panelOpen: boolean;
  panelHeight: number;
  info: FsStatusInfo | null;
  mode: string;
  agentId?: string;
}

/** Collaborators the bottom panel needs; all injected, none read from globals. */
export interface WorkbenchPanelDeps {
  panelHead: HTMLElement;
  panelBody: HTMLElement;
  el: ElFactory;
  icon: IconFactory;
  button: (iconName: string, label: string, onClick: () => void) => HTMLElement;
  getState: () => WorkbenchPanelHostState;
  setPanelTab: (tab: string) => void;
  togglePanel: (tab: string, open: boolean) => void;
  getMonaco: () => MonacoLike | undefined;
  terminalBridge: WorkbenchTerminalBridge;
  isLightTheme: () => boolean;
  basename: (path: string) => string;
  dirname: (path: string) => string;
  fileIcon: (name: string, kind: string) => HTMLElement;
  openFile: (path: string, options: OpenFileOptions) => void;
  getInnerHeight: () => number;
  resizePanel: (height: number) => void;
}

/** Renders the bottom panel's tab bar, resize/collapse actions, and the active tab's
 *  body (the terminal, or the Problems list derived from Monaco's model markers). */
export function renderPanel(deps: WorkbenchPanelDeps): void {
  const state = deps.getState();
  deps.panelHead.replaceChildren();
  const tabs = deps.el("div", "pk-wb-panel__tabs");
  const monaco = deps.getMonaco();
  const markers = monaco ? monaco.editor.getModelMarkers({}) : [];
  const errors = markers.filter((m) => m.severity === 8).length;
  const warns = markers.filter((m) => m.severity === 4).length;
  const tabDefs: ReadonlyArray<readonly [string, string]> = [
    ["terminal", "终端"],
    ["problems", "问题"],
  ];
  for (const [id, label] of tabDefs) {
    const t = deps.el(
      "button",
      "pk-wb-panel__tab" + (state.panelTab === id ? " is-active" : ""),
      label,
    );
    t.type = "button";
    if (id === "problems" && markers.length) {
      t.append(deps.el("span", "pk-wb-count", String(errors + warns || markers.length)));
    }
    t.addEventListener("click", () => {
      deps.setPanelTab(id);
      renderPanel(deps);
    });
    tabs.append(t);
  }
  const acts = deps.el("div", "pk-wb-panel__acts");
  const innerHeight = deps.getInnerHeight();
  const expanded = state.panelHeight > innerHeight * 0.5;
  acts.append(
    deps.button(expanded ? "chevron-down" : "chevron-up", "放大 / 还原", () => {
      deps.resizePanel(expanded ? 260 : Math.round(innerHeight * 0.62));
      renderPanel(deps);
    }),
    deps.button("close", "收起面板", () => deps.togglePanel(state.panelTab, false)),
  );
  deps.panelHead.append(tabs, acts);
  if (!state.panelOpen) {
    return;
  }
  const bridge = deps.terminalBridge;
  const existingTerminalEl = bridge.getTerminalElement();
  for (const child of Array.from(deps.panelBody.children)) {
    if (child !== existingTerminalEl?.parentElement) {
      child.remove();
    }
  }
  const termBox = existingTerminalEl?.parentElement ?? null;
  if (state.panelTab === "terminal") {
    if (!bridge.terminalAvailable()) {
      if (termBox) {
        termBox.hidden = true;
      }
      const card = deps.el("div", "pk-wb-empty pk-wb-empty--terminal");
      card.append(
        deps.icon("terminal", "pk-wb-empty__icon"),
        deps.el("p", "", "终端还没开启。"),
        deps.el(
          "p",
          "pk-wb-msg",
          "需要在网关配置里打开 gateway.terminal.enabled，再重启网关。终端只在这台电脑的窗口里出现，配对的手机上不会显示。",
        ),
      );
      deps.panelBody.append(card);
      return;
    }
    let terminalEl = existingTerminalEl;
    if (!terminalEl) {
      const card = deps.el("div", "pk-wb-empty pk-wb-empty--terminal");
      if (bridge.terminalCard(card)) {
        deps.panelBody.append(card);
        return;
      }
      void bridge.patchGhostty();
      const box = deps.el("div", "pk-wb-term");
      const agentId = state.info?.agentId ?? state.mode;
      const themeMode = deps.isLightTheme() ? "light" : "dark";
      terminalEl = bridge.createTerminalElement(agentId, themeMode);
      box.append(terminalEl);
      deps.panelBody.append(box);
    }
    const parent = terminalEl.parentElement;
    if (parent) {
      parent.hidden = false;
    }
  } else {
    if (termBox) {
      termBox.hidden = true;
    }
    const list = deps.el("div", "pk-wb-problems");
    if (!markers.length) {
      list.append(deps.el("p", "pk-wb-msg", "没有发现问题。（只检查打开过的文件）"));
    }
    const byFile = new Map<string, MonacoMarker[]>();
    for (const m of markers) {
      const p = m.resource.path.replace(/^\//, "");
      const bucket = byFile.get(p);
      if (bucket) {
        bucket.push(m);
      } else {
        byFile.set(p, [m]);
      }
    }
    for (const [p, items] of byFile) {
      const head = deps.el("div", "pk-wb-problems__file");
      head.append(
        deps.fileIcon(deps.basename(p), "file"),
        deps.el("span", "", deps.basename(p)),
        deps.el("small", "", deps.dirname(p)),
        deps.el("span", "pk-wb-count", String(items.length)),
      );
      list.append(head);
      const sorted = [...items].toSorted(
        (a, b) => b.severity - a.severity || a.startLineNumber - b.startLineNumber,
      );
      for (const m of sorted) {
        const row = deps.el("button", "pk-wb-problem");
        row.type = "button";
        const sevIcon = m.severity === 8 ? "error" : m.severity === 4 ? "warning" : "info";
        row.append(
          deps.icon(sevIcon, "is-sev-" + String(m.severity)),
          deps.el("span", "", m.message),
          deps.el("small", "", "[" + m.startLineNumber + ", " + m.startColumn + "]"),
        );
        row.addEventListener("click", () =>
          deps.openFile(p, {
            pinned: true,
            line: m.startLineNumber,
            column: m.startColumn,
            length: Math.max(0, m.endColumn - m.startColumn),
          }),
        );
        list.append(row);
      }
    }
    deps.panelBody.append(list);
  }
}
