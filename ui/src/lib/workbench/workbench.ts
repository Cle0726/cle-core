/**
 * Workbench — part 1: imports, DI ports, shared state, small helpers.
 *
 * Ported from laolao-workbench.js (lines 1–550). Every helper here is a
 * pure function or an explicit factory — nothing runs just by importing
 * this module. Side-effecting concerns from the source (fetching the file
 * icon manifest, publishing editor/terminal context, wiring the mode
 * detection loop) are deferred to functions the mount lifecycle calls
 * explicitly; they are not invoked at module load.
 *
 * Parts 2 and 3 are appended below the `__WB_PART2_APPEND__` marker by
 * later workers — keep every top-level declaration in this file exported
 * so they can be imported from the barrel.
 */

import type {
  EditorPort,
  FileIconMap,
  FileTreeEntry,
  FileTreeListing,
  GitChangeStatus,
  GitStatus,
  NoticeAction,
  NoticePort,
  PersistedTabs,
  PlatformInfo,
  ReferenceFolder,
  SideView,
  TabKind,
  WorkbenchClock,
  WorkbenchDocument,
  WorkbenchGateway,
  WorkbenchState,
  WorkbenchStorage,
  WorkbenchStore,
} from "./types.ts";

/** Aggregate DI surface the factories in this module draw from. Callers
 *  (the mount lifecycle added in part 3) assemble the concrete adapters
 *  once and thread this through instead of touching a global. */
export interface WorkbenchDeps {
  gateway: WorkbenchGateway;
  doc: WorkbenchDocument;
  storage: WorkbenchStorage;
  clock: WorkbenchClock;
  editor: EditorPort;
  notice: NoticePort;
  platform: PlatformInfo;
}

/* ───────── Constants ───────── */

export const WORKBENCH_MODES = new Set(["project", "learning", "unrestricted", "metre"]);
export const WORKBENCH_MODE_NAMES: Record<string, string> = {
  project: "项目模式",
  learning: "学习模式",
  unrestricted: "无限模式",
  metre: "Metre",
};
export const TEXT_FILE_SIZE_LIMIT = 8 * 1024 * 1024;

/* ───────── Small helpers ───────── */

export function el(doc: WorkbenchDocument, tag: string, cls?: string, text?: string): HTMLElement {
  const node = doc.createElement(tag);
  if (cls) {
    node.className = cls;
  }
  if (text != null) {
    node.textContent = text;
  }
  return node;
}

export function icon(doc: WorkbenchDocument, name: string, extra?: string): HTMLElement {
  const node = el(doc, "i", "codicon codicon-" + name + (extra ? " " + extra : ""));
  node.setAttribute("aria-hidden", "true");
  return node;
}

export function button(
  doc: WorkbenchDocument,
  name: string,
  title: string,
  onClick?: (event: MouseEvent) => void,
  cls = "pk-wb-icon",
): HTMLButtonElement {
  const node = el(doc, "button", cls) as HTMLButtonElement;
  node.type = "button";
  node.title = title;
  node.setAttribute("aria-label", title);
  node.append(icon(doc, name));
  if (onClick) {
    node.addEventListener("click", onClick);
  }
  return node;
}

/** JSON-aware wrapper over a storage port, namespaced under `pinkie.wb.*`
 *  (mirrors the upstream `store` helper). */
export function createStore(storage: WorkbenchStorage): WorkbenchStore {
  return {
    get<T>(key: string, fallback: T): T {
      try {
        const value = storage.getItem("pinkie.wb." + key);
        return value == null ? fallback : (JSON.parse(value) as T);
      } catch {
        return fallback;
      }
    },
    set<T>(key: string, value: T): void {
      try {
        storage.setItem("pinkie.wb." + key, JSON.stringify(value));
      } catch {
        /* quota or serialization error: not fatal, the in-memory state still has the value */
      }
    },
  };
}

export function basename(path: string): string {
  const parts = String(path).split("/").filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : String(path);
}

export function dirname(path: string): string {
  const parts = String(path).split("/");
  parts.pop();
  return parts.join("/");
}

export function join(a: string, b: string): string {
  return a ? a.replace(/\/$/, "") + "/" + b : b;
}

export function shellQuote(value: string): string {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

export function debounce<Args extends unknown[]>(
  clock: WorkbenchClock,
  fn: (...args: Args) => void,
  ms: number,
): (...args: Args) => void {
  let timer: number | undefined;
  return (...args: Args) => {
    if (timer != null) {
      clock.clearTimeout(timer);
    }
    timer = clock.setTimeout(() => fn(...args), ms);
  };
}

/** ⌥⌘B on macOS; Ctrl+Alt+B elsewhere (checked by scan code, not by the
 *  platform-specific modifier the label implies). */
export function benchKey(platform: PlatformInfo, event: KeyboardEvent): boolean {
  return (
    event.code === "KeyB" &&
    event.altKey &&
    !event.shiftKey &&
    (platform.isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
  );
}

export function keyLabel(platform: PlatformInfo, label: string): string {
  if (platform.isMac) {
    return label;
  }
  return label.replace(/⌘/g, "Ctrl+").replace(/⇧/g, "Shift+").replace(/⌥/g, "Alt+");
}

/** Shape of the injected gateway-request wrapper, bound to a session-key
 *  getter so callers never pass it by hand. */
export type RpcFn = <T = unknown>(
  method: string,
  params?: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<T>;

export function createRpc(
  deps: Pick<WorkbenchDeps, "gateway">,
  getSessionKey: () => string,
): RpcFn {
  return function rpc<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 20000,
  ): Promise<T> {
    return deps.gateway.request<T>(method, { sessionKey: getSessionKey(), ...params }, timeoutMs);
  };
}

export function createToast(notice: NoticePort): (message: string, action?: NoticeAction) => void {
  return (message, action) => notice.show(message, action);
}

/* ───────── File icons ───────── */

/** Picks the material-icon-theme asset id for a tree/tab entry. Pure: the
 *  manifest is passed in rather than read off a module-level variable, so
 *  it renders the same whether or not the manifest has loaded yet. */
export function fileIcon(
  doc: WorkbenchDocument,
  baseUrl: string,
  iconMap: FileIconMap | null,
  name: string,
  kind: "file" | "dir",
  open: boolean,
  isRoot: boolean,
): HTMLImageElement {
  let id = kind === "dir" ? (open ? "folder-open" : "folder") : "file";
  if (iconMap) {
    const lower = name.toLowerCase();
    if (kind === "dir") {
      id = isRoot
        ? open
          ? iconMap.rootFolderExpanded
          : iconMap.rootFolder
        : open
          ? (iconMap.folderNamesExpanded[lower] ?? iconMap.folderExpanded)
          : (iconMap.folderNames[lower] ?? iconMap.folder);
    } else {
      let fileId = iconMap.fileNames[lower];
      if (!fileId) {
        const parts = lower.split(".");
        for (let i = 1; i < parts.length && !fileId; i++) {
          fileId = iconMap.fileExtensions[parts.slice(i).join(".")];
        }
      }
      id = fileId ?? iconMap.file;
    }
  }
  const img = el(doc, "img", "pk-wb-ficon") as HTMLImageElement;
  img.alt = "";
  img.draggable = false;
  img.src = baseUrl + id + ".svg";
  const handleError = (): void => {
    img.removeEventListener("error", handleError);
    img.src = baseUrl + (kind === "dir" ? "folder" : "file") + ".svg";
  };
  img.addEventListener("error", handleError);
  return img;
}

/** Fetches the file-icon manifest. Call this explicitly from the mount
 *  lifecycle — importing this module must not trigger any network call. */
export async function loadFileIconMap(
  fetchImpl: (url: string) => Promise<{ json(): Promise<FileIconMap> }>,
  manifestUrl: string,
): Promise<FileIconMap | null> {
  try {
    const response = await fetchImpl(manifestUrl);
    return await response.json();
  } catch {
    return null;
  }
}

/* ───────── Shared state ───────── */

export function createInitialWorkbenchState(store: WorkbenchStore): WorkbenchState {
  const state: WorkbenchState = {
    visible: false,
    mode: "",
    key: "",
    info: null,
    root: "",
    referenceFolders: [],
    view: store.get<SideView>("view", "explorer"),
    sideOpen: store.get("sideOpen", true),
    sideWidth: store.get("sideWidth", 220),
    chatWidth: store.get("chatWidth", 380),
    panelHeight: store.get("panelHeight", 220),
    panelOpen: store.get("panelOpen", false),
    panelTab: "terminal",
    tree: new Map(),
    expanded: new Set(),
    selected: "",
    tabs: [],
    active: "",
    git: null,
    files: null,
    filesAt: 0,
    ext: {
      items: null,
      query: "",
      filter: "all",
      open: "",
      brew: null,
      brewQuery: "",
      busy: false,
    },
    search: {
      query: "",
      replace: "",
      caseSensitive: false,
      wholeWord: false,
      regex: false,
      include: "",
      exclude: "",
      showReplace: false,
      showFilters: false,
      results: null,
      busy: false,
    },
  };
  applyLayoutVersionMigration(state, store);
  return state;
}

/** One-time default-layout squeeze; a user who already dragged the sashes
 *  keeps whatever width they picked. */
export function applyLayoutVersionMigration(state: WorkbenchState, store: WorkbenchStore): void {
  if (store.get("layoutVersion", 0) >= 2) {
    return;
  }
  state.sideWidth = Math.min(state.sideWidth, 228);
  state.chatWidth = Math.min(state.chatWidth, 420);
  store.set("sideWidth", state.sideWidth);
  store.set("chatWidth", state.chatWidth);
  store.set("layoutVersion", 2);
}

/** Tracks files a Metre run has temporarily made read-only. Kept separate
 *  from `WorkbenchState` because it is only ever read/written by the Metre
 *  integration, not by the tree/tab rendering this module owns. */
export interface WorkbenchHeldFiles {
  extraStatus: Map<string, string>;
  held: Map<string, string>;
}

export function createHeldFilesTracker(): WorkbenchHeldFiles {
  return { extraStatus: new Map(), held: new Map() };
}

export function heldOf(
  tracker: WorkbenchHeldFiles,
  path: string,
  absolute: (p: string) => string,
): string {
  if (!path) {
    return "";
  }
  return tracker.held.get(path) ?? tracker.held.get(absolute(path)) ?? "";
}

export type {
  FileTreeEntry,
  FileTreeListing,
  GitChangeStatus,
  GitStatus,
  PersistedTabs,
  ReferenceFolder,
};

/* ───────── Activity-bar view config ───────── */

export interface ViewConfig {
  icon: string;
  title: string;
  key: string;
}

export const WORKBENCH_VIEWS: Record<SideView, ViewConfig> = {
  explorer: { icon: "files", title: "资源管理器", key: "⇧⌘E" },
  search: { icon: "search", title: "搜索", key: "⇧⌘F" },
  scm: { icon: "source-control", title: "源代码管理", key: "⌃⇧G" },
  extensions: { icon: "extensions", title: "扩展", key: "⇧⌘X" },
};

export const WORKBENCH_VIEW_LABEL: Record<SideView, string> = {
  explorer: "文件",
  search: "搜索",
  scm: "Git",
  extensions: "扩展",
};

/* ───────── Tabs-bar overflow ─────────
 * Pure DOM measurement: called by the mount lifecycle on scroll/resize, no
 * DOM observer / ResizeObserver wiring lives in this module — the caller
 * owns observing and simply invokes this on each tick. */
export function updateTabsOverflow(tabsList: HTMLElement, tabsMore: HTMLElement): void {
  const overflowing = tabsList.scrollWidth - tabsList.clientWidth > 1;
  const left = tabsList.scrollLeft;
  tabsList.classList.toggle("is-clip-start", overflowing && left > 1);
  tabsList.classList.toggle(
    "is-clip-end",
    overflowing && left < tabsList.scrollWidth - tabsList.clientWidth - 1,
  );
  tabsMore.hidden = !overflowing;
}

/* ───────── File tree ───────── */

/** Collapses staged+unstaged git changes to one status per path, preferring
 *  a conflict (`C`) and preferring the unstaged status otherwise — mirrors
 *  the upstream `gitDecorations` reduction. */
export function gitDecorations(git: GitStatus | null): Map<string, GitChangeStatus> {
  const map = new Map<string, GitChangeStatus>();
  for (const change of git?.changes ?? []) {
    const prev = map.get(change.path);
    if (!prev || change.status === "C" || (!change.staged && prev !== "C")) {
      map.set(change.path, change.status);
    }
  }
  return map;
}

export type TreeRow =
  | { section: string }
  | { error: string; depth: number }
  | {
      entry: FileTreeEntry;
      depth: number;
      open: boolean;
      deco?: GitChangeStatus;
      referenceRoot?: boolean;
    };

export interface VisibleRowsOptions {
  /** Fetches (and caches into `state.tree`) a directory listing that is not
   *  yet known. Fire-and-forget: the caller re-renders once it resolves. */
  ensureDirLoaded: (path: string) => void;
}

/** Flattens the expanded file tree (plus the "参考资料" reference-folder
 *  section) into the rows the side panel renders, in source order. Pure
 *  given the current state snapshot; any directory missing from
 *  `state.tree` is kicked off via `ensureDirLoaded` as a side effect but
 *  simply omitted from this pass's rows (the next render picks it up). */
export function visibleRows(state: WorkbenchState, options: VisibleRowsOptions): TreeRow[] {
  const rows: TreeRow[] = [];
  const decos = gitDecorations(state.git);
  const walk = (dir: string, depth: number): void => {
    const entries = state.tree.get(dir);
    if (!entries) {
      if (state.expanded.has(dir)) {
        options.ensureDirLoaded(dir);
      }
      return;
    }
    if (!Array.isArray(entries)) {
      rows.push({ error: entries.error, depth });
      return;
    }
    for (const entry of entries) {
      const open = entry.kind === "dir" && state.expanded.has(entry.path);
      let deco = decos.get(entry.path);
      if (entry.kind === "dir" && !deco) {
        for (const [path, status] of decos) {
          if (path.startsWith(entry.path + "/")) {
            deco = status === "D" ? "M" : status;
            break;
          }
        }
      }
      rows.push({ entry, depth, open, deco });
      if (open) {
        walk(entry.path, depth + 1);
      }
    }
  };
  if (state.info?.bound) {
    walk("", 0);
  }
  const references: ReferenceFolder[] = [];
  if (state.info?.workspaceRoot && (!state.info.bound || state.info.workspaceRoot !== state.root)) {
    references.push({
      path: state.info.workspaceRoot,
      name: (WORKBENCH_MODE_NAMES[state.info.agentId ?? ""] ?? "当前模式") + "工作区",
    });
  }
  for (const folder of state.referenceFolders) {
    if (folder.path !== state.root && !references.some((item) => item.path === folder.path)) {
      references.push(folder);
    }
  }
  rows.push({ section: "参考资料" });
  for (const folder of references) {
    const open = state.expanded.has(folder.path);
    rows.push({
      entry: { name: folder.name || basename(folder.path), path: folder.path, kind: "dir" },
      depth: 0,
      open,
      referenceRoot: true,
    });
    if (open) {
      walk(folder.path, 1);
    }
  }
  return rows;
}

export interface RenderTreeOptions extends VisibleRowsOptions {
  doc: WorkbenchDocument;
  iconBaseUrl: string;
  iconMap: FileIconMap | null;
  /** True once a path's tab is dirty — drawn as the modified-dot decoration. */
  isDirty: (path: string) => boolean;
  onOpenProject: () => void;
  onNewFile: () => void;
  onBrowseReferenceFolder: () => void;
}

/** Rebuilds the `.pk-wb-tree` row list inside `sideBody` from the current
 *  state. Only touches DOM under `sideBody`; never reads/writes anything
 *  module-global. Row interaction wiring (click/drag/rename) beyond what
 *  lines 1–550 of the source define is left for a later part to extend. */
export function renderTree(
  sideBody: HTMLElement,
  state: WorkbenchState,
  options: RenderTreeOptions,
): void {
  if (state.view !== "explorer" || !state.sideOpen) {
    return;
  }
  const list = sideBody.querySelector(".pk-wb-tree");
  if (!list) {
    return;
  }
  const { doc } = options;
  const rows = visibleRows(state, options);
  const frag = doc.createElement("div");
  const emptyRoot = state.tree.get("");
  if (
    !state.info?.bound ||
    (!(Array.isArray(emptyRoot) && emptyRoot.length) && !(emptyRoot && !Array.isArray(emptyRoot)))
  ) {
    const empty = el(doc, "div", "pk-wb-empty");
    if (!state.info?.bound) {
      const openProjectBtn = el(
        doc,
        "button",
        "pk-wb-btn pk-wb-open-project",
        "打开项目文件夹…",
      ) as HTMLButtonElement;
      openProjectBtn.type = "button";
      openProjectBtn.addEventListener("click", options.onOpenProject);
      empty.append(
        el(doc, "p", "", "打开项目文件夹，在项目里写代码、运行和管理 Git。"),
        openProjectBtn,
      );
    } else {
      const newFileBtn = el(doc, "button", "pk-wb-btn", "新建文件") as HTMLButtonElement;
      newFileBtn.type = "button";
      newFileBtn.addEventListener("click", options.onNewFile);
      empty.append(el(doc, "p", "", "这个文件夹还是空的。"), newFileBtn);
    }
    frag.append(empty);
  }
  for (const row of rows) {
    if ("section" in row) {
      const heading = el(doc, "div", "pk-wb-reference-head");
      heading.append(
        el(doc, "span", "", row.section),
        button(
          doc,
          "folder-opened",
          "浏览其他文件夹（不切换项目）",
          options.onBrowseReferenceFolder,
        ),
      );
      frag.append(heading);
      continue;
    }
    if ("error" in row) {
      const errorRow = el(doc, "div", "pk-wb-row pk-wb-row--error", row.error);
      errorRow.style.setProperty("--depth", String(row.depth));
      frag.append(errorRow);
      continue;
    }
    const { entry, depth, open, deco, referenceRoot } = row;
    const item = el(doc, "div", "pk-wb-row");
    item.setAttribute("role", "treeitem");
    item.tabIndex = -1;
    item.dataset.path = entry.path;
    item.dataset.kind = entry.kind;
    item.style.setProperty("--depth", String(depth));
    if (referenceRoot) {
      item.classList.add("is-reference-root");
      item.title = entry.path;
    }
    if (entry.kind === "dir") {
      item.setAttribute("aria-expanded", String(open));
    }
    if (deco) {
      item.dataset.gitStatus = deco;
    }
    if (options.isDirty(entry.path)) {
      item.classList.add("is-dirty");
    }
    item.append(
      fileIcon(
        doc,
        options.iconBaseUrl,
        options.iconMap,
        entry.name,
        entry.kind,
        open,
        Boolean(referenceRoot),
      ),
      el(doc, "span", "pk-wb-row__label", entry.name),
    );
    frag.append(item);
  }
  list.replaceChildren(...Array.from(frag.childNodes));
}

/* ───────── Resource-manager data loading ─────────
 * `loadDir`/`refreshTree` fetch directory listings over the injected RPC
 * port. Staleness is guarded by an `isCurrent` check the caller supplies
 * (bound to its own session/root/generation counters), mirroring the
 * upstream pattern where a session switch or unmount must discard a reply
 * that arrives after the fact. */

export interface TreeLoadContext {
  rpc: RpcFn;
  state: WorkbenchState;
  isCurrent: () => boolean;
}

export async function loadDir(ctx: TreeLoadContext, path: string): Promise<FileTreeEntry[]> {
  try {
    const result = await ctx.rpc<{ entries: FileTreeListing }>("pinkie.fs.list", { path });
    if (ctx.isCurrent()) {
      ctx.state.tree.set(path, result.entries);
    }
    return Array.isArray(result.entries) ? result.entries : [];
  } catch (error) {
    if (ctx.isCurrent()) {
      ctx.state.tree.set(path, { error: error instanceof Error ? error.message : String(error) });
    }
    return [];
  }
}

export async function refreshTree(ctx: TreeLoadContext, onDone: () => void): Promise<void> {
  const dirs = ["", ...[...ctx.state.expanded].toSorted()];
  await Promise.all(
    dirs.map(async (dir) => {
      if (dir === "" || ctx.state.tree.has(dir)) {
        await loadDir(ctx, dir);
      }
    }),
  );
  onDone();
}

/* ───────── Session tab persistence ─────────
 * Round-trips the open-tab list and expanded-dir set through the storage
 * port, keyed by project root, so a reload restores the same editor layout
 * for that project (mirrors the upstream persistTabs/restoreTabs pair). */

export function persistTabs(workbenchStore: WorkbenchStore, state: WorkbenchState): void {
  if (!state.root) {
    return;
  }
  const persisted: PersistedTabs = {
    tabs: state.tabs
      .filter((tab) => tab.kind !== "diff" && tab.kind !== "page")
      .map((tab) => tab.path)
      .slice(0, 30),
    active: state.active.startsWith("page:") ? "" : state.active,
  };
  workbenchStore.set("tabs." + state.root, persisted);
  workbenchStore.set("expanded." + state.root, [...state.expanded].slice(0, 300));
}

/** Re-creates pending tabs for the paths saved under the current root and
 *  hands activation of the previously-active one (or the first saved tab)
 *  to the caller's `activate` — this module never owns tab activation,
 *  that belongs to whichever part wires up the editor. */
export function restoreTabs(
  workbenchStore: WorkbenchStore,
  state: WorkbenchState,
  activateTab: (path: string) => void | Promise<void>,
): void {
  const saved = workbenchStore.get<PersistedTabs | null>("tabs." + state.root, null);
  if (!saved?.tabs?.length) {
    return;
  }
  for (const path of saved.tabs) {
    state.tabs.push({ path, name: basename(path), kind: "pending", pinned: true });
  }
  const active = saved.tabs.includes(saved.active) ? saved.active : saved.tabs[0];
  void activateTab(active);
}

/* ───────── Welcome pane ─────────
 * Shown in the editor host when there is no active tab, or when the
 * current session's `pinkie.fs.status` call failed (state.info.error). */

export interface RenderWelcomeOptions {
  doc: WorkbenchDocument;
  onOpenProject: () => void;
}

export function renderWelcome(
  welcomeEl: HTMLElement,
  state: WorkbenchState,
  options: RenderWelcomeOptions,
): void {
  const { doc } = options;
  welcomeEl.replaceChildren();
  if (state.info?.error) {
    welcomeEl.append(el(doc, "p", "pk-wb-welcome__error", "连不上工作台：" + state.info.error));
    return;
  }
  const modeName = WORKBENCH_MODE_NAMES[state.mode] ?? state.mode;
  welcomeEl.append(el(doc, "p", "pk-wb-welcome__title", modeName));
  if (!state.info?.bound) {
    const openProjectBtn = el(
      doc,
      "button",
      "pk-wb-btn pk-wb-open-project",
      "打开项目文件夹…",
    ) as HTMLButtonElement;
    openProjectBtn.type = "button";
    openProjectBtn.addEventListener("click", options.onOpenProject);
    welcomeEl.append(el(doc, "p", "", "打开一个项目文件夹，开始在这里写代码。"), openProjectBtn);
  } else {
    welcomeEl.append(el(doc, "p", "", "从左侧资源管理器里选一个文件开始。"));
  }
}

/* ───────── Breadcrumbs ─────────
 * One clickable segment per path component of the active tab, letting the
 * user jump to any ancestor directory in the explorer. */

export interface CrumbSegment {
  label: string;
  /** Path of the directory/file this segment represents (empty string for the project root). */
  path: string;
  isLast: boolean;
}

export function crumbSegments(path: string): CrumbSegment[] {
  if (!path) {
    return [];
  }
  const parts = path.split("/").filter(Boolean);
  const segments: CrumbSegment[] = [];
  let acc = "";
  for (let i = 0; i < parts.length; i++) {
    acc = acc ? acc + "/" + parts[i] : parts[i];
    segments.push({ label: parts[i], path: acc, isLast: i === parts.length - 1 });
  }
  return segments;
}

export interface RenderCrumbsOptions {
  doc: WorkbenchDocument;
  onSegmentClick: (path: string) => void;
}

export function renderCrumbs(
  crumbsEl: HTMLElement,
  activePath: string,
  options: RenderCrumbsOptions,
): void {
  const { doc } = options;
  crumbsEl.replaceChildren();
  const segments = crumbSegments(activePath);
  if (!segments.length) {
    crumbsEl.hidden = true;
    return;
  }
  crumbsEl.hidden = false;
  for (const segment of segments) {
    if (segment.isLast) {
      crumbsEl.append(el(doc, "span", "pk-wb-crumb pk-wb-crumb--current", segment.label));
      continue;
    }
    const btn = el(doc, "button", "pk-wb-crumb", segment.label) as HTMLButtonElement;
    btn.type = "button";
    const segmentPath = segment.path;
    btn.addEventListener("click", () => options.onSegmentClick(segmentPath));
    crumbsEl.append(btn, el(doc, "span", "pk-wb-crumb__sep", "›"));
  }
}

/* ───────── Tabs: lookup, location, open ─────────
 * Ported from laolao-workbench.js (lines ~938–959). Tab objects themselves
 * are typed in `types.ts`; this module only ever names their shape via an
 * indexed-access alias so it never has to guess at (or duplicate) that
 * interface. */

export type WorkbenchTab = WorkbenchState["tabs"][number];

export function findTab(state: WorkbenchState, path: string): WorkbenchTab | undefined {
  return state.tabs.find((tab) => tab.path === path);
}

export interface FileLocation {
  name: string;
  root: string;
  relative: string;
}

/** Resolves which root (the bound project, the mode's workspace, or a
 *  reference folder) a path belongs under, and the label/relative path to
 *  show for it. A path that isn't absolute is assumed to already be
 *  relative to the bound project. */
export function fileLocation(state: WorkbenchState, file: string): FileLocation {
  if (!file.startsWith("/")) {
    return { name: state.info?.name ?? "当前项目", root: "", relative: file };
  }
  const modeLabel = (WORKBENCH_MODE_NAMES[state.info?.agentId ?? ""] ?? "当前模式") + "工作区";
  const roots: ReferenceFolder[] = [
    { path: state.root, name: state.info?.bound ? (state.info.name ?? "") : modeLabel },
    { path: state.info?.workspaceRoot ?? "", name: modeLabel },
    ...state.referenceFolders,
  ];
  const found = roots
    .filter(
      (root) =>
        root.path && (file === root.path || file.startsWith(root.path.replace(/\/$/, "") + "/")),
    )
    .toSorted((a, b) => b.path.length - a.path.length)[0];
  if (found) {
    return {
      name: found.name || basename(found.path),
      root: found.path,
      relative: file.slice(found.path.length).replace(/^\//, ""),
    };
  }
  const parent = dirname(file);
  return { name: basename(parent) || "/", root: parent, relative: basename(file) };
}

export interface OpenFileOptions {
  /** Opens as the single reusable preview tab (shown in italics) instead of
   *  pinning a new one — mirrors VS Code's single-click-in-tree behavior. */
  preview?: boolean;
  pinned?: boolean;
  line?: number;
  column?: number;
  length?: number;
  focus?: boolean;
}

export interface OpenFileContext {
  state: WorkbenchState;
  /** Loads (if needed) and switches the editor/preview pane to `path`. */
  activate: (path: string, options?: OpenFileOptions) => void | Promise<void>;
  /** Releases a tab's model/resources when it is replaced in place rather
   *  than closed through `closeTab`. */
  disposeTab: (tab: WorkbenchTab) => void;
}

function borrowsModel(candidate: WorkbenchTab, source: WorkbenchTab): boolean {
  return (
    Boolean(source.model) &&
    candidate.kind === "diff" &&
    candidate.modified === source.model &&
    !candidate.modifiedOwned
  );
}

export function openFile(
  ctx: OpenFileContext,
  path: string,
  options: OpenFileOptions = {},
): void | Promise<void> {
  if (!path) {
    return undefined;
  }
  const tab = findTab(ctx.state, path);
  if (!tab) {
    const previewTab = options.preview
      ? ctx.state.tabs.find(
          (candidate) =>
            !candidate.pinned &&
            candidate.kind !== "diff" &&
            !candidate.dirty &&
            !ctx.state.tabs.some((other) => borrowsModel(other, candidate)),
        )
      : undefined;
    const created: WorkbenchTab = {
      path,
      name: basename(path),
      kind: "pending",
      pinned: !options.preview,
    };
    if (previewTab) {
      const index = ctx.state.tabs.indexOf(previewTab);
      ctx.disposeTab(previewTab);
      ctx.state.tabs.splice(index, 1, created);
    } else {
      const index = ctx.state.tabs.findIndex((candidate) => candidate.path === ctx.state.active);
      ctx.state.tabs.splice(index < 0 ? ctx.state.tabs.length : index + 1, 0, created);
    }
  } else if (options.pinned) {
    tab.pinned = true;
  }
  return ctx.activate(path, options);
}

/** Converts a preview tab into a pinned one (double-click in the tree). */
export function pinTab(state: WorkbenchState, path: string): boolean {
  const tab = findTab(state, path);
  if (tab && !tab.pinned) {
    tab.pinned = true;
    return true;
  }
  return false;
}

/* ───────── Tab content loading ─────────
 * Ported from laolao-workbench.js (lines ~960–991). Model creation itself
 * is Monaco-specific and owned by code-editor.ts, so `loadTab` only owns
 * the RPC round-trip and the plain-data parts of a tab (kind/size/mtime/
 * readOnly); it hands the decoded text content to `openTextModel` (one of
 * this context's injected callbacks) instead of touching `window.monaco`
 * directly. Same for the per-model dirty-tracking hookup in `trackModel`. */

export interface LoadTabContext {
  rpc: RpcFn;
  /** True for a path the source treats as a notebook (`.ipynb`) rather than
   *  plain text — kept as an injected predicate so this module never grows
   *  a hardcoded notebook-format assumption beyond the one regex. */
  isNotebookPath: (path: string) => boolean;
  /** Creates (or replaces) the editor model for a text tab and returns an
   *  opaque handle this module stores on `tab.model` — never inspects it
   *  beyond passing it back into `openTextModel`/`disposeTextModel`. */
  openTextModel: (path: string, content: string, eol: "lf" | "crlf") => unknown;
}

export async function loadTab(ctx: LoadTabContext, tab: WorkbenchTab): Promise<void> {
  tab.kind = "loading";
  try {
    const result = await ctx.rpc<{
      kind: string;
      content?: string;
      eol?: "lf" | "crlf";
      mtimeMs?: number;
      size?: number;
      readOnly?: boolean;
      dataUrl?: string;
    }>("pinkie.fs.read", { path: tab.path }, 30000);
    tab.mtimeMs = result.mtimeMs;
    tab.size = result.size;
    tab.readOnly = Boolean(result.readOnly);
    // .ipynb isn't opened as plain text — the notebook view (cells, run) owns it.
    if (ctx.isNotebookPath(tab.path) && result.kind === "text") {
      tab.kind = "notebook";
      return;
    }
    if (result.kind === "text") {
      tab.kind = "text";
      tab.eol = result.eol;
      tab.model = ctx.openTextModel(tab.path, result.content ?? "", result.eol ?? "lf");
      tab.saved = undefined;
      tab.dirty = false;
      if (result.dataUrl) {
        tab.dataUrl = result.dataUrl;
      }
    } else {
      tab.kind = result.kind as TabKind;
      tab.dataUrl = result.dataUrl;
    }
  } catch (error) {
    tab.kind = "error";
    tab.error = error instanceof Error ? error.message : String(error);
  }
}

export interface TrackModelContext {
  /** Fires whenever the model's dirty bit flips, so the caller can
   *  re-render tabs/tree. The `trackModel`/`model.onDidChangeContent`
   *  listener itself lives in code-editor.ts; this module only decides
   *  *when* a tab counts as dirty from the version ids it is given. */
  onDirtyChange: (tab: WorkbenchTab, dirty: boolean) => void;
}

/** Updates `tab.dirty`/`tab.pinned` from a model's current vs. last-saved
 *  version id, mirroring the upstream `trackModel` comparison. Call this
 *  from the editor port's content-change callback with both ids; it does
 *  not subscribe to anything itself. */
export function noteModelVersion(
  ctx: TrackModelContext,
  tab: WorkbenchTab,
  currentVersionId: unknown,
): void {
  const dirty = currentVersionId !== tab.saved;
  if (!tab.pinned) {
    tab.pinned = true;
  }
  if (dirty !== tab.dirty) {
    tab.dirty = dirty;
    ctx.onDirtyChange(tab, dirty);
  }
}

/** Releases a tab's held resources when it is replaced in place (not via
 *  `closeTab`) — e.g. swapped out for a fresh preview tab in `openFile`. */
export function disposeTab(tab: WorkbenchTab, disposeModel: (tab: WorkbenchTab) => void): void {
  disposeModel(tab);
}

/* ───────── Active-tab switching ─────────
 * Ported from laolao-workbench.js (lines ~992–1064: `activate`, `flashLine`,
 * `renderPreview`, `size`). Monaco/DOM specifics are behind the injected
 * `ActivateContext` callbacks — this module only sequences *which* callback
 * runs for a tab's `kind`, and the staleness (`isCurrent`) guard around the
 * async `loadTab` step, mirroring the upstream closure-captured session/root
 * check. */

export function absolutePath(state: WorkbenchState, path: string): string {
  if (path.startsWith("/")) {
    return path;
  }
  return state.root.replace(/\/$/, "") + (path ? "/" + path : "");
}

export interface ActivateContext {
  state: WorkbenchState;
  loadTab: (tab: WorkbenchTab) => Promise<void>;
  renderTabs: () => void;
  renderCrumbs: () => void;
  renderTree: () => void;
  renderStatus: () => void;
  hideNotice: () => void;
  persistTabs: () => void;
  /** Delegates to the file-tree module's expand/scroll-into-view logic —
   *  not this module's concern, so it is always taken as a callback. */
  revealInTree: (path: string) => void;
  /** True once a Metre run has made this path read-only for the duration of
   *  its hold (see `WorkbenchHeldFiles`); empty string means not held. */
  heldOf: (path: string) => string;
  /** Shows the top-of-editor notice bar (e.g. the held-file banner). */
  showBar: (message: string) => void;
  /** Captures/restores the live editor's view state (scroll position,
   *  cursor) onto `tab.viewState` — Monaco-specific, so injected. */
  saveViewState: (tab: WorkbenchTab) => void;
  restoreViewState: (tab: WorkbenchTab) => void;
  setEditorModel: (tab: WorkbenchTab) => void;
  setEditorReadOnly: (readOnly: boolean) => void;
  revealAndSelect: (line: number, column: number, length: number) => void;
  focusEditor: () => void;
  /** True while the host surface is visible/focused and wants editor focus
   *  (mirrors the upstream `state.visible && wanted()` check). */
  wantsFocus: () => boolean;
  openNotebook: (tab: WorkbenchTab) => void | Promise<void>;
  renderPageTab: (tab: WorkbenchTab) => void;
  setDiffModel: (tab: WorkbenchTab) => void;
  setDiffReadOnly: (readOnly: boolean) => void;
  renderPreview: (tab: WorkbenchTab) => void;
  showEditorPane: (pane: "text" | "diff" | "preview" | "welcome" | "none") => void;
  /** Pushes `path` onto whatever "recently opened" tracking the caller
   *  keeps (upstream `remember`) — not this module's state. */
  remember: (path: string) => void;
}

export async function activate(
  ctx: ActivateContext,
  path: string,
  options: OpenFileOptions = {},
): Promise<void> {
  const { state } = ctx;
  const tab = findTab(state, path);
  if (!tab) {
    return;
  }
  const activeKey = state.key;
  const activeRoot = state.root;
  const isCurrent = (): boolean =>
    state.key === activeKey &&
    state.root === activeRoot &&
    state.active === path &&
    findTab(state, path) === tab;
  const prev = findTab(state, state.active);
  if (prev) {
    ctx.saveViewState(prev);
  }
  state.active = path;
  state.selected = path.startsWith("diff:") ? state.selected : path;
  if (tab.kind === "pending") {
    ctx.renderTabs();
    await ctx.loadTab(tab);
    if (!isCurrent()) {
      return;
    }
  }
  ctx.renderTabs();
  ctx.renderCrumbs();
  ctx.renderTree();
  ctx.hideNotice();
  ctx.showEditorPane("none");
  if (tab.kind !== "diff" && tab.kind !== "error" && tab.kind !== "page") {
    ctx.remember(path);
  }
  if (tab.kind === "text") {
    if (!isCurrent()) {
      return;
    }
    ctx.showEditorPane("text");
    ctx.setEditorModel(tab);
    ctx.setEditorReadOnly(Boolean(tab.readOnly || ctx.heldOf(tab.path)));
    ctx.restoreViewState(tab);
    if (options.line) {
      ctx.revealAndSelect(options.line, options.column ?? 1, options.length ?? 0);
    }
    if (options.focus !== false && state.visible && ctx.wantsFocus()) {
      ctx.focusEditor();
    }
  } else if (tab.kind === "notebook") {
    ctx.showEditorPane("preview");
    await ctx.openNotebook(tab);
  } else if (tab.kind === "page") {
    ctx.showEditorPane("preview");
    ctx.renderPageTab(tab);
  } else if (tab.kind === "diff") {
    if (!isCurrent()) {
      return;
    }
    ctx.showEditorPane("diff");
    ctx.setDiffModel(tab);
    ctx.setDiffReadOnly(Boolean(ctx.heldOf(tab.source ?? "")));
  } else {
    ctx.renderPreview(tab);
  }
  ctx.renderStatus();
  ctx.persistTabs();
  const heldWhy = ctx.heldOf(tab.kind === "diff" ? (tab.source ?? "") : path);
  if (heldWhy) {
    ctx.showBar(heldWhy);
  }
  if (state.view === "explorer" && !path.startsWith("diff:") && !path.startsWith("page:")) {
    ctx.revealInTree(path);
  }
}

export interface FlashLineContext {
  addFlashDecoration: (line: number) => unknown;
  clearFlashDecoration: (handle: unknown) => void;
  clock: WorkbenchClock;
}

/** Briefly highlights `line` after a jump-to-reference — a decoration
 *  added then cleared ~1.4s later, matching the upstream timing. */
export function flashLine(ctx: FlashLineContext, line: number): void {
  const handle = ctx.addFlashDecoration(line);
  ctx.clock.setTimeout(() => ctx.clearFlashDecoration(handle), 1400);
}

export function formatSize(bytes: number): string {
  if (bytes >= 1048576) {
    return (bytes / 1048576).toFixed(1) + " MB";
  }
  if (bytes >= 1024) {
    return (bytes / 1024).toFixed(1) + " KB";
  }
  return bytes + " B";
}

export interface RenderPreviewOptions {
  doc: WorkbenchDocument;
  /** Renders the decoded image into the preview host; the host clears its
   *  own children before calling this (preview.hidden toggling and
   *  replaceChildren live in the mount lifecycle, not here). */
  onImageLoaded: (naturalWidth: number, naturalHeight: number) => void;
  onOpenWithSystemDefault: () => void;
}

/** Builds the DOM for a non-text tab's preview card (image / loading /
 *  binary-too-large / error). Returns the fragment; the caller swaps it
 *  into the preview host — this module never reaches outside the node it
 *  builds. */
export function renderPreview(tab: WorkbenchTab, options: RenderPreviewOptions): HTMLElement {
  const { doc } = options;
  const card = el(doc, "div", "pk-wb-preview__card");
  if (tab.kind === "image" && tab.dataUrl) {
    const img = el(doc, "img", "pk-wb-preview__img") as HTMLImageElement;
    img.src = tab.dataUrl;
    img.alt = tab.name;
    const meta = el(doc, "p", "pk-wb-preview__meta");
    img.addEventListener("load", () => {
      meta.textContent =
        img.naturalWidth + " × " + img.naturalHeight + " · " + formatSize(tab.size ?? 0);
      options.onImageLoaded(img.naturalWidth, img.naturalHeight);
    });
    const wrap = el(doc, "div", "pk-wb-preview");
    wrap.append(img, meta);
    return wrap;
  }
  if (tab.kind === "loading") {
    card.append(el(doc, "div", "pk-wb-spinner"), el(doc, "p", "", "正在打开…"));
    return card;
  }
  const kindMessages: Partial<Record<TabKind, string>> = {
    binary: "这是二进制文件，工作台不直接显示。",
    "too-large": "文件超过 8 MB，工作台里不打开。",
    error: tab.error || "打不开这个文件。",
  };
  const text = kindMessages[tab.kind] ?? "打不开这个文件。";
  card.append(
    icon(doc, tab.kind === "error" ? "warning" : "file-binary", "pk-wb-preview__icon"),
    el(doc, "p", "", text),
  );
  if (tab.kind !== "error") {
    const openBtn = button(
      doc,
      "link-external",
      "用系统默认程序打开",
      options.onOpenWithSystemDefault,
      "pk-wb-btn",
    );
    openBtn.textContent = "用系统默认程序打开";
    card.append(openBtn);
  }
  return card;
}

/* ───────── Tree: expand/collapse, reveal, context menu ─────────
 * Ported from laolao-workbench.js (lines ~564–667: `toggleDir`,
 * `revealInTree`, `treeEvents`, `treeMenu`, `absolute`, `readOnlyPath`,
 * `copyText`). DOM event wiring and the actual context-menu widget stay
 * behind injected callbacks (`showMenu`, `copyToClipboard`) — this module
 * only decides which menu items apply and which path/dir a DOM event
 * resolves to. */

export interface ToggleDirContext {
  state: WorkbenchState;
  treeLoad: TreeLoadContext;
  renderTree: () => void;
  persistTabs: () => void;
}

export async function toggleDir(
  ctx: ToggleDirContext,
  path: string,
  force?: boolean,
): Promise<void> {
  const open = force ?? !ctx.state.expanded.has(path);
  if (open) {
    ctx.state.expanded.add(path);
    if (!ctx.state.tree.has(path)) {
      await loadDir(ctx.treeLoad, path);
    }
  } else {
    ctx.state.expanded.delete(path);
  }
  ctx.renderTree();
  ctx.persistTabs();
}

export function isReadOnlyPath(state: WorkbenchState, path: string): boolean {
  return (
    !state.info?.unrestricted &&
    path.startsWith("/") &&
    path !== state.root &&
    !path.startsWith(state.root.replace(/\/$/, "") + "/")
  );
}

export interface RevealInTreeContext {
  state: WorkbenchState;
  treeLoad: TreeLoadContext;
  store: WorkbenchStore;
  renderTree: () => void;
  /** Scrolls the now-rendered row for `path` into view; a no-op if the row
   *  isn't in the DOM (e.g. the explorer view isn't showing). */
  scrollRowIntoView: (path: string) => void;
}

/** Expands every ancestor of `path` (registering a new reference-folder
 *  root first if `path` falls outside the bound project and every known
 *  reference folder) and selects it. */
export async function revealInTree(ctx: RevealInTreeContext, path: string): Promise<void> {
  const { state } = ctx;
  let base = "";
  let relative = path;
  if (path.startsWith("/")) {
    const candidates = [
      state.info?.workspaceRoot,
      ...state.referenceFolders.map((item) => item.path),
    ].filter((candidate): candidate is string => Boolean(candidate));
    base =
      candidates.find((root) => path === root || path.startsWith(root.replace(/\/$/, "") + "/")) ??
      dirname(path);
    if (!candidates.includes(base)) {
      state.referenceFolders.push({ path: base, name: basename(base) || base });
      state.referenceFolders = state.referenceFolders.slice(-8);
      ctx.store.set("references." + (state.info?.agentId ?? ""), state.referenceFolders);
    }
    state.expanded.add(base);
    if (!state.tree.has(base)) {
      await loadDir(ctx.treeLoad, base);
    }
    relative = path.slice(base.length).replace(/^\//, "");
  }
  const parts = relative.split("/");
  parts.pop();
  let acc = base;
  for (const part of parts) {
    acc = join(acc, part);
    state.expanded.add(acc);
    if (!state.tree.has(acc)) {
      await loadDir(ctx.treeLoad, acc);
    }
  }
  state.selected = path;
  ctx.renderTree();
  ctx.scrollRowIntoView(path);
}

export interface TreeMenuItem {
  label: string;
  iconName: string;
  key?: string;
  run: () => void;
}
export type TreeMenuEntry = TreeMenuItem | "-";

export interface TreeMenuContext {
  state: WorkbenchState;
  openFile: (path: string) => void;
  askAboutFile: (path: string) => void;
  terminalCd: (path: string) => void;
  revealInFinder: (path: string) => void;
  copyText: (text: string) => void;
  startRename: (path: string) => void;
  trashPath: (path: string) => void;
  newEntry: (dir: string, kind: "file" | "dir") => void;
  refreshAll: () => void;
}

/** Builds the right-click menu entries for a tree row (or the tree root
 *  when `path` is empty), mirroring the upstream `treeMenu` item list. The
 *  caller (DOM wiring) hands this to whatever menu-widget it owns. */
export function buildTreeMenuItems(
  ctx: TreeMenuContext,
  path: string,
  kind: "file" | "dir",
): TreeMenuEntry[] {
  const dir = kind === "dir" ? path : dirname(path);
  const readOnly = isReadOnlyPath(ctx.state, path);
  const items: TreeMenuEntry[] = readOnly
    ? []
    : [
        { label: "新建文件…", iconName: "new-file", run: () => ctx.newEntry(dir, "file") },
        { label: "新建文件夹…", iconName: "new-folder", run: () => ctx.newEntry(dir, "dir") },
      ];
  if (path) {
    items.push(
      "-",
      ...(kind === "file"
        ? [
            { label: "打开", iconName: "go-to-file", run: () => ctx.openFile(path) },
            {
              label: "让碧琪看看这个文件",
              iconName: "comment-discussion",
              run: () => ctx.askAboutFile(path),
            },
          ]
        : [{ label: "在终端中打开", iconName: "terminal", run: () => ctx.terminalCd(path) }]),
      { label: "在访达中显示", iconName: "folder-opened", run: () => ctx.revealInFinder(path) },
      "-",
      {
        label: "复制路径",
        iconName: "copy",
        key: "⌥⌘C",
        run: () => ctx.copyText(absolutePath(ctx.state, path)),
      },
      { label: "复制相对路径", iconName: "copy", key: "⌥⇧⌘C", run: () => ctx.copyText(path) },
      ...(!readOnly
        ? ([
            "-",
            { label: "重命名…", iconName: "edit", key: "F2", run: () => ctx.startRename(path) },
            { label: "删除", iconName: "trash", key: "⌘⌫", run: () => ctx.trashPath(path) },
          ] as TreeMenuEntry[])
        : []),
    );
  } else {
    items.push(
      "-",
      { label: "在访达中显示项目", iconName: "folder-opened", run: () => ctx.revealInFinder("") },
      { label: "刷新", iconName: "refresh", run: () => ctx.refreshAll() },
    );
  }
  return items;
}

/* ───────── Inline tree editing: new entry, rename, move, trash ─────────
 * Ported from laolao-workbench.js (lines ~669–745: `inlineInput`,
 * `newEntry`, `startRename`, `movePath`, `trashPath`, `confirmTwice`). The
 * ghost row / input element is built here (pure DOM) but insertion point
 * and focus timing stay with the caller, same split as `renderTree`. */

export interface InlineInputOptions {
  doc: WorkbenchDocument;
  /** Selects the name up to (not including) the extension, like a rename
   *  dialog, instead of the whole value. */
  selectStem?: boolean;
}

/** Appends a text input to `row` pre-filled with `initial`; calls `onDone`
 *  exactly once, with the trimmed value when the input was committed
 *  (Enter or blur) and actually changed, or `null` on Escape / no change. */
export function inlineInput(
  row: HTMLElement,
  initial: string,
  onDone: (value: string | null) => void,
  options: InlineInputOptions,
): HTMLInputElement {
  const input = el(options.doc, "input", "pk-wb-inline") as HTMLInputElement;
  input.value = initial;
  input.spellcheck = false;
  let done = false;
  const finish = (commit: boolean): void => {
    if (done) {
      return;
    }
    done = true;
    const value = input.value.trim();
    input.remove();
    onDone(commit && value && value !== initial ? value : null);
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    }
    event.stopPropagation();
  });
  input.addEventListener("blur", () => finish(true));
  row.append(input);
  input.focus();
  if (options.selectStem) {
    const dot = initial.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 ? dot : initial.length);
  } else {
    input.select();
  }
  return input;
}

/** Rejects names containing a path separator, drive-letter colon, or `..`
 *  segment — shared by the new-entry and rename validators (the former
 *  additionally allows `/` to create nested paths in one go, so it is not
 *  folded into this helper). */
export function hasInvalidNameChars(name: string, allowSlash: boolean): boolean {
  const pattern = allowSlash ? /[\\:]/ : /[\\:/]/;
  if (pattern.test(name)) {
    return true;
  }
  return allowSlash ? name.split("/").some((part) => part === ".." || part === "") : name === "..";
}

export interface NewEntryContext {
  state: WorkbenchState;
  rpc: RpcFn;
  treeLoad: TreeLoadContext;
  toast: (message: string) => void;
  renderTree: () => void;
  refreshGit: () => void;
  openFile: (path: string) => void;
  /** Clears the cached "files for @-mention" list so it is rebuilt lazily
   *  next time it's needed (mirrors `state.files = null`). */
  invalidateFilesCache: () => void;
}

export async function createEntry(
  ctx: NewEntryContext,
  dir: string,
  kind: "file" | "dir",
  name: string,
): Promise<void> {
  if (hasInvalidNameChars(name, true)) {
    ctx.toast("名字里不能有 \\ : 或 ..");
    return;
  }
  const path = join(dir, name);
  try {
    await ctx.rpc("pinkie.fs.touch", { path, kind });
    await loadDir(ctx.treeLoad, dir);
    if (name.includes("/")) {
      await refreshTree(ctx.treeLoad, () => {
        /* tree cache refreshed; caller's renderTree below reflects it */
      });
    }
    ctx.state.selected = path;
    ctx.renderTree();
    ctx.refreshGit();
    ctx.invalidateFilesCache();
    if (kind === "file") {
      ctx.openFile(path);
    }
  } catch (error) {
    ctx.toast(error instanceof Error ? error.message : String(error));
  }
}

export interface RenameValidation {
  ok: boolean;
  error?: string;
}

/** Validates a proposed rename target before `movePath` is called — kept
 *  pure/separate from the DOM-bound `startRename` so it is trivial to test. */
export function validateRename(name: string): RenameValidation {
  if (hasInvalidNameChars(name, false)) {
    return { ok: false, error: "名字里不能有 / \\ : 或 .." };
  }
  return { ok: true };
}

export interface MovePathContext {
  state: WorkbenchState;
  rpc: RpcFn;
  treeLoad: TreeLoadContext;
  toast: (message: string) => void;
  renderTree: () => void;
  renderTabs: () => void;
  renderCrumbs: () => void;
  refreshGit: () => void;
  invalidateFilesCache: () => void;
  /** Re-points a tab (and its editor model, via the injected callback) at
   *  its new path when a rename/move affects an open or descendant tab. */
  retargetTabModel: (tab: WorkbenchTab, nextPath: string) => void;
}

export async function movePath(ctx: MovePathContext, from: string, to: string): Promise<void> {
  const { state } = ctx;
  try {
    await ctx.rpc("pinkie.fs.rename", { from, to });
    for (const tab of state.tabs) {
      if (tab.path === from || tab.path.startsWith(from + "/")) {
        const next = to + tab.path.slice(from.length);
        if (state.active === tab.path) {
          state.active = next;
        }
        const prevPath = tab.path;
        tab.path = next;
        tab.name = basename(next);
        if (tab.model) {
          ctx.retargetTabModel(tab, prevPath);
        }
      }
    }
    if (state.expanded.has(from)) {
      state.expanded.delete(from);
      state.expanded.add(to);
    }
    await loadDir(ctx.treeLoad, dirname(from));
    if (dirname(to) !== dirname(from)) {
      await loadDir(ctx.treeLoad, dirname(to));
    }
    state.selected = to;
    ctx.renderTree();
    ctx.renderTabs();
    ctx.renderCrumbs();
    ctx.refreshGit();
    ctx.invalidateFilesCache();
  } catch (error) {
    ctx.toast(error instanceof Error ? error.message : String(error));
  }
}

export interface TrashPathContext {
  state: WorkbenchState;
  rpc: RpcFn;
  treeLoad: TreeLoadContext;
  toast: (message: string) => void;
  renderTree: () => void;
  refreshGit: () => void;
  invalidateFilesCache: () => void;
  closeTab: (path: string, force: boolean) => void;
  showUndoToast: (message: string, undo: () => void) => void;
}

export async function trashPath(ctx: TrashPathContext, path: string): Promise<void> {
  const affected = ctx.state.tabs.filter(
    (tab) => tab.path === path || tab.path.startsWith(path + "/"),
  );
  try {
    const result = await ctx.rpc<{ trashId: string }>("pinkie.fs.trash", { path });
    for (const tab of affected) {
      ctx.closeTab(tab.path, true);
    }
    await loadDir(ctx.treeLoad, dirname(path));
    ctx.renderTree();
    ctx.refreshGit();
    ctx.invalidateFilesCache();
    ctx.showUndoToast("已把「" + basename(path) + "」放进碧琪的回收站", () => {
      ctx
        .rpc("pinkie.fs.restore", { trashId: result.trashId })
        .then(async () => {
          await loadDir(ctx.treeLoad, dirname(path));
          ctx.renderTree();
          ctx.refreshGit();
          ctx.toast("已恢复「" + basename(path) + "」");
        })
        .catch((error: unknown) =>
          ctx.toast(error instanceof Error ? error.message : String(error)),
        );
    });
  } catch (error) {
    ctx.toast(error instanceof Error ? error.message : String(error));
  }
}

/** "Press again to confirm" used instead of a modal for destructive
 *  project-mode actions: the first call shows `message` and arms a 4s
 *  window; a second call inside that window disarms and returns true. */
export function createConfirmTwice(
  toast: (message: string) => void,
): (id: string, message: string) => boolean {
  const armed = new Map<string, number>();
  return (id, message) => {
    const at = armed.get(id);
    if (at != null && Date.now() - at < 4000) {
      armed.delete(id);
      return true;
    }
    armed.set(id, Date.now());
    toast(message);
    return false;
  };
}

/* ───────── Tabs bar, breadcrumbs, welcome pane rendering ─────────
 * Ported from laolao-workbench.js (lines ~1092–1191: `renderTabs` (full
 * version, superseding the simpler PART 1 draft left for later parts to
 * extend), `renderCrumbs` (full version), `renderWelcome` (full version),
 * `remember`). PART 1 already defined a `renderCrumbs`/`renderWelcome`
 * pair for the no-tabs-yet bootstrap case; these are the richer versions
 * once tabs, diff/page kinds, and recents exist, so they are named
 * distinctly (`renderTabsBar`, `renderActiveCrumbs`, `renderWelcomePane`)
 * rather than redeclaring the PART 1 exports. */

export interface TabsBarContext {
  doc: WorkbenchDocument;
  state: WorkbenchState;
  platform: PlatformInfo;
  iconBaseUrl: string;
  iconMap: FileIconMap | null;
  heldOf: (path: string) => string;
  onActivate: (path: string) => void;
  onPin: (path: string) => void;
  onClose: (path: string) => void;
  onCloseOthers: (tab: WorkbenchTab) => void;
  onCloseToRight: (tab: WorkbenchTab) => void;
  onCloseSaved: () => void;
  onCopyPath: (path: string) => void;
  onRevealInExplorer: (path: string) => void;
  onShowTabContextMenu: (
    items: Array<{ label: string; key?: string; run: () => void } | "-">,
    x: number,
    y: number,
  ) => void;
  /** Extra tab-bar-trailing-actions contributed by the editor-integration
   *  module (e.g. "compare with last commit", "preview in browser") — kept
   *  as a factory list instead of this module reaching into a plugin
   *  registry directly. */
  trailingActions: (tab: WorkbenchTab | undefined) => HTMLElement[];
}

/** Rebuilds the open-tabs strip. Mirrors the upstream `renderTabs`
 *  (dedup-by-name directory suffix, diff-title split, read-only lock,
 *  close button, click/dblclick/middle-click/context-menu wiring) but
 *  leaves DOM container lookup (`tabsList`, `tabsActions`, overflow
 *  update, `actTerminal` on-state) to the caller, since those elements are
 *  owned by the mount lifecycle, not this module. */
export function renderTabsBar(tabsList: HTMLElement, options: TabsBarContext): void {
  const { doc, state } = options;
  const names = new Map<string, number>();
  for (const tab of state.tabs) {
    names.set(tab.name, (names.get(tab.name) ?? 0) + 1);
  }
  const frag = doc.createElement("div");
  for (const tab of state.tabs) {
    const node = el(doc, "div", "pk-wb-tab");
    node.setAttribute("role", "tab");
    node.dataset.path = tab.path;
    node.title = tab.kind === "diff" ? (tab.title ?? "") : absolutePath(state, tab.path);
    node.setAttribute("aria-selected", String(tab.path === state.active));
    if (tab.path === state.active) {
      node.classList.add("is-active");
    }
    if (!tab.pinned) {
      node.classList.add("is-preview");
    }
    if (tab.dirty) {
      node.classList.add("is-dirty");
    }
    node.append(
      tab.kind === "diff"
        ? icon(doc, "diff", "pk-wb-tab__diff")
        : tab.kind === "page"
          ? icon(doc, tab.icon ?? "settings", "pk-wb-tab__diff")
          : fileIcon(doc, options.iconBaseUrl, options.iconMap, tab.name, "file", false, false),
    );
    // Diff tab titles split into "name（compared-against）": name stays unabbreviated, the parenthetical shrinks first.
    const versusMatch = tab.kind === "diff" ? /^(.*)（([^（）]+)）$/.exec(tab.title ?? "") : null;
    const label = el(
      doc,
      "span",
      "pk-wb-tab__label",
      versusMatch
        ? versusMatch[1]
        : tab.kind === "diff" || tab.kind === "page"
          ? (tab.title ?? tab.name)
          : tab.name,
    );
    node.append(label);
    if (versusMatch) {
      node.classList.add("is-diff");
      node.append(el(doc, "span", "pk-wb-tab__vs", versusMatch[2]));
    }
    if ((names.get(tab.name) ?? 0) > 1 && tab.kind !== "diff") {
      const loc = fileLocation(state, tab.path);
      node.append(el(doc, "span", "pk-wb-tab__dir", dirname(loc.relative) || loc.name));
    }
    const heldWhy = options.heldOf(tab.path);
    if (tab.readOnly || heldWhy) {
      const lock = icon(doc, "lock", "pk-wb-tab__readonly");
      lock.title = heldWhy || "参考文件 · 只读";
      node.append(lock);
    }
    const close = button(
      doc,
      "close",
      "关闭（" + keyLabel(options.platform, "⌘W") + "）",
      (event) => {
        event.stopPropagation();
        options.onClose(tab.path);
      },
      "pk-wb-tab__close",
    );
    node.append(close);
    node.addEventListener("click", () => options.onActivate(tab.path));
    node.addEventListener("dblclick", () => options.onPin(tab.path));
    node.addEventListener("auxclick", (event) => {
      if ((event as MouseEvent).button === 1) {
        options.onClose(tab.path);
      }
    });
    node.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      const mouse = event as MouseEvent;
      options.onShowTabContextMenu(
        [
          { label: "关闭", key: "⌘W", run: () => options.onClose(tab.path) },
          { label: "关闭其他", run: () => options.onCloseOthers(tab) },
          { label: "关闭右侧", run: () => options.onCloseToRight(tab) },
          { label: "关闭已保存的", run: () => options.onCloseSaved() },
          "-",
          ...(tab.kind !== "diff"
            ? [
                { label: "复制路径", run: () => options.onCopyPath(tab.path) },
                { label: "在资源管理器中显示", run: () => options.onRevealInExplorer(tab.path) },
              ]
            : []),
        ],
        mouse.clientX,
        mouse.clientY,
      );
    });
    frag.append(node);
  }
  tabsList.replaceChildren(...Array.from(frag.childNodes));
  tabsList.querySelector(".is-active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** Full breadcrumb row once there is an active tab: a leading root segment
 *  for the owning project/reference folder, then one segment per path
 *  component, each clickable to reveal that ancestor in the explorer. */
export interface ActiveCrumbsOptions {
  doc: WorkbenchDocument;
  iconBaseUrl: string;
  iconMap: FileIconMap | null;
  onRootClick: (root: string) => void;
  onSegmentClick: (prefix: string, isLast: boolean) => void;
}

export function renderActiveCrumbs(
  crumbsEl: HTMLElement,
  state: WorkbenchState,
  options: ActiveCrumbsOptions,
): void {
  const { doc } = options;
  const tab = findTab(state, state.active);
  crumbsEl.replaceChildren();
  crumbsEl.hidden = !tab;
  if (!tab) {
    return;
  }
  if (tab.kind === "diff" || tab.kind === "page") {
    crumbsEl.append(
      icon(doc, tab.kind === "page" ? (tab.icon ?? "settings") : "diff"),
      el(doc, "span", "pk-wb-crumb", tab.title ?? tab.name),
    );
    return;
  }
  const loc = fileLocation(state, tab.path);
  const parts = loc.relative.split("/").filter(Boolean);
  if (loc.root) {
    const rootBtn = el(
      doc,
      "button",
      "pk-wb-crumb pk-wb-crumb--root",
      loc.name,
    ) as HTMLButtonElement;
    rootBtn.type = "button";
    rootBtn.title = loc.root;
    rootBtn.addEventListener("click", () => options.onRootClick(loc.root));
    crumbsEl.append(rootBtn, icon(doc, "chevron-right", "pk-wb-crumb__sep"));
  }
  parts.forEach((part, i) => {
    if (i) {
      crumbsEl.append(icon(doc, "chevron-right", "pk-wb-crumb__sep"));
    }
    const segBtn = el(doc, "button", "pk-wb-crumb") as HTMLButtonElement;
    segBtn.type = "button";
    const isLast = i === parts.length - 1;
    if (isLast) {
      segBtn.append(
        fileIcon(doc, options.iconBaseUrl, options.iconMap, part, "file", false, false),
      );
    }
    segBtn.append(el(doc, "span", "", part));
    const prefix =
      (loc.root ? loc.root.replace(/\/$/, "") + "/" : "") + parts.slice(0, i + 1).join("/");
    segBtn.title = absolutePath(state, prefix);
    segBtn.addEventListener("click", () => options.onSegmentClick(prefix, isLast));
    crumbsEl.append(segBtn);
  });
}

export function remember(store: WorkbenchStore, root: string, path: string): void {
  const key = "recent." + root;
  store.set(key, [path, ...store.get<string[]>(key, []).filter((p) => p !== path)].slice(0, 20));
}

/* ───────── Closing tabs ─────────
 * Ported from laolao-workbench.js (lines ~1066–1091: `emitModel`,
 * `closeTab`, `closeAllTabs`). `disposeTab` (model/diff-model release) was
 * already ported above alongside tab-content loading; this section adds
 * the dirty-confirmation guard and the active-tab handoff on close. */

/** Notifies any external listener (editor/terminal integrations outside
 *  this module) that a model was opened/closed/saved — the actual
 *  `dispatchEvent` is left to the caller via `dispatch`, since this module
 *  never touches a global event target itself. */
export function emitModel(
  dispatch: (type: string, detail: Record<string, unknown>) => void,
  type: "open" | "close" | "save",
  tab: WorkbenchTab,
  absolute: string,
): void {
  try {
    dispatch("pinkie:wb-model", { type, path: tab.path, model: tab.model, absolute });
  } catch {
    /* listener-side failure must never block a save/close */
  }
}

export interface CloseTabContext {
  state: WorkbenchState;
  confirmTwice: (id: string, message: string) => boolean;
  platform: PlatformInfo;
  /** Clears the live editor's model if it currently shows this tab's
   *  model/diff-model — Monaco-specific, so injected. */
  clearEditorModelIfActive: (tab: WorkbenchTab) => void;
  disposeTab: (tab: WorkbenchTab) => void;
  activate: (path: string) => void | Promise<void>;
  renderTabs: () => void;
  renderCrumbs: () => void;
  renderWelcome: () => void;
  renderStatus: () => void;
  renderTree: () => void;
  persistTabs: () => void;
}

/** Closes the tab for `path`. A dirty tab needs a second call within the
 *  `confirmTwice` arming window unless `force` is set (mirrors the
 *  upstream double-press-to-discard guard for unsaved changes). */
export function closeTab(ctx: CloseTabContext, path: string, force?: boolean): void {
  const { state } = ctx;
  const tab = findTab(state, path);
  if (!tab) {
    return;
  }
  if (tab.dirty && !force) {
    if (
      !ctx.confirmTwice(
        "close:" + path,
        "「" +
          tab.name +
          "」还没保存。再关一次会放弃改动（" +
          keyLabel(ctx.platform, "⌘S") +
          " 保存）",
      )
    ) {
      return;
    }
  }
  // A comparison can share the source model. Retire borrowers before Monaco
  // releases that model, but only after the dirty-file confirmation succeeds.
  const linked = state.tabs.filter((other) => borrowsModel(other, tab));
  for (const diff of linked) {
    ctx.disposeTab(diff);
    state.tabs.splice(state.tabs.indexOf(diff), 1);
  }
  const index = state.tabs.indexOf(tab);
  ctx.clearEditorModelIfActive(tab);
  ctx.disposeTab(tab);
  state.tabs.splice(index, 1);
  if (state.active === path || linked.some((diff) => diff.path === state.active)) {
    const next = state.tabs[index] ?? state.tabs[index - 1];
    state.active = "";
    if (next) {
      void ctx.activate(next.path);
    } else {
      ctx.renderTabs();
      ctx.renderCrumbs();
      ctx.renderWelcome();
      ctx.renderStatus();
      ctx.renderTree();
    }
  } else {
    ctx.renderTabs();
  }
  ctx.persistTabs();
}

export interface CloseAllTabsContext {
  state: WorkbenchState;
  clearEditorModelIfActive: (tab: WorkbenchTab) => void;
  clearDiffModel: () => void;
  disposeTab: (tab: WorkbenchTab) => void;
  renderTabs: () => void;
  renderCrumbs: () => void;
  renderWelcome: () => void;
  persistTabs: () => void;
}

export function closeAllTabs(ctx: CloseAllTabsContext, force?: boolean): void {
  const { state } = ctx;
  if (state.tabs.some((tab) => tab.kind === "diff")) {
    ctx.clearDiffModel();
  }
  for (const tab of state.tabs) {
    ctx.clearEditorModelIfActive(tab);
    ctx.disposeTab(tab);
  }
  state.tabs = [];
  state.active = "";
  if (!force) {
    ctx.persistTabs();
  }
  ctx.renderTabs();
  ctx.renderCrumbs();
  ctx.renderWelcome();
}

/* ───────── Save, conflict handling, re-sync from disk ─────────
 * Ported from laolao-workbench.js (lines ~1194–1259: `saveActive`,
 * `conflictNotice`, `reloadTab`, `compareWithDisk`, `checkOpenFiles`, the
 * poll/focus wiring). The poll/focus event registration itself is a mount
 * concern (no module-load side effects here); this module only exposes
 * `checkOpenFiles` for the caller to invoke on that cadence. */

export interface SaveActiveContext {
  state: WorkbenchState;
  rpc: RpcFn;
  toast: (message: string) => void;
  heldOf: (path: string) => string;
  /** Runs the editor-integration module's pre-save hook (e.g. format on
   *  save); failures there must never block the save itself. */
  beforeSave: (tab: WorkbenchTab) => Promise<void> | void;
  getModelValue: (tab: WorkbenchTab) => string;
  getModelVersionId: (tab: WorkbenchTab) => unknown;
  renderTabs: () => void;
  renderTree: () => void;
  hideNotice: () => void;
  remember: (path: string) => void;
  emitModel: (type: "save", tab: WorkbenchTab) => void;
  statusFlash: (message: string) => void;
  refreshGit: () => void | Promise<void>;
  conflictNotice: (tab: WorkbenchTab, message: string) => void;
}

/** Saves the active tab (or the "my" side of an open diff tab) to disk via
 *  an optimistic-lock write keyed by `baseMtimeMs`; a conflict/missing-file
 *  error routes to `conflictNotice` instead of the generic toast. */
export async function saveActive(ctx: SaveActiveContext, force?: boolean): Promise<void> {
  const { state } = ctx;
  let tab = findTab(state, state.active);
  if (tab?.kind === "diff" && tab.source) {
    tab = findTab(state, tab.source);
  }
  if (!tab?.model) {
    return;
  }
  const heldWhy = ctx.heldOf(tab.path);
  if (tab.readOnly || heldWhy) {
    ctx.toast(heldWhy || "这是项目外的参考文件；请在当前项目中保存修改。");
    return;
  }
  try {
    await ctx.beforeSave(tab);
  } catch {
    /* pre-save hook failures are non-fatal to the save itself */
  }
  const content = ctx.getModelValue(tab);
  try {
    const version = ctx.getModelVersionId(tab);
    const result = await ctx.rpc<{ mtimeMs: number }>(
      "pinkie.fs.write",
      { path: tab.path, content, baseMtimeMs: tab.mtimeMs, force: Boolean(force) },
      30000,
    );
    tab.mtimeMs = result.mtimeMs;
    tab.saved = version;
    tab.dirty = ctx.getModelVersionId(tab) !== version;
    ctx.renderTabs();
    ctx.renderTree();
    ctx.hideNotice();
    ctx.remember(tab.path);
    ctx.emitModel("save", tab);
    ctx.statusFlash("已保存 " + tab.name);
    ctx.refreshGit();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/别处被修改|不存在/.test(message)) {
      ctx.conflictNotice(tab, message);
    } else {
      ctx.toast("保存失败：" + message);
    }
  }
}

export interface ConflictNoticeContext {
  showBar: (message: string, actions: NoticeAction[]) => void;
  compareWithDisk: (tab: WorkbenchTab) => void | Promise<void>;
  saveActive: (force: boolean) => void | Promise<void>;
  reloadTab: (tab: WorkbenchTab, force: boolean) => void | Promise<void>;
}

export function conflictNotice(
  ctx: ConflictNoticeContext,
  tab: WorkbenchTab,
  message: string,
): void {
  ctx.showBar(message, [
    { label: "比较", run: () => ctx.compareWithDisk(tab) },
    { label: "用我的覆盖", run: () => ctx.saveActive(true) },
    { label: "重新载入（放弃我的改动）", run: () => ctx.reloadTab(tab, true) },
  ]);
}

export interface ReloadTabContext {
  rpc: RpcFn;
  toast: (message: string) => void;
  /** True when the live editor currently shows this tab's model — gates
   *  the view-state save/restore around the content replacement. */
  isEditorShowing: (tab: WorkbenchTab) => boolean;
  saveViewState: () => unknown;
  restoreViewState: (view: unknown) => void;
  replaceModelContent: (tab: WorkbenchTab, content: string) => void;
  getModelVersionId: (tab: WorkbenchTab) => unknown;
  hideNotice: () => void;
  renderTabs: () => void;
  renderTree: () => void;
}

/** Re-reads a text tab from disk and replaces its model content in place
 *  (a single edit operation, so undo history collapses to one step) —
 *  skipped if the tab has unsaved local changes unless `force`. */
export async function reloadTab(
  ctx: ReloadTabContext,
  tab: WorkbenchTab,
  force?: boolean,
): Promise<void> {
  try {
    const result = await ctx.rpc<{ kind: string; content?: string; mtimeMs: number }>(
      "pinkie.fs.read",
      {
        path: tab.path,
      },
      30000,
    );
    if (result.kind !== "text" || !tab.model) {
      return;
    }
    if (tab.dirty && !force) {
      return;
    }
    const showing = ctx.isEditorShowing(tab);
    const view = showing ? ctx.saveViewState() : null;
    ctx.replaceModelContent(tab, result.content ?? "");
    tab.mtimeMs = result.mtimeMs;
    tab.saved = ctx.getModelVersionId(tab);
    tab.dirty = false;
    if (view) {
      ctx.restoreViewState(view);
    }
    ctx.hideNotice();
    ctx.renderTabs();
    ctx.renderTree();
  } catch (error) {
    ctx.toast(error instanceof Error ? error.message : String(error));
  }
}

export interface CompareWithDiskContext {
  rpc: RpcFn;
  toast: (message: string) => void;
  loadMonaco: () => Promise<unknown>;
  createModelFromText: (content: string, path: string) => unknown;
  openDiffTab: (spec: {
    id: string;
    title: string;
    source: string;
    original: unknown;
    modified: unknown;
    modifiedOwned: boolean;
  }) => void | Promise<void>;
}

export async function compareWithDisk(
  ctx: CompareWithDiskContext,
  tab: WorkbenchTab,
): Promise<void> {
  try {
    const disk = await ctx.rpc<{ content?: string }>("pinkie.fs.read", { path: tab.path });
    await ctx.loadMonaco();
    await ctx.openDiffTab({
      id: "diff:disk:" + tab.path,
      title: tab.name + "（磁盘 ↔ 我的）",
      source: tab.path,
      original: ctx.createModelFromText(disk.content ?? "", tab.path),
      modified: tab.model,
      modifiedOwned: false,
    });
  } catch (error) {
    ctx.toast(error instanceof Error ? error.message : String(error));
  }
}

export interface CheckOpenFilesContext {
  state: WorkbenchState;
  rpc: RpcFn;
  isDocumentHidden: () => boolean;
  conflictNotice: (tab: WorkbenchTab, message: string) => void;
  isNoticeHidden: () => boolean;
  reloadTab: (tab: WorkbenchTab, force?: boolean) => void | Promise<void>;
  renderTabs: () => void;
  statusFlash: (message: string) => void;
}

/** Polls every open text tab's mtime and either silently re-syncs it (no
 *  local changes), marks it "gone" (deleted on disk), or raises a conflict
 *  notice (local changes exist too). Guards the `stats` array the gateway
 *  returns: an older gateway, or one that errored, may answer with no
 *  `stats` field at all — treated as "nothing changed" rather than thrown
 *  as a non-iterable error. */
export async function checkOpenFiles(ctx: CheckOpenFilesContext): Promise<void> {
  const { state } = ctx;
  const tabs = state.tabs.filter((tab) => tab.kind === "text" && tab.mtimeMs);
  if (!tabs.length || !state.visible || ctx.isDocumentHidden()) {
    return;
  }
  let stats: Array<{ path: string; exists: boolean; mtimeMs: number }> | undefined;
  try {
    const response = await ctx.rpc<{ stats?: typeof stats }>("pinkie.fs.stat", {
      paths: tabs.map((tab) => tab.path),
    });
    stats = response.stats;
  } catch {
    return;
  }
  // Guard: an absent/non-array `stats` (older gateway, or an error response that still resolved) means "nothing to report", not a crash.
  if (!Array.isArray(stats)) {
    return;
  }
  for (const stat of stats) {
    const tab = findTab(state, stat.path);
    if (!tab || !tab.mtimeMs) {
      continue;
    }
    if (!stat.exists) {
      if (!tab.gone) {
        tab.gone = true;
        ctx.renderTabs();
      }
      continue;
    }
    tab.gone = false;
    if (stat.mtimeMs === tab.mtimeMs) {
      continue;
    }
    if (tab.dirty) {
      if (tab.path === state.active && ctx.isNoticeHidden()) {
        ctx.conflictNotice(tab, "「" + tab.name + "」在别处被修改了，你这里也有没保存的改动。");
      }
      continue;
    }
    await ctx.reloadTab(tab);
    if (tab.path === state.active) {
      ctx.statusFlash("已同步「" + tab.name + "」的最新改动");
    }
  }
}

/* ───────── Git diff tabs & actions ─────────
 * Ported from laolao-workbench.js (lines ~1260–1296: `openDiff`,
 * `openDiffTab`, `refreshGit`, `gitAction`). Monaco model creation for the
 * "base" (last-commit) side is injected the same way as `compareWithDisk`
 * above, and the SCM badge DOM write is left to the caller via
 * `setScmBadge` since this module does not own `activityButtons`. */

export interface OpenDiffContext {
  rpc: RpcFn;
  toast: (message: string) => void;
  loadMonaco: () => Promise<unknown>;
  state: WorkbenchState;
  createModelFromText: (content: string, path: string) => unknown;
  openDiffTab: (spec: {
    id: string;
    title: string;
    source: string;
    original: unknown;
    modified: unknown;
    modifiedOwned: boolean;
  }) => void | Promise<void>;
}

export async function openDiff(ctx: OpenDiffContext, path: string): Promise<void> {
  try {
    await ctx.loadMonaco();
    const open = findTab(ctx.state, path);
    const [base, current] = await Promise.all([
      ctx.rpc<{ content: string }>("pinkie.fs.gitShow", { path, staged: false }),
      ctx
        .rpc<{ kind: string; content?: string }>("pinkie.fs.read", { path })
        .catch(() => ({ kind: "text", content: "" })),
    ]);
    const modified =
      open?.model ??
      ctx.createModelFromText(current.kind === "text" ? (current.content ?? "") : "", path);
    await ctx.openDiffTab({
      id: "diff:" + path,
      title: basename(path) + "（上次提交 ↔ 现在）",
      source: path,
      original: ctx.createModelFromText(base.content, path),
      modified,
      modifiedOwned: !open?.model,
    });
  } catch (error) {
    ctx.toast(error instanceof Error ? error.message : String(error));
  }
}

export interface OpenDiffTabContext {
  state: WorkbenchState;
  disposeTab: (tab: WorkbenchTab) => void;
  activate: (path: string) => void | Promise<void>;
}

export interface DiffTabSpec {
  id: string;
  title: string;
  source: string;
  original: unknown;
  modified: unknown;
  modifiedOwned: boolean;
}

/** Opens (or replaces, if the same diff id is already open) a diff tab for
 *  a pre-built original/modified model pair. */
export async function openDiffTab(ctx: OpenDiffTabContext, spec: DiffTabSpec): Promise<void> {
  const { state } = ctx;
  const existing = findTab(state, spec.id);
  if (existing) {
    ctx.disposeTab(existing);
    state.tabs.splice(state.tabs.indexOf(existing), 1);
  }
  state.tabs.push({
    path: spec.id,
    name: spec.title,
    title: spec.title,
    kind: "diff",
    pinned: true,
    original: spec.original,
    modified: spec.modified,
    modifiedOwned: spec.modifiedOwned,
    source: spec.source,
  });
  await ctx.activate(spec.id);
}

export interface RefreshGitContext {
  state: WorkbenchState;
  rpc: RpcFn;
  setScmBadge: (count: number) => void;
  renderScmIfVisible: () => void;
  renderTree: () => void;
  renderStatus: () => void;
}

export async function refreshGit(ctx: RefreshGitContext): Promise<void> {
  const { state } = ctx;
  if (!state.key || !state.visible) {
    return;
  }
  try {
    state.git = await ctx.rpc<GitStatus>("pinkie.fs.git");
  } catch {
    state.git = null;
  }
  ctx.setScmBadge(state.git?.changes?.length ?? 0);
  if (state.view === "scm" && state.sideOpen) {
    ctx.renderScmIfVisible();
  }
  ctx.renderTree();
  ctx.renderStatus();
}

export interface GitActionContext {
  rpc: RpcFn;
  toast: (message: string) => void;
  findTabFor: (path: string) => WorkbenchTab | undefined;
  reloadTab: (tab: WorkbenchTab, force: boolean) => void | Promise<void>;
  showUndoToast: (message: string, undo: () => void) => void;
  refreshGit: () => void | Promise<void>;
  refreshTree: () => void | Promise<void>;
  refreshSoon: () => void;
}

export async function gitAction(
  ctx: GitActionContext,
  action: string,
  paths: string[],
  extra: Record<string, unknown> = {},
): Promise<{ summary?: string; trashIds?: string[] } | null> {
  try {
    const result = await ctx.rpc<{ summary?: string; trashIds?: string[] }>(
      "pinkie.fs.gitAction",
      { action, paths, ...extra },
      60000,
    );
    if (action === "discard") {
      for (const path of paths) {
        const tab = ctx.findTabFor(path);
        if (tab) {
          await ctx.reloadTab(tab, true);
        }
      }
      ctx.showUndoToast("已放弃 " + paths.length + " 个文件的改动（原内容在碧琪回收站）", () => {
        void (async () => {
          for (const id of result.trashIds ?? []) {
            await ctx
              .rpc("pinkie.fs.restore", { trashId: id })
              .catch((error: unknown) =>
                ctx.toast(error instanceof Error ? error.message : String(error)),
              );
          }
          ctx.refreshSoon();
          for (const path of paths) {
            const tab = ctx.findTabFor(path);
            if (tab) {
              await ctx.reloadTab(tab, true);
            }
          }
        })();
      });
    }
    if (action === "commit") {
      ctx.toast("已提交：" + (result.summary ?? ""));
    }
    await ctx.refreshGit();
    await ctx.refreshTree();
    return result;
  } catch (error) {
    ctx.toast(error instanceof Error ? error.message : String(error));
    return null;
  }
}

/* ───────── Side panel: open project / browse reference folder ─────────
 * Ported from laolao-workbench.js (lines ~1298–1351: `pickFolderDialog`,
 * `pickAndBindFolder`, `browseReferenceFolder`). The source's native-app
 * bridge (`window.webkit.messageHandlers.laolaoProjectFolder`) and the
 * browser fallback (`window.PinkieSessionList.chooseFolder`) are both
 * folded into a single injected `pickFolder` port — this module never
 * branches on which bridge is present, it just awaits whatever folder (or
 * cancellation) the caller's port resolves to. */

export interface PickedFolder {
  path: string;
  name?: string;
  cancelled?: boolean;
  timeout?: boolean;
  error?: boolean;
}

export type PickFolderFn = (
  initialPath: string,
  options?: { reference?: boolean },
) => Promise<PickedFolder | null>;

export interface PickAndBindFolderContext {
  state: WorkbenchState;
  rpc: RpcFn;
  pickFolder: PickFolderFn;
  toast: (message: string) => void;
  dispatchProjectScopeChanged: (key: string, path: string) => void;
}

/** Lets the user pick a new project folder and binds the current session
 *  to it. */
export async function pickAndBindFolder(ctx: PickAndBindFolderContext): Promise<void> {
  try {
    const picked = await ctx.pickFolder(ctx.state.root);
    if (!picked || picked.cancelled || picked.timeout || picked.error || !picked.path) {
      return;
    }
    const result = await ctx.rpc<{ binding?: { root: string } }>(
      "pinkie.project.bind",
      { key: ctx.state.key, path: picked.path, name: picked.name || basename(picked.path) },
      15000,
    );
    if (result.binding?.root) {
      ctx.toast("已绑定项目文件夹：" + result.binding.root);
      ctx.dispatchProjectScopeChanged(ctx.state.key, result.binding.root);
    }
  } catch (error) {
    ctx.toast("文件夹未打开：" + (error instanceof Error ? error.message : String(error)));
  }
}

export interface BrowseReferenceFolderContext {
  state: WorkbenchState;
  rpc: RpcFn;
  pickFolder: PickFolderFn;
  store: WorkbenchStore;
  toast: (message: string) => void;
  renderTree: () => void;
  persistTabs: () => void;
}

/** Lets the user add a read-only reference folder alongside the bound
 *  project without switching the project root itself. */
export async function browseReferenceFolder(ctx: BrowseReferenceFolderContext): Promise<void> {
  const { state } = ctx;
  try {
    const picked = await ctx.pickFolder(state.info?.workspaceRoot ?? state.root, {
      reference: true,
    });
    if (!picked?.path || picked.cancelled || picked.error || picked.timeout) {
      return;
    }
    const listed = await ctx.rpc<{ absolutePath?: string; entries: FileTreeListing }>(
      "pinkie.fs.list",
      {
        path: picked.path,
      },
    );
    const path = listed.absolutePath || picked.path;
    if (path === state.root) {
      ctx.toast("这就是当前项目文件夹。");
      return;
    }
    state.referenceFolders = [
      ...state.referenceFolders.filter((item) => item.path !== path),
      { path, name: picked.name || basename(path) || path },
    ].slice(-8);
    ctx.store.set("references." + (state.info?.agentId ?? ""), state.referenceFolders);
    state.tree.set(path, listed.entries);
    state.expanded.add(path);
    ctx.renderTree();
    ctx.persistTabs();
    ctx.toast("已打开参考目录，当前项目保持不变。");
  } catch (error) {
    ctx.toast("目录未打开：" + (error instanceof Error ? error.message : String(error)));
  }
}

export interface ToastAction {
  label: string;
  run: () => void | Promise<void>;
}

interface WorkbenchQuickAction {
  label: string;
  shortcut: string;
  run: () => void;
}

export interface RenderWelcomeContext {
  doc: WorkbenchDocument;
  state: WorkbenchState;
  store: WorkbenchStore;
  elements: {
    welcome: HTMLElement;
    monacoHost: HTMLElement;
    diffHost: HTMLElement;
    preview: HTMLElement;
  };
  findTab: (path: string) => WorkbenchTab | undefined;
  openFile: (path: string, options?: OpenFileOptions) => void;
  showQuick: (prefix: string) => void;
  openView: (view: string) => void;
  togglePanel: (panel: string, open: boolean) => void;
  askPinkie: () => void;
  platform?: PlatformInfo;
}

/** Renders the empty-state welcome screen shown while no tab is active:
 *  the app mark, a short status line, quick-action shortcuts, and up to
 *  six recently opened files for the current root. */
export function renderWelcomePane(ctx: RenderWelcomeContext): void {
  const { doc, state, elements } = ctx;
  const show = !state.active;
  elements.welcome.hidden = !show;
  if (show) {
    elements.monacoHost.hidden = true;
    elements.diffHost.hidden = true;
    elements.preview.hidden = true;
  }
  if (!show) {
    return;
  }
  elements.welcome.replaceChildren();
  const mark = el(doc, "div", "pk-wb-welcome__mark");
  mark.append(el(doc, "i", "pk-wb-mark"));
  const title = el(doc, "h1", "pk-wb-welcome__title", state.info?.name || "碧琪工作台");
  const sub = el(
    doc,
    "p",
    "pk-wb-welcome__sub",
    state.info?.error
      ? state.info.error
      : state.info
        ? (state.info.bound ? "项目文件夹" : "工作区") +
          (state.info.root ? " · " + state.info.root : "")
        : "正在连接…",
  );
  const keys = el(doc, "div", "pk-wb-welcome__keys");
  const actions: WorkbenchQuickAction[] = [
    { label: "快速打开文件", shortcut: "⌘P", run: () => ctx.showQuick("") },
    { label: "在文件中搜索", shortcut: "⇧⌘F", run: () => ctx.openView("search") },
    { label: "打开终端", shortcut: "⌃`", run: () => ctx.togglePanel("terminal", true) },
    { label: "命令", shortcut: "⇧⌘P", run: () => ctx.showQuick(">") },
    { label: "问碧琪", shortcut: "⌘L", run: () => ctx.askPinkie() },
  ];
  for (const action of actions) {
    const row = el(doc, "button", "pk-wb-welcome__key") as HTMLButtonElement;
    row.type = "button";
    row.append(
      el(doc, "span", "", action.label),
      el(doc, "kbd", "", keyLabel(ctx.platform ?? { isMac: false }, action.shortcut)),
    );
    row.addEventListener("click", action.run);
    keys.append(row);
  }
  const recent = ctx.store
    .get<string[]>("recent." + state.root, [])
    .filter((path) => !ctx.findTab(path))
    .slice(0, 6);
  elements.welcome.append(mark, title, sub, keys);
  if (recent.length) {
    const list = el(doc, "div", "pk-wb-welcome__recent");
    list.append(el(doc, "h3", "", "最近打开"));
    for (const path of recent) {
      const row = el(doc, "button", "pk-wb-welcome__file") as HTMLButtonElement;
      row.type = "button";
      row.append(
        icon(ctx.doc, "file"),
        el(doc, "span", "", basename(path)),
        el(doc, "small", "", dirname(path)),
      );
      row.addEventListener("click", () => ctx.openFile(path, { pinned: true }));
      list.append(row);
    }
    elements.welcome.append(list);
  }
}

/** Resolves the directory that new-file / new-folder actions should
 *  target: the selected directory itself, or the parent of a selected file. */
export function selectedDir(state: WorkbenchState): string {
  const path = state.selected;
  if (!path) {
    return "";
  }
  const entries = state.tree.get(dirname(path));
  const entry = Array.isArray(entries) ? entries.find((item) => item.path === path) : undefined;
  return entry?.kind === "dir" ? path : dirname(path);
}

// __WB_PART3_APPEND__
