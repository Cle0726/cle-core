/**
 * K6-15 link-viewer: live click-delegation controller built on the pure
 * decision layer in `link-viewer.ts`. Besides chat links it handles the rail
 * launcher (`#laolao-browser-workspace-entry`) and the attachment-video
 * "在侧栏打开" button, both rendered by cle-core templates; the iframe preview
 * itself is `link-viewer-preview.ts`, injected through `showPreview`.
 *
 * Coexistence contract (same shape as the other K6 controllers):
 * - Native delegation runs only when the legacy injection is absent. A
 *   foreign `window.__pinkieLinkViewer` or `window.Pinkie.linkViewer` marks
 *   legacy ownership; then this controller is a no-op with zero side effects.
 * - A single document-level owner also handles sidebar and reader links, without observers.
 * - No new `window.__*` globals. The native browser bridge is a read-only
 *   injected callback; the caller may pass the legacy `webkit.messageHandlers`
 *   / `pywebview.api` accessor without this module touching `window`.
 */
import {
  classifyLinkHref,
  isModifierClick,
  LINK_CONTENT_SELECTOR,
  resolveLinkOpenMode,
} from "./link-viewer.ts";

/** Rail launcher button rendered by chat-session-workspace (injection's id). */
export const BROWSER_LAUNCHER_ID = "laolao-browser-workspace-entry";
/** Address the launcher opens when there is no native browser workspace. */
export const BROWSER_LAUNCHER_FALLBACK_URL = "https://www.google.com/";
/** "在侧栏打开" button rendered next to attachment videos by chat-message. */
export const VIDEO_WORKSPACE_OPEN_CLASS = "laolao-video-workspace-open";
const ALLOW_PROTOCOLS = /^(https?:|file:)/i;

export type BrowserWorkspaceBridge = {
  postMessage: (message: { action: "open"; url?: string }) => void;
};

export interface LinkViewerControllerOptions {
  /** Attach a document-level capture owner for all content routes. */
  document?: Document;
  /** Returns the native browser workspace bridge, or null when unavailable. */
  browserBridge: () => BrowserWorkspaceBridge | null;
  /** Platform string used by the Windows external-open branch. */
  platform?: () => string;
  /** Page base URL used to resolve relative attachment-card links. */
  baseHref?: () => string;
  /** Whether a system-browser host is currently available (default: pywebview opener). */
  hasExternalOpener?: () => boolean;
  /** Opens an http(s) URL in the system browser; return value is ignored. */
  openExternal?: (url: string) => void;
  /** Shows the in-app iframe preview; return false to leave the event alone. */
  showPreview?: (url: string, trigger?: HTMLElement) => boolean;
  onWorkspaceOpen?: (url: string, trigger?: HTMLElement) => void;
  /** Override legacy-presence detection (tests / explicit cutover). */
  legacyActive?: () => boolean;
}

export interface LinkViewerController {
  /** Handles one click event; returns true when the click was delegated. */
  handleClick: (event: MouseEvent) => boolean;
  /** The injection's `open(url)`: bridge, then Windows system browser, then preview. */
  openUrl: (url: string, trigger?: HTMLElement) => boolean;
  /** True when a foreign legacy controller currently owns link behavior. */
  isLegacyActive: () => boolean;
  dispose: () => void;
}

function defaultHasExternalOpener(): boolean {
  const scope = globalThis as Record<string, unknown>;
  const host = scope["pywebview"] as { api?: { open_external?: unknown } } | undefined;
  return typeof host?.api?.open_external === "function";
}

function defaultLegacyActive(): boolean {
  const scope = globalThis as Record<string, unknown>;
  if (Object.hasOwn(scope, "__pinkieLinkViewer")) {
    return scope["__pinkieLinkViewer"] !== undefined && scope["__pinkieLinkViewer"] !== null;
  }
  const pinkie = scope["Pinkie"];
  if (pinkie && typeof pinkie === "object") {
    const value = (pinkie as Record<string, unknown>)["linkViewer"];
    return value !== undefined && value !== null;
  }
  return false;
}

/**
 * Creates a stateless controller. Callers keep one instance per chat pane and
 * call `handleClick` from their existing click listener; nothing is mounted
 * here and no listeners are added.
 */
export function createLinkViewerController(
  options: LinkViewerControllerOptions,
): LinkViewerController {
  const platform = options.platform ?? (() => "");
  const baseHref = options.baseHref ?? (() => "");
  const openExternal = options.openExternal ?? (() => {});
  const hasExternalOpener = options.hasExternalOpener ?? defaultHasExternalOpener;
  const showPreview = options.showPreview ?? (() => false);
  const legacyActive = options.legacyActive ?? defaultLegacyActive;

  const send = (bridge: BrowserWorkspaceBridge, message: { action: "open"; url?: string }) => {
    // Native WKWebView/pywebview message handler, NOT Window.postMessage;
    // it has no targetOrigin argument. Aliased to avoid the browser-window lint.
    const post = bridge.postMessage.bind(bridge);
    post(message);
  };

  const openUrl = (url: string, trigger?: HTMLElement): boolean => {
    if (!url) {
      return false;
    }
    const bridge = options.browserBridge();
    const mode = resolveLinkOpenMode({
      hasBridge: bridge !== null,
      platform: platform(),
      // The pane can always provide a wrapper, even when its host API has
      // not arrived (or this is a desktop-shaped browser fixture). Never
      // swallow a link by calling a wrapper with no actual system opener.
      hasExternalOpener: Boolean(options.openExternal) && hasExternalOpener(),
      url,
    });
    if (mode === "bridge" && bridge) {
      send(bridge, { action: "open", url });
      options.onWorkspaceOpen?.(url, trigger);
      return true;
    }
    if (mode === "external") {
      openExternal(url);
      return true;
    }
    return trigger ? showPreview(url, trigger) : showPreview(url);
  };

  const claim = (event: MouseEvent): true => {
    event.preventDefault();
    event.stopImmediatePropagation();
    return true;
  };

  // Rail globe: an empty native workspace when one exists, else a start page.
  const openLauncher = (button: HTMLElement, event: MouseEvent): boolean => {
    const bridge = options.browserBridge();
    if (bridge) {
      send(bridge, { action: "open" });
    } else {
      openUrl(BROWSER_LAUNCHER_FALLBACK_URL, button);
    }
    return claim(event);
  };

  // "在侧栏打开" next to an attachment video; relative media URLs resolve against the page.
  const openVideo = (button: HTMLElement, event: MouseEvent): boolean => {
    claim(event);
    const video = button.parentElement?.querySelector("video");
    const source =
      video?.currentSrc ||
      video?.getAttribute("src") ||
      video?.querySelector("source[src]")?.getAttribute("src");
    if (!source) {
      return true;
    }
    try {
      const url = new URL(source, baseHref() || undefined);
      if (ALLOW_PROTOCOLS.test(url.protocol)) {
        openUrl(url.href, button);
      }
    } catch {
      // Unresolvable media URL: nothing to open, same as the injection.
    }
    return true;
  };

  let disposed = false;
  const handleClick = (event: MouseEvent): boolean => {
    if (disposed || legacyActive() || event.defaultPrevented) {
      return false;
    }
    const target = event.target;
    if (!(target instanceof Element)) {
      return false;
    }
    const launcher = target.closest<HTMLElement>(`#${BROWSER_LAUNCHER_ID}`);
    if (launcher) {
      return openLauncher(launcher, event);
    }
    const videoButton = target.closest<HTMLElement>(`.${VIDEO_WORKSPACE_OPEN_CLASS}`);
    if (videoButton) {
      return openVideo(videoButton, event);
    }
    if (isModifierClick(event)) {
      return false;
    }
    const link = target.closest<HTMLAnchorElement>("a[href]");
    if (!link) {
      return false;
    }
    if (!link.closest(LINK_CONTENT_SELECTOR)) {
      return false;
    }
    const classified = classifyLinkHref(
      link.getAttribute("href") ?? "",
      true,
      Boolean(link.closest(".chat-assistant-attachment-card")),
      baseHref(),
    );
    if (classified.kind !== "open") {
      return false;
    }
    return openUrl(classified.url, link) ? claim(event) : false;
  };

  const onClick = (event: MouseEvent) => {
    handleClick(event);
  };
  options.document?.addEventListener("click", onClick, true);
  return {
    handleClick,
    openUrl,
    isLegacyActive: legacyActive,
    dispose: () => {
      disposed = true;
      options.document?.removeEventListener("click", onClick, true);
    },
  };
}
