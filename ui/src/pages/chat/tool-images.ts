/**
 * K6-19b: pure helpers for the tool image strip (`laolao-tool-images.js`, 203 lines).
 *
 * The injection renders thumbnails into tool rows via DOM queries and a 1.5s
 * poll. That DOM/polling work stays out of this module. Here we port only the
 * logic the injection itself marked as pure (`stripModel`) plus the other
 * decision rules that can be expressed without the DOM: the toolCallId
 * fallback regex, which gateway events warrant a refresh, and the thumbnail
 * "open viewer" match.
 */

/** Maximum thumbnails rendered per strip (verbatim from the injection). */
export const TOOL_IMAGES_MAX_SHOWN = 4;

/** Placeholder text when an image is gone (verbatim). */
export const TOOL_IMAGES_GONE_TEXT = "图片已不在";

export interface ToolImage {
  name?: unknown;
  url?: unknown;
  exists?: unknown;
}

export interface ToolImageShown {
  name: string;
  url: string;
  gone: boolean;
}

export interface ToolImageStripModel {
  shown: ToolImageShown[];
  more: number;
  name: string;
  key: string;
}

/**
 * Port of `stripModel(images)`: filters to images with a URL, shows at most
 * `TOOL_IMAGES_MAX_SHOWN`, reports the overflow count, the first name, and a
 * stable cache key that changes when a URL appears/disappears or goes missing.
 */
export function stripModel(images: unknown): ToolImageStripModel {
  const list = Array.isArray(images)
    ? (images as ToolImage[]).filter((img) => Boolean(img && img.url))
    : [];
  const shown = list.slice(0, TOOL_IMAGES_MAX_SHOWN).map((img) => ({
    name: String(img.name || ""),
    url: String(img.url),
    gone: img.exists === false,
  }));
  return {
    shown,
    more: Math.max(0, list.length - TOOL_IMAGES_MAX_SHOWN),
    name: shown.length ? shown[0].name : "",
    key: list.map((img) => String(img.url) + (img.exists === false ? "#gone" : "")).join("|"),
  };
}

/**
 * Port of the `callIdOf` fallback: pull the call id out of a standalone
 * `tool:<session>:<callId>` message id. Returns "" when it does not match.
 */
export function callIdFromMessageId(messageId: unknown): string {
  const match = /^tool:[^:]+:([^:]+)/.exec(String(messageId || ""));
  return match ? match[1] : "";
}

/**
 * Port of the gateway-event filter in the injection: only `agent` /
 * `session.tool` events for the active session, and only tool start / result
 * / lifecycle end|error warrant a (debounced) refresh. Returns the debounce
 * delay in ms, or 0 when the event is irrelevant.
 */
export function toolImagesRefreshDelay(
  eventName: unknown,
  payload: unknown,
  sessionKey: string,
): number {
  if (payload === null || typeof payload !== "object") {
    return 0;
  }
  const p = payload as { sessionKey?: unknown; stream?: unknown; data?: unknown };
  if (p.sessionKey && p.sessionKey !== sessionKey) {
    return 0;
  }
  if (eventName !== "agent" && eventName !== "session.tool") {
    return 0;
  }
  const data = (p.data && typeof p.data === "object" ? p.data : {}) as {
    phase?: unknown;
    name?: unknown;
  };
  if (p.stream === "tool" && data.phase === "start" && /^write$/i.test(String(data.name || ""))) {
    return 250;
  }
  if (p.stream === "tool" && data.phase === "result") {
    return 400;
  }
  if (p.stream === "lifecycle" && (data.phase === "end" || data.phase === "error")) {
    return 600;
  }
  return 0;
}

/**
 * Port of the `openThumb` target gate: only a real thumbnail cell that still
 * has a source and is not marked gone opens the viewer.
 */
export function isOpenableThumbnail(input: {
  hasThumbClass: boolean;
  hasSrc: boolean;
  gone: boolean;
}): boolean {
  return input.hasThumbClass && input.hasSrc && !input.gone;
}
