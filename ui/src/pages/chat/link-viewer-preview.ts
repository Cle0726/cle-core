/**
 * K6 link-viewer preview: the in-app iframe preview dialog from super-pinkie
 * `ui/injections/laolao-link-viewer.js` (`open()` / `close()` /
 * `showFallback()`), used when there is no native browser workspace and the
 * Windows system-browser branch does not apply.
 *
 * DOM, copy and timings match the injection: `#laolao-link-viewer` dialog,
 * URL header with "↗ 在浏览器打开" and "×", a loading line, a sandboxed iframe,
 * and the "该网站拒绝了嵌入预览" fallback panel after {@link EMBED_TIMEOUT_MS}
 * without a `load` event. The view state follows {@link nextEmbedView}, so a
 * late `load` cannot revive a preview that already fell back.
 * Styles live in styles/boot/861-link-viewer.css.
 */
import { EMBED_TIMEOUT_MS, nextEmbedView, type EmbedViewState } from "./link-viewer.ts";

export const LINK_VIEWER_ID = "laolao-link-viewer";
const CLOSE_DELAY_MS = 180;
const FLASH_MS = 1800;

export type LinkPreviewOptions = {
  document?: Document;
  /** `window.open`; null return means no new window could be created. */
  openWindow?: (url: string) => unknown;
  /** Writes text to the clipboard; resolves to whether it worked. */
  copy?: (text: string) => Promise<boolean>;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
  frame?: (callback: () => void) => unknown;
};

export type LinkPreview = {
  open: (url: string) => void;
  close: () => void;
};

/** navigator.clipboard first, execCommand fallback for older contexts. */
async function defaultCopy(doc: Document, text: string): Promise<boolean> {
  try {
    await globalThis.navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = doc.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "0";
    ta.style.opacity = "0";
    doc.body.append(ta);
    ta.select();
    let ok = false;
    try {
      ok = doc.execCommand("copy");
    } catch {
      // execCommand unavailable: ok stays false.
    }
    ta.remove();
    return ok;
  }
}

export function createLinkPreview(options: LinkPreviewOptions = {}): LinkPreview {
  const doc = options.document ?? globalThis.document;
  const openWindow =
    options.openWindow ?? ((url: string) => globalThis.open(url, "_blank", "noopener,noreferrer"));
  const copy = options.copy ?? ((text: string) => defaultCopy(doc, text));
  const setTimer =
    options.setTimer ?? ((callback: () => void, ms: number) => globalThis.setTimeout(callback, ms));
  const clearTimer =
    options.clearTimer ??
    ((id: unknown) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>));
  const frame =
    options.frame ?? ((callback: () => void) => globalThis.requestAnimationFrame(callback));

  let view: EmbedViewState = "idle";
  let loadTimer: unknown = null;
  let removeKeyListener: (() => void) | null = null;

  const close = (): void => {
    const viewer = doc.getElementById(LINK_VIEWER_ID);
    if (viewer) {
      viewer.classList.remove("is-open");
      // Let the fade-out finish before removing.
      setTimer(() => viewer.remove(), CLOSE_DELAY_MS);
    }
    removeKeyListener?.();
    removeKeyListener = null;
    if (loadTimer !== null) {
      clearTimer(loadTimer);
      loadTimer = null;
    }
    view = nextEmbedView(view, "close").state;
  };

  const flashButton = (button: HTMLButtonElement, text: string, resetText: string): void => {
    button.textContent = text;
    setTimer(() => {
      button.textContent = resetText;
    }, FLASH_MS);
  };

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    node.className = className;
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };

  const open = (url: string): void => {
    if (!url) {
      return;
    }
    close();
    // A closing viewer from the previous open must not linger next to the new one.
    doc.getElementById(LINK_VIEWER_ID)?.remove();

    const viewer = el("div", "laolao-link-viewer");
    viewer.id = LINK_VIEWER_ID;
    viewer.setAttribute("role", "dialog");
    viewer.setAttribute("aria-modal", "true");
    viewer.setAttribute("aria-label", "碧琪的链接预览");

    // Built with DOM APIs (textContent), never innerHTML, so the URL cannot inject markup.
    const header = el("div", "laolao-link-viewer__header");
    const urlBox = el("div", "laolao-link-viewer__url", url);
    urlBox.setAttribute("title", url);
    const externalBtn = el("button", "laolao-link-viewer__external", "↗ 在浏览器打开");
    externalBtn.type = "button";
    externalBtn.title = "尝试在系统浏览器打开";
    const closeBtn = el("button", "laolao-link-viewer__close", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭预览");
    closeBtn.title = "关闭预览";
    header.append(urlBox, externalBtn, closeBtn);

    const body = el("div", "laolao-link-viewer__body");
    const loading = el("div", "laolao-link-viewer__loading", "正在加载预览…");
    const iframe = el("iframe", "laolao-link-viewer__iframe");
    iframe.setAttribute("referrerpolicy", "no-referrer");
    // Enough for the page to run, but no top-level navigation of the app.
    iframe.setAttribute(
      "sandbox",
      "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox",
    );
    const fallback = el("div", "laolao-link-viewer__fallback");
    fallback.style.display = "none";
    const fbIcon = el("div", "laolao-link-viewer__fallback-icon", "🌐");
    const fbTitle = el("div", "laolao-link-viewer__fallback-title", "该网站拒绝了嵌入预览");
    const fbHint = el(
      "div",
      "laolao-link-viewer__fallback-hint",
      "可能是 X-Frame-Options 或 CSP 限制。可以点上面「在浏览器打开」按钮，或者复制网址到浏览器手动打开。",
    );
    const fbUrl = el("input", "laolao-link-viewer__fallback-url");
    fbUrl.readOnly = true;
    const fbCopy = el("button", "laolao-link-viewer__fallback-copy", "复制网址");
    fbCopy.type = "button";
    fallback.append(fbIcon, fbTitle, fbHint, fbUrl, fbCopy);
    body.append(loading, iframe, fallback);
    viewer.append(header, body);

    view = nextEmbedView(view, "open").state;

    iframe.addEventListener("load", () => {
      view = nextEmbedView(view, "iframe-load").state;
      if (view !== "loaded") {
        return;
      }
      if (loadTimer !== null) {
        clearTimer(loadTimer);
        loadTimer = null;
      }
      loading.style.display = "none";
      iframe.style.display = "block";
      fallback.style.display = "none";
    });

    // Some sites fire neither load nor error; fall back after the timeout.
    loadTimer = setTimer(() => {
      loadTimer = null;
      if (view !== "loading") {
        return;
      }
      view = nextEmbedView(view, "embed-timeout").state;
      iframe.style.display = "none";
      loading.style.display = "none";
      fallback.style.display = "flex";
      fbUrl.value = url;
    }, EMBED_TIMEOUT_MS);

    closeBtn.addEventListener("click", close);

    externalBtn.addEventListener("click", () => {
      // window.open opens a window when the host implements createWebView;
      // otherwise it returns null and the URL is copied instead.
      let opened: unknown = null;
      try {
        opened = openWindow(url);
      } catch {
        // A throwing window.open counts as "no window": opened stays null.
      }
      if (opened) {
        close();
        return;
      }
      void copy(url).then((ok) => {
        flashButton(externalBtn, ok ? "✓ 已复制网址" : "复制失败，请手动选择", "↗ 在浏览器打开");
      });
    });

    fbCopy.addEventListener("click", () => {
      void copy(url).then((ok) => {
        flashButton(fbCopy, ok ? "✓ 已复制" : "复制失败", "复制网址");
      });
    });

    viewer.addEventListener("click", (event) => {
      if (event.target === viewer) {
        close();
      }
    });

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        close();
      }
    };
    doc.addEventListener("keydown", onKeyDown, true);
    removeKeyListener = () => doc.removeEventListener("keydown", onKeyDown, true);

    // iframe.src is set after insertion; some WebKit builds miss `load` otherwise.
    doc.body.append(viewer);
    iframe.src = url;
    frame(() => viewer.classList.add("is-open"));
  };

  return { open, close };
}

let shared: LinkPreview | null = null;

/** One preview per document, like the injection's singleton `#laolao-link-viewer`. */
export function sharedLinkPreview(): LinkPreview {
  shared ??= createLinkPreview();
  return shared;
}
