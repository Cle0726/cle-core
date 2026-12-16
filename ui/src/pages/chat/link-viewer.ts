/**
 * K6-15 link-viewer: pure decision layer migrated from super-pinkie
 * `ui/injections/laolao-link-viewer.js` (378 lines).
 *
 * The injection does three separable jobs:
 *   1. decide whether a chat/markdown link click belongs to the browser
 *      workspace (and which of its three open paths to take);
 *   2. render the iframe preview dialog and its fallback panel;
 *   3. re-seat the globe launcher button in the workspace rail on a timer.
 *
 * Only (1) and the preview's tiny state machine are pure, so they live here.
 * The live dialog is `link-viewer-preview.ts`, the rail button is rendered by
 * `components/chat-session-workspace.ts`, and both are driven by
 * `link-viewer-controller.ts` without DOM observers or `window.__*` globals.
 *
 * No DOM reads/writes, no CSS, no window globals: base URL and platform are
 * injected by the caller.
 */

/** Matches the injection's content container list verbatim. */
export const LINK_CONTENT_SELECTOR =
  ".chat-bubble, .sidebar-markdown, .markdown-reader, .markdown, .chat-tool-card__block-content, .chat-assistant-attachment-card";

/** Five-second iframe embed timeout from the injection. */
export const EMBED_TIMEOUT_MS = 5000;

const SKIP_PROTOCOLS = /^(#|mailto:|tel:|javascript:|data:)/i;
const ALLOW_PROTOCOLS = /^(https?:|file:)/i;
const HTTPS_PROTOCOL = /^https?:/i;

/** MouseEvent shape needed for the modifier check, so tests do not need a DOM. */
export type LinkClickModifiers = {
  button: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
};

/**
 * The injection ignores every click that is not a plain primary click, so
 * cmd/ctrl-click keeps the browser's native "open in new tab" behavior.
 */
export function isModifierClick(event: LinkClickModifiers): boolean {
  return (
    event.button !== 0 ||
    event.metaKey === true ||
    event.ctrlKey === true ||
    event.shiftKey === true ||
    event.altKey === true
  );
}

export type ClassifiedLink = { kind: "ignore"; url: "" } | { kind: "open"; url: string };

/**
 * Mirrors the injection's click interception:
 * - only links inside chat/markdown content are intercepted;
 * - skipped protocols (#, mailto, tel, javascript, data) are ignored;
 * - http(s)/file links are opened directly;
 * - relative links are only resolved inside assistant attachment cards.
 */
export function classifyLinkHref(
  href: string,
  inContent: boolean,
  inAttachmentCard: boolean,
  baseHref = "",
): ClassifiedLink {
  if (!inContent || !href || SKIP_PROTOCOLS.test(href)) {
    return { kind: "ignore", url: "" };
  }
  if (ALLOW_PROTOCOLS.test(href)) {
    return { kind: "open", url: href };
  }
  if (!inAttachmentCard || !baseHref) {
    return { kind: "ignore", url: "" };
  }
  try {
    const resolved = new URL(href, baseHref).href;
    return ALLOW_PROTOCOLS.test(resolved)
      ? { kind: "open", url: resolved }
      : { kind: "ignore", url: "" };
  } catch {
    return { kind: "ignore", url: "" };
  }
}

export type LinkOpenMode = "bridge" | "external" | "preview";

export type LinkOpenModeInput = {
  hasBridge: boolean;
  platform: string;
  hasExternalOpener: boolean;
  url: string;
};

/**
 * Mirrors the injection's `open()` branch order:
 *   native WKWebView/pywebview bridge -> Windows system browser for http(s)
 *   -> in-app iframe preview for everything else.
 */
export function resolveLinkOpenMode(input: LinkOpenModeInput): LinkOpenMode {
  if (input.hasBridge) {
    return "bridge";
  }
  if (input.platform === "windows" && input.hasExternalOpener && HTTPS_PROTOCOL.test(input.url)) {
    return "external";
  }
  return "preview";
}

export type EmbedViewState = "idle" | "loading" | "loaded" | "fallback";
export type EmbedViewEvent = "open" | "iframe-load" | "embed-timeout" | "close";
export type EmbedView = { state: EmbedViewState; timedOut: boolean };

/**
 * Preview state machine. The injection's late `load` event must not revive a
 * preview that has already timed out into the fallback panel.
 */
export function nextEmbedView(current: EmbedViewState, event: EmbedViewEvent): EmbedView {
  if (event === "close") {
    return { state: "idle", timedOut: false };
  }
  if (current === "idle") {
    return event === "open"
      ? { state: "loading", timedOut: false }
      : { state: "idle", timedOut: false };
  }
  if (event === "embed-timeout") {
    return { state: "fallback", timedOut: true };
  }
  if (event === "iframe-load") {
    return current === "fallback"
      ? { state: "fallback", timedOut: true }
      : { state: "loaded", timedOut: false };
  }
  return { state: current, timedOut: current === "fallback" };
}
