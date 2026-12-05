/**
 * K6-15a: native controller for the desktop-app install/uninstall/update card.
 *
 * Ported behavior from super-pinkie `laolao-desktop-apps.js` without DOM
 * mutation, CSS injection, MutationObservers, `window.__*` globals or automatic
 * clicks. Every I/O boundary (gateway RPC, native bridge, host availability,
 * toast, clock) is injected. The host renders the returned descriptors into
 * the artifact viewer and settings panel.
 *
 * Coexistence: this module only *reads* the legacy bridges; it never installs
 * or overwrites `window.Pinkie.enginesSync` (K6 uses the shared barrel).
 */
import {
  appNameForArtifact,
  appRowNote,
  type DesktopAppArtifact,
  type DesktopAppRecord,
} from "./desktop-apps-name.ts";

export type DesktopAppsRequest = (
  method: string,
  params?: unknown,
  timeout?: number,
) => Promise<unknown>;

export interface DesktopAppsNativeMessage {
  type: "installApp" | "uninstallApp" | "openApp";
  appId: string;
}

export type DesktopAppsNative = (
  message: DesktopAppsNativeMessage,
  timeout?: number,
) => Promise<unknown>;

export interface DesktopAppsOptions {
  request: DesktopAppsRequest;
  native: DesktopAppsNative;
  isNativeHost: () => boolean;
  toast: (text: string) => void;
  now?: () => number;
}

export interface DesktopAppsActionInfo {
  canInstall: boolean;
  installed: boolean;
}

export interface DesktopAppsSettingsRow {
  app: DesktopAppRecord;
  name: string;
  note: string;
  hasUpdate: boolean;
  actions: ("open" | "uninstall" | "update")[];
}

export interface DesktopAppsSettingsView {
  loading: boolean;
  error: string | null;
  empty: string | null;
  rows: DesktopAppsSettingsRow[];
}

interface RpcResult {
  ok?: boolean;
  error?: string | Error;
  [key: string]: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (isRecord(error) && typeof error.message === "string") {
    return error.message;
  }
  return "不知道为什么";
}

function asRpcResult(value: unknown): RpcResult {
  return isRecord(value) ? (value as RpcResult) : {};
}

export function createDesktopAppsController(options: DesktopAppsOptions): DesktopAppsController {
  const request = async (method: string, params: unknown, timeout?: number): Promise<RpcResult> => {
    const value = asRpcResult(await options.request(method, params, timeout));
    if (value.ok === false) {
      throw new Error(typeof value.error === "string" ? value.error : "没有成功");
    }
    return value;
  };
  const native = async (message: DesktopAppsNativeMessage): Promise<RpcResult> => {
    const value = asRpcResult(await options.native(message, 30_000));
    if (value.ok === false) {
      throw new Error(typeof value.error === "string" ? value.error : "没有成功");
    }
    return value;
  };
  const supported = () => options.isNativeHost();

  return {
    async install(
      item: DesktopAppArtifact,
      name: string,
      network: readonly string[],
      files: boolean,
    ): Promise<boolean> {
      if (!supported()) {
        return false;
      }
      const id = String((item as { id?: unknown }).id ?? "");
      try {
        const { app } = await request("pinkie.apps.install", {
          id,
          name: name.trim() || appNameForArtifact(item),
          network: [...network],
          files,
        });
        const appId = String((app as { id?: unknown } | undefined)?.id ?? "");
        try {
          await native({ type: "installApp", appId });
        } catch (error) {
          await options.request("pinkie.apps.remove", { id: appId }).catch(() => ({}));
          throw error;
        }
        options.toast(`「${(app as { name?: unknown } | undefined)?.name ?? name}」装好了`);
        return true;
      } catch (error) {
        options.toast("没装上：" + errorMessage(error));
        return false;
      }
    },

    async uninstall(app: { id: string; name: string }): Promise<boolean> {
      if (!supported()) {
        return false;
      }
      try {
        await native({ type: "uninstallApp", appId: app.id });
        await request("pinkie.apps.remove", { id: app.id });
        options.toast(`「${app.name}」卸载了，图标也删了`);
        return true;
      } catch (error) {
        options.toast("没卸载干净：" + errorMessage(error));
        return false;
      }
    },

    async update(app: { id: string; name: string }): Promise<boolean> {
      if (!supported()) {
        return false;
      }
      try {
        const result = await request("pinkie.apps.update", { id: app.id });
        await native({ type: "installApp", appId: app.id });
        const updated = (result.app as { version?: unknown } | undefined)?.version;
        const origins = Array.isArray(result.newOrigins) ? result.newOrigins.length : 0;
        const extra = origins
          ? `；新版本还想连 ${origins} 个地址，没给，要给的话重新「装到桌面」再勾`
          : "";
        options.toast(`「${app.name}」更新到第 ${String(updated ?? "")} 版了${extra}`);
        await this.listApps();
        return true;
      } catch (error) {
        options.toast("没更新成：" + errorMessage(error));
        return false;
      }
    },

    async listApps(): Promise<DesktopAppsSettingsView> {
      if (!supported()) {
        return { loading: false, error: null, empty: null, rows: [] };
      }
      try {
        const result = await request("pinkie.apps.list", {});
        const apps = Array.isArray(result.apps) ? (result.apps as DesktopAppRecord[]) : [];
        if (!apps.length) {
          return {
            loading: false,
            error: null,
            empty: "还没有。在作品预览里点「装到桌面」，网页作品就能变成单独的应用。",
            rows: [],
          };
        }
        const rows = apps.map((app) => {
          const version = Number(app.version ?? 0);
          const latest = Number(app.latest ?? 0);
          return {
            app,
            name: String(app.name ?? "作品"),
            note: appRowNote(app),
            hasUpdate: latest > version,
            actions: (latest > version
              ? ["update", "open", "uninstall"]
              : ["open", "uninstall"]) as ("open" | "uninstall" | "update")[],
          };
        });
        return { loading: false, error: null, empty: null, rows };
      } catch (error) {
        return { loading: false, error: "读不到：" + errorMessage(error), empty: null, rows: [] };
      }
    },

    async artifactViewerAction(item: DesktopAppArtifact): Promise<DesktopAppsActionInfo> {
      const kind = (item as { kind?: unknown }).kind;
      if (!supported() || kind !== "html") {
        return { canInstall: false, installed: false };
      }
      try {
        const result = await request("pinkie.apps.forArtifact", {
          id: (item as { id?: unknown }).id,
        });
        return { canInstall: true, installed: Boolean(result.app) };
      } catch {
        return { canInstall: true, installed: false };
      }
    },
  };
}

export interface DesktopAppsController {
  install(
    item: DesktopAppArtifact,
    name: string,
    network: readonly string[],
    files: boolean,
  ): Promise<boolean>;
  uninstall(app: { id: string; name: string }): Promise<boolean>;
  update(app: { id: string; name: string }): Promise<boolean>;
  listApps(): Promise<DesktopAppsSettingsView>;
  artifactViewerAction(item: DesktopAppArtifact): Promise<DesktopAppsActionInfo>;
}
