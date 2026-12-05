/**
 * K6-15 link-viewer: live click-delegation controller built on the pure
 * decision layer in `link-viewer.ts`.
 *
 * Coexistence contract (same shape as the other K6 controllers):
 * - Native delegation runs only when the legacy injection is absent. A
 *   foreign `window.__pinkieLinkViewer` or `window.Pinkie.linkViewer` marks
 *   legacy ownership; then this controller is a no-op with zero side effects.
 * - No new DOM observers: the pane's existing capture-phase click listener
 *   feeds events through `handleClick`.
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

export type BrowserWorkspaceBridge = {
  postMessage: (message: { action: "open"; url?: string }) => void;
};

export interface LinkViewerControllerOptions {
  /** Returns the native browser workspace bridge, or null when unavailable. */
  browserBridge: () => BrowserWorkspaceBridge | null;
  /** Platform string used by the Windows external-open branch. */
  platform?: () => string;
  /** Page base URL used to resolve relative attachment-card links. */
  baseHref?: () => string;
  /** Opens an http(s) URL in the system browser; return value is ignored. */
  openExternal?: (url: string) => void;
  /** Shows the in-app iframe preview; return false to leave the event alone. */
  showPreview?: (url: string) => boolean;
  /** Override legacy-presence detection (tests / explicit cutover). */
  legacyActive?: () => boolean;
}

export interface LinkViewerController {
  /** Handles one click event; returns true when the click was delegated. */
  handleClick: (event: MouseEvent) => boolean;
  /** True when a foreign legacy controller currently owns link behavior. */
  isLegacyActive: () => boolean;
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
  const showPreview = options.showPreview ?? (() => false);
  const legacyActive = options.legacyActive ?? defaultLegacyActive;

  const handleClick = (event: MouseEvent): boolean => {
    if (legacyActive() || isModifierClick(event)) {
      return false;
    }
    const target = event.target;
    if (!(target instanceof Element)) {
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
    const bridge = options.browserBridge();
    const mode = resolveLinkOpenMode({
      hasBridge: bridge !== null,
      platform: platform(),
      hasExternalOpener: true,
      url: classified.url,
    });
    if (mode === "bridge" && bridge) {
      // Native WKWebView/pywebview message handler, NOT Window.postMessage;
      // it has no targetOrigin argument. Aliased to avoid the browser-window lint.
      const send = bridge.postMessage.bind(bridge);
      send({ action: "open", url: classified.url });
      event.preventDefault();
      event.stopImmediatePropagation();
      return true;
    }
    if (mode === "external") {
      openExternal(classified.url);
      event.preventDefault();
      event.stopImmediatePropagation();
      return true;
    }
    if (showPreview(classified.url)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return true;
    }
    return false;
  };

  return { handleClick, isLegacyActive: legacyActive };
}
