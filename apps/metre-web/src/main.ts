import type { MetreBoardOpenPatchDetail } from "./components/ensemble/metre-measures-patches-card.js";
import { createExternalEngineDispatch, describeDispatchError } from "./controllers/external-engine-dispatch.js";
import { bindCompareLive } from "./controllers/compare-live-wire.js";
import { bindDiffWorkbenchLive } from "./controllers/diff-workbench-wire.js";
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
import type { SessionRow, ThreadEventEnvelope } from "./transport/rpc-types.js";
import { bindSessionListSync } from "./controllers/session-list-sync.js";
import {
  applyThemeAttributes,
  createThemeController,
  type AttributeTarget,
  type MediaPreferenceSource,
  type ResolvedThemeAttributes,
  type ScenarioThemeOverride,
  type ThemeMode,
} from "./styles/theme-controller.js";
import {
  readMetreSettings,
  writeMetreSettings,
  type StorageLike,
} from "./state/workspace-prefs-bridge.js";
import { ThreadRpcClient } from "./transport/thread-rpc-client.js";
import { ThreadReconnectCatchup } from "./transport/reconnect-catchup.js";
import { LiveShellFacade } from "./controllers/live-shell-facade.js";
import { createBoundComposerWiring, type ComposerLiveWiring } from "./controllers/composer-live-wiring.js";
import {
  SidebarManagementBridge,
  type SidebarSessionRow,
} from "./controllers/sidebar-management-bridge.js";
import type { SidebarActionsPort } from "./components/metre-app.js";
import { createSafetyLivePort } from "./controllers/safety-live-port.js";
import type { BoardControllerState } from "./controllers/board-controller.js";
import type { ProviderMenuEntry } from "./controllers/provider-availability-controller.js";
import type { EnsembleBoardModel } from "./components/ensemble/metre-ensemble-board.js";
import type { EngineDescriptor, EngineMenuState } from "./components/engine-menu/engine-menu-state.js";
import { buildExternalBridgePolicy } from "./components/permissions/external-perm-wiring.js";
import type { RuntimeModeId } from "./components/permissions/perm-policy.js";
import type { MetreSettingsState } from "./components/settings/settings-store.js";
import type { ExportConfirmDetail } from "./components/export/metre-export-dialog.js";
import { ApprovalController } from "./components/approval/approval-controller.js";
import type { ApprovalQueue } from "./components/approval/approval-queue-store.js";
import {
  describeSubagentStopError,
  describeSubagentStopReply,
  type SubagentStopDetail,
} from "./components/thread/subagent-stop.js";
import {
  MetreLockController,
  type MetreLockStatus,
} from "./components/approval/metre-lock-controller.js";
import { loadScenarioFixture, parseScenarioQuery, type ScenarioQuerySuccess } from "./testing/scenario-loader.js";
import { buildScenarioAppSnapshot, type AppConnectionState, type AppSessionSummary } from "./testing/scenario-app-model.js";
import { buildClassicUrl, isClassicTargetMode } from "./state/classic-switch.js";
import type { GatewayConnectionState } from "./transport/gateway-client.js";
import { notifyBackground } from "./components/notifications/desktop-notify-bridge.js";
import {
  enqueueNotification,
  markNotificationRead,
  markAllNotificationsRead,
  clearNotification,
  clearAllNotifications,
  EMPTY_NOTIFICATION_STATE,
  type NotificationState,
  type NotificationKind,
} from "./components/notifications/notification-store.js";
import { redactNotifications } from "./components/notifications/notification-redactor.js";
import {
  isDisconnectAnomalyTransition,
  isApprovalPromptThreadEvent,
  detectTaskCompletions,
  notificationEventTitle,
} from "./components/notifications/notification-triggers.js";
import type { MetreBoardMarkView } from "./controllers/board-controller.js";
import { parseGalleryQuery, type GalleryQuerySuccess } from "./testing/gallery/gallery-fixtures.js";
import type { MetreGalleryPage } from "./testing/gallery/gallery-page.js";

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

const BUILT_IN_ENGINE_ID = "built-in";

/**
 * Projects `BoardControllerState` from `LiveShellFacade` (#342/#349) onto
 * `<metre-ensemble-board>`'s `EnsembleBoardModel`. Defense-in-depth: while
 * locked, voices and pendingCount are always cleared even if a stale snapshot
 * reference were supplied.
 */
export function projectBoardStateToEnsembleModel(state: BoardControllerState): EnsembleBoardModel {
  if (state.status === "locked") {
    return { voices: [], pendingCount: 0, loading: false, stale: false };
  }
  const voices = (state.snapshot?.voices ?? []).map((voice) => ({
    threadId: voice.threadId,
    parentThreadId: voice.parentThreadId,
    title: voice.title,
    external: voice.external,
    provider: voice.provider,
    mark: voice.mark,
    endedAt: voice.endedAt,
  }));
  return {
    voices,
    pendingCount: state.snapshot?.pending.length ?? 0,
    loading: state.status === "loading",
    stale: state.status === "stale",
    error: state.status === "error",
  };
}

/**
 * Projects `ProviderMenuEntry[]` from `LiveShellFacade` (#333/#349) onto
 * `<metre-engine-menu>`'s `EngineMenuState`, always leading with the built-in
 * engine and using brand-free Chinese labels for external adapters. Preserves
 * an existing selection only while that engine remains present and available.
 */
export function projectProvidersToEngineMenu(
  entries: readonly ProviderMenuEntry[],
  current?: EngineMenuState | null,
): EngineMenuState {
  const engines: EngineDescriptor[] = [
    {
      id: BUILT_IN_ENGINE_ID,
      label: "内置引擎",
      kind: "built-in",
      available: true,
      models: [],
    },
    ...entries.map((entry, index): EngineDescriptor => ({
      id: entry.provider,
      label: `外部引擎 ${index + 1}`,
      kind: "external-adapter",
      available: entry.canLaunchNow,
      unavailableHint: entry.hintZh,
      // Only a real selectable-model engine gets an id->id model list; one whose
      // adapter has no model concept (capabilities.supportsModelSelection === false,
      // e.g. antigravity) stays empty so the menu never renders a picker for it.
      models: entry.capabilities?.supportsModelSelection ? entry.models.map((id) => ({ id, label: id })) : [],
      capabilities: entry.capabilities,
    })),
  ];
  const prevId = current?.selectedEngineId ?? null;
  const preserved = prevId ? engines.find((e) => e.id === prevId && e.available) : undefined;
  return {
    engines,
    selectedEngineId: preserved ? preserved.id : BUILT_IN_ENGINE_ID,
    selectedModelId: preserved ? (current?.selectedModelId ?? null) : null,
  };
}

/**
 * Combines the live theme (`"light" | "dark"`) with the user's persisted
 * accessibility settings (`highContrast` / `reducedMotion`) into the exact
 * `ResolvedThemeAttributes` shape `applyThemeAttributes` expects.
 */
export function resolveSettingsThemeAttributes(
  theme: "light" | "dark",
  settings: MetreSettingsState,
): ResolvedThemeAttributes {
  return {
    theme,
    contrast: settings.highContrast ? "high" : "normal",
    reducedMotion: settings.reducedMotion ? "1" : "0",
  };
}

/**
 * Derives whether the currently selected session is actively streaming a turn,
 * toggling the composer's submit button into an explicit "停止" action. Checks
 * both `sessions.list` run indicators (`hasActiveRun` / `activeRunIds`) and
 * the live ensemble board voice mark (never reading a stale board snapshot
 * while `boardState.status === "locked"`).
 */
export function isSelectedSessionStreaming(
  selectedKey: string | null,
  sessions: readonly SessionRow[],
  boardState: BoardControllerState,
  locked = false,
): boolean {
  if (locked || !selectedKey) {
    return false;
  }
  const row = sessions.find((session) => session.key === selectedKey);
  if (row?.hasActiveRun === true || (row?.activeRunIds !== undefined && row.activeRunIds.length > 0)) {
    return true;
  }
  if (boardState.status !== "locked" && boardState.snapshot) {
    return boardState.snapshot.voices.some(
      (voice) => voice.threadId === selectedKey && voice.mark === "run",
    );
  }
  return false;
}

/**
 * Gates the live approval queue passed to `<metre-app>`. Defense-in-depth:
 * while Metre lock is engaged, pending approval/question payloads are always
 * suppressed (`null`) so sensitive details never leak behind or over the lock
 * curtain.
 */
export function resolveVisibleApprovalQueue(
  queue: ApprovalQueue | null,
  locked: boolean,
): ApprovalQueue | null {
  if (locked || !queue || queue.primary === null) {
    return null;
  }
  return queue;
}

/**
 * Extracts secondary-pane thread IDs (currently visible board voices) for
 * concurrent reconnect catch-up. Returns an empty list while locked so no
 * stale snapshot references leak behind the lock curtain.
 */
export function resolveSecondaryPaneThreadIds(
  boardState: BoardControllerState,
  locked = false,
): readonly string[] {
  if (locked || boardState.status === "locked" || !boardState.snapshot) {
    return [];
  }
  return boardState.snapshot.voices
    .map((voice) => voice.threadId)
    .filter((id) => typeof id === "string" && id.trim().length > 0);
}

/**
 * Matches gateway thread-event kinds that signal a pending approval or user
 * question lifecycle change (`pending_request`, `pending_request.*`,
 * `*approval*`, `*user_question*`). Used to trigger targeted
 * `thread.pending.list` refreshes (including descendant child threads) without
 * polling on every text delta.
 */
export function isApprovalRelatedThreadEvent(
  envelope: Pick<ThreadEventEnvelope, "kind">,
): boolean {
  const kind = envelope.kind.toLowerCase();
  return (
    kind === "pending_request" ||
    kind.startsWith("pending_request.") ||
    kind.includes("approval") ||
    kind.includes("user_question")
  );
}

/** Triggers a local browser file download for a redacted session export. */
function triggerRedactedFileDownload(detail: ExportConfirmDetail): void {
  if (typeof document === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined") {
    return;
  }
  const mimeType =
    detail.format === "json" ? "application/json;charset=utf-8" : "text/markdown;charset=utf-8";
  const blob = new Blob([detail.content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = detail.filename;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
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

/**
 * Component gallery bootstrap (`?gallery=1`): skips the gateway and §5.3
 * scenario paths entirely and mounts a `<metre-gallery-page>` that renders
 * every named shell component once from deterministic fixtures (see
 * `testing/gallery/gallery-fixtures.ts`'s module header). The real
 * `<metre-app>` host is hidden (not removed) so index.html's markup stays
 * untouched and nothing here depends on `app`'s own render path.
 *
 * Paints the gallery's own `?theme=` choice onto <html> the same way
 * `bindTheme` does for the live/scenario paths, so tokens.css resolves the
 * exact day/night palette the capture harness asked for regardless of the
 * OS preference on the machine taking the screenshot.
 *
 * Awaits `updateComplete` before signaling ready, matching
 * `bootstrapScenario`'s contract with the capture harness.
 */
async function bootstrapGallery(app: MetreApp, query: GalleryQuerySuccess): Promise<void> {
  applyThemeAttributes(document.documentElement, {
    theme: query.theme === "night" ? "dark" : "light",
    contrast: "normal",
    reducedMotion: "0",
  });
  app.style.display = "none";
  // Dynamic import: this module (and every shell component it registers)
  // must never ship in the eagerly-loaded main chunk -- only a `?gallery=1`
  // load pays for it, via its own lazily-fetched chunk.
  await import("./testing/gallery/gallery-page.js");
  const page = document.createElement("metre-gallery-page") as MetreGalleryPage;
  page.theme = query.theme;
  page.only = query.only;
  document.body.appendChild(page);
  await page.updateComplete;
  window.Pinkie = { metreWeb: { version: "pr2d", ready: true } };
}

// Contrast and motion come from explicit Metre settings below. Only a
// system-driven theme needs a browser media query and change listener.
function browserSystemThemeSource(): MediaPreferenceSource | undefined {
  let query: MediaQueryList | undefined;
  try {
    query = window.matchMedia?.("(prefers-color-scheme: dark)");
  } catch {
    return;
  }
  if (!query) {
    return;
  }
  const dark = query;
  return {
    prefersDark: () => dark.matches,
    prefersHighContrast: () => false,
    prefersReducedMotion: () => false,
    subscribe(listener) {
      if (
        typeof dark.addEventListener === "function" &&
        typeof dark.removeEventListener === "function"
      ) {
        dark.addEventListener("change", listener);
        return () => dark.removeEventListener("change", listener);
      }
      if (typeof dark.addListener === "function" && typeof dark.removeListener === "function") {
        dark.addListener(listener);
        return () => dark.removeListener(listener);
      }
      return () => {}; // Initial detection still works without live change support.
    },
  };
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
function bindTheme(
  followSystem: boolean,
  notifyThemeChange?: (theme: "light" | "dark") => void,
): "light" | "dark" {
  const settings = readMetreSettings(window.localStorage);
  const themeMode = resolveStoredThemeMode(window.localStorage);
  const scenarioOverride = resolveScenarioThemeOverride(location.search);
  const mediaSource =
    followSystem && themeMode === "system" && scenarioOverride.theme === undefined
      ? browserSystemThemeSource()
      : undefined;
  const controller = createThemeController({
    themeMode,
    contrastMode: settings.highContrast ? "high" : "normal",
    motionMode: settings.reducedMotion ? "reduced" : "normal",
    scenarioOverride,
    mediaSource,
  });
  if (mediaSource) {
    const dispose = (event: PageTransitionEvent) => {
      if (!event.persisted) {
        controller.dispose();
        window.removeEventListener("pagehide", dispose);
      }
    };
    window.addEventListener("pagehide", dispose);
  }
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
  /** Optional callback invoked after `pinkie.guard.metreLock` succeeds so the
   * host can immediately refresh lock status and show `<metre-lock-gate>`. */
  readonly onLockRequested?: () => void;
  /** W11: whole-page navigation to the classic UI (`window.location.assign` in the real bootstrap).
   * Optional so tests / scenario hosts can omit it; the switch is then a no-op. */
  readonly navigate?: (url: string) => void;
  /** Both entry points carry the selected key; check the live lock at dispatch time. */
  readonly isClassicSwitchLocked?: () => boolean;
  /** Optional handler invoked when `<metre-export-dialog>` emits a redacted
   * `metre-export-confirm` payload (browser download in `bootstrap()`, spy in tests). */
  readonly onExportConfirm?: (detail: ExportConfirmDetail) => void;
  /** Optional handler invoked when `<metre-ensemble-board>` emits
   * `metre-board-refresh` (manual refresh button in the live score pane). */
  readonly onBoardRefresh?: () => void;
  /** Optional handler invoked right before `chat.send` so the shell can echo
   * the user's outgoing message optimistically with the exact `idempotencyKey`. */
  readonly onOptimisticUserMessage?: (entry: {
    readonly sessionKey: string;
    readonly text: string;
    readonly idempotencyKey: string;
  }) => void;
  /** Optional live composer wiring handling queue/tempo/attachments/quote/errors. */
  readonly composerWiring?: ComposerLiveWiring;
  /** Optional error callback invoked when `chat.send` or `chat.abort` rejects. */
  readonly onSendError?: (error: unknown) => void;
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
    const hasAttachments = Boolean(ports.composerWiring?.hasPendingAttachments());
    if (!text && !hasAttachments) {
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
    if (ports.composerWiring) {
      void ports.composerWiring.submit({ sessionKey, text });
      return;
    }
    const idempotencyKey = randomIdempotencyKey();
    try {
      ports.onOptimisticUserMessage?.({ sessionKey, text, idempotencyKey });
    } catch {
      // Safe fallback: an optimistic-echo failure must never block chat.send.
    }
    void ports.rpc
      .request("chat.send", {
        sessionKey,
        message: text,
        idempotencyKey,
      })
      .then(() => ports.refreshSessions())
      .catch((error: unknown) => {
        ports.onSendError?.(error);
      });
  };

  const handleAbortTurn = (event: Event): void => {
    const detail = (event as CustomEvent<{ key: string | null }>).detail;
    const sessionKey = detail?.key ?? null;
    if (!sessionKey) {
      return;
    }
    ports.composerWiring?.pauseQueued(sessionKey);
    void ports.rpc.request("chat.abort", { sessionKey }).catch((error: unknown) => {
      ports.onSendError?.(error);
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
    void ports.threadRpc
      .metreLock()
      .then(() => {
        ports.onLockRequested?.();
      })
      .catch(() => {
        // Safe fallback: no error-surfacing UI slot for a failed lock call yet.
      });
  };

  const handleExportConfirm = (event: Event): void => {
    const detail = (event as CustomEvent<ExportConfirmDetail>).detail;
    if (
      !detail ||
      detail.redacted !== true ||
      typeof detail.filename !== "string" ||
      detail.filename.length === 0 ||
      typeof detail.content !== "string"
    ) {
      return;
    }
    try {
      ports.onExportConfirm?.(detail);
    } catch {
      // Safe fallback: a failed download must never crash the shell.
    }
  };

  const handleBoardRefresh = (): void => {
    try {
      ports.onBoardRefresh?.();
    } catch {
      // Safe fallback: a failed manual board refresh must never crash the shell.
    }
  };

  const handleClassicSwitch = (event: Event): void => {
    const mode = (event as CustomEvent<{ mode?: unknown }>).detail?.mode;
    try {
      if (ports.isClassicSwitchLocked?.()) {
        return;
      }
      ports.navigate?.(
        buildClassicUrl({
          mode: isClassicTargetMode(mode) ? mode : "metre",
          sessionKey: normalizeSessionKey(ports.getSelectedKey()),
        }),
      );
    } catch {
      // Safe fallback: a failed navigation must never crash the shell.
    }
  };

  target.addEventListener("metre-send-message", handleSendMessage);
  target.addEventListener("metre-classic-switch", handleClassicSwitch);
  target.addEventListener("metre-abort-turn", handleAbortTurn);
  target.addEventListener("metre-new-session", handleNewSession);
  target.addEventListener("metre-topbar-theme-toggle", handleThemeToggle);
  target.addEventListener("metre-topbar-lock", handleLock);
  target.addEventListener("metre-export-confirm", handleExportConfirm);
  target.addEventListener("metre-board-refresh", handleBoardRefresh);

  return {
    dispose(): void {
      target.removeEventListener("metre-send-message", handleSendMessage);
      target.removeEventListener("metre-classic-switch", handleClassicSwitch);
      target.removeEventListener("metre-abort-turn", handleAbortTurn);
      target.removeEventListener("metre-new-session", handleNewSession);
      target.removeEventListener("metre-topbar-theme-toggle", handleThemeToggle);
      target.removeEventListener("metre-topbar-lock", handleLock);
      target.removeEventListener("metre-export-confirm", handleExportConfirm);
      target.removeEventListener("metre-board-refresh", handleBoardRefresh);
    },
  };
}

export interface NotificationActionPorts {
  /** Current notification queue; read fresh on every event so this stays a
   * thin forwarder with no state copy of its own, same no-state-ownership
   * rule `<metre-notification-center>` itself follows. */
  readonly getNotificationState: () => NotificationState;
  readonly setNotificationState: (next: NotificationState) => void;
  readonly repaint: () => void;
}

/**
 * Binds `<metre-notification-center>`'s four state-transition intents,
 * decoupled from `bootstrap()`'s own closure via `ports` so this is directly unit-testable
 * (see main.test.ts), same rationale as `bindLiveShellActions` above.
 */
export function bindNotificationActions(
  target: LiveShellEventTarget,
  ports: NotificationActionPorts,
): LiveShellActionHandle {
  const handleMarkRead = (event: Event): void => {
    const detail = (event as CustomEvent<{ id: string } | undefined>).detail;
    if (!detail || typeof detail.id !== "string") {
      return;
    }
    ports.setNotificationState(markNotificationRead(ports.getNotificationState(), detail.id));
    ports.repaint();
  };
  const handleMarkAllRead = (): void => {
    ports.setNotificationState(markAllNotificationsRead(ports.getNotificationState()));
    ports.repaint();
  };
  const handleClear = (event: Event): void => {
    const detail = (event as CustomEvent<{ id: string } | undefined>).detail;
    if (!detail || typeof detail.id !== "string") {
      return;
    }
    ports.setNotificationState(clearNotification(ports.getNotificationState(), detail.id));
    ports.repaint();
  };
  const handleClearAll = (): void => {
    ports.setNotificationState(clearAllNotifications(ports.getNotificationState()));
    ports.repaint();
  };

  target.addEventListener("metre-notification-mark-read", handleMarkRead);
  target.addEventListener("metre-notification-mark-all-read", handleMarkAllRead);
  target.addEventListener("metre-notification-clear", handleClear);
  target.addEventListener("metre-notification-clear-all", handleClearAll);

  return {
    dispose(): void {
      target.removeEventListener("metre-notification-mark-read", handleMarkRead);
      target.removeEventListener("metre-notification-mark-all-read", handleMarkAllRead);
      target.removeEventListener("metre-notification-clear", handleClear);
      target.removeEventListener("metre-notification-clear-all", handleClearAll);
    },
  };
}

export async function bootstrap(): Promise<void> {
  const galleryQuery = parseGalleryQuery(location.search);
  // Current effective theme, fed into `app.model.theme` from `paint()` below so
  // <metre-topbar>'s day/night icon and aria-label always reflect what is
  // actually painted on <html> -- initialized directly from `bindTheme()`'s
  // resolved initial attributes so a persisted night mode or dark OS theme is
  // reflected on the very first paint. `requestRepaint` is wired to the real
  // `paint` once it exists below; `bindTheme`'s callback can fire before that
  // (e.g. in scenario mode, which returns early) so it stays optional.
  let requestRepaint: (() => void) | null = null;
  // The component gallery owns a deterministic palette, even without a
  // theme query parameter. Do not attach a system listener to that surface.
  let theme: "light" | "dark" = bindTheme(!galleryQuery.show, (next) => {
    theme = next;
    requestRepaint?.();
  });

  const app = document.querySelector<MetreApp>("metre-app");
  if (!app) {
    return;
  }

  // Component gallery mode: `?gallery=1` takes over the bootstrap before even
  // the §5.3 scenario check below, mirroring that check's own contract (an
  // unrecognized/absent query param falls through to the next path rather
  // than failing closed). Checked first since it is the narrower, purely
  // additive query param -- a URL can only ever ask for one of the two.
  if (galleryQuery.show) {
    await bootstrapGallery(app, galleryQuery);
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
    // Sidebar pin/archive/rename (sessions.patch) and archivedOnly sessions.delete
    // are write-level; the client default is operator.read only.
    scopes: ["operator.read", "operator.write"],
  });

  let sessions: readonly SessionRow[] = [];
  let selectedKey: string | null = new URLSearchParams(location.search).get("session");
  let currentSettings: MetreSettingsState = readMetreSettings(window.localStorage);
  let selectedEngineMenu: EngineMenuState | null = null;
  const selectedRuntimeModes = new Map<string, RuntimeModeId>();
  let runtimeError: { message: string; code?: number } | null = null;
  const actionRpc = createExternalEngineDispatch({
    rpc: gateway,
    getConnectionState: () => gateway.getState(),
    getMenu: () => selectedEngineMenu,
    getPolicy: () => {
      const engineId = selectedEngineMenu?.selectedEngineId?.trim();
      return buildExternalBridgePolicy({
        selectedEngineId: engineId,
        safetyRuntimePolicy: safety.runtimePolicy,
        selectedRuntimeMode: engineId ? (selectedRuntimeModes.get(engineId) ?? null) : null,
      });
    },
    onError: (error) => {
      runtimeError = describeDispatchError(error);
      requestRepaint?.();
    },
  });
  let lockStatus: MetreLockStatus | null = null;
  const safety = createSafetyLivePort(
    { rpc: gateway, getConnectionState: () => gateway.getState() },
    () => lockStatus?.locked !== false,
  );
  let approvalController: ApprovalController | null = null;
  let approvalThreadId: string | null = null;
  let approvalQueue: ApprovalQueue | null = null;
  let notificationState: NotificationState = EMPTY_NOTIFICATION_STATE;
  let lastConnectionState: GatewayConnectionState = gateway.getState();
  /** Last-seen `MetreBoardVoiceView.mark` per threadId, fed into
   * `detectTaskCompletions` to find a run -> done transition (the only real
   * "task complete" signal available today) without re-notifying on every
   * unrelated board repaint. */
  const lastVoiceMarkByThreadId = new Map<string, MetreBoardMarkView>();
  let notificationSeq = 0;

  const pushNotification = (kind: NotificationKind, threadId: string, title: string, summary: string): void => {
    notificationSeq += 1;
    notificationState = enqueueNotification(notificationState, {
      id: `${kind}:${threadId}:${notificationSeq}`,
      kind,
      threadId,
      title,
      summary,
      createdAt: Date.now(),
    });
    paint();
    notifyBackground(kind, document.hidden, () => window.Notification);
  };
  let approvalRefreshSeq = 0;
  let disposed = false;

  // K8-3/K8-4 live-shell data facade (#349): composes provider-availability
  // and metre-board state under the gateway's own connection lifecycle.
  // Keep lineage learned from the session catalog or a scoped score, even
  // while the next score snapshot is loading and the old one has been dropped.
  const scoreParents = new Map<string, string>();
  const resolveScoreScope = (state?: ReturnType<LiveShellFacade["getBoardState"]>) => {
    for (const voice of state?.snapshot?.voices ?? []) {
      if (voice.parentThreadId) {
        scoreParents.set(voice.threadId, voice.parentThreadId);
      }
    }
    if (!selectedKey) {
      return { threadIds: [] };
    }
    let root = selectedKey;
    const visited = new Set([root]);
    for (;;) {
      const row = sessions.find(({ key }) => key === root);
      const parent = row?.parentSessionKey ?? row?.spawnedBy ?? scoreParents.get(root);
      if (!parent || visited.has(parent)) {
        break;
      }
      visited.add(parent);
      root = parent;
    }
    return { parentThreadId: root };
  };
  const liveFacade = new LiveShellFacade({
    rpc: gateway,
    connection: gateway,
    boardScope: resolveScoreScope(),
    resolveBoardScope: resolveScoreScope,
  });
  const lockController = new MetreLockController(gateway);
  const compareWire = bindCompareLive({
    target: app,
    rpc: gateway,
    onChange: () => requestRepaint?.(),
  });
  const { wiring: composerWiring, dispose: disposeComposer } = createBoundComposerWiring(app, {
    rpc: gateway,
    storage: window.localStorage,
    refreshSessions: () => refreshSessions(),
    onChange: () => requestRepaint?.(),
    scheduler: { setTimeout: (fn, ms) => window.setTimeout(fn, ms), clearTimeout: (h) => window.clearTimeout(h as number) },
    initialSendKey: currentSettings.sendKey,
  });
  const diffWorkbenchWire = bindDiffWorkbenchLive({
    target: app,
    rpc: gateway,
    getConnectionState: () => gateway.getState(),
    onChange: () => requestRepaint?.(),
    sessionFileRead: true,
    capabilities: { fileRead: true, terminal: true },
  });

  // W7-WIRE (#426): sidebar pin/archive/rename/delete + status filter,
  // backed by the gateway's sessions.patch/sessions.delete via the bridge.
  // lastErrorByKey is tracked here (not inside the bridge, which only keeps
  // one global lastError) so a failed row keeps its own inline message even
  // while another row's action is in flight or just succeeded.
  const sidebarBridge = new SidebarManagementBridge(gateway);
  let sidebarLastErrorByKey: ReadonlyMap<string, string> = new Map();
  const runSidebarAction = (key: string, action: () => Promise<{ ok: boolean; error?: string }>): void => {
    void action().then((result) => {
      if (disposed) {
        return;
      }
      const next = new Map(sidebarLastErrorByKey);
      if (result.ok) {
        next.delete(key);
      } else {
        next.set(key, result.error ?? "操作失败，请重试");
      }
      sidebarLastErrorByKey = next;
      paint();
    });
  };
  const sidebarActions: SidebarActionsPort = {
    get filter() {
      return sidebarBridge.getSnapshot().filter;
    },
    get metaByKey() {
      return sidebarBridge.getMetaByKey();
    },
    get pendingKeys() {
      return new Set(sidebarBridge.getSnapshot().pendingKeys);
    },
    get lastErrorByKey() {
      return sidebarLastErrorByKey;
    },
    setFilter: (filter) => {
      sidebarBridge.setFilter(filter);
    },
    togglePin: (key) => runSidebarAction(key, () => sidebarBridge.togglePin(key)),
    toggleArchive: (key) => runSidebarAction(key, () => sidebarBridge.toggleArchive(key)),
    renameSession: (key, label) => runSidebarAction(key, () => sidebarBridge.renameSession(key, label)),
    // Write scope may delete only archived sessions, and only with archivedOnly.
    deleteSession: (key) =>
      runSidebarAction(key, () => sidebarBridge.deleteSession(key, { archivedOnly: true })),
  };
  const unsubSidebar = sidebarBridge.subscribe(() => paint());

  let refreshSessions: () => Promise<void> = async () => {};
  let refreshLockStatus: () => Promise<void> = async () => {};
  let refreshApprovals: () => Promise<void> = async () => {};
  let runReconnectCatchup: () => Promise<void> = async () => {};

  const reconnectCatchup = new ThreadReconnectCatchup({
    rpc: gateway,
    replayThread: (threadId) => app.syncThread(threadId),
    isLocked: () => Boolean(lockStatus?.locked),
    onUpdated: () => {
      if (disposed) {
        return;
      }
      if (selectedKey && !lockStatus?.locked) {
        approvalQueue = reconnectCatchup.getCachedApprovalQueue(selectedKey);
      }
      paint();
    },
  });

  const syncApprovalController = (nextKey: string | null): void => {
    if (nextKey === approvalThreadId) {
      return;
    }
    approvalThreadId = nextKey;
    approvalQueue = reconnectCatchup.getCachedApprovalQueue(nextKey);
    approvalRefreshSeq += 1;
    approvalController = nextKey ? new ApprovalController(actionRpc, nextKey, safety.execApprovalsGateway) : null;
  };
  syncApprovalController(selectedKey);

  const handleSettingsChange = (next: MetreSettingsState): void => {
    currentSettings = next;
    writeMetreSettings(window.localStorage, next);
    applyThemeAttributes(
      document.documentElement,
      resolveSettingsThemeAttributes(theme, currentSettings),
    );
    paint();
  };

  const handleEngineMenuChange = (next: EngineMenuState): void => {
    selectedEngineMenu = next;
    paint();
  };

  const handleRuntimeModeChange = (modeId: RuntimeModeId): void => {
    const engineId = selectedEngineMenu?.selectedEngineId?.trim();
    if (!engineId || engineId === "built-in") {
      return;
    }
    selectedRuntimeModes.set(engineId, modeId);
    paint();
  };

  const handleLockUnlocked = (): void => {
    void refreshLockStatus().then(() => {
      void refreshApprovals();
      void runReconnectCatchup();
    });
    void refreshSessions();
    void liveFacade.refreshBoard();
  };

  const handleApprovalQueueChanged = (): void => {
    void refreshApprovals();
    void liveFacade.refreshBoard();
  };

  const paint = () => {
    if (disposed) {
      return;
    }
    const locked = Boolean(lockStatus?.locked);
    const boardState = liveFacade.getBoardState();
    const streaming = isSelectedSessionStreaming(selectedKey, sessions, boardState, locked);
    app.model = {
      sessions,
      connection: gateway.getState(),
      selectedKey,
      rpc: gateway,
      safety,
      onManualRetry: () => gateway.start(),
      theme,
      locked,
      streaming,
      ...composerWiring.syncAndProjectModelPatch({ sessionKey: selectedKey, streaming, locked, connected: gateway.getState() === "connected", sendKey: currentSettings.sendKey }),
      lockStatus,
      lockController,
      onLockUnlocked: handleLockUnlocked,
      runtimeError,
      approvalQueue: resolveVisibleApprovalQueue(approvalQueue, locked),
      approvalController: locked ? null : approvalController,
      onApprovalQueueChanged: handleApprovalQueueChanged,
      settings: currentSettings,
      onSettingsChange: handleSettingsChange,
      boardSnapshot: projectBoardStateToEnsembleModel(boardState),
      engineMenuState: projectProvidersToEngineMenu(
        liveFacade.getProviderMenuEntries(),
        selectedEngineMenu,
      ),
      onEngineMenuChange: handleEngineMenuChange,
      // Caller-must-redact contract (notification-redactor.ts's file header):
      // <metre-notification-center> renders `items` as-is with no fallback
      // redaction, so the lock-screen guard (ACCEPTANCE K8-4 §3.2 L242) is
      // enforced here, once, before the model ever reaches the component.
      notifications: redactNotifications(notificationState.items, { locked }),
      selectedRuntimeMode: selectedEngineMenu?.selectedEngineId
        ? (selectedRuntimeModes.get(selectedEngineMenu.selectedEngineId.trim()) ?? null)
        : null,
      onRuntimeModeChange: handleRuntimeModeChange,
      sidebarActions,
      backgroundJobs: locked ? [] : reconnectCatchup.getBackgroundJobs(selectedKey),
      ...compareWire.getModelFields(),
      ...(locked ? {} : diffWorkbenchWire.getModelFields()),
    };
  };
  requestRepaint = paint;
  diffWorkbenchWire.setActiveThread(selectedKey);

  const sessionListSync = bindSessionListSync(gateway, {
    onSnapshot(rows) {
      sessions = rows;
      sidebarBridge.syncSessions(sessions as readonly SidebarSessionRow[]);
      paint();
    },
    onConnectedSnapshot() {
      void runReconnectCatchup();
    },
  });
  refreshSessions = sessionListSync.refresh;

  let lockReadSequence = 0;
  let appliedLockRead = 0;
  refreshLockStatus = async () => {
    const seq = ++lockReadSequence;
    const result = await lockController.fetchStatus();
    if (disposed || seq < appliedLockRead || !result.ok || !result.status) {
      return;
    }
    appliedLockRead = seq;
    lockStatus = result.status;
    if (lockStatus.locked) {
      approvalRefreshSeq += 1;
      approvalQueue = null;
      reconnectCatchup.clearPendingForLock();
    }
    // setLocked synchronously notifies the paint subscriber after cleanup.
    sidebarBridge.setLocked(lockStatus.locked);
  };

  refreshApprovals = async () => {
    const seq = ++approvalRefreshSeq;
    const targetKey = selectedKey;
    const controller = approvalController;
    if (
      disposed ||
      !targetKey ||
      !controller ||
      Boolean(lockStatus?.locked) ||
      gateway.getState() !== "connected"
    ) {
      if (approvalQueue !== null) {
        approvalQueue = null;
        paint();
      }
      return;
    }
    try {
      const next = await controller.refresh();
      if (disposed || seq !== approvalRefreshSeq || selectedKey !== targetKey || Boolean(lockStatus?.locked)) {
        return;
      }
      approvalQueue = next.primary ? next : null;
      reconnectCatchup.setPendingQueue(targetKey, approvalQueue);
      paint();
    } catch {
      // Safe fallback when connected to a gateway without thread.pending.list.
    }
  };

  runReconnectCatchup = async () => {
    if (disposed || gateway.getState() !== "connected") {
      return;
    }
    const locked = Boolean(lockStatus?.locked);
    await reconnectCatchup.catchUp({
      selectedKey,
      secondaryPaneThreadIds: resolveSecondaryPaneThreadIds(liveFacade.getBoardState(), locked),
      sidebarSessions: sessions,
    });
  };

  gateway.onState((state) => {
    paint();
    if (state === "connected") {
      void refreshLockStatus();
      void refreshApprovals();
      void composerWiring.refreshSlashCommands();
      void diffWorkbenchWire.refreshActiveDiff();
    } else if (isDisconnectAnomalyTransition(lastConnectionState, state)) {
      pushNotification(
        "disconnect_anomaly",
        selectedKey ?? "gateway",
        "连接已断开",
        state === "reconnecting" ? "正在尝试重新连接" : "已断开连接",
      );
    }
    lastConnectionState = state;
  });
  gateway.onEvent((event) => {
    compareWire.ingestGatewayEvent(event);
    diffWorkbenchWire.ingestGatewayEvent(event);
  });

  const unsubBoard = liveFacade.onBoardStateChange((boardState) => {
    paint();
    // Task-complete signal: unfiltered snapshot -- this must fire regardless
    // of the user's own externalOnly/onlyPending board filter choice.
    const voices = boardState.snapshot?.voices ?? [];
    for (const signal of detectTaskCompletions(voices, lastVoiceMarkByThreadId)) {
      pushNotification("task_complete", signal.threadId, notificationEventTitle("task_complete", signal.title), signal.title);
    }
  });
  const unsubProviders = liveFacade.onProviderStateChange(() => paint());
  liveFacade.hostConnected();

  gateway.onThreadEvent((envelope: ThreadEventEnvelope) => {
    app.onThreadEvent(envelope);
    liveFacade.notifyThreadEvent();
    composerWiring.notifyThreadEvent(envelope);
    if (reconnectCatchup.applyLiveThreadEvent(envelope)) {
      paint();
    }
    diffWorkbenchWire.ingestThreadEvent(envelope);
    if (isApprovalRelatedThreadEvent(envelope)) {
      if (envelope.threadId === selectedKey) {
        void refreshApprovals();
      } else if (!lockStatus?.locked) {
        void reconnectCatchup.refreshPendingForThread(envelope.threadId);
      }
    }
    if (isApprovalPromptThreadEvent(envelope)) {
      pushNotification(
        "approval_prompt",
        envelope.threadId,
        notificationEventTitle("approval_prompt", envelope.reason),
        envelope.reason ?? "有新的待审批请求",
      );
    }
  });

  // One stop request per child at a time; the card shows why a stop did not take.
  const stoppingSubagents = new Set<string>();
  app.addEventListener("metre-subagent-stop", (event) => {
    const detail = (event as CustomEvent<SubagentStopDetail>).detail;
    if (!detail || typeof detail.childThreadId !== "string") {
      return;
    }
    const { childThreadId } = detail;
    const settle = typeof detail.settle === "function" ? detail.settle : () => {};
    if (stoppingSubagents.has(childThreadId)) {
      settle(null);
      return;
    }
    stoppingSubagents.add(childThreadId);
    void gateway
      .request("metre.subagent.stop", { childThreadId })
      .then(
        (reply) => settle(describeSubagentStopReply(reply)),
        (error) => settle(describeSubagentStopError(error)),
      )
      .finally(() => stoppingSubagents.delete(childThreadId));
  });

  // The shell owns sidebar selection changes locally (keyboard jump/cycle,
  // click); reflect them back into the URL and the model it was given so a
  // later refresh/share keeps pointing at the same session.
  app.addEventListener("metre-session-jump", (event) => {
    const detail = (event as CustomEvent<{ key: string }>).detail;
    if (!detail || typeof detail.key !== "string") {
      return;
    }
    const previousScore = liveFacade.getBoardState();
    selectedKey = detail.key;
    liveFacade.setBoardScope(resolveScoreScope(previousScore));
    syncApprovalController(selectedKey);
    diffWorkbenchWire.setActiveThread(selectedKey);
    const url = new URL(location.href);
    url.searchParams.set("session", detail.key);
    history.replaceState(null, "", url);
    paint();
    void refreshApprovals();
    void reconnectCatchup.refreshBackgroundForThread(detail.key).then(() => {
      if (!disposed && selectedKey === detail.key) {
        paint();
      }
    });
  });

  app.addEventListener("metre-board-open-patch", (event) => {
    const detail = (event as CustomEvent<MetreBoardOpenPatchDetail>).detail;
    if (
      !detail ||
      detail.threadId !== selectedKey ||
      typeof detail.path !== "string" ||
      lockStatus?.locked ||
      disposed
    ) {
      return;
    }
    void diffWorkbenchWire.getBridge().openFileTab(detail.path);
  });

  // <metre-session-meta>'s inline title edit commits here: `sessions.patch`
  // persists the new label, then a sessions refresh repaints the sidebar/topbar
  // with it. Swallows a failed patch the same way bindLiveShellActions's own
  // handlers do -- no error-surfacing UI slot for this yet.
  app.addEventListener("metre-session-rename", (event) => {
    const detail = (event as CustomEvent<{ key: string; title: string }>).detail;
    if (!detail || typeof detail.key !== "string" || typeof detail.title !== "string") {
      return;
    }
    void gateway
      .request("sessions.patch", { key: detail.key, label: detail.title })
      .then(() => refreshSessions())
      .catch(() => {
        // Safe fallback: no error-surfacing UI slot for a failed rename yet.
      });
  });

  // <metre-notification-center>'s four state-transition intents, decoupled
  // from this closure via bindNotificationActions so they are directly
  // unit-testable (see main.test.ts), same rationale as bindLiveShellActions.
  const notificationActionsHandle = bindNotificationActions(app, {
    getNotificationState: () => notificationState,
    setNotificationState: (next) => {
      notificationState = next;
    },
    repaint: () => paint(),
  });

  const threadRpc = new ThreadRpcClient({
    rpc: gateway,
    getConnectionState: () => gateway.getState(),
  });

  const actionsHandle = bindLiveShellActions(app, {
    rpc: actionRpc,
    threadRpc,
    getSelectedKey: () => selectedKey,
    setSelectedKey: (key) => {
      selectedKey = key;
      syncApprovalController(selectedKey);
      diffWorkbenchWire.setActiveThread(selectedKey);
      const url = new URL(location.href);
      if (key) {
        url.searchParams.set("session", key);
      } else {
        url.searchParams.delete("session");
      }
      history.replaceState(null, "", url);
      paint();
      void refreshApprovals();
    },
    refreshSessions: () => refreshSessions(),
    themeTarget: document.documentElement,
    themeStorage: window.localStorage,
    isThemeCurrentlyDark: () => document.documentElement.dataset.theme === "dark",
    onThemeChanged: (next) => {
      theme = next;
      paint();
    },
    onLockRequested: () => {
      void refreshLockStatus();
    },
    isClassicSwitchLocked: () => lockStatus?.locked !== false,
    navigate: (url) => {
      window.location.assign(url);
    },
    onExportConfirm: (detail) => {
      triggerRedactedFileDownload(detail);
    },
    onBoardRefresh: () => {
      void liveFacade.refreshBoard();
    },
    onOptimisticUserMessage: ({ sessionKey, text, idempotencyKey }) => {
      app.recordOptimisticUserMessage(sessionKey, text, idempotencyKey);
    },
    composerWiring,
    onSendError: (error) => composerWiring.reportError(error, "操作失败"),
  });

  const disposeLiveShell = () => {
    disposed = true;
    sessionListSync.dispose();
    approvalRefreshSeq += 1;
    unsubBoard();
    unsubProviders();
    disposeComposer();
    unsubSidebar();
    liveFacade.dispose();
    actionsHandle.dispose();
    notificationActionsHandle.dispose();
    compareWire.dispose();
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
