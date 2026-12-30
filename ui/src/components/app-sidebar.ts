import { consume } from "@lit/context";
import { LitElement, html, nothing } from "lit";
import { property, state as litState } from "lit/decorators.js";
import { keyed } from "lit/directives/keyed.js";
import type { GatewayBrowserClient, GatewayControlUiPluginTab } from "../api/gateway.ts";
import type { SessionsListResult } from "../api/types.ts";
import {
  cancelRoutePreload,
  DEFAULT_SIDEBAR_PINNED_ROUTES,
  isSettingsNavigationRoute,
  navigationIconForRoute,
  scheduleRoutePreload,
  type NavigationRouteId,
  SIDEBAR_NAV_ROUTES,
  type SidebarNavRoute,
  sidebarMoreRoutes,
  titleForRoute,
} from "../app-navigation.ts";
import { pathForRoute, type RouteId } from "../app-route-paths.ts";
import {
  applicationContext,
  type ApplicationContext,
  type ApplicationNavigationOptions,
} from "../app/context.ts";
import { controlUiPublicAssetPath } from "../app/public-assets.ts";
import "./theme-mode-toggle.ts";
import "./tooltip.ts";
import type { ThemeMode } from "../app/theme.ts";
import { t } from "../i18n/index.ts";
import { BRAND_NAME } from "../lib/brand.ts";
import type { DomWatchApi } from "../lib/dom-watch/dom-watch-boot.ts";
import { poll } from "../lib/dom-watch/dom-watch.ts";
import { buildExternalLinkRel, EXTERNAL_LINK_TARGET } from "../lib/external-link.ts";
import { formatRelativeTimestamp } from "../lib/format.ts";
import { startHoverMarquee, stopHoverMarquee } from "../lib/hover-marquee.ts";
import { startMetreBoardBoot, type MetreBoardBoot } from "../lib/metre-board-boot.ts";
import { mountSidebarWorktree, type SidebarWorktree } from "../lib/metre-worktree/sidebar-port.ts";
import { resolveSessionDisplayName } from "../lib/session-display.ts";
import {
  buildTree,
  recentPage,
  type SessionDisplayRow,
  type SessionTreeNode,
} from "../lib/session-list-tree.ts";
import {
  dissolveSessionGroup,
  loadStoredSessionCustomGroups,
  renameSessionGroup,
  saveStoredSessionCustomGroups,
} from "../lib/sessions/custom-groups.ts";
import {
  readSessionDragData,
  sessionDragActive,
  writeSessionDragData,
} from "../lib/sessions/drag.ts";
import {
  groupSidebarSessionRows,
  normalizeSidebarSessionsGrouping,
  type SidebarSessionsGrouping,
} from "../lib/sessions/grouping.ts";
import {
  compareSessionRowsByUpdatedAt,
  resolveSessionNavigation,
  searchForSession,
} from "../lib/sessions/index.ts";
import {
  buildAgentMainSessionKey,
  canArchiveSessionRow,
  normalizeAgentId,
  parseAgentSessionKey,
  resolveUiConfiguredMainKey,
} from "../lib/sessions/session-key.ts";
import {
  resolvePreferredSessionForAgent,
  resolveSessionAgentFilterOptions,
} from "../lib/sessions/session-options.ts";
import {
  createSidebarConnection,
  type SidebarConnectionHandle,
} from "../lib/sidebar-connection/controller.ts";
import { openChildSessionDialog } from "../lib/sidebar-publish/child-session-dialog.ts";
import {
  attachManagedList,
  isForeignManagedList,
  offerManagedListBridge,
} from "../lib/sidebar-publish/managed-list-bridge.ts";
import {
  publishSidebarHandle,
  isForeignSidebarMenu,
  type SidebarChildSessionOptions,
  type SidebarSessionMenuOptions,
  SIDEBAR_PUBLISH_KEY,
  type SidebarHandle,
  resolveCurrentSidebarMode,
} from "../lib/sidebar-publish/sidebar-publish.ts";
import { installSidebarToast } from "../lib/sidebar-publish/toast.ts";
import {
  cleanupSidebarSessions,
  managedSidebarGroups,
  type ManagedSessionGroup,
} from "../lib/sidebar-state/managed-sessions.ts";
import { createSidebarProjectController } from "../lib/sidebar-state/projects.ts";
import {
  openSessionSearch,
  scrollToSessionSearchHit,
  type SessionSearch,
} from "../lib/sidebar-state/session-search.ts";
import {
  emptySidebarState,
  migrateLegacySidebarState,
  projectOfSession,
  readSidebarModeState,
  SIDEBAR_ACTIVE_MODE_KEY,
  SIDEBAR_MODES,
  sidebarModeForSessionKey,
  writeSidebarModeState,
  type SidebarProjectState,
} from "../lib/sidebar-state/state.ts";
import type { SkinMode } from "../lib/skin/skin-catalog.ts";
import { normalizeOptionalString } from "../lib/string-coerce.ts";
import { getSafeLocalStorage } from "../local-storage.ts";
import type { RunNotifyMark } from "../pages/chat/run-notify-controller.ts";
import { runNotifyOwner } from "../pages/chat/run-notify-global.ts";
import { paintLegacyRunNotifyRows } from "../pages/chat/run-notify-legacy-rows.ts";
import { getRunNotifyStore } from "../pages/chat/run-notify-store.ts";
import { SessionBoardController } from "../pages/chat/session-board-controller.ts";
import { pluginTabKey, pluginTabSearch } from "../pages/plugin/route.ts";
import { icons, type IconName } from "./icons.ts";
import { MEMORY_NOT_READY, type MemoryDrawer } from "./memory-drawer.ts";

// app-host imports this component before main installs numbered boot modules.
// Claim only an empty compatibility slot; an earlier or later legacy script wins.
if (typeof window !== "undefined") {
  offerManagedListBridge(window as unknown as Record<string, unknown>);
}

type SidebarRecentSession = {
  key: string;
  label: string;
  meta: string;
  href: string;
  active: boolean;
  visuallyActive: boolean;
  hasActiveRun: boolean;
  sessionStatus?: "running" | "error";
  kind?: string;
  pinned: boolean;
  category?: string;
  unread: boolean;
  archived?: boolean;
  updatedAt?: number | null;
  spawnedBy?: string;
  hasActiveSubagentRun?: boolean;
};

type MemoryUi = { open: () => void; close?: () => void };
const nativeMemoryOwners = new WeakSet<MemoryUi>();
const memoryWindow = () => window as Window & { __clekkMemoryUI?: MemoryUi };

type SidebarSessionMenuState = {
  options?: SidebarSessionMenuOptions;
  session: SidebarRecentSession;
  x: number;
  y: number;
  submenuLeft: boolean;
};

type SidebarSessionGroupMenuState = {
  group: string;
  x: number;
  y: number;
};

type SidebarSessionSortMode = "created" | "updated";

const SIDEBAR_SESSION_GROUPING_STORAGE_KEY = "openclaw:sidebar:sessions:grouping";

const PALETTE_SHORTCUT = /Mac|iP(hone|ad|od)/i.test(globalThis.navigator?.platform ?? "")
  ? "⌘K"
  : "Ctrl K";

function loadStoredSidebarSessionsGrouping(): SidebarSessionsGrouping {
  return normalizeSidebarSessionsGrouping(
    getSafeLocalStorage()?.getItem(SIDEBAR_SESSION_GROUPING_STORAGE_KEY),
  );
}

const SIDEBAR_SESSION_SORT_OPTIONS = [
  { mode: "created", labelKey: "chat.sidebar.sortCreated" },
  { mode: "updated", labelKey: "chat.sidebar.sortUpdated" },
] as const satisfies ReadonlyArray<{
  mode: SidebarSessionSortMode;
  labelKey: "chat.sidebar.sortCreated" | "chat.sidebar.sortUpdated";
}>;

function managedRowStatus(
  row: SessionsListResult["sessions"][number],
): SidebarRecentSession["sessionStatus"] {
  if (
    row.hasActiveRun ||
    row.hasActiveSubagentRun ||
    (row.hasActiveRun === undefined && row.status === "running")
  ) {
    return "running";
  }
  if (row.status === "failed" || row.status === "timeout") {
    return "error";
  }
  return undefined;
}

function formatSidebarTimestamp(timestampMs: number | null | undefined): string {
  const value = formatRelativeTimestamp(timestampMs, { fallback: "" });
  if (value === "just now") {
    return "now";
  }
  return value.endsWith(" ago") ? value.slice(0, -" ago".length) : value;
}

function shouldHandleNavigationClick(event: MouseEvent): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

class AppSidebar extends LitElement {
  override createRenderRoot() {
    return this;
  }

  @property({ attribute: false }) basePath = "";
  @property({ attribute: false }) activeRouteId?: NavigationRouteId;
  @property({ attribute: false }) activePluginTabId = "";
  @property({ attribute: false }) enabledRouteIds?: readonly NavigationRouteId[];
  @property({ attribute: false }) collapsed = false;
  @property({ attribute: false }) connected = false;
  @property({ attribute: false }) canPairDevice = false;
  private memorySessionKey = "";

  @property({ attribute: false, noAccessor: true })
  get sessionKey(): string {
    return this.memorySessionKey;
  }

  set sessionKey(value: string) {
    const previous = this.memorySessionKey;
    if (value !== previous) {
      this.closeChildDialog?.();
      this.closeChildDialog = null;
      this.closeMemoryDrawer();
    }
    this.memorySessionKey = value;
    this.requestUpdate("sessionKey", previous);
  }
  @property({ attribute: false }) sidebarPinnedRoutes: readonly SidebarNavRoute[] =
    DEFAULT_SIDEBAR_PINNED_ROUTES;
  @property({ attribute: false }) sidebarMoreExpanded = false;
  @property({ attribute: false }) themeMode: ThemeMode = "system";
  @litState() private runNotifyMarks: Record<string, RunNotifyMark> = {};
  @litState() private runNotifyBeats: ReadonlySet<string> = new Set();
  // Beats also notify the store's subscribers: copy marks only when they changed.
  private lastRunNotifyMarks: Readonly<Record<string, RunNotifyMark>> | null = null;
  @property({ attribute: false }) onOpenPalette?: () => void;
  @property({ attribute: false }) onToggleSidebar?: () => void;
  @property({ attribute: false }) onToggleMore?: () => void;
  @property({ attribute: false }) onUpdatePinnedRoutes?: (routes: SidebarNavRoute[]) => void;
  @property({ attribute: false }) onPairMobile?: () => void;
  @property({ attribute: false })
  onNavigate?: (routeId: NavigationRouteId, options?: ApplicationNavigationOptions) => void;
  @property({ attribute: false }) onPreloadRoute?: (routeId: NavigationRouteId) => Promise<void>;

  @consume({ context: applicationContext, subscribe: false })
  private context?: ApplicationContext<RouteId>;
  @litState() private customizeMenuPosition: { x: number; y: number } | null = null;
  @litState() private sessionMenu: SidebarSessionMenuState | null = null;
  @litState() private sessionGroupSubmenuOpen = false;
  @litState() private sessionGroupMenu: SidebarSessionGroupMenuState | null = null;
  @litState() private draggingSessionKey: string | null = null;
  @litState() private sessionSortMode: SidebarSessionSortMode = "created";
  @litState() private sessionsGrouping: SidebarSessionsGrouping =
    loadStoredSidebarSessionsGrouping();
  @litState() private sessionSortMenuPosition: { x: number; y: number } | null = null;
  @litState() private sessionsResult: SessionsListResult | null = null;
  @litState() private sessionsAgentId: string | null = null;
  @litState() private sessionsLoading = false;

  private stopSessionsSubscription: (() => void) | undefined;
  private stopSessionCreatedSubscription: (() => void) | undefined;
  private stopAgentsSubscription: (() => void) | undefined;
  private stopAgentSelectionSubscription: (() => void) | undefined;
  private stopGatewaySubscription: (() => void) | undefined;
  private stopRunNotifySubscription: (() => void) | undefined;
  private stopSessionBoardEvents: (() => void) | undefined;
  private readonly sessionBoard = new SessionBoardController({
    requestUpdate: () => this.requestUpdate(),
    getClient: () => this.gatewayClient,
    openSession: (key) => {
      // The desktop shell publishes its own session opener; plain browsers navigate here.
      const bridge = (
        globalThis as unknown as Record<
          string,
          { openSession?: (key: string) => unknown } | undefined
        >
      )["__pinkieNativeBridge"];
      if (typeof bridge?.openSession === "function") {
        bridge.openSession(key);
        return;
      }
      this.selectSession(key);
    },
  });
  private metreBoardBoot: MetreBoardBoot | null = null;
  private customizeMenuTrigger: HTMLElement | null = null;
  private sidebarConnection: SidebarConnectionHandle | null = null;
  private closeChildDialog: (() => void) | null = null;
  private sessionMenuTrigger: HTMLElement | null = null;
  private sessionGroupMenuTrigger: HTMLElement | null = null;
  private sessionSortMenuTrigger: HTMLElement | null = null;
  private sessionRowsByAgent: Record<string, SessionsListResult["sessions"]> = {};
  private sessionCreatedOrder = new Map<string, number>();
  private gatewayClient: GatewayBrowserClient | null = null;
  private sidebarWorktree: SidebarWorktree | null = null;
  private disposeSidebarToast: (() => void) | null = null;
  private disposeManagedList: (() => void) | null = null;
  private projectController: ReturnType<typeof createSidebarProjectController> | null = null;
  private managedStates = new Map<SkinMode, SidebarProjectState>();
  @litState() private managedArchived = false;
  @litState() private managedRows: SidebarRecentSession[] | null = null;
  @litState() private managedLoading = false;
  @litState() private managedError = "";
  @litState() private cleanupBusy = false;
  @litState() private cleanupConfirm = false;
  @litState() private managedLimit = 30;
  @litState() private managedSearch = false;
  private sessionSearch: SessionSearch | null = null;
  private stopSearchHit: (() => void) | null = null;
  private managedCreations = new Map<string, Promise<string | null>>();
  private managedEpoch = 0;
  private managedScopeEpoch = 0;
  private managedOwnershipObserver: ReturnType<DomWatchApi["createObserver"]> | undefined;
  private managedScope: SkinMode | null = null;
  private managedClickTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
  private managedClient: GatewayBrowserClient | null = null;
  private managedResult: SessionsListResult | null = null;
  private cleanupTrigger: HTMLElement | null = null;
  private disposeSidebarHandle: (() => void) | null = null;
  private readonly routePreloadTimers = new Map<
    EventTarget,
    ReturnType<typeof globalThis.setTimeout>
  >();

  override connectedCallback() {
    super.connectedCallback();
    nativeMemoryOwners.add(this.nativeMemoryApi);
    this.syncMemoryOwner();
    this.style.display = "contents";
    this.startSubscriptions();
    this.disposeSidebarToast = installSidebarToast();
    this.disposeManagedList = attachManagedList({
      render: (section, options) => {
        const mode = this.nativeManagedMode();
        if (
          mode &&
          this.isConnected &&
          section === this.querySelector("section.sidebar-sessions") &&
          typeof options === "object" &&
          options !== null &&
          "mode" in options &&
          options.mode === mode
        ) {
          this.onManagedSessionsChange();
          this.requestUpdate();
        }
      },
      handleLinkClick: (key, event) => this.handleManagedLinkClick(key, event),
      invalidate: this.onManagedSessionsChange,
      chooseFolder: (path, request) =>
        this.nativeManagedMode()
          ? this.projects().pickFolder(path, request)
          : Promise.resolve(null),
      viewChildren: (key) => this.viewManagedChildren(key),
      beginRename: (key) => {
        if (!this.nativeManagedMode()) {
          return;
        }
        const row = (this.managedRows ?? this.getSessionNavigationState().recentSessions).find(
          (each) => each.key === key,
        );
        if (row && !row.archived) {
          this.renameSession(row);
        }
      },
    });
    window.addEventListener("laolao:modechange", this.onManagedModeChange);
    window.addEventListener("laolao:sessions-changed", this.onManagedSessionsChange);
    window.addEventListener("pinkie:sidebar-gateway-ready", this.onManagedSessionsChange);
    const domWatch = (window as unknown as { Pinkie?: { domWatch?: DomWatchApi } }).Pinkie
      ?.domWatch;
    this.managedOwnershipObserver = domWatch?.createObserver(() => {
      this.syncMemoryOwner();
      this.sidebarConnection?.sync();
      this.paintLegacyRunNotify();
      if (this.nativeManagedMode() !== this.managedScope) {
        this.requestUpdate();
      }
    });
    this.managedOwnershipObserver?.watch(document.documentElement, {
      childList: true,
      attributes: true,
      attributeFilter: ["data-laolao-mode"],
    });
    this.disposeSidebarHandle = publishSidebarHandle({
      getRequest: () => {
        const client = this.gatewayClient;
        return client ? (method, params) => client.request(method, params) : null;
      },
      navigateSession: (key) => this.selectSession(key),
      getState: () => this.readManagedState(),
      createSession: (options) => this.createManagedPlainSession(options),
      toast: (message) => this.notifySidebar(message),
      sessionMenu: (anchor, key, _title, archived, options) => {
        const row = this.findBridgeSession(key);
        if (
          !row ||
          Boolean(row.archived) !== archived ||
          !(anchor instanceof HTMLElement) ||
          !anchor.isConnected
        ) {
          return;
        }
        const rect = anchor.getBoundingClientRect();
        this.openSessionMenu(row, rect.right, rect.bottom + 4, anchor, options);
      },
      openChildSessionDialog: (key, title, options) =>
        this.openNativeChildDialog(key, title, options),
      isConnected: () => this.connected,
      currentMode: () =>
        resolveCurrentSidebarMode({
          presented: document.documentElement.getAttribute("data-laolao-mode"),
          pageSessionKey:
            new URL(globalThis.location.href).searchParams.get("session") ||
            this.getRouteSessionKey(),
          stored: getSafeLocalStorage()?.getItem(SIDEBAR_ACTIVE_MODE_KEY),
        }),
    });
  }

  private memoryDrawer: MemoryDrawer | null = null;
  private readonly nativeMemoryApi: MemoryUi = Object.freeze({
    open: () => {
      if (this.isConnected && memoryWindow()["__clekkMemoryUI"] === this.nativeMemoryApi) {
        this.openNativeMemoryDrawer();
      }
    },
    close: () => this.closeMemoryDrawer(),
  });

  private syncMemoryOwner() {
    if (!this.isConnected) {
      return;
    }
    const owner = memoryWindow()["__clekkMemoryUI"];
    if (typeof owner?.open !== "function") {
      memoryWindow()["__clekkMemoryUI"] = this.nativeMemoryApi;
    } else if (owner !== this.nativeMemoryApi) {
      this.closeMemoryDrawer();
    }
  }

  private openMemoryDrawer() {
    if (!this.isConnected) {
      return;
    }
    this.syncMemoryOwner();
    memoryWindow()["__clekkMemoryUI"]?.open();
  }

  /** The body layer is never clipped by the sidebar's stacking box. */
  private openNativeMemoryDrawer() {
    if (this.memoryDrawer?.ensureCurrentScope()) {
      return;
    }
    this.closeMemoryDrawer();
    const drawer = document.createElement("openclaw-memory-drawer");
    const readRoute = () => new URL(document.location.href);
    const readMode = () => document.documentElement.getAttribute("data-laolao-mode") || "chat";
    const readGatewayKey = () => this.context?.gateway.snapshot.sessionKey ?? "";
    const route = readRoute();
    const routeKey = route.searchParams.get("session");
    const sidebarKey = this.sessionKey;
    const gatewayKey = readGatewayKey();
    const client = this.gatewayClient;
    const mode = readMode();
    const sessionKey = routeKey || sidebarKey || gatewayKey;
    drawer.mode = mode;
    drawer.sessionKey = sessionKey;
    drawer.isScopeCurrent = () => {
      // A direct history.pushState does not emit popstate. Validate at action
      // and reply time as well as closing on the normal sidebar/session signals.
      const current = readRoute();
      return (
        this.isConnected &&
        memoryWindow()["__clekkMemoryUI"] === this.nativeMemoryApi &&
        this.memoryDrawer === drawer &&
        drawer.sessionKey === sessionKey &&
        drawer.mode === mode &&
        this.sessionKey === sidebarKey &&
        readGatewayKey() === gatewayKey &&
        this.gatewayClient === client &&
        current.pathname === route.pathname &&
        current.searchParams.get("session") === routeKey &&
        readMode() === mode
      );
    };
    drawer.request = (method, params) =>
      client ? client.request(method, params) : Promise.reject(new Error(MEMORY_NOT_READY));
    drawer.onClose = () => this.closeMemoryDrawer(drawer);
    this.memoryDrawer = drawer;
    document.body.append(drawer);
  }

  private closeMemoryDrawer(drawer = this.memoryDrawer) {
    if (!drawer || drawer !== this.memoryDrawer) {
      return;
    }
    this.memoryDrawer = null;
    drawer.remove();
  }

  private legacyMemoryOwner() {
    const owner = memoryWindow()["__clekkMemoryUI"];
    return owner && typeof owner.open === "function" && !nativeMemoryOwners.has(owner)
      ? owner
      : null;
  }

  private renderMemoryEntry() {
    // If the older script inserted its own footer entry before a Lit repaint,
    // leave its listener and menu target in place. When the native entry came
    // first, the legacy ensureEntry() recognizes it and its click delegates above.
    if (
      this.legacyMemoryOwner() &&
      this.querySelector(
        ".sidebar-footer-bar > .laolao-memory-entry:not([data-native-memory-entry])",
      )
    ) {
      return nothing;
    }
    return html`<button
      class="laolao-memory-entry"
      data-native-memory-entry
      type="button"
      title="当前模式的独立长期记忆"
      aria-label="打开当前模式的独立长期记忆"
      @click=${() => this.openMemoryDrawer()}
    ></button>`;
  }

  override disconnectedCallback() {
    globalThis.clearTimeout(this.managedClickTimer);
    this.managedClickTimer = undefined;
    this.closeChildDialog?.();
    this.closeChildDialog = null;
    this.sidebarConnection?.dispose();
    this.sidebarConnection = null;
    this.closeMemoryDrawer();
    if (memoryWindow()["__clekkMemoryUI"] === this.nativeMemoryApi) {
      delete memoryWindow()["__clekkMemoryUI"];
    }
    this.closeManagedSearch();
    this.stopSearchHit?.();
    this.stopSearchHit = null;
    this.managedEpoch++;
    this.managedScopeEpoch++;
    this.managedCreations.clear();
    this.managedOwnershipObserver?.disconnect();
    this.managedOwnershipObserver = undefined;
    this.projectController?.dispose();
    this.projectController = null;
    this.disposeManagedList?.();
    this.disposeManagedList = null;
    this.disposeSidebarToast?.();
    this.disposeSidebarToast = null;
    window.removeEventListener("laolao:modechange", this.onManagedModeChange);
    window.removeEventListener("laolao:sessions-changed", this.onManagedSessionsChange);
    window.removeEventListener("pinkie:sidebar-gateway-ready", this.onManagedSessionsChange);
    this.closeCustomizeMenu();
    this.closeSessionMenu();
    this.closeSessionGroupMenu();
    this.closeSessionSortMenu();
    this.stopSessionsSubscription?.();
    this.stopSessionsSubscription = undefined;
    this.stopSessionCreatedSubscription?.();
    this.stopSessionCreatedSubscription = undefined;
    this.stopAgentsSubscription?.();
    this.stopAgentsSubscription = undefined;
    this.stopAgentSelectionSubscription?.();
    this.stopAgentSelectionSubscription = undefined;
    this.stopGatewaySubscription?.();
    this.stopGatewaySubscription = undefined;
    this.stopRunNotifySubscription?.();
    this.stopRunNotifySubscription = undefined;
    this.stopSessionBoardEvents?.();
    this.stopSessionBoardEvents = undefined;
    this.sessionBoard.detach();
    this.sidebarWorktree?.dispose();
    this.sidebarWorktree = null;
    this.disposeSidebarHandle?.();
    this.disposeSidebarHandle = null;
    this.metreBoardBoot?.dispose();
    this.metreBoardBoot = null;
    this.gatewayClient = null;
    for (const timer of this.routePreloadTimers.values()) {
      globalThis.clearTimeout(timer);
    }
    this.routePreloadTimers.clear();
    super.disconnectedCallback();
  }

  private startSubscriptions() {
    const context = this.context;
    if (
      !context ||
      this.stopSessionsSubscription ||
      this.stopSessionCreatedSubscription ||
      this.stopAgentsSubscription ||
      this.stopAgentSelectionSubscription ||
      this.stopGatewaySubscription
    ) {
      return;
    }
    this.updateGatewayClient(context.gateway.snapshot);
    this.updateSessions(context.sessions.state);
    this.stopSessionsSubscription = context.sessions.subscribe((snapshot) => {
      this.updateSessions(snapshot);
    });
    this.stopSessionCreatedSubscription = context.sessions.subscribeCreated((key) => {
      this.promoteCreatedSession(key);
    });
    this.stopAgentsSubscription = context.agents.subscribe(() => {
      this.requestUpdate();
    });
    this.stopAgentSelectionSubscription = context.agentSelection.subscribe(() => {
      this.requestUpdate();
    });
    this.sessionBoard.attach();
    this.metreBoardBoot = startMetreBoardBoot(globalThis as never, this.gatewayClient);
    this.sessionBoard.handleConnection(context.gateway.snapshot.connected);
    this.stopSessionBoardEvents = context.gateway.subscribeEvents((event) => {
      this.sessionBoard.handleGatewayEvent(event);
    });
    this.stopGatewaySubscription = context.gateway.subscribe((snapshot) => {
      this.updateGatewayClient(snapshot);
      this.metreBoardBoot?.setClient(this.gatewayClient);
      this.sessionBoard.handleConnection(snapshot.connected);
      this.requestUpdate();
    });
    const runNotifyStore = getRunNotifyStore();
    this.lastRunNotifyMarks = runNotifyStore.snapshot().marks;
    this.runNotifyMarks = { ...this.lastRunNotifyMarks };
    this.runNotifyBeats = runNotifyStore.beats();
    this.stopRunNotifySubscription = runNotifyStore.subscribe(() => {
      const marks = runNotifyStore.snapshot().marks;
      if (marks !== this.lastRunNotifyMarks) {
        this.lastRunNotifyMarks = marks;
        this.runNotifyMarks = { ...marks };
      }
      this.runNotifyBeats = runNotifyStore.beats();
      this.paintLegacyRunNotify();
    });
  }

  private paintLegacyRunNotify() {
    // Keep the atomic list/sidebar ownership decision independent from notifications.
    // The foreign notification owner already paints both kinds of rows.
    if (runNotifyOwner() === "native" && this.nativeManagedMode() === null) {
      paintLegacyRunNotifyRows(this, this.runNotifyMarks, this.runNotifyBeats);
    }
  }

  override updated() {
    if (!this.isConnected) {
      return;
    }
    this.startSubscriptions();
    this.paintLegacyRunNotify();
    this.syncMemoryOwner();
    this.sidebarConnection ??= createSidebarConnection({
      doc: document,
      getFooter: () => this.querySelector<HTMLElement>(".sidebar-footer-bar"),
      connected: () => this.connected,
      serverVersion: () =>
        this.context?.config?.current?.serverVersion ||
        this.context?.gateway.snapshot.hello?.server?.version,
      toast: (message) => this.notifySidebar(message),
      watch: (sync) => poll(sync, 1000, { pauseWhenHidden: true }),
    });
    this.sidebarConnection.sync();
    this.sessionBoard.layout(this);
    this.sidebarWorktree ??= mountSidebarWorktree(() => this.gatewayClient);
    this.sidebarWorktree?.mark(this);
    const mode = this.nativeManagedMode();
    if (
      mode !== this.managedScope ||
      this.managedClient !== this.gatewayClient ||
      this.managedResult !== this.sessionsResult
    ) {
      const changed = mode !== this.managedScope || this.managedClient !== this.gatewayClient;
      this.managedScope = mode;
      this.managedClient = this.gatewayClient;
      this.managedResult = this.sessionsResult;
      if (changed) {
        this.managedScopeEpoch++;
        this.managedCreations.clear();
        this.projectController?.dispose();
        this.projectController = null;
        if (!mode) {
          this.managedStates.clear();
        }
        this.managedArchived = false;
        this.managedLimit = 30;
        this.closeManagedSearch();
        this.stopSearchHit?.();
        this.stopSearchHit = null;
        this.cleanupConfirm = false;
      }
      void this.reloadManagedSessions();
      if (mode && this.context && this.gatewayClient) {
        void this.projects().adoptPlacements(this.managedAgent(mode));
      }
    }
  }

  private readonly updateSessions = (snapshot: {
    result: SessionsListResult | null;
    agentId: string | null;
    loading: boolean;
  }) => {
    this.sessionsResult = snapshot.result;
    this.sessionsAgentId = snapshot.agentId;
    this.sessionsLoading = snapshot.loading;
    this.sessionBoard.noteSessionsChanged();
    this.sidebarWorktree?.invalidate();
    if (snapshot.result) {
      for (const row of snapshot.result.sessions) {
        if (row.key && !this.sessionCreatedOrder.has(row.key)) {
          this.sessionCreatedOrder.set(row.key, this.sessionCreatedOrder.size);
        }
      }
    }
    if (snapshot.result && snapshot.agentId) {
      this.sessionRowsByAgent[normalizeAgentId(snapshot.agentId)] = snapshot.result.sessions;
    }
  };

  private updateGatewayClient(snapshot: {
    client: GatewayBrowserClient | null;
    connected: boolean;
  }) {
    const client = snapshot.connected ? snapshot.client : null;
    if (client === this.gatewayClient) {
      return;
    }
    this.closeChildDialog?.();
    this.closeChildDialog = null;
    this.closeMemoryDrawer();
    this.sessionRowsByAgent = {};
    this.sessionCreatedOrder.clear();
    this.gatewayClient = client;
    this.sidebarWorktree?.invalidate();
  }

  private renderBrand() {
    const collapseLabel = this.collapsed ? t("nav.expand") : t("nav.collapse");
    const collapseTooltip = `${collapseLabel} (⌘B)`;
    return html`
      <div class="sidebar-brand">
        <div class="sidebar-brand__identity">
          <img
            class="sidebar-brand__logo"
            src=${controlUiPublicAssetPath("apple-touch-icon.png", this.basePath)}
            alt=""
            aria-hidden="true"
          />
          ${this.collapsed
            ? nothing
            : html`<span class="sidebar-brand__title">${BRAND_NAME}</span>`}
        </div>
        <div class="sidebar-brand__actions">
          ${this.renderSearch()}
          <openclaw-tooltip .content=${collapseTooltip}>
            <button
              class="sidebar-brand__icon"
              type="button"
              @click=${() => this.onToggleSidebar?.()}
              aria-label=${collapseLabel}
              aria-expanded=${String(!this.collapsed)}
            >
              ${this.collapsed ? icons.panelLeftOpen : icons.panelLeftClose}
            </button>
          </openclaw-tooltip>
        </div>
      </div>
    `;
  }

  private getRouteSessionKey(): string {
    return this.sessionKey.trim() || this.context?.gateway.snapshot.sessionKey.trim() || "";
  }

  private readonly compareSidebarSessionRows = (
    a: SessionsListResult["sessions"][number],
    b: SessionsListResult["sessions"][number],
  ) => {
    if (this.sessionSortMode === "updated") {
      return compareSessionRowsByUpdatedAt(a, b);
    }
    return (
      (this.sessionCreatedOrder.get(a.key) ?? Number.MAX_SAFE_INTEGER) -
      (this.sessionCreatedOrder.get(b.key) ?? Number.MAX_SAFE_INTEGER)
    );
  };

  private promoteCreatedSession(sessionKey: string) {
    const currentOrder = this.sessionCreatedOrder.get(sessionKey);
    if (currentOrder === 0) {
      return;
    }
    for (const [key, order] of this.sessionCreatedOrder) {
      if (key !== sessionKey && (currentOrder === undefined || order < currentOrder)) {
        this.sessionCreatedOrder.set(key, order + 1);
      }
    }
    this.sessionCreatedOrder.set(sessionKey, 0);
    this.requestUpdate();
  }

  private getSessionNavigationState() {
    const context = this.context;
    const routeSessionKey = this.getRouteSessionKey();
    const navigation = resolveSessionNavigation({
      result: this.sessionsResult,
      resultAgentId: this.sessionsAgentId,
      sessionKey: routeSessionKey,
      assistantAgentId:
        context?.agentSelection.state.selectedId ?? context?.gateway.snapshot.assistantAgentId,
      hello: context?.gateway.snapshot.hello,
      compareSessions: this.compareSidebarSessionRows,
    });
    const highlightCurrentSession = this.activeRouteId === "chat";
    const toSidebarSession = (row: SessionsListResult["sessions"][number]) => ({
      key: row.key,
      label: resolveSessionDisplayName(row.key, row),
      meta: formatSidebarTimestamp(row.updatedAt),
      href: `${pathForRoute("chat", context?.basePath ?? "")}${searchForSession(row.key)}`,
      active: row.key === navigation.activeRowKey,
      visuallyActive: highlightCurrentSession && row.key === navigation.currentSessionKey,
      hasActiveRun: Boolean(row.hasActiveRun),
      sessionStatus: managedRowStatus(row),
      kind: row.kind,
      pinned: row.pinned === true,
      category: normalizeOptionalString(row.category),
      unread: row.unread === true,
      archived: row.archived === true,
      updatedAt: row.updatedAt,
      spawnedBy: row.spawnedBy,
      hasActiveSubagentRun: row.hasActiveSubagentRun,
    });
    const recentSessions = navigation.recentSessions.map(toSidebarSession);
    const newSessionDisabled = !this.connected || this.sessionsLoading;
    const selectedRunActive = Boolean(navigation.selectedSession?.hasActiveRun);
    return {
      routeSessionKey: navigation.currentSessionKey,
      selectedAgentId: navigation.selectedAgentId,
      recentSessions,
      selectedRunActive,
      newSessionDisabled,
      newSessionTitle: !this.connected ? "Connect to create a new session" : "New session",
    };
  }

  /** Narrow a gateway session row to the fields session-list-tree.ts reads. */
  private toSessionDisplayRow(row: SessionsListResult["sessions"][number]): SessionDisplayRow {
    return {
      key: row.key,
      label: row.label,
      sessionId: row.sessionId,
      status: row.status,
      updatedAt: row.updatedAt ?? undefined,
      spawnedBy: row.spawnedBy,
      hasActiveRun: row.hasActiveRun,
      hasActiveSubagentRun: row.hasActiveSubagentRun,
    };
  }

  /**
   * Tree-shaped view of the current sessions: same parent/child/worker
   * grouping as the legacy laolao-session-list.js injection, via
   * session-list-tree.ts's buildTree/recentPage. K6-2d readiness work --
   * this is the first non-test call site proving the native side can
   * build this shape; it is not yet consumed by render(). Lineage and
   * cross-mode dispatched-parts data (the RPCs the injection polls) are
   * intentionally omitted for now since nothing here renders them yet.
   */
  private buildSessionTree(): SessionTreeNode[] {
    const { routeSessionKey } = this.getSessionNavigationState();
    const rows = (this.sessionsResult?.sessions ?? []).map((row) => this.toSessionDisplayRow(row));
    const roots = buildTree(rows, { currentKey: routeSessionKey });
    return recentPage(roots, 30, routeSessionKey);
  }

  private readonly selectSession = (sessionKey: string) => {
    this.stopSearchHit?.();
    this.stopSearchHit = null;
    if (this.memoryDrawer && this.memoryDrawer.sessionKey !== sessionKey) {
      this.closeMemoryDrawer();
    }
    this.context?.gateway.setSessionKey(sessionKey);
    this.onNavigate?.("chat", {
      search: searchForSession(sessionKey),
    });
  };

  private readonly replaceCurrentSession = (sessionKey: string) => {
    if (this.memoryDrawer && this.memoryDrawer.sessionKey !== sessionKey) {
      this.closeMemoryDrawer();
    }
    this.context?.gateway.setSessionKey(sessionKey);
    if (this.activeRouteId === "chat") {
      this.onNavigate?.("chat", {
        search: searchForSession(sessionKey),
      });
    }
  };

  private readonly selectAgent = (agentId: string) => {
    const context = this.context;
    if (!context) {
      return;
    }
    const { routeSessionKey, selectedAgentId } = this.getSessionNavigationState();
    const nextAgentId = normalizeAgentId(agentId);
    if (nextAgentId === normalizeAgentId(selectedAgentId)) {
      return;
    }
    const nextSessionKey = resolvePreferredSessionForAgent(
      {
        agentsList: context.agents.state.agentsList,
        chatAgentSessionRowsByAgent: this.sessionRowsByAgent,
        sessionsResult: this.sessionsResult,
        sessionKey: routeSessionKey,
      },
      nextAgentId,
    );
    context.agentSelection.set(nextAgentId);
    this.selectSession(nextSessionKey);
  };

  private readonly createSession = async (worktree = false) => {
    const context = this.context;
    if (!context) {
      return;
    }
    const { routeSessionKey, selectedAgentId, newSessionDisabled, selectedRunActive } =
      this.getSessionNavigationState();
    if (newSessionDisabled) {
      return;
    }
    const nextSessionKey = await context.sessions.create({
      // The gateway refuses a child of a running session, and "/new" from a running
      // main session would reset it: mid-reply, the new session starts on its own.
      currentSessionKey: selectedRunActive ? undefined : routeSessionKey,
      agentId: selectedAgentId,
      ...(worktree ? { worktree: true } : {}),
    });
    if (nextSessionKey) {
      this.selectSession(nextSessionKey);
    }
  };

  private readonly patchSession = async (
    session: SidebarRecentSession,
    patch: {
      archived?: boolean;
      pinned?: boolean;
      unread?: boolean;
      label?: string | null;
      category?: string | null;
    },
  ) => {
    const context = this.context;
    if (!context || !this.connected) {
      return;
    }
    const { selectedAgentId } = this.getSessionNavigationState();
    const agentId = parseAgentSessionKey(session.key)?.agentId ?? selectedAgentId;
    const mode = this.nativeManagedMode();
    const scopeEpoch = this.managedScopeEpoch;
    try {
      const patched = await context.sessions.patch(session.key, patch, { agentId });
      if (
        patched &&
        mode &&
        this.nativeManagedMode() === mode &&
        this.managedScopeEpoch === scopeEpoch
      ) {
        if (typeof patch.pinned === "boolean") {
          const state = this.readManagedState();
          const pins = state.pins.filter((key) => key !== session.key);
          if (patch.pinned) {
            pins.push(session.key);
          }
          this.saveManagedState({ ...state, pins });
        }
        void this.reloadManagedSessions();
      }
      if (!patched || patch.archived !== true || !session.active) {
        return;
      }
      this.replaceCurrentSession(
        buildAgentMainSessionKey({
          agentId,
          mainKey: resolveUiConfiguredMainKey({
            agentsList: context.agents.state.agentsList,
            hello: context.gateway.snapshot.hello,
          }),
        }),
      );
    } catch {
      // Session capability publishes the actionable error for the owning page.
    }
  };

  private preloadRoute(routeId: NavigationRouteId, event: Event, immediate = false) {
    scheduleRoutePreload(
      this.routePreloadTimers,
      routeId,
      event,
      (nextRouteId) => this.onPreloadRoute?.(nextRouteId),
      routeId === this.activeRouteId || !this.isRouteEnabled(routeId),
      immediate,
    );
  }

  private readonly cancelPreload = (event: Event) => {
    cancelRoutePreload(this.routePreloadTimers, event);
  };

  private isRouteEnabled(routeId: NavigationRouteId): boolean {
    return this.enabledRouteIds?.includes(routeId) ?? true;
  }

  private readonly openCustomizeMenuFromContext = (event: MouseEvent) => {
    if (this.collapsed) {
      return;
    }
    event.preventDefault();
    this.openCustomizeMenu(event.clientX, event.clientY);
  };

  private openCustomizeMenu(x: number, y: number, trigger: HTMLElement | null = null) {
    // Clamp so the fixed-position menu never overflows the viewport.
    const menuWidth = 240;
    const menuMaxHeight = 420;
    this.closeSessionMenu();
    this.closeSessionGroupMenu();
    this.closeSessionSortMenu();
    this.customizeMenuTrigger = trigger;
    this.customizeMenuPosition = {
      x: Math.max(8, Math.min(x, window.innerWidth - menuWidth - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - menuMaxHeight - 8)),
    };
    document.addEventListener("pointerdown", this.handleDocumentPointerDown, true);
    document.addEventListener("keydown", this.handleDocumentKeydown, true);
    void this.updateComplete.then(() => {
      this.querySelector<HTMLElement>(".sidebar-customize-menu__item")?.focus();
    });
  }

  private closeCustomizeMenu(options: { restoreFocus?: boolean } = {}) {
    const trigger = this.customizeMenuTrigger;
    this.customizeMenuTrigger = null;
    this.customizeMenuPosition = null;
    document.removeEventListener("pointerdown", this.handleDocumentPointerDown, true);
    document.removeEventListener("keydown", this.handleDocumentKeydown, true);
    if (options.restoreFocus) {
      trigger?.focus();
    }
  }

  private findBridgeSession(key: string) {
    const mode = document.documentElement.getAttribute("data-laolao-mode");
    if (sidebarModeForSessionKey(key) !== mode && key !== this.getRouteSessionKey()) {
      return undefined;
    }
    return (this.managedRows ?? this.getSessionNavigationState().recentSessions).find(
      (row) => row.key === key,
    );
  }

  private async detachBridgeSession(session: SidebarRecentSession) {
    const current = this.findBridgeSession(session.key);
    const client = this.gatewayClient;
    const mode = this.nativeManagedMode();
    const epoch = this.managedScopeEpoch;
    if (!current || current.archived || !this.connected || !client || !mode) {
      return;
    }
    const owns = () =>
      this.isConnected &&
      this.gatewayClient === client &&
      this.nativeManagedMode() === mode &&
      this.managedScopeEpoch === epoch;
    try {
      await client.request("pinkie.session.detach", { key: session.key });
      if (owns()) {
        this.onManagedSessionsChange();
      }
    } catch (error) {
      if (owns()) {
        this.notifySidebar(error instanceof Error ? error.message : "移到顶层失败");
      }
    }
  }

  private openNativeChildDialog(key: string, title: string, options: SidebarChildSessionOptions) {
    const row = this.findBridgeSession(key);
    if (
      !row ||
      row.archived ||
      row.spawnedBy ||
      /:subagent:|:pinkie-child:/i.test(key) ||
      !this.connected ||
      !this.gatewayClient
    ) {
      return;
    }
    this.closeSessionMenu();
    this.closeChildDialog?.();
    const client = this.gatewayClient;
    const handle = (window as unknown as Record<string, unknown>)[SIDEBAR_PUBLISH_KEY] as
      | SidebarHandle
      | undefined;
    const mode = document.documentElement.getAttribute("data-laolao-mode");
    const routeKey = this.getRouteSessionKey();
    const isCurrent = () => {
      const live = this.findBridgeSession(key);
      return (
        Boolean(live && !live.archived && !live.spawnedBy) &&
        this.isConnected &&
        this.gatewayClient === client &&
        this.connected &&
        mode === document.documentElement.getAttribute("data-laolao-mode") &&
        routeKey === this.getRouteSessionKey() &&
        (window as unknown as Record<string, unknown>)[SIDEBAR_PUBLISH_KEY] === handle
      );
    };
    if (!handle || isForeignSidebarMenu(window as unknown as Record<string, unknown>)) {
      return;
    }
    this.closeChildDialog = openChildSessionDialog(key, row.label || title, options, {
      request: (method, params, timeout) => handle.gwRequest(method, params, timeout),
      navigate: (nextKey) => handle.navigateSession(nextKey),
      invalidate: () => this.onManagedSessionsChange(),
      isCurrent,
    });
  }

  private openSessionMenu(
    session: SidebarRecentSession,
    x: number,
    y: number,
    trigger: HTMLElement | null = null,
    options: SidebarSessionMenuOptions = {},
  ) {
    const menuWidth = 240;
    const menuMaxHeight = 460;
    this.closeCustomizeMenu();
    this.closeSessionGroupMenu();
    this.closeSessionSortMenu();
    this.sessionMenuTrigger = trigger;
    this.sessionGroupSubmenuOpen = false;
    const clampedX = Math.max(8, Math.min(x, window.innerWidth - menuWidth - 8));
    this.sessionMenu = {
      session,
      options,
      x: clampedX,
      y: Math.max(8, Math.min(y, window.innerHeight - menuMaxHeight - 8)),
      submenuLeft: clampedX + menuWidth * 2 + 4 > window.innerWidth - 8,
    };
    document.addEventListener("pointerdown", this.handleDocumentPointerDown, true);
    document.addEventListener("keydown", this.handleDocumentKeydown, true);
    void this.updateComplete.then(() => {
      this.querySelector<HTMLElement>(".sidebar-session-menu__item")?.focus();
    });
  }

  private closeSessionMenu(options: { restoreFocus?: boolean } = {}) {
    const trigger = this.sessionMenuTrigger;
    this.sessionMenuTrigger = null;
    this.sessionMenu = null;
    this.sessionGroupSubmenuOpen = false;
    document.removeEventListener("pointerdown", this.handleDocumentPointerDown, true);
    document.removeEventListener("keydown", this.handleDocumentKeydown, true);
    if (options.restoreFocus) {
      trigger?.focus();
    }
  }

  private openSessionGroupMenu(group: string, x: number, y: number, trigger: HTMLElement | null) {
    const menuWidth = 224;
    const menuMaxHeight = 160;
    this.closeCustomizeMenu();
    this.closeSessionMenu();
    this.closeSessionSortMenu();
    this.sessionGroupMenuTrigger = trigger;
    this.sessionGroupMenu = {
      group,
      x: Math.max(8, Math.min(x, window.innerWidth - menuWidth - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - menuMaxHeight - 8)),
    };
    document.addEventListener("pointerdown", this.handleDocumentPointerDown, true);
    document.addEventListener("keydown", this.handleDocumentKeydown, true);
    void this.updateComplete.then(() => {
      this.querySelector<HTMLElement>(
        ".sidebar-session-group-menu .sidebar-session-menu__item",
      )?.focus();
    });
  }

  private closeSessionGroupMenu(options: { restoreFocus?: boolean } = {}) {
    const trigger = this.sessionGroupMenuTrigger;
    this.sessionGroupMenuTrigger = null;
    this.sessionGroupMenu = null;
    document.removeEventListener("pointerdown", this.handleDocumentPointerDown, true);
    document.removeEventListener("keydown", this.handleDocumentKeydown, true);
    if (options.restoreFocus) {
      trigger?.focus();
    }
  }

  private openSessionSortMenu(x: number, y: number, trigger: HTMLElement | null = null) {
    const menuWidth = 200;
    const menuMaxHeight = 280;
    this.closeCustomizeMenu();
    this.closeSessionMenu();
    this.closeSessionGroupMenu();
    this.sessionSortMenuTrigger = trigger;
    this.sessionSortMenuPosition = {
      x: Math.max(8, Math.min(x, window.innerWidth - menuWidth - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - menuMaxHeight - 8)),
    };
    document.addEventListener("pointerdown", this.handleDocumentPointerDown, true);
    document.addEventListener("keydown", this.handleDocumentKeydown, true);
    void this.updateComplete.then(() => {
      this.querySelector<HTMLElement>(".sidebar-session-sort-menu__item")?.focus();
    });
  }

  private closeSessionSortMenu(options: { restoreFocus?: boolean } = {}) {
    const trigger = this.sessionSortMenuTrigger;
    this.sessionSortMenuTrigger = null;
    this.sessionSortMenuPosition = null;
    document.removeEventListener("pointerdown", this.handleDocumentPointerDown, true);
    document.removeEventListener("keydown", this.handleDocumentKeydown, true);
    if (options.restoreFocus) {
      trigger?.focus();
    }
  }

  private knownSessionGroups(): string[] {
    const loaded = (this.sessionsResult?.sessions ?? [])
      .map((row) => normalizeOptionalString(row.category))
      .filter((name): name is string => Boolean(name));
    return [...new Set([...loadStoredSessionCustomGroups(), ...loaded])].toSorted((a, b) =>
      a.localeCompare(b),
    );
  }

  private rememberSessionGroup(name: string) {
    const groups = this.knownSessionGroups();
    if (!groups.includes(name)) {
      saveStoredSessionCustomGroups([...groups, name]);
    }
  }

  private renameSession(session: SidebarRecentSession) {
    const nextLabel = window.prompt(t("sessionsView.renameSessionPrompt"), session.label);
    if (nextLabel === null) {
      return;
    }
    void this.patchSession(session, { label: normalizeOptionalString(nextLabel) ?? null });
  }

  private createSessionGroup(session?: SidebarRecentSession) {
    const name = window.prompt(t("sessionsView.newGroupPrompt"))?.trim();
    if (!name) {
      return;
    }
    this.rememberSessionGroup(name);
    if (session) {
      void this.patchSession(session, { category: name });
    } else {
      // Header-created groups start empty; re-render so the section shows up.
      this.requestUpdate();
    }
  }

  private renameSessionGroupFromMenu(group: string) {
    const context = this.context;
    if (!context || !this.connected) {
      return;
    }
    const next = window.prompt(t("sessionsView.renameGroupPrompt"), group)?.trim();
    if (!next || next === group) {
      return;
    }
    void renameSessionGroup(context.sessions, group, next).finally(() => this.requestUpdate());
  }

  private deleteSessionGroupFromMenu(group: string) {
    const context = this.context;
    if (!context || !this.connected) {
      return;
    }
    if (!window.confirm(t("sessionsView.deleteGroupConfirm", { group }))) {
      return;
    }
    void dissolveSessionGroup(context.sessions, group).finally(() => this.requestUpdate());
  }

  private setSessionsGrouping(grouping: SidebarSessionsGrouping) {
    this.sessionsGrouping = grouping;
    try {
      getSafeLocalStorage()?.setItem(SIDEBAR_SESSION_GROUPING_STORAGE_KEY, grouping);
    } catch {
      // ignore storage failures
    }
  }

  private async forkSession(session: SidebarRecentSession) {
    const context = this.context;
    if (!context) {
      return;
    }
    const { selectedAgentId } = this.getSessionNavigationState();
    const agentId = parseAgentSessionKey(session.key)?.agentId ?? selectedAgentId;
    const key = await context.sessions.create({
      parentSessionKey: session.key,
      fork: true,
      agentId,
    });
    if (key) {
      this.selectSession(key);
    }
  }

  private async deleteSession(session: SidebarRecentSession) {
    if (!window.confirm(t("sessionsView.deleteSessionConfirm", { session: session.label }))) {
      return;
    }
    const context = this.context;
    if (!context) {
      return;
    }
    const { selectedAgentId } = this.getSessionNavigationState();
    const agentId = parseAgentSessionKey(session.key)?.agentId ?? selectedAgentId;
    try {
      const deleted = await context.sessions.delete(session.key, {
        agentId,
        deleteTranscript: true,
      });
      if (!deleted || !session.active) {
        return;
      }
      this.replaceCurrentSession(
        buildAgentMainSessionKey({
          agentId,
          mainKey: resolveUiConfiguredMainKey({
            agentsList: context.agents.state.agentsList,
            hello: context.gateway.snapshot.hello,
          }),
        }),
      );
    } catch {
      // Session capability publishes the actionable error for the owning page.
    }
  }

  private readonly handleDocumentPointerDown = (event: PointerEvent) => {
    const path = event.composedPath();
    const menu = this.querySelector(
      ".sidebar-customize-menu, .sidebar-session-menu, .sidebar-session-sort-menu",
    );
    if (menu && path.includes(menu)) {
      return;
    }
    this.closeCustomizeMenu();
    this.closeSessionMenu();
    this.closeSessionGroupMenu();
    this.closeSessionSortMenu();
  };

  private readonly handleDocumentKeydown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      this.closeCustomizeMenu({ restoreFocus: true });
      this.closeSessionMenu({ restoreFocus: true });
      this.closeSessionGroupMenu({ restoreFocus: true });
      this.closeSessionSortMenu({ restoreFocus: true });
    }
  };

  private togglePinnedRoute(routeId: SidebarNavRoute) {
    const pinned = this.sidebarPinnedRoutes;
    const next = pinned.includes(routeId)
      ? pinned.filter((route) => route !== routeId)
      : [...pinned, routeId];
    this.onUpdatePinnedRoutes?.(next);
  }

  private renderCustomizeMenu() {
    const position = this.customizeMenuPosition;
    if (!position) {
      return nothing;
    }
    return html`
      <div
        class="sidebar-customize-menu"
        role="menu"
        aria-label=${t("nav.customize")}
        style="left: ${position.x}px; top: ${position.y}px;"
      >
        <div class="sidebar-customize-menu__title">${t("nav.customize")}</div>
        ${SIDEBAR_NAV_ROUTES.filter((routeId) => this.isRouteEnabled(routeId)).map((routeId) => {
          const pinned = this.sidebarPinnedRoutes.includes(routeId);
          return html`
            <button
              type="button"
              class="sidebar-customize-menu__item"
              role="menuitemcheckbox"
              aria-checked=${String(pinned)}
              @click=${() => this.togglePinnedRoute(routeId)}
            >
              <span class="sidebar-customize-menu__check" aria-hidden="true">
                ${pinned ? icons.check : nothing}
              </span>
              <span class="nav-item__icon" aria-hidden="true"
                >${icons[navigationIconForRoute(routeId)]}</span
              >
              <span class="sidebar-customize-menu__text">${titleForRoute(routeId)}</span>
            </button>
          `;
        })}
        <div class="sidebar-customize-menu__separator" role="separator"></div>
        <button
          type="button"
          class="sidebar-customize-menu__item"
          role="menuitem"
          @click=${() => {
            this.onUpdatePinnedRoutes?.([...DEFAULT_SIDEBAR_PINNED_ROUTES]);
            this.closeCustomizeMenu({ restoreFocus: true });
          }}
        >
          <span class="sidebar-customize-menu__check" aria-hidden="true"></span>
          <span class="nav-item__icon" aria-hidden="true">${icons.refresh}</span>
          <span class="sidebar-customize-menu__text">${t("nav.customizeReset")}</span>
        </button>
      </div>
    `;
  }

  private renderSessionMenu() {
    const menu = this.sessionMenu;
    if (!menu) {
      return nothing;
    }
    const { session } = menu;
    const context = this.context;
    // Guards both Archive and Delete: agent main sessions and active runs are
    // protected from casual retirement in this menu.
    const archiveAllowed = canArchiveSessionRow(
      session,
      resolveUiConfiguredMainKey({
        agentsList: context?.agents.state.agentsList,
        hello: context?.gateway.snapshot.hello,
      }),
    );
    const groups = this.knownSessionGroups();
    return html`
      <div
        class="sidebar-session-menu"
        role="menu"
        aria-label=${t("chat.sidebar.sessionMenu", { session: session.label })}
        style="left: ${menu.x}px; top: ${menu.y}px;"
      >
        <button
          type="button"
          class="sidebar-session-menu__item"
          role="menuitem"
          ?disabled=${!this.connected}
          @click=${() => {
            this.closeSessionMenu();
            void this.patchSession(session, { pinned: !session.pinned });
          }}
        >
          <span class="sidebar-session-menu__icon" aria-hidden="true">${icons.pin}</span>
          <span class="sidebar-session-menu__text"
            >${session.pinned ? t("sessionsView.unpinSession") : t("sessionsView.pinSession")}</span
          >
        </button>
        <button
          type="button"
          class="sidebar-session-menu__item"
          role="menuitem"
          ?disabled=${!this.connected}
          @click=${() => {
            this.closeSessionMenu();
            void this.patchSession(session, { unread: !session.unread });
          }}
        >
          <span class="sidebar-session-menu__icon" aria-hidden="true"
            >${session.unread ? icons.eye : icons.circle}</span
          >
          <span class="sidebar-session-menu__text"
            >${session.unread ? t("sessionsView.markRead") : t("sessionsView.markUnread")}</span
          >
        </button>
        <button
          type="button"
          class="sidebar-session-menu__item"
          role="menuitem"
          ?disabled=${!this.connected}
          @click=${() => {
            this.closeSessionMenu();
            this.renameSession(session);
          }}
        >
          <span class="sidebar-session-menu__icon" aria-hidden="true">${icons.edit}</span>
          <span class="sidebar-session-menu__text">${t("sessionsView.renameSessionMenu")}</span>
        </button>
        <button
          type="button"
          class="sidebar-session-menu__item"
          role="menuitem"
          ?disabled=${!this.connected || this.sessionsLoading}
          @click=${() => {
            this.closeSessionMenu();
            void this.forkSession(session);
          }}
        >
          <span class="sidebar-session-menu__icon" aria-hidden="true">${icons.copy}</span>
          <span class="sidebar-session-menu__text">${t("sessionsView.forkSession")}</span>
        </button>
        ${!session.archived &&
        !session.spawnedBy &&
        !menu.options?.isChild &&
        !/:subagent:|:pinkie-child:/i.test(session.key)
          ? html`<button
              type="button"
              class="sidebar-session-menu__item"
              role="menuitem"
              ?disabled=${!this.connected}
              @click=${() =>
                this.openNativeChildDialog(session.key, session.label, {
                  returnFocus: this.sessionMenuTrigger ?? undefined,
                })}
            >
              <span class="sidebar-session-menu__icon" aria-hidden="true">${icons.copy}</span
              ><span class="sidebar-session-menu__text">开子会话…</span>
            </button>`
          : nothing}
        ${!session.archived && menu.options?.detachable
          ? html` <button
              type="button"
              class="sidebar-session-menu__item"
              role="menuitem"
              ?disabled=${!this.connected}
              @click=${() => {
                this.closeSessionMenu();
                void this.detachBridgeSession(session);
              }}
            >
              <span class="sidebar-session-menu__icon" aria-hidden="true">${icons.folder}</span>
              <span class="sidebar-session-menu__text">移到顶层</span>
            </button>`
          : nothing}
        ${!session.archived && (menu.options?.children ?? 0) > 0
          ? html` <button
              type="button"
              class="sidebar-session-menu__item"
              role="menuitem"
              @click=${() => {
                this.closeSessionMenu();
                this.viewManagedChildren(session.key);
              }}
            >
              <span class="sidebar-session-menu__icon" aria-hidden="true">${icons.folder}</span>
              <span class="sidebar-session-menu__text">查看子会话</span>
            </button>`
          : nothing}
        <div
          class="sidebar-session-menu__submenu-host"
          @pointerenter=${() => {
            this.sessionGroupSubmenuOpen = true;
          }}
          @pointerleave=${() => {
            this.sessionGroupSubmenuOpen = false;
          }}
        >
          <button
            type="button"
            class="sidebar-session-menu__item"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded=${String(this.sessionGroupSubmenuOpen)}
            ?disabled=${!this.connected}
            @click=${() => {
              this.sessionGroupSubmenuOpen = !this.sessionGroupSubmenuOpen;
            }}
          >
            <span class="sidebar-session-menu__icon" aria-hidden="true">${icons.folder}</span>
            <span class="sidebar-session-menu__text">${t("sessionsView.moveToGroupMenu")}</span>
            <span class="sidebar-session-menu__chevron" aria-hidden="true"
              >${icons.chevronRight}</span
            >
          </button>
          ${this.sessionGroupSubmenuOpen
            ? html`
                <div
                  class="sidebar-session-menu sidebar-session-menu__submenu ${menu.submenuLeft
                    ? "sidebar-session-menu__submenu--left"
                    : ""}"
                  role="menu"
                  aria-label=${t("sessionsView.moveToGroupMenu")}
                >
                  ${groups.map(
                    (group) => html`
                      <button
                        type="button"
                        class="sidebar-session-menu__item"
                        role="menuitem"
                        @click=${() => {
                          this.closeSessionMenu();
                          if (session.category !== group) {
                            void this.patchSession(session, { category: group });
                          }
                        }}
                      >
                        <span class="sidebar-session-menu__check" aria-hidden="true"
                          >${session.category === group ? icons.check : nothing}</span
                        >
                        <span class="sidebar-session-menu__text">${group}</span>
                      </button>
                    `,
                  )}
                  <button
                    type="button"
                    class="sidebar-session-menu__item"
                    role="menuitem"
                    @click=${() => {
                      this.closeSessionMenu();
                      this.createSessionGroup(session);
                    }}
                  >
                    <span class="sidebar-session-menu__check" aria-hidden="true"></span>
                    <span class="sidebar-session-menu__text">${t("sessionsView.newGroup")}</span>
                  </button>
                  ${session.category
                    ? html`
                        <div class="sidebar-session-menu__separator" role="separator"></div>
                        <button
                          type="button"
                          class="sidebar-session-menu__item"
                          role="menuitem"
                          @click=${() => {
                            this.closeSessionMenu();
                            void this.patchSession(session, { category: null });
                          }}
                        >
                          <span class="sidebar-session-menu__check" aria-hidden="true"></span>
                          <span class="sidebar-session-menu__text"
                            >${t("sessionsView.removeFromGroup")}</span
                          >
                        </button>
                      `
                    : nothing}
                </div>
              `
            : nothing}
        </div>
        ${this.nativeManagedMode() && !session.archived
          ? html`
              <div class="sidebar-session-menu__separator" role="separator"></div>
              ${Object.keys(this.readManagedState().projects).map(
                (name) => html` <button
                  class="sidebar-session-menu__item"
                  type="button"
                  role="menuitem"
                  ?disabled=${!this.connected}
                  @click=${() => {
                    this.closeSessionMenu();
                    void this.projects().assignSession(session.key, name);
                  }}
                >
                  <span class="sidebar-session-menu__text">移入项目「${name}」</span>
                </button>`,
              )}
              ${projectOfSession(this.readManagedState(), session.key)
                ? html` <button
                    class="sidebar-session-menu__item"
                    role="menuitem"
                    type="button"
                    @click=${() => {
                      this.closeSessionMenu();
                      void this.projects().assignSession(session.key, null);
                    }}
                  >
                    移出项目
                  </button>`
                : nothing}
            `
          : nothing}
        <div class="sidebar-session-menu__separator" role="separator"></div>
        <button
          type="button"
          class="sidebar-session-menu__item"
          role="menuitem"
          ?disabled=${!this.connected || !archiveAllowed}
          @click=${() => {
            this.closeSessionMenu();
            void this.patchSession(session, { archived: !session.archived });
          }}
        >
          <span class="sidebar-session-menu__icon" aria-hidden="true"
            >${session.archived ? icons.archiveRestore : icons.archive}</span
          >
          <span class="sidebar-session-menu__text"
            >${session.archived ? "恢复会话" : t("sessionsView.archiveSession")}</span
          >
        </button>
        <button
          type="button"
          class="sidebar-session-menu__item sidebar-session-menu__item--destructive"
          role="menuitem"
          ?disabled=${!this.connected || !archiveAllowed}
          @click=${() => {
            this.closeSessionMenu();
            void this.deleteSession(session);
          }}
        >
          <span class="sidebar-session-menu__icon" aria-hidden="true">${icons.trash}</span>
          <span class="sidebar-session-menu__text">${t("sessionsView.deleteSessionMenu")}</span>
        </button>
      </div>
    `;
  }

  private renderSessionGroupMenu() {
    const menu = this.sessionGroupMenu;
    if (!menu) {
      return nothing;
    }
    return html`
      <div
        class="sidebar-session-menu sidebar-session-group-menu"
        role="menu"
        aria-label=${t("sessionsView.groupMenu", { group: menu.group })}
        style="left: ${menu.x}px; top: ${menu.y}px;"
      >
        <button
          type="button"
          class="sidebar-session-menu__item"
          role="menuitem"
          ?disabled=${!this.connected}
          @click=${() => {
            this.closeSessionGroupMenu();
            this.renameSessionGroupFromMenu(menu.group);
          }}
        >
          <span class="sidebar-session-menu__icon" aria-hidden="true">${icons.edit}</span>
          <span class="sidebar-session-menu__text">${t("sessionsView.renameGroupMenu")}</span>
        </button>
        <button
          type="button"
          class="sidebar-session-menu__item"
          role="menuitem"
          @click=${() => {
            this.closeSessionGroupMenu();
            this.createSessionGroup();
          }}
        >
          <span class="sidebar-session-menu__icon" aria-hidden="true">${icons.folder}</span>
          <span class="sidebar-session-menu__text">${t("sessionsView.newGroup")}</span>
        </button>
        <div class="sidebar-session-menu__separator" role="separator"></div>
        <button
          type="button"
          class="sidebar-session-menu__item sidebar-session-menu__item--destructive"
          role="menuitem"
          ?disabled=${!this.connected}
          @click=${() => {
            this.closeSessionGroupMenu();
            this.deleteSessionGroupFromMenu(menu.group);
          }}
        >
          <span class="sidebar-session-menu__icon" aria-hidden="true">${icons.trash}</span>
          <span class="sidebar-session-menu__text">${t("sessionsView.deleteGroupMenu")}</span>
        </button>
      </div>
    `;
  }

  private renderSessionSortMenu() {
    const position = this.sessionSortMenuPosition;
    if (!position) {
      return nothing;
    }
    const groupingOptions = [
      { grouping: "category", label: t("sessionsView.groupByCategory") },
      { grouping: "none", label: t("sessionsView.groupByNone") },
    ] as const satisfies ReadonlyArray<{ grouping: SidebarSessionsGrouping; label: string }>;
    return html`
      <div
        class="sidebar-session-sort-menu"
        role="menu"
        aria-label=${t("chat.sidebar.sortSessions")}
        style="left: ${position.x}px; top: ${position.y}px;"
      >
        <div class="sidebar-session-sort-menu__title">${t("sessionsView.groupBy")}</div>
        ${groupingOptions.map(
          (option) => html`
            <button
              type="button"
              class="sidebar-session-sort-menu__item"
              role="menuitemradio"
              aria-checked=${String(this.sessionsGrouping === option.grouping)}
              @click=${() => {
                this.setSessionsGrouping(option.grouping);
                this.closeSessionSortMenu({ restoreFocus: true });
              }}
            >
              <span class="sidebar-session-menu__check" aria-hidden="true">
                ${this.sessionsGrouping === option.grouping ? icons.check : nothing}
              </span>
              <span class="sidebar-session-menu__text">${option.label}</span>
            </button>
          `,
        )}
        <div class="sidebar-session-menu__separator" role="separator"></div>
        <div class="sidebar-session-sort-menu__title">${t("chat.sidebar.sortBy")}</div>
        ${SIDEBAR_SESSION_SORT_OPTIONS.map(
          (option) => html`
            <button
              type="button"
              class="sidebar-session-sort-menu__item"
              role="menuitemradio"
              aria-checked=${String(this.sessionSortMode === option.mode)}
              @click=${() => {
                this.sessionSortMode = option.mode;
                this.closeSessionSortMenu({ restoreFocus: true });
              }}
            >
              <span class="sidebar-session-menu__check" aria-hidden="true">
                ${this.sessionSortMode === option.mode ? icons.check : nothing}
              </span>
              <span class="sidebar-session-menu__text">${t(option.labelKey)}</span>
            </button>
          `,
        )}
      </div>
    `;
  }

  private renderRoute(routeId: NavigationRouteId) {
    const active =
      routeId === "config"
        ? this.activeRouteId !== undefined && isSettingsNavigationRoute(this.activeRouteId)
        : this.activeRouteId === routeId;
    // Disabled routes (e.g. Workboard with the plugin off) stay hidden rather
    // than rendering an inert nav item.
    if (!this.isRouteEnabled(routeId)) {
      return nothing;
    }
    const routeSessionKey = routeId === "chat" ? this.getRouteSessionKey() : "";
    const href =
      routeSessionKey && routeId === "chat"
        ? `${pathForRoute("chat", this.basePath)}${searchForSession(routeSessionKey)}`
        : pathForRoute(routeId, this.basePath);
    const label = titleForRoute(routeId);
    const link = html`
      <a
        href=${href}
        class="nav-item ${active ? "nav-item--active" : ""}"
        @focus=${(event: Event) => this.preloadRoute(routeId, event)}
        @blur=${this.cancelPreload}
        @pointerenter=${(event: Event) => this.preloadRoute(routeId, event)}
        @pointerleave=${this.cancelPreload}
        @touchstart=${(event: TouchEvent) => this.preloadRoute(routeId, event, true)}
        @click=${(event: MouseEvent) => {
          if (!shouldHandleNavigationClick(event)) {
            return;
          }
          event.preventDefault();
          this.onNavigate?.(
            routeId,
            routeId === "chat" && routeSessionKey
              ? {
                  search: searchForSession(routeSessionKey),
                }
              : undefined,
          );
        }}
      >
        <span class="nav-item__icon" aria-hidden="true"
          >${icons[navigationIconForRoute(routeId)]}</span
        >
        ${!this.collapsed ? html`<span class="nav-item__text">${label}</span>` : nothing}
      </a>
    `;
    return this.collapsed
      ? html`<openclaw-tooltip .content=${label}>${link}</openclaw-tooltip>`
      : link;
  }

  /** Dynamic plugin tabs stay in More; only stable static route ids can be persisted as pins. */
  private pluginTabs(): GatewayControlUiPluginTab[] {
    const tabs = this.context?.gateway.snapshot.hello?.controlUiTabs ?? [];
    return ["chat", "control", "agent", "settings"].flatMap((group) =>
      tabs.filter((tab) => (tab.group ?? "control") === group),
    );
  }

  private renderPluginTab(tab: GatewayControlUiPluginTab) {
    const ref = { pluginId: tab.pluginId, id: tab.id };
    const search = pluginTabSearch(ref);
    const href = `${pathForRoute("plugin", this.basePath)}${search}`;
    const active = this.activeRouteId === "plugin" && this.activePluginTabId === pluginTabKey(ref);
    const iconName = tab.icon && Object.hasOwn(icons, tab.icon) ? (tab.icon as IconName) : "puzzle";
    const link = html`
      <a
        href=${href}
        class="nav-item ${active ? "nav-item--active" : ""}"
        @click=${(event: MouseEvent) => {
          if (!shouldHandleNavigationClick(event)) {
            return;
          }
          event.preventDefault();
          this.onNavigate?.("plugin", { search });
        }}
      >
        <span class="nav-item__icon" aria-hidden="true">${icons[iconName]}</span>
        ${!this.collapsed ? html`<span class="nav-item__text">${tab.label}</span>` : nothing}
      </a>
    `;
    return this.collapsed
      ? html`<openclaw-tooltip .content=${tab.label}>${link}</openclaw-tooltip>`
      : link;
  }

  private renderRecentSession(session: SidebarRecentSession) {
    const runNotifyMark = this.runNotifyMarks[session.key] ?? "";
    const rowClass = [
      "sidebar-recent-session",
      "session-row-host",
      session.visuallyActive ? "sidebar-recent-session--active" : "",
      session.pinned ? "session-row-host--pinned" : "",
      session.hasActiveRun ? "session-row-host--running" : "",
      this.draggingSessionKey === session.key ? "sidebar-recent-session--dragging" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const row = html`
      <div
        class=${rowClass}
        data-pinkie-run=${runNotifyMark || nothing}
        data-pinkie-session-status=${session.sessionStatus || nothing}
        data-pinkie-beat=${this.runNotifyBeats.has(session.key) ? "1" : nothing}
        data-session-key=${session.key}
        draggable="true"
        @dragstart=${(event: DragEvent) => {
          if (event.dataTransfer) {
            writeSessionDragData(event.dataTransfer, session.key);
            this.draggingSessionKey = session.key;
          }
        }}
        @dragend=${() => {
          this.draggingSessionKey = null;
        }}
        @contextmenu=${(event: MouseEvent) => {
          event.preventDefault();
          this.openSessionMenu(session, event.clientX, event.clientY);
        }}
        @mouseenter=${(event: MouseEvent) => startHoverMarquee(event.currentTarget as HTMLElement)}
        @mouseleave=${(event: MouseEvent) => stopHoverMarquee(event.currentTarget as HTMLElement)}
      >
        <a
          href=${session.href}
          class="sidebar-recent-session__link"
          draggable="false"
          title=${`${session.label} · ${session.key}`}
          @click=${(event: MouseEvent) => {
            if (!shouldHandleNavigationClick(event)) {
              return;
            }
            if (this.handleManagedLinkClick(session.key, event)) {
              event.preventDefault();
              return;
            }
            event.preventDefault();
            this.selectSession(session.key);
          }}
        >
          ${session.unread
            ? html`<span
                class="session-unread-dot sidebar-recent-session__unread"
                role="img"
                aria-label=${t("sessionsView.unread")}
              ></span>`
            : nothing}
          <span class="sidebar-recent-session__name hover-marquee">${session.label}</span>
        </a>
        <span class="sidebar-recent-session__aside session-row-aside">
          <span class="session-row-trail">
            ${session.hasActiveRun
              ? html`<span
                  class="session-run-spinner"
                  role="img"
                  aria-label=${t("sessionsView.activeRun")}
                  title=${t("sessionsView.activeRun")}
                ></span>`
              : session.meta}
          </span>
          <span class="session-row-actions">
            <button
              class="session-action session-action--pin"
              data-sidebar-session-pin="true"
              type="button"
              title=${session.pinned
                ? t("sessionsView.unpinSession")
                : t("sessionsView.pinSession")}
              aria-label=${session.pinned
                ? t("sessionsView.unpinSession")
                : t("sessionsView.pinSession")}
              ?disabled=${!this.connected}
              @click=${() => void this.patchSession(session, { pinned: !session.pinned })}
            >
              ${icons.pin}
            </button>
            <button
              class="session-action"
              data-sidebar-session-menu="true"
              type="button"
              title=${t("chat.sidebar.openSessionMenu")}
              aria-label=${t("chat.sidebar.openSessionMenu")}
              aria-haspopup="menu"
              @click=${(event: MouseEvent) => {
                event.stopPropagation();
                const trigger = event.currentTarget as HTMLElement;
                const rect = trigger.getBoundingClientRect();
                this.openSessionMenu(session, rect.right, rect.bottom + 4, trigger);
              }}
            >
              ${icons.moreHorizontal}
            </button>
          </span>
        </span>
      </div>
    `;
    // Hover marquee state mutates the row DOM. Keying prevents that state from
    // leaking when Lit reuses this slot for another session after navigation.
    return keyed(session.key, row);
  }

  /** Native compatibility click path. Never steal events from another list owner. */
  private handleManagedLinkClick(key: unknown, event: unknown): boolean {
    const mode = this.nativeManagedMode();
    if (
      !mode ||
      !this.isConnected ||
      typeof key !== "string" ||
      !(event instanceof MouseEvent) ||
      !shouldHandleNavigationClick(event) ||
      this.managedArchived ||
      sidebarModeForSessionKey(key) !== mode ||
      !(event.target instanceof Element)
    ) {
      return false;
    }
    const link = event.target.closest("a.sidebar-recent-session__link");
    const manager = this.querySelector("[data-k6-sidebar-native]");
    const row = link?.closest<HTMLElement>("[data-session-key]");
    if (!link || !row || row.dataset.sessionKey !== key || !manager?.contains(row)) {
      return false;
    }
    const session = (this.managedRows ?? this.getSessionNavigationState().recentSessions).find(
      (entry) => entry.key === key,
    );
    if (!session || session.archived || /:subagent:/i.test(key)) {
      return false;
    }
    // Preserve the original bridge's single-click/double-click distinction.
    // A direct keyboard activation has detail zero and needs no delay.
    globalThis.clearTimeout(this.managedClickTimer);
    this.managedClickTimer = undefined;
    if (event.detail >= 2) {
      this.renameSession(session);
    } else if (!event.detail) {
      this.selectSession(key);
    } else {
      const epoch = this.managedScopeEpoch;
      this.managedClickTimer = globalThis.setTimeout(() => {
        this.managedClickTimer = undefined;
        if (
          this.isConnected &&
          this.managedScopeEpoch === epoch &&
          this.nativeManagedMode() === mode &&
          row.isConnected
        ) {
          this.selectSession(key);
        }
      }, 220);
    }
    return true;
  }

  private nativeManagedMode(): SkinMode | null {
    const presented = document.documentElement.getAttribute("data-laolao-mode") as SkinMode | null;
    if (!presented || !SIDEBAR_MODES.includes(presented)) {
      return null;
    }
    const host = window as unknown as Record<string, unknown>;
    // A script tag covers the period before execution; the published objects
    // cover running inline, concatenated, and late-loaded legacy injections.
    if (
      isForeignManagedList(host) ||
      (this.projectController
        ? this.projectController.legacyOwnsProjects()
        : Boolean(host["__laolaoProjectFolderResult"])) ||
      isForeignSidebarMenu(host) ||
      [
        ...document.querySelectorAll<HTMLScriptElement>(
          'script[src*="laolao-sidebar.js"], script[src*="laolao-session-list.js"]',
        ),
      ].some(
        (script) =>
          !script.noModule &&
          ["", "module", "text/javascript", "application/javascript"].includes(
            script.type.trim().toLowerCase(),
          ),
      )
    ) {
      return null;
    }
    return presented;
  }

  private readonly onManagedModeChange = () => {
    globalThis.clearTimeout(this.managedClickTimer);
    this.managedClickTimer = undefined;
    this.closeChildDialog?.();
    this.closeChildDialog = null;
    this.closeManagedSearch();
    this.stopSearchHit?.();
    this.stopSearchHit = null;
    this.managedEpoch++;
    this.managedScopeEpoch++;
    this.projectController?.dispose();
    this.projectController = null;
    this.managedCreations.clear();
    this.managedScope = null;
    this.managedRows = null;
    this.cleanupConfirm = false;
    this.requestUpdate();
  };

  private viewManagedChildren(key: string) {
    if (!this.nativeManagedMode()) {
      return;
    }
    const state = this.readManagedState();
    const name = projectOfSession(state, key);
    const groupId =
      state.pins.includes(key) || this.managedRows?.some((row) => row.key === key && row.pinned)
        ? "__pins"
        : name
          ? "proj:" + name
          : "__recent";
    this.managedLimit = Math.max(this.managedLimit, this.managedRows?.length ?? 30);
    this.saveManagedState({
      ...state,
      collapsed: { ...state.collapsed, __projects: false, [groupId]: false },
    });
    void this.updateComplete.then(() => {
      Array.from(this.querySelectorAll<HTMLElement>("[data-session-key]"))
        .find((node) => node.dataset.sessionKey === key)
        ?.scrollIntoView?.({ block: "nearest" });
    });
  }

  private readonly onManagedSessionsChange = () => {
    const mode = this.nativeManagedMode();
    if (!mode || !this.context || !this.gatewayClient) {
      return;
    }
    void this.reloadManagedSessions();
    void this.projects().adoptPlacements(this.managedAgent(mode));
  };

  private readManagedState(): SidebarProjectState {
    const mode = this.nativeManagedMode() ?? "chat";
    const existing = this.managedStates.get(mode);
    if (existing) {
      return existing;
    }
    const storage = getSafeLocalStorage();
    if (storage) {
      migrateLegacySidebarState(storage, () => mode);
    }
    const value = storage ? readSidebarModeState(mode, storage) : emptySidebarState();
    this.managedStates.set(mode, value);
    return value;
  }

  private saveManagedState(value: SidebarProjectState) {
    const mode = this.nativeManagedMode();
    if (!mode) {
      return;
    }
    this.managedStates.set(mode, value);
    const storage = getSafeLocalStorage();
    if (storage) {
      writeSidebarModeState(mode, value, storage);
    }
    this.requestUpdate();
  }

  private notifySidebar(message: string) {
    window.dispatchEvent(new CustomEvent("laolao:toast", { detail: { message } }));
  }

  private projects() {
    if (this.projectController) {
      return this.projectController;
    }
    const boundClient = this.gatewayClient;
    const scopeEpoch = this.managedScopeEpoch;
    const ownsScope = () =>
      this.nativeManagedMode() !== null &&
      this.gatewayClient === boundClient &&
      this.managedScopeEpoch === scopeEpoch;
    return (this.projectController = createSidebarProjectController({
      getMode: () => this.nativeManagedMode() ?? "chat",
      isNativeOwner: ownsScope,
      getState: () => this.readManagedState(),
      saveState: (state) => {
        if (ownsScope()) {
          this.saveManagedState(state);
        }
      },
      request: (method, params, timeoutMs) => {
        const sidebar = (window as unknown as Record<string, SidebarHandle | undefined>)[
          SIDEBAR_PUBLISH_KEY
        ];
        return ownsScope() && boundClient && sidebar
          ? sidebar.gwRequest(method, params, timeoutMs)
          : Promise.reject(new Error("还没连上网关"));
      },
      toast: (message) => this.notifySidebar(message),
    }));
  }

  private createManagedPlainSession(options: {
    quiet?: boolean;
    stay?: boolean;
  }): Promise<string | null> {
    const mode = this.nativeManagedMode();
    const context = this.context;
    const client = this.gatewayClient;
    if (!mode || !context || !client || !this.connected) {
      return Promise.resolve(null);
    }
    const scopeEpoch = this.managedScopeEpoch;
    const operation = scopeEpoch + "|" + mode + (options.stay ? "|stay" : "");
    const existing = this.managedCreations.get(operation);
    if (existing) {
      return existing;
    }
    const pending = (async () => {
      try {
        const key = await context.sessions.create({ agentId: this.managedAgent(mode) });
        if (!key) {
          if (options.quiet) {
            throw new Error("新建会话失败");
          }
          this.notifySidebar("新建会话失败");
          return null;
        }
        if (
          this.nativeManagedMode() === mode &&
          this.gatewayClient === client &&
          scopeEpoch === this.managedScopeEpoch
        ) {
          if (!options.stay) {
            this.selectSession(key);
          }
          if (!options.quiet) {
            this.notifySidebar("已新建会话");
          }
          void this.reloadManagedSessions();
          return key;
        }
        return null;
      } finally {
        this.managedCreations.delete(operation);
      }
    })();
    this.managedCreations.set(operation, pending);
    return pending;
  }

  private managedAgent(mode: SkinMode) {
    return mode === "chat" ? "main" : mode;
  }

  private async reloadManagedSessions() {
    const generation = ++this.managedEpoch;
    const mode = this.nativeManagedMode();
    const client = this.gatewayClient;
    const archived = this.managedArchived;
    this.managedRows = null;
    this.managedError = "";
    this.managedLoading = Boolean(mode && client);
    if (!mode || !client || !this.context) {
      this.managedLoading = false;
      return;
    }
    const isCurrent = () =>
      this.isConnected &&
      generation === this.managedEpoch &&
      this.nativeManagedMode() === mode &&
      client === this.gatewayClient &&
      this.managedArchived === archived;
    try {
      const response = await client.request<SessionsListResult>("sessions.list", {
        agentId: this.managedAgent(mode),
        archived,
        limit: 1000,
      });
      if (!isCurrent()) {
        return;
      }
      if (!Array.isArray(response.sessions)) {
        throw new Error("会话列表返回无效");
      }
      const key = this.getRouteSessionKey();
      const pins = this.readManagedState().pins;
      this.managedRows = response.sessions.map((row) => ({
        key: row.key,
        label: resolveSessionDisplayName(row.key, row),
        meta: formatSidebarTimestamp(row.updatedAt),
        href: pathForRoute("chat", this.basePath) + searchForSession(row.key),
        active: row.key === key,
        visuallyActive: this.activeRouteId === "chat" && row.key === key,
        hasActiveRun: Boolean(row.hasActiveRun),
        sessionStatus: managedRowStatus(row),
        hasActiveSubagentRun: row.hasActiveSubagentRun,
        kind: row.kind,
        pinned: row.pinned === true || pins.includes(row.key),
        unread: row.unread === true,
        archived: row.archived ?? archived,
        category: row.category,
        updatedAt: row.updatedAt,
        spawnedBy: row.spawnedBy,
      }));
    } catch {
      if (isCurrent()) {
        this.managedError = "读取会话失败，请重试";
      }
    } finally {
      if (isCurrent()) {
        this.managedLoading = false;
      }
    }
  }

  private showArchived(archived: boolean) {
    this.managedArchived = archived;
    this.managedLimit = 30;
    void this.reloadManagedSessions();
  }

  private openCleanup(event: MouseEvent) {
    if (!this.nativeManagedMode() || !this.connected || this.cleanupBusy) {
      return;
    }
    this.cleanupTrigger = event.currentTarget as HTMLElement;
    this.cleanupConfirm = true;
    void this.updateComplete.then(() => {
      const dialog = this.querySelector<HTMLDialogElement>("[data-k6-cleanup-dialog]");
      if (!dialog || !this.cleanupConfirm) {
        return;
      }
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        } else {
          dialog.setAttribute("open", "");
        }
      }
      this.querySelector<HTMLElement>("[data-k6-cleanup-cancel]")?.focus();
    });
  }

  private closeCleanup() {
    if (this.cleanupBusy) {
      return;
    }
    const dialog = this.querySelector<HTMLDialogElement>("[data-k6-cleanup-dialog]");
    if (dialog?.open) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
    this.cleanupConfirm = false;
    this.cleanupTrigger?.focus();
    this.cleanupTrigger = null;
  }

  private async confirmCleanup() {
    const mode = this.nativeManagedMode();
    const client = this.gatewayClient;
    const context = this.context;
    if (
      !this.cleanupConfirm ||
      this.cleanupBusy ||
      !mode ||
      !client ||
      !context ||
      !this.connected
    ) {
      return;
    }
    const agentId = this.managedAgent(mode);
    const scopeEpoch = this.managedScopeEpoch;
    const isCurrent = () =>
      scopeEpoch === this.managedScopeEpoch &&
      this.isConnected &&
      this.connected &&
      client === this.gatewayClient &&
      mode === this.nativeManagedMode();
    const state = this.readManagedState();
    this.cleanupBusy = true;
    try {
      const result = await cleanupSidebarSessions({
        mode,
        state,
        currentKey: this.getRouteSessionKey(),
        getState: () => this.readManagedState(),
        getCurrentKey: () => this.getRouteSessionKey(),
        getDefaultKey: () =>
          buildAgentMainSessionKey({
            agentId,
            mainKey: resolveUiConfiguredMainKey({
              agentsList: context.agents.state.agentsList,
              hello: context.gateway.snapshot.hello,
            }),
          }),
        isCurrent,
        list: (params) => client.request("sessions.list", params),
        remove: (params) =>
          context.sessions.delete(params.key, { agentId: params.agentId, deleteTranscript: true }),
      });
      if (result.stale) {
        this.notifySidebar(`已停止清理：删除 ${result.deleted} 个会话（模式或连接已切换）`);
      } else if (!result.deleted && !result.failed && !result.skipped) {
        this.notifySidebar("没有需要清理的会话");
      } else {
        this.notifySidebar(
          `清理完成：删除 ${result.deleted} 个会话${result.failed ? `，${result.failed} 个失败` : ""}（当前、置顶、项目内会话已保留）`,
        );
      }
    } catch {
      this.notifySidebar("清理失败，请重试");
    } finally {
      this.cleanupBusy = false;
      this.closeCleanup();
      if (isCurrent()) {
        void this.reloadManagedSessions();
      }
    }
  }

  private renderCleanupDialog() {
    if (!this.cleanupConfirm) {
      return nothing;
    }
    return html`<dialog
      class="laolao-modal-mask"
      data-k6-sidebar-native
      data-k6-cleanup-dialog
      role="dialog"
      aria-modal="true"
      aria-labelledby="k6-cleanup-title"
      @cancel=${(event: Event) => {
        event.preventDefault();
        this.closeCleanup();
      }}
      @keydown=${(event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.preventDefault();
          this.closeCleanup();
        }
        if (event.key === "Tab") {
          const controls = Array.from(
            (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>(
              "button:not(:disabled)",
            ),
          );
          const index = controls.indexOf(document.activeElement as HTMLButtonElement);
          if (
            controls.length &&
            ((event.shiftKey && index <= 0) || (!event.shiftKey && index === controls.length - 1))
          ) {
            event.preventDefault();
            controls[event.shiftKey ? controls.length - 1 : 0]?.focus();
          }
        }
      }}
    >
      <div class="laolao-modal">
        <h3 class="laolao-modal__title" id="k6-cleanup-title">一键清理会话记录</h3>
        <p class="laolao-modal__body">
          只清理当前模式中未整理的会话及聊天记录。当前打开、置顶、运行中和项目内会话都会保留。此操作不可撤销，确定继续吗？
        </p>
        <div class="laolao-modal__buttons">
          <button
            type="button"
            class="laolao-modal__btn"
            data-k6-cleanup-cancel
            ?disabled=${this.cleanupBusy}
            @click=${() => this.closeCleanup()}
          >
            取消
          </button>
          <button
            type="button"
            class="laolao-modal__btn laolao-modal__btn--danger"
            ?disabled=${this.cleanupBusy}
            @click=${() => void this.confirmCleanup()}
          >
            ${this.cleanupBusy ? "清理中…" : "确认清理"}
          </button>
        </div>
      </div>
    </dialog>`;
  }

  private renderManagedGroup(group: ManagedSessionGroup<SidebarRecentSession>, mode: SkinMode) {
    const name = group.id.startsWith("proj:") ? group.label : null;
    const visible = group.collapsed
      ? group.rows.filter((row) => row.hasActiveRun || row.hasActiveSubagentRun)
      : group.id === "__recent"
        ? group.rows.slice(0, this.managedLimit)
        : group.rows;
    const visibleKeys = new Set(visible.map((row) => row.key));
    return html`<div
      class="laolao-group ${name ? "laolao-project" : ""} ${group.collapsed
        ? "laolao-group--collapsed"
        : ""}"
      data-laolao-group=${group.id}
      @dragover=${(event: DragEvent) => {
        if (name && sessionDragActive(event.dataTransfer)) {
          event.preventDefault();
        }
      }}
      @drop=${(event: DragEvent) => {
        const key = readSessionDragData(event.dataTransfer);
        if (name && key && this.nativeManagedMode() === mode) {
          event.preventDefault();
          void this.projects().assignSession(key, name);
        }
      }}
    >
      <div class="laolao-group__head">
        <button
          type="button"
          class="laolao-group__toggle"
          aria-label=${"折叠或展开" + group.label}
          aria-expanded=${String(!group.collapsed)}
          @click=${() => this.projects().toggleCollapsed(group.id)}
        >
          ${icons.chevronDown}
        </button>
        <span
          class="laolao-group__label ${group.folder ? "laolao-group__label--folder" : ""}"
          title=${group.folder || group.label}
          >${group.label}</span
        >
        ${name
          ? html`
              <button
                type="button"
                class="laolao-group__action"
                title="在此项目中新建会话"
                aria-label=${"在" + name + "中新建会话"}
                ?disabled=${!this.connected}
                @click=${async () => {
                  const key = await this.projects().createSession(name, this.managedAgent(mode));
                  if (key && this.nativeManagedMode() === mode) {
                    this.selectSession(key);
                    void this.reloadManagedSessions();
                  }
                }}
              >
                ${icons.plus}
              </button>
              <button
                type="button"
                class="laolao-group__action"
                title="管理项目文件夹"
                aria-label=${"管理" + name + "文件夹"}
                ?disabled=${!this.connected}
                @click=${() => void this.projects().chooseFolderProject(name)}
              >
                ${icons.folder}
              </button>
              ${group.folder
                ? html`<button
                    type="button"
                    class="laolao-group__action laolao-group__open"
                    title="打开项目文件夹"
                    aria-label=${"打开" + name + "文件夹"}
                    @click=${() => this.projects().revealFolder(name)}
                  >
                    ${icons.externalLink}
                  </button>`
                : nothing}
              <button
                type="button"
                class="laolao-group__action"
                title="重命名项目"
                aria-label=${"重命名" + name}
                @click=${() => {
                  const value = window.prompt("项目名称", name);
                  if (value) {
                    this.projects().renameGroup(name, value);
                  }
                }}
              >
                ${icons.penLine}
              </button>
              <button
                type="button"
                class="laolao-group__action"
                title="移除分组（保留会话）"
                aria-label=${"移除" + name + "分组"}
                @click=${() => {
                  if (window.confirm("移除该分组？会话记录将保留。")) {
                    this.projects().removeGroup(name);
                  }
                }}
              >
                ${icons.trash}
              </button>
            `
          : nothing}
      </div>
      ${!group.collapsed && group.folder
        ? html`<div class="laolao-project__path" title=${group.folder}>
            ${group.folder.replace(/^\/Users\/[^/]+/, "~")}
          </div>`
        : nothing}
      ${!group.collapsed || visible.length
        ? html`<div class="laolao-group__list sidebar-recent-sessions__list">
            ${group.dateBuckets && !group.collapsed
              ? group.dateBuckets.map((bucket) => {
                  const rows = bucket.rows.filter((row) => visibleKeys.has(row.key));
                  return rows.length
                    ? html`<div class="pinkie-session-date">${bucket.label}</div>
                        ${rows.map((row) => this.renderManagedBranchRow(row, group.rows))}`
                    : nothing;
                })
              : visible.map((row) => this.renderManagedBranchRow(row, group.rows))}
            ${!visible.length
              ? html`<div class="laolao-group__empty">
                  ${this.managedLoading ? "正在读取…" : name ? "点 ＋ 开始一个会话" : "暂无会话"}
                </div>`
              : nothing}
          </div>`
        : nothing}
      ${group.id === "__recent" && !group.collapsed && group.rows.length > this.managedLimit
        ? html`<button
            class="laolao-managed-button"
            type="button"
            @click=${() => (this.managedLimit += 30)}
          >
            显示更多会话
          </button>`
        : nothing}
    </div>`;
  }

  private renderManagedBranchRow(row: SidebarRecentSession, rows: SidebarRecentSession[]) {
    const keys = new Set(rows.map((each) => each.key));
    return row.spawnedBy && keys.has(row.spawnedBy)
      ? html`<div class="pinkie-session-branch">${this.renderManagedRow(row)}</div>`
      : this.renderManagedRow(row);
  }

  private renderManagedRow(row: SidebarRecentSession) {
    const current = this.getRouteSessionKey();
    return this.renderRecentSession({
      ...row,
      active: row.key === current,
      visuallyActive: this.activeRouteId === "chat" && row.key === current,
      pinned: row.pinned || this.readManagedState().pins.includes(row.key),
    });
  }

  private closeManagedSearch() {
    this.sessionSearch?.close();
    this.sessionSearch = null;
    this.managedSearch = false;
  }

  private openManagedSearch() {
    const mode = this.nativeManagedMode();
    const client = this.gatewayClient;
    if (!mode) {
      return;
    }
    this.closeManagedSearch();
    // A Product popover can outlive its sidebar owner during a handoff. The
    // existing popup keeps its own RPC/listeners; never mount a second one.
    const existing = document.querySelector<HTMLElement>(".pinkie-session-search-mask");
    if (existing) {
      existing.querySelector<HTMLElement>(".pinkie-session-search-input")?.focus();
      return;
    }
    this.stopSearchHit?.();
    this.stopSearchHit = null;
    const current = () =>
      this.isConnected && this.nativeManagedMode() === mode && this.gatewayClient === client;
    this.managedSearch = true;
    this.sessionSearch = openSessionSearch({
      mode,
      agentId: this.managedAgent(mode),
      request: (params) =>
        client
          ? client.request("pinkie.session.search", params)
          : Promise.reject(new Error("网关未连接")),
      current,
      opener: () => this.querySelector<HTMLElement>(".pinkie-sidebar-entry--search"),
      onClose: () => {
        this.sessionSearch = null;
        this.managedSearch = false;
      },
      open: (hit) => {
        this.selectSession(hit.key);
        this.stopSearchHit = scrollToSessionSearchHit(
          hit,
          () =>
            current() &&
            (this.getRouteSessionKey() === hit.key ||
              new URL(location.href).searchParams.get("session") === hit.key),
          (message) => this.notifySidebar(message),
        );
      },
    });
  }

  private renderManagedSessions(fallback: SidebarRecentSession[]) {
    const mode = this.nativeManagedMode();
    if (!mode) {
      return nothing;
    }
    const state = this.readManagedState();
    const rows = this.managedRows ?? (this.managedArchived ? [] : fallback);
    const groups = managedSidebarGroups(rows, state, {
      mode,
      archived: this.managedArchived,
      currentKey: this.getRouteSessionKey(),
    });
    return html`<div
      class="sidebar-recent-sessions laolao-session-manager"
      data-k6-sidebar-native
      aria-label="会话管理"
    >
      <div class="laolao-session-controls">
        <button
          type="button"
          class="laolao-managed-button pinkie-sidebar-entry pinkie-sidebar-entry--search"
          aria-expanded=${String(this.managedSearch)}
          @click=${() =>
            this.managedSearch ? this.closeManagedSearch() : this.openManagedSearch()}
        >
          ${icons.search} 搜索
        </button>
        <button
          type="button"
          class="laolao-managed-button pinkie-sidebar-entry pinkie-sidebar-entry--artifacts"
          @click=${() => {
            const artifacts = (window as unknown as { PinkieArtifacts?: { open?: () => void } })
              .PinkieArtifacts;
            if (artifacts?.open) {
              artifacts.open();
            } else {
              this.notifySidebar("作品库正在准备中");
            }
          }}
        >
          作品
        </button>
        <button
          type="button"
          class="laolao-managed-button"
          ?disabled=${!this.connected}
          @click=${() => this.showArchived(!this.managedArchived)}
        >
          ${this.managedArchived ? "返回进行中的会话" : "已归档"}
        </button>
        ${!this.managedArchived
          ? html`<button
              type="button"
              class="laolao-managed-button laolao-cleanup-btn"
              ?disabled=${!this.connected || this.cleanupBusy}
              @click=${(e: MouseEvent) => this.openCleanup(e)}
            >
              一键清理会话记录
            </button>`
          : nothing}
      </div>
      ${this.managedError
        ? html`<p role="alert">
            ${this.managedError}
            <button type="button" @click=${() => void this.reloadManagedSessions()}>重试</button>
          </p>`
        : nothing}
      <div class="laolao-managed-groups">
        ${groups
          .filter((group) => group.id === "__pins")
          .map((group) => this.renderManagedGroup(group, mode))}
        ${!this.managedArchived
          ? html`<div id="laolao-projects" class="laolao-group">
              <div class="laolao-group__head pinkie-project-heading">
                <button
                  type="button"
                  class="laolao-group__toggle"
                  aria-label="折叠或展开项目"
                  aria-expanded=${String(!state.collapsed["__projects"])}
                  @click=${() => this.projects().toggleCollapsed("__projects")}
                >
                  ${icons.chevronDown}
                </button>
                <span class="laolao-group__label">项目</span>
                <button
                  type="button"
                  class="laolao-group__action laolao-group__add-project"
                  title="选择文件夹并建立项目"
                  aria-label="选择文件夹并建立项目"
                  ?disabled=${!this.connected}
                  @click=${() => void this.projects().chooseFolderProject()}
                >
                  ${icons.folder}
                </button>
                <button
                  type="button"
                  class="laolao-group__action"
                  title="仅创建会话分组"
                  aria-label="仅创建会话分组"
                  @click=${() => {
                    const name = window.prompt("新建会话分组");
                    if (name) {
                      this.projects().createGroup(name);
                    }
                  }}
                >
                  ${icons.plus}
                </button>
              </div>
              ${!state.collapsed["__projects"]
                ? html`<div id="laolao-projects-list" class="laolao-group__list">
                    ${groups
                      .filter((group) => group.id.startsWith("proj:"))
                      .map((group) => this.renderManagedGroup(group, mode))}
                  </div>`
                : nothing}
            </div>`
          : nothing}
        ${groups
          .filter((group) => group.id === "__recent" || group.id === "__archive")
          .map((group) => this.renderManagedGroup(group, mode))}
      </div>
      ${this.renderCleanupDialog()}
    </div>`;
  }

  private renderSessions() {
    const context = this.context;
    const {
      routeSessionKey,
      selectedAgentId,
      recentSessions,
      newSessionDisabled,
      newSessionTitle,
    } = this.getSessionNavigationState();
    const workspaceGit =
      context?.agents.state.agentsList?.agents.find(
        (agent) => normalizeAgentId(agent.id) === normalizeAgentId(selectedAgentId),
      )?.workspaceGit === true;
    const newSessionButton = html`
      <button
        type="button"
        class="sidebar-new-session"
        aria-label=${t("chat.runControls.newSession")}
        ?disabled=${newSessionDisabled}
        @click=${() => void this.createSession()}
      >
        <span class="sidebar-new-session__icon" aria-hidden="true">${icons.plus}</span>
        ${this.collapsed
          ? nothing
          : html`<span class="sidebar-new-session__label"
              >${t("chat.runControls.newSession")}</span
            >`}
      </button>
    `;
    const newSessionControl = workspaceGit
      ? html`
          <div class="sidebar-new-session-group">
            ${newSessionButton}
            <button
              type="button"
              class="sidebar-new-session sidebar-new-session--worktree"
              title=${t("chat.runControls.newSessionWorktree")}
              aria-label=${t("chat.runControls.newSessionWorktree")}
              ?disabled=${newSessionDisabled}
              @click=${() => void this.createSession(true)}
            >
              <span class="sidebar-new-session__icon" aria-hidden="true">${icons.gitBranch}</span>
            </button>
          </div>
        `
      : newSessionButton;
    // Stable navigation ordering carries through each pinned/category bucket;
    // selecting a visible row only moves the active highlight.
    const sections = groupSidebarSessionRows(recentSessions, {
      grouping: this.sessionsGrouping,
      // Stored-but-empty groups stay visible as sections so a freshly created
      // group is usable as a move target before its first session arrives.
      knownGroups: this.sessionsGrouping === "category" ? this.knownSessionGroups() : undefined,
    });
    const hasCategorySections = sections.some((section) => section.category !== undefined);
    return html`
      <section class="sidebar-sessions ${this.collapsed ? "sidebar-sessions--collapsed" : ""}">
        ${this.collapsed ? nothing : this.sessionBoard.renderPill()}
        ${this.collapsed
          ? html`<openclaw-tooltip .content=${newSessionTitle}
              >${newSessionControl}</openclaw-tooltip
            >`
          : newSessionControl}
        ${this.collapsed
          ? nothing
          : this.nativeManagedMode()
            ? this.renderManagedSessions(recentSessions)
            : html`
                <div class="sidebar-recent-sessions" aria-label=${titleForRoute("sessions")}>
                  ${sections.map((section) => {
                    if (section.id === "pinned" || section.category !== undefined) {
                      const group = section.category;
                      return html`
                        <div class="sidebar-recent-sessions__group">
                          <div
                            class="sidebar-recent-sessions__head"
                            @contextmenu=${group
                              ? (event: MouseEvent) => {
                                  event.preventDefault();
                                  this.openSessionGroupMenu(
                                    group,
                                    event.clientX,
                                    event.clientY,
                                    null,
                                  );
                                }
                              : nothing}
                          >
                            <span class="sidebar-recent-sessions__label-text"
                              >${section.id === "pinned"
                                ? t("sessionsView.pinned")
                                : section.category}</span
                            >
                            ${group
                              ? html`
                                  <button
                                    type="button"
                                    class="sidebar-session-group-actions"
                                    title=${t("sessionsView.groupMenu", { group })}
                                    aria-label=${t("sessionsView.groupMenu", { group })}
                                    aria-haspopup="menu"
                                    aria-expanded=${String(this.sessionGroupMenu?.group === group)}
                                    @click=${(event: MouseEvent) => {
                                      event.stopPropagation();
                                      const trigger = event.currentTarget as HTMLElement;
                                      const rect = trigger.getBoundingClientRect();
                                      this.openSessionGroupMenu(
                                        group,
                                        rect.right,
                                        rect.bottom + 4,
                                        trigger,
                                      );
                                    }}
                                  >
                                    ${icons.moreHorizontal}
                                  </button>
                                `
                              : nothing}
                          </div>
                          <div class="sidebar-recent-sessions__list">
                            ${section.rows.map((session) => this.renderRecentSession(session))}
                          </div>
                        </div>
                      `;
                    }
                    return html`
                      <div class="sidebar-recent-sessions__group">
                        <div class="sidebar-recent-sessions__head">
                          <span class="sidebar-recent-sessions__label-text"
                            >${hasCategorySections && section.rows.length > 0
                              ? t("sessionsView.ungrouped")
                              : t("sessionsView.title")}</span
                          >
                          ${this.renderAgentScope(routeSessionKey, selectedAgentId)}
                          <button
                            type="button"
                            class="sidebar-session-sort"
                            title=${t("chat.sidebar.sortSessions")}
                            aria-label=${t("chat.sidebar.sortSessions")}
                            aria-haspopup="menu"
                            aria-expanded=${String(this.sessionSortMenuPosition !== null)}
                            @click=${(event: MouseEvent) => {
                              const trigger = event.currentTarget as HTMLElement;
                              const rect = trigger.getBoundingClientRect();
                              this.openSessionSortMenu(rect.right, rect.bottom + 4, trigger);
                            }}
                          >
                            ${icons.listFilter}
                          </button>
                        </div>
                        <div class="sidebar-recent-sessions__list">
                          ${recentSessions.length === 0
                            ? this.renderChatFallback()
                            : section.rows.map((session) => this.renderRecentSession(session))}
                        </div>
                        <a
                          href=${pathForRoute("sessions", this.basePath)}
                          class="sidebar-recent-sessions__all"
                          @click=${(event: MouseEvent) => {
                            if (!shouldHandleNavigationClick(event)) {
                              return;
                            }
                            event.preventDefault();
                            this.onNavigate?.("sessions");
                          }}
                        >
                          <span>${t("chat.sidebar.allSessions")}</span>
                          <span class="sidebar-recent-sessions__all-icon" aria-hidden="true"
                            >${icons.chevronRight}</span
                          >
                        </a>
                      </div>
                    `;
                  })}
                </div>
              `}
      </section>
    `;
  }

  /** Compact agent scope switcher for the ungrouped session header. */
  private renderAgentScope(sessionKey: string, selectedAgentId: string) {
    const options = resolveSessionAgentFilterOptions({
      agentsList: this.context?.agents.state.agentsList,
      sessionsResult: this.sessionsResult,
      sessionKey,
    });
    if (options.length <= 1) {
      return nothing;
    }
    const selectedLabel =
      options.find((option) => option.id === selectedAgentId)?.label ?? selectedAgentId;
    return html`
      <label class="sidebar-agent-scope" title=${selectedLabel}>
        <select
          data-chat-agent-filter="true"
          aria-label=${t("chat.selectors.agentFilter")}
          .value=${selectedAgentId}
          ?disabled=${!this.connected}
          @change=${(event: Event) => this.selectAgent((event.target as HTMLSelectElement).value)}
        >
          ${options.map(
            (option) =>
              html`<option value=${option.id} ?selected=${option.id === selectedAgentId}>
                ${option.label}
              </option>`,
          )}
        </select>
        <span class="sidebar-agent-scope__chevron" aria-hidden="true">${icons.chevronDown}</span>
      </label>
    `;
  }

  /** Command palette entry point; the palette itself is owned by the shell. */
  private renderSearch() {
    const tooltip = `${t("chat.openCommandPalette")} (${PALETTE_SHORTCUT})`;
    return html`
      <openclaw-tooltip .content=${tooltip}>
        <button
          type="button"
          class="sidebar-brand__icon sidebar-search"
          ?disabled=${!this.onOpenPalette}
          aria-label=${t("chat.openCommandPalette")}
          @click=${() => this.onOpenPalette?.()}
        >
          ${icons.search}
        </button>
      </openclaw-tooltip>
    `;
  }

  private renderMoreSection() {
    if (this.collapsed) {
      return nothing;
    }
    const moreRoutes = sidebarMoreRoutes(this.sidebarPinnedRoutes);
    const expanded = this.sidebarMoreExpanded;
    return html`
      <section class="nav-section nav-section--more ${expanded ? "" : "nav-section--collapsed"}">
        <button
          class="nav-section__label"
          @click=${() => this.onToggleMore?.()}
          aria-expanded=${String(expanded)}
        >
          <span class="nav-section__label-text">${t("nav.more")}</span>
          <span class="nav-section__chevron"> ${icons.chevronDown} </span>
        </button>
        <div class="nav-section__items">
          ${moreRoutes.map((routeId) => this.renderRoute(routeId))}
          ${this.pluginTabs().map((tab) => this.renderPluginTab(tab))}
          <button
            type="button"
            class="nav-item nav-item--action"
            @click=${(event: MouseEvent) => {
              const trigger = event.currentTarget as HTMLElement;
              const rect = trigger.getBoundingClientRect();
              this.openCustomizeMenu(rect.left, rect.bottom + 4, trigger);
            }}
          >
            <span class="nav-item__icon" aria-hidden="true">${icons.penLine}</span>
            <span class="nav-item__text">${t("nav.customize")}</span>
          </button>
        </div>
      </section>
    `;
  }

  private renderChatFallback() {
    return html`
      <a
        href=${pathForRoute("chat", this.basePath)}
        class="sidebar-recent-session ${this.activeRouteId === "chat"
          ? "sidebar-recent-session--active"
          : ""}"
        @click=${(event: MouseEvent) => {
          if (!shouldHandleNavigationClick(event)) {
            return;
          }
          event.preventDefault();
          this.onNavigate?.("chat");
        }}
      >
        <span class="sidebar-recent-session__body">
          <span class="sidebar-recent-session__name">${t("nav.chat")}</span>
        </span>
      </a>
    `;
  }

  override render() {
    const gatewayStatus = t("chat.gatewayStatus", {
      status: this.connected ? t("common.online") : t("common.offline"),
    });
    const settingsActive =
      this.activeRouteId !== undefined && isSettingsNavigationRoute(this.activeRouteId);
    return html`
      <aside class="sidebar ${this.collapsed ? "sidebar--collapsed" : ""}">
        <!-- macOS app only (CSS-gated on html.openclaw-native-macos): use the
             otherwise-empty native titlebar strip instead of a sidebar row. -->
        <img
          class="sidebar-native-brand"
          src="${controlUiPublicAssetPath("favicon.svg", this.basePath)}"
          alt=${BRAND_NAME}
        />
        <div class="sidebar-shell">
          ${this.renderBrand()}
          <div class="sidebar-shell__body">
            <nav class="sidebar-nav" @contextmenu=${this.openCustomizeMenuFromContext}>
              ${this.collapsed ? this.renderRoute("chat") : nothing}
              <div class="nav-section__items">
                ${this.sidebarPinnedRoutes.map((routeId) => this.renderRoute(routeId))}
              </div>
              ${this.renderMoreSection()}
            </nav>
            ${this.renderSessions()}
          </div>
          <div class="sidebar-shell__footer">
            <div class="sidebar-footer-bar">
              <openclaw-tooltip .content=${gatewayStatus}>
                <span
                  class="sidebar-status__dot ${this.connected
                    ? "sidebar-connection-status--online"
                    : "sidebar-connection-status--offline"}"
                  role="img"
                  aria-live="polite"
                  aria-label=${gatewayStatus}
                ></span>
              </openclaw-tooltip>
              <span class="sidebar-footer-bar__spacer"></span>
              <openclaw-tooltip .content=${titleForRoute("config")}>
                <a
                  href=${pathForRoute("config", this.basePath)}
                  class="sidebar-footer-icon ${settingsActive ? "sidebar-footer-icon--active" : ""}"
                  aria-label=${titleForRoute("config")}
                  aria-current=${settingsActive ? "page" : nothing}
                  @focus=${(event: Event) => this.preloadRoute("config", event)}
                  @blur=${this.cancelPreload}
                  @pointerenter=${(event: Event) => this.preloadRoute("config", event)}
                  @pointerleave=${this.cancelPreload}
                  @touchstart=${(event: TouchEvent) => this.preloadRoute("config", event, true)}
                  @click=${(event: MouseEvent) => {
                    if (!shouldHandleNavigationClick(event)) {
                      return;
                    }
                    event.preventDefault();
                    this.onNavigate?.("config");
                  }}
                >
                  ${icons.settings}
                </a>
              </openclaw-tooltip>
              <openclaw-tooltip
                .content=${t("chat.docsOpensInNewTab", { label: t("common.docs") })}
              >
                <a
                  class="sidebar-footer-icon"
                  href="https://docs.openclaw.ai"
                  target=${EXTERNAL_LINK_TARGET}
                  rel=${buildExternalLinkRel()}
                  aria-label=${t("common.docs")}
                >
                  ${icons.book}
                </a>
              </openclaw-tooltip>
              <openclaw-tooltip
                .content=${this.canPairDevice
                  ? t("nodes.pairing.button")
                  : t("nodes.pairing.adminRequired")}
              >
                <button
                  class="sidebar-footer-icon sidebar-pair-mobile"
                  type="button"
                  aria-label=${t("nodes.pairing.button")}
                  ?disabled=${!this.canPairDevice}
                  @click=${() => this.onPairMobile?.()}
                >
                  ${icons.smartphone}
                </button>
              </openclaw-tooltip>
              <span class="sidebar-mode-switch">
                <openclaw-theme-mode-toggle .mode=${this.themeMode}></openclaw-theme-mode-toggle>
              </span>
              ${this.renderMemoryEntry()}
            </div>
          </div>
        </div>
        ${this.renderCustomizeMenu()} ${this.renderSessionMenu()} ${this.renderSessionGroupMenu()}
        ${this.renderSessionSortMenu()}
      </aside>
    `;
  }
}

if (!customElements.get("openclaw-app-sidebar")) {
  customElements.define("openclaw-app-sidebar", AppSidebar);
}
