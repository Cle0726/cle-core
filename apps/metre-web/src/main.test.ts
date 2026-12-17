/* @vitest-environment jsdom */
// K8-3 core wiring test for main.ts's own new logic.
//
// bootstrap() itself touches fetch/WebSocket/document and is exercised by
// the e2e harness; here we exercise live-mode startup and notification routing
// (see the last describe). This file also covers the pure, easy-to-get-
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
//   send (including empty-text ignore, session-key fallback/resolution, and
//   -- K8-3 Bootstrap Phase 2 -- minting+selecting a fresh sessionKey for a
//   brand-new session's first message instead of silently dropping it),
//   abort, new-session clearing selection, theme toggle (day<->night,
//   persisted, and -- Phase 2 -- notifying `onThemeChanged` so the host can
//   repaint), lock passthrough to `ThreadRpcClient`, exception safety for
//   every write, and `dispose()` unsubscribing.
// - `isStoredThemeModeSet`, the exact guard `bindTheme`'s system-preference
//   `onChange` composes to decide whether a later system theme change may
//   repaint `<html>`, or must defer to an explicit choice already
//   persisted at `pk.metre.theme.mode`. The bootstrap integration tests
//   exercise the media binding with a controllable browser query.

import { describe, expect, it, vi } from "vitest";
import {
  bindLiveShellActions,
  bindNotificationActions,
  bootstrap,
  type LiveShellEventTarget,
  extractBootstrapToken,
  isApprovalRelatedThreadEvent,
  isSelectedSessionStreaming,
  isStoredThemeModeSet,
  mapScenarioConnectionState,
  mapScenarioSessions,
  projectBoardStateToEnsembleModel,
  projectProvidersToEngineMenu,
  resolveBootstrapConfigPath,
  resolveScenarioThemeOverride,
  resolveSecondaryPaneThreadIds,
  resolveSettingsThemeAttributes,
  resolveStoredThemeMode,
  resolveVisibleApprovalQueue,
  resolveWebSocketUrl,
} from "./main.js";
import type { ApprovalQueue } from "./components/approval/approval-queue-store.js";
import type { MetreApp } from "./components/metre-app.js";
import { DEFAULT_METRE_SETTINGS } from "./components/settings/settings-store.js";
import {
  EMPTY_NOTIFICATION_STATE,
  type MetreNotification,
  type NotificationState,
} from "./components/notifications/notification-store.js";
import { LiveShellFacade } from "./controllers/live-shell-facade.js";
import { GatewayClient } from "./transport/gateway-client.js";
import type { MetreTopbar } from "./components/topbar/metre-topbar.js";
import type { MetreNotificationCenter } from "./components/notifications/metre-notification-center.js";
import type { BoardControllerState } from "./controllers/board-controller.js";
import type { ProviderMenuEntry } from "./controllers/provider-availability-controller.js";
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
    expect(extractBootstrapToken({ hash: "#token=from-hash", search: "?token=from-search" })).toEqual({
      token: "from-hash",
      cleanHash: "",
      cleanSearch: "",
      changed: true,
    });
  });

  it("preserves unrelated hash params and reports no token for empty values", () => {
    expect(extractBootstrapToken({ hash: "#token=&tab=chat", search: "" })).toEqual({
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

// K8-3 Bootstrap Phase 2: `bindTheme`'s system-preference `onChange`
// subscription must defer to an explicit choice already persisted at
// `pk.metre.theme.mode` instead of repainting `<html>` from the new system
// value -- `isStoredThemeModeSet` is the exact guard predicate that
// decision composes on (see `bindTheme`'s doc comment). Bootstrap tests
// below separately exercise the integrated preference and media path.
describe("isStoredThemeModeSet (bindTheme's explicit-persistence guard)", () => {
  it("is false when nothing was ever persisted -- a system change may repaint", () => {
    const storage = createMemoryStorage();
    expect(isStoredThemeModeSet(storage)).toBe(false);
  });

  it("is true once an explicit night/day (or light/dark) choice is persisted -- a later system change must defer to it", () => {
    for (const token of ["night", "day", "dark", "light"]) {
      const storage = createMemoryStorage();
      storage.setItem("pk.metre.theme.mode", token);
      expect(isStoredThemeModeSet(storage)).toBe(true);
    }
  });

  it("is false for a corrupted/unrecognized stored value -- defers same as unset", () => {
    const storage = createMemoryStorage();
    storage.setItem("pk.metre.theme.mode", "garbage");
    expect(isStoredThemeModeSet(storage)).toBe(false);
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
    options: {
      withThreadRpc?: boolean;
      isThemeCurrentlyDark?: () => boolean;
      createSessionKey?: () => string;
      onThemeChanged?: (theme: "light" | "dark") => void;
    } = {},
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
    const onThemeChanged = options.onThemeChanged ? vi.fn(options.onThemeChanged) : vi.fn();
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
      ...(options.createSessionKey ? { createSessionKey: options.createSessionKey } : {}),
      onThemeChanged,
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
      onThemeChanged,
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

  // K8-3 Bootstrap Phase 2: a brand-new session (no event key, no existing
  // selection) used to be silently dropped -- it now mints a fresh
  // sessionKey via the injected `createSessionKey` port, selects it
  // *before* sending (so the URL/model reflect it even if the send then
  // fails), sends with that key, and refreshes sessions.
  it("mints a new session key and selects it before sending, when there is no existing session to address", async () => {
    const createSessionKey = vi.fn(() => "agent:metre:fixed-key-1");
    const { target, requestMock, setSelectedKey, refreshSessions, getSelectedKey } = createHarness({
      createSessionKey,
    });
    getSelectedKey.mockReturnValue(null);
    dispatchDetail(target, "metre-send-message", { key: null, text: "first message" });
    await vi.waitFor(() => expect(requestMock).toHaveBeenCalled());
    expect(createSessionKey).toHaveBeenCalledTimes(1);
    expect(setSelectedKey).toHaveBeenCalledWith("agent:metre:fixed-key-1");
    expect(requestMock).toHaveBeenCalledWith("chat.send", {
      sessionKey: "agent:metre:fixed-key-1",
      message: "first message",
      idempotencyKey: expect.any(String),
    });
    await vi.waitFor(() => expect(refreshSessions).toHaveBeenCalledTimes(1));
  });

  it("treats an empty-string event key the same as a missing one when deciding whether to mint a new session", async () => {
    const createSessionKey = vi.fn(() => "agent:metre:fixed-key-2");
    const { target, requestMock, setSelectedKey, getSelectedKey } = createHarness({ createSessionKey });
    getSelectedKey.mockReturnValue(null);
    dispatchDetail(target, "metre-send-message", { key: "", text: "hi" });
    await vi.waitFor(() => expect(requestMock).toHaveBeenCalled());
    expect(createSessionKey).toHaveBeenCalledTimes(1);
    expect(setSelectedKey).toHaveBeenCalledWith("agent:metre:fixed-key-2");
  });

  it("falls back to the default agent:metre:-prefixed generator (never agent:main:*) when no createSessionKey port is supplied", async () => {
    const { target, requestMock, setSelectedKey, getSelectedKey } = createHarness();
    getSelectedKey.mockReturnValue(null);
    dispatchDetail(target, "metre-send-message", { key: null, text: "hi" });
    await vi.waitFor(() => expect(requestMock).toHaveBeenCalled());
    const mintedKey = setSelectedKey.mock.calls[0]?.[0] as string;
    expect(mintedKey).toMatch(/^agent:metre:.+/);
    expect(mintedKey).not.toMatch(/^agent:main:/);
    expect(requestMock).toHaveBeenCalledWith(
      "chat.send",
      expect.objectContaining({ sessionKey: mintedKey }),
    );
  });

  it("does not mint a new session when an existing selection is present, even though createSessionKey is injected", async () => {
    const createSessionKey = vi.fn(() => "agent:metre:should-not-be-used");
    const { target, requestMock, setSelectedKey } = createHarness({ createSessionKey });
    dispatchDetail(target, "metre-send-message", { key: null, text: "hi" });
    await vi.waitFor(() => expect(requestMock).toHaveBeenCalled());
    expect(createSessionKey).not.toHaveBeenCalled();
    expect(setSelectedKey).not.toHaveBeenCalled();
    expect(requestMock).toHaveBeenCalledWith("chat.send", expect.objectContaining({ sessionKey: "session-1" }));
  });

  it("ignores blank/whitespace-only text without calling the transport or minting a session", async () => {
    const createSessionKey = vi.fn(() => "agent:metre:unused");
    const { target, requestMock, setSelectedKey, getSelectedKey } = createHarness({ createSessionKey });
    getSelectedKey.mockReturnValue(null);
    dispatchDetail(target, "metre-send-message", { key: "session-1", text: "   " });
    await Promise.resolve();
    expect(requestMock).not.toHaveBeenCalled();
    expect(createSessionKey).not.toHaveBeenCalled();
    expect(setSelectedKey).not.toHaveBeenCalled();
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

  it("toggles the theme from day to night, persists it, and notifies onThemeChanged for the host to repaint", () => {
    const { target, setAttribute, themeStorage, onThemeChanged } = createHarness();
    dispatchDetail(target, "metre-topbar-theme-toggle");
    expect(setAttribute).toHaveBeenCalledWith("data-theme", "dark");
    expect(themeStorage.getItem("pk.metre.theme.mode")).toBe("night");
    expect(onThemeChanged).toHaveBeenCalledWith("dark");
  });

  it("toggles the theme back from night to day on a second activation, notifying onThemeChanged each time", () => {
    const { target, setAttribute, themeStorage, onThemeChanged } = createHarness();
    dispatchDetail(target, "metre-topbar-theme-toggle");
    dispatchDetail(target, "metre-topbar-theme-toggle");
    expect(setAttribute).toHaveBeenLastCalledWith("data-theme", "light");
    expect(themeStorage.getItem("pk.metre.theme.mode")).toBe("day");
    expect(onThemeChanged).toHaveBeenNthCalledWith(1, "dark");
    expect(onThemeChanged).toHaveBeenNthCalledWith(2, "light");
  });

  it("is a safe no-op for a theme toggle when no onThemeChanged port is supplied", () => {
    const target = new FakeShellTarget();
    const themeStorage = createMemoryStorage();
    const setAttribute = vi.fn();
    bindLiveShellActions(target, {
      rpc: { request: vi.fn(async () => ({})) },
      getSelectedKey: () => null,
      setSelectedKey: vi.fn(),
      refreshSessions: vi.fn(async () => {}),
      themeTarget: { setAttribute },
      themeStorage,
      isThemeCurrentlyDark: () => false,
    });
    expect(() => dispatchDetail(target, "metre-topbar-theme-toggle")).not.toThrow();
    expect(setAttribute).toHaveBeenCalledWith("data-theme", "dark");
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

  it("invokes onLockRequested after pinkie.guard.metreLock succeeds", async () => {
    const target = new FakeShellTarget();
    const requestMock = vi.fn(async () => ({ locked: true }));
    const onLockRequested = vi.fn();
    const threadRpc = new ThreadRpcClient({
      rpc: { request: requestMock },
      getConnectionState: () => "connected",
    });
    const handle = bindLiveShellActions(target, {
      rpc: { request: requestMock },
      threadRpc,
      getSelectedKey: () => null,
      setSelectedKey: vi.fn(),
      refreshSessions: vi.fn(async () => {}),
      themeTarget: { setAttribute: vi.fn() },
      themeStorage: createMemoryStorage(),
      isThemeCurrentlyDark: () => false,
      onLockRequested,
    });
    dispatchDetail(target, "metre-topbar-lock");
    await vi.waitFor(() => expect(onLockRequested).toHaveBeenCalledTimes(1));
    handle.dispose();
  });

  it("W11: metre-classic-switch navigates to /?mode=metre&session=<key> and keeps the session key", () => {
    const target = new FakeShellTarget();
    const navigate = vi.fn();
    const handle = bindLiveShellActions(target, {
      rpc: { request: vi.fn(async () => ({})) },
      getSelectedKey: () => "agent:metre:a b",
      setSelectedKey: vi.fn(),
      refreshSessions: vi.fn(),
      themeTarget: { setAttribute: vi.fn() },
      themeStorage: createMemoryStorage(),
      isThemeCurrentlyDark: () => false,
      navigate,
    });
    dispatchDetail(target, "metre-classic-switch", { mode: "metre" });
    expect(navigate).toHaveBeenCalledWith("/?mode=metre&session=agent%3Ametre%3Aa+b");
    dispatchDetail(target, "metre-classic-switch", { mode: "bogus" });
    expect(navigate).toHaveBeenLastCalledWith("/?mode=metre&session=agent%3Ametre%3Aa+b");
    handle.dispose();
    dispatchDetail(target, "metre-classic-switch", { mode: "metre" });
    expect(navigate).toHaveBeenCalledTimes(2);
  });

  it("W11: ignores either switch while locked without reading the selected key", () => {
    const target = new FakeShellTarget();
    const navigate = vi.fn();
    const getSelectedKey = vi.fn(() => "agent:metre:locked");
    const handle = bindLiveShellActions(target, {
      rpc: { request: vi.fn(async () => ({})) },
      getSelectedKey,
      setSelectedKey: vi.fn(),
      refreshSessions: vi.fn(),
      themeTarget: { setAttribute: vi.fn() },
      themeStorage: createMemoryStorage(),
      isThemeCurrentlyDark: () => false,
      isClassicSwitchLocked: () => true,
      navigate,
    });
    dispatchDetail(target, "metre-classic-switch", { mode: "metre" });
    expect(getSelectedKey).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    handle.dispose();
  });

  it("W11: metre-classic-switch omits session when none is selected and is a no-op without navigate", () => {
    const target = new FakeShellTarget();
    const navigate = vi.fn();
    const base = {
      rpc: { request: vi.fn(async () => ({})) },
      getSelectedKey: () => null,
      setSelectedKey: vi.fn(),
      refreshSessions: vi.fn(),
      themeTarget: { setAttribute: vi.fn() },
      themeStorage: createMemoryStorage(),
      isThemeCurrentlyDark: () => false,
    };
    const h1 = bindLiveShellActions(target, { ...base, navigate });
    dispatchDetail(target, "metre-classic-switch", { mode: "metre" });
    expect(navigate).toHaveBeenCalledWith("/?mode=metre");
    h1.dispose();
    const h2 = bindLiveShellActions(target, base);
    expect(() => dispatchDetail(target, "metre-classic-switch", { mode: "metre" })).not.toThrow();
    h2.dispose();
  });

  it("forwards valid metre-export-confirm events to onExportConfirm, ignores malformed payloads, and unsubscribes on dispose", () => {
    const target = new FakeShellTarget();
    const onExportConfirm = vi.fn();
    const handle = bindLiveShellActions(target, {
      rpc: { request: vi.fn(async () => ({})) },
      getSelectedKey: () => null,
      setSelectedKey: vi.fn(),
      refreshSessions: vi.fn(async () => {}),
      themeTarget: { setAttribute: vi.fn() },
      themeStorage: createMemoryStorage(),
      isThemeCurrentlyDark: () => false,
      onExportConfirm,
    });

    dispatchDetail(target, "metre-export-confirm", {
      format: "markdown",
      redacted: true,
      filename: "session.md",
      content: "# hello",
    });
    expect(onExportConfirm).toHaveBeenCalledTimes(1);
    expect(onExportConfirm).toHaveBeenCalledWith({
      format: "markdown",
      redacted: true,
      filename: "session.md",
      content: "# hello",
    });

    // Malformed payloads are ignored safely.
    dispatchDetail(target, "metre-export-confirm", { filename: "", content: "x" });
    dispatchDetail(target, "metre-export-confirm", undefined);
    expect(onExportConfirm).toHaveBeenCalledTimes(1);

    // Throwing handler is swallowed safely.
    onExportConfirm.mockImplementationOnce(() => {
      throw new Error("download failed");
    });
    expect(() =>
      dispatchDetail(target, "metre-export-confirm", {
        format: "json",
        redacted: true,
        filename: "session.json",
        content: "{}",
      }),
    ).not.toThrow();

    handle.dispose();
    onExportConfirm.mockClear();
    dispatchDetail(target, "metre-export-confirm", {
      format: "markdown",
      redacted: true,
      filename: "after-dispose.md",
      content: "x",
    });
    expect(onExportConfirm).not.toHaveBeenCalled();
  });

  it("forwards metre-board-refresh safely and unsubscribes on dispose", () => {
    const target = new FakeShellTarget();
    const onBoardRefresh = vi.fn();
    const handle = bindLiveShellActions(target, {
      rpc: { request: vi.fn().mockResolvedValue({}) },
      getSelectedKey: () => null,
      setSelectedKey: vi.fn(),
      refreshSessions: vi.fn(),
      themeTarget: { setAttribute: vi.fn() },
      themeStorage: createMemoryStorage(),
      isThemeCurrentlyDark: () => false,
      onBoardRefresh,
    });

    dispatchDetail(target, "metre-board-refresh", undefined);
    expect(onBoardRefresh).toHaveBeenCalledTimes(1);

    // Throwing handler is safely contained and never crashes the shell.
    onBoardRefresh.mockImplementationOnce(() => {
      throw new Error("refresh failed");
    });
    expect(() => dispatchDetail(target, "metre-board-refresh", undefined)).not.toThrow();

    handle.dispose();
    onBoardRefresh.mockClear();
    dispatchDetail(target, "metre-board-refresh", undefined);
    expect(onBoardRefresh).not.toHaveBeenCalled();
  });

  it("invokes onOptimisticUserMessage synchronously with the exact sessionKey and idempotencyKey sent to chat.send", async () => {
    const target = new FakeShellTarget();
    const requestMock = vi.fn(async () => ({}));
    const onOptimisticUserMessage = vi.fn();
    let selectedKey: string | null = null;
    const handle = bindLiveShellActions(target, {
      rpc: { request: requestMock },
      getSelectedKey: () => selectedKey,
      setSelectedKey: (key) => {
        selectedKey = key;
      },
      createSessionKey: () => "agent:metre:fresh-w1",
      refreshSessions: vi.fn(async () => {}),
      themeTarget: { setAttribute: vi.fn() },
      themeStorage: createMemoryStorage(),
      isThemeCurrentlyDark: () => false,
      onOptimisticUserMessage,
    });

    dispatchDetail(target, "metre-send-message", { key: null, text: "  立刻回显  " });
    // Called synchronously before the async RPC settles.
    expect(onOptimisticUserMessage).toHaveBeenCalledTimes(1);
    const echoArg = onOptimisticUserMessage.mock.calls[0]?.[0] as {
      sessionKey: string;
      text: string;
      idempotencyKey: string;
    };
    expect(echoArg.sessionKey).toBe("agent:metre:fresh-w1");
    expect(echoArg.text).toBe("立刻回显");
    expect(echoArg.idempotencyKey.length).toBeGreaterThan(0);

    await vi.waitFor(() => expect(requestMock).toHaveBeenCalled());
    expect(requestMock).toHaveBeenCalledWith("chat.send", {
      sessionKey: "agent:metre:fresh-w1",
      message: "立刻回显",
      idempotencyKey: echoArg.idempotencyKey,
    });

    // A throwing optimistic callback must never block chat.send.
    onOptimisticUserMessage.mockImplementationOnce(() => {
      throw new Error("echo boom");
    });
    expect(() =>
      dispatchDetail(target, "metre-send-message", { key: "agent:metre:fresh-w1", text: "第二句" }),
    ).not.toThrow();
    await vi.waitFor(() => expect(requestMock).toHaveBeenCalledTimes(2));

    handle.dispose();
  });
});

describe("bindNotificationActions (K8-3 W12 notification-center wiring)", () => {
  function createHarness() {
    const target = new FakeShellTarget();
    let notificationState: NotificationState = EMPTY_NOTIFICATION_STATE;
    const repaint = vi.fn();
    const handle = bindNotificationActions(target, {
      getNotificationState: () => notificationState,
      setNotificationState: (next) => {
        notificationState = next;
      },
      repaint,
    });
    return {
      target,
      getNotificationState: () => notificationState,
      seedNotification: (notification: MetreNotification) => {
        notificationState = { items: [notification] };
      },
      repaint,
      handle,
    };
  }

  const SAMPLE_NOTIFICATION: MetreNotification = {
    id: "n1",
    kind: "approval_prompt",
    threadId: "agent:main:main",
    title: "待你审批",
    summary: "有新的待审批请求",
    createdAt: 0,
    read: false,
    count: 1,
  };

  it("marks a single notification read and repaints", () => {
    const { target, getNotificationState, seedNotification, repaint } = createHarness();
    seedNotification(SAMPLE_NOTIFICATION);
    dispatchDetail(target, "metre-notification-mark-read", { id: "n1" });
    expect(getNotificationState().items[0]!.read).toBe(true);
    expect(repaint).toHaveBeenCalledTimes(1);
  });

  it("ignores a mark-read event with no detail or a non-string id", () => {
    const { target, getNotificationState, seedNotification, repaint } = createHarness();
    seedNotification(SAMPLE_NOTIFICATION);
    dispatchDetail(target, "metre-notification-mark-read", undefined);
    dispatchDetail(target, "metre-notification-mark-read", { id: 42 });
    expect(getNotificationState().items[0]!.read).toBe(false);
    expect(repaint).not.toHaveBeenCalled();
  });

  it("marks all notifications read and repaints", () => {
    const { target, getNotificationState, seedNotification, repaint } = createHarness();
    seedNotification(SAMPLE_NOTIFICATION);
    dispatchDetail(target, "metre-notification-mark-all-read", undefined);
    expect(getNotificationState().items[0]!.read).toBe(true);
    expect(repaint).toHaveBeenCalledTimes(1);
  });

  it("clears a single notification by id and repaints", () => {
    const { target, getNotificationState, seedNotification, repaint } = createHarness();
    seedNotification(SAMPLE_NOTIFICATION);
    dispatchDetail(target, "metre-notification-clear", { id: "n1" });
    expect(getNotificationState().items).toStrictEqual([]);
    expect(repaint).toHaveBeenCalledTimes(1);
  });

  it("clears every notification and repaints", () => {
    const { target, getNotificationState, seedNotification, repaint } = createHarness();
    seedNotification(SAMPLE_NOTIFICATION);
    dispatchDetail(target, "metre-notification-clear-all", undefined);
    expect(getNotificationState().items).toStrictEqual([]);
    expect(repaint).toHaveBeenCalledTimes(1);
  });

  it("stops responding to every bound event once disposed", () => {
    const { target, getNotificationState, seedNotification, repaint, handle } = createHarness();
    seedNotification(SAMPLE_NOTIFICATION);
    handle.dispose();
    repaint.mockClear();
    dispatchDetail(target, "metre-notification-mark-read", { id: "n1" });
    dispatchDetail(target, "metre-notification-mark-all-read", undefined);
    dispatchDetail(target, "metre-notification-clear", { id: "n1" });
    dispatchDetail(target, "metre-notification-clear-all", undefined);
    expect(getNotificationState().items[0]!.read).toBe(false);
    expect(repaint).not.toHaveBeenCalled();
  });
});

describe("Phase 2b live-shell projections", () => {
  it("projects BoardControllerState across loading, ready, stale, and locked states", () => {
    const baseState: BoardControllerState = {
      status: "ready",
      snapshot: {
        generatedAt: 100,
        voices: [
          {
            threadId: "t1",
            parentThreadId: null,
            title: "主声部",
            model: "m1",
            external: false,
            provider: null,
            mark: "run",
            status: "running",
            doing: true,
            startedAt: 50,
            endedAt: null,
            requestAt: 60,
            usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3, points: 1 },
          },
        ],
        plan: [],
        pending: [
          { id: "p1", threadId: "t1", source: "approval", summary: "s1", createdAt: 1 },
          { id: "p2", threadId: "t1", source: "user_question", summary: "s2", createdAt: 2 },
        ],
        changes: [],
        measures: [],
        errors: [],
        usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3, points: 1 },
        rawCount: 1,
        lastSequence: 2,
      },
      lastUpdatedAt: 100,
      onlyPending: false,
      externalOnly: false,
      messageZh: null,
    };

    expect(projectBoardStateToEnsembleModel(baseState)).toEqual({
      voices: [
        {
          threadId: "t1",
          parentThreadId: null,
          title: "主声部",
          external: false,
          provider: null,
          mark: "run",
          endedAt: null,
        },
      ],
      pendingCount: 2,
      loading: false,
      stale: false,
      error: false,
    });
    expect(projectBoardStateToEnsembleModel({ ...baseState, status: "loading" }).loading).toBe(true);
    expect(projectBoardStateToEnsembleModel({ ...baseState, status: "stale" }).stale).toBe(true);
    expect(
      projectBoardStateToEnsembleModel({ ...baseState, status: "error", snapshot: null, messageZh: "x" }).error,
    ).toBe(true);
    expect(projectBoardStateToEnsembleModel({ ...baseState, status: "locked" })).toEqual({
      voices: [],
      pendingCount: 0,
      loading: false,
      stale: false,
    });
  });

  it("projects provider menu entries with brand-free Chinese labels and preserves valid selection", () => {
    const entries: readonly ProviderMenuEntry[] = [
      { provider: "claude", badge: "available", hintZh: "可用", canLaunchNow: true, models: [], capabilities: null },
      { provider: "codex", badge: "not-installed", hintZh: "未安装", canLaunchNow: false, models: [], capabilities: null },
    ];
    const initial = projectProvidersToEngineMenu(entries);
    expect(initial.selectedEngineId).toBe("built-in");
    expect(initial.engines.map((e) => ({ id: e.id, label: e.label, available: e.available }))).toEqual([
      { id: "built-in", label: "内置引擎", available: true },
      { id: "claude", label: "外部引擎 1", available: true },
      { id: "codex", label: "外部引擎 2", available: false },
    ]);

    // Preserves selection when still available.
    const preserved = projectProvidersToEngineMenu(entries, {
      ...initial,
      selectedEngineId: "claude",
      selectedModelId: "m-fast",
    });
    expect(preserved.selectedEngineId).toBe("claude");
    expect(preserved.selectedModelId).toBe("m-fast");

    // Falls back to built-in when selected provider becomes unavailable.
    const fallback = projectProvidersToEngineMenu(entries, {
      ...initial,
      selectedEngineId: "codex",
      selectedModelId: "m-x",
    });
    expect(fallback.selectedEngineId).toBe("built-in");
    expect(fallback.selectedModelId).toBeNull();
  });

  it("carries a provider's real models and capabilities onto its EngineDescriptor, gated by supportsModelSelection", () => {
    const entries: readonly ProviderMenuEntry[] = [
      {
        provider: "claude",
        badge: "available",
        hintZh: "可用",
        canLaunchNow: true,
        models: ["claude-opus-5-5", "claude-sonnet-5-5"],
        capabilities: {
          supportsEffort: false,
          supportsInterject: true,
          supportsModelSelection: true,
          supportsApproval: true,
        },
      },
      {
        provider: "antigravity",
        badge: "available",
        hintZh: "可用",
        canLaunchNow: true,
        models: [],
        capabilities: {
          supportsEffort: false,
          supportsInterject: false,
          supportsModelSelection: false,
          supportsApproval: true,
        },
      },
    ];
    const menu = projectProvidersToEngineMenu(entries);
    const claude = menu.engines.find((e) => e.id === "claude");
    expect(claude?.models).toEqual([
      { id: "claude-opus-5-5", label: "claude-opus-5-5" },
      { id: "claude-sonnet-5-5", label: "claude-sonnet-5-5" },
    ]);
    expect(claude?.capabilities).toEqual({
      supportsEffort: false,
      supportsInterject: true,
      supportsModelSelection: true,
      supportsApproval: true,
    });

    // antigravity has no selectable models at all -- its EngineDescriptor must
    // render an empty model list even though capabilities is non-null.
    const antigravity = menu.engines.find((e) => e.id === "antigravity");
    expect(antigravity?.models).toEqual([]);
    expect(antigravity?.capabilities?.supportsModelSelection).toBe(false);
  });

  it("maps theme and accessibility settings onto ResolvedThemeAttributes", () => {
    expect(
      resolveSettingsThemeAttributes("dark", {
        ...DEFAULT_METRE_SETTINGS,
        highContrast: true,
        reducedMotion: true,
      }),
    ).toEqual({ theme: "dark", contrast: "high", reducedMotion: "1" });
    expect(resolveSettingsThemeAttributes("light", DEFAULT_METRE_SETTINGS)).toEqual({
      theme: "light",
      contrast: "normal",
      reducedMotion: "0",
    });
    expect(
      resolveSettingsThemeAttributes("dark", {
        ...DEFAULT_METRE_SETTINGS,
        highContrast: false,
        reducedMotion: false,
      }),
    ).toEqual({ theme: "dark", contrast: "normal", reducedMotion: "0" });
    expect(
      resolveSettingsThemeAttributes("light", {
        ...DEFAULT_METRE_SETTINGS,
        highContrast: true,
        reducedMotion: false,
      }),
    ).toEqual({ theme: "light", contrast: "high", reducedMotion: "0" });
  });

  it("derives selected-session streaming state from sessions and unlocked board snapshots", () => {
    const idleBoard: BoardControllerState = {
      status: "ready",
      snapshot: null,
      lastUpdatedAt: 0,
      onlyPending: false,
      externalOnly: false,
      messageZh: null,
    };
    const runningVoiceBoard: BoardControllerState = {
      ...idleBoard,
      snapshot: {
        generatedAt: 100,
        voices: [
          {
            threadId: "agent:metre:s2",
            parentThreadId: null,
            title: "声部2",
            model: "m1",
            external: false,
            provider: null,
            mark: "run",
            status: "running",
            doing: true,
            startedAt: 50,
            endedAt: null,
            requestAt: 60,
            usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 },
          },
        ],
        plan: [],
        pending: [],
        changes: [],
        measures: [],
        errors: [],
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 },
        rawCount: 1,
        lastSequence: 1,
      },
    };

    expect(isSelectedSessionStreaming(null, [{ key: "agent:metre:s1", hasActiveRun: true }], idleBoard)).toBe(
      false,
    );
    expect(
      isSelectedSessionStreaming("agent:metre:s1", [{ key: "agent:metre:s1", hasActiveRun: true }], idleBoard),
    ).toBe(true);
    expect(
      isSelectedSessionStreaming(
        "agent:metre:s1",
        [{ key: "agent:metre:s1", activeRunIds: ["run-1"] }],
        idleBoard,
      ),
    ).toBe(true);
    expect(
      isSelectedSessionStreaming("agent:metre:s2", [{ key: "agent:metre:s2" }], runningVoiceBoard),
    ).toBe(true);
    // Unrelated running session does not mark selected session streaming.
    expect(
      isSelectedSessionStreaming("agent:metre:s1", [{ key: "agent:metre:s1" }], runningVoiceBoard),
    ).toBe(false);
    // Defense-in-depth: locked Metre state suppresses streaming even when sessions cached hasActiveRun.
    expect(
      isSelectedSessionStreaming(
        "agent:metre:s1",
        [{ key: "agent:metre:s1", hasActiveRun: true }],
        runningVoiceBoard,
        true,
      ),
    ).toBe(false);
    // Defense-in-depth: locked board never leaks streaming state from a stale snapshot.
    expect(
      isSelectedSessionStreaming(
        "agent:metre:s2",
        [{ key: "agent:metre:s2" }],
        { ...runningVoiceBoard, status: "locked" },
      ),
    ).toBe(false);
  });

  it("gates live approval queue visibility against Metre lock and empty queues", () => {
    const populated: ApprovalQueue = {
      primary: {
        id: "req-1",
        threadId: "agent:metre:s1",
        source: "exec_approval",
        state: "pending",
        createdAt: 100,
        payload: { command: "echo hi" },
        isDescendant: false,
      },
      queued: [],
    };
    expect(resolveVisibleApprovalQueue(populated, false)).toBe(populated);
    expect(resolveVisibleApprovalQueue(populated, true)).toBeNull();
    expect(resolveVisibleApprovalQueue({ primary: null, queued: [] }, false)).toBeNull();
    expect(resolveVisibleApprovalQueue(null, false)).toBeNull();
  });

  it("recognizes gateway approval and user-question thread event kinds without matching text deltas", () => {
    expect(isApprovalRelatedThreadEvent({ kind: "pending_request" })).toBe(true);
    expect(isApprovalRelatedThreadEvent({ kind: "pending_request.created" })).toBe(true);
    expect(isApprovalRelatedThreadEvent({ kind: "pending_request.resolved" })).toBe(true);
    expect(isApprovalRelatedThreadEvent({ kind: "exec_approval" })).toBe(true);
    expect(isApprovalRelatedThreadEvent({ kind: "user_question" })).toBe(true);
    expect(isApprovalRelatedThreadEvent({ kind: "assistant_delta" })).toBe(false);
    expect(isApprovalRelatedThreadEvent({ kind: "tool_call" })).toBe(false);
    expect(isApprovalRelatedThreadEvent({ kind: "session_replaced" })).toBe(false);
  });

  it("extracts secondary-pane voice thread IDs only when board is unlocked", () => {
    const unlockedBoard: BoardControllerState = {
      status: "ready",
      snapshot: {
        generatedAt: 100,
        voices: [
          {
            threadId: "agent:metre:voice-1",
            parentThreadId: null,
            title: "声部1",
            model: null,
            external: false,
            provider: null,
            mark: "run",
            status: "running",
            doing: true,
            startedAt: 1,
            endedAt: null,
            requestAt: null,
            usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 },
          },
          {
            threadId: "agent:metre:voice-2",
            parentThreadId: "agent:metre:voice-1",
            title: "声部2",
            model: null,
            external: false,
            provider: null,
            mark: "wait",
            status: "waiting",
            doing: false,
            startedAt: 2,
            endedAt: null,
            requestAt: 3,
            usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 },
          },
        ],
        plan: [],
        pending: [],
        changes: [],
        measures: [],
        errors: [],
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 },
        rawCount: 2,
        lastSequence: 2,
      },
      lastUpdatedAt: 100,
      onlyPending: false,
      externalOnly: false,
      messageZh: null,
    };

    expect(resolveSecondaryPaneThreadIds(unlockedBoard, false)).toEqual([
      "agent:metre:voice-1",
      "agent:metre:voice-2",
    ]);
    expect(resolveSecondaryPaneThreadIds(unlockedBoard, true)).toEqual([]);
    expect(resolveSecondaryPaneThreadIds({ ...unlockedBoard, status: "locked" }, false)).toEqual([]);
  });
});


// Leave the independently observed layout breakpoint in its wide state.
const inertMediaQuery = {
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
};

// Real bootstrap and real DOM; only the OS theme is driven by the fixture.
function browserDarkQuery(initialDark: boolean, api: "modern" | "legacy" = "modern") {
  let dark = initialDark;
  const listeners = new Set<() => void>();
  const add = vi.fn((listener: () => void) => {
    listeners.add(listener);
  });
  const remove = vi.fn((listener: () => void) => {
    listeners.delete(listener);
  });
  const query = {
    get matches() {
      return dark;
    },
    ...(api === "modern"
      ? {
          addEventListener: (_: string, listener: () => void) => add(listener),
          removeEventListener: (_: string, listener: () => void) => remove(listener),
        }
      : { addListener: add, removeListener: remove }),
  };
  return {
    matchMedia: vi.fn((media: string) => {
      return media === "(prefers-color-scheme: dark)" ? query : inertMediaQuery;
    }),
    listeners,
    add,
    remove,
    flip(next: boolean) {
      if (next === dark) {
        return;
      }
      dark = next;
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

function themePageHide(persisted: boolean): Event {
  return Object.assign(new Event("pagehide"), { persisted });
}

describe("bootstrap (system theme)", () => {
  const modeKey = "pk.metre.theme.mode";
  async function withThemeScenario(
    match: ((query: string) => unknown) | undefined,
    check: () => void | Promise<void>,
    options: { stored?: string; search?: string; query?: string } = {},
  ) {
    const prior = localStorage.getItem(modeKey);
    const html = document.documentElement;
    const attrs = ["data-theme", "data-contrast", "data-reduced-motion"] as const;
    const original = attrs.map((attr) => html.getAttribute(attr));
    vi.stubGlobal(
      "matchMedia",
      match
        ? (query: string) =>
            query === "(prefers-color-scheme: dark)" ? match(query) : inertMediaQuery
        : undefined,
    );
    if (options.stored === undefined) {
      localStorage.removeItem(modeKey);
    } else {
      localStorage.setItem(modeKey, options.stored);
    }
    history.replaceState(null, "", "/metre/" + (options.search ?? "?scenario=mw-home-recap" + (options.query ?? "")));
    const app = document.createElement("metre-app");
    document.body.append(app);
    try {
      await bootstrap();
      await check();
    } finally {
      window.dispatchEvent(themePageHide(false));
      app.remove();
      document.querySelector("metre-gallery-page")?.remove();
      Reflect.deleteProperty(window, "Pinkie");
      history.replaceState(null, "", "/");
      for (const [i, attr] of attrs.entries()) {
        const priorValue = original[i];
        if (priorValue === null || priorValue === undefined) {
          html.removeAttribute(attr);
        } else {
          html.setAttribute(attr, priorValue);
        }
      }
      if (prior === null) {
        localStorage.removeItem(modeKey);
      } else {
        localStorage.setItem(modeKey, prior);
      }
      vi.unstubAllGlobals();
    }
  }

  it.each(["modern", "legacy"] as const)(
    "starts dark, follows both directions, and cleans up the %s listener without changing preferences",
    async (api) => {
      const media = browserDarkQuery(true, api);
      await withThemeScenario(media.matchMedia, () => {
        const html = document.documentElement;
        expect(html.dataset.theme).toBe("dark");
        expect(media.listeners.size).toBe(1);
        media.flip(false);
        expect(html.dataset.theme).toBe("light");
        window.dispatchEvent(themePageHide(true));
        expect(media.listeners.size).toBe(1);
        media.flip(true);
        expect(html.dataset.theme).toBe("dark");
        expect(localStorage.getItem(modeKey)).toBeNull();
        window.dispatchEvent(themePageHide(false));
        expect(media.listeners.size).toBe(0);
        window.dispatchEvent(themePageHide(false));
        expect(media.remove).toHaveBeenCalledTimes(1);
        media.flip(false);
        expect(html.dataset.theme).toBe("dark");
      });
    },
  );

  it.each([
    { stored: "light", osDark: true, expected: "light" },
    { stored: "night", osDark: false, expected: "dark" },
  ])("keeps explicit $stored while the system changes", async ({ stored, osDark, expected }) => {
    const media = browserDarkQuery(osDark);
    await withThemeScenario(
      media.matchMedia,
      () => {
        expect(document.documentElement.dataset.theme).toBe(expected);
        media.flip(!osDark);
        media.flip(osDark);
        expect(document.documentElement.dataset.theme).toBe(expected);
        expect(localStorage.getItem(modeKey)).toBe(stored);
        expect(media.add).not.toHaveBeenCalled();
      },
      { stored },
    );
  });

  it("keeps an explicit scenario theme above a stored choice and media changes", async () => {
    const media = browserDarkQuery(false);
    await withThemeScenario(
      media.matchMedia,
      () => {
        expect(document.documentElement.dataset.theme).toBe("light");
        media.flip(true);
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(localStorage.getItem(modeKey)).toBe("night");
        expect(media.add).not.toHaveBeenCalled();
      },
      { stored: "night", query: "&theme=day" },
    );
  });

  it("keeps the gallery's default day capture pinned after an OS theme change", async () => {
    const media = browserDarkQuery(false);
    await withThemeScenario(
      media.matchMedia,
      () => {
        expect(document.querySelector("metre-gallery-page")).not.toBeNull();
        expect(document.documentElement.dataset.theme).toBe("light");
        media.flip(true);
        expect(document.documentElement.dataset.theme).toBe("light");
        expect(media.add).not.toHaveBeenCalled();
      },
      { search: "?gallery=1" },
    );
  });

  it("does not overwrite a manual choice made after system boot", async () => {
    const media = browserDarkQuery(true);
    await withThemeScenario(media.matchMedia, () => {
      expect(document.documentElement.dataset.theme).toBe("dark");
      localStorage.setItem(modeKey, "night");
      media.flip(false);
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(localStorage.getItem(modeKey)).toBe("night");
    });
  });

  it.each([
    undefined,
    () => {
      throw new Error("no media query");
    },
  ])("falls back to light if media is unavailable (%s)", async (match) => {
    await withThemeScenario(match, () => {
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(localStorage.getItem(modeKey)).toBeNull();
    });
  });
});

// Regression: live-mode bootstrap() used to hit a paint TDZ `ReferenceError`
// when `bindDiffWorkbenchLive`'s onChange / `setActiveThread(selectedKey)`
// ran before `paint` was declared.
describe("bootstrap (live mode)", () => {
  it("repaints the live model as the system theme changes without storing a choice", async () => {
    const media = browserDarkQuery(true);
    vi.stubGlobal("matchMedia", media.matchMedia);
    await withLiveApp(async (app) => {
      expect(app.model.theme).toBe("dark");
      media.flip(false);
      await app.updateComplete;
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(app.model.theme).toBe("light");
      media.flip(true);
      await app.updateComplete;
      expect(app.model.theme).toBe("dark");
      expect(window.localStorage.getItem("pk.metre.theme.mode")).toBeNull();
      window.dispatchEvent(themePageHide(false));
      expect(media.listeners.size).toBe(0);
    });
  });

  class FakeWebSocket {
    readyState = 0;
    readonly sent: string[] = [];
    readonly listenerTypes: string[] = [];
    send(data: string): void {
      this.sent.push(data);
    }
    close(): void {
      this.readyState = 3;
    }
    addEventListener(type: string): void {
      this.listenerTypes.push(type);
    }
  }

  async function withLiveApp(check: (app: MetreApp) => Promise<void>) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ metreWebEnabled: true, basePath: "/metre" }),
        }),
      ),
    );
    vi.stubGlobal("WebSocket", FakeWebSocket);
    history.replaceState(null, "", "/metre/?session=agent:metre:main");
    const app = document.createElement("metre-app") as MetreApp;
    document.body.append(app);
    try {
      await expect(bootstrap()).resolves.toBeUndefined();
      await check(app);
    } finally {
      window.dispatchEvent(new Event("beforeunload"));
      vi.clearAllTimers();
      vi.useRealTimers();
      vi.unstubAllGlobals();
      Reflect.deleteProperty(window, "Pinkie");
      history.replaceState(null, "", "/");
      document.body.innerHTML = "";
    }
  }

  it("ignores an older unlocked status after the live gate has locked", async () => {
    await withLiveApp(async (app) => {
      const status = { locked: true, unlocked: false, required: true, configured: true, lockedUntil: 0 };
      const current = { ok: true, status };
      let finish!: (value: typeof current) => void;
      const slow = new Promise<typeof current>((resolve) => { finish = resolve; });
      vi.spyOn(app.model.lockController!, "fetchStatus")
        .mockReturnValueOnce(slow)
        .mockResolvedValueOnce(current);
      app.model.onLockUnlocked!();
      app.model.onLockUnlocked!();
      await Promise.resolve();
      expect(app.model.locked).toBe(true);
      finish({ ok: true, status: { ...status, locked: false, unlocked: true } });
      await slow;
      expect(app.model.locked).toBe(true);
    });
  });

  it("propagates live lock changes to sidebar mutations", async () => {
    const { SidebarManagementBridge } = await import("./controllers/sidebar-management-bridge.js");
    const sync = vi.spyOn(SidebarManagementBridge.prototype, "setLocked");
    try {
      await withLiveApp(async (app) => {
        const fetch = vi.spyOn(app.model.lockController!, "fetchStatus");
        for (const locked of [true, false]) {
          fetch.mockResolvedValueOnce({
            ok: true,
            status: { locked, unlocked: !locked, required: true, configured: true, lockedUntil: 0 },
          });
          app.model.onLockUnlocked!();
          await Promise.resolve();
          expect(sync).toHaveBeenLastCalledWith(locked);
        }
      });
    } finally {
      sync.mockRestore();
    }
  });

  it("starts without a paint TDZ ReferenceError and paints app.model", async () => {
    await withLiveApp(async (app) => {
      await app.updateComplete;
      expect(app.model.connection).toBeDefined();
    });
  });

  it("routes live signals through the bell and applies all four notification actions", async () => {
    // Keep the real registrations and callbacks. Only deliver deterministic upstream
    // events in place of the fake WebSocket and board poller.
    const states = vi.spyOn(GatewayClient.prototype, "onState");
    const threads = vi.spyOn(GatewayClient.prototype, "onThreadEvent");
    const boards = vi.spyOn(LiveShellFacade.prototype, "onBoardStateChange");
    try {
      await withLiveApp(async (app) => {
        for (const [listener] of states.mock.calls) {
          listener("connected");
        }
        for (const [listener] of states.mock.calls) {
          listener("reconnecting");
        }
        for (const [listener] of threads.mock.calls) {
          listener({
            sequence: 1,
            threadId: "agent:metre:main",
            kind: "pending_request",
            reason: "Approval test",
          });
        }
        const usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 };
        for (const mark of ["run", "done", "done"] as const) {
          for (const [listener] of boards.mock.calls) {
            listener({
              status: "ready",
              lastUpdatedAt: 1,
              onlyPending: false,
              externalOnly: false,
              messageZh: null,
              snapshot: {
                generatedAt: 1,
                voices: [
                  {
                    threadId: "worker-1",
                    parentThreadId: null,
                    title: "Task test",
                    model: null,
                    external: false,
                    provider: null,
                    mark,
                    status: null,
                    doing: mark === "run",
                    startedAt: null,
                    endedAt: null,
                    requestAt: null,
                    usage,
                  },
                ],
                plan: [],
                pending: [],
                changes: [],
                measures: [],
                errors: [],
                usage,
                rawCount: 1,
                lastSequence: 1,
              },
            });
          }
        }
        expect(app.model.notifications?.map((item) => item.kind).toSorted()).toEqual([
          "approval_prompt",
          "disconnect_anomaly",
          "task_complete",
        ]);
        await app.updateComplete;
        const topbar = app.shadowRoot!.querySelector<MetreTopbar>("metre-topbar")!;
        await topbar.updateComplete;
        const badge = () => topbar.shadowRoot!.querySelector(".unread-badge")?.textContent;
        expect(badge()).toBe("3");
        const bell = topbar.shadowRoot!.querySelector<HTMLButtonElement>(".notifications-button")!;
        expect(app.shadowRoot!.querySelector("metre-notification-center")).toBeNull();
        bell.click();
        await app.updateComplete;
        const center = app.shadowRoot!.querySelector<MetreNotificationCenter>(
          "metre-notification-center",
        )!;
        await center.updateComplete;
        const panel = center.shadowRoot!;
        expect(panel.querySelectorAll('li[data-read="false"]')).toHaveLength(3);
        const settle = async () => {
          await app.updateComplete;
          await Promise.all([topbar.updateComplete, center.updateComplete]);
        };
        panel.querySelector<HTMLButtonElement>('li button[aria-label="标为已读"]')!.click();
        await settle();
        expect(badge()).toBe("2");
        expect(panel.querySelectorAll('li[data-read="true"]')).toHaveLength(1);
        const toolbarButtons = () =>
          Array.from(panel.querySelectorAll<HTMLButtonElement>(".toolbar button"));
        toolbarButtons()
          .find((btn) => btn.textContent?.includes("全部标为已读"))!
          .click();
        await settle();
        expect(badge()).toBeUndefined();
        expect(panel.querySelectorAll('li[data-read="true"]')).toHaveLength(3);
        const firstId = center.items[0]!.id;
        panel.querySelector<HTMLButtonElement>('li button[aria-label="清除"]')!.click();
        await settle();
        expect(center.items.map((item) => item.id)).not.toContain(firstId);
        expect(panel.querySelectorAll("li")).toHaveLength(2);
        toolbarButtons()
          .find((btn) => btn.textContent?.includes("清空"))!
          .click();
        await settle();
        expect(app.model.notifications).toEqual([]);
        expect(panel.querySelector('[role="status"]')?.textContent).toBe("暂无通知");
        bell.click();
        await app.updateComplete;
        expect(app.shadowRoot!.querySelector("metre-notification-center")).toBeNull();
      });
    } finally {
      states.mockRestore();
      threads.mockRestore();
      boards.mockRestore();
    }
  });
});
