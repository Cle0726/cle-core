/**
 * Metre Library 只读预览与“打开当前文件”条，用于作品库查看器（Metre 外观下）。
 * 由 /Users/Admin/pinkie-mac/tmp-src/metre-library.js 迁移而来：显式依赖注入，零全局。
 */

export type GwRequest = <T = unknown>(
  method: string,
  params: Record<string, unknown>,
  timeout?: number,
) => Promise<T>;

export interface PinkieWorkbench {
  state?: { key?: string; info?: { root?: string } };
  show: () => unknown;
  open: (path: string, options: { pinned: boolean }) => unknown;
  rel?: (path: string) => string;
}

export interface MetreLibraryDeps {
  doc: Document;
  win: Window;
  now: () => number;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  requestAnimationFrame: typeof requestAnimationFrame;
  cancelAnimationFrame: typeof cancelAnimationFrame;
  gwRequest?: GwRequest;
  workbench?: PinkieWorkbench;
}

export interface MetreLibrary {
  start: () => void;
  dispose: () => void;
  openInBench: (path: string, opener?: HTMLElement | null) => Promise<string>;
  openPreview: (path: string, opener?: HTMLElement | null) => Promise<string>;
  closePanel: () => void;
  insideRoot: (file: string, dir: string) => boolean;
}

interface FsStatusResult {
  root?: string;
}

interface FsReadResult {
  kind?: string;
  content?: string;
  truncated?: boolean;
  dataUrl?: string;
}

interface ArtViewerEventDetail {
  item?: { path?: string };
  actions?: HTMLElement;
}

const TEXT = /\.(?:md|markdown|csv|txt)$/i;
const PREVIEW_BYTES = 256 * 1024;

// 路径比较：反斜杠换成 /，Windows 盘符路径不分大小写
function norm(p: unknown): string {
  const s = String(p || "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "");
  return /^[a-z]:\//i.test(s) ? s.toLowerCase() : s;
}

function insideRoot(file: string, dir: string): boolean {
  const f = norm(file);
  const d = norm(dir);
  return Boolean(d) && f.startsWith(d + "/");
}

export function createMetreLibrary(deps: MetreLibraryDeps): MetreLibrary {
  interface ChatPaneElement extends Element {
    state?: { sessionKey?: string };
  }

  const el = (tag: string, cls?: string, text?: string | null): HTMLElement => {
    const node = deps.doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text != null) {
      node.textContent = text;
    }
    return node;
  };

  const isMetre = (): boolean =>
    deps.doc.documentElement.getAttribute("data-laolao-mode") === "metre";

  const pane = (): ChatPaneElement | null =>
    (deps.doc.querySelector("openclaw-chat-pane[active]") as ChatPaneElement | null) ||
    (deps.doc.querySelector("openclaw-chat-pane") as ChatPaneElement | null);

  const sessionNow = (): string =>
    pane()?.state?.sessionKey || new URLSearchParams(deps.win.location.search).get("session") || "";

  const request = <T = unknown>(
    method: string,
    params: Record<string, unknown>,
    timeout = 20000,
  ): Promise<T> => {
    const gw = deps.gwRequest;
    return typeof gw === "function"
      ? gw<T>(method, { sessionKey: sessionNow(), ...params }, timeout)
      : Promise.reject(new Error("还没连上网关"));
  };

  // ---------- 项目根：工作台读到了就用它的，没读到就问一次（按会话缓存） ----------
  const roots = new Map<string, Promise<string>>();
  async function projectRoot(): Promise<string> {
    const bench = deps.workbench;
    if (bench?.state?.info?.root && bench.state.key === sessionNow()) {
      return bench.state.info.root;
    }
    const key = sessionNow();
    if (!roots.has(key)) {
      roots.set(
        key,
        request<FsStatusResult>("pinkie.fs.status", {})
          .then((r) => r?.root || "")
          .catch(() => ""),
      );
    }
    return roots.get(key) as Promise<string>;
  }

  // ---------- 只读预览面板 ----------
  let panel: HTMLElement | null = null;
  let returnFocus: HTMLElement | null = null;

  function closePanel(): void {
    if (!panel) {
      return;
    }
    panel.remove();
    panel = null;
    deps.win.removeEventListener("keydown", onPanelKey, true);
    returnFocus?.focus?.();
    returnFocus = null;
  }

  // 挂在 window 捕获阶段：比作品库查看器挂在 document 上的 Esc 先跑，一次 Esc 只关预览，不连查看器一起关
  function onPanelKey(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      closePanel();
    }
  }

  // opener：谁打开的就回到谁。WebKit / WKWebView 鼠标点按钮不给焦点，document.activeElement 那时是 body（B63）
  async function openPreview(path: string, opener?: HTMLElement | null): Promise<string> {
    closePanel();
    returnFocus = opener || (deps.doc.activeElement as HTMLElement | null);
    panel = el("div", "pk-mlib-preview");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    // 取的是最后一段文件名（pop），不是 find 的“首个匹配”语义，和源 JS 逐字一致
    // oxlint-disable-next-line unicorn/prefer-array-find
    const name = String(path).split(/[\\/]/).filter(Boolean).pop() || String(path);
    panel.setAttribute("aria-label", name + " 只读预览");
    const box = el("section", "pk-mlib-preview__box");
    const head = el("header", "pk-mlib-preview__head");
    const title = el("strong", "pk-mlib-preview__title", name);
    title.title = path;
    const tag = el("span", "pk-mlib-preview__tag", "当前文件 · 只读"); // 背后的查看器可能停在旧版本：写明这是磁盘上的现在
    const close = el("button", "pk-mlib-preview__close", "×");
    (close as HTMLButtonElement).type = "button";
    close.setAttribute("aria-label", "关闭预览");
    close.addEventListener("click", closePanel);
    head.append(title, tag, close);
    const body = el("div", "pk-mlib-preview__body");
    const note = el("p", "pk-mlib-preview__note", "正在读…");
    note.setAttribute("role", "status");
    box.append(head, note, body);
    panel.append(box);
    // Tab 只在预览边界回绕；载入中和错误态只有关闭键可聚焦。
    panel.addEventListener("keydown", (event) => {
      if (
        event.key !== "Tab" ||
        event.defaultPrevented ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.isComposing ||
        // oxlint-disable-next-line unicorn/prefer-keyboard-event-key
        event.keyCode === 229
      ) {
        return;
      }
      const last =
        body.querySelector<HTMLElement>(".pk-mlib-preview__text") ??
        (body.tabIndex === 0 ? body : close);
      if (event.target === (event.shiftKey ? close : last)) {
        event.preventDefault();
        (event.shiftKey ? last : close).focus();
      }
    });
    panel.addEventListener("click", (event) => {
      if (event.target === panel) {
        closePanel();
      }
    });
    deps.doc.body.append(panel);
    deps.win.addEventListener("keydown", onPanelKey, true);
    close.focus();
    const mine = panel;
    let result: FsReadResult | undefined;
    try {
      result = await request<FsReadResult>(
        "pinkie.fs.read",
        { path, maxBytes: PREVIEW_BYTES },
        30000,
      );
    } catch (error) {
      if (panel === mine) {
        note.textContent = "读不到这个文件：" + ((error as Error)?.message || "不知道为什么");
      }
      return "error";
    }
    if (panel !== mine) {
      return "closed";
    }
    if (result?.kind === "text") {
      const pre = el("pre", "pk-mlib-preview__text", result.content || "");
      pre.tabIndex = 0;
      body.append(pre);
      note.textContent = result.truncated
        ? "只显示前 256 KB，完整内容请在工作台或系统程序里打开"
        : "";
      note.hidden = !result.truncated;
      return result.truncated ? "text-truncated" : "text";
    }
    if (result?.kind === "image" && result.dataUrl) {
      const img = el("img", "pk-mlib-preview__image") as HTMLImageElement;
      img.src = result.dataUrl;
      img.alt = name;
      body.tabIndex = 0;
      body.append(img);
      note.hidden = true;
      return "image";
    }
    note.textContent =
      result?.kind === "too-large"
        ? "文件太大，这里不预览；请用系统默认程序打开"
        : "这不是文本或图片，这里不预览；请用系统默认程序打开";
    return result?.kind || "other";
  }

  // ---------- 打开：工作台在就开标签，不在就只读预览 ----------
  async function openInBench(path: string, opener?: HTMLElement | null): Promise<string> {
    const bench = deps.workbench;
    if (bench && typeof bench.show === "function" && (await bench.show())) {
      const slash = String(path).replace(/\\/g, "/"); // 只换斜杠，大小写原样（norm 的小写只用来比较）
      await bench.open(bench.rel ? bench.rel(slash) : slash, { pinned: true });
      return "bench";
    }
    return openPreview(path, opener).then(() => "preview");
  }

  // ---------- 作品库查看器里的键 ----------
  // 查看器停在旧版本时返回版本序号，否则 0
  function oldVersion(viewer: Element | null | undefined): number {
    const m = /版本\s*(\d+)\s*\/\s*(\d+)/.exec(
      viewer?.querySelector(".pinkie-art-versions__label")?.textContent || "",
    );
    return m && Number(m[1]) < Number(m[2]) ? Number(m[1]) : 0;
  }

  // 键上只放短字（窄窗口也放得下）；看的是哪一版写在左边的说明里，完整说法留在 aria-label
  function paintStrip(strip: HTMLElement, key: HTMLElement, view: Element | null): void {
    const v = oldVersion(view);
    key.textContent = v ? "打开当前文件" : "在工作台打开";
    key.setAttribute("aria-label", v ? `打开当前文件（作品库里看的是第 ${v} 版）` : "在工作台打开");
    const noteEl = strip.querySelector(".pk-mlib-strip__note");
    if (noteEl) {
      noteEl.textContent = v
        ? `作品库里看的是第 ${v} 版；磁盘上的文件可能已经改过`
        : "这个文件在当前项目里，可以在工作台里看、改";
    }
  }

  const viewerCleanups = new Set<() => void>();

  function handleArtViewerEvent(event: Event): void {
    const detail = (event as CustomEvent<ArtViewerEventDetail>).detail || {};
    const { item, actions } = detail;
    if (!isMetre() || !item?.path || !actions || !TEXT.test(item.path)) {
      return;
    }
    void projectRoot().then((dir) => {
      const view = actions.closest(".pinkie-art-view");
      const head = actions.parentElement;
      if (
        !insideRoot(item.path as string, dir) ||
        !actions.isConnected ||
        !view ||
        !head ||
        view.querySelector(".pk-mlib-strip")
      ) {
        return;
      }
      // 不往查看器头部塞键：头部 820 时就满了，再塞 × 会被挤出纸面。单起一条，放在头部下面
      const strip = el("div", "pk-mlib-strip");
      const note = el("span", "pk-mlib-strip__note");
      const key = el("button", "pk-mlib-open"); // 不挂 pinkie-art-btn：Metre 皮肤会把它压成灰字描边，主键自带样式
      (key as HTMLButtonElement).type = "button";
      key.dataset.path = item.path as string;
      key.title = "打开的是磁盘上的当前文件，不是作品库里的快照";
      strip.append(note, key);
      const relabel = () =>
        paintStrip(strip, key, actions.closest(".pinkie-art-viewer, .pinkie-art-inline"));
      relabel();
      // 工作台出来了就收起查看器（全屏遮罩会盖住工作台）；走查看器自己的「点遮罩关闭」，让它的 finish() 收掉 Esc 监听
      key.addEventListener(
        "click",
        () =>
          void openInBench(item.path as string, key).then((where) => {
            const mask = actions.closest(".pinkie-art-viewer, .pinkie-art-inline");
            if (where === "bench" && mask?.isConnected) {
              mask.dispatchEvent(
                mask.classList.contains("pinkie-art-inline")
                  ? new CustomEvent("pinkie:art-exit")
                  : new PointerEvent("pointerdown", { bubbles: true }),
              );
            }
          }),
      );
      // 标签模式没有头部，条放在工具栏下面。
      (view.querySelector(".pinkie-work-bar") ?? head).after(strip);
      // 换版本（‹ ›、左右键、恢复）后说明和键跟着改
      const viewer = actions.closest(".pinkie-art-viewer, .pinkie-art-inline");
      if (viewer) {
        const onViewerActivity = () => deps.requestAnimationFrame(relabel);
        viewer.addEventListener("click", onViewerActivity);
        viewer.addEventListener("keyup", onViewerActivity);
        viewerCleanups.add(() => {
          viewer.removeEventListener("click", onViewerActivity);
          viewer.removeEventListener("keyup", onViewerActivity);
        });
      }
    });
  }

  // ---------- 生命周期 ----------
  let started = false;

  function start(): void {
    if (started) {
      return;
    }
    started = true;
    deps.win.addEventListener("pinkie:art-viewer", handleArtViewerEvent);
  }

  function dispose(): void {
    if (!started) {
      return;
    }
    started = false;
    deps.win.removeEventListener("pinkie:art-viewer", handleArtViewerEvent);
    for (const cleanup of viewerCleanups) {
      cleanup();
    }
    viewerCleanups.clear();
    closePanel();
    roots.clear();
  }

  return Object.freeze({
    start,
    dispose,
    openInBench,
    openPreview,
    closePanel,
    insideRoot,
  });
}
