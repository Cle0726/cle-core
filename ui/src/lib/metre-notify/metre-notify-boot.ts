/**
 * K6 原生启动：替代 laolao-metre-notify.js 的挂载逻辑，复用 `createMetreNotify`。
 * 只发布 `window.Pinkie.metreNotify`（与旧脚本同一命名空间），不新增任何 `window.__*` 属性；
 * 模块加载零副作用，必须显式调用 `installMetreNotify()` 才会挂监听器。
 */

import {
  createMetreNotify,
  type MetreNotifyApi,
  type MetreNotifyDeps,
  type MetreNotifyDesktop,
  type MetreNotifyLocation,
  type MetreNotifyPywebviewBridge,
  type MetreNotifyWebkitBridge,
} from "./metre-notify.ts";

/** 对外公开的 API：与旧脚本 `NS.metreNotify = Object.freeze({ settle, plan })` 一致。 */
export type MetreNotifyPublicApi = Readonly<Pick<MetreNotifyApi, "settle" | "plan">>;

export type MetreNotifyBootHandle = {
  readonly api: MetreNotifyApi;
  readonly publicApi: MetreNotifyPublicApi;
  dispose: () => void;
};

export interface InstallMetreNotifyOptions {
  win?: Window & Record<string, unknown>;
  doc?: Document;
  now?: () => number;
  location?: MetreNotifyLocation;
}

type SidebarBridge = { gwRequest?: (method: string, params?: unknown) => Promise<unknown> };

/**
 * 安装 Metre 做完提醒。旧脚本已装（`window.Pinkie.metreNotify` 已存在）时保持惰性、返回 null，
 * 不覆盖旧实例；没有 window / document 时也返回 null。
 */
export function installMetreNotify(
  options: InstallMetreNotifyOptions = {},
): MetreNotifyBootHandle | null {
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

  const existingPinkie =
    win.Pinkie && typeof win.Pinkie === "object" ? (win.Pinkie as Record<string, unknown>) : null;
  // 与 laolao-metre-notify.js 的 `if (NS.metreNotify) return;` 对齐：已装就不再装。
  if (existingPinkie && existingPinkie.metreNotify) {
    return null;
  }
  const ns = existingPinkie ?? ((win.Pinkie = {}) as Record<string, unknown>);

  // 桥接对象都走动态读取：侧栏 / run-notify / 桌面桥晚于本模块加载时也能用上。
  const deps: MetreNotifyDeps = {
    doc,
    win,
    ...(options.location !== undefined ? { location: options.location } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
    gwRequest: (method: string, params?: unknown): Promise<unknown> => {
      const sidebar = win["__laolaoSidebar"] as SidebarBridge | undefined;
      if (typeof sidebar?.gwRequest !== "function") {
        return Promise.reject(new Error("gwRequest unavailable"));
      }
      return sidebar.gwRequest(method, params);
    },
    get runNotify(): unknown {
      return win["__pinkieRunNotify"];
    },
    get desktop(): MetreNotifyDesktop {
      return {
        webkit: win.webkit as MetreNotifyWebkitBridge | undefined,
        pywebview: win.pywebview as MetreNotifyPywebviewBridge | undefined,
      };
    },
  };

  const api = createMetreNotify(deps);
  api.attach();

  const publicApi: MetreNotifyPublicApi = Object.freeze({
    settle: api.settle,
    plan: api.plan,
  });
  ns.metreNotify = publicApi;

  return {
    api,
    publicApi,
    dispose() {
      api.detach();
      if (ns.metreNotify === publicApi) {
        delete ns.metreNotify;
      }
    },
  };
}
