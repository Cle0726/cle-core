// Bootstrap for the standalone Metre frontend. Reads the gateway-provided
// bootstrap config, opens the read-only session stream, and binds the shell.
//
// K8-3 core wiring: also resolves the theme/contrast/motion attributes
// (persisted settings + optional §5.3 scenario query override) and paints
// them onto <html> before the gateway connects, so the shell never flashes
// an unstyled or wrong-theme frame.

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
  type ScenarioThemeOverride,
} from "./styles/theme-controller.js";
import { readMetreSettings } from "./state/workspace-prefs-bridge.js";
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
 * in sync with later system-preference changes the controller observes. */
function bindTheme(): void {
  const settings = readMetreSettings(window.localStorage);
  const controller = createThemeController({
    contrastMode: settings.highContrast ? "high" : "normal",
    motionMode: settings.reducedMotion ? "reduced" : "normal",
    scenarioOverride: resolveScenarioThemeOverride(location.search),
  });
  applyThemeAttributes(document.documentElement, controller.getAttributes());
  controller.onChange((attrs) => applyThemeAttributes(document.documentElement, attrs));
}

export async function bootstrap(): Promise<void> {
  bindTheme();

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
    };
  };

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
  gateway.onThreadEvent((envelope: ThreadEventEnvelope) => {
    app.onThreadEvent(envelope);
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

  paint();
  gateway.start();

  window.Pinkie = { metreWeb: { version: "pr2d", ready: true } };
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  void bootstrap();
}
