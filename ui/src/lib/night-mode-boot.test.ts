/* @vitest-environment jsdom */

// K6-17 night boot: native replacement for laolao-night.js. Covers boot-time
// resolution, the single-writer sync hook, the legacy __pinkieNight bridge and
// the inert path when a legacy injection already owns it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { install as installProductionNightMode } from "../boot/010-night-mode.ts";
import {
  installNightMode,
  nightSettingsKeys,
  resetNightModeForTests,
  syncNightMode,
} from "./night-mode-boot.ts";

vi.mock("../lib/skin/skin-metre-style-boot.ts", () => ({ installMetreSkinStyles: vi.fn() }));

type Handler = (event: unknown) => void;

const LEGACY_KEY = "__pinkieNight";

function makeTarget(options: { saved?: string | null; systemDark?: boolean; theme?: string } = {}) {
  const store = new Map<string, string>();
  if (options.saved !== undefined && options.saved !== null) {
    store.set("openclaw.control.settings.v1:default", options.saved);
  }
  const root = document.createElement("html");
  if (options.theme) {
    root.setAttribute("data-theme-mode", options.theme);
  }
  const listeners = new Map<string, Handler[]>();
  const events: CustomEvent[] = [];
  const messages: unknown[] = [];
  const mediaListeners: Handler[] = [];
  const target: Record<string, unknown> = {
    document: { documentElement: root, querySelector: () => null },
    location: { protocol: "http:", host: "localhost:5173", hostname: "localhost" },
    localStorage: { getItem: (key: string) => store.get(key) ?? null },
    matchMedia: () => ({
      matches: options.systemDark === true,
      addEventListener: (_t: string, fn: Handler) => mediaListeners.push(fn),
    }),
    addEventListener: (type: string, fn: Handler) => {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    },
    dispatchEvent: (event: CustomEvent) => {
      events.push(event);
      return true;
    },
    webkit: {
      messageHandlers: { laolaoWindowControl: { postMessage: (m: unknown) => messages.push(m) } },
    },
  };
  return { target, root, events, messages, listeners, mediaListeners, store };
}

describe("nightSettingsKeys", () => {
  it("scans current gateway, local gateway, page gateway, default, bare prefix", () => {
    const keys = nightSettingsKeys(
      { protocol: "http:", host: "localhost:5173", hostname: "localhost" },
      "ws://x:1/",
    );
    expect(keys).toEqual([
      "openclaw.control.settings.v1:ws://x:1",
      "openclaw.control.settings.v1:ws://localhost:18789",
      "openclaw.control.settings.v1:ws://localhost:5173",
      "openclaw.control.settings.v1:default",
      "openclaw.control.settings.v1",
    ]);
  });

  it("uses wss for https pages and the page host for remote gateways", () => {
    const keys = nightSettingsKeys({ protocol: "https:", host: "a.b", hostname: "a.b" }, null);
    expect(keys[0]).toBe("");
    expect(keys[1]).toBe("openclaw.control.settings.v1:wss://a.b");
  });
});

describe("installNightMode", () => {
  beforeEach(() => resetNightModeForTests());
  afterEach(() => vi.restoreAllMocks());

  it("uses the selected mounted gateway mode for the real boot's native appearance message", () => {
    const root = document.createElement("html");
    root.setAttribute("data-theme-mode", "light");
    root.setAttribute("data-openclaw-control-ui-base-path", "/fixture");
    root.setAttribute("data-pinkie-native-glass", "1");
    const postMessage = vi.fn();
    const settingsPrefix = "openclaw.control.settings.v1:";
    const local = new Map([
      ["openclaw.control.currentGateway.v1:ws://localhost:4177/fixture", "ws://selected"],
      [settingsPrefix + "ws://selected", '{"themeMode":"system"}'],
      [settingsPrefix + "ws://localhost:18789", '{"themeMode":"dark"}'],
    ]);
    vi.stubGlobal("document", {
      documentElement: root,
      querySelector: () => null,
    });
    vi.stubGlobal("location", new URL("http://localhost:4177/fixture/chat"));
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: vi.fn(),
      removeItem: vi.fn(),
    });
    vi.stubGlobal("addEventListener", vi.fn());
    vi.stubGlobal("dispatchEvent", vi.fn());
    vi.stubGlobal("webkit", { messageHandlers: { laolaoWindowControl: { postMessage } } });
    try {
      installProductionNightMode();
      expect(postMessage).toHaveBeenCalledExactlyOnceWith({
        action: "appearance",
        dark: false,
        mode: "system",
      });
    } finally {
      Reflect.deleteProperty(globalThis, "__pinkieNight");
      Reflect.deleteProperty(globalThis, "Pinkie");
      vi.unstubAllGlobals();
    }
  });

  it("defaults to night when nothing is saved and notifies native + listeners", () => {
    const { target, root, events, messages } = makeTarget();
    const bridge = installNightMode(target as never);
    expect(bridge?.on).toBe(true);
    expect(root.hasAttribute("data-pinkie-night")).toBe(true);
    expect(events[0]?.type).toBe("pinkie:night");
    expect(events[0]?.detail).toBe(true);
    expect(messages).toEqual([{ action: "appearance", dark: true, mode: "dark" }]);
  });

  it("follows the system scheme for saved 'system' and light for saved 'light'", () => {
    const sys = makeTarget({ saved: JSON.stringify({ themeMode: "system" }), systemDark: false });
    installNightMode(sys.target as never);
    expect(sys.root.hasAttribute("data-pinkie-night")).toBe(false);
    const dark = makeTarget({ saved: JSON.stringify({ themeMode: "system" }), systemDark: true });
    installNightMode(dark.target as never);
    expect(dark.root.hasAttribute("data-pinkie-night")).toBe(true);
    const light = makeTarget({ saved: JSON.stringify({ themeMode: "light" }), systemDark: true });
    installNightMode(light.target as never);
    expect(light.root.hasAttribute("data-pinkie-night")).toBe(false);
  });

  it("prefers the native data-theme-mode attribute over the saved mode", () => {
    const { target, root } = makeTarget({
      saved: JSON.stringify({ themeMode: "dark" }),
      theme: "light",
    });
    const bridge = installNightMode(target as never);
    expect(bridge?.on).toBe(false);
    expect(root.hasAttribute("data-pinkie-night")).toBe(false);
  });

  it("syncNightMode re-applies after the native theme flips and only notifies on change", () => {
    const { target, root, events } = makeTarget({ theme: "dark" });
    const bridge = installNightMode(target as never);
    expect(events).toHaveLength(1);
    syncNightMode();
    expect(events).toHaveLength(1);
    root.setAttribute("data-theme-mode", "light");
    syncNightMode();
    expect(bridge?.on).toBe(false);
    expect(root.hasAttribute("data-pinkie-night")).toBe(false);
    expect(events).toHaveLength(2);
    expect(events[1]?.detail).toBe(false);
  });

  it("re-applies on storage, pageshow and system scheme changes", () => {
    const { target, root, listeners, mediaListeners, store } = makeTarget({
      systemDark: true,
      saved: JSON.stringify({ themeMode: "system" }),
    });
    installNightMode(target as never);
    expect(root.hasAttribute("data-pinkie-night")).toBe(true);
    store.set("openclaw.control.settings.v1:default", JSON.stringify({ themeMode: "light" }));
    listeners.get("storage")?.forEach((fn) => fn({}));
    expect(root.hasAttribute("data-pinkie-night")).toBe(false);
    expect(listeners.get("pageshow")).toHaveLength(1);
    expect(mediaListeners).toHaveLength(1);
  });

  it("exposes setMode/toggle through the app shell theme controller", () => {
    const setMode = vi.fn();
    const { target } = makeTarget({ theme: "dark" });
    (target.document as { querySelector: unknown }).querySelector = () => ({
      context: { theme: { setMode } },
    });
    const bridge = installNightMode(target as never);
    expect(bridge?.setMode("purple")).toBe(false);
    expect(bridge?.setMode("light", "el")).toBe(true);
    expect(setMode).toHaveBeenCalledWith("light", "el");
    expect(bridge?.toggle("el2")).toBe(true);
    expect(setMode).toHaveBeenLastCalledWith("light", "el2");
  });

  it("returns false from setMode when the app shell is not mounted yet", () => {
    const { target } = makeTarget();
    expect(installNightMode(target as never)?.setMode("dark")).toBe(false);
  });

  it("publishes the bridge on __pinkieNight and window.Pinkie.night", () => {
    const { target } = makeTarget();
    const bridge = installNightMode(target as never);
    expect(target[LEGACY_KEY]).toBe(bridge);
    expect((target.Pinkie as { night: unknown }).night).toBe(bridge);
  });

  it("is inert when a legacy injection already owns __pinkieNight", () => {
    const { target, root } = makeTarget();
    const legacy = { on: true };
    target[LEGACY_KEY] = legacy;
    expect(installNightMode(target as never)).toBeNull();
    expect(target[LEGACY_KEY]).toBe(legacy);
    expect(root.hasAttribute("data-pinkie-night")).toBe(false);
  });

  it("does not replace a bridge installed during the initial notification", () => {
    const { target, listeners, mediaListeners } = makeTarget();
    const legacy = { on: true };
    target.dispatchEvent = () => {
      target[LEGACY_KEY] = legacy;
      return true;
    };
    expect(installNightMode(target as never)).toBeNull();
    expect(target[LEGACY_KEY]).toBe(legacy);
    expect(listeners.size).toBe(0);
    expect(mediaListeners).toHaveLength(0);
  });

  it("yields stale native handles and event listeners if a foreign owner takes over", () => {
    const { target, root, events, messages, listeners } = makeTarget({ theme: "dark" });
    const setMode = vi.fn();
    (target.document as { querySelector: unknown }).querySelector = () => ({
      context: { theme: { setMode } },
    });
    const bridge = installNightMode(target as never);
    const foreign = { on: true, apply: vi.fn() };
    target[LEGACY_KEY] = foreign;
    root.setAttribute("data-theme-mode", "light");
    syncNightMode();
    listeners.get("pageshow")?.forEach((fn) => fn({}));
    listeners.get("storage")?.forEach((fn) => fn({}));
    bridge?.apply();
    expect(bridge?.toggle()).toBe(false);
    expect(setMode).not.toHaveBeenCalled();
    expect(target[LEGACY_KEY]).toBe(foreign);
    expect((target.Pinkie as { night: unknown }).night).toBe(foreign);
    expect(root.hasAttribute("data-pinkie-night")).toBe(true);
    expect(events).toHaveLength(1);
    expect(messages).toHaveLength(1);
    expect(installNightMode(target as never)).toBeNull();
  });

  it("does not clobber a foreign non-object Pinkie global", () => {
    const { target } = makeTarget();
    target.Pinkie = "legacy";
    expect(installNightMode(target as never)).not.toBeNull();
    expect(target.Pinkie).toBe("legacy");
  });
});
