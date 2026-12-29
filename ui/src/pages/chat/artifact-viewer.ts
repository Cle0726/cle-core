// K6-17 artifact previews + versioned viewer. Migrated from super-pinkie
// `ui/injections/laolao-artifacts.js` (session title cache, small previews,
// thumbnail filler, viewer with version bar). DOM classes match the legacy
// injection so existing styles and screenshot baselines keep applying.

import { confirmArtifactAction, type ArtifactHostContext } from "./artifact-dialogs.ts";
import { formatArtifactSize, formatArtifactWhen } from "./artifact-display.ts";
import { extras, sources } from "./artifact-extensions.ts";
import { artifactFrameBridge } from "./artifact-frame-bridge.ts";
import {
  artifactCanOpen,
  artifactOutputPreview,
  createArtifactPreviewReader,
  invalidateArtifactPreview,
  type ArtifactPreview,
} from "./artifact-output-preview.ts";
import { COMPOSER, describePick, prefillComposer, startPick } from "./artifact-pick.ts";
import { createWorkBar, type WorkBarHandle } from "./chat-work-bar.ts";

export interface OpenViewerOptions {
  onChange?: () => void;
  v?: number | string;
  libraryPage?: HTMLElement;
  panel?: {
    host: HTMLElement;
    position: { scroll?: number };
    ready: (item: ArtifactItem, dispose: () => void) => void;
    onTitle?: (title: string) => void;
    onBeforePick?: () => void;
    onPicked?: (text: string) => boolean;
    exit: (removed?: boolean) => void;
  };
}

export interface ArtifactPreviewHelpers {
  sessionTitles: (agentId: string) => Promise<Map<string, string>>;
  fillThumb: (host: HTMLElement, item: Record<string, unknown>) => void;
  openViewer: (id: string, options?: OpenViewerOptions) => Promise<void>;
  dispose: () => void;
}

/** The slice of the host context the viewer relies on. */
interface ViewerHost {
  rpcOk(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  request?(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  toast?(message: string): void;
  openFile?(path: string): unknown;
  revealFile?(path: string): unknown;
  currentKey?(): string | null | undefined;
  scheduleCards?(force?: boolean): void;
}

interface ArtifactVersion {
  v: number;
  snapshot: boolean;
  at?: number;
  size?: number;
}

interface ArtifactItem {
  id: string;
  title: string;
  path: string;
  kind: string;
  exists: boolean;
  sessionKey: string;
  versions: ArtifactVersion[];
}

interface ActiveViewer {
  finish: () => void;
}

const TITLE_TTL_MS = 30_000;

const win = (): Record<string, unknown> => window as unknown as Record<string, unknown>;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");

function optNumber(value: unknown): number | undefined {
  const n = Number(value);
  return value === undefined || value === null || Number.isNaN(n) ? undefined : n;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toVersion(value: unknown): ArtifactVersion | null {
  const record = asRecord(value);
  const v = optNumber(record?.["v"]);
  if (!record || v === undefined) {
    return null;
  }
  return {
    v,
    snapshot: Boolean(record["snapshot"]),
    at: optNumber(record["at"] ?? record["ts"] ?? record["createdAt"]),
    size: optNumber(record["size"]),
  };
}

function toItem(value: unknown): ArtifactItem | null {
  const outer = asRecord(value);
  const record = asRecord(outer?.["item"]) ?? outer;
  const id = str(record?.["id"]);
  if (!record || !id) {
    return null;
  }
  const rawVersions = record["versions"];
  const versions = Array.isArray(rawVersions)
    ? rawVersions.map(toVersion).filter((entry): entry is ArtifactVersion => entry !== null)
    : [];
  return {
    id,
    title: str(record["title"]),
    path: str(record["path"]),
    kind: str(record["kind"]),
    exists: Boolean(record["exists"]),
    sessionKey: str(record["sessionKey"]) || str(record["key"]),
    versions,
  };
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

/** Legacy `button(label, cls, fn, glyph)`: a glyph turns the label into title/aria-label. */
function button(
  label: string,
  className: string,
  onClick: () => void,
  glyph?: string,
): HTMLButtonElement {
  const node = el("button", className, glyph ?? label);
  node.type = "button";
  if (glyph !== undefined) {
    node.title = label;
    node.setAttribute("aria-label", label);
  }
  node.addEventListener("click", (event) => {
    event.preventDefault();
    onClick();
  });
  return node;
}

// The Product desktop shell owns the legacy artifact action contract. The
// standalone browser can still expose its native extended actions. Detect the
// actual shell/explicit host platform, not whether an injection script exists.
function hasProductArtifactHost(ctx: ArtifactHostContext): boolean {
  const platform = ctx.doc.documentElement.dataset["pinkiePlatform"];
  const handlers = asRecord(asRecord(ctx.win["webkit"])?.["messageHandlers"]);
  return (
    platform === "windows" ||
    platform === "macos" ||
    platform === "mac" ||
    asRecord(ctx.win["pywebview"]) !== null ||
    asRecord(handlers?.["pinkieNative"]) !== null
  );
}

// html previews run with an opaque origin: no allow-same-origin, so the page
// can never reach the app window, its storage or the gateway token.
function htmlFrame(
  html: string,
  { scripts = false, title = "网页预览" }: { scripts?: boolean; title?: string } = {},
): HTMLIFrameElement {
  const frame = el("iframe", "pinkie-art-frame");
  frame.setAttribute("sandbox", scripts ? "allow-scripts" : "");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.setAttribute("loading", "lazy");
  frame.title = title;
  frame.srcdoc = html;
  return frame;
}

function dataUrl(preview: ArtifactPreview): string {
  const data = preview.data ?? "";
  const mime = preview.mime ?? "application/octet-stream";
  return preview.encoding === "base64"
    ? `data:${mime};base64,${data}`
    : `data:${mime};charset=utf-8,${encodeURIComponent(data)}`;
}

function previewBlob(preview: ArtifactPreview): Blob {
  const mime = preview.mime ?? "application/octet-stream";
  const data = preview.data ?? "";
  if (preview.encoding !== "base64") {
    return new Blob([data], { type: mime });
  }
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function basename(path: string): string {
  return path.split(/[\\/]/).pop() ?? "";
}

function agentOfSession(key: string): string {
  return /^agent:([^:]+):/.exec(key)?.[1] ?? "";
}

function invokeFirst(target: unknown, methods: readonly string[], arg: string): boolean {
  const record = asRecord(target);
  if (!record) {
    return false;
  }
  for (const method of methods) {
    const fn = record[method];
    if (typeof fn === "function") {
      (fn as (value: string) => unknown).call(record, arg);
      return true;
    }
  }
  return false;
}

function jumpToSession(key: string): void {
  const handled =
    invokeFirst(win()["__laolaoSidebar"], ["openSession", "selectSession"], key) ||
    invokeFirst(win()["__laolaoChat"], ["switchSession", "openSession"], key);
  if (!handled) {
    window.dispatchEvent(new CustomEvent("pinkie:art-jump", { detail: { key } }));
  }
}

function isTextField(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("input,textarea,select,video,audio") !== null;
}

export function createArtifactPreviewHelpers(ctx: ArtifactHostContext): ArtifactPreviewHelpers {
  const api: ViewerHost = ctx;
  const titleCache = new Map<string, { at: number; map: Map<string, string> }>();
  const readPreview = createArtifactPreviewReader(ctx);
  const watchers = new Set<IntersectionObserver>();
  let active: ActiveViewer | null = null;
  let disposed = false;
  let viewerGeneration = 0;

  const toast = (message: string): void => {
    api.toast?.(message);
  };

  // ---------- session titles (for "来自哪个会话") ----------
  async function sessionTitles(agentId: string): Promise<Map<string, string>> {
    const cached = titleCache.get(agentId);
    if (cached && Date.now() - cached.at < TITLE_TTL_MS) {
      return cached.map;
    }
    const map = new Map<string, string>();
    try {
      const params = { agentId: agentId || undefined, limit: 1000 };
      const listed = api.request
        ? await api.request("sessions.list", params, 15_000)
        : await api.rpcOk("sessions.list", params, 15_000);
      const sessions = asRecord(listed)?.["sessions"];
      if (Array.isArray(sessions)) {
        for (const entry of sessions) {
          const record = asRecord(entry);
          const key = str(record?.["key"]);
          if (!key) {
            continue;
          }
          map.set(
            key,
            str(record?.["label"]) ||
              str(record?.["displayName"]) ||
              str(record?.["derivedTitle"]) ||
              "未命名会话",
          );
        }
      }
    } catch {
      // Keep the empty map; it is retried once the TTL lapses.
    }
    titleCache.set(agentId, { at: Date.now(), map });
    return map;
  }

  // ---------- small previews ----------
  function fillThumb(host: HTMLElement, raw: Record<string, unknown>): void {
    const id = str(raw["id"]);
    const kind = str(raw["kind"]);
    const title = str(raw["title"]);
    host.replaceChildren(ctx.icon(kind));
    if (disposed || !id || (kind !== "image" && kind !== "html")) {
      return;
    }
    const load = async (): Promise<void> => {
      if (Number(raw["size"]) > 4 * 1024 * 1024) {
        return;
      }
      const recordedVersion = raw["version"];
      const preview = await readPreview(
        id,
        typeof recordedVersion === "number" || typeof recordedVersion === "string"
          ? recordedVersion
          : undefined,
      );
      if (disposed || !host.isConnected || !preview.ok || !preview.data) {
        return;
      }
      if (kind === "image") {
        const img = el("img", "pinkie-art-thumb__img");
        img.alt = "";
        img.decoding = "async";
        img.src = dataUrl(preview);
        img.addEventListener("error", () => img.remove(), { once: true });
        host.replaceChildren(img);
      } else {
        const frame = htmlFrame(preview.data, { title: `${title} 小预览` });
        frame.tabIndex = -1;
        frame.classList.add("pinkie-art-thumb__frame");
        host.replaceChildren(frame);
      }
    };
    if (typeof IntersectionObserver !== "function") {
      void load();
      return;
    }
    const watcher = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) {
          return;
        }
        watcher.disconnect();
        watchers.delete(watcher);
        void load();
      },
      { rootMargin: "200px" },
    );
    watchers.add(watcher);
    watcher.observe(host);
  }

  // ---------- viewer with version bar ----------
  async function renderBody(
    host: HTMLElement,
    item: ArtifactItem,
    v: number | undefined,
    isCurrent: () => boolean,
    signal: AbortSignal,
    position?: { scroll?: number },
    onNavChange?: (canBack: boolean, canForward: boolean) => void,
  ): Promise<void> {
    host.replaceChildren(el("p", "pinkie-art-loading", "正在打开…"));
    const ext = (item.path.split(".").pop() ?? "").toLowerCase();
    let size = item.versions.find((version) => version.v === v)?.size;
    const executable = /^(exe|bat|cmd|msi|scr|lnk|ps1|com)$/.test(ext);
    const fallback = (text: string): void => {
      if (signal.aborted || !isCurrent()) {
        return;
      }
      const box = el("div", "pinkie-art-fallback");
      box.append(
        ctx.icon(item.kind),
        el("strong", "", basename(item.path) || item.title),
        el("small", "", [ext.toUpperCase() || "未知格式", formatArtifactSize(size)].join(" · ")),
        el("p", "", text),
      );
      if (item.path) {
        box.append(
          button(
            "打开所在文件夹",
            "pinkie-art-btn",
            () =>
              void api.revealFile?.(
                item.exists ? item.path : item.path.replace(/[\\/][^\\/]+$/, ""),
              ),
          ),
        );
      }
      if (!executable && artifactCanOpen(ctx.win, item.path)) {
        box.append(
          button(position ? "用其他软件打开" : "用默认应用打开这个版本", "pinkie-art-btn", () => {
            void (async () => {
              try {
                const path = str(
                  asRecord(await api.rpcOk("pinkie.artifacts.version", { id: item.id, v }))?.[
                    "path"
                  ],
                );
                if (artifactCanOpen(ctx.win, path)) {
                  await api.openFile?.(path);
                }
              } catch (error) {
                toast(errorMessage(error));
              }
            })();
          }),
        );
      }
      host.replaceChildren(box);
    };
    if (executable) {
      fallback("可执行文件仅显示信息，不会运行。");
      return;
    }
    if (
      extras.has(ext) ||
      (position && sources.has(ext)) ||
      (sources.has(ext) && (size ?? 0) > 1024 * 1024)
    ) {
      const { inspectWork } = await import("./artifact-inspect.ts");
      if (!signal.aborted && isCurrent()) {
        await inspectWork(ctx, host, item, v, signal, fallback);
      }
      return;
    }
    const preview = await readPreview(item.id, v, signal);
    if (signal.aborted || !host.isConnected || !isCurrent()) {
      return;
    }
    host.replaceChildren();
    size = preview.size ?? size;
    if (!preview.ok) {
      fallback(preview.error || "这个版本打不开");
      return;
    }
    if (preview.tooLarge) {
      fallback(`文件比较大（${formatArtifactSize(preview.size)}），用默认应用打开更快。`);
      return;
    }
    if (preview.unsupported) {
      fallback(
        document.documentElement.getAttribute("data-laolao-mode") === "metre"
          ? "这类文件在这里还看不了预览。"
          : "这类文件在碧琪里还看不了预览。",
      );
      return;
    }
    const data = preview.data ?? "";
    if (!data) {
      fallback("文件为空或没有可读内容。");
      return;
    }
    if (
      position &&
      preview.encoding !== "base64" &&
      (data.includes("\0") || data.startsWith("MZ\u0090"))
    ) {
      fallback("文件损坏或内容与类型不符。");
      return;
    }
    if (item.kind === "image") {
      const img = el("img", "pinkie-art-view__img");
      img.alt = item.title;
      img.src = dataUrl(preview);
      img.addEventListener("error", () => fallback("图片损坏或当前环境无法解码。"), {
        once: true,
        signal,
      });
      host.append(img);
      if (position) {
        (await import("./artifact-inspect.ts")).zoomImage(host, img);
      }
    } else if (item.kind === "html") {
      const frame = htmlFrame(data, { scripts: true, title: item.title });
      if (position) {
        // The sandbox stays opaque. Accept only bounded scroll offset and boolean nav
        // flags from this particular frame, never a path, command, or external navigation.
        frame.srcdoc = data + artifactFrameBridge(position.scroll ?? 0);
        window.addEventListener(
          "message",
          (event) => {
            if (event.source !== frame.contentWindow || event.origin !== "null") {
              return;
            }
            const offset = event.data?.pinkieScroll;
            if (Number.isFinite(offset) && offset >= 0 && offset <= 10000000) {
              position.scroll = offset;
            }
            const nav = event.data?.pinkieNav;
            if (nav && typeof nav === "object") {
              onNavChange?.(Boolean(nav.back), Boolean(nav.forward));
            }
          },
          { signal },
        );
      }
      host.append(frame);
    } else if (
      artifactOutputPreview(ctx.win)?.render &&
      (preview.encoding === "base64" || ["csv", "tsv", "markdown", "md"].includes(ext))
    ) {
      try {
        // QuickTime files containing browser-supported MP4 codecs share the ISO BMFF header.
        if (ext === "mov" && data.slice(0, 32) && atob(data.slice(0, 32)).slice(4, 8) === "ftyp") {
          preview.mime = "video/mp4";
        }
        await artifactOutputPreview(ctx.win)?.render?.(host, ext, preview, item.title, signal);
        if (position && host.querySelector("audio,video")) {
          if (host.querySelector<HTMLMediaElement>("audio,video")?.error) {
            fallback("当前系统无法解码这份媒体。");
            return;
          }
          host
            .querySelector("audio,video")
            ?.addEventListener("error", () => fallback("当前系统无法解码这份媒体。"), {
              once: true,
              signal,
            });
          (await import("./artifact-inspect.ts")).mediaTools(
            host.querySelector<HTMLElement>(".pinkie-doc-preview") ?? host,
            signal,
          );
        }
      } catch {
        if (!signal.aborted && isCurrent()) {
          host.replaceChildren();
          fallback("预览没有打开，可以用默认应用查看。");
        }
      }
    } else if (preview.encoding === "base64") {
      fallback("这类文件在这里还看不了预览。");
    } else {
      host.append(el("pre", "pinkie-art-view__text", data));
    }
  }

  function closeActive(): void {
    active?.finish();
    active = null;
    for (const stray of document.querySelectorAll(".pinkie-art-viewer")) {
      stray.remove();
    }
  }

  async function openViewer(id: string, options: OpenViewerOptions = {}): Promise<void> {
    if (disposed) {
      return;
    }
    const { onChange, v: startAt, libraryPage, panel } = options;
    const generation = ++viewerGeneration;
    const ownsViewer = () =>
      !disposed &&
      generation === viewerGeneration &&
      libraryPage?.isConnected !== false &&
      panel?.host.isConnected !== false;
    closeActive();
    let item: ArtifactItem;
    try {
      const loaded = toItem(await api.rpcOk("pinkie.artifacts.get", { id }));
      if (!loaded) {
        throw new Error("这个作品打不开");
      }
      item = loaded;
    } catch (error) {
      if (ownsViewer()) {
        if (panel) {
          const problem = el("div", "pinkie-art-fallback");
          problem.append(
            el("p", "", "无法打开作品，文件可能已移动或删除。"),
            button("重试", "pinkie-art-btn", () => {
              problem.remove();
              void openViewer(id, options);
            }),
          );
          for (const prevNode of panel.host.querySelectorAll(
            ":scope > .pinkie-art-inline, :scope > .pinkie-art-fallback",
          )) {
            prevNode.remove();
          }
          panel.host.prepend(problem);
        } else {
          toast(errorMessage(error));
        }
      }
      return;
    }
    // A later request or closed library owns the UI; never resurrect stale previews.
    if (!ownsViewer()) {
      return;
    }

    const mask = el("div", panel ? "pinkie-art-inline" : "pinkie-art-viewer");
    const box = el("section", "pinkie-art-view");
    box.setAttribute("role", panel ? "region" : "dialog");
    box.setAttribute("aria-label", `${item.title} 预览`);
    const head = el("header", "pinkie-art-view__head");
    const name = el("strong", "pinkie-art-view__title", item.title);
    name.title = item.path;
    const versions = el("div", "pinkie-art-versions");
    const prev = button("上一个版本", "pinkie-art-ver", () => step(-1), "‹");
    const label = el("span", "pinkie-art-versions__label");
    const next = button("下一个版本", "pinkie-art-ver", () => step(1), "›");
    const restore = button("恢复这个版本", "pinkie-art-restore", () => void doRestore());
    versions.append(label, prev, next, el("span", "pinkie-art-versions__dot", "·"), restore);
    const canOpen = artifactCanOpen(ctx.win, item.path);
    const open = button("打开", "pinkie-art-btn", () => {
      if (canOpen) {
        void api.openFile?.(item.path);
      }
    });
    const reveal = button(
      ctx.revealLabel(),
      "pinkie-art-btn",
      () => void api.revealFile?.(item.exists ? item.path : item.path.replace(/[\\/][^\\/]+$/, "")),
    );
    const download = button("下载这个版本", "pinkie-art-btn", () => void doDownload());
    const rename = button("重命名", "pinkie-art-btn", () => startRename());
    const jump = button("回到来源会话", "pinkie-art-btn", () => {
      if (!item.sessionKey) {
        return;
      }
      finish();
      jumpToSession(item.sessionKey);
    });
    const remove = button(
      "从作品库移除",
      "pinkie-art-btn pinkie-art-btn--quiet",
      () => void doRemove(),
    );
    const close = button("关闭预览", "pinkie-art-close", () => finish(), "×");
    // 网页作品、从对话里打开时给「批注 / 点选修改」。作品库里打开的可能是别的对话的东西，不给。
    let stopPick: (() => void) | undefined;
    const canPick =
      item.kind === "html" && !libraryPage && Boolean(document.querySelector(COMPOSER));
    let pick: HTMLButtonElement | null = canPick
      ? button("点选修改", "pinkie-art-btn pinkie-art-pick", () => togglePick())
      : null;
    pick?.setAttribute("aria-pressed", "false");
    const extended = !hasProductArtifactHost(ctx);
    const actions = el(
      "div",
      extended
        ? "pinkie-art-view__actions pinkie-art-view__actions--extended"
        : "pinkie-art-view__actions",
    );
    actions.append(
      ...(canOpen ? [open] : []),
      ...(pick ? [pick] : []),
      reveal,
      ...(extended || panel ? [download, rename, jump] : []),
      remove,
      close,
    );
    window.dispatchEvent(new CustomEvent("pinkie:art-viewer", { detail: { item, actions } }));
    if (!ownsViewer()) {
      return;
    }
    let renameAnchor: HTMLElement | null = null;
    let renamePopover: HTMLElement | null = null;
    let workBar: WorkBarHandle | null = null;
    if (panel) {
      close.remove();
      const more = el("div", "pinkie-work-more");
      more.popover = "auto";
      more.setAttribute("role", "menu");
      const versionRow = el("div", "pinkie-work-more__versions");
      const versionNav = el("div", "pinkie-work-more__nav");
      versionNav.append(label, prev, next);
      versionRow.append(versionNav, restore);
      const sep = el("div", "pinkie-work-more__sep");
      // The action row moves into the menu as a whole: listeners of pinkie:art-viewer
      // may add to it later, so it has to stay the same node and stay connected.
      open.remove();
      pick?.remove();
      more.append(versionRow, sep, actions);
      more.addEventListener(
        "click",
        (event) => {
          const btn = (event.target as Element).closest("button");
          if (btn && !btn.classList.contains("pinkie-art-ver")) {
            more.hidePopover?.();
          }
        },
        true,
      );

      const stepHistory = (delta: -1 | 1) => {
        const frame = body.querySelector<HTMLIFrameElement>("iframe.pinkie-art-frame");
        frame?.contentWindow?.postMessage({ pinkieHistory: delta }, "*");
      };

      workBar = createWorkBar({
        path: item.path,
        canOpen,
        onBack: () => stepHistory(-1),
        onForward: () => stepHistory(1),
        onReload: () => {
          invalidateArtifactPreview(ctx, item.id);
          status.textContent = "";
          paint();
        },
        onOpen: () => {
          if (canOpen && item.exists) {
            void api.openFile?.(item.path);
          }
        },
        onTogglePick: canPick ? () => togglePick() : undefined,
        onToggleMenu: (anchor) => {
          const rect = anchor.getBoundingClientRect();
          more.style.right = `${Math.max(6, window.innerWidth - rect.right)}px`;
          more.style.top = `${rect.bottom + 6}px`;
          more.togglePopover?.();
        },
      });
      if (workBar.pickBtn) {
        pick = workBar.pickBtn;
      }
      renameAnchor = workBar.menuBtn;
      workBar.bar.append(more);
    } else {
      head.append(name, versions, actions);
    }
    const body = el("div", "pinkie-art-view__body");
    const status = el("p", "pinkie-art-status");
    status.setAttribute("role", "status");
    if (panel && workBar) {
      box.append(workBar.bar, body, status);
    } else {
      box.append(head, body, status);
    }
    mask.append(box);
    if (panel) {
      panel.host.prepend(mask);
    } else {
      document.body.append(mask);
    }

    if (panel && item.kind !== "html") {
      body.addEventListener(
        "scroll",
        (event) => {
          const target = event.target;
          if (
            target instanceof HTMLElement &&
            (target === body ||
              target.matches(".pinkie-doc-preview,.pinkie-inspected,.pinkie-art-view__text"))
          ) {
            panel.position.scroll = target.scrollTop;
          }
        },
        true,
      );
    }
    let index = Math.max(
      0,
      item.versions.findIndex((entry) => entry.v === Number(startAt)),
    );
    if (!startAt) {
      index = Math.max(0, item.versions.length - 1);
    }
    let closed = false;
    let renaming = false;
    let renderSeq = 0;
    let previewLife: AbortController | undefined;

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        if (renaming || event.isComposing || event.keyCode === 229) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        finish();
      } else if (event.key === "ArrowLeft" && !isTextField(event.target)) {
        step(-1);
      } else if (event.key === "ArrowRight" && !isTextField(event.target)) {
        step(1);
      }
    };
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target === mask) {
        finish();
      }
    };
    if (!panel) {
      document.addEventListener("keydown", onKey, true);
      mask.addEventListener("pointerdown", onPointerDown);
    } else {
      // A library listener that moves the user elsewhere asks the tab to step back.
      mask.addEventListener("pinkie:art-exit", () => finish());
    }

    const viewer: ActiveViewer = { finish: () => finish(false) };
    active = viewer;
    panel?.ready(item, viewer.finish);

    function finish(notify = true): void {
      if (closed) {
        return;
      }
      closed = true;
      endPick();
      renamePopover?.remove();
      renamePopover = null;
      renderSeq += 1;
      previewLife?.abort();
      document.removeEventListener("keydown", onKey, true);
      mask.removeEventListener("pointerdown", onPointerDown);
      mask.remove();
      if (active === viewer) {
        active = null;
      }
      if (notify) {
        panel?.exit();
      }
    }

    function paint(): void {
      const version = item.versions[index];
      const last = item.versions.length - 1;
      label.textContent = `版本 ${index + 1} / ${item.versions.length}`;
      label.setAttribute("data-v", String(version?.v || ""));
      label.title = [
        formatArtifactWhen(version?.at),
        version?.size ? formatArtifactSize(version.size) : "",
      ]
        .filter(Boolean)
        .join(" · ");
      prev.disabled = index <= 0;
      next.disabled = index >= last;
      restore.disabled = (index === last && item.exists) || !version?.snapshot;
      restore.textContent = item.exists ? "恢复这个版本" : "找回这个版本";
      if (!item.exists && panel) {
        const recover = button("找回", "pinkie-art-btn", () => void doRestore());
        recover.disabled = !version?.snapshot;
        status.replaceChildren(
          el(
            "span",
            "",
            "原文件已移动或删除。" +
              (version?.snapshot ? "这里显示的是保存的副本。" : "这个版本没有副本。"),
          ),
          recover,
          button("打开所在文件夹", "pinkie-art-btn", () => reveal.click()),
        );
      } else if (!item.exists) {
        status.textContent =
          "原文件已移动或删除。" +
          (version?.snapshot ? "这里显示的是保存的副本。" : "这个版本没有副本。");
      }
      restore.title = version?.snapshot ? "" : "这个版本太大，没有存副本";
      open.disabled = !item.exists;
      workBar?.setOpenEnabled(canOpen && item.exists);
      workBar?.setPath(item.path);
      workBar?.setNavState(false, false);
      reveal.disabled = !item.path;
      jump.disabled = !item.sessionKey;
      endPick();
      renderSeq += 1;
      const seq = renderSeq;
      previewLife?.abort();
      previewLife = new AbortController();
      body.setAttribute("aria-busy", "true");
      void renderBody(
        body,
        item,
        version?.v,
        () => !closed && seq === renderSeq,
        previewLife.signal,
        panel?.position,
        workBar ? (canBack, canForward) => workBar?.setNavState(canBack, canForward) : undefined,
      )
        .catch(() => {
          if (!previewLife?.signal.aborted && !closed && seq === renderSeq) {
            body.textContent = "预览失败，请重新打开。";
          }
        })
        .then(() => {
          if (!closed && seq === renderSeq) {
            body.removeAttribute("aria-busy");
            if (panel && item.kind !== "html") {
              const offset = panel.position.scroll ?? 0;
              const scrollport = Array.from(
                body.querySelectorAll<HTMLElement>(
                  ".pinkie-doc-preview,.pinkie-inspected,.pinkie-art-view__text",
                ),
              ).find((node) => node.scrollHeight > node.clientHeight);
              (scrollport ?? body).scrollTop = offset;
            }
          }
        });
    }

    function endPick(): void {
      if (!stopPick) {
        return;
      }
      stopPick();
      stopPick = undefined;
      pick?.setAttribute("aria-pressed", "false");
    }

    function togglePick(): void {
      if (stopPick) {
        // 重画一次，预览回到原来的样子。
        paint();
        return;
      }
      const frame = body.querySelector<HTMLIFrameElement>("iframe.pinkie-art-frame");
      if (!frame) {
        status.textContent = "这个版本现在没有能点选的预览。";
        return;
      }
      panel?.onBeforePick?.();
      pick?.setAttribute("aria-pressed", "true");
      status.textContent = "";
      stopPick = startPick(frame, {
        onPick: (picked) => {
          const text = describePick(picked, item.title, item.path);
          if (panel?.onPicked) {
            paint();
            if (!panel.onPicked(text)) {
              toast("没找到输入框，这次没有写进去。");
            }
            return;
          }
          finish();
          if (!prefillComposer(document, text)) {
            toast("没找到输入框，这次没有写进去。");
          }
        },
      });
    }

    function step(delta: number): void {
      const target = index + delta;
      if (target < 0 || target >= item.versions.length) {
        return;
      }
      index = target;
      status.textContent = "";
      paint();
    }

    async function labelJump(): Promise<void> {
      if (!item.sessionKey) {
        return;
      }
      const titles = await sessionTitles(agentOfSession(item.sessionKey));
      const title = titles.get(item.sessionKey);
      if (!closed && title) {
        jump.title = `来自：${title}`;
      }
    }

    async function doRestore(): Promise<void> {
      const version = item.versions[index];
      if (!version) {
        return;
      }
      restore.disabled = true;
      try {
        const result = asRecord(
          await api.rpcOk("pinkie.artifacts.restore", {
            id: item.id,
            v: version.v,
            key: api.currentKey?.() ?? undefined,
          }),
        );
        const reloaded = toItem(await api.rpcOk("pinkie.artifacts.get", { id: item.id }));
        if (reloaded) {
          item = reloaded;
        }
        index = Math.max(0, item.versions.length - 1);
        status.textContent = `已恢复到版本 ${version.v}，存成了新的版本 ${String(result?.["v"] ?? "")}`;
        if (!closed) {
          paint();
        }
        onChange?.();
      } catch (error) {
        status.textContent = errorMessage(error);
        restore.disabled = false;
      }
    }

    async function doDownload(): Promise<void> {
      const version = item.versions[index];
      download.disabled = true;
      try {
        const preview = await readPreview(item.id, version?.v);
        if (!preview.ok) {
          throw new Error(preview.error || "这个版本下载不了");
        }
        if (preview.tooLarge || preview.data === undefined) {
          throw new Error("文件比较大，请用默认应用打开");
        }
        const url = URL.createObjectURL(previewBlob(preview));
        const link = el("a");
        link.href = url;
        link.download = basename(item.path) || item.title;
        link.rel = "noopener";
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (error) {
        status.textContent = errorMessage(error);
      } finally {
        download.disabled = false;
      }
    }

    function startRename(): void {
      if (renaming || closed) {
        return;
      }
      renaming = true;
      const input = el("input", "pinkie-art-view__rename");
      input.type = "text";
      input.value = item.title;
      input.setAttribute("aria-label", "作品名称");
      let settled = false;
      const commit = async (save: boolean): Promise<void> => {
        if (settled) {
          return;
        }
        settled = true;
        const nextTitle = input.value.trim();
        if (save && nextTitle && nextTitle !== item.title) {
          try {
            await api.rpcOk("pinkie.artifacts.rename", { id: item.id, title: nextTitle });
            item = { ...item, title: nextTitle };
            name.textContent = nextTitle;
            if (!closed) {
              if (panel?.onTitle) {
                panel.onTitle(nextTitle);
              } else {
                panel?.ready(item, viewer.finish);
              }
            }
            box.setAttribute("aria-label", `${nextTitle} 预览`);
            status.textContent = "已重命名";
            onChange?.();
          } catch (error) {
            status.textContent = errorMessage(error);
          }
        }
        if (panel) {
          renamePopover?.remove();
          renamePopover = null;
        } else {
          input.replaceWith(name);
        }
        renaming = false;
      };
      if (panel) {
        const pop = el("div", "pinkie-work-rename");
        pop.popover = "auto";
        const form = el("form");
        const ok = el("button", "pinkie-art-btn", "确定");
        ok.type = "submit";
        form.append(input, ok);
        pop.append(form);
        form.addEventListener("submit", (event) => {
          event.preventDefault();
          void commit(true);
        });
        input.addEventListener("keydown", (event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            void commit(false);
          }
        });
        pop.addEventListener("toggle", () => {
          if (!pop.matches(":popover-open")) {
            void commit(false);
          }
        });
        const anchorRect = renameAnchor?.getBoundingClientRect();
        if (anchorRect) {
          pop.style.right = `${Math.max(6, window.innerWidth - anchorRect.right)}px`;
          pop.style.top = `${anchorRect.bottom + 4}px`;
        }
        renamePopover = pop;
        document.body.append(pop);
        if (typeof pop.showPopover === "function") {
          pop.showPopover();
        }
        input.focus();
        input.select();
        return;
      }
      name.replaceWith(input);
      input.focus();
      input.select();
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          void commit(true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          void commit(false);
        }
      });
      input.addEventListener("blur", () => void commit(true));
    }

    async function doRemove(): Promise<void> {
      const ok = await confirmArtifactAction(
        ctx,
        `从作品库移除「${item.title}」？`,
        "只是从作品库里拿掉，电脑上的文件不会删除。",
        "移除",
      );
      if (!ok || closed) {
        return;
      }
      try {
        await api.rpcOk("pinkie.artifacts.remove", { id: item.id });
        invalidateArtifactPreview(ctx, item.id);
        finish(false);
        panel?.exit(true);
        toast("已从作品库移除，文件还在原处");
        onChange?.();
        api.scheduleCards?.(true);
      } catch (error) {
        status.textContent = errorMessage(error);
      }
    }

    paint();
    if (extended || panel) {
      void labelJump();
    }
  }

  function dispose(): void {
    disposed = true;
    readPreview.dispose();
    closeActive();
    for (const watcher of watchers) {
      watcher.disconnect();
    }
    watchers.clear();
    titleCache.clear();
  }

  return { sessionTitles, fillThumb, openViewer, dispose };
}
