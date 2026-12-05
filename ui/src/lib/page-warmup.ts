/**
 * K6-17 page-warmup: pure route filter migrated from super-pinkie
 * `ui/injections/laolao-page-warmup.js` (92 lines).
 *
 * The injection only prefetches static, same-origin destinations; it never
 * loads chat/session data or workspace files. Only `routeFrom()` is pure, so
 * it lives here. The DOM prefetch links, idle scheduling and tuning reads stay
 * with the injection until the visual cutover.
 *
 * No DOM reads/writes at import time, no CSS, no window globals defined here.
 */

export type ConnectionInfo = {
  saveData?: boolean;
  effectiveType?: string;
};

/** True for constrained connections where the injection skips all warmups. */
export function hasConstrainedConnection(connection: ConnectionInfo | null | undefined): boolean {
  return connection?.saveData === true || /(^|-)2g/.test(connection?.effectiveType ?? "");
}

/**
 * Exact `routeFrom()` semantics: a same-origin, static, non-hash URL that is
 * not the current page, not an internal asset route, and not a chat/session
 * route. Returns null for anything the injection would skip.
 */
export function routeFromWarmup(
  href: string,
  baseHref: string,
  connection: ConnectionInfo | null | undefined = null,
): string | null {
  if (!href || hasConstrainedConnection(connection)) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(href, baseHref);
  } catch {
    return null;
  }
  const base = new URL(baseHref);
  if (url.origin !== base.origin || url.hash || url.pathname.startsWith("/__openclaw__/")) {
    return null;
  }
  if (url.pathname === base.pathname && url.search === base.search) {
    return null;
  }
  if (url.pathname.startsWith("/chat") || url.searchParams.has("session")) {
    return null;
  }
  return url.href;
}
