import type { WorkbenchDocument } from "./types.ts";

/** A directory entry as cached in the workbench file tree. */
export interface TreeEntry {
  path: string;
  kind: "file" | "dir";
}

export interface SearchMatch {
  line: number;
  column: number;
  length: number;
  preview: string;
}

export interface SearchFileResult {
  path: string;
  matches: SearchMatch[];
}

export interface SearchSuccessResult {
  results: SearchFileResult[];
  total: number;
  limited?: boolean;
  error?: undefined;
}

export interface SearchErrorResult {
  error: string;
  results?: undefined;
  total?: undefined;
  limited?: undefined;
}

export type SearchResults = SearchSuccessResult | SearchErrorResult;

/** Boolean search-option fields toggleable via `toggleChip`. */
export type SearchFlagKey = "caseSensitive" | "wholeWord" | "regex";

export interface SearchState {
  query: string;
  replace: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  include: string;
  exclude: string;
  showReplace: boolean;
  showFilters: boolean;
  results: SearchResults | null;
  busy: boolean;
}

export interface WorkbenchInfo {
  root: string;
  bound: boolean;
  name: string;
}

export interface TabState {
  path: string;
  name: string;
  dirty: boolean;
  saved?: number;
}

export interface SideState {
  view: string;
  sideOpen: boolean;
  info: WorkbenchInfo | null;
  selected: string | null;
  tree: Map<string, TreeEntry[]>;
  expanded: Set<string>;
  tabs: TabState[];
  search: SearchState;
}

export type ElFn = (tag: string, className?: string, text?: string) => HTMLElement;
export type IconFn = (name: string, className?: string) => HTMLElement;
export type ButtonFn = (
  iconName: string,
  title: string,
  onClick: () => void,
  className?: string,
) => HTMLElement;
export type FileIconFn = (name: string, kind: string) => HTMLElement;
export type BasenameFn = (path: string) => string;
export type DirnameFn = (path: string) => string;
export type RpcFn = <T = unknown>(
  method: string,
  params?: unknown,
  timeoutMs?: number,
) => Promise<T>;

export interface ToastAction {
  label: string;
  run: () => void | Promise<void>;
}
export type ToastFn = (message: string, action?: ToastAction) => void;

export interface OpenFileOptions {
  pinned: boolean;
  line: number;
  column: number;
  length: number;
  focus: boolean;
}
export type OpenFileFn = (path: string, options: OpenFileOptions) => void;
export type FindTabFn = (path: string) => TabState | undefined;
export type ReloadTabFn = (tab: TabState, force?: boolean) => Promise<void>;

/** Mutable, caller-owned sequence counter used to discard stale search responses. */
export interface SearchRunState {
  value: number;
  replacing?: boolean;
  undoToken?: symbol;
  disposeUndoSaveWatch?: () => void;
  timer?: ReturnType<typeof setTimeout>;
}

export interface ReplaceAllResult {
  changedFiles: number;
  replacements: number;
  trashIds?: string[];
}

export type KeyLabelFn = (key: string) => string;

export interface SearchContext {
  doc: WorkbenchDocument;
  sideBody: HTMLElement;
  search: SearchState;
  tabs: TabState[];
  runState: SearchRunState;
  isCurrent?: () => boolean;
  workbenchRoot?: string;
  el: ElFn;
  icon: IconFn;
  button: ButtonFn;
  fileIcon: FileIconFn;
  basename: BasenameFn;
  dirname: DirnameFn;
  rpc: RpcFn;
  toast: ToastFn;
  openFile: OpenFileFn;
  findTab: FindTabFn;
  reloadTab: ReloadTabFn;
  refreshGit: () => void;
  searchSoon: () => void;
  rerenderSide: () => void;
}

export interface ToggleChipContext {
  button: ButtonFn;
  search: SearchState;
  onToggle: () => void;
}

export interface RenderSideContext {
  doc: WorkbenchDocument;
  activity: HTMLElement;
  activityButtons: Record<string, HTMLElement>;
  sideActions: HTMLElement;
  sideBody: HTMLElement;
  sideTitle: HTMLElement;
  state: SideState;
  el: ElFn;
  icon: IconFn;
  button: ButtonFn;
  dirname: DirnameFn;
  keyLabel: KeyLabelFn;
  pickAndBindFolder: () => void;
  newEntry: (dir: string, kind: "file" | "dir") => void;
  refreshAll: () => void;
  renderTree: () => void;
  persistTabs: () => void;
  treeEvents: (list: HTMLElement) => void;
  loadExtensions: (force: boolean) => void;
  renderExtensions: () => void;
  refreshGit: () => void;
  commit: () => void;
  renderScm: () => void;
  searchCtx: SearchContext;
}

function selectedDir(state: SideState, dirname: DirnameFn): string {
  const p = state.selected;
  if (!p) {
    return "";
  }
  const entries = state.tree.get(dirname(p));
  const e = Array.isArray(entries) ? entries.find((x) => x.path === p) : undefined;
  return e?.kind === "dir" ? p : dirname(p);
}

export function renderSide(ctx: RenderSideContext): void {
  const { state } = ctx;
  for (const [id, b] of Object.entries(ctx.activityButtons)) {
    b.classList.toggle("is-active", state.view === id);
    b.setAttribute("aria-selected", String(state.view === id));
  }
  ctx.activity.classList.toggle("is-vertical", !state.sideOpen);
  if (!state.sideOpen) {
    return;
  }
  ctx.sideActions.replaceChildren();
  ctx.sideBody.replaceChildren();
  ctx.sideBody.tabIndex = -1;
  if (state.view === "explorer") {
    ctx.sideTitle.textContent = "资源管理器";
    // 文件操作放在项目名那一行（悬停显示），卡片顶部只留视图标签，窄的时候也不挤
    const head = ctx.el("div", "pk-wb-project");
    head.title = state.info?.root || "";
    head.append(
      ctx.icon("root-folder"),
      ctx.el("span", "pk-wb-project__name", state.info?.bound ? state.info.name : "当前项目"),
    );
    if (state.info) {
      head.append(ctx.el("span", "pk-wb-project__tag", state.info.bound ? "主目录" : "未打开"));
    }
    const acts = ctx.el("span", "pk-wb-project__acts");
    acts.append(
      ctx.button("folder-opened", "打开文件夹（选目录开工）", () => ctx.pickAndBindFolder()),
      ctx.button("new-file", "新建文件", () =>
        ctx.newEntry(selectedDir(state, ctx.dirname), "file"),
      ),
      ctx.button("new-folder", "新建文件夹", () =>
        ctx.newEntry(selectedDir(state, ctx.dirname), "dir"),
      ),
      ctx.button("refresh", "刷新", () => ctx.refreshAll()),
      ctx.button("collapse-all", "全部折叠", () => {
        state.expanded.clear();
        ctx.renderTree();
        ctx.persistTabs();
      }),
    );
    head.append(acts);
    const list = ctx.el("div", "pk-wb-tree");
    list.setAttribute("role", "tree");
    list.tabIndex = 0;
    ctx.treeEvents(list);
    ctx.sideBody.append(head, list);
    ctx.renderTree();
  } else if (state.view === "search") {
    ctx.sideTitle.textContent = "搜索";
    ctx.sideActions.append(
      ctx.button("clear-all", "清除结果", () => {
        state.search.results = null;
        state.search.query = "";
        renderSide(ctx);
      }),
      ctx.button("collapse-all", "全部折叠", () => {
        ctx.sideBody
          .querySelectorAll(".pk-wb-hits")
          .forEach((n) => n.classList.add("is-collapsed"));
      }),
    );
    renderSearch(ctx.searchCtx);
  } else if (state.view === "extensions") {
    ctx.sideTitle.textContent = "扩展";
    ctx.sideActions.append(ctx.button("refresh", "刷新", () => ctx.loadExtensions(true)));
    ctx.renderExtensions();
  } else if (state.view === "scm") {
    ctx.sideTitle.textContent = "源代码管理";
    ctx.sideActions.append(
      ctx.button("refresh", "刷新", () => ctx.refreshGit()),
      ctx.button("check", "提交（" + ctx.keyLabel("⌘↵") + "）", () => ctx.commit()),
    );
    ctx.renderScm();
  }
}

export function toggleChip(
  ctx: ToggleChipContext,
  name: string,
  title: string,
  keyName: SearchFlagKey,
): HTMLElement {
  const b = ctx.button(
    name,
    title,
    () => {
      ctx.search[keyName] = !ctx.search[keyName];
      b.classList.toggle("is-on", ctx.search[keyName]);
      ctx.onToggle();
    },
    "pk-wb-chip",
  );
  b.classList.toggle("is-on", Boolean(ctx.search[keyName]));
  return b;
}

export function renderSearch(ctx: SearchContext): void {
  const s = ctx.search;
  const box = ctx.el("div", "pk-wb-search");
  const row = ctx.el("div", "pk-wb-search__row");
  // A redraw can reuse the search state and result object. Retire only the
  // removed controls, leaving pending requests and undo actions intact.
  const live = (node: HTMLElement) => ctx.sideBody.contains(node) && ctx.isCurrent?.() !== false;
  const button: ButtonFn = (icon, title, click, className) => {
    const node = ctx.button(
      icon,
      title,
      () => {
        if (live(node)) {
          click();
        }
      },
      className,
    );
    return node;
  };
  const expand = button(
    s.showReplace ? "chevron-down" : "chevron-right",
    "切换替换",
    () => {
      s.showReplace = !s.showReplace;
      ctx.rerenderSide();
    },
    "pk-wb-search__expand",
  );
  const fields = ctx.el("div", "pk-wb-search__fields");
  const qWrap = ctx.el("div", "pk-wb-field");
  const q = ctx.doc.createElement("input") as HTMLInputElement;
  q.className = "pk-wb-search__query";
  q.placeholder = "搜索";
  q.value = s.query;
  q.spellcheck = false;
  q.addEventListener("input", () => {
    if (!live(q)) {
      return;
    }
    s.query = q.value;
    ctx.searchSoon();
  });
  q.addEventListener("keydown", (e) => {
    if (live(q) && (e as KeyboardEvent).key === "Enter") {
      void runSearch(ctx);
    }
  });
  const chipCtx: ToggleChipContext = {
    button,
    search: s,
    onToggle: () => void runSearch(ctx),
  };
  qWrap.append(
    q,
    toggleChip(chipCtx, "case-sensitive", "区分大小写", "caseSensitive"),
    toggleChip(chipCtx, "whole-word", "全字匹配", "wholeWord"),
    toggleChip(chipCtx, "regex", "使用正则表达式", "regex"),
  );
  fields.append(qWrap);
  if (s.showReplace) {
    const rWrap = ctx.el("div", "pk-wb-field");
    const r = ctx.doc.createElement("input") as HTMLInputElement;
    r.className = "pk-wb-search__replace";
    r.placeholder = "替换";
    r.value = s.replace;
    r.spellcheck = false;
    r.addEventListener("input", () => {
      if (!live(r)) {
        return;
      }
      s.replace = r.value;
      renderResults(ctx);
    });
    const all = button("replace-all", "全部替换", () => void replaceAll(ctx), "pk-wb-chip");
    rWrap.append(r, all);
    fields.append(rWrap);
  }
  row.append(expand, fields);
  const more = button(
    "ellipsis",
    "包含 / 排除的文件",
    () => {
      s.showFilters = !s.showFilters;
      ctx.rerenderSide();
    },
    "pk-wb-search__more",
  );
  box.append(row, more);
  if (s.showFilters) {
    const inc = ctx.doc.createElement("input") as HTMLInputElement;
    inc.className = "pk-wb-input";
    inc.placeholder = "要包含的文件（例如 *.ts, src/**）";
    inc.value = s.include;
    const exc = ctx.doc.createElement("input") as HTMLInputElement;
    exc.className = "pk-wb-input";
    exc.placeholder = "要排除的文件";
    exc.value = s.exclude;
    inc.addEventListener("input", () => {
      if (!live(inc)) {
        return;
      }
      s.include = inc.value;
      ctx.searchSoon();
    });
    exc.addEventListener("input", () => {
      if (!live(exc)) {
        return;
      }
      s.exclude = exc.value;
      ctx.searchSoon();
    });
    box.append(
      ctx.el("label", "pk-wb-label", "包含"),
      inc,
      ctx.el("label", "pk-wb-label", "排除"),
      exc,
    );
  }
  const results = ctx.el("div", "pk-wb-results");
  box.append(results);
  ctx.sideBody.append(box);
  renderResults(ctx, results);
}

export async function runSearch(ctx: SearchContext): Promise<void> {
  const s = ctx.search;
  if (ctx.isCurrent?.() === false) {
    return;
  }
  clearTimeout(ctx.runState.timer);
  const seq = ++ctx.runState.value;
  if (!s.query) {
    s.results = null;
    s.busy = false;
    renderResults(ctx);
    return;
  }
  s.busy = true;
  renderResults(ctx);
  try {
    const result = await ctx.rpc<SearchSuccessResult>(
      "pinkie.fs.search",
      {
        query: s.query,
        caseSensitive: s.caseSensitive,
        wholeWord: s.wholeWord,
        regex: s.regex,
        include: s.include,
        exclude: s.exclude,
      },
      30000,
    );
    if (seq !== ctx.runState.value || ctx.isCurrent?.() === false) {
      return;
    }
    s.results = result;
  } catch (error) {
    if (seq !== ctx.runState.value || ctx.isCurrent?.() === false) {
      return;
    }
    s.results = { error: (error as Error).message };
  }
  s.busy = false;
  renderResults(ctx);
}

export function renderResults(ctx: SearchContext, target?: HTMLElement): void {
  const box = target || ctx.sideBody.querySelector<HTMLElement>(".pk-wb-results");
  if (!box) {
    return;
  }
  const r = ctx.search.results;
  box.replaceChildren();
  if (ctx.search.busy) {
    box.append(ctx.el("div", "pk-wb-progress"));
  }
  if (!r) {
    return;
  }
  if (r.error) {
    box.append(ctx.el("p", "pk-wb-msg pk-wb-msg--error", r.error));
    return;
  }
  const results = r.results ?? [];
  box.append(
    ctx.el(
      "p",
      "pk-wb-msg",
      r.total
        ? results.length +
            " 个文件中有 " +
            r.total +
            " 个结果" +
            (r.limited ? "（只显示前面部分）" : "")
        : "没有找到结果。",
    ),
  );
  for (const file of results) {
    const group = ctx.el("div", "pk-wb-hits");
    const head = ctx.doc.createElement("button") as HTMLButtonElement;
    head.className = "pk-wb-hits__file";
    head.type = "button";
    head.append(
      ctx.icon("chevron-down", "pk-wb-hits__twist"),
      ctx.fileIcon(ctx.basename(file.path), "file"),
      ctx.el("span", "pk-wb-hits__name", ctx.basename(file.path)),
      ctx.el("span", "pk-wb-hits__dir", ctx.dirname(file.path)),
      ctx.el("span", "pk-wb-count", String(file.matches.length)),
    );
    head.addEventListener("click", () => group.classList.toggle("is-collapsed"));
    group.append(head);
    for (const match of file.matches.slice(0, 200)) {
      const line = ctx.doc.createElement("button") as HTMLButtonElement;
      line.className = "pk-wb-hit";
      line.type = "button";
      const text = match.preview;
      const start = Math.max(0, match.column - 1 - 26);
      const pre = (start ? "…" : "") + text.slice(start, match.column - 1).trimStart();
      const hit = text.slice(match.column - 1, match.column - 1 + match.length);
      const post = text.slice(
        match.column - 1 + match.length,
        match.column - 1 + match.length + 120,
      );
      line.append(
        ctx.el("span", "", pre),
        ctx.el("mark", ctx.search.showReplace && ctx.search.replace ? "is-replaced" : "", hit),
      );
      if (ctx.search.showReplace && ctx.search.replace) {
        line.append(ctx.el("ins", "", ctx.search.regex ? "" : ctx.search.replace));
      }
      line.append(ctx.el("span", "", post));
      line.title = file.path + ":" + match.line;
      line.addEventListener("click", () => {
        if (
          !ctx.sideBody.contains(line) ||
          ctx.isCurrent?.() === false ||
          ctx.search.results !== r
        ) {
          return;
        }
        ctx.openFile(file.path, {
          pinned: true,
          line: match.line,
          column: match.column,
          length: match.length,
          focus: false,
        });
      });
      group.append(line);
    }
    box.append(group);
  }
}

interface UndoSaveWatch {
  changed: () => boolean;
  dispose: () => void;
}

/** Observe successful shell saves even after the saved tab closes. */
function watchUndoSaves(ctx: SearchContext, paths: ReadonlySet<string>): UndoSaveWatch | undefined {
  const view = ctx.sideBody.ownerDocument.defaultView;
  if (!view || ctx.workbenchRoot === undefined) {
    return undefined;
  }
  const root = ctx.workbenchRoot.replace(/\/$/, "");
  const affected = new Set(
    [...paths].map((path) => (path.startsWith("/") ? path : root + "/" + path)),
  );
  let changed = false;
  const dispose = () => {
    view.removeEventListener("pinkie:wb-model", onModel);
    if (ctx.runState.disposeUndoSaveWatch === dispose) {
      ctx.runState.disposeUndoSaveWatch = undefined;
    }
  };
  const onModel = (event: Event) => {
    if (ctx.isCurrent?.() === false) {
      dispose();
      return;
    }
    const detail = (event as CustomEvent<{ type?: string; absolute?: string }>).detail;
    if (
      detail?.type === "save" &&
      typeof detail.absolute === "string" &&
      affected.has(detail.absolute)
    ) {
      changed = true;
      dispose();
    }
  };
  view.addEventListener("pinkie:wb-model", onModel);
  ctx.runState.disposeUndoSaveWatch = dispose;
  return { changed: () => changed, dispose };
}

export async function replaceAll(ctx: SearchContext): Promise<void> {
  const s = ctx.search;
  const r = s.results;
  if (!r?.total || s.busy || ctx.runState.replacing || ctx.isCurrent?.() === false) {
    return;
  }
  const dirtyOpen = ctx.tabs.filter((t) => t.dirty && r.results.some((f) => f.path === t.path));
  if (dirtyOpen.length) {
    ctx.toast("先保存这些文件再替换：" + dirtyOpen.map((t) => t.name).join("、"));
    return;
  }
  ctx.runState.replacing = true;
  ctx.runState.undoToken = undefined;
  ctx.runState.disposeUndoSaveWatch?.();
  const paths = new Set(r.results.map((file) => file.path));
  const watch = watchUndoSaves(ctx, paths);
  let offered = false;
  try {
    const result = await ctx.rpc<ReplaceAllResult>(
      "pinkie.fs.replaceAll",
      {
        query: s.query,
        replacement: s.replace,
        regex: s.regex,
        caseSensitive: s.caseSensitive,
        wholeWord: s.wholeWord,
        paths: r.results.map((f) => f.path),
      },
      60000,
    );
    if (ctx.isCurrent?.() === false) {
      return;
    }
    // The shell removes the action on click. Do not expose it while reloads
    // still hold the replacement lock, or its first click will be lost.
    await reloadMatches(ctx, r);
    if (ctx.isCurrent?.() === false) {
      return;
    }
    const summary = "已在 " + result.changedFiles + " 个文件里替换 " + result.replacements + " 处";
    if (!result.trashIds?.length) {
      ctx.toast(summary);
      return;
    }
    offerRestore(ctx, r, result.trashIds, summary, paths, watch);
    offered = true;
  } catch (error) {
    if (ctx.isCurrent?.() !== false) {
      ctx.toast((error as Error).message);
    }
  } finally {
    ctx.runState.replacing = false;
    if (!offered) {
      watch?.dispose();
    }
  }
}

function offerRestore(
  ctx: SearchContext,
  results: SearchSuccessResult,
  ids: string[],
  summary: string,
  paths: ReadonlySet<string>,
  watch: UndoSaveWatch | undefined,
) {
  const saved = new Map(
    ctx.tabs.filter((tab) => paths.has(tab.path)).map((tab) => [tab, tab.saved]),
  );
  const run = ctx.runState;
  let next = 0;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  function offer(message: string, label: string) {
    // Do not retain the toast closure or its captured tabs after it expires.
    const token = Symbol();
    run.undoToken = token;
    clearTimeout(expiry);
    // The actionable shell toast is removed after about 9 seconds. Bound the
    // watcher even when that toast is dismissed without invoking the action.
    if (watch) {
      expiry = setTimeout(() => {
        if (run.undoToken === token) {
          run.undoToken = undefined;
          watch.dispose();
        }
      }, 30_000);
    }
    ctx.toast(message, { label, run: () => restore(token) });
  }

  async function restore(token: symbol) {
    if (ctx.isCurrent?.() === false || run.replacing || run.undoToken !== token) {
      return;
    }
    run.undoToken = undefined;
    clearTimeout(expiry);
    run.replacing = true;
    try {
      while (next < ids.length) {
        if (ctx.isCurrent?.() === false) {
          return;
        }
        // A restore replaces the disk copy. Re-check between files and retries.
        const tabs = ctx.tabs.filter((tab) => paths.has(tab.path));
        // A user can save and close a tab before clicking Undo. Its saved
        // revision still matters even after it leaves the live tab list.
        const changed = Array.from(saved).some(([tab, revision]) => tab.saved !== revision);
        if (changed || watch?.changed() || (!watch && tabs.some((tab) => !saved.has(tab)))) {
          ctx.toast("文件已更改，已停止撤销，避免覆盖新内容");
          return;
        }
        const dirty = tabs.filter((tab) => tab.dirty);
        if (dirty.length) {
          offer(
            "有未保存的改动，已暂停撤销：" + dirty.map((tab) => tab.name).join("、"),
            "重试撤销",
          );
          return;
        }
        await ctx.rpc("pinkie.fs.restore", { trashId: ids[next] });
        next++;
      }
      await reloadMatches(ctx, results);
      if (ctx.isCurrent?.() !== false) {
        ctx.toast("已撤销这次替换");
      }
    } catch (error) {
      if (ctx.isCurrent?.() !== false) {
        const message = error instanceof Error ? error.message : String(error);
        if (next < ids.length) {
          offer(message, "重试撤销");
        } else {
          ctx.toast(message);
        }
      }
    } finally {
      run.replacing = false;
      if (!run.undoToken) {
        watch?.dispose();
      }
    }
  }
  offer(summary, "撤销");
}

async function reloadMatches(ctx: SearchContext, results: SearchSuccessResult) {
  for (const file of results.results) {
    if (ctx.isCurrent?.() === false) {
      return;
    }
    const tab = ctx.findTab(file.path);
    if (tab && !tab.dirty) {
      // The shell checks dirty again after the asynchronous read. Never force
      // a reload over edits made while that read was in flight.
      await ctx.reloadTab(tab);
    }
  }
  if (ctx.isCurrent?.() === false) {
    return;
  }
  void runSearch(ctx);
  ctx.refreshGit();
}
