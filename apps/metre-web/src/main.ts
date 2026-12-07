// Bootstrap for the standalone Metre frontend. Reads the gateway-provided
// bootstrap config, opens the read-only session stream, and binds the shell.
//
// K8-3 core wiring: also resolves the theme/contrast/motion attributes
// (persisted settings + optional §5.3 scenario query override) and paints
// them onto <html> before the gateway connects, so the shell never flashes
// an unstyled or wrong-theme frame.
//
// K8-3 Bootstrap Phase 2: keeps a live `theme` state in sync with
// <metre-topbar> (manual toggle and, short of an explicit persisted choice,
// system-preference changes); auto-mints a sessionKey for a new session's
// first send instead of silently dropping it; and wires the already-merged
// `LiveShellFacade` (#349) into the real-connect lifecycle.

import "./styles/tokens.css";
import "./styles/app-surface.css";
import "./styles/layout-shell.css";
import "./styles/motion.css";
import "./styles/theme-accessibility.css";
import "./components/metre-app.js";
import { MetreApp } from "./components/metre-app.js";
import { GatewayClient } from "./transport/gateway-client.js";
import type { SessionRow, SessionsListResult, ThreadEventEnvelope } from "./transport/rpc-types.js";
import { isSessionRow } from "./transport/rpc-types.js";
import {
  applyThemeAttributes,
  createThemeController,
  type AttributeTarget,
  type ScenarioThemeOverride,
  type ThemeMode,
} from "./styles/theme-controller.js";
import { readMetreSettings, type StorageLike } from "./state/workspace-prefs-bridge.js";
import { ThreadRpcClient } from "./transport/thread-rpc-client.js";
import { LiveShellFacade } from "./controllers/live-shell-facade.js";
import { loadScenarioFixture, parseScenarioQuery, type ScenarioQuerySuccess } from "./testing/scenario-loader.js";
import { buildScenarioAppSnapshot, type AppConnectionState, type AppSessionSummary } from "./testing/scenario-app-model.js";
import type { GatewayConnectionState } from "./transport/gateway-client.js";

interface MetreBootstrapConfig {
  readonly basePath: string;
  readonly assistantName?: string;
  readonly metreWebEnabled?: boolean;
}

declare global {
  interface Window {
    Pinkie?: { metreWeb?: { readonly version: string; readonly ready: boolean } };
  }
}

/**
 * Locates the gateway-provided bootstrap config next to the `/metre` prefix in
 * the current path. The gateway can serve the shell at a bare `/metre/` or
 * under an arbitrary base path (e.g. `/gateway/metre/sessions/1`), so the
 * config path must follow the same prefix.
 */
export function resolveBootstrapConfigPath(pathname: string): string {
  const marker = "/metre";
  const index = pathname.indexOf(marker);
  const base = index === -1 ? marker : pathname.slice(0, index + marker.length);
  return `${base}/control-ui-config.json`;
}

/**
 * Derives the gateway WebSocket URL from the bootstrap `basePath`. The gateway
 * bootstrap returns `${gatewayBasePath}/metre`, while the WebSocket endpoint
 * lives at `${gatewayBasePath}`, so the trailing `/metre` segment is removed.
 */
export function resolveWebSocketUrl(
  basePath: string,
  loc: Pick<Location, "protocol" | "host"> = location,
): string {
  const scheme = loc.protocol === "https:" ? "wss:" : "ws:";
  const trimmed = basePath.replace(/\/+$/, "");
  const gatewayPath = trimmed.endsWith("/metre")
    ? trimmed.slice(0, -"/metre".length).replace(/\/+$/, "")
    : trimmed;
  return `${scheme}//${loc.host}${gatewayPath || "/"}`;
}

/**
 * Extracts an optional bootstrap auth token from the URL hash (`#token=...`,
 * preferred) or query string (`?token=...`) and reports params to scrub. The
 * token must never be left in the address bar (history/backups/screenshots).
 */
export function extractBootstrapToken(loc: Pick<Location, "hash" | "search">): {
  readonly token?: string;
  readonly cleanHash: string;
  readonly cleanSearch: string;
  readonly changed: boolean;
} {
  const hash = loc.hash.startsWith("#") ? loc.hash.slice(1) : loc.hash;
  const hashParams = new URLSearchParams(hash);
  const searchParams = new URLSearchParams(loc.search);
  const fromHash = hashParams.get("token")?.trim() ?? "";
  const fromSearch = searchParams.get("token")?.trim() ?? "";
  const token = fromHash || fromSearch || undefined;
  const changed = hashParams.has("token") || searchParams.has("token");
  if (changed) {
    hashParams.delete("token");
    searchParams.delete("token");
  }
  const cleanHash = hashParams.toString();
  const cleanSearch = searchParams.toString();
  return {
    ...(token ? { token } : {}),
    cleanHash: cleanHash ? `#${cleanHash}` : "",
    cleanSearch: cleanSearch ? `?${cleanSearch}` : "",
    changed,
  };
}

async function readBootstrap(): Promise<MetreBootstrapConfig> {
  try {
    const response = await fetch(resolveBootstrapConfigPath(location.pathname), {
      cache: "no-cache",
    });
    if (!response.ok) {
      throw new Error(`bootstrap ${response.status}`);
    }
    const payload = (await response.json()) as Record<string, unknown>;
    return {
      basePath: typeof payload.basePath === "string" ? payload.basePath : "",
      assistantName: typeof payload.assistantName === "string" ? payload.assistantName : undefined,
      metreWebEnabled: payload.metreWebEnabled === true,
    };
  } catch {
    return { basePath: "", metreWebEnabled: false };
  }
}

/**
 * Builds the §5.3 scenario theme override from the URL's query string.
 *
 * `parseScenarioQuery` always returns a concrete `theme`/`reducedMotion`/
 * `highContrast` value (e.g. "day"/false/false) even when the corresponding
 * query param is entirely absent -- those are production defaults, not a
 * sentinel for "the URL said nothing". Blindly forwarding its result as a
 * `ScenarioThemeOverride` would therefore silently override the user's
 * persisted settings on every normal, param-less load. This checks the raw
 * `URLSearchParams` presence of each param independently, so only a param
 * the URL actually names is ever forwarded as an override.
 *
 * Exported (rather than kept private) purely so this one piece of new,
 * pure, easy-to-get-silently-wrong logic is directly unit-testable without
 * mounting the whole bootstrap -- same rationale as the pure helpers
 * exported from components/metre-app.ts.
 */
export function resolveScenarioThemeOverride(search: string): ScenarioThemeOverride {
  const parsed = parseScenarioQuery(search);
  if (!parsed.ok) {
    return {};
  }
  const params = new URLSearchParams(search);
  const override: {
    theme?: "day" | "night";
    reducedMotion?: boolean;
    highContrast?: boolean;
  } = {};
  if (params.has("theme")) {
    override.theme = parsed.theme;
  }
  if (params.has("reducedMotion")) {
    override.reducedMotion = parsed.reducedMotion;
  }
  if (params.has("highContrast")) {
    override.highContrast = parsed.highContrast;
  }
  return override;
}

/**
 * Maps a scenario's connection state onto the gateway's own enum. Scenario
 * snapshots never observe "connecting" (no §5.3 scenario fixes content for
 * that transient -- see scenario-app-model.ts's buildSessionsAndTimeline),
 * so only the two steady states plus the one recovery state `mw-offline-
 * recover` uses are mapped; the switch is exhaustive over the narrower
 * `AppConnectionState` so an added scenario state fails to compile here
 * instead of silently falling through.
 */
export function mapScenarioConnectionState(state: AppConnectionState): GatewayConnectionState {
  switch (state) {
    case "online":
      return "connected";
    case "reconnecting":
      return "reconnecting";
    case "offline":
      return "disconnected";
  }
}

/**
 * Maps a scenario's session summaries onto the real `SessionRow[]` shape
 * `metre-app.ts` renders. Only `key`/`label` are populated -- scenario
 * fixtures carry no spawnedBy/model/activeRunIds data, and `metre-app.ts`'s
 * current render path (sidebar list, connection banner, selected/empty
 * stage switch) reads none of those optional fields, so leaving them
 * undefined does not under-render anything it would otherwise show.
 */
export function mapScenarioSessions(sessions: readonly AppSessionSummary[]): readonly SessionRow[] {
  return sessions.map((session) => ({ key: session.key, label: session.labelZh }));
}

/**
 * §5.3 scenario-mode bootstrap: skips the gateway entirely (no WebSocket
 * connection, no `/metre/control-ui-config.json` fetch) and renders a
 * frozen, deterministic snapshot instead, for the screenshot/capture
 * harness in tools/pr-shots/metre-web-suite.mjs.
 *
 * Only `sessions`/`connection`/`selectedKey` are mapped onto `app.model`.
 * `buildScenarioAppSnapshot` also produces richer per-scenario UI-slot
 * models (recapBar/tempoChip/engineMenu/workbench/approvalQueue/askUser/
 * ensemble/compare/diff/offline/lockCurtain) but `metre-app.ts`'s current
 * render() has no mount point for any of them yet (see that file's header
 * -- only sidebar/timeline/offline-banner/telemetry/recap are wired, and
 * recap's own model shape there is a different, incompatible
 * `RecapBarModel` than the one this module projects) -- fabricating a
 * render path for those slots here would be exactly the kind of unverified
 * wiring this change intentionally avoids. Left for a dedicated slice.
 *
 * Awaits `updateComplete` before signaling ready so a capture script can
 * never screenshot a pre-render frame.
 */
async function bootstrapScenario(
  app: MetreApp,
  scenarioId: NonNullable<ScenarioQuerySuccess["scenarioId"]>,
  query: ScenarioQuerySuccess,
): Promise<void> {
  const loaded = loadScenarioFixture(scenarioId, {
    theme: query.theme,
    reducedMotion: query.reducedMotion,
    highContrast: query.highContrast,
    viewportHint: query.viewportHint,
  });
  const snapshot = buildScenarioAppSnapshot(loaded);

  app.model = {
    sessions: mapScenarioSessions(snapshot.sessions),
    connection: mapScenarioConnectionState(snapshot.connectionState),
    selectedKey: snapshot.selectedKey,
  };

  await app.updateComplete;
  window.Pinkie = { metreWeb: { version: "pr2d", ready: true } };
}

/** Paints the resolved theme/contrast/motion attributes onto <html>, from
 * persisted settings plus any §5.3 scenario query override, and keeps them
 * in sync with later system-preference changes the controller observes.
 *
 * The theme axis itself now also reads the day/night choice persisted at
 * `pk.metre.theme.mode` (the same key `bindLiveShellActions`'s topbar toggle
 * writes -- see `resolveStoredThemeMode`) so a reload genuinely keeps the
 * user's last explicit choice instead of re-deriving it from the OS
 * preference every time. A `?theme=` scenario override still wins outright
 * over this persisted mode -- `resolveThemeAttributes` already applies the
 * override after the mode/system resolution, and nothing here touches that
 * precedence.
 *
 * K8-3 Bootstrap Phase 2: the live `controller.onChange` subscription (fired
 * on a later system-preference change) must not clobber a choice the user
 * made explicitly in the meantime -- `isStoredThemeModeSet` short-circuits
 * the repaint once `pk.metre.theme.mode` holds one of the four recognized
 * tokens. Otherwise the repaint proceeds and the optional `notifyThemeChange`
 * callback lets `bootstrap()` keep its own `theme` state (and
 * `<metre-app>`'s model) in sync with the genuinely system-driven change. */
function bindTheme(notifyThemeChange?: (theme: "light" | "dark") => void): "light" | "dark" {
  const settings = readMetreSettings(window.localStorage);
  const controller = createThemeController({
    themeMode: resolveStoredThemeMode(window.localStorage),
    contrastMode: settings.highContrast ? "high" : "normal",
    motionMode: settings.reducedMotion ? "reduced" : "normal",
    scenarioOverride: resolveScenarioThemeOverride(location.search),
  });
  const initialAttrs = controller.getAttributes();
  applyThemeAttributes(document.documentElement, initialAttrs);
  controller.onChange((attrs) => {
    if (isStoredThemeModeSet(window.localStorage)) {
      // An explicit choice (e.g. the topbar toggle) was persisted after this
      // controller resolved its initial "system" mode -- a later system
      // preference change must defer to that manual choice, not overwrite it.
      return;
    }
    applyThemeAttributes(document.documentElement, attrs);
    notifyThemeChange?.(attrs.theme);
  });
  return initialAttrs.theme;
}

/** Minimal structural RPC port `bindLiveShellActions` needs for `chat.send`/`chat.abort` --
 * satisfied by the real `GatewayClient` (whose `request()` matches this shape) or any test
 * double, so this module never imports `GatewayClient` itself and stays decoupled from its
 * concrete connect/reconnect machinery. */
export interface LiveShellRpc {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

/** Minimal structural event-target port `bindLiveShellActions` needs -- satisfied by any real
 * DOM `EventTarget` (including `<metre-app>`) or a plain test double, so this module never
 * touches global `window`/`document` to find its target. */
export interface LiveShellEventTarget {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

export interface LiveShellActionPorts {
  /** Generic RPC port for the built-in-session `chat.send`/`chat.abort` gateway methods --
   * `ThreadRpcClient` does not wrap these (it is scoped to thread-events/pending/exec-approvals/
   * metre-guard), so this bypasses it and talks to the gateway directly, matching how `chat.send`
   * actually ships on the wire (sessionKey/message/idempotencyKey). */
  readonly rpc: LiveShellRpc;
  /** Wraps `pinkie.guard.metreLock` for the topbar lock button. Optional so a host that has not
   * wired Metre-guard yet (or a test that does not care about locking) can omit it; the lock
   * action is then a safe no-op rather than a crash. */
  readonly threadRpc?: ThreadRpcClient;
  readonly getSelectedKey: () => string | null;
  /** Mirrors a session-selection change back into the host's own URL/model state, the same way
   * the existing `metre-session-jump` listener does; `null` clears the selection (new session). */
  readonly setSelectedKey: (key: string | null) => void;
  readonly refreshSessions: () => void | Promise<void>;
  /** Where the resolved `data-theme` attribute is painted -- `document.documentElement` in the
   * real bootstrap, a plain object in tests. */
  readonly themeTarget: AttributeTarget;
  /** Where the day/night choice persists across reloads -- `window.localStorage` in the real
   * bootstrap, an in-memory stub (see `workspace-prefs-bridge.ts`'s `createMemoryStorage`) in
   * tests. A dedicated key, not `workspace-prefs-bridge.ts`'s `MetreSettingsState` blob, because
   * that state has no theme field yet (only contrast/motion/send-key/grayscale) and this slice
   * must not modify that file to add one. */
  readonly themeStorage: StorageLike;
  /** Reads whether the dark theme is currently actually painted (`document.documentElement`'s
   * `data-theme` attribute in the real bootstrap). Used only as `handleThemeToggle`'s first-click
   * fallback -- when `pk.metre.theme.mode` has never been written yet, the toggle must flip from
   * whatever is genuinely on screen (which may already be dark, e.g. from a dark OS preference)
   * rather than assuming a "day" baseline, or a dark-system user's first click would flip the
   * stored preference to night while leaving the screen exactly as dark as before. Injected so
   * this stays testable without touching `document` directly (see main.test.ts). */
  readonly isThemeCurrentlyDark: () => boolean;
  /** Mints a new session key when a send has no session to address yet (the new session's first
   * message). Defaults to `"agent:metre:" + randomIdempotencyKey()` when omitted -- matching the
   * backend `pinkie-metre-lock` / `resolveSessionAgentId` contract (`/^agent:metre(?::|$)/i`) --
   * see `defaultCreateSessionKey` and `handleSendMessage`. Injected so a test can assert on a
   * fixed generated key without depending on `crypto.randomUUID`. */
  readonly createSessionKey?: () => string;
  /** Notifies the host that the resolved theme changed (the topbar toggle flipped it), so it can
   * repaint `app.model.theme` and keep the topbar's day/night icon and `aria-label` in sync with
   * what was actually painted onto `themeTarget`. Optional so a host/test that does not care can
   * omit it; the toggle itself never depends on this being present. */
  readonly onThemeChanged?: (theme: "light" | "dark") => void;
}

export interface LiveShellActionHandle {
  /** Removes every listener this call registered. Idempotent. */
  dispose(): void;
}

const LIVE_SHELL_THEME_STORAGE_KEY = "pk.metre.theme.mode";

/** Raw, fail-safe read of the persisted theme-mode value. `null` covers both
 * "never written" and a storage access failure -- callers treat those the
 * same way (defer to system/DOM, never throw), matching
 * workspace-prefs-bridge.ts's own fail-safe-read contract. */
function readRawThemeMode(storage: StorageLike): string | null {
  try {
    return storage.getItem(LIVE_SHELL_THEME_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** True only once an explicit choice was actually persisted -- i.e. the
 * stored value is one of the four recognized tokens. `handleThemeToggle`
 * uses this to tell "the user toggled before" apart from "first click
 * ever", since only the latter must fall back to the painted DOM theme
 * instead of assuming a "day" baseline (see that function and the file
 * header's K8-3 note). Exported so `bindTheme`'s own guard (see its doc
 * comment) and this file's tests can use the exact same check. */
export function isStoredThemeModeSet(storage: StorageLike): boolean {
  const raw = readRawThemeMode(storage);
  return raw === "light" || raw === "dark" || raw === "day" || raw === "night";
}

function readStoredThemeIsNight(storage: StorageLike): boolean {
  const raw = readRawThemeMode(storage);
  return raw === "night" || raw === "dark";
}

function writeStoredThemeIsNight(storage: StorageLike, isNight: boolean): void {
  try {
    storage.setItem(LIVE_SHELL_THEME_STORAGE_KEY, isNight ? "night" : "day");
  } catch {
    // Best-effort persistence only, matching workspace-prefs-bridge.ts's writeRaw contract.
  }
}

/**
 * Maps the value persisted at `pk.metre.theme.mode` onto the `ThemeMode`
 * contract `createThemeController` expects, for `bindTheme`'s initial-paint
 * resolution. Accepts both the legacy `"day"`/`"night"` tokens
 * `bindLiveShellActions`'s topbar toggle writes and the controller's own
 * `"light"`/`"dark"` vocabulary, so either persistence scheme round-trips.
 * A missing key, or any other value (storage failure, corrupted/legacy
 * data), defers to `"system"` -- the same default `bindTheme` already used
 * before this slice, now reached only when nothing valid was persisted.
 */
export function resolveStoredThemeMode(storage: StorageLike): ThemeMode {
  const raw = readRawThemeMode(storage);
  if (raw === "light" || raw === "day") {
    return "light";
  }
  if (raw === "dark" || raw === "night") {
    return "dark";
  }
  return "system";
}

/** A per-send idempotency key. `crypto.randomUUID` when available (real browsers); a
 * timestamp+random fallback otherwise so this never throws in an environment without it. */
function randomIdempotencyKey(): string {
  const cryptoLike = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoLike?.randomUUID) {
    return cryptoLike.randomUUID();
  }
  return `turn-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Default `createSessionKey` port implementation: an `"agent:metre:"`-prefixed key built
 * from a fresh idempotency token, matching `pinkie-metre-lock` (`/^agent:metre(?::|$)/i`) and
 * `resolveSessionAgentId` (`agent:<agentId>:...`), used by `handleSendMessage` whenever a send
 * has no existing session to address and the host did not inject its own generator. */
function defaultCreateSessionKey(): string {
  return `agent:metre:${randomIdempotencyKey()}`;
}

/** Normalizes a possibly-null/empty session key to `null`, so both an absent event key and an
 * empty-string one are treated the same way by `handleSendMessage`'s existing-session check. */
function normalizeSessionKey(key: string | null | undefined): string | null {
  return key && key.length > 0 ? key : null;
}

/**
 * Binds the five real-connect-mode shell actions `<metre-app>` bubbles
 * (`metre-send-message`, `metre-abort-turn`, `metre-new-session`,
 * `metre-topbar-theme-toggle`, `metre-topbar-lock`) to the live gateway, decoupled from global
 * `window`/`document` via `ports` so it is directly unit-testable (see main.test.ts) and callable
 * from `bootstrap()`'s real-connect path unchanged.
 *
 * Every handler swallows its own errors -- a failed send/abort/lock must never surface as an
 * uncaught exception or crash the shell; there is no error-surfacing UI slot for this PR.
 */
export function bindLiveShellActions(
  target: LiveShellEventTarget,
  ports: LiveShellActionPorts,
): LiveShellActionHandle {
  const handleSendMessage = (event: Event): void => {
    const detail = (event as CustomEvent<{ key: string | null; text: string }>).detail;
    if (!detail || typeof detail.text !== "string") {
      return;
    }
    const text = detail.text.trim();
    if (!text) {
      return;
    }
    const eventKey = normalizeSessionKey(detail.key);
    const existingKey = eventKey ?? normalizeSessionKey(ports.getSelectedKey());
    const sessionKey = existingKey ?? (ports.createSessionKey ?? defaultCreateSessionKey)();
    if (!existingKey) {
      // New session's first message: no session to address yet. Mint one and select it *before*
      // sending -- updates the selection state, URL `?session=`, and UI repaint -- so the send is
      // never silently dropped (K8-3 Bootstrap Phase 2) and a refresh/share keeps pointing at it.
      ports.setSelectedKey(sessionKey);
    }
    void ports.rpc
      .request("chat.send", {
        sessionKey,
        message: text,
        idempotencyKey: randomIdempotencyKey(),
      })
      .then(() => ports.refreshSessions())
      .catch(() => {
        // Safe fallback: no error-surfacing UI slot for a failed send yet.
      });
  };

  const handleAbortTurn = (event: Event): void => {
    const detail = (event as CustomEvent<{ key: string | null }>).detail;
    const sessionKey = detail?.key ?? null;
    if (!sessionKey) {
      return;
    }
    void ports.rpc.request("chat.abort", { sessionKey }).catch(() => {
      // Safe fallback: no error-surfacing UI slot for a failed abort yet.
    });
  };

  const handleNewSession = (): void => {
    ports.setSelectedKey(null);
  };

  const handleThemeToggle = (): void => {
    const currentIsNight = isStoredThemeModeSet(ports.themeStorage)
      ? readStoredThemeIsNight(ports.themeStorage)
      : ports.isThemeCurrentlyDark();
    const next = !currentIsNight;
    writeStoredThemeIsNight(ports.themeStorage, next);
    ports.themeTarget.setAttribute("data-theme", next ? "dark" : "light");
    ports.onThemeChanged?.(next ? "dark" : "light");
  };

  const handleLock = (): void => {
    if (!ports.threadRpc) {
      return;
    }
    void ports.threadRpc.metreLock().catch(() => {
      // Safe fallback: no error-surfacing UI slot for a failed lock call yet.
    });
  };

  target.addEventListener("metre-send-message", handleSendMessage);
  target.addEventListener("metre-abort-turn", handleAbortTurn);
  target.addEventListener("metre-new-session", handleNewSession);
  target.addEventListener("metre-topbar-theme-toggle", handleThemeToggle);
  target.addEventListener("metre-topbar-lock", handleLock);

  return {
    dispose(): void {
      target.removeEventListener("metre-send-message", handleSendMessage);
      target.removeEventListener("metre-abort-turn", handleAbortTurn);
      target.removeEventListener("metre-new-session", handleNewSession);
      target.removeEventListener("metre-topbar-theme-toggle", handleThemeToggle);
      target.removeEventListener("metre-topbar-lock", handleLock);
    },
  };
}

export async function bootstrap(): Promise<void> {
  // Current effective theme, fed into `app.model.theme` from `paint()` below so
  // <metre-topbar>'s day/night icon and aria-label always reflect what is
  // actually painted on <html> -- initialized directly from `bindTheme()`'s
  // resolved initial attributes so a persisted night mode or dark OS theme is
  // reflected on the very first paint. `requestRepaint` is wired to the real
  // `paint` once it exists below; `bindTheme`'s callback can fire before that
  // (e.g. in scenario mode, which returns early) so it stays optional.
  let requestRepaint: (() => void) | null = null;
  let theme: "light" | "dark" = bindTheme((next) => {
    theme = next;
    requestRepaint?.();
  });

  const app = document.querySelector<MetreApp>("metre-app");
  if (!app) {
    return;
  }

  // §5.3 scenario mode: a `?scenario=<id>` query param with a recognized
  // id takes over the bootstrap entirely (no gateway, no WebSocket) for
  // the screenshot/capture harness. An unrecognized `scenario` value, or
  // any other parseScenarioQuery failure, falls through to the normal
  // live-gateway bootstrap below rather than failing closed -- a typo'd
  // query param should never brick the real app.
  const scenarioQuery = parseScenarioQuery(location.search);
  if (scenarioQuery.ok && scenarioQuery.scenarioId !== null) {
    await bootstrapScenario(app, scenarioQuery.scenarioId, scenarioQuery);
    return;
  }

  const config = await readBootstrap();
  const tokenInfo = extractBootstrapToken(location);
  if (tokenInfo.changed) {
    history.replaceState(
      null,
      "",
      `${location.pathname}${tokenInfo.cleanSearch}${tokenInfo.cleanHash}`,
    );
  }

  const gateway = new GatewayClient({
    socketFactory: {
      connect: (url: string) => {
        const ws = new WebSocket(url);
        return {
          get readyState() {
            return ws.readyState;
          },
          send: (data: string) => ws.send(data),
          close: () => ws.close(),
          addEventListener: (
            type: string,
            listener: (event?: { readonly data?: unknown }) => void,
          ) => {
            ws.addEventListener(type, (event) => {
              listener(type === "message" ? { data: (event as MessageEvent).data } : undefined);
            });
          },
        };
      },
    },
    scheduler: {
      setTimeout: (fn, delayMs) => window.setTimeout(fn, delayMs),
      clearTimeout: (handle) => window.clearTimeout(handle as number),
    },
    url: resolveWebSocketUrl(config.basePath, location),
    ...(tokenInfo.token ? { token: tokenInfo.token } : {}),
    platform: typeof navigator !== "undefined" && navigator.platform ? navigator.platform : "web",
  });

  let sessions: readonly SessionRow[] = [];
  let selectedKey: string | null = new URLSearchParams(location.search).get("session");

  const paint = () => {
    app.model = {
      sessions,
      connection: gateway.getState(),
      selectedKey,
      rpc: gateway,
      onManualRetry: () => gateway.start(),
      theme,
    };
  };
  requestRepaint = paint;

  const refreshSessions = async () => {
    try {
      const payload = (await gateway.request("sessions.list", {})) as SessionsListResult;
      sessions = (payload.sessions ?? []).filter(isSessionRow);
      paint();
    } catch {
      // PR-1 keeps last known tree on transient read failure.
    }
  };

  gateway.onState((state) => {
    paint();
    if (state === "connected") {
      void refreshSessions();
    }
  });
  gateway.onEvent((event) => {
    if (event.event === "sessions.changed") {
      void refreshSessions();
    }
  });

  // K8-3/K8-4 live-shell data facade (#349): composes provider-availability
  // and metre-board state under the gateway's own connection lifecycle.
  const liveFacade = new LiveShellFacade({ rpc: gateway, connection: gateway });
  liveFacade.hostConnected();

  gateway.onThreadEvent((envelope: ThreadEventEnvelope) => {
    app.onThreadEvent(envelope);
    liveFacade.notifyThreadEvent();
  });

  // The shell owns sidebar selection changes locally (keyboard jump/cycle,
  // click); reflect them back into the URL and the model it was given so a
  // later refresh/share keeps pointing at the same session.
  app.addEventListener("metre-session-jump", (event) => {
    const detail = (event as CustomEvent<{ key: string }>).detail;
    if (!detail || typeof detail.key !== "string") {
      return;
    }
    selectedKey = detail.key;
    const url = new URL(location.href);
    url.searchParams.set("session", detail.key);
    history.replaceState(null, "", url);
    paint();
  });

  const threadRpc = new ThreadRpcClient({
    rpc: gateway,
    getConnectionState: () => gateway.getState(),
  });

  const actionsHandle = bindLiveShellActions(app, {
    rpc: gateway,
    threadRpc,
    getSelectedKey: () => selectedKey,
    setSelectedKey: (key) => {
      selectedKey = key;
      const url = new URL(location.href);
      if (key) {
        url.searchParams.set("session", key);
      } else {
        url.searchParams.delete("session");
      }
      history.replaceState(null, "", url);
      paint();
    },
    refreshSessions: () => refreshSessions(),
    themeTarget: document.documentElement,
    themeStorage: window.localStorage,
    isThemeCurrentlyDark: () => document.documentElement.dataset.theme === "dark",
    onThemeChanged: (next) => {
      theme = next;
      paint();
    },
  });

  const disposeLiveShell = () => {
    liveFacade.dispose();
    actionsHandle.dispose();
  };
  window.addEventListener("pagehide", disposeLiveShell);
  window.addEventListener("beforeunload", disposeLiveShell);

  paint();
  gateway.start();

  window.Pinkie = { metreWeb: { version: "pr2d", ready: true } };
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  void bootstrap();
}
