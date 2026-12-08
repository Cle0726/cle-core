/**
 * Publishes the `window.__laolaoSidebar` handle that the desktop shell
 * (windows_bridge.py -> navigateSession) and the migrated boot modules
 * (metre-allow, metre-library, composer-bang -> gwRequest) read.
 *
 * The legacy injection (laolao-sidebar.js) publishes the same global. While it
 * is still present we must not replace it, otherwise two owners would race on
 * one handle (no double run). We only publish when the slot is empty or holds
 * a handle we published ourselves, and on teardown we only remove our own.
 */

export const SIDEBAR_PUBLISH_KEY = "__laolaoSidebar";

export type SidebarGwRequest = (
  method: string,
  params?: unknown,
  timeoutMs?: number,
) => Promise<unknown>;

export interface SidebarPublishSource {
  /** Current gateway request fn, or null while disconnected. Read at call time. */
  getRequest: () => ((method: string, params?: unknown) => Promise<unknown>) | null;
  navigateSession: (key: string) => void;
  /** Current connection state, read at call time. */
  isConnected: () => boolean;
}

export interface SidebarHandle {
  gwRequest: SidebarGwRequest;
  navigateSession: (key: string) => void;
  readonly connected: boolean;
}

export const NO_GATEWAY_MESSAGE = "还没连上网关";

type PublishTarget = Record<string, unknown>;

const owned = new WeakSet<object>();

/**
 * Publishes the handle. Returns a dispose fn, or null when another owner
 * (the legacy injection) already holds the slot.
 */
export function publishSidebarHandle(
  source: SidebarPublishSource,
  target: PublishTarget = globalThis as unknown as PublishTarget,
): (() => void) | null {
  const existing = target[SIDEBAR_PUBLISH_KEY];
  if (existing && typeof existing === "object" && !owned.has(existing)) {
    return null;
  }
  const handle: SidebarHandle = {
    gwRequest: async (method, params) => {
      const request = source.getRequest();
      if (!request) {
        throw new Error(NO_GATEWAY_MESSAGE);
      }
      return request(method, params);
    },
    navigateSession: (key) => {
      if (typeof key === "string" && key.trim()) {
        source.navigateSession(key);
      }
    },
    get connected() {
      return source.isConnected();
    },
  };
  owned.add(handle);
  target[SIDEBAR_PUBLISH_KEY] = handle;
  return () => {
    if (target[SIDEBAR_PUBLISH_KEY] === handle) {
      delete target[SIDEBAR_PUBLISH_KEY];
    }
  };
}
