/**
 * Workbench shell — composer ask/insert helpers, quick-open palette,
 * context menu, toast/bar notifications, renderAll/refreshAll
 * orchestration, the followAgent tool-event follower, ResizeObserver
 * layout sync, and the public workbench API controller.
 *
 * Every DOM node, editor handle, piece of state and callback this module
 * needs is injected through the `*Context` / `*Deps` interfaces below —
 * there is no module-level mutable state and nothing is attached to
 * `window`.
 */

import type { Tab } from "./types.ts";

/** Minimal DOM-construction helpers this module needs; implemented elsewhere. */
export interface DomHelpers {
  el: (tag: string, className?: string, text?: string) => HTMLElement;
  icon: (name: string) => HTMLElement;
  fileIcon: (label: string, kind: "file" | "dir") => HTMLElement;
  button: (iconName: string, label: string, onClick: () => void, className?: string) => HTMLElement;
  keyLabel: (key: string) => string;
}

/** Options accepted by the host's `openFile` implementation. */
export interface OpenFileOptions {
  pinned?: boolean;
  line?: number;
  focus?: boolean;
  preview?: boolean;
}

/** A Monaco (or Monaco-like) selection range. */
export interface EditorSelectionRange {
  startLineNumber: number;
  endLineNumber: number;
  isEmpty: () => boolean;
}

/** The subset of a Monaco text model this module reads from. */
export interface WorkbenchTextModel {
  getValueInRange: (range: EditorSelectionRange) => string;
  getLanguageId: () => string;
  getLineCount: () => number;
}

/** The subset of a Monaco editor instance this module drives. */
export interface WorkbenchEditorLike {
  getSelection: () => EditorSelectionRange | null;
  getModel: () => WorkbenchTextModel | null;
  focus: () => void;
  trigger: (source: string, handlerId: string, payload?: unknown) => void;
  revealLineInCenter: (line: number) => void;
  setPosition: (position: { lineNumber: number; column: number }) => void;
  updateOptions?: (opts: Record<string, unknown>) => void;
}

/* ───────── composer ask / insert helpers ───────── */

/** Dependencies for talking to the chat composer textarea. */
export interface ComposerContext {
  /** Returns the live composer `<textarea>`, or null if it isn't mounted. */
  getComposerTextarea: () => HTMLTextAreaElement | null;
  toast: (message: string) => void;
}

/**
 * Appends `text` to the chat composer, preserving its existing content and
 * going through the native `value` setter so the framework's own value
 * tracking observes the change.
 */
export function insertIntoComposer(ctx: ComposerContext, text: string): void {
  const box = ctx.getComposerTextarea();
  if (!box) {
    ctx.toast("找不到对话输入框");
    return;
  }
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")
    ?.set as ((this: HTMLTextAreaElement, value: string) => void) | undefined;
  const current = box.value;
  const next = (current && !current.endsWith("\n") ? current + "\n\n" : current) + text;
  if (nativeSetter) {
    nativeSetter.call(box, next);
  } else {
    box.value = next;
  }
  box.dispatchEvent(new Event("input", { bubbles: true }));
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
}

/** Inserts a short "please look at this file" prompt for `path`. */
export function askAboutFile(ctx: ComposerContext, path: string): void {
  insertIntoComposer(ctx, "请看一下 `" + path + "`：");
}

/** Asks to preview `path` in the side-panel browser. */
export function previewInBrowser(
  ctx: ComposerContext,
  absolute: (path: string) => string,
  path: string,
): void {
  insertIntoComposer(ctx, "请在侧栏浏览器里打开预览 `" + absolute(path) + "`");
}

/* ───────── 对话里的文件名 → 点击打开 ───────── */

const PATHISH =
  /^(?:\.\/)?([\w@.\-一-鿿]+(?:\/[\w@.\-一-鿿]+)*\.\w{1,10})(?::(\d+)(?:[:-]L?(\d+))?)?$/;

/** A resolved chat-text file reference: the known repo-relative path and an optional line. */
export interface ChatPathHit {
  path: string;
  line: number;
}

/** Dependencies for turning chat-thread text into clickable workbench file links. */
export interface FileListContext {
  /** Repo root, used to strip a root-prefixed path down to repo-relative form. */
  root: string;
  /** Cached file list plus its fetch time, owned by the caller (e.g. in `state`). */
  getFilesCache: () => { files: string[] | null; fetchedAt: number };
  setFilesCache: (files: string[]) => void;
  /** Performs the `pinkie.fs.find` RPC; rejects/throws on failure. */
  fetchFiles: () => Promise<{ files: string[] }>;
}

/** Lists repo files, served from a 20s cache. */
export async function fileList(ctx: FileListContext): Promise<string[]> {
  const cache = ctx.getFilesCache();
  if (cache.files && Date.now() - cache.fetchedAt < 20000) {
    return cache.files;
  }
  try {
    const reply = await ctx.fetchFiles();
    ctx.setFilesCache(reply.files);
    return reply.files;
  } catch {
    return cache.files ?? [];
  }
}

/**
 * Matches `text` against the `path[:line[:col]]` shape and resolves it
 * against the cached file list — repo-relative, root-prefixed, or a
 * basename suffix match.
 */
export function resolveChatPath(
  root: string,
  files: string[] | null,
  text: string,
): ChatPathHit | null {
  const m = PATHISH.exec(
    text
      .trim()
      .replace(/^`|`$/g, "")
      .replace(/#L(\d+)/, ":$1"),
  );
  if (!m || !files) {
    return null;
  }
  let p = m[1].replace(/^\.\//, "");
  if (p.startsWith(root + "/")) {
    p = p.slice(root.length + 1);
  }
  const hit = files.includes(p) ? p : files.find((f) => f.endsWith("/" + p));
  return hit ? { path: hit, line: m[2] ? Number(m[2]) : 0 } : null;
}

/* ───────── 快速打开：模糊匹配 ───────── */

export interface FuzzyMatch {
  score: number;
  positions: number[];
}

/** Scores `text` against `query`'s characters in order (subsequence match). */
export function fuzzy(query: string, text: string): FuzzyMatch | null {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  let score = 0;
  let ti = 0;
  let last = -2;
  const positions: number[] = [];
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) {
      return null;
    }
    score += found === last + 1 ? 6 : 1;
    if (found === 0 || "/._- ".includes(t[found - 1])) {
      score += 4;
    }
    positions.push(found);
    last = found;
    ti = found + 1;
  }
  const base = t.lastIndexOf("/") + 1;
  if (positions[0] >= base) {
    score += 10;
  }
  score -= text.length * 0.02;
  return { score, positions };
}

/** Renders `text` as a DOM fragment with the matched `positions` wrapped in `<b>`. */
export function highlight(
  dom: DomHelpers,
  text: string,
  positions: number[] | undefined,
): DocumentFragment {
  const frag = document.createDocumentFragment();
  let i = 0;
  for (const p of positions ?? []) {
    if (p > i) {
      frag.append(text.slice(i, p));
    }
    frag.append(dom.el("b", "", text[p]));
    i = p + 1;
  }
  frag.append(text.slice(i));
  return frag;
}

/* ───────── 命令面板 ───────── */

/** One `>`-prefixed command-palette entry. */
export interface WorkbenchCommand {
  label: string;
  key?: string;
  run: () => void | Promise<void>;
}

/** A language known to the editor, as reported by Monaco. */
export interface MonacoLanguageInfo {
  id: string;
  aliases?: string[];
}

/** The slice of the Monaco global this module needs, injected rather than read from `window`. */
export interface MonacoLike {
  languages: { getLanguages: () => MonacoLanguageInfo[] };
  editor: {
    EditorOption: { wordWrap: number };
    setModelLanguage: (model: unknown, languageId: string) => void;
  };
}

/** Optional hooks the language/AI/run code module may expose. */
export interface CodeModuleApi {
  toggleFormatOnSave?: () => void | Promise<void>;
  openRoutePage?: () => void | Promise<void>;
  runActive?: () => void | Promise<void>;
  inlineEdit?: () => void | Promise<void>;
}

export type SideViewName = "explorer" | "search" | "scm" | "extensions";

/** Small typed key/value store (localStorage-backed in the host). */
export interface WorkbenchStore {
  get: <T>(key: string, fallback: T) => T;
  set: (key: string, value: unknown) => void;
}

/** Dependencies for building the `>`-command list. */
export interface CommandsContext {
  store: WorkbenchStore;
  monaco: MonacoLike | null;
  getEditor: () => WorkbenchEditorLike | null;
  getActivePath: () => string | undefined;
  saveActive: () => void | Promise<void>;
  newEntry: (dir: string, kind: "file" | "dir") => void | Promise<void>;
  selectedDir: () => string;
  pickAndBindFolder: () => void | Promise<void>;
  openView: (view: SideViewName) => void;
  browseReferenceFolder: () => void | Promise<void>;
  closeTab: (path: string) => void;
  getDirtyTabPaths: () => string[];
  toggleSidebar: () => void;
  togglePanel: (panel: "terminal" | "problems", force?: boolean) => void;
  setEnabled: (enabled: boolean) => void;
  showQuick: (prefix?: string) => void | Promise<void>;
  codeModule: () => Promise<CodeModuleApi>;
  toggleMinimap: () => void;
  openDiff: (path: string) => void | Promise<void>;
  refreshGit: () => void | Promise<void>;
  askPinkie: () => void;
  askAboutFile: (path: string) => void;
  runRpc: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  toast: (message: string) => void;
  refreshAll: () => void | Promise<void>;
}

/** Builds the full `>`-command list, evaluated fresh each time the palette opens. */
export function buildCommands(ctx: CommandsContext): WorkbenchCommand[] {
  const editor = ctx.getEditor();
  const wordWrapOn = ctx.monaco
    ? editor?.getModel &&
      (editor as unknown as { getOption: (id: number) => unknown }).getOption(
        ctx.monaco.editor.EditorOption.wordWrap,
      ) !== "off"
    : false;
  const followOn = ctx.store.get("follow", true);
  return [
    { label: "文件：保存", key: "⌘S", run: () => ctx.saveActive() },
    { label: "文件：新建文件", run: () => ctx.newEntry(ctx.selectedDir(), "file") },
    { label: "文件：新建文件夹", run: () => ctx.newEntry(ctx.selectedDir(), "dir") },
    { label: "文件：打开项目文件夹", run: () => ctx.pickAndBindFolder() },
    {
      label: "文件：浏览其他文件夹（保留当前项目）",
      run: () => {
        ctx.openView("explorer");
        void ctx.browseReferenceFolder();
      },
    },
    {
      label: "文件：关闭编辑器",
      key: "⌘W",
      run: () => {
        const active = ctx.getActivePath();
        if (active) {
          ctx.closeTab(active);
        }
      },
    },
    {
      label: "文件：关闭所有已保存的编辑器",
      run: () => ctx.getDirtyTabPaths().forEach((p) => ctx.closeTab(p)),
    },
    { label: "视图：资源管理器", key: "⇧⌘E", run: () => ctx.openView("explorer") },
    { label: "视图：在文件中搜索", key: "⇧⌘F", run: () => ctx.openView("search") },
    { label: "视图：源代码管理", key: "⌃⇧G", run: () => ctx.openView("scm") },
    { label: "视图：切换侧栏", key: "⌘B", run: () => ctx.toggleSidebar() },
    { label: "视图：切换终端", key: "⌃`", run: () => ctx.togglePanel("terminal") },
    { label: "视图：问题", run: () => ctx.togglePanel("problems", true) },
    { label: "视图：收起工作台", key: "⌥⌘B", run: () => ctx.setEnabled(false) },
    { label: "编辑器：转到行…", key: "⌃G", run: () => ctx.showQuick(":") },
    {
      label: "编辑器：转到符号…",
      key: "⇧⌘O",
      run: () => {
        editor?.focus();
        editor?.trigger("quick", "editor.action.quickOutline");
      },
    },
    {
      label: "编辑器：格式化文档",
      key: "⌥⇧F",
      run: () => {
        editor?.focus();
        editor?.trigger("quick", "editor.action.formatDocument");
      },
    },
    {
      label: "编辑器：切换「保存时格式化」",
      run: async () => (await ctx.codeModule()).toggleFormatOnSave?.(),
    },
    { label: "视图：扩展", key: "⇧⌘X", run: () => ctx.openView("extensions") },
    {
      label: "AI：模型路由（补全 / 行内修改用哪些模型）",
      run: async () => (await ctx.codeModule()).openRoutePage?.(),
    },
    { label: "编辑器：切换缩略图", run: () => ctx.toggleMinimap() },
    {
      label: "编辑器：切换自动换行",
      key: "⌥Z",
      run: () => {
        editor?.updateOptions?.({ wordWrap: wordWrapOn ? "off" : "on" });
      },
    },
    {
      label: "编辑器：编辑器命令面板（Monaco）",
      key: "F1",
      run: () => {
        editor?.focus();
        editor?.trigger("quick", "editor.action.quickCommand");
      },
    },
    {
      label: "Git：和上次提交比较",
      run: () => {
        const active = ctx.getActivePath();
        if (active) {
          void ctx.openDiff(active);
        }
      },
    },
    { label: "Git：刷新", run: () => ctx.refreshGit() },
    { label: "碧琪：问碧琪（带上选中的代码）", key: "⌘L", run: () => ctx.askPinkie() },
    {
      label: "碧琪：让碧琪看看当前文件",
      run: () => {
        const active = ctx.getActivePath();
        if (active) {
          ctx.askAboutFile(active);
        }
      },
    },
    {
      label: "碧琪：" + (followOn ? "关闭" : "打开") + "「跟随碧琪的改动」",
      run: () => {
        ctx.store.set("follow", !followOn);
        ctx.toast(!followOn ? "碧琪改文件时会在工作台里打开" : "不再自动打开碧琪改的文件");
      },
    },
    {
      label: "运行：运行当前文件",
      key: "F5",
      run: async () => (await ctx.codeModule()).runActive?.(),
    },
    {
      label: "编辑器：让碧琪修改选中的代码（行内）",
      key: "⌘I",
      run: async () => (await ctx.codeModule()).inlineEdit?.(),
    },
    {
      label: "项目：在访达中显示",
      run: () =>
        ctx
          .runRpc("pinkie.fs.reveal", { path: "" })
          .catch((e: unknown) => ctx.toast(e instanceof Error ? e.message : String(e))),
    },
    { label: "项目：刷新文件", run: () => ctx.refreshAll() },
  ];
}

/* ───────── 快速打开面板 ───────── */

/** One row in the quick-open palette, however it was produced (file, command, line, symbol, language). */
export interface QuickItem {
  label: string;
  positions?: number[];
  detail?: string;
  icon?: string;
  file?: string;
  run: () => void | Promise<void>;
}

/** Mutable quick-open state, owned by the caller — never module-level. */
export interface QuickOpenState {
  items: QuickItem[];
  index: number;
}

/** Creates a fresh, closed quick-open state container. */
export function createQuickOpenState(): QuickOpenState {
  return { items: [], index: 0 };
}

/** Dependencies for the quick-open palette. */
export interface QuickOpenContext {
  dom: DomHelpers;
  quickHost: HTMLElement;
  getEditorAreaRect: () => DOMRect;
  store: WorkbenchStore;
  fileListCtx: FileListContext;
  monaco: MonacoLike | null;
  getEditor: () => WorkbenchEditorLike | null;
  getActiveTab: () => Tab<WorkbenchTextModel> | undefined;
  flashLine: (line: number) => void;
  openFile: (path: string, options?: OpenFileOptions) => void | Promise<void>;
  commandsCtx: CommandsContext;
  hideMenu: () => void;
}

/** Hides and clears the quick-open palette. */
export function hideQuick(ctx: Pick<QuickOpenContext, "quickHost">): void {
  ctx.quickHost.hidden = true;
  ctx.quickHost.replaceChildren();
}

/**
 * Opens the quick-open palette anchored over the editor area and wires its
 * input to one of five modes based on its leading character: `>` commands,
 * `:` go-to-line, `@` go-to-symbol, `#` set-language, or plain file search.
 */
export async function showQuick(
  ctx: QuickOpenContext,
  state: QuickOpenState,
  prefix = "",
): Promise<void> {
  ctx.hideMenu();
  ctx.quickHost.hidden = false;
  ctx.quickHost.replaceChildren();
  const r = ctx.getEditorAreaRect();
  ctx.quickHost.style.left = r.left + r.width / 2 + "px";
  ctx.quickHost.style.top = r.top + 6 + "px";
  const input = ctx.dom.el("input", "pk-wb-quick__input") as HTMLInputElement;
  input.spellcheck = false;
  input.value = prefix;
  input.placeholder = "按文件名搜索（> 命令，: 跳到行，@ 符号，# 语言）";
  const list = ctx.dom.el("div", "pk-wb-quick__list");
  list.setAttribute("role", "listbox");
  ctx.quickHost.append(input, list);
  input.focus();
  input.setSelectionRange(prefix.length, prefix.length);
  const files = await fileList(ctx.fileListCtx);
  const recent = ctx.store.get<string[]>("recent." + ctx.fileListCtx.root, []);

  const paint = (): void => {
    list.replaceChildren();
    state.items.forEach((item, i) => {
      const row = ctx.dom.el("div", "pk-wb-quick__item" + (i === state.index ? " is-active" : ""));
      row.setAttribute("role", "option");
      row.append(
        item.file
          ? ctx.dom.fileIcon(item.label, "file")
          : ctx.dom.icon(item.icon ?? "circle-small"),
      );
      const label = ctx.dom.el("span", "pk-wb-quick__label");
      label.append(highlight(ctx.dom, item.label, item.positions));
      row.append(label);
      if (item.detail) {
        row.append(ctx.dom.el("span", "pk-wb-quick__detail", item.detail));
      }
      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        state.index = i;
        choose();
      });
      list.append(row);
    });
    list.children[state.index]?.scrollIntoView({ block: "nearest" });
  };

  const choose = (): void => {
    const item = state.items[state.index];
    hideQuick(ctx);
    void item?.run();
  };

  const update = (): void => {
    const v = input.value;
    state.index = 0;
    if (v.startsWith(">")) {
      updateCommands(ctx, state, v.slice(1).trim());
    } else if (v.startsWith(":")) {
      updateGotoLine(ctx, state, v.slice(1));
    } else if (v.startsWith("@")) {
      state.items = [
        {
          label: "转到当前文件里的符号",
          icon: "symbol-class",
          run: () => {
            const editor = ctx.getEditor();
            editor?.focus();
            editor?.trigger("quick", "editor.action.quickOutline");
          },
        },
      ];
    } else if (v.startsWith("#")) {
      updateLanguagePicker(ctx, state, v.slice(1).trim());
    } else {
      updateFileSearch(ctx, state, v.trim().replace(/\s+/g, ""), files, recent);
    }
    paint();
  };

  input.addEventListener("input", update);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      state.index = Math.min(state.items.length - 1, state.index + 1);
      paint();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      state.index = Math.max(0, state.index - 1);
      paint();
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose();
    } else if (e.key === "Escape") {
      e.preventDefault();
      hideQuick(ctx);
      ctx.getEditor()?.focus();
    }
    e.stopPropagation();
  });
  input.addEventListener("blur", () => setTimeout(() => hideQuick(ctx), 120));
  update();
}

/** Fills `state.items` with the fuzzy-matched `>`-command list. */
function updateCommands(ctx: QuickOpenContext, state: QuickOpenState, query: string): void {
  state.items = buildCommands(ctx.commandsCtx)
    .map((c) => ({ c, m: query ? fuzzy(query, c.label) : { score: 0, positions: [] } }))
    .filter((x): x is { c: WorkbenchCommand; m: FuzzyMatch } => x.m !== null)
    .toSorted((a, b) => b.m.score - a.m.score)
    .map(({ c, m }) => ({
      label: c.label,
      positions: m.positions,
      detail: c.key ? ctx.dom.keyLabel(c.key) : "",
      icon: "symbol-event",
      run: c.run,
    }));
}

/** Fills `state.items` with the single go-to-line row for the `:` mode. */
function updateGotoLine(ctx: QuickOpenContext, state: QuickOpenState, rest: string): void {
  const [lineStr, colStr] = rest.split(/[:,]/);
  const line = Number(lineStr);
  const col = Number(colStr);
  const editor = ctx.getEditor();
  const model = editor?.getModel();
  const tab = ctx.getActiveTab();
  if (editor && model && tab?.kind === "text") {
    state.items = [
      {
        label: line
          ? "转到第 " + line + " 行" + (col ? "，第 " + col + " 列" : "")
          : "输入行号（共 " + model.getLineCount() + " 行）",
        icon: "list-ordered",
        run: () => {
          if (!line) {
            return;
          }
          editor.revealLineInCenter(line);
          editor.setPosition({ lineNumber: line, column: col || 1 });
          ctx.flashLine(line);
          editor.focus();
        },
      },
    ];
  } else {
    state.items = [{ label: "先打开一个文件", icon: "info", run: () => {} }];
  }
}

/** Fills `state.items` with the fuzzy-matched language list for the `#` mode. */
function updateLanguagePicker(ctx: QuickOpenContext, state: QuickOpenState, query: string): void {
  const tab = ctx.getActiveTab();
  const languages = ctx.monaco?.languages.getLanguages() ?? [];
  state.items = languages
    .map((l) => ({
      l,
      m: query ? fuzzy(query, l.aliases?.[0] ?? l.id) : { score: 0, positions: [] },
    }))
    .filter((x): x is { l: MonacoLanguageInfo; m: FuzzyMatch } => x.m !== null)
    .toSorted((a, b) => b.m.score - a.m.score)
    .slice(0, 60)
    .map(({ l, m }) => ({
      label: l.aliases?.[0] ?? l.id,
      positions: m.positions,
      detail: l.id,
      icon: "symbol-keyword",
      run: () => {
        if (tab?.model && ctx.monaco) {
          ctx.monaco.editor.setModelLanguage(tab.model, l.id);
        }
      },
    }));
}

/** Fills `state.items` with the fuzzy-matched (or "recent + rest") file list for plain search. */
function updateFileSearch(
  ctx: QuickOpenContext,
  state: QuickOpenState,
  query: string,
  files: string[],
  recent: string[],
): void {
  let picked: { p: string; m: FuzzyMatch }[];
  if (!query) {
    picked = [
      ...recent.filter((p) => files.includes(p)),
      ...files.filter((p) => !recent.includes(p)),
    ]
      .slice(0, 60)
      .map((p) => ({ p, m: { score: 0, positions: [] } }));
  } else {
    picked = files
      .map((p) => ({ p, m: fuzzy(query, p) }))
      .filter((x): x is { p: string; m: FuzzyMatch } => x.m !== null)
      .toSorted((a, b) => b.m.score - a.m.score)
      .slice(0, 60);
  }
  state.items = picked.map(({ p, m }) => {
    const base = p.lastIndexOf("/") + 1;
    return {
      label: p.slice(base),
      positions: m.positions.filter((x) => x >= base).map((x) => x - base),
      detail: p.slice(0, Math.max(0, base - 1)),
      file: p,
      run: () => ctx.openFile(p, { pinned: true }),
    };
  });
  if (!files.length) {
    state.items = [{ label: "正在读取文件列表…", icon: "loading", run: () => {} }];
  }
}

/* ───────── 右键菜单 ───────── */

/** One context-menu entry, or `"-"` for a separator row. */
export type MenuItem =
  | "-"
  | {
      label: string;
      icon?: string;
      key?: string;
      run: () => void;
    };

/** Dependencies for the right-click context menu. */
export interface MenuContext {
  dom: DomHelpers;
  menuHost: HTMLElement;
  hideQuickCtx: Pick<QuickOpenContext, "quickHost">;
}

/** Hides the context menu. */
export function hideMenu(ctx: Pick<MenuContext, "menuHost">): void {
  ctx.menuHost.hidden = true;
}

/** Opens the context menu at `(x, y)`, clamped to stay inside the viewport. */
export function showMenu(ctx: MenuContext, items: MenuItem[], x: number, y: number): void {
  hideQuick(ctx.hideQuickCtx);
  ctx.menuHost.replaceChildren();
  for (const item of items) {
    if (item === "-") {
      ctx.menuHost.append(ctx.dom.el("div", "pk-wb-menu__sep"));
      continue;
    }
    const b = ctx.dom.el("button", "pk-wb-menu__item") as HTMLButtonElement;
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.append(
      item.icon ? ctx.dom.icon(item.icon) : ctx.dom.el("i", "pk-wb-menu__pad"),
      ctx.dom.el("span", "", item.label),
    );
    if (item.key) {
      b.append(ctx.dom.el("kbd", "", ctx.dom.keyLabel(item.key)));
    }
    b.addEventListener("click", () => {
      hideMenu(ctx);
      item.run();
    });
    ctx.menuHost.append(b);
  }
  ctx.menuHost.hidden = false;
  const r = ctx.menuHost.getBoundingClientRect();
  ctx.menuHost.style.left = Math.min(x, innerWidth - r.width - 8) + "px";
  ctx.menuHost.style.top = Math.min(y, innerHeight - r.height - 8) + "px";
  ctx.menuHost.querySelector("button")?.focus();
}

/**
 * Wires the menu's own dismiss-on-outside-click and arrow-key navigation.
 * Call once during setup; it reads `menuHost`'s current contents on each event.
 */
export function wireMenuDismissal(ctx: Pick<MenuContext, "menuHost">): void {
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!ctx.menuHost.hidden && !ctx.menuHost.contains(e.target as Node)) {
        hideMenu(ctx);
      }
    },
    true,
  );
  ctx.menuHost.addEventListener("keydown", (e) => {
    const items = [...ctx.menuHost.querySelectorAll("button")];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(i + 1) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(i - 1 + items.length) % items.length]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      hideMenu(ctx);
    }
  });
}

/* ───────── 提示条（toast / bar） ───────── */

/** An action button attached to a toast or notice bar. */
export interface NoticeAction {
  label: string;
  run: () => void;
}

/** Dependencies for toast notices and the persistent notice bar. */
export interface NoticeContext {
  dom: DomHelpers;
  noticeHost: HTMLElement;
  noticeBar: HTMLElement;
}

/**
 * Shows a transient toast in `noticeHost`, capped at 3 concurrent toasts.
 * Auto-dismisses after 3.6s (9s when it carries an action button).
 */
export function showNotice(ctx: NoticeContext, message: string, action?: NoticeAction): void {
  const t = ctx.dom.el("div", "pk-wb-toast");
  t.setAttribute("role", "status");
  t.append(ctx.dom.el("span", "", message));
  if (action) {
    const b = ctx.dom.el("button", "pk-wb-toast__act", action.label) as HTMLButtonElement;
    b.type = "button";
    b.addEventListener("click", () => {
      t.remove();
      action.run();
    });
    t.append(b);
  }
  const x = ctx.dom.button("close", "关闭", () => t.remove(), "pk-wb-toast__x");
  t.append(x);
  ctx.noticeHost.append(t);
  while (ctx.noticeHost.children.length > 3) {
    ctx.noticeHost.firstChild?.remove();
  }
  setTimeout(
    () => {
      t.classList.add("is-out");
      setTimeout(() => t.remove(), 260);
    },
    action ? 9000 : 3600,
  );
}

/** Shows the persistent, dismissable warning bar with one or more action buttons. */
export function showBar(ctx: NoticeContext, message: string, actions: NoticeAction[]): void {
  ctx.noticeBar.hidden = false;
  ctx.noticeBar.replaceChildren(
    ctx.dom.icon("warning"),
    ctx.dom.el("span", "pk-wb-notice__text", message),
  );
  for (const a of actions) {
    const b = ctx.dom.el("button", "pk-wb-btn", a.label) as HTMLButtonElement;
    b.type = "button";
    b.addEventListener("click", () => a.run());
    ctx.noticeBar.append(b);
  }
  ctx.noticeBar.append(ctx.dom.button("close", "关闭", () => hideNotice(ctx)));
}

/** Hides the persistent notice bar. */
export function hideNotice(ctx: Pick<NoticeContext, "noticeBar">): void {
  ctx.noticeBar.hidden = true;
}

/* ───────── 快捷键 ───────── */

/** Dependencies for the global workbench keyboard-shortcut handler. */
export interface KeyboardContext {
  isMac: boolean;
  benchKey: (event: KeyboardEvent) => boolean;
  wanted: () => boolean;
  isVisible: () => boolean;
  benchRoot: HTMLElement;
  quickHost: HTMLElement;
  setEnabled: (enabled: boolean) => void;
  showQuick: (prefix?: string) => void | Promise<void>;
  openView: (view: SideViewName) => void;
  togglePanel: (panel: "terminal" | "problems", force?: boolean) => void;
  toggleSidebar: () => void;
  saveActive: () => void | Promise<void>;
  closeTab: (path: string) => void;
  getActivePath: () => string | undefined;
  getTabPaths: () => string[];
  activate: (path: string) => void | Promise<void>;
}

/**
 * Installs the document-level `keydown` listener that drives every
 * workbench keyboard shortcut (quick-open, panel toggles, tab navigation,
 * show/hide the whole workbench). Returns a disposer.
 */
export function installKeyboardShortcuts(ctx: KeyboardContext): () => void {
  const handler = (event: KeyboardEvent): void => {
    if (!ctx.isVisible()) {
      if (ctx.benchKey(event) && ctx.wanted()) {
        event.preventDefault();
        ctx.setEnabled(true);
      }
      return;
    }
    const mod = ctx.isMac ? event.metaKey : event.ctrlKey;
    const inBench =
      ctx.benchRoot.contains(event.target as Node) || ctx.quickHost.contains(event.target as Node);
    const k = event.code;
    const hit = (cond: boolean, fn: () => void): boolean => {
      if (!cond) {
        return false;
      }
      event.preventDefault();
      event.stopPropagation();
      fn();
      return true;
    };
    if (hit(mod && !event.shiftKey && !event.altKey && k === "KeyP", () => ctx.showQuick(""))) {
      return;
    }
    if (hit(mod && event.shiftKey && k === "KeyP" && inBench, () => ctx.showQuick(">"))) {
      return;
    }
    if (hit(mod && event.shiftKey && k === "KeyF", () => ctx.openView("search"))) {
      return;
    }
    if (hit(mod && event.shiftKey && k === "KeyE", () => ctx.openView("explorer"))) {
      return;
    }
    if (hit(event.ctrlKey && event.shiftKey && k === "KeyG", () => ctx.openView("scm"))) {
      return;
    }
    if (hit(mod && event.shiftKey && k === "KeyX", () => ctx.openView("extensions"))) {
      return;
    }
    if (hit(event.ctrlKey && k === "Backquote", () => ctx.togglePanel("terminal"))) {
      return;
    }
    if (hit(ctx.benchKey(event), () => ctx.setEnabled(false))) {
      return;
    }
    if (!inBench) {
      return;
    }
    if (hit(mod && !event.shiftKey && k === "KeyB", () => ctx.toggleSidebar())) {
      return;
    }
    if (hit(mod && k === "KeyS", () => ctx.saveActive())) {
      return;
    }
    if (
      hit(mod && k === "KeyW" && Boolean(ctx.getActivePath()), () => {
        const active = ctx.getActivePath();
        if (active) {
          ctx.closeTab(active);
        }
      })
    ) {
      return;
    }
    if (hit(event.ctrlKey && k === "KeyG", () => ctx.showQuick(":"))) {
      return;
    }
    const paths = ctx.getTabPaths();
    hit(
      mod && event.altKey && (k === "ArrowRight" || k === "ArrowLeft") && paths.length > 1,
      () => {
        const active = ctx.getActivePath();
        const i = paths.findIndex((p) => p === active);
        const next = paths[(i + (k === "ArrowRight" ? 1 : -1) + paths.length) % paths.length];
        void ctx.activate(next);
      },
    );
  };
  document.addEventListener("keydown", handler, true);
  return () => document.removeEventListener("keydown", handler, true);
}

/* ───────── 刷新与监听 ───────── */

/** Dependencies for the top-level render/refresh orchestration. */
export interface RenderAllContext {
  isVisible: () => boolean;
  wanted: () => boolean;
  renderSide: () => void;
  renderTabs: () => void;
  renderCrumbs: () => void;
  hasActiveTab: () => boolean;
  renderWelcome: () => void;
  renderPanel: () => void;
  renderStatus: () => void;
  place: () => void;
}

/** Re-renders every workbench surface, when the workbench is visible and wanted. */
export function renderAll(ctx: RenderAllContext): void {
  if (!ctx.isVisible() || !ctx.wanted()) {
    return;
  }
  ctx.renderSide();
  ctx.renderTabs();
  ctx.renderCrumbs();
  if (!ctx.hasActiveTab()) {
    ctx.renderWelcome();
  }
  ctx.renderPanel();
  ctx.renderStatus();
  ctx.place();
}

/** Dependencies for a full data refresh (file cache, tree, git, open-file liveness). */
export interface RefreshAllContext {
  clearFilesCache: () => void;
  refreshTree: () => void | Promise<void>;
  refreshGit: () => void | Promise<void>;
  checkOpenFiles: () => void | Promise<void>;
}

/** Drops the cached file list and refreshes the tree, git status, and open-file liveness. */
export async function refreshAll(ctx: RefreshAllContext): Promise<void> {
  ctx.clearFilesCache();
  await ctx.refreshTree();
  await ctx.refreshGit();
  void ctx.checkOpenFiles();
}

/* ───────── followAgent：碧琪用工具改文件时跟随打开 ───────── */

/** Resolves `raw` (an absolute or root-relative path from a tool call) to a repo-relative path. */
export function relativePath(root: string, raw: string | undefined): string {
  let p = String(raw ?? "");
  if (!p) {
    return "";
  }
  const rootDir = root.replace(/\/$/, "");
  if (p.startsWith(rootDir + "/")) {
    p = p.slice(rootDir.length + 1);
  } else if (p.startsWith("/")) {
    return p;
  }
  return p.replace(/^\.\//, "");
}

/** Arguments captured from a tool call's `start` phase, keyed by `toolCallId`. */
export type ToolArgs = Record<string, unknown>;

/**
 * Bounded (<=200 entries) FIFO store for in-flight tool-call arguments,
 * owned by the caller rather than kept as module state.
 */
export interface ToolArgsStore {
  get: (toolCallId: string) => ToolArgs | undefined;
  /** Evicts the oldest entry first when the store is at capacity. */
  set: (toolCallId: string, args: ToolArgs) => void;
  delete: (toolCallId: string) => void;
  size: () => number;
}

/** Creates a `ToolArgsStore` backed by a plain `Map`, capped at 200 entries. */
export function createToolArgsStore(): ToolArgsStore {
  const map = new Map<string, ToolArgs>();
  return {
    get: (id) => map.get(id),
    set: (id, args) => {
      map.set(id, args);
      if (map.size > 200) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) {
          map.delete(oldest);
        }
      }
    },
    delete: (id) => {
      map.delete(id);
    },
    size: () => map.size,
  };
}

/** A tool-stream event payload, as relayed by `pinkie:gateway-event`. */
export interface ToolEventData {
  phase?: string;
  state?: string;
  isError?: boolean;
  toolCallId?: string;
  args?: ToolArgs;
}

/** Dependencies for following the agent's write/edit/show tool calls. */
export interface FollowAgentContext {
  root: string;
  toolArgs: ToolArgsStore;
  store: WorkbenchStore;
  openFile: (path: string, options?: OpenFileOptions) => void | Promise<void>;
  findTab: (path: string) => Tab | undefined;
}

/**
 * Tracks each tool call's `start` args, and on a successful `write`/`edit`
 * result (or a `workbench_show` call) opens the affected file — pinned and
 * focused for an explicit `workbench_show`, or as an unfocused preview tab
 * when "follow" is on and the file isn't already open with unsaved edits.
 */
export function followAgent(ctx: FollowAgentContext, tool: string, data: ToolEventData): void {
  if (data.phase === "start" && data.toolCallId) {
    ctx.toolArgs.set(data.toolCallId, data.args ?? {});
    return;
  }
  if (data.phase !== "result" || data.isError) {
    return;
  }
  const toolCallId = data.toolCallId ?? "";
  const args = ctx.toolArgs.get(toolCallId) ?? {};
  ctx.toolArgs.delete(toolCallId);
  if (tool === "workbench_show") {
    const p = relativePath(ctx.root, args.path as string | undefined);
    if (p) {
      void ctx.openFile(p, {
        pinned: true,
        line: Number(args.line) || undefined,
        focus: false,
      });
    }
    return;
  }
  if (/^(write|edit)$/i.test(tool) && ctx.store.get("follow", true)) {
    const p = relativePath(ctx.root, (args.path ?? args.file_path) as string | undefined);
    if (p && !ctx.findTab(p)?.dirty) {
      setTimeout(() => void ctx.openFile(p, { preview: !ctx.findTab(p), focus: false }), 350);
    }
  }
}

/* ───────── ResizeObserver 布局同步 ───────── */

/** Anything with a Monaco-style `layout({width, height})` method. */
export interface Layoutable {
  layout: (size: { width: number; height: number }) => void;
}

/** Dependencies for keeping the Monaco/diff editors and overall placement in sync with layout changes. */
export interface WorkbenchResizeSyncDeps {
  monacoHost: HTMLElement;
  diffHost: HTMLElement;
  getEditor: () => Layoutable | null;
  getDiffEditor: () => Layoutable | null;
  fitStatus: () => void;
  isVisible: () => boolean;
  place: () => void;
  getMainContent: () => HTMLElement | null;
  /** Polls at `intervalMs` until a main-content node is found, calling `onFound` each time. */
  pollForMainContent: (onFound: () => void, intervalMs: number) => void;
  /** Debounce window for the content-resize → `place()` reaction. Defaults to 30ms. */
  debounceMs?: number;
}

export interface WorkbenchResizeSync {
  dispose: () => void;
}

/**
 * Resizes only the editor whose actual host changed (including hidden →
 * shown), and re-runs `place()` when the main content area's own geometry
 * changes. Geometry observation never re-layouts an editor that didn't
 * change size, and never touches unrelated DOM.
 */
export function createWorkbenchResizeSync(deps: WorkbenchResizeSyncDeps): WorkbenchResizeSync {
  let editorLayoutFrame = 0;
  const editorSizes = new WeakMap<Layoutable, string>();
  const editorResize = new ResizeObserver(() => {
    if (editorLayoutFrame) {
      return;
    }
    editorLayoutFrame = requestAnimationFrame(() => {
      editorLayoutFrame = 0;
      deps.fitStatus();
      const pairs: [HTMLElement, Layoutable | null][] = [
        [deps.monacoHost, deps.getEditor()],
        [deps.diffHost, deps.getDiffEditor()],
      ];
      for (const [node, instance] of pairs) {
        const width = node.clientWidth;
        const height = node.clientHeight;
        if (!instance || !width || !height) {
          continue;
        }
        const size = width + ":" + height;
        if (editorSizes.get(instance) !== size) {
          editorSizes.set(instance, size);
          instance.layout({ width, height });
        }
      }
    });
  });
  editorResize.observe(deps.monacoHost);
  editorResize.observe(deps.diffHost);

  let placeTimer = 0;
  const debounceMs = deps.debounceMs ?? 30;
  const contentResize = new ResizeObserver(() => {
    clearTimeout(placeTimer);
    placeTimer = window.setTimeout(() => {
      if (deps.isVisible()) {
        deps.place();
      }
    }, debounceMs);
  });
  const observedContent = new WeakSet<HTMLElement>();
  const watchContent = (): void => {
    const content = deps.getMainContent();
    if (content && !observedContent.has(content)) {
      observedContent.add(content);
      contentResize.observe(content);
    }
  };
  deps.pollForMainContent(watchContent, 1500);
  watchContent();

  return {
    dispose: () => {
      editorResize.disconnect();
      contentResize.disconnect();
      clearTimeout(placeTimer);
      if (editorLayoutFrame) {
        cancelAnimationFrame(editorLayoutFrame);
      }
    },
  };
}

/* ───────── 公开 API 控制器 ───────── */

/** A custom in-editor-area page, e.g. the "AI model routing" settings screen. */
export interface WorkbenchPage {
  id: string;
  title: string;
  iconName: string;
  render: (mountNode: unknown) => void;
}

/** One entry registered in the status bar by a code-module feature. */
export interface StatusItem {
  id: string;
  render: () => HTMLElement;
}

/** RPC call signature used throughout the workbench. */
export type RpcCall = (
  method: string,
  params: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<unknown>;

/** All dependencies the public workbench API is assembled from. */
export interface WorkbenchApiDeps {
  rpc: RpcCall;
  toast: (message: string) => void;
  absolute: (path: string) => string;
  findTab: (path: string) => Tab | undefined;
  openFile: (path: string, options?: OpenFileOptions) => void | Promise<void>;
  openDiff: (path: string) => void | Promise<void>;
  statusFlash: (message: string) => void;
  insertIntoComposer: (text: string) => void;
  togglePanel: (panel: "terminal" | "problems", force?: boolean) => void;
  terminalType: (text: string) => void;
  renderStatus: () => void;
  renderTabs: () => void;
  basename: (path: string) => string;
  dirname: (path: string) => string;
  shellQuote: (value: string) => string;
  keyLabel: (key: string) => string;
  fileList: () => Promise<string[]>;
  saveActive: () => void | Promise<void>;
  getDirtyTextTabPaths: () => string[];
  setActivePath: (path: string) => void;
  getActivePath: () => string | undefined;
  openView: (view: SideViewName) => void;
  showMenu: (items: MenuItem[], x: number, y: number) => void;
  codeModule: () => Promise<CodeModuleApi>;
  getPageTab: (path: string) => Tab | undefined;
  pushPageTab: (tab: Tab) => void;
  activate: (path: string) => void | Promise<void>;
  isPageActive: (id: string) => boolean;
  loadExtensions: (force: boolean) => void | Promise<void>;
  showExtensionSearch: (query: string) => void;
  setEnabled: (enabled: boolean) => void;
  isVisible: () => boolean;
  refreshAll: () => void | Promise<void>;
  getEditor: () => WorkbenchEditorLike | null;
  getMonaco: () => MonacoLike | null;
  registerStatusItem: (item: StatusItem) => void;
  unregisterStatusItem: (id: string) => void;
}

/** The typed public workbench API — what code-editor/language/AI features call into. */
export interface WorkbenchApi {
  open: () => void;
  close: () => void;
  toggle: () => void;
  openFile: (path: string, options?: OpenFileOptions) => void | Promise<void>;
  refresh: () => void | Promise<void>;
  showDiff: (path: string) => void | Promise<void>;
  addStatusItem: (item: StatusItem) => void;
  removeStatusItem: (id: string) => void;
  getEditor: () => WorkbenchEditorLike | null;
  getMonaco: () => MonacoLike | null;
  rpc: RpcCall;
  toast: (message: string) => void;
  absolute: (path: string) => string;
  findTab: (path: string) => Tab | undefined;
  statusFlash: (message: string) => void;
  insertIntoComposer: (text: string) => void;
  togglePanel: (panel: "terminal" | "problems", force?: boolean) => void;
  terminalType: (text: string) => void;
  renderStatus: () => void;
  renderTabs: () => void;
  basename: (path: string) => string;
  dirname: (path: string) => string;
  shellQuote: (value: string) => string;
  keyLabel: (key: string) => string;
  fileList: () => Promise<string[]>;
  saveAll: () => Promise<void>;
  openView: (view: SideViewName) => void;
  showMenu: (items: MenuItem[], x: number, y: number) => void;
  codeModule: () => Promise<CodeModuleApi>;
  openPage: (page: WorkbenchPage) => Promise<void>;
  refreshPage: (id: string) => void;
  loadExtensions: () => void | Promise<void>;
  showExtension: (query: string) => void;
}

/**
 * Builds the typed public workbench API consumed by the language/AI/run
 * code module — equivalent to the former legacy workbench global hook
 * surface, but returned as a plain object instead of mutating a global.
 * `editor` / `monaco` stay live via the getters in `deps` rather than a
 * value captured at construction time, matching the original's use of
 * `Object.defineProperty` accessors.
 */
export function createWorkbenchApi(deps: WorkbenchApiDeps): WorkbenchApi {
  const saveAll = async (): Promise<void> => {
    const keep = deps.getActivePath();
    for (const path of deps.getDirtyTextTabPaths()) {
      deps.setActivePath(path);
      await deps.saveActive();
    }
    if (keep !== undefined) {
      deps.setActivePath(keep);
    }
  };

  const openPage = async (page: WorkbenchPage): Promise<void> => {
    const path = "page:" + page.id;
    let tab = deps.getPageTab(path);
    if (!tab) {
      tab = {
        path,
        name: page.title,
        title: page.title,
        kind: "page",
        icon: page.iconName,
        pinned: true,
        render: page.render,
      };
      deps.pushPageTab(tab);
    } else {
      tab.render = page.render;
    }
    await deps.activate(path);
  };

  const refreshPage = (id: string): void => {
    if (deps.isPageActive("page:" + id)) {
      const active = deps.getActivePath();
      if (active) {
        void deps.activate(active);
      }
    }
  };

  return {
    open: () => deps.setEnabled(true),
    close: () => deps.setEnabled(false),
    toggle: () => deps.setEnabled(!deps.isVisible()),
    openFile: deps.openFile,
    refresh: () => deps.refreshAll(),
    showDiff: deps.openDiff,
    addStatusItem: deps.registerStatusItem,
    removeStatusItem: deps.unregisterStatusItem,
    getEditor: deps.getEditor,
    getMonaco: deps.getMonaco,
    rpc: deps.rpc,
    toast: deps.toast,
    absolute: deps.absolute,
    findTab: deps.findTab,
    statusFlash: deps.statusFlash,
    insertIntoComposer: deps.insertIntoComposer,
    togglePanel: deps.togglePanel,
    terminalType: deps.terminalType,
    renderStatus: deps.renderStatus,
    renderTabs: deps.renderTabs,
    basename: deps.basename,
    dirname: deps.dirname,
    shellQuote: deps.shellQuote,
    keyLabel: deps.keyLabel,
    fileList: deps.fileList,
    saveAll,
    openView: deps.openView,
    showMenu: deps.showMenu,
    codeModule: deps.codeModule,
    openPage,
    refreshPage,
    loadExtensions: () => deps.loadExtensions(true),
    showExtension: deps.showExtensionSearch,
  };
}

/** Dependencies for `askPinkie`. */
export interface AskPinkieContext extends ComposerContext {
  setWorkspaceView: (view: "chat") => void;
  place: () => void;
  getActiveTab: () => Tab<WorkbenchTextModel> | undefined;
  getEditor: () => WorkbenchEditorLike | null;
}

/**
 * Switches to the chat view and inserts a prompt about the active tab —
 * the selected code (fenced, with a `path:L..` header) when there is a
 * selection, otherwise just a reference to the file.
 */
export function askPinkie(ctx: AskPinkieContext, prefix = ""): void {
  ctx.setWorkspaceView("chat");
  ctx.place();
  const tab = ctx.getActiveTab();
  const file = tab?.kind === "diff" ? tab.source : tab?.path;
  const model = tab?.kind === "text" ? tab.model : undefined;
  const editor = ctx.getEditor();
  if (model && editor) {
    const sel = editor.getSelection();
    if (sel && !sel.isEmpty()) {
      const code = model.getValueInRange(sel);
      if (code) {
        const range =
          sel.startLineNumber === sel.endLineNumber
            ? "L" + sel.startLineNumber
            : "L" + sel.startLineNumber + "-L" + sel.endLineNumber;
        const fence = code.includes("```") ? "````" : "```";
        insertIntoComposer(
          ctx,
          (prefix ? prefix + "\n" : "") +
            "`" +
            file +
            ":" +
            range +
            "`\n" +
            fence +
            model.getLanguageId() +
            "\n" +
            code.replace(/\s+$/, "") +
            "\n" +
            fence +
            "\n",
        );
        return;
      }
    }
  }
  if (file) {
    insertIntoComposer(ctx, (prefix || "关于这个文件：") + " `" + file + "`\n");
    return;
  }
  ctx.getComposerTextarea()?.focus();
}
