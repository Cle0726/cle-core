/**
 * K6-17 page-warmup boot: native replacement for super-pinkie
 * `ui/injections/laolao-page-warmup.js`.
 *
 * Adds low-priority `<link rel="prefetch" as="document">` hints for static,
 * same-origin destinations only (the route filter is the pure
 * {@link routeFromWarmup}); chat/session data, tool output and workspace file
 * contents stay demand-loaded by the native client. Warms on pointerover /
 * focusin of a link, and once in an idle slice after the splash clears
 * (`laolao:splash-cleared`, or immediately when the page is already loaded): the
 * likely sidebar / dashboard-header links plus, when present, the mode art of
 * `window.PinkieMotion`. Limits come from `window.PinkieTuning`
 * (`warmup.maxRoutes`, `warmup.idleRoutes`) when it exists.
 */
import { routeFromWarmup, type ConnectionInfo } from "./page-warmup.ts";

export const WARMUP_MAX_IDLE_ROUTES = 3;
export const WARMUP_MAX_ROUTES = 8;
const MODE_ART_IDS = ["chat", "project", "thinking", "learning", "unrestricted"] as const;

type WarmupTarget = Record<string, unknown> & {
  document?: Document;
  location?: Location;
  navigator?: Navigator & {
    connection?: ConnectionInfo;
    mozConnection?: ConnectionInfo;
    webkitConnection?: ConnectionInfo;
  };
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  setTimeout?: (callback: () => void, ms: number) => unknown;
  addEventListener?: (type: string, listener: (event?: Event) => void, options?: unknown) => void;
  removeEventListener?: (type: string, listener: (event?: Event) => void) => void;
  PinkieTuning?: { num?: (key: string, fallback: number) => number };
  PinkieMotion?: { modeAssets?: (id: string) => unknown };
};

export type PageWarmup = {
  warmRoute: (href: string) => void;
  warmedRoutes: ReadonlySet<string>;
  dispose: () => void;
};

/** Installs the warmup listeners. Returns null without a document. */
export function installPageWarmup(
  target: WarmupTarget = globalThis as unknown as WarmupTarget,
): PageWarmup | null {
  const doc = target.document;
  const location = target.location;
  if (!doc || !location) {
    return null;
  }
  const warmed = new Set<string>();
  const tuned = (key: string, fallback: number): number =>
    target.PinkieTuning?.num ? target.PinkieTuning.num(key, fallback) : fallback;
  const connection = (): ConnectionInfo | null => {
    const nav = target.navigator;
    return nav?.connection ?? nav?.mozConnection ?? nav?.webkitConnection ?? null;
  };
  const scheduleIdle = (callback: () => void): void => {
    if (typeof target.requestIdleCallback === "function") {
      target.requestIdleCallback(callback, { timeout: 1800 });
    } else {
      (target.setTimeout ?? setTimeout)(callback, 420);
    }
  };

  const warmRoute = (href: string): void => {
    const route = routeFromWarmup(href, location.href, connection());
    if (
      !route ||
      warmed.has(route) ||
      warmed.size >= tuned("warmup.maxRoutes", WARMUP_MAX_ROUTES)
    ) {
      return;
    }
    warmed.add(route);
    const link = doc.createElement("link");
    link.rel = "prefetch";
    link.as = "document";
    link.href = route;
    (link as HTMLLinkElement & { fetchPriority?: string }).fetchPriority = "low";
    link.dataset.laolaoRouteWarmup = "1";
    doc.head.append(link);
  };

  const warmModeArt = (): void => {
    const motion = target.PinkieMotion;
    if (!motion?.modeAssets) {
      return;
    }
    // On Windows WebView2 each mode's 3 full-resolution PNGs decode to ~18 MB
    // RGBA in both renderer and GPU shared images (~90-180 MB for all 5 modes).
    // Local loopback loads any mode on switch in milliseconds, so warm only the
    // active mode here instead of eagerly decoding all 5 modes at startup.
    const isWindows =
      doc.documentElement?.dataset?.pinkiePlatform === "windows" ||
      typeof (target as { chrome?: { webview?: unknown } }).chrome?.webview !== "undefined";
    if (isWindows) {
      const active = doc.documentElement?.getAttribute?.("data-laolao-mode") || "chat";
      if ((MODE_ART_IDS as readonly string[]).includes(active)) {
        void motion.modeAssets(active);
      }
      return;
    }
    // PinkieMotion keeps a shared promise cache, so this is free when the mode
    // switcher already warmed these images. Decode only in an idle slice.
    for (const id of MODE_ART_IDS) {
      void motion.modeAssets(id);
    }
  };

  const warmLikelyRoutes = (): void => {
    const limit = tuned("warmup.idleRoutes", WARMUP_MAX_IDLE_ROUTES);
    if (limit <= 0) {
      return;
    }
    const links = [
      ...doc.querySelectorAll<HTMLAnchorElement>(
        "aside.sidebar a[href], .dashboard-header a[href]",
      ),
    ];
    let count = 0;
    for (const link of links) {
      const before = warmed.size;
      warmRoute(link.href);
      if (warmed.size > before) {
        count += 1;
        if (count >= limit) {
          break;
        }
      }
    }
  };

  const linkOf = (event: Event): HTMLAnchorElement | null =>
    event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
  const onPointerOver = (event: Event): void => {
    const link = linkOf(event);
    if (link) {
      warmRoute(link.href);
    }
  };
  doc.addEventListener("pointerover", onPointerOver, { capture: true, passive: true });
  doc.addEventListener("focusin", onPointerOver, true);

  const start = (): void =>
    scheduleIdle(() => {
      warmModeArt();
      warmLikelyRoutes();
    });
  const onModeChange = (): void => scheduleIdle(warmModeArt);
  target.addEventListener?.("laolao:splash-cleared", start, { once: true });
  target.addEventListener?.("laolao:modechange", onModeChange);
  // 进阶调节把预加载调大了：当场补着预备，不等下次启动。
  const onTuningChange = (event?: Event): void => {
    const keys = (event as CustomEvent<{ keys?: unknown }> | undefined)?.detail?.keys;
    if (Array.isArray(keys) && keys.some((key) => String(key).startsWith("warmup."))) {
      scheduleIdle(warmLikelyRoutes);
    }
  };
  target.addEventListener?.("pinkie:tuning-change", onTuningChange);
  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }

  return {
    warmRoute,
    warmedRoutes: warmed,
    dispose: () => {
      doc.removeEventListener("pointerover", onPointerOver, true);
      doc.removeEventListener("focusin", onPointerOver, true);
      target.removeEventListener?.("pinkie:tuning-change", onTuningChange);
    },
  };
}
