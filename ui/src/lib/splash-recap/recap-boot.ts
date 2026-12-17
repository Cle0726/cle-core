/**
 * 月度回顾的原生启动入口（K6，替代 laolao-recap.js）。
 *
 * 复用 ./recap.ts 的 createRecapController，只负责把宿主窗口上的能力接进去：
 * 网关调用走 __laolaoSidebar.gwRequest，偏好存 localStorage，重绘节奏优先用
 * Pinkie.domWatch.poll，设置弹层挂载跟随 pinkie:settings-ready 事件。
 *
 * 本模块加载时不做任何事，也不在 window 上新增任何全局属性；
 * 同一窗口重复调用 installRecap() 只会返回 null。
 */

import {
  createRecapController,
  type PrefsStore,
  type RecapController,
  type RecapPrefs,
  type RpcClient,
} from "./recap.ts";

export const RECAP_PREFS_KEY = "pinkie.recap.prefs";

export interface InstallRecapOptions {
  win?: Window & Record<string, unknown>;
  doc?: Document;
  pollIntervalMs?: number;
  now?: () => Date;
}

export type RecapBootHandle = { readonly controller: RecapController; dispose: () => void };

type GwRequest = (method: string, params?: unknown, timeoutMs?: number) => Promise<unknown>;

type DomWatchPoll = (fn: () => void, ms: number) => { stop?: () => void } | undefined;

const installedWindows = new WeakMap<Window, RecapBootHandle>();

export function installRecap(options: InstallRecapOptions = {}): RecapBootHandle | null {
  const win =
    options.win ??
    (typeof window !== "undefined"
      ? (window as unknown as Window & Record<string, unknown>)
      : undefined);
  if (!win) {
    return null;
  }
  const doc = options.doc ?? win.document;
  if (!doc) {
    return null;
  }
  if (installedWindows.has(win)) {
    return null;
  }

  const rpc: RpcClient = {
    call<TResult = unknown>(
      method: string,
      params?: unknown,
      timeoutMs = 15_000,
    ): Promise<TResult> {
      const sidebar = win["__laolaoSidebar"] as { gwRequest?: GwRequest } | undefined;
      const gwRequest = sidebar?.gwRequest;
      if (!sidebar || typeof gwRequest !== "function") {
        return Promise.reject(new Error("网关未连接"));
      }
      return gwRequest.call(sidebar, method, params, timeoutMs) as Promise<TResult>;
    },
  };

  const store: PrefsStore = {
    get(): RecapPrefs {
      try {
        const raw = win.localStorage.getItem(RECAP_PREFS_KEY);
        if (!raw) {
          return {};
        }
        const parsed: unknown = JSON.parse(raw);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as RecapPrefs)
          : {};
      } catch {
        return {};
      }
    },
    patch(patch: Partial<RecapPrefs>): void {
      try {
        win.localStorage.setItem(RECAP_PREFS_KEY, JSON.stringify({ ...store.get(), ...patch }));
      } catch {
        // 存储不可用时静默忽略，与 laolao-recap.js 行为一致。
      }
    },
  };

  const schedulePoll = (callback: () => void, intervalMs: number): (() => void) => {
    const pinkie = win.Pinkie as { domWatch?: { poll?: DomWatchPoll } } | undefined;
    const domWatch = pinkie?.domWatch;
    if (domWatch && typeof domWatch.poll === "function") {
      const handle = domWatch.poll(callback, intervalMs);
      return () => {
        handle?.stop?.();
      };
    }
    const id = win.setInterval(callback, intervalMs);
    return () => {
      win.clearInterval(id);
    };
  };

  const onSettingsReady = (handler: (target: Element | null) => void): (() => void) => {
    const listener = (event: Event): void => {
      const detail = (event as CustomEvent<Element | null>).detail ?? null;
      handler(detail instanceof Element ? detail : null);
    };
    win.addEventListener("pinkie:settings-ready", listener);
    return () => {
      win.removeEventListener("pinkie:settings-ready", listener);
    };
  };

  const controller = createRecapController({
    document: doc,
    rpc,
    store,
    schedulePoll,
    onSettingsReady,
    isRpcReady: () => {
      const sidebar = win["__laolaoSidebar"] as { gwRequest?: GwRequest } | undefined;
      return typeof sidebar?.gwRequest === "function";
    },
    ...(options.pollIntervalMs !== undefined ? { pollIntervalMs: options.pollIntervalMs } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
  });

  const handle: RecapBootHandle = {
    controller,
    dispose(): void {
      controller.dispose();
      if (installedWindows.get(win) === handle) {
        installedWindows.delete(win);
      }
    },
  };
  installedWindows.set(win, handle);
  return handle;
}
