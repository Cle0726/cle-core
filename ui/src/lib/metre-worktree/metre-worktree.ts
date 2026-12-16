/**
 * Metre 侧栏会话行显示这个会话开的工作树「目录 · 分支」。
 * 由历史全局脚本（laolao-metre-worktree.js）迁移为显式依赖注入的工厂函数，
 * 详见本文件底部的 createMetreWorktree。import 本模块不会读写任何全局
 * 对象，也不会自动挂监听器或拉取数据——这些都要调用方显式触发。
 */

export interface WorktreeListEntry {
  name?: string;
  path?: string;
  branch?: string;
  ownerKind?: string;
  ownerId?: string;
  removedAt?: string | number | null;
}

export interface WorktreeListReply {
  worktrees?: WorktreeListEntry[];
}

export interface WorktreeInfo {
  folder: string;
  branch: string;
  path: string;
}

export type WorktreeIndex = Map<string, WorktreeInfo>;

export interface MetreWorktreeDeps {
  doc: Document;
  win: Window;
  gwRequest?: (method: string, params?: unknown) => Promise<unknown>;
  isMetre: () => boolean;
  createEvent?: (type: string, detail?: unknown) => Event;
  /** worktrees.list 的超时（原注入 `gw('worktrees.list', {}, 10_000)`）；超时与出错一样当没有。 */
  timeoutMs?: number;
}

export interface MetreWorktreeApi {
  mark(groups: ParentNode | null | undefined): void;
  index(reply: WorktreeListReply | null | undefined): WorktreeIndex;
  label(w: WorktreeInfo): string;
  /** 会话有变化：下一次 mark 最多隔 MIN_GAP 重取（和 laolao:sessions-changed 同一条路）。 */
  invalidate(): void;
  attach(): void;
  detach(): void;
}

export const TTL = 30_000;
export const MIN_GAP = 5_000;
export const REQUEST_TIMEOUT = 10_000;

const SESSIONS_CHANGED_EVENT = "laolao:sessions-changed";

function norm(key: unknown): string {
  return String(key || "")
    .trim()
    .toLowerCase();
}

function index(reply: WorktreeListReply | null | undefined): WorktreeIndex {
  const map: WorktreeIndex = new Map();
  const worktrees = Array.isArray(reply?.worktrees) ? (reply as WorktreeListReply).worktrees! : [];
  for (const w of worktrees) {
    if (!w || w.ownerKind !== "session" || !w.ownerId || w.removedAt != null) {
      continue;
    }
    const folder = String(
      w.name ||
        String(w.path || "")
          .split(/[\\/]/)
          .findLast((segment) => Boolean(segment)) ||
        "",
    ).trim();
    if (folder || w.branch) {
      map.set(norm(w.ownerId), {
        folder,
        branch: String(w.branch || "").trim(),
        path: String(w.path || ""),
      });
    }
  }
  return map;
}

function label(w: WorktreeInfo): string {
  const b = w.branch;
  const f = w.folder;
  if (f && b && (b === f || b.endsWith("/" + f))) {
    return f;
  }
  return [f, b].filter(Boolean).join(" · ");
}

/**
 * 「目录 · 分支」拆成三段，窄的时候目录先让（metre-worktree.css 里目录先缩），
 * 分支名尽量完整；textContent 仍是 label() 的原文。只有一段时照旧放纯文本。
 */
function fillText(doc: Document, textEl: HTMLElement, w: WorktreeInfo, text: string): void {
  if (text !== w.folder + " · " + w.branch) {
    textEl.textContent = text;
    return;
  }
  const part = (cls: string, value: string): HTMLElement => {
    const span = doc.createElement("span");
    span.className = cls;
    span.textContent = value;
    return span;
  };
  // 协调者 12-08 13:1x：比整行还长的分支单行省略号；完整分支名只走 .pk-ml-wt 的
  // data-pinkie-tooltip（paint 里写），不加原生 title，免得两个提示叠在一起。
  // Keep the separator with the project when the whole prefix wraps out of view.
  const project = part("pk-ml-wt__project", "");
  project.append(part("pk-ml-wt__dir", w.folder), part("pk-ml-wt__sep", " · "));
  textEl.replaceChildren(project, part("pk-ml-wt__branch", w.branch));
}

function paint(
  doc: Document,
  root: ParentNode | null | undefined,
  byOwner: WorktreeIndex,
  isMetre: () => boolean,
): void {
  if (!root || !isMetre()) {
    return;
  }
  for (const n of root.querySelectorAll<HTMLElement>(".session-row-host[data-session-key]")) {
    const link = n.querySelector<HTMLElement>(":scope > .sidebar-recent-session__link");
    if (!link) {
      continue;
    }
    const w = byOwner.get(norm(n.dataset.sessionKey));
    let tag = link.querySelector<HTMLElement>(":scope > .pk-ml-wt");
    if (!w) {
      tag?.remove();
      continue;
    }
    const text = label(w);
    if (!tag) {
      tag = doc.createElement("span");
      tag.className = "pk-ml-wt";
      tag.append(doc.createElement("span"));
      (tag.firstChild as HTMLElement).className = "pk-ml-wt__text";
      link.append(tag);
    }
    const textEl = tag.firstChild as HTMLElement | null;
    if (textEl && textEl.textContent !== text) {
      fillText(doc, textEl, w, text);
    }
    const tip = "工作树 " + (w.path || w.folder) + (w.branch ? "，分支 " + w.branch : "");
    tag.dataset.pinkieTooltip = tip;
    tag.setAttribute("aria-label", tip);
  }
}

/**
 * 创建一个 metre 工作树标注实例。零全局读写：所有外部能力都通过 deps
 * 注入；import 本模块不会访问 window/document，也不会注册任何监听器
 * 或自动拉取数据——这些都要调用方显式调用 attach() / mark() 来触发。
 */
export function createMetreWorktree(deps: MetreWorktreeDeps): MetreWorktreeApi {
  let byOwner: WorktreeIndex = new Map();
  let fetchedAt = 0;
  let stale = false;
  let pending: Promise<void> | null = null;
  let listener: (() => void) | null = null;

  function sidebarRoot(): ParentNode {
    return deps.doc.querySelector("aside.sidebar") || deps.doc;
  }

  function load(): Promise<void> | null {
    const gw = deps.gwRequest;
    if (pending || typeof gw !== "function") {
      return pending;
    }
    if (fetchedAt && Date.now() - fetchedAt < (stale ? MIN_GAP : TTL)) {
      return null;
    }
    const timeoutMs = deps.timeoutMs ?? REQUEST_TIMEOUT;
    const win = deps.win;
    const canTime =
      typeof win?.setTimeout === "function" && typeof win?.clearTimeout === "function";
    let timer: number | undefined;
    // Consume only changes known when this read started. Later invalidations must survive.
    stale = false;
    const request = Promise.resolve().then(() => gw("worktrees.list", {}));
    // 没有计时能力的 win（测试桩）就不设超时，行为退回原样，不去读全局。
    const raced = canTime
      ? Promise.race([
          request,
          new Promise<never>((_, reject) => {
            timer = win.setTimeout(() => reject(new Error("worktrees.list timeout")), timeoutMs);
          }),
        ]).finally(() => win.clearTimeout(timer))
      : request;
    pending = raced
      .then(
        (reply) => index(reply as WorktreeListReply),
        () => new Map<string, WorktreeInfo>(),
      )
      .then((map) => {
        byOwner = map;
        fetchedAt = Date.now();
        pending = null;
        paint(deps.doc, sidebarRoot(), byOwner, deps.isMetre);
      });
    return pending;
  }

  function invalidate(): void {
    stale = true;
  }

  function mark(groups: ParentNode | null | undefined): void {
    if (!deps.isMetre()) {
      return;
    }
    paint(deps.doc, groups, byOwner, deps.isMetre);
    load();
  }

  function attach(): void {
    if (listener) {
      return;
    }
    listener = invalidate;
    try {
      deps.win.addEventListener(SESSIONS_CHANGED_EVENT, listener);
    } catch {
      listener = null;
    }
  }

  function detach(): void {
    if (!listener) {
      return;
    }
    try {
      deps.win.removeEventListener(SESSIONS_CHANGED_EVENT, listener);
    } catch {
      // 兜底：移除失败也不抛出。
    }
    listener = null;
  }

  return {
    mark,
    index,
    label,
    invalidate,
    attach,
    detach,
  };
}

/** 原注入挂在 window 上的名字；碧琪皮肤里还在跑的旧列表（laolao-metre-list.js）画完行会调它的 mark。 */
export const LEGACY_BRIDGE_KEY = "PinkieMetreWorktree";

/**
 * 兼容桥：旧注入不在时，把 `{mark, index, label}` 挂到 `window.PinkieMetreWorktree`，
 * 让旧列表自己重画的会话行也由这里补上「目录 · 分支」。旧注入已占用（或目标不是对象）时不动，
 * 返回 null；否则返回撤下函数（只撤自己挂上的那一个）。
 */
export function publishMetreWorktreeBridge(
  target: Record<string, unknown>,
  api: Pick<MetreWorktreeApi, "mark" | "index" | "label">,
): (() => void) | null {
  if (!target || Object.hasOwn(target, LEGACY_BRIDGE_KEY)) {
    return null;
  }
  const bridge = Object.freeze({
    mark: (groups: ParentNode | null | undefined) => api.mark(groups),
    index: (reply: WorktreeListReply | null | undefined) => api.index(reply),
    label: (w: WorktreeInfo) => api.label(w),
  });
  target[LEGACY_BRIDGE_KEY] = bridge;
  return () => {
    if (target[LEGACY_BRIDGE_KEY] === bridge) {
      delete target[LEGACY_BRIDGE_KEY];
    }
  };
}
