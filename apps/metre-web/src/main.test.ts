// K8-3 core wiring test for main.ts's own new logic.
//
// bootstrap() itself touches fetch/WebSocket/document and is exercised by
// the e2e harness, not here. This file covers the pure, easy-to-get-
// silently-wrong logic main.ts adds:
// - `resolveScenarioThemeOverride`, which decides how a §5.3 scenario query
//   string is merged with the user's persisted theme/contrast/motion
//   settings.
// - `mapScenarioConnectionState` / `mapScenarioSessions`, which translate
//   a loaded scenario snapshot's own `AppConnectionState`/
//   `AppSessionSummary[]` shapes (testing/scenario-app-model.ts) onto the
//   real `GatewayConnectionState`/`SessionRow[]` shapes `metre-app.ts`
//   actually renders, for the scenario-mode bootstrap branch
//   (`bootstrapScenario`).
//
// `parseScenarioQuery` (testing/scenario-loader.ts) always resolves
// `theme`/`reducedMotion`/`highContrast` to a concrete value (e.g.
// "day"/false/false) even when the corresponding query param is entirely
// absent -- those are production defaults, not an "unset" sentinel. The
// risk this file pins down: naively forwarding that result as a
// ScenarioThemeOverride would silently stomp the user's persisted settings
// on every normal, param-less load. Only a param the URL actually names
// must ever reach the override.
//
// - `bindLiveShellActions`, which wires the five real-connect-mode shell
//   actions `<metre-app>` bubbles (send/abort/new-session/theme-toggle/lock)
//   to the live gateway via injected ports (no DOM/global touch), covering:
//   send (including empty-text ignore and session-key fallback/resolution
//   failure), abort, new-session clearing selection, theme toggle
//   (day<->night, persisted), lock passthrough to `ThreadRpcClient`,
//   exception safety for every write, and `dispose()` unsubscribing.

import { describe, expect, it, vi } from "vitest";
import {
  bindLiveShellActions,
  type LiveShellEventTarget,
  extractBootstrapToken,
  mapScenarioConnectionState,
  mapScenarioSessions,
  resolveBootstrapConfigPath,
  resolveScenarioThemeOverride,
  resolveStoredThemeMode,
  resolveWebSocketUrl,
} from "./main.js";
import { createMemoryStorage } from "./state/workspace-prefs-bridge.js";
import { createThemeController } from "./styles/theme-controller.js";
import { ThreadRpcClient } from "./transport/thread-rpc-client.js";

describe("resolveBootstrapConfigPath", () => {
  it("uses the root /metre prefix", () => {
    expect(resolveBootstrapConfigPath("/metre/")).toBe("/metre/control-ui-config.json");
  });

  it("keeps a gateway base path prefix", () => {
    expect(resolveBootstrapConfigPath("/gateway/metre/sessions/1")).toBe(
      "/gateway/metre/control-ui-config.json",
    );
    expect(resolveBootstrapConfigPath("/gateway/metre")).toBe(
      "/gateway/metre/control-ui-config.json",
    );
  });

  it("falls back to /metre when no prefix is present", () => {
    expect(resolveBootstrapConfigPath("/")).toBe("/metre/control-ui-config.json");
  });
});

describe("resolveWebSocketUrl", () => {
  const httpLoc = { protocol: "http:", host: "example.test" };

  it("maps a root /metre base path to the host root", () => {
    expect(resolveWebSocketUrl("/metre", httpLoc)).toBe("ws://example.test/");
    expect(resolveWebSocketUrl("/metre/", httpLoc)).toBe("ws://example.test/");
  });

  it("strips the /metre suffix from a prefixed gateway base path", () => {
    expect(resolveWebSocketUrl("/gateway/metre", httpLoc)).toBe("ws://example.test/gateway");
  });

  it("handles empty and already-stripped base paths", () => {
    expect(resolveWebSocketUrl("", httpLoc)).toBe("ws://example.test/");
    expect(resolveWebSocketUrl("/gateway", httpLoc)).toBe("ws://example.test/gateway");
  });

  it("uses wss: on https pages", () => {
    expect(resolveWebSocketUrl("/metre", { protocol: "https:", host: "example.test" })).toBe(
      "wss://example.test/",
    );
  });
});

describe("extractBootstrapToken", () => {
  it("reads and scrubs a hash token", () => {
    expect(extractBootstrapToken({ hash: "#token=abc123", search: "" })).toEqual({
      token: "abc123",
      cleanHash: "",
      cleanSearch: "",
      changed: true,
    });
  });

  it("reads and scrubs a query token while preserving other params", () => {
    expect(extractBootstrapToken({ hash: "", search: "?token=abc123&session=other" })).toEqual({
      token: "abc123",
      cleanHash: "",
      cleanSearch: "?session=other",
      changed: true,
    });
  });

  it("prefers the hash token over the query token", () => {
    expect(extractBootstrapToken({ hash: "#token=from-hash", search: "?token=from-query" })).toEqual({
      token: "from-hash",
      cleanHash: "",
      cleanSearch: "",
      changed: true,
    });
  });

  it("preserves unrelated hash params and reports no token for empty values", () => {
    expect(extractBootstrapToken({ hash: "#token=%20&tab=chat", search: "" })).toEqual({
      cleanHash: "#tab=chat",
      cleanSearch: "",
      changed: true,
    });
  });

  it("leaves URLs without a token unchanged", () => {
    expect(extractBootstrapToken({ hash: "", search: "?session=abc" })).toEqual({
      cleanHash: "",
      cleanSearch: "?session=abc",
      changed: false,
    });
    expect(extractBootstrapToken({ hash: "#tab=chat", search: "" })).toEqual({
      cleanHash: "#tab=chat",
      cleanSearch: "",
      changed: false,
    });
  });
});

describe("resolveScenarioThemeOverride", () => {
  it("returns an empty override for a param-less query string -- never stomps persisted settings", () => {
    expect(resolveScenarioThemeOverride("")).toEqual({});
  });

  it("returns an empty override when the query string carries unrelated params only", () => {
    expect(resolveScenarioThemeOverride("?session=abc123")).toEqual({});
  });

  it("forwards only theme when just ?theme= is present", () => {
    expect(resolveScenarioThemeOverride("?theme=night")).toEqual({ theme: "night" });
  });

  it("forwards only reducedMotion when just ?reducedMotion= is present", () => {
    expect(resolveScenarioThemeOverride("?reducedMotion=1")).toEqual({ reducedMotion: true });
  });

  it("forwards only highContrast when just ?highContrast= is present", () => {
    expect(resolveScenarioThemeOverride("?highContrast=1")).toEqual({ highContrast: true });
  });

  it("forwards a falsy-but-present value rather than treating it as absent", () => {
    expect(resolveScenarioThemeOverride("?reducedMotion=0")).toEqual({ reducedMotion: false });
  });

  it("forwards all three together when all three params are present", () => {
    expect(resolveScenarioThemeOverride("?theme=night&reducedMotion=1&highContrast=1")).toEqual({
      theme: "night",
      reducedMotion: true,
      highContrast: true,
    });
  });

  it("returns an empty override when the query string fails to parse (invalid enum value)", () => {
    expect(resolveScenarioThemeOverride("?theme=sunset")).toEqual({});
  });

  it("returns an empty override when an unrelated param is invalid, even if theme is also present", () => {
    // parseScenarioQuery rejects the whole query on the first invalid param
    // (highContrast here), so theme never gets a chance to be forwarded --
    // this pins that documented all-or-nothing parse behavior.
    expect(resolveScenarioThemeOverride("?theme=night&highContrast=maybe")).toEqual({});
  });

  it("accepts a query string without a leading '?', same as parseScenarioQuery", () => {
    expect(resolveScenarioThemeOverride("theme=night")).toEqual({ theme: "night" });
  });
});

// K8-3 live-shell theme persistence closing the loop `bindTheme()` itself
// cannot be unit-tested for (it touches window/document directly -- see
// file header): this pins the pure composition `bindTheme()` performs --
// `resolveStoredThemeMode`'s output feeding straight into
// `createThemeController`'s `themeMode` -- so a reload genuinely repaints
// the user's last explicit choice, and confirms a `?theme=` scenario
// override still wins outright over that persisted mode.
describe("resolveStoredThemeMode feeding createThemeController on reload", () => {
  it("passes the persisted night mode through to the resolved dark theme", () => {
    const storage = createMemoryStorage();
    storage.setItem("pk.metre.theme.mode", "night");
    const controller = createThemeController({ themeMode: resolveStoredThemeMode(storage) });
    expect(controller.getAttributes().theme).toBe("dark");
  });

  it("passes the persisted day mode through to the resolved light theme", () => {
    const storage = createMemoryStorage();
    storage.setItem("pk.metre.theme.mode", "day");
    const controller = createThemeController({ themeMode: resolveStoredThemeMode(storage) });
    expect(controller.getAttributes().theme).toBe("light");
  });

  it("lets a ?theme= scenario override win outright over the persisted mode", () => {
    const storage = createMemoryStorage();
    storage.setItem("pk.metre.theme.mode", "night");
    const controller = createThemeController({
      themeMode: resolveStoredThemeMode(storage),
      scenarioOverride: resolveScenarioThemeOverride("?theme=day"),
    });
    expect(controller.getAttributes().theme).toBe("light");
  });
});

describe("mapScenarioConnectionState", () => {
  it("maps 'online' to 'connected'", () => {
    expect(mapScenarioConnectionState("online")).toBe("connected");
  });

  it("maps 'reconnecting' to 'reconnecting'", () => {
    expect(mapScenarioConnectionState("reconnecting")).toBe("reconnecting");
  });

  it("maps 'offline' to 'disconnected' -- mw-offline-recover's own state", () => {
    expect(mapScenarioConnectionState("offline")).toBe("disconnected");
  });
});

describe("mapScenarioSessions", () => {
  it("maps an empty session list to an empty array", () => {
    expect(mapScenarioSessions([])).toEqual([]);
  });

  it("maps key/labelZh onto SessionRow's key/label, dropping statusZh", () => {
    expect(
      mapScenarioSessions([{ key: "session-1", labelZh: "会话一", statusZh: "进行中" }]),
    ).toEqual([{ key: "session-1", label: "会话一" }]);
  });

  it("preserves order and maps multiple sessions independently", () => {
    expect(
      mapScenarioSessions([
        { key: "a", labelZh: "甲", statusZh: "在跑" },
        { key: "b", labelZh: "乙", statusZh: "等你" },
      ]),
    ).toEqual([
      { key: "a", label: "甲" },
      { key: "b", label: "乙" },
    ]);
  });
});

/** Minimal real `EventTarget`-backed double satisfying `LiveShellEventTarget` --
 * a plain DOM `EventTarget` already has the right shape, so this just gives
 * tests a named type without reaching for `document.createElement`. */
class FakeShellTarget extends EventTarget implements LiveShellEventTarget {}

function dispatchDetail(target: EventTarget, type: string, detail?: unknown): void {
  target.dispatchEvent(new CustomEvent(type, { detail }));
}

describe("bindLiveShellActions", () => {
  function createHarness(
    options: { withThreadRpc?: boolean; isThemeCurrentlyDark?: () => boolean } = {},
  ) {
    const target = new FakeShellTarget();
    const requestMock = vi.fn(async (_method: string, _params?: Record<string, unknown>) => ({}));
    const themeStorage = createMemoryStorage();
    const setAttribute = vi.fn();
    const themeTarget = { setAttribute };
    const refreshSessions = vi.fn(async () => {});
    const setSelectedKey = vi.fn();
    let selectedKey: string | null = "session-1";
    const getSelectedKey = vi.fn(() => selectedKey);
    const isThemeCurrentlyDark = vi.fn(options.isThemeCurrentlyDark ?? (() => false));
    const threadRpc = options.withThreadRpc
      ? new ThreadRpcClient({ rpc: { request: requestMock }, getConnectionState: () => "connected" })
      : undefined;
    const handle = bindLiveShellActions(target, {
      rpc: { request: requestMock },
      ...(threadRpc ? { threadRpc } : {}),
      getSelectedKey,
      setSelectedKey: (key) => {
        selectedKey = key;
        setSelectedKey(key);
      },
      refreshSessions,
      themeTarget,
      themeStorage,
      isThemeCurrentlyDark,
    });
    return {
      target,
      requestMock,
      themeStorage,
      setAttribute,
      refreshSessions,
      setSelectedKey,
      getSelectedKey,
      isThemeCurrentlyDark,
      handle,
    };
  }

  it("sends chat.send with the event's own key, the text, and a fresh idempotencyKey, then refreshes sessions", async () => {
    const { target, requestMock, refreshSessions } = createHarness();
    dispatchDetail(target, "metre-send-message", { key: "session-9", text: "hello" });
    await vi.waitFor(() => expect(requestMock).toHaveBeenCalled());
    expect(requestMock).toHaveBeenCalledWith("chat.send", {
      sessionKey: "session-9",
      message: "hello",
      idempotencyKey: expect.any(String),
    });
    await vi.waitFor(() => expect(refreshSessions).toHaveBeenCalledTimes(1));
  });

  it("falls back to the currently selected session when the event carries no key", async () => {
    const { target, requestMock, getSelectedKey } = createHarness();
    dispatchDetail(target, "metre-send-message", { key: null, text: "hi" });
    await vi.waitFor(() => expect(requestMock).toHaveBeenCalled());
    expect(getSelectedKey).toHaveBeenCalled();
    expect(requestMock).toHaveBeenCalledWith("chat.send", expect.objectContaining({ sessionKey: "session-1" }));
  });

  it("ignores a send with no session to address (no event key, no selection)", async () => {
    const { target, requestMock, getSelectedKey } = createHarness();
    getSelectedKey.mockReturnValue(null);
    dispatchDetail(target, "metre-send-message", { key: null, text: "hi" });
    await Promise.resolve();
    expect(requestMock).not.toHaveBeenCalled();
  });

  it("ignores blank/whitespace-only text without calling the transport", async () => {
    const { target, requestMock } = createHarness();
    dispatchDetail(target, "metre-send-message", { key: "session-1", text: "   " });
    await Promise.resolve();
    expect(requestMock).not.toHaveBeenCalled();
  });

  it("ignores a malformed send event (missing detail or non-string text)", async () => {
    const { target, requestMock } = createHarness();
    dispatchDetail(target, "metre-send-message", undefined);
    dispatchDetail(target, "metre-send-message", { key: "session-1", text: 123 });
    await Promise.resolve();
    expect(requestMock).not.toHaveBeenCalled();
  });

  it("swallows a send failure rather than throwing, and still attempted the request", async () => {
    const { target, requestMock } = createHarness();
    requestMock.mockRejectedValueOnce(new Error("boom"));
    expect(() => dispatchDetail(target, "metre-send-message", { key: "session-1", text: "hi" })).not.toThrow();
    await vi.waitFor(() => expect(requestMock).toHaveBeenCalled());
  });

  it("sends chat.abort with the event's key when present", async () => {
    const { target, requestMock } = createHarness();
    dispatchDetail(target, "metre-abort-turn", { key: "session-7" });
    await vi.waitFor(() => expect(requestMock).toHaveBeenCalled());
    expect(requestMock).toHaveBeenCalledWith("chat.abort", { sessionKey: "session-7" });
  });

  it("ignores an abort with no key, without calling the transport", async () => {
    const { target, requestMock } = createHarness();
    dispatchDetail(target, "metre-abort-turn", { key: null });
    dispatchDetail(target, "metre-abort-turn", undefined);
    await Promise.resolve();
    expect(requestMock).not.toHaveBeenCalled();
  });

  it("swallows an abort failure rather than throwing", async () => {
    const { target, requestMock } = createHarness();
    requestMock.mockRejectedValueOnce(new Error("boom"));
    expect(() => dispatchDetail(target, "metre-abort-turn", { key: "session-7" })).not.toThrow();
    await vi.waitFor(() => expect(requestMock).toHaveBeenCalled());
  });

  it("clears the selected session on metre-new-session", () => {
    const { target, setSelectedKey } = createHarness();
    dispatchDetail(target, "metre-new-session");
    expect(setSelectedKey).toHaveBeenCalledWith(null);
  });

  it("toggles the theme from day to night and persists it", () => {
    const { target, setAttribute, themeStorage } = createHarness();
    dispatchDetail(target, "metre-topbar-theme-toggle");
    expect(setAttribute).toHaveBeenCalledWith("data-theme", "dark");
    expect(themeStorage.getItem("pk.metre.theme.mode")).toBe("night");
  });

  it("toggles the theme back from night to day on a second activation", () => {
    const { target, setAttribute, themeStorage } = createHarness();
    dispatchDetail(target, "metre-topbar-theme-toggle");
    dispatchDetail(target, "metre-topbar-theme-toggle");
    expect(setAttribute).toHaveBeenLastCalledWith("data-theme", "light");
    expect(themeStorage.getItem("pk.metre.theme.mode")).toBe("day");
  });

  it("on the very first toggle with no stored mode yet, flips from the DOM's actually-painted dark theme to light -- not from an assumed day baseline", () => {
    const { target, setAttribute, themeStorage, isThemeCurrentlyDark } = createHarness({
      isThemeCurrentlyDark: () => true,
    });
    expect(themeStorage.getItem("pk.metre.theme.mode")).toBeNull();
    dispatchDetail(target, "metre-topbar-theme-toggle");
    expect(isThemeCurrentlyDark).toHaveBeenCalled();
    expect(setAttribute).toHaveBeenCalledWith("data-theme", "light");
    expect(themeStorage.getItem("pk.metre.theme.mode")).toBe("day");
  });

  it("on the very first toggle with no stored mode yet and a light DOM, flips to dark", () => {
    const { target, setAttribute, themeStorage, isThemeCurrentlyDark } = createHarness({
      isThemeCurrentlyDark: () => false,
    });
    dispatchDetail(target, "metre-topbar-theme-toggle");
    expect(isThemeCurrentlyDark).toHaveBeenCalled();
    expect(setAttribute).toHaveBeenCalledWith("data-theme", "dark");
    expect(themeStorage.getItem("pk.metre.theme.mode")).toBe("night");
  });

  it("once a mode is already stored, a later toggle ignores the DOM fallback entirely", () => {
    const { target, setAttribute, themeStorage, isThemeCurrentlyDark } = createHarness({
      isThemeCurrentlyDark: () => true,
    });
    themeStorage.setItem("pk.metre.theme.mode", "day");
    isThemeCurrentlyDark.mockClear();
    dispatchDetail(target, "metre-topbar-theme-toggle");
    expect(isThemeCurrentlyDark).not.toHaveBeenCalled();
    expect(setAttribute).toHaveBeenCalledWith("data-theme", "dark");
    expect(themeStorage.getItem("pk.metre.theme.mode")).toBe("night");
  });

  it("calls pinkie.guard.metreLock through the injected ThreadRpcClient on metre-topbar-lock", async () => {
    const { target, requestMock } = createHarness({ withThreadRpc: true });
    requestMock.mockResolvedValue({ locked: true });
    dispatchDetail(target, "metre-topbar-lock");
    await vi.waitFor(() =>
      expect(requestMock).toHaveBeenCalledWith("pinkie.guard.metreLock", {}),
    );
  });

  it("is a safe no-op for metre-topbar-lock when no ThreadRpcClient was supplied", async () => {
    const { target, requestMock } = createHarness();
    expect(() => dispatchDetail(target, "metre-topbar-lock")).not.toThrow();
    await Promise.resolve();
    expect(requestMock).not.toHaveBeenCalled();
  });

  it("swallows a lock failure rather than throwing", async () => {
    const { target, requestMock } = createHarness({ withThreadRpc: true });
    requestMock.mockRejectedValueOnce(new Error("boom"));
    expect(() => dispatchDetail(target, "metre-topbar-lock")).not.toThrow();
    await vi.waitFor(() => expect(requestMock).toHaveBeenCalled());
  });

  it("dispose() removes every listener so later events are ignored", async () => {
    const { target, requestMock, setSelectedKey, setAttribute, handle } = createHarness();
    handle.dispose();
    dispatchDetail(target, "metre-send-message", { key: "session-1", text: "hi" });
    dispatchDetail(target, "metre-abort-turn", { key: "session-1" });
    dispatchDetail(target, "metre-new-session");
    dispatchDetail(target, "metre-topbar-theme-toggle");
    dispatchDetail(target, "metre-topbar-lock");
    await Promise.resolve();
    expect(requestMock).not.toHaveBeenCalled();
    expect(setSelectedKey).not.toHaveBeenCalled();
    expect(setAttribute).not.toHaveBeenCalled();
  });

  it("dispose() is idempotent", () => {
    const { handle } = createHarness();
    handle.dispose();
    expect(() => handle.dispose()).not.toThrow();
  });
});
