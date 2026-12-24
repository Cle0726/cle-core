/**
 * Native RPC bridge, mode mapping, and app-preferences controller
 * (migrated from `native-rpc.js`).
 *
 * Covers the native <-> page request/reply bridge (`pinkieNative`), the
 * fixed agent/mode mappings, and `pinkie.prefs.get` / `pinkie.prefs.set`
 * caching. Browser-only shell actions are installed lazily after legacy defer
 * scripts have had the chance to claim the bridge.
 */
import { installNativeBridgePage, type NativeBridgePageTarget } from "./native-bridge-page.ts";

export interface NativeBridgeWindowLike {
  webkit?: {
    messageHandlers?: {
      pinkieNative?: { postMessage: (message: unknown) => void };
    };
  };
  pywebview?: {
    api?: {
      pinkieNative?: (message: unknown) => unknown;
    };
  };
}

export interface NativeRpcWindowLike extends NativeBridgeWindowLike {
  location: { href: string; assign: (url: string) => void };
  localStorage?: { setItem: (key: string, value: string) => void };
}

export interface NativeRpcPrefs {
  notify?: { done?: boolean; waiting?: boolean };
  menubar?: boolean;
  hotkey?: string | null;
  defaultStyle?: string;
  [key: string]: unknown;
}

export interface NativeRpcDeps {
  win: NativeRpcWindowLike;
  request: (method: string, params?: Record<string, unknown>, timeout?: number) => Promise<unknown>;
  now?: () => number;
  setTimeout?: (handler: () => void, timeoutMs: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (timer: ReturnType<typeof setTimeout>) => void;
  getSidebarMode?: () => string | undefined;
  navigateSession?: (key: string) => void;
  ensureMetreUnlocked?: () => Promise<boolean>;
  onPrefsChange?: (prefs: NativeRpcPrefs) => void;
}

export interface NativeRpcController {
  pinkieNative: (message: Record<string, unknown>, timeout?: number) => Promise<unknown>;
  handleReply: (reqId: string, payload: unknown) => void;
  request: (method: string, params?: Record<string, unknown>, timeout?: number) => Promise<unknown>;
  loadPrefs: (force?: boolean) => Promise<NativeRpcPrefs>;
  /** Replays successful server preferences to page listeners, never fallback defaults. */
  hydratePrefs: (isCurrent: () => boolean) => Promise<void>;
  savePrefs: (patch: Record<string, unknown>) => Promise<NativeRpcPrefs>;
  openSession: (key: string, isCurrent?: () => boolean) => void;
  currentMode: () => string;
  dispose: () => void;
}

export const MODE_AGENT: Record<string, string> = {
  chat: "main",
  project: "project",
  thinking: "thinking",
  learning: "learning",
  unrestricted: "unrestricted",
  metre: "metre",
};

export const AGENT_MODE: Record<string, string> = Object.fromEntries(
  Object.entries(MODE_AGENT).map(([mode, agent]) => [agent, mode]),
);

export const MODE_LABEL: Record<string, string> = {
  chat: "唠嗑",
  project: "项目",
  thinking: "想法",
  learning: "学习",
  unrestricted: "无限制",
  metre: "Metre",
};

const DEFAULT_PREFS: NativeRpcPrefs = {
  notify: { done: true, waiting: true },
  menubar: true,
  hotkey: null,
  defaultStyle: "default",
};

export function agentOf(key: string | null | undefined): string {
  return /^agent:([^:]+):/.exec(String(key || ""))?.[1] || "";
}

export function modeOf(key: string | null | undefined): string {
  return AGENT_MODE[agentOf(key)] || "";
}

export function currentKeyOf(url: string): string {
  try {
    return new URL(url).searchParams.get("session") || "";
  } catch {
    return "";
  }
}

export function hasNative(win: NativeBridgeWindowLike): boolean {
  return Boolean(win.webkit?.messageHandlers?.pinkieNative || win.pywebview?.api?.pinkieNative);
}

type TimerHandle = ReturnType<typeof setTimeout>;

// A replaced controller can start within the same clock tick. Request ids
// remain opaque to the shell, but must never collide with an old callback.
let requestSequence = 0;
const disposedError = () => new Error("原生连接已关闭");

export function createNativeRpc(deps: NativeRpcDeps): NativeRpcController {
  const pending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (reason: Error) => void }
  >();
  const timers = new Map<string, TimerHandle>();
  const windowsPending = new Set<(reason: Error) => void>();
  let disposed = false;
  const now = deps.now ?? Date.now;
  const scheduleTimeout: (handler: () => void, timeoutMs: number) => TimerHandle =
    deps.setTimeout ?? (setTimeout as (handler: () => void, timeoutMs: number) => TimerHandle);
  const cancelTimeout: (timer: TimerHandle) => void =
    deps.clearTimeout ?? (clearTimeout as (timer: TimerHandle) => void);
  let prefs: NativeRpcPrefs | null = null;
  let prefsAt = 0;
  let prefsWriteRevision = 0;
  let announcedPrefs: string | undefined;
  const page =
    typeof window !== "undefined" && deps.win === window
      ? (window as NativeBridgePageTarget)
      : undefined;
  let disposePage: (() => void) | undefined;

  function pinkieNativeImpl(message: Record<string, unknown>, timeout = 120_000): Promise<unknown> {
    if (disposed) {
      return Promise.reject(disposedError());
    }
    const mac = deps.win.webkit?.messageHandlers?.pinkieNative;
    if (mac) {
      requestSequence += 1;
      // Both owners can have requests pending during the defer handoff.
      // The shell echoes this opaque string; reserve a native-only suffix.
      const reqId = `n${requestSequence}-${now().toString(36)}-core`;
      return new Promise((resolve, reject) => {
        const timer = scheduleTimeout(() => {
          pending.delete(reqId);
          timers.delete(reqId);
          reject(new Error("原生端没有回应"));
        }, timeout);
        timers.set(reqId, timer);
        pending.set(reqId, {
          resolve: (value) => {
            cancelTimeout(timer);
            timers.delete(reqId);
            resolve(value);
          },
          reject,
        });
        try {
          // Not window.postMessage: this is the WKWebView script message handler bridge
          // (a single-argument native callback), which has no targetOrigin parameter.
          // oxlint-disable-next-line unicorn/require-post-message-target-origin
          mac.postMessage({ ...message, reqId });
        } catch (error) {
          cancelTimeout(timer);
          pending.delete(reqId);
          timers.delete(reqId);
          reject(error);
        }
      });
    }
    const pywebviewFn = deps.win.pywebview?.api?.pinkieNative;
    if (typeof pywebviewFn === "function") {
      return new Promise((resolve, reject) => {
        windowsPending.add(reject);
        try {
          Promise.resolve(pywebviewFn(message)).then(
            (value) => {
              if (windowsPending.delete(reject)) {
                resolve(value || { ok: true });
              }
            },
            (error: unknown) => {
              if (windowsPending.delete(reject)) {
                reject(error);
              }
            },
          );
        } catch (error) {
          windowsPending.delete(reject);
          reject(error);
        }
      });
    }
    return Promise.reject(new Error("这个功能要在碧琪 App 里用"));
  }

  function handleReply(reqId: string, payload: unknown): void {
    const done = pending.get(reqId);
    if (!done) {
      return;
    }
    pending.delete(reqId);
    done.resolve(payload);
  }

  function request(
    method: string,
    params: Record<string, unknown> = {},
    timeout = 15_000,
  ): Promise<unknown> {
    return disposed ? Promise.reject(disposedError()) : deps.request(method, params, timeout);
  }

  async function readPrefs(
    isCurrent: () => boolean = () => true,
    accept: (value: NativeRpcPrefs) => boolean = () => true,
  ): Promise<NativeRpcPrefs | null> {
    const revision = prefsWriteRevision;
    try {
      const value = (await request("pinkie.prefs.get", {})) as
        | (NativeRpcPrefs & { ok?: boolean })
        | null
        | undefined;
      if (
        disposed ||
        !isCurrent() ||
        revision !== prefsWriteRevision ||
        !value ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        value.ok === false ||
        !accept(value)
      ) {
        return null;
      }
      prefs = value;
      prefsAt = now();
      return prefs;
    } catch {
      // Disconnected reads must not paint fallback defaults as server preferences.
      return null;
    }
  }

  async function loadPrefs(force = false): Promise<NativeRpcPrefs> {
    if (!force && prefs && now() - prefsAt < 60_000) {
      return prefs;
    }
    return (await readPrefs()) ?? prefs ?? DEFAULT_PREFS;
  }

  async function hydratePrefs(isCurrent: () => boolean): Promise<void> {
    if (!deps.onPrefsChange || !isCurrent()) {
      return;
    }
    const revision = prefsWriteRevision;
    // The settings UI uses fallback values for missing fields. Only publish and cache
    // a hydration snapshot when the gateway actually returned the style and both switches.
    const value = await readPrefs(
      isCurrent,
      (snapshot) =>
        typeof snapshot.defaultStyle === "string" &&
        snapshot.defaultStyle.trim().length > 0 &&
        typeof snapshot.notify?.done === "boolean" &&
        typeof snapshot.notify.waiting === "boolean",
    );
    if (!value || disposed || !isCurrent() || revision !== prefsWriteRevision) {
      return;
    }
    const signature = JSON.stringify(value);
    if (signature !== announcedPrefs) {
      announcedPrefs = signature;
      deps.onPrefsChange(value);
    }
  }

  async function savePrefs(patch: Record<string, unknown>): Promise<NativeRpcPrefs> {
    prefsWriteRevision += 1;
    const value = (await request("pinkie.prefs.set", patch)) as
      | (NativeRpcPrefs & { ok?: boolean; error?: string })
      | null
      | undefined;
    if (disposed) {
      throw disposedError();
    }
    if (value?.ok === false) {
      throw new Error(value.error || "没保存上");
    }
    prefsWriteRevision += 1;
    prefs = (value ?? {}) as NativeRpcPrefs;
    announcedPrefs = JSON.stringify(prefs);
    prefsAt = now();
    deps.onPrefsChange?.(prefs);
    return prefs;
  }

  function currentMode(): string {
    return deps.getSidebarMode?.() || modeOf(currentKeyOf(deps.win.location.href)) || "chat";
  }

  function openSession(key: string, isCurrent: () => boolean = () => true): void {
    if (!key || disposed || !isCurrent()) {
      return;
    }
    const mode = modeOf(key);
    const go = (): void => {
      if (disposed || !isCurrent()) {
        return;
      }
      if (mode && mode !== currentMode()) {
        // Another mode: hand the key to the mode switcher's own restore path.
        try {
          deps.win.localStorage?.setItem(`laolao:last-session:${mode}`, key);
          deps.win.localStorage?.setItem("laolao:active-mode", mode);
        } catch {
          // Storage can be unavailable (private mode, quota); navigation below still works.
        }
        const next = new URL(deps.win.location.href);
        next.searchParams.set("session", key);
        next.searchParams.set("laolao-switch", "1");
        deps.win.location.assign(next.href);
        return;
      }
      if (deps.navigateSession) {
        deps.navigateSession(key);
      } else {
        page?.["__laolaoSidebar"]?.navigateSession?.(key);
      }
    };
    if (mode === "metre") {
      const unlock =
        deps.ensureMetreUnlocked?.() ?? page?.["__pinkieMetreLock"]?.ensureUnlocked?.();
      if (unlock) {
        void unlock.then(
          (ok) => {
            if (ok) {
              go();
            }
          },
          () => {},
        );
        return;
      }
    }
    go();
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    disposePage?.();
    for (const entry of pending.values()) {
      entry.reject(disposedError());
    }
    pending.clear();
    for (const reject of windowsPending) {
      reject(disposedError());
    }
    windowsPending.clear();
    for (const timer of timers.values()) {
      cancelTimeout(timer);
    }
    timers.clear();
  }

  const controller: NativeRpcController = {
    pinkieNative: pinkieNativeImpl,
    handleReply,
    request,
    loadPrefs,
    hydratePrefs,
    savePrefs,
    openSession,
    currentMode,
    dispose,
  };
  if (page) {
    disposePage = installNativeBridgePage({
      win: page,
      controller,
      now,
      currentKey: () => currentKeyOf(page.location.href),
      agentOf,
      modeAgents: MODE_AGENT,
      modeLabels: MODE_LABEL,
      hasNative: () => hasNative(deps.win),
    });
  }
  return controller;
}
