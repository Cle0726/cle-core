/**
 * Publishes the `window.__laolaoSidebar` handle that the desktop shell
 * (windows_bridge.py / LauncherWebBridge.swift -> navigateSession, from a
 * system notification click) and the migrated boot modules (metre-allow,
 * metre-library, composer-bang -> gwRequest) read.
 *
 * The legacy injection (laolao-sidebar.js) publishes the same global. While it
 * is still present we must not replace it, otherwise two owners would race on
 * one handle (no double run). We only publish when the slot is empty or holds
 * a handle we published ourselves, and on teardown we only remove our own.
 *
 * Once the legacy injection is gone this handle stands alone, so it keeps the
 * legacy contract the readers depend on:
 * - navigateSession refuses keys owned by another mode (and unscoped keys),
 *   and a locked Metre session asks the Metre lock to unlock instead of
 *   opening (laolao-sidebar.js navigateSession);
 * - gwRequest honours its third `timeoutMs` argument (default 12 s) and
 *   rejects with "gateway timeout", because the native gateway client has no
 *   per-request timeout of its own.
 */
import {
  SIDEBAR_MODES,
  sidebarModeForSessionKey,
  type SidebarProjectState,
} from "../sidebar-state/state.ts";
import type { SkinMode } from "../skin/skin-catalog.ts";

export const SIDEBAR_PUBLISH_KEY = "__laolaoSidebar";
/** Global published by the Metre lock (legacy and native alike). */
export const METRE_LOCK_KEY = "__pinkieMetreLock";

export const GATEWAY_TIMEOUT_MS = 12_000;
export const GATEWAY_TIMEOUT_MESSAGE = "gateway timeout";
export const NO_GATEWAY_MESSAGE = "还没连上网关";

export type SidebarGwRequest = (
  method: string,
  params?: unknown,
  timeoutMs?: number,
) => Promise<unknown>;

export type SidebarSessionMenuOptions = {
  detachable?: boolean;
  children?: number;
  isChild?: boolean;
};
export type SidebarChildSessionOptions = {
  forkAt?: string;
  fromMessage?: boolean;
  returnFocus?: HTMLElement;
};

export interface SidebarPublishSource {
  /** Current gateway request fn, or null while disconnected. Read at call time. */
  getRequest: () => ((method: string, params?: unknown) => Promise<unknown>) | null;
  navigateSession: (key: string) => void;
  /** Current connection state, read at call time. */
  isConnected: () => boolean;
  /** Mode the page is showing now, read at call time (see resolveCurrentSidebarMode). */
  currentMode: () => SkinMode;
  getState?: () => SidebarProjectState;
  createSession?: (options: { quiet?: boolean; stay?: boolean }) => Promise<string | null>;
  toast?: (message: string) => void;
  sessionMenu?: (
    anchor: EventTarget | null,
    key: string,
    title: string,
    archived: boolean,
    options: SidebarSessionMenuOptions,
  ) => void;
  openChildSessionDialog?: (
    key: string,
    title: string,
    options: SidebarChildSessionOptions,
  ) => void;
}

export interface SidebarHandle {
  gwRequest: SidebarGwRequest;
  navigateSession: (key: string) => void;
  readonly connected: boolean;
  readonly mode: SkinMode;
  readonly state?: SidebarProjectState;
  createSession?: (options?: { quiet?: boolean; stay?: boolean }) => Promise<string | null>;
  toast?: (message: string) => void;
  sessionMenu?: (
    anchor: EventTarget | null,
    key: string,
    title: string,
    archived?: boolean,
    options?: SidebarSessionMenuOptions,
  ) => void;
  openChildSessionDialog?: (
    key: string,
    title: string,
    options?: SidebarChildSessionOptions,
  ) => void;
}

interface MetreLockLike {
  isKnownLocked?: () => boolean;
  ensureUnlocked?: () => unknown;
}

export interface CurrentModeInputs {
  /** `data-laolao-mode` on the document element. */
  presented: string | null | undefined;
  /** Session key the page is routed to. */
  pageSessionKey: string | null | undefined;
  /** `laolao:active-mode` from storage. */
  stored: string | null | undefined;
}

function asMode(value: string | null | undefined): SkinMode | null {
  return SIDEBAR_MODES.includes(value as SkinMode) ? (value as SkinMode) : null;
}

/**
 * Same precedence as the legacy `currentModeId()`: the presented mode, then
 * the mode owning the routed session, then the stored active mode, then chat.
 */
export function resolveCurrentSidebarMode(inputs: CurrentModeInputs): SkinMode {
  return (
    asMode(inputs.presented) ??
    sidebarModeForSessionKey(inputs.pageSessionKey) ??
    asMode(inputs.stored) ??
    "chat"
  );
}

type PublishTarget = Record<string, unknown>;

const owned = new WeakSet<object>();

export function isForeignSidebarMenu(target: PublishTarget): boolean {
  const value = target[SIDEBAR_PUBLISH_KEY];
  return Boolean(
    value &&
    typeof value === "object" &&
    !owned.has(value) &&
    typeof (value as Partial<SidebarHandle>).sessionMenu === "function",
  );
}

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
    gwRequest: async (method, params, timeoutMs = GATEWAY_TIMEOUT_MS) => {
      const request = source.getRequest();
      if (!request) {
        throw new Error(NO_GATEWAY_MESSAGE);
      }
      const pending = request(method, params);
      let timer: ReturnType<typeof globalThis.setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = globalThis.setTimeout(() => reject(new Error(GATEWAY_TIMEOUT_MESSAGE)), timeoutMs);
      });
      try {
        return await Promise.race([pending, timeout]);
      } finally {
        globalThis.clearTimeout(timer);
      }
    },
    navigateSession: (key) => {
      if (typeof key !== "string" || !key.trim()) {
        return;
      }
      const mode = sidebarModeForSessionKey(key);
      if (mode !== source.currentMode()) {
        return;
      }
      if (mode === "metre") {
        const lock = target[METRE_LOCK_KEY] as MetreLockLike | null | undefined;
        if (lock?.isKnownLocked?.()) {
          void Promise.resolve(lock.ensureUnlocked?.()).catch(() => undefined);
          return;
        }
      }
      source.navigateSession(key);
    },
    get mode() {
      return source.currentMode();
    },
    get state() {
      return source.getState?.();
    },
    ...(source.createSession
      ? {
          createSession: (options = {}) =>
            target[SIDEBAR_PUBLISH_KEY] === handle
              ? source.createSession!(options)
              : Promise.resolve(null),
        }
      : {}),
    ...(source.toast
      ? {
          toast: (message: string) => {
            if (target[SIDEBAR_PUBLISH_KEY] === handle) {
              source.toast?.(message);
            }
          },
        }
      : {}),
    ...(source.sessionMenu
      ? {
          sessionMenu: (
            anchor: EventTarget | null,
            key: string,
            title: string,
            archived = false,
            options: SidebarSessionMenuOptions = {},
          ) => {
            if (target[SIDEBAR_PUBLISH_KEY] === handle) {
              source.sessionMenu?.(anchor, key, title, archived, options);
            }
          },
        }
      : {}),
    ...(source.openChildSessionDialog
      ? {
          openChildSessionDialog: (
            key: string,
            title: string,
            options: SidebarChildSessionOptions = {},
          ) => {
            if (target[SIDEBAR_PUBLISH_KEY] === handle) {
              source.openChildSessionDialog?.(key, title, options);
            }
          },
        }
      : {}),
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
