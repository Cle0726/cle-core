import type { WorkbenchDocument } from "./types.ts";

/* ───────── 共享数据类型 ───────── */

export interface GitChange {
  path: string;
  status: string;
  staged: boolean;
}

export interface GitState {
  repo: boolean;
  branch: string;
  ahead: number;
  behind: number;
  changes: GitChange[];
}

export interface TabModel {
  getLanguageId?: () => string | undefined;
}

export interface TabInfo {
  path: string;
  dirty: boolean;
  model?: TabModel;
}

export type GitActionName = "stage" | "unstage" | "discard" | "commit";

export interface GitActionOptions {
  message?: string;
  all?: boolean;
}

export type GitActionFn = (
  action: GitActionName,
  paths: string[],
  options?: GitActionOptions,
) => Promise<unknown>;

export interface StoreApi {
  get(key: string, fallback: string): string;
  set(key: string, value: string): void;
}

export type RpcFn = <T = unknown>(
  method: string,
  params: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<T>;

export type PathFn = (path: string) => string;
export type LangNameFn = (langId: string) => string;
export type KeyLabelFn = (key: string) => string;
export type FileIconFn = (name: string, kind: string) => HTMLElement;
export type IconButtonFn = (
  name: string,
  label: string,
  onClick: (e: MouseEvent) => void,
) => HTMLElement;
export type TogglePanelFn = (panel: string, open: boolean) => void;
export type TerminalTypeFn = (text: string) => void;
export type OpenFileFn = (path: string, options: { pinned: boolean }) => void;
export type OpenDiffFn = (path: string, staged: boolean) => void;
export type SaveActiveFn = () => Promise<void>;
export type ToastFn = (message: string) => void;

export interface ExtJob {
  state: "queued" | "running" | "done";
  action?: "install" | "uninstall";
  ok?: boolean;
  log: string[];
}

export interface ExtItem {
  id: string;
  name: string;
  desc?: string;
  icon: string;
  kind: "lsp" | "format" | "runtime" | "tool";
  source: string;
  installed: boolean;
  removable?: boolean;
  via?: string;
  brew?: boolean;
  version?: string;
  needs?: string;
  langs?: string[];
  license?: string;
  path?: string;
  homepage?: string;
  job?: ExtJob;
}

export interface ExtState {
  busy: boolean;
  items: ExtItem[] | null;
  error: string | null;
  open: string;
}

/* ───────── 本地 DOM 构建工具（基于注入的 doc） ───────── */

function el<K extends keyof HTMLElementTagNameMap>(
  doc: WorkbenchDocument,
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag) as HTMLElementTagNameMap[K];
  if (className) {
    node.className = className;
  }
  if (text) {
    node.textContent = text;
  }
  return node;
}

function icon(doc: WorkbenchDocument, name: string, className = ""): HTMLElement {
  return el(doc, "span", `codicon codicon-${name}${className ? ` ${className}` : ""}`);
}

export interface ScmState {
  view: string;
  sideOpen: boolean;
  root: string;
  git: GitState | null;
  tabs: TabInfo[];
  active: string;
}

export interface ScmContext {
  doc: WorkbenchDocument;
  sideBody: HTMLElement;
  state: ScmState;
  store: StoreApi;
  keyLabel: KeyLabelFn;
  button: IconButtonFn;
  fileIcon: FileIconFn;
  basename: PathFn;
  dirname: PathFn;
  togglePanel: TogglePanelFn;
  terminalType: TerminalTypeFn;
  openFile: OpenFileFn;
  openDiff: OpenDiffFn;
  saveActive: SaveActiveFn;
  toast: ToastFn;
  gitAction: GitActionFn;
}

/* ───────── Git 面板 ───────── */

export function renderScm(ctx: ScmContext): void {
  const {
    doc,
    sideBody,
    state,
    store,
    keyLabel,
    button,
    fileIcon,
    basename,
    dirname,
    togglePanel,
    terminalType,
    openFile,
    openDiff,
    gitAction,
  } = ctx;
  if (state.view !== "scm" || !state.sideOpen) {
    return;
  }
  sideBody.replaceChildren();
  const g = state.git;
  if (!g) {
    sideBody.append(el(doc, "div", "pk-wb-progress"));
    return;
  }
  if (!g.repo) {
    const empty = el(doc, "div", "pk-wb-empty");
    empty.append(
      icon(doc, "source-control", "pk-wb-empty__icon"),
      el(doc, "p", "", "这个文件夹还不是 Git 仓库。"),
    );
    const init = el(doc, "button", "pk-wb-btn", "在终端里初始化（git init）");
    init.type = "button";
    init.addEventListener("click", () => {
      togglePanel("terminal", true);
      setTimeout(() => terminalType("git init\r"), 900);
    });
    empty.append(init);
    sideBody.append(empty);
    return;
  }
  const box = el(doc, "div", "pk-wb-scm");
  const msg = el(doc, "textarea", "pk-wb-scm__msg");
  msg.rows = 3;
  msg.placeholder = "提交说明（" + keyLabel("⌘↵") + " 提交，分支 " + g.branch + "）";
  msg.value = store.get("commitMsg." + state.root, "");
  msg.addEventListener("input", () => store.set("commitMsg." + state.root, msg.value));
  msg.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void commit(ctx);
    }
  });
  const staged = g.changes.filter((c) => c.staged);
  const unstaged = g.changes.filter((c) => !c.staged);
  const go = el(doc, "button", "pk-wb-btn pk-wb-btn--primary");
  go.type = "button";
  go.append(
    icon(doc, "check"),
    el(
      doc,
      "span",
      "",
      staged.length
        ? "提交暂存的 " + staged.length + " 项"
        : unstaged.length
          ? "全部提交"
          : "没有改动",
    ),
  );
  go.disabled = !g.changes.length;
  go.addEventListener("click", () => void commit(ctx));
  box.append(msg, go);
  if (g.ahead || g.behind) {
    box.append(
      el(
        doc,
        "p",
        "pk-wb-msg",
        (g.ahead ? "比远端多 " + g.ahead + " 个提交 " : "") +
          (g.behind ? "落后远端 " + g.behind + " 个提交" : "") +
          "（推送 / 拉取请在终端里做）",
      ),
    );
  }
  const section = (title: string, items: GitChange[], isStaged: boolean): void => {
    if (!items.length) {
      return;
    }
    const sec = el(doc, "div", "pk-wb-scm__sec");
    const head = el(doc, "div", "pk-wb-scm__head");
    head.append(el(doc, "span", "", title), el(doc, "span", "pk-wb-count", String(items.length)));
    const acts = el(doc, "span", "pk-wb-scm__acts");
    if (isStaged) {
      acts.append(
        button("remove", "全部取消暂存", () => {
          void gitAction(
            "unstage",
            items.map((c) => c.path),
          );
        }),
      );
    } else {
      acts.append(
        button("discard", "全部放弃改动", () => {
          void discard(ctx, items);
        }),
        button("add", "全部暂存", () => {
          void gitAction(
            "stage",
            items.map((c) => c.path),
          );
        }),
      );
    }
    head.append(acts);
    sec.append(head);
    for (const c of items) {
      const row = el(doc, "div", "pk-wb-scm__row");
      row.dataset.git = c.status;
      row.tabIndex = 0;
      row.append(
        fileIcon(basename(c.path), "file"),
        el(doc, "span", "pk-wb-scm__name", basename(c.path)),
        el(doc, "span", "pk-wb-scm__dir", dirname(c.path)),
      );
      const a = el(doc, "span", "pk-wb-scm__acts");
      a.append(
        button("go-to-file", "打开文件", (e) => {
          e.stopPropagation();
          openFile(c.path, { pinned: true });
        }),
      );
      if (isStaged) {
        a.append(
          button("remove", "取消暂存", (e) => {
            e.stopPropagation();
            void gitAction("unstage", [c.path]);
          }),
        );
      } else {
        a.append(
          button("discard", "放弃改动", (e) => {
            e.stopPropagation();
            void discard(ctx, [c]);
          }),
          button("add", "暂存", (e) => {
            e.stopPropagation();
            void gitAction("stage", [c.path]);
          }),
        );
      }
      row.append(
        a,
        el(
          doc,
          "span",
          "pk-wb-scm__st",
          c.status === "U" ? "U" : c.status === "C" ? "!" : c.status,
        ),
      );
      row.addEventListener("click", () =>
        c.status === "D" || c.status === "U"
          ? openFile(c.path, { pinned: true })
          : openDiff(c.path, isStaged),
      );
      sec.append(row);
    }
    box.append(sec);
  };
  section("暂存的更改", staged, true);
  section("更改", unstaged, false);
  if (!g.changes.length) {
    box.append(el(doc, "p", "pk-wb-msg", "工作区很干净，没有未提交的改动。"));
  }
  sideBody.append(box);
}

export async function discard(ctx: ScmContext, items: GitChange[]): Promise<void> {
  await ctx.gitAction(
    "discard",
    items.map((c) => c.path),
  );
}

export async function commit(ctx: ScmContext): Promise<void> {
  const { state, sideBody, store, toast, saveActive, gitAction } = ctx;
  const g = state.git;
  if (!g?.repo) {
    return;
  }
  const msgBox = sideBody.querySelector(".pk-wb-scm__msg") as HTMLTextAreaElement | null;
  const message = (msgBox?.value || store.get("commitMsg." + state.root, "")).trim();
  if (!message) {
    toast("先写一句提交说明");
    msgBox?.focus();
    return;
  }
  for (const tab of state.tabs.filter((t) => t.dirty)) {
    if (state.active === tab.path) {
      await saveActive();
    }
  }
  const staged = g.changes.some((c) => c.staged);
  const result = await gitAction("commit", [], { message, all: !staged });
  if (result) {
    store.set("commitMsg." + state.root, "");
    renderScm(ctx);
  }
}

/* ───────── 扩展市场 ───────── */
// 语言服务、格式化 / 检查、运行环境、开发工具：一键安装 / 卸载，不弹确认；装完自动接进补全 / 格式化 / 运行 / code_check

const EXT_KINDS: Record<ExtItem["kind"], string> = {
  lsp: "语言服务",
  format: "格式化与检查",
  runtime: "运行环境",
  tool: "开发工具",
};

const EXT_ICON_FALLBACK: Record<string, string> = {
  github: "github",
  ffmpeg: "file-media",
  sqlite: "database",
  "list-tree": "list-tree",
  globe: "globe",
  "file-media": "file-media",
  search: "search",
  console: "terminal",
  json: "json",
};

const LANG_BY_EXT: Record<string, string> = {
  py: "python",
  go: "go",
  rs: "rust",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  hpp: "cpp",
  m: "objective-c",
  swift: "swift",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  yml: "yaml",
  yaml: "yaml",
  php: "php",
  lua: "lua",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  md: "markdown",
  sql: "sql",
  js: "javascript",
  mjs: "javascript",
  ts: "typescript",
  tsx: "typescript",
  css: "css",
  scss: "scss",
  html: "html",
  json: "json",
  toml: "toml",
};

export interface ExtHostState {
  view: string;
  sideOpen: boolean;
  files?: string[];
  tabs: TabInfo[];
  ext: ExtState;
}

export type RenderExtensionsFn = () => void;

export interface ExtContext {
  doc: WorkbenchDocument;
  state: ExtHostState;
  activityButtons: Record<string, HTMLElement>;
  rpc: RpcFn;
  toast: ToastFn;
  basename: PathFn;
  langName: LangNameFn;
  assetBase: string;
  renderExtensions: RenderExtensionsFn;
}

export async function loadExtensions(ctx: ExtContext, force: boolean): Promise<void> {
  const { state, rpc, renderExtensions } = ctx;
  if (state.ext.busy || (state.ext.items && !force)) {
    return;
  }
  state.ext.busy = true;
  if (state.view === "extensions") {
    renderExtensions();
  }
  try {
    const result = await rpc<{ items: ExtItem[] }>("pinkie.ext.list", {}, 20000);
    state.ext.items = result.items;
  } catch (error) {
    state.ext.error = (error as Error).message;
  }
  state.ext.busy = false;
  if (state.view === "extensions" && state.sideOpen) {
    renderExtensions();
  }
  updateExtBadge(ctx);
}

export function projectLanguages(ctx: ExtContext): Map<string, number> {
  const langs = new Map<string, number>();
  for (const f of ctx.state.files || []) {
    const name = ctx.basename(f).toLowerCase();
    const lang = name === "dockerfile" ? "dockerfile" : LANG_BY_EXT[name.split(".").pop() || ""];
    if (lang) {
      langs.set(lang, (langs.get(lang) || 0) + 1);
    }
  }
  return langs;
}

export function recommended(ctx: ExtContext, items: ExtItem[]): ExtItem[] {
  const langs = projectLanguages(ctx);
  const open = new Set(
    ctx.state.tabs.map((t) => t.model?.getLanguageId?.()).filter((l): l is string => Boolean(l)),
  );
  return items.filter(
    (i) =>
      !i.installed &&
      (i.kind === "lsp" || i.kind === "format") &&
      (i.langs || []).some((l) => langs.has(l) || open.has(l)),
  );
}

export function updateExtBadge(ctx: ExtContext): void {
  const b = ctx.activityButtons.extensions;
  if (!b) {
    return;
  }
  let badge = b.querySelector<HTMLElement>(".pk-wb-badge");
  if (!badge) {
    badge = el(ctx.doc, "span", "pk-wb-badge pk-wb-badge--soft");
    b.append(badge);
  }
  const busy = (ctx.state.ext.items || []).some((i) => i.job && i.job.state !== "done");
  const rec = ctx.state.ext.items ? recommended(ctx, ctx.state.ext.items).length : 0;
  badge.hidden = !busy && !rec;
  badge.textContent = busy ? "…" : String(rec);
  badge.title = busy ? "正在安装" : rec + " 个推荐给这个项目的扩展";
}

export function extIcon(ctx: ExtContext, item: ExtItem): HTMLElement {
  const { doc, assetBase } = ctx;
  const wrap = el(doc, "span", "pk-wb-ext__icon");
  const fb = EXT_ICON_FALLBACK[item.icon];
  if (fb && !["search", "console", "json"].includes(item.icon)) {
    wrap.append(icon(doc, fb));
    return wrap;
  }
  const img = el(doc, "img");
  img.alt = "";
  img.src = assetBase + "laolao-vendor-fileicons/" + item.icon + ".svg";
  img.addEventListener("error", () => {
    img.replaceWith(icon(doc, fb || "extensions"));
  });
  wrap.append(img);
  return wrap;
}

export function extButton(ctx: ExtContext, item: ExtItem): HTMLElement {
  const { doc } = ctx;
  const job = item.job;
  if (job && job.state !== "done") {
    const b = el(doc, "button", "pk-wb-ext__btn is-busy");
    b.type = "button";
    b.disabled = true;
    b.append(
      icon(doc, "loading", "codicon-modifier-spin"),
      el(
        doc,
        "span",
        "",
        job.state === "queued" ? "排队中" : job.action === "uninstall" ? "卸载中" : "安装中",
      ),
    );
    return b;
  }
  if (item.installed) {
    if (!item.removable) {
      return el(doc, "span", "pk-wb-ext__tag", item.via === "system" ? "系统自带" : "已安装");
    }
    const b = el(doc, "button", "pk-wb-ext__btn is-ghost", "卸载");
    b.type = "button";
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      void extAction(ctx, item, "uninstall");
    });
    return b;
  }
  const b = el(doc, "button", "pk-wb-ext__btn", "安装");
  b.type = "button";
  if (item.via === "system") {
    b.textContent = "如何获取";
    b.classList.add("is-ghost");
  }
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    void extAction(ctx, item, "install");
  });
  return b;
}

export async function extAction(
  ctx: ExtContext,
  item: ExtItem,
  action: "install" | "uninstall",
): Promise<void> {
  const { rpc, toast, state, renderExtensions } = ctx;
  try {
    if (item.brew) {
      await rpc("pinkie.ext.brewInstall", { name: item.name, action }, 20000);
    } else {
      await rpc(
        action === "install" ? "pinkie.ext.install" : "pinkie.ext.uninstall",
        { id: item.id },
        20000,
      );
    }
    item.job = { state: "queued", action, log: [] };
    state.ext.open = item.brew ? "brew:" + item.name : item.id;
    renderExtensions();
    updateExtBadge(ctx);
  } catch (error) {
    toast((error as Error).message);
  }
}

export function extRow(ctx: ExtContext, item: ExtItem): HTMLElement {
  const { doc, state, langName, renderExtensions } = ctx;
  const key = item.brew ? "brew:" + item.name : item.id;
  const row = el(
    doc,
    "div",
    "pk-wb-ext" +
      (state.ext.open === key ? " is-open" : "") +
      (item.installed ? " is-installed" : ""),
  );
  row.tabIndex = 0;
  row.dataset.id = key;
  const main = el(doc, "div", "pk-wb-ext__main");
  const head = el(doc, "div", "pk-wb-ext__head");
  head.append(el(doc, "span", "pk-wb-ext__name", item.name));
  if (item.installed) {
    head.append(icon(doc, "pass-filled", "pk-wb-ext__ok"));
  }
  main.append(head, el(doc, "div", "pk-wb-ext__desc", item.desc || ""));
  const meta = el(doc, "div", "pk-wb-ext__meta");
  meta.append(
    el(
      doc,
      "span",
      "",
      item.brew
        ? "Homebrew" + (item.version ? " · " + item.version : "")
        : (EXT_KINDS[item.kind] || "") + " · " + item.source,
    ),
  );
  if (item.needs) {
    meta.append(el(doc, "span", "pk-wb-ext__warn", "需要先装 " + item.needs));
  }
  main.append(meta);
  const iconEl = item.brew ? el(doc, "span", "pk-wb-ext__icon") : extIcon(ctx, item);
  row.append(iconEl, main, extButton(ctx, item));
  if (item.brew) {
    iconEl.append(icon(doc, "package"));
  }
  if (state.ext.open === key) {
    const more = el(doc, "div", "pk-wb-ext__more");
    if (item.langs?.length) {
      const chips = el(doc, "div", "pk-wb-ext__chips");
      for (const l of item.langs) {
        chips.append(el(doc, "span", "pk-wb-ext__chip", langName(l)));
      }
      more.append(chips);
    }
    const facts: string[] = [];
    if (item.license) {
      facts.push("许可证：" + item.license);
    }
    if (item.path) {
      facts.push("位置：" + item.path);
    }
    if (item.homepage) {
      facts.push(item.homepage);
    }
    if (item.via === "system" && !item.installed) {
      facts.push("在终端运行 xcode-select --install 即可获得");
    }
    for (const f of facts) {
      more.append(el(doc, "div", "pk-wb-ext__fact", f));
    }
    if (item.job?.log?.length) {
      const log = el(doc, "pre", "pk-wb-ext__log");
      log.textContent = item.job.log.slice(-12).join("\n");
      more.append(log);
    }
    if (item.job?.state === "done") {
      more.append(
        el(
          doc,
          "div",
          "pk-wb-ext__result " + (item.job.ok ? "is-ok" : "is-fail"),
          item.job.ok
            ? item.job.action === "uninstall"
              ? "已卸载"
              : "安装完成，已经可以用了"
            : "没有成功，详细输出在上面",
        ),
      );
    }
    row.append(more);
  }
  row.addEventListener("click", () => {
    state.ext.open = state.ext.open === key ? "" : key;
    renderExtensions();
  });
  row.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      row.click();
    }
  });
  return row;
}
