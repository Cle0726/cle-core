// K6-15a: native desktop-apps controller tests (coexistence-safe, zero DOM).
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDesktopAppsController,
  type DesktopAppsController,
  type DesktopAppsNativeMessage,
  type DesktopAppsOptions,
} from "./desktop-apps-controller.ts";
import type { DesktopAppArtifact } from "./desktop-apps-name.ts";

// DesktopAppArtifact only declares `title`; fixtures carry the extra fields a
// real artifact has. Returning through this helper skips the excess-property
// check on object literals without changing what the controller receives.
const artifact = (fields: { id?: string; kind?: string; title?: unknown }): DesktopAppArtifact =>
  fields;

interface Harness {
  controller: DesktopAppsController;
  calls: Array<{
    kind: string;
    method?: string;
    message?: DesktopAppsNativeMessage;
    params?: unknown;
    timeout?: number;
  }>;
  toasts: string[];
  nativeHost: boolean;
}

function harness(overrides: Partial<DesktopAppsOptions> = {}): Harness {
  const calls: Harness["calls"] = [];
  const toasts: string[] = [];
  const state = { nativeHost: true };
  const options: DesktopAppsOptions = {
    request: (method, params, timeout) => {
      calls.push({ kind: "rpc", method, params, timeout });
      if (method === "pinkie.apps.forArtifact") {
        return Promise.resolve({ ok: true, app: null });
      }
      if (method === "pinkie.apps.needs") {
        return Promise.resolve({ ok: true, network: [], files: false });
      }
      if (method === "pinkie.apps.install") {
        return Promise.resolve({
          ok: true,
          app: { id: "app-1", name: "作品", version: 1, latest: 1 },
        });
      }
      if (method === "pinkie.apps.list") {
        return Promise.resolve({ ok: true, apps: [] });
      }
      return Promise.resolve({ ok: true });
    },
    native: (message) => {
      calls.push({ kind: "native", message });
      return Promise.resolve({ ok: true });
    },
    isNativeHost: () => state.nativeHost,
    toast: (text) => {
      toasts.push(text);
    },
    ...overrides,
  };
  return {
    controller: createDesktopAppsController(options),
    calls,
    toasts,
    get nativeHost() {
      return state.nativeHost;
    },
    set nativeHost(value: boolean) {
      state.nativeHost = value;
    },
  };
}

describe("K6-15a desktop-apps controller", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("does not touch the gateway when there is no native host", async () => {
    const h = harness();
    h.nativeHost = false;
    await expect(
      h.controller.install(artifact({ id: "a", title: "x.html" }), "x", [], false),
    ).resolves.toBe(false);
    expect(h.calls.filter((c) => c.kind === "rpc" || c.kind === "native")).toHaveLength(0);
  });

  it("installs: forArtifact → needs → install RPC → native installApp, with rollback on native failure", async () => {
    const calls: Harness["calls"] = [];
    const toasts: string[] = [];
    const controller = createDesktopAppsController({
      request: (method, params, timeout) => {
        calls.push({ kind: "rpc", method, params, timeout });
        if (method === "pinkie.apps.install") {
          return Promise.resolve({ ok: true, app: { id: "app-7", name: "作品" } });
        }
        return Promise.resolve({ ok: true });
      },
      native: (message) => {
        calls.push({ kind: "native", message });
        return message.type === "installApp"
          ? Promise.reject(new Error("入口没建成"))
          : Promise.resolve({ ok: true });
      },
      isNativeHost: () => true,
      toast: (text) => toasts.push(text),
    });
    await expect(
      controller.install(artifact({ id: "art-7", title: "作品.html" }), "作品", [], false),
    ).resolves.toBe(false);
    expect(calls.filter((c) => c.method === "pinkie.apps.remove")).toHaveLength(1);
    expect(calls.some((c) => c.kind === "rpc" && c.method === "pinkie.apps.install")).toBe(true);
    expect(toasts.some((text) => text.includes("没装上"))).toBe(true);
  });

  it("bubbles a gateway ok:false as a Chinese error toast and returns false", async () => {
    const calls: Harness["calls"] = [];
    const toasts: string[] = [];
    const controller = createDesktopAppsController({
      request: (method, params, timeout) => {
        calls.push({ kind: "rpc", method, params, timeout });
        if (method === "pinkie.apps.install") {
          return Promise.resolve({ ok: false, error: "名字重复" });
        }
        return Promise.resolve({ ok: true });
      },
      native: () => Promise.resolve({ ok: true }),
      isNativeHost: () => true,
      toast: (text) => toasts.push(text),
    });
    await expect(
      controller.install(artifact({ id: "art-x", title: "x" }), "x", [], false),
    ).resolves.toBe(false);
    expect(toasts.some((text) => text.includes("名字重复"))).toBe(true);
    expect(calls.some((c) => c.kind === "native")).toBe(false);
  });

  it("uninstall calls native first, then the gateway remove", async () => {
    const calls: Harness["calls"] = [];
    const controller = createDesktopAppsController({
      request: (method, params, timeout) => {
        calls.push({ kind: "rpc", method, params, timeout });
        return Promise.resolve({ ok: true });
      },
      native: (message) => {
        calls.push({ kind: "native", message });
        return Promise.resolve({ ok: true });
      },
      isNativeHost: () => true,
      toast: () => {},
    });
    await expect(controller.uninstall({ id: "app-1", name: "作品" })).resolves.toBe(true);
    expect(calls.map((c) => c.kind + ":" + (c.method ?? c.message?.type))).toEqual([
      "native:uninstallApp",
      "rpc:pinkie.apps.remove",
    ]);
  });

  it("does not remove the gateway record when native uninstall fails", async () => {
    const calls: Harness["calls"] = [];
    const controller = createDesktopAppsController({
      request: (method, params, timeout) => {
        calls.push({ kind: "rpc", method, params, timeout });
        return Promise.resolve({ ok: true });
      },
      native: (message) => {
        calls.push({ kind: "native", message });
        return Promise.reject(new Error("系统拒绝了"));
      },
      isNativeHost: () => true,
      toast: () => {},
    });
    await expect(controller.uninstall({ id: "app-1", name: "作品" })).resolves.toBe(false);
    expect(calls.some((c) => c.method === "pinkie.apps.remove")).toBe(false);
  });

  it("update calls apps.update then native installApp and reports new origins", async () => {
    const calls: Harness["calls"] = [];
    const toasts: string[] = [];
    const controller = createDesktopAppsController({
      request: (method, params, timeout) => {
        calls.push({ kind: "rpc", method, params, timeout });
        if (method === "pinkie.apps.update") {
          return Promise.resolve({
            ok: true,
            app: { id: "app-1", name: "作品", version: 2 },
            newOrigins: ["https://new.example"],
          });
        }
        return Promise.resolve({ ok: true, apps: [] });
      },
      native: (message) => {
        calls.push({ kind: "native", message });
        return Promise.resolve({ ok: true });
      },
      isNativeHost: () => true,
      toast: (text) => toasts.push(text),
    });
    await expect(controller.update({ id: "app-1", name: "作品" })).resolves.toBe(true);
    expect(calls.map((c) => c.kind + ":" + (c.method ?? c.message?.type))).toEqual([
      "rpc:pinkie.apps.update",
      "native:installApp",
      "rpc:pinkie.apps.list",
    ]);
    expect(toasts.some((text) => text.includes("新版本") && text.includes("没给"))).toBe(true);
  });

  it("listApps surfaces gateway errors in Chinese in the returned view", async () => {
    const controller = createDesktopAppsController({
      request: () => Promise.resolve({ ok: false, error: "读不到" }),
      native: () => Promise.resolve({ ok: true }),
      isNativeHost: () => true,
      toast: () => {},
    });
    const view = await controller.listApps();
    expect(view.error).toBe("读不到：读不到");
    expect(view.rows).toEqual([]);
  });

  it("artifact viewer action reports installed state without ever clicking", async () => {
    const calls: Harness["calls"] = [];
    const controller = createDesktopAppsController({
      request: (method, params, timeout) => {
        calls.push({ kind: "rpc", method, params, timeout });
        return Promise.resolve({ ok: true, app: { id: "app-1", name: "已装" } });
      },
      native: () => Promise.resolve({ ok: true }),
      isNativeHost: () => true,
      toast: () => {},
    });
    const result = await controller.artifactViewerAction(
      artifact({ id: "art-1", kind: "html", title: "x" }),
    );
    expect(result.canInstall).toBe(true);
    expect(result.installed).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("pinkie.apps.forArtifact");
  });

  it("ignores non-html artifacts and non-native hosts", async () => {
    const calls: Harness["calls"] = [];
    const controller = createDesktopAppsController({
      request: (method, params, timeout) => {
        calls.push({ kind: "rpc", method, params, timeout });
        return Promise.resolve({ ok: true });
      },
      native: () => Promise.resolve({ ok: true }),
      isNativeHost: () => false,
      toast: () => {},
    });
    expect(await controller.artifactViewerAction(artifact({ id: "a", kind: "html" }))).toEqual({
      canInstall: false,
      installed: false,
    });
    expect(calls).toHaveLength(0);
  });
});
