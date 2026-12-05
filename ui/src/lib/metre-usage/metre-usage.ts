// Pure-function slice of ui/injections/laolao-metre-usage.js's own testable
// surface: deciding whether a pathname is the native usage page, the Chinese
// localization text transform laolao-metre-usage.js applies to that page's
// text nodes/attributes, and the "missing sessions array" normalizer its
// guardUsagePage() patch applies before the native page's render reads
// usageResult?.sessions.length.
//
// No DOM, no window globals, no customElements/class-patching, no event
// listeners -- the sidebar nav button creation/painting (ensure/paint), the
// native-shell navigate()/history+popstate routing (openUsage), the
// TreeWalker-driven text/attribute rewrite (localizeUsage), the placeholder
// swap (polishPlaceholder), the one-time willUpdate patch installation
// (guardUsagePage), and all laolao:*/popstate/domWatch wiring stay in the
// injection.

export interface UsageResultLike {
  sessions?: unknown;
  [key: string]: unknown;
}

// Mirrors onUsage(): true when the pathname is the native usage route,
// optionally followed by a path segment, query string, or hash.
const USAGE_PATH_RE = /^\/usage(?:[/?#]|$)/;

export function isUsagePath(pathname: string): boolean {
  return USAGE_PATH_RE.test(pathname);
}

// Mirrors the `translate` closure inside localizeUsage(): rewrites gateway
// branding and token-count copy to the Chinese Metre wording. Applied to
// every text node and title/aria-label/placeholder attribute on the page.
export function translateUsageText(value: string): string {
  return value
    .replace(/openclaw/gi, "本机网关")
    .replace(/gateway-injected/gi, "本机网关")
    .replace(/平均\s*TOKEN\s*\/\s*消息/gi, "平均词元 / 消息")
    .replace(/\b(\d+(?:\.\d+)?)\s+tok\b/gi, "$1 词元");
}

// Mirrors the patch guardUsagePage() applies in willUpdate(): the native
// usage page's render reads `this.usageResult?.sessions.length`, and an
// older/isolated/fake gateway can reply with a `sessions.usage` payload
// that is missing `sessions` entirely, throwing a TypeError and stranding
// the page on "loading". When `result` is an object whose `sessions` isn't
// already an array, this returns a shallow copy with `sessions: []` so the
// page falls through to its own empty state; otherwise it returns `result`
// unchanged (same reference, so a caller can skip re-rendering on a no-op).
export function normalizeUsageResult<T extends UsageResultLike>(result: T): T {
  if (result && typeof result === "object" && !Array.isArray(result.sessions)) {
    return { ...result, sessions: [] };
  }
  return result;
}
