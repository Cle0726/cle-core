// K6-17 artifact previews + versioned viewer. Migrated from super-pinkie
// `ui/injections/laolao-artifacts.js` (session title cache, small previews,
// thumbnail filler, viewer with version bar). DOM classes match the legacy
// injection so existing styles and screenshot baselines keep applying.

import { confirmArtifactAction, type ArtifactHostContext } from "./artifact-dialogs.ts";
import { formatArtifactSize, formatArtifactWhen } from "./artifact-display.ts";
import {
  artifactCanOpen,
  artifactOutputPreview,
  createArtifactPreviewReader,
  invalidateArtifactPreview,
  type ArtifactPreview,
} from "./artifact-output-preview.ts";
import { COMPOSER, describePick, prefillComposer, startPick } from "./artifact-pick.ts";

export interface OpenViewerOptions {
  onChange?: () => void;
  v?: number | string;
  libraryPage?: HTMLElement;
  panel?: {
    host: HTMLElement;
    ready: (item: { title: string; path: string }, dispose: () => void) => void;
    exit: () => void;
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
  ): Promise<void> {
    host.replaceChildren(el("p", "pinkie-art-loading", "正在打开…"));
    const preview = await readPreview(item.id, v, signal);
    if (signal.aborted || !host.isConnected || !isCurrent()) {
      return;
    }
    host.replaceChildren();
    const fallback = (text: string): void => {
      const box = el("div", "pinkie-art-fallback");
      box.append(ctx.icon(item.kind), el("p", "", text));
      if (artifactCanOpen(ctx.win, item.path)) {
        box.append(
          button("用默认应用打开这个版本", "pinkie-art-btn", () => {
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
      host.append(box);
    };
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
    const ext = (item.path.split(".").pop() ?? "").toLowerCase();
    if (item.kind === "image") {
      const img = el("img", "pinkie-art-view__img");
      img.alt = item.title;
      img.src = dataUrl(preview);
      host.append(img);
    } else if (item.kind === "html") {
      host.append(htmlFrame(data, { scripts: true, title: item.title }));
    } else if (
      artifactOutputPreview(ctx.win)?.render &&
      (preview.encoding === "base64" || ["csv", "tsv", "markdown", "md"].includes(ext))
    ) {
      try {
        await artifactOutputPreview(ctx.win)?.render?.(host, ext, preview, item.title, signal);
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
          panel.host.textContent = "无法打开作品，文件可能已移动或删除。";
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
      () => void api.revealFile?.(item.path),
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
    // 网页作品、从对话里打开时给「点选修改」。作品库里打开的可能是别的对话的东西，不给。
    let stopPick: (() => void) | undefined;
    const pick =
      item.kind === "html" && !libraryPage && document.querySelector(COMPOSER)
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
      ...(extended ? [download, rename, jump] : panel ? [download] : []),
      remove,
      close,
    );
    window.dispatchEvent(new CustomEvent("pinkie:art-viewer", { detail: { item, actions } }));
    if (!ownsViewer()) {
      return;
    }
    head.append(name, versions, actions);
    const body = el("div", "pinkie-art-view__body");
    const status = el("p", "pinkie-art-status");
    status.setAttribute("role", "status");
    box.append(head, body, status);
    mask.append(box);
    (panel?.host ?? document.body).append(mask);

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
      renderSeq += 1;
      previewLife?.abort();
      document.removeEventListener("keydown", onKey, true);
      mask.removeEventListener("pointerdown", onPointerDown);
      mask.remove();
      if (active === viewer) {
        active = null;
      }
      if (notify) panel?.exit();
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
      restore.disabled = index === last || !version?.snapshot;
      restore.title = version?.snapshot ? "" : "这个版本太大，没有存副本";
      open.disabled = !item.exists;
      reveal.disabled = !item.exists;
      jump.disabled = !item.sessionKey;
      endPick();
      renderSeq += 1;
      const seq = renderSeq;
      previewLife?.abort();
      previewLife = new AbortController();
      void renderBody(
        body,
        item,
        version?.v,
        () => !closed && seq === renderSeq,
        previewLife.signal,
      );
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
      pick?.setAttribute("aria-pressed", "true");
      status.textContent = "";
      stopPick = startPick(frame, {
        onPick: (picked) => {
          const text = describePick(picked, item.title, item.path);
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
      name.replaceWith(input);
      input.focus();
      input.select();
      let settled = false;
      const done = async (save: boolean): Promise<void> => {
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
            box.setAttribute("aria-label", `${nextTitle} 预览`);
            status.textContent = "已重命名";
            onChange?.();
          } catch (error) {
            status.textContent = errorMessage(error);
          }
        }
        input.replaceWith(name);
        renaming = false;
      };
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          void done(true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          void done(false);
        }
      });
      input.addEventListener("blur", () => void done(true));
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
        finish();
        toast("已从作品库移除，文件还在原处");
        onChange?.();
        api.scheduleCards?.(true);
      } catch (error) {
        status.textContent = errorMessage(error);
      }
    }

    paint();
    if (extended) {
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
