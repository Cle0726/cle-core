// Boot wiring for the usage capsule, mirroring the legacy
// `laolao-usage-stats.js` page script: single-init guard, header discovery,
// domWatch polling/observing, and the `__laolaoUsage` global.
import { createUsageCapsule } from "./usage-capsule.ts";

const INIT_FLAG = "__cleKkUsageStatsInitialized";
const USAGE_GLOBAL = "__laolaoUsage";
const SIDEBAR_GLOBAL = "__laolaoSidebar";

const WATCH_SELECTOR =
  ".dashboard-header, .chat-pane__header, #party-usage, .chat-send-btn, #jobs .job";

export interface UsageStatsRoot {
  document?: Document;
  fetch?: typeof fetch;
  ResizeObserver?: typeof ResizeObserver;
  requestAnimationFrame?: typeof requestAnimationFrame;
  cancelAnimationFrame?: typeof cancelAnimationFrame;
  addEventListener?: Window["addEventListener"];
  removeEventListener?: Window["removeEventListener"];
  Pinkie?: {
    domWatch?: {
      poll?: (cb: () => void, ms: number) => unknown;
      createObserver?: (cb: (records: MutationRecord[]) => void) => {
        watch?: (target: Node, opts?: MutationObserverInit) => unknown;
        disconnect?: () => void;
      } | null;
    };
  };
  [key: string]: unknown;
}

export interface UsageStatsBoot {
  refresh(): Promise<void>;
  render(): void;
  dispose(): void;
}

function findHeader(doc: Document): HTMLElement | null {
  return (
    doc.getElementById("party-usage") ||
    doc.querySelector<HTMLElement>(".dashboard-header") ||
    doc.querySelector<HTMLElement>(".chat-pane__header")
  );
}

// domWatch handles may be a stop function, a `{ stop() }` / `{ disconnect() }`
// object, or a plain interval id.
function stopHandle(handle: unknown): void {
  if (typeof handle === "function") {
    (handle as () => void)();
    return;
  }
  if (typeof handle === "number") {
    clearInterval(handle);
    return;
  }
  if (handle && typeof handle === "object") {
    const h = handle as { stop?: () => void; disconnect?: () => void };
    if (typeof h.stop === "function") {
      h.stop();
    } else if (typeof h.disconnect === "function") {
      h.disconnect();
    }
  }
}

function isWatchedNode(node: Node): boolean {
  if (node.nodeType !== 1) {
    return false;
  }
  const el = node as Element;
  return el.matches(WATCH_SELECTOR) || el.querySelector(WATCH_SELECTOR) !== null;
}

function touchesWatched(records: MutationRecord[]): boolean {
  for (const record of records) {
    if (record.type === "attributes") {
      if ((record.target as Element | null)?.matches?.(".chat-send-btn, #jobs .job")) {
        return true;
      }
      continue;
    }
    for (const node of record.addedNodes) {
      if (isWatchedNode(node)) {
        return true;
      }
    }
    for (const node of record.removedNodes) {
      if (isWatchedNode(node)) {
        return true;
      }
    }
  }
  return false;
}

export function startUsageStats(
  root: UsageStatsRoot = globalThis as unknown as UsageStatsRoot,
): UsageStatsBoot | null {
  const doc = root.document;
  if (!doc) {
    return null;
  }
  if (root[INIT_FLAG]) {
    doc.querySelectorAll(".laolao-usage").forEach((n, i) => {
      if (i > 0) {
        n.remove();
      }
    });
    return null;
  }
  root[INIT_FLAG] = true;

  const RO = root.ResizeObserver;
  const capsule = createUsageCapsule({
    doc,
    win: root as unknown as Window,
    fetch: root.fetch ? root.fetch.bind(root) : undefined,
    sidebar: {
      gwRequest: (m, p, t) => {
        const sb = root[SIDEBAR_GLOBAL] as
          | { gwRequest?: (m: string, p?: unknown, t?: number) => Promise<unknown> }
          | undefined;
        return sb?.gwRequest ? sb.gwRequest(m, p, t) : Promise.resolve(null);
      },
    },
    observeResize:
      typeof RO === "function"
        ? (el, cb) => {
            const ro = new RO(cb);
            ro.observe(el);
            return { disconnect: () => ro.disconnect() };
          }
        : undefined,
  });

  let disposed = false;
  let bootTimer: ReturnType<typeof setTimeout> | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let rafId: number | null = null;
  let rafIsTimeout = false;
  const handles: unknown[] = [];
  const cleanups: Array<() => void> = [];

  const ensureMounted = (): void => {
    const header = findHeader(doc);
    if (header) {
      capsule.mount(header);
    }
  };

  const render = (): void => {
    if (disposed) {
      return;
    }
    ensureMounted();
    capsule.render();
  };

  const refresh = async (): Promise<void> => {
    if (disposed) {
      return;
    }
    ensureMounted();
    await capsule.refresh();
    if (disposed) {
      return;
    }
    ensureMounted();
    capsule.render();
  };

  const api = {
    refresh,
    render,
    get view() {
      return capsule.view;
    },
    get chips() {
      return capsule.chips;
    },
    get link() {
      return capsule.link;
    },
  };
  root[USAGE_GLOBAL] = api;

  const onFrame = (): void => {
    rafId = null;
    render();
    capsule.syncLive();
  };
  const scheduleFrame = (): void => {
    if (rafId != null || disposed) {
      return;
    }
    if (typeof root.requestAnimationFrame === "function") {
      rafIsTimeout = false;
      rafId = root.requestAnimationFrame(onFrame);
    } else {
      rafIsTimeout = true;
      rafId = setTimeout(onFrame, 16) as unknown as number;
    }
  };

  const listen = (
    target: { addEventListener?: unknown; removeEventListener?: unknown },
    type: string,
    fn: EventListener,
    opts?: AddEventListenerOptions,
  ): void => {
    const t = target as EventTarget;
    if (typeof t.addEventListener !== "function") {
      return;
    }
    t.addEventListener(type, fn, opts);
    cleanups.push(() => t.removeEventListener?.(type, fn, opts));
  };

  const boot = (): void => {
    bootTimer = null;
    if (disposed) {
      return;
    }
    if (!doc.getElementById("party-usage") && !root[SIDEBAR_GLOBAL]) {
      bootTimer = setTimeout(boot, 500);
      return;
    }
    const domWatch = root.Pinkie?.domWatch;
    handles.push(domWatch?.poll?.(() => void refresh(), 15_000));
    handles.push(
      domWatch?.poll?.(() => {
        capsule.syncLive();
        capsule.updateRuntimeChip();
      }, 1000),
    );
    const observer = domWatch?.createObserver?.((records) => {
      if (touchesWatched(records)) {
        scheduleFrame();
      }
    });
    if (observer) {
      observer.watch?.(doc.documentElement, {
        childList: true,
        attributes: true,
        attributeFilter: ["class"],
      });
      handles.push(observer);
    }
    listen(doc, "visibilitychange", () => {
      if (!doc.hidden) {
        void refresh();
      }
    });
    listen(root, "laolao:sessions-changed", () => {
      if (debounceTimer != null) {
        clearTimeout(debounceTimer);
      }
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void refresh();
      }, 500);
    });
    listen(root, "resize", () => capsule.fit(), { passive: true });
    void refresh();
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    if (bootTimer != null) {
      clearTimeout(bootTimer);
      bootTimer = null;
    }
    if (debounceTimer != null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (rafId != null) {
      if (rafIsTimeout) {
        clearTimeout(rafId);
      } else {
        root.cancelAnimationFrame?.(rafId);
      }
      rafId = null;
    }
    for (const off of cleanups.splice(0)) {
      off();
    }
    for (const handle of handles.splice(0)) {
      stopHandle(handle);
    }
    capsule.dispose();
    if (root[USAGE_GLOBAL] === api) {
      delete root[USAGE_GLOBAL];
    }
    delete root[INIT_FLAG];
  };

  if (doc.readyState !== "loading") {
    boot();
  } else {
    listen(doc, "DOMContentLoaded", () => boot(), { once: true });
  }

  return { refresh, render, dispose };
}

export function installUsageStats(
  root: UsageStatsRoot = globalThis as unknown as UsageStatsRoot,
): UsageStatsBoot | null {
  return startUsageStats(root);
}
