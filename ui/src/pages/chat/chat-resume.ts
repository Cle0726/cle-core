/**
 * K6 chat-resume: foreground / reconnect recovery for the Control UI chat pane,
 * plus the K6-1b compat bridge that lets `super-pinkie` retire
 * `ui/injections/laolao-resume.js` (2,611 lines) without a behavior change.
 *
 * HARD RULE (also covered by chat-resume.test.ts):
 * Recovery only re-fetches the current session history. It must NEVER
 * synthesize a click on any stop button (`[aria-label*="停止"]`,
 * `[aria-label*="Stop"]`, `.chat-composer__stop`, `.chat-send-btn--stop`, …)
 * and must NEVER abort an in-flight run. When the app is backgrounded the
 * model usually keeps running on the gateway; a synthetic stop would turn a
 * healthy generation into an aborted one. There is no stop/abort code path in
 * this module at all.
 *
 * This module adds no CSS and no `light-dark()` usage. It DOES add one new
 * authoritative namespace, `window.Pinkie.runState`, plus three legacy-shaped
 * globals (`__pinkieActiveChatRuns`, `__laolaoQueueRecovery`,
 * `__laolaoRefreshCurrentChat`) so `super-pinkie`'s five existing consumers
 * (laolao-process-card.js, laolao-tool-stream.js, laolao-queue-steer.js,
 * laolao-web-gpt-collab.js, laolao-deep-think.js) keep working whether or not
 * `laolao-resume.js` itself is still loaded:
 *
 *   - Coexistence mode (laolao-resume.js still loaded): every legacy global
 *     it defines is left completely untouched — each is installed here only
 *     when `typeof window.<global> === "undefined"`. `window.Pinkie.runState`
 *     is always installed (it is a brand-new namespace nothing legacy reads),
 *     without overwriting any other key already on `window.Pinkie`.
 *   - Native takeover mode (laolao-resume.js removed): this module installs
 *     all three legacy-shaped globals itself, backed by the same state as
 *     `window.Pinkie.runState`, and tears them down again once the last pane
 *     using this controller disposes.
 *
 * Earlier-page/history status, terminal repair, stale-busy and selected-
 * session compatibility are installed on the same ref-counted lifetime by
 * chat-resume-compat, including the explicit `__laolaoRecoverCurrentChat`
 * publication. These read-only repairs use the pane's own client.
 *
 * The one subtlety: `laolao-resume.js` itself lazily creates
 * `__pinkieActiveChatRuns` the same way this module does (`instanceof Map`
 * check then assign), so the Map's mere presence does not prove legacy
 * ownership — this module could otherwise mistake a Map it just created
 * itself for evidence that legacy is active, and incorrectly yield forever.
 * `ownedActiveRunMaps` (and `ownedBridgeValues` for the other two globals
 * as well as the explicit recovery hook)
 * tags exactly the values this module installs so the legacy-presence check
 * never matches its own bridge.
 *
 * K6-1c (guard 1 of 5): `pinkie:app-foreground` (the Mac Swift shell's wake
 * notification) drives the same foreground-recovery path as a visibility or
 * persisted-pageshow return.
 */

import { installResumeCompatibility, queueHistoryMatches } from "./chat-resume-compat.ts";

export const MIN_RESUME_GAP_MS = 1500;
export const DEFAULT_SILENT_RUN_THRESHOLD_MS = 30_000;
/** K6-1c (guard 5 of 5): bounded window the compat-bridge ledger targets. */
export const DEFAULT_LIVE_WINDOW = 80;

export type ChatResumeReason =
  | "visibility"
  | "pageshow"
  | "online"
  | "reconnect"
  | "app-foreground"
  | "tier-complete"
  | "session-selected";

export interface ChatResumeOptions {
  /** True when this pane is the active pane (split layouts have several). */
  isActive: () => boolean;
  /** Current pane session key; an empty value disables recovery. */
  getSessionKey: () => string;
  /** Live gateway connection state. */
  isConnected: () => boolean;
  /** Re-fetch the current session history. Must never stop or abort a run. */
  reloadCurrentSession: (sessionKey: string) => void | Promise<unknown>;
  /** Optional: whether the pane currently has a run in flight. */
  isRunActive?: () => boolean;
  /** Optional: last stream activity timestamp for the silent-run heuristic. */
  getLastActivityAt?: () => number | null;
  /** Optional coexistence guard override (tests). */
  isLegacyResumeActive?: () => boolean;
  /** K6-1c (guard 2 of 5): invoked on a `pinkie:tier-complete` wake; falls back to attemptResume("tier-complete") when absent. */
  onTierComplete?: (sessionKey: string) => void | Promise<void>;
  /** K6-1c (guard 3 of 5): invoked on a `pinkie:session-selected` / `laolao:mode-session-handoff` wake; falls back to attemptResume("session-selected") when absent. */
  onSessionSelected?: (sessionKey: string) => void | Promise<void>;
  /** Optional visibility source override (tests). */
  visibilityState?: () => DocumentVisibilityState;
  /** Optional clock override (tests). */
  now?: () => number;
  minResumeGapMs?: number;
  silentRunThresholdMs?: number;
  document?: Document;
  window?: Window;
}

export interface ChatResumeController {
  start: () => void;
  dispose: () => void;
  onConnectionChange: (connected: boolean) => void;
  /** Push the pane's current run-active state into the compat bridge. */
  onRunStateChange: (active: boolean) => void;
}

/** A controller that can also be invoked directly as its cleanup function. */
export type ChatResumeHandle = ChatResumeController & (() => void);

/**
 * The authoritative K6-1b compat-bridge surface installed at
 * `window.Pinkie.runState`. The three legacy `window.__laolao*` /
 * `window.__pinkieActiveChatRuns` globals (installed only when undefined) are
 * thin, identically-shaped adapters over this same state.
 */
export interface PinkieRunState {
  /** K6-1c (guard 5 of 5): bounded live window this bridge instance targets. */
  readonly liveWindow: number;
  /** True when the given session has a tracked active run. */
  isRunActive: (sessionKey: string) => boolean;
  /** Re-fetch history for every currently-active pane. Never stops/aborts a run. */
  refreshCurrentChat: () => Promise<boolean>;
  /** True if a queued item with this id has been marked delivered. */
  isDelivered: (id: string) => boolean;
  /** Mark a queued item's id as delivered. */
  markDelivered: (id: string) => void;
  /** Return (and clear) whichever of the given ids are marked delivered. */
  pruneDelivered: (ids: Iterable<string>) => string[];
}

type ResumeInFlight = { key: string; token: number };

// ---------------------------------------------------------------------------
// K6-1b compat bridge: module-level singleton state.
//
// Shared across every pane's controller so `window.Pinkie.runState`,
// `__pinkieActiveChatRuns`, `__laolaoQueueRecovery` and
// `__laolaoRefreshCurrentChat` reflect every active pane, and so the bridge
// is ref-counted: it is only installed once (first pane to start) and only
// torn down once (last pane to dispose).
// ---------------------------------------------------------------------------

type BridgeControllerEntry = {
  isActive: () => boolean;
  getSessionKey: () => string;
  reloadCurrentSession: (sessionKey: string) => void | Promise<unknown>;
};

type PinkieBridgeGlobalScope = {
  Pinkie?: Record<string, unknown>;
  __pinkieActiveChatRuns?: unknown;
  __laolaoQueueRecovery?: unknown;
  __laolaoRefreshCurrentChat?: unknown;
  __laolaoRecoverCurrentChat?: unknown;
};

type InstalledBridgeGlobals = {
  compatibility: ReturnType<typeof installResumeCompatibility>;
  pinkie: Record<string, unknown>;
  ownsPinkieNamespace: boolean;
  runState: PinkieRunState;
  ownsRunState: boolean;
  ownsEnginesAccessor: boolean;
  activeChatRunsMap: Map<string, boolean> | null;
  ownsActiveChatRuns: boolean;
  queueRecoveryValue: unknown;
  ownsQueueRecovery: boolean;
  refreshCurrentChatValue: unknown;
  ownsRefreshCurrentChat: boolean;
};

const liveBridgeEntries = new Set<BridgeControllerEntry>();
const ownedActiveRunMaps = new WeakSet<Map<string, boolean>>();
const ownedBridgeValues = new WeakSet<object>();
const deliveredQueueIds = new Set<string>();
let bridgeRefCount = 0;
let installedBridge: InstalledBridgeGlobals | null = null;

function bridgeGlobalScope(): PinkieBridgeGlobalScope & Record<string, unknown> {
  return globalThis as unknown as PinkieBridgeGlobalScope & Record<string, unknown>;
}

/**
 * True when a real `__laolao*` hook from legacy `laolao-resume.js` is
 * present. Excludes anything this module installed itself (see
 * `ownedBridgeValues`), so a native-takeover install of
 * `__laolaoRefreshCurrentChat` / `__laolaoQueueRecovery` can never be
 * mistaken for legacy evidence on a later check.
 */
function hasLegacyResumeHooks(g: PinkieBridgeGlobalScope): boolean {
  const refresh = g["__laolaoRefreshCurrentChat"];
  if (typeof refresh === "function" && !ownedBridgeValues.has(refresh)) {
    return true;
  }
  const recovery = g["__laolaoQueueRecovery"];
  if (typeof recovery === "object" && recovery !== null && !ownedBridgeValues.has(recovery)) {
    return true;
  }
  const recover = g["__laolaoRecoverCurrentChat"];
  return typeof recover === "function" && !ownedBridgeValues.has(recover);
}

/**
 * True when `__pinkieActiveChatRuns` is a Map this module did not create
 * itself — i.e. either legacy laolao-resume.js's own Map, or some other
 * consumer's (e.g. laolao-process-card.js) incidental lazy-init. Either way
 * this module must not treat it as its own and must not actively sync it.
 */
function hasForeignActiveRunRegistry(g: PinkieBridgeGlobalScope): boolean {
  const runs = g["__pinkieActiveChatRuns"];
  return runs instanceof Map && !ownedActiveRunMaps.has(runs);
}

/** A legacy resume script still owns the manual Stop capture listener.
 * A foreign run-state Map alone (e.g. from a retained process card) does
 * not own that listener; native Stop must still cancel the watchdog. */
export function legacyResumeOwnsWatchdogCancellation(): boolean {
  return typeof globalThis !== "undefined" && hasLegacyResumeHooks(bridgeGlobalScope());
}

export function defaultLegacyResumeActive(): boolean {
  if (typeof globalThis === "undefined") {
    return false;
  }
  const g = bridgeGlobalScope();
  return hasLegacyResumeHooks(g) || hasForeignActiveRunRegistry(g);
}

function defaultVisibilityState(): DocumentVisibilityState {
  return typeof document !== "undefined" ? document.visibilityState : "visible";
}

function getOrCreatePinkieNamespace(): { pinkie: Record<string, unknown>; created: boolean } {
  const g = bridgeGlobalScope();
  const existing = g.Pinkie;
  if (existing && typeof existing === "object") {
    return { pinkie: existing, created: false };
  }
  const created: Record<string, unknown> = {};
  g.Pinkie = created;
  return { pinkie: created, created: true };
}

/**
 * Lazily, non-destructively exposes `window.Pinkie.engines`, resolving to the
 * K6 pure-engine barrel (`pinkie-engines.ts`). That barrel statically imports
 * this module (to re-export `chatResume`), so this side reaches it only via a
 * dynamic `import()` — never a static one — to avoid a circular static
 * dependency and to keep it out of this module's own bundle until read.
 */
function installEnginesAccessor(pinkie: Record<string, unknown>): boolean {
  if ("engines" in pinkie) {
    return false;
  }
  let cached: Promise<unknown> | null = null;
  Object.defineProperty(pinkie, "engines", {
    configurable: true,
    enumerable: true,
    get(): Promise<unknown> {
      cached ??= import("./pinkie-engines.ts");
      return cached;
    },
  });
  return true;
}

function createPinkieRunState(): PinkieRunState {
  return {
    liveWindow: DEFAULT_LIVE_WINDOW,
    isRunActive(sessionKey: string): boolean {
      const runs = bridgeGlobalScope()["__pinkieActiveChatRuns"];
      return runs instanceof Map && runs.get(sessionKey) === true;
    },
    async refreshCurrentChat(): Promise<boolean> {
      const targets = [...liveBridgeEntries].filter((entry) => entry.isActive());
      if (targets.length === 0) {
        return false;
      }
      const results = await Promise.all(
        targets.map(async (entry): Promise<boolean> => {
          const sessionKey = entry.getSessionKey().trim();
          if (!sessionKey) {
            return false;
          }
          try {
            await Promise.resolve(entry.reloadCurrentSession(sessionKey));
            return true;
          } catch {
            return false;
          }
        }),
      );
      return results.some(Boolean);
    },
    isDelivered(id: string): boolean {
      return deliveredQueueIds.has(id);
    },
    markDelivered(id: string): void {
      if (id) {
        deliveredQueueIds.add(id);
        // K6-1c (guard 5 of 5): FIFO-cap the ledger so a long-lived session
        // can't grow this Set without bound; drop the oldest entries first.
        while (deliveredQueueIds.size > DEFAULT_LIVE_WINDOW * 2) {
          const oldest = deliveredQueueIds.values().next().value;
          if (oldest === undefined) {
            break;
          }
          deliveredQueueIds.delete(oldest);
        }
      }
    },
    pruneDelivered(ids: Iterable<string>): string[] {
      const removed: string[] = [];
      for (const id of ids) {
        if (deliveredQueueIds.delete(id)) {
          removed.push(id);
        }
      }
      return removed;
    },
  };
}

/** Writes into `__pinkieActiveChatRuns` only when this module owns that Map. */
function publishActiveChatRun(sessionKey: string, active: boolean): void {
  if (!installedBridge?.ownsActiveChatRuns || !installedBridge.activeChatRunsMap || !sessionKey) {
    return;
  }
  installedBridge.activeChatRunsMap.set(sessionKey, active);
}

function acquirePinkieRunStateBridge(entry: BridgeControllerEntry): void {
  liveBridgeEntries.add(entry);
  bridgeRefCount += 1;
  if (installedBridge) {
    return;
  }

  const g = bridgeGlobalScope();
  const { pinkie, created: ownsPinkieNamespace } = getOrCreatePinkieNamespace();
  const runState = createPinkieRunState();

  // `window.Pinkie.runState`/`.engines` are a brand-new namespace nothing
  // legacy reads, so they are always installed — but still non-destructively,
  // in case a previous bridge instance (or another module) already set them.
  const ownsRunState = !("runState" in pinkie);
  if (ownsRunState) {
    pinkie.runState = runState;
  }
  const ownsEnginesAccessor = installEnginesAccessor(pinkie);

  let activeChatRunsMap: Map<string, boolean> | null = null;
  const ownsActiveChatRuns = g["__pinkieActiveChatRuns"] === undefined;
  if (ownsActiveChatRuns) {
    activeChatRunsMap = new Map<string, boolean>();
    ownedActiveRunMaps.add(activeChatRunsMap);
    g["__pinkieActiveChatRuns"] = activeChatRunsMap;
  }

  let queueRecoveryValue: unknown = null;
  const ownsQueueRecovery = g["__laolaoQueueRecovery"] === undefined;
  if (ownsQueueRecovery) {
    queueRecoveryValue = {
      isDelivered: (item: unknown, messages?: unknown[]): boolean => {
        const id = (item as { id?: unknown } | null)?.id;
        return (
          typeof id === "string" &&
          (runState.isDelivered(id) ||
            Boolean(messages?.some((message) => queueHistoryMatches(item, message))))
        );
      },
      recover: async (pane: unknown, reason?: string): Promise<boolean> =>
        installedBridge?.compatibility.recoverQueue(pane, reason) ?? false,
      pruneDelivered: async (pane: unknown): Promise<string[]> => {
        const queue = (pane as { state?: { chatQueue?: unknown } } | null)?.state?.chatQueue;
        const ids = Array.isArray(queue)
          ? queue
              .map((item) => (item as { id?: unknown } | null)?.id)
              .filter((id): id is string => typeof id === "string")
          : [];
        const known = runState.pruneDelivered(ids);
        const confirmed = (await installedBridge?.compatibility.pruneQueue(pane)) ?? [];
        return [...new Set([...known, ...confirmed])];
      },
    };
    ownedBridgeValues.add(queueRecoveryValue as object);
    g["__laolaoQueueRecovery"] = queueRecoveryValue;
  }

  let refreshCurrentChatValue: unknown = null;
  const ownsRefreshCurrentChat = g["__laolaoRefreshCurrentChat"] === undefined;
  if (ownsRefreshCurrentChat) {
    refreshCurrentChatValue = runState.refreshCurrentChat;
    ownedBridgeValues.add(refreshCurrentChatValue as object);
    g["__laolaoRefreshCurrentChat"] = refreshCurrentChatValue;
  }

  const compatibility = installResumeCompatibility(
    g,
    () => hasLegacyResumeHooks(g),
    publishActiveChatRun,
  );
  if (g["__laolaoRecoverCurrentChat"] === compatibility.recover) {
    ownedBridgeValues.add(compatibility.recover);
  }

  installedBridge = {
    compatibility,
    pinkie,
    ownsPinkieNamespace,
    runState,
    ownsRunState,
    ownsEnginesAccessor,
    activeChatRunsMap,
    ownsActiveChatRuns,
    queueRecoveryValue,
    ownsQueueRecovery,
    refreshCurrentChatValue,
    ownsRefreshCurrentChat,
  };
}

function releasePinkieRunStateBridge(entry: BridgeControllerEntry): void {
  if (!liveBridgeEntries.has(entry)) {
    return;
  }
  liveBridgeEntries.delete(entry);
  bridgeRefCount = Math.max(0, bridgeRefCount - 1);
  if (bridgeRefCount > 0 || !installedBridge) {
    return;
  }

  const g = bridgeGlobalScope();
  const current = installedBridge;
  current.compatibility.dispose();
  installedBridge = null;

  if (current.ownsRunState && current.pinkie.runState === current.runState) {
    delete current.pinkie.runState;
  }
  if (current.ownsEnginesAccessor) {
    delete current.pinkie.engines;
  }
  if (current.ownsPinkieNamespace && Object.keys(current.pinkie).length === 0) {
    delete g.Pinkie;
  }
  if (current.ownsActiveChatRuns && g["__pinkieActiveChatRuns"] === current.activeChatRunsMap) {
    delete g["__pinkieActiveChatRuns"];
  }
  if (current.ownsQueueRecovery && g["__laolaoQueueRecovery"] === current.queueRecoveryValue) {
    delete g["__laolaoQueueRecovery"];
  }
  if (
    current.ownsRefreshCurrentChat &&
    g["__laolaoRefreshCurrentChat"] === current.refreshCurrentChatValue
  ) {
    delete g["__laolaoRefreshCurrentChat"];
  }
  deliveredQueueIds.clear();
}

// ---------------------------------------------------------------------------
// K6-1d: native dispatch of the three `window` events `laolao-resume.js`
// previously only *listened* for and never produced itself for a native run:
// `pinkie:gateway-reconnected`, `pinkie:history-rebuilding` (dispatched from
// chat-history.ts's loadChatHistoryUncached — see isRetryableStartupUnavailable),
// and `pinkie:app-background`. Tracked once at module scope, not per pane, so a
// split-pane layout (two independent controllers observing the same connection
// and document-visibility state) never double-fires what legacy fired exactly
// once. Skipped while legacy laolao-resume.js is still loaded (the same
// `isLegacyResumeActive()` coexistence guard used everywhere else in this
// module), so native and legacy can never both dispatch for one transition.
// ---------------------------------------------------------------------------
let nativeGatewayWasConnected = false;
let nativeDocumentWasHidden = false;

export function dispatchNativePinkieEvent(name: string): void {
  if (typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(new CustomEvent(name));
}

/** Call from every controller's onConnectionChange(next) with the same `next`. */
function notifyNativeGatewayConnectionChange(
  nextConnected: boolean,
  isLegacyResumeActive: () => boolean,
): void {
  if (!nextConnected) {
    nativeGatewayWasConnected = false;
    return;
  }
  if (!nativeGatewayWasConnected && !isLegacyResumeActive()) {
    dispatchNativePinkieEvent("pinkie:gateway-reconnected");
  }
  nativeGatewayWasConnected = true;
}

/** Call from every controller's handleVisibilityChange with the same hidden state. */
function notifyNativeDocumentVisibilityChange(
  hidden: boolean,
  isLegacyResumeActive: () => boolean,
): void {
  if (!hidden) {
    nativeDocumentWasHidden = false;
    return;
  }
  if (!nativeDocumentWasHidden && !isLegacyResumeActive()) {
    dispatchNativePinkieEvent("pinkie:app-background");
  }
  nativeDocumentWasHidden = true;
}

/** Test-only: module-level dispatch dedup state otherwise outlives any one controller/test. */
export function resetNativeResumeDispatchStateForTest(): void {
  nativeGatewayWasConnected = false;
  nativeDocumentWasHidden = false;
}

export function createChatResumeController(options: ChatResumeOptions): ChatResumeController {
  const doc = options.document ?? (typeof document !== "undefined" ? document : undefined);
  const win = options.window ?? (typeof window !== "undefined" ? window : undefined);
  const now = options.now ?? (() => Date.now());
  const visibilityState = options.visibilityState ?? defaultVisibilityState;
  const isLegacyResumeActive = options.isLegacyResumeActive ?? defaultLegacyResumeActive;
  const minResumeGapMs = options.minResumeGapMs ?? MIN_RESUME_GAP_MS;
  const silentRunThresholdMs = options.silentRunThresholdMs ?? DEFAULT_SILENT_RUN_THRESHOLD_MS;

  const bridgeEntry: BridgeControllerEntry = {
    isActive: options.isActive,
    getSessionKey: options.getSessionKey,
    reloadCurrentSession: options.reloadCurrentSession,
  };

  let started = false;
  let disposed = false;
  let connected: boolean | null = null;
  let hasConnectedOnce = false;
  let disconnected = false;
  let wasOffline = false;
  let hiddenSince: number | null = null;
  let lastResumeAt = Number.NEGATIVE_INFINITY;
  let inFlight: ResumeInFlight | null = null;
  let requestToken = 0;
  // K6-1c (guard 3 of 5): the session key this pane last published into the
  // active-run bridge, so a session switch can clear the stale entry left
  // behind under the old key.
  let lastPublishedSession: string | null = null;

  const shouldResumeNow = (): boolean => {
    if (hiddenSince !== null || disconnected || wasOffline) {
      return true;
    }
    if (options.isRunActive?.() !== true) {
      return false;
    }
    const lastActivityAt = options.getLastActivityAt?.();
    return typeof lastActivityAt === "number" && now() - lastActivityAt >= silentRunThresholdMs;
  };

  const attemptResume = (_reason: ChatResumeReason): void => {
    if (disposed || started === false || isLegacyResumeActive()) {
      return;
    }
    if (!options.isActive()) {
      return;
    }
    const sessionKey = options.getSessionKey().trim();
    if (!sessionKey) {
      return;
    }
    // Zero requests while the document is hidden: the next foreground event
    // performs the single catch-up fetch.
    if (visibilityState() === "hidden") {
      return;
    }
    if (!options.isConnected()) {
      return;
    }
    if (!shouldResumeNow()) {
      return;
    }
    // Deduplicate per session: one in-flight recovery per session key.
    if (inFlight?.key === sessionKey) {
      return;
    }
    const at = now();
    if (at - lastResumeAt < minResumeGapMs) {
      return;
    }
    hiddenSince = null;
    disconnected = false;
    wasOffline = false;
    lastResumeAt = at;
    const token = ++requestToken;
    inFlight = { key: sessionKey, token };
    try {
      const result = options.reloadCurrentSession(sessionKey);
      if (result && typeof (result as PromiseLike<unknown>).then === "function") {
        void Promise.resolve(result)
          .catch(() => undefined)
          .finally(() => {
            if (inFlight?.token === token) {
              inFlight = null;
            }
          });
      } else if (inFlight?.token === token) {
        inFlight = null;
      }
    } catch {
      if (inFlight?.token === token) {
        inFlight = null;
      }
    }
  };

  const handleVisibilityChange = (): void => {
    if (disposed) {
      return;
    }
    if (visibilityState() === "hidden") {
      notifyNativeDocumentVisibilityChange(true, isLegacyResumeActive);
      if (hiddenSince === null) {
        hiddenSince = now();
      }
      return;
    }
    notifyNativeDocumentVisibilityChange(false, isLegacyResumeActive);
    attemptResume("visibility");
  };

  const handlePageShow = (event: Event): void => {
    // Only bfcache restores: a normal pageshow must not trigger a reload.
    if ((event as PageTransitionEvent).persisted !== true) {
      return;
    }
    // A persisted pageshow means the page was frozen/hidden by definition.
    if (hiddenSince === null) {
      hiddenSince = now();
    }
    attemptResume("pageshow");
  };

  const handleOnline = (): void => {
    wasOffline = true;
    attemptResume("online");
  };

  const handleOffline = (): void => {
    wasOffline = true;
  };

  // K6-1c (guard 1 of 5): the Mac Swift shell's wake notification. There is
  // no `visibilitychange` guarantee around this signal, so treat it exactly
  // like a persisted pageshow: mark the page as having been away (if it
  // wasn't already) and run the same gated catch-up fetch. `attemptResume`
  // already enforces the `isLegacyResumeActive()` coexistence guard and the
  // `minResumeGapMs` cooldown, so both requirements fall out for free.
  const handleAppForeground = (): void => {
    if (disposed) {
      return;
    }
    if (hiddenSince === null) {
      hiddenSince = now();
    }
    attemptResume("app-foreground");
  };

  const onRunStateChange = (active: boolean): void => {
    if (disposed || !options.isActive()) {
      return;
    }
    const sessionKey = options.getSessionKey().trim();
    if (!sessionKey) {
      return;
    }
    publishActiveChatRun(sessionKey, active);
    lastPublishedSession = sessionKey;
  };

  // K6-1c (guard 2 of 5): the native-first-tier-complete wake. When a host
  // supplies `onTierComplete`, defer to it entirely; otherwise fall back to
  // the same gated catch-up fetch as every other resume trigger.
  const handleTierComplete = (event: Event): void => {
    if (disposed || !options.isActive() || isLegacyResumeActive()) {
      return;
    }
    const detail = (event as CustomEvent<{ sessionKey?: unknown } | undefined>).detail;
    const sessionKey =
      typeof detail?.sessionKey === "string" && detail.sessionKey.trim()
        ? detail.sessionKey.trim()
        : options.getSessionKey().trim();
    if (!sessionKey) {
      return;
    }
    if (options.onTierComplete) {
      void options.onTierComplete(sessionKey);
      return;
    }
    hiddenSince ??= now();
    attemptResume("tier-complete");
  };

  // K6-1c (guard 3 of 5): a session switch signaled by the native shell
  // (`pinkie:session-selected`) or by `laolao-resume.js`'s own mode/session
  // handoff (`laolao:mode-session-handoff`). Either way, clear any stale
  // active-run entry left behind under the previously published session key
  // before resuming on the newly selected one.
  const handleSessionSelected = (event: Event): void => {
    if (disposed || !options.isActive() || isLegacyResumeActive()) {
      return;
    }
    const detail = (event as CustomEvent<{ sessionKey?: unknown } | undefined>).detail;
    const targetSessionKey =
      typeof detail?.sessionKey === "string" && detail.sessionKey.trim()
        ? detail.sessionKey.trim()
        : options.getSessionKey().trim();
    if (lastPublishedSession && lastPublishedSession !== targetSessionKey) {
      publishActiveChatRun(lastPublishedSession, false);
    }
    if (!targetSessionKey) {
      return;
    }
    if (options.onSessionSelected) {
      void options.onSessionSelected(targetSessionKey);
      return;
    }
    if (installedBridge?.compatibility.selected(targetSessionKey)) {
      return;
    }
    hiddenSince ??= now();
    attemptResume("session-selected");
  };

  const start = (): void => {
    if (started || disposed) {
      return;
    }
    started = true;
    if (visibilityState() === "hidden") {
      hiddenSince = now();
    } else if (bridgeRefCount === 0) {
      // A return to visible may have gone unobserved while no pane was mounted.
      // Only a delivered visibilitychange marks a hide; it may still be queued.
      nativeDocumentWasHidden = false;
    }
    doc?.addEventListener("visibilitychange", handleVisibilityChange);
    win?.addEventListener("pageshow", handlePageShow);
    win?.addEventListener("online", handleOnline);
    win?.addEventListener("offline", handleOffline);
    win?.addEventListener("pinkie:app-foreground", handleAppForeground);
    win?.addEventListener("pinkie:tier-complete", handleTierComplete);
    win?.addEventListener("pinkie:session-selected", handleSessionSelected);
    win?.addEventListener("laolao:mode-session-handoff", handleSessionSelected);
    acquirePinkieRunStateBridge(bridgeEntry);
    // Seed the bridge with whatever run state the pane already reports; later
    // changes arrive via explicit onRunStateChange() pushes from the host.
    onRunStateChange(options.isRunActive?.() === true);
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    doc?.removeEventListener("visibilitychange", handleVisibilityChange);
    win?.removeEventListener("pageshow", handlePageShow);
    win?.removeEventListener("online", handleOnline);
    win?.removeEventListener("offline", handleOffline);
    win?.removeEventListener("pinkie:app-foreground", handleAppForeground);
    win?.removeEventListener("pinkie:tier-complete", handleTierComplete);
    win?.removeEventListener("pinkie:session-selected", handleSessionSelected);
    win?.removeEventListener("laolao:mode-session-handoff", handleSessionSelected);
    inFlight = null;
    releasePinkieRunStateBridge(bridgeEntry);
  };

  const onConnectionChange = (next: boolean): void => {
    if (disposed) {
      return;
    }
    const previous = connected;
    connected = next;
    if (next) {
      // Mirrors legacy laolao-resume.js's own gateway-store callback trigger
      // ("not connected before -> connected now"), which fires on the very
      // first connect too -- a broader condition than the reconnect-only
      // guard just below, so this uses its own module-level dedup state.
      notifyNativeGatewayConnectionChange(true, isLegacyResumeActive);
      // Only a reconnect after this controller already observed a live
      // connection is a recovery trigger; the initial connect is not.
      if (previous === false && hasConnectedOnce) {
        disconnected = true;
        attemptResume("reconnect");
      }
      hasConnectedOnce = true;
      onRunStateChange(options.isRunActive?.() === true);
      return;
    }
    notifyNativeGatewayConnectionChange(false, isLegacyResumeActive);
    if (previous === true) {
      // connected: true -> false. Remember the outage until a recovery runs.
      disconnected = true;
    }
  };

  return { start, dispose, onConnectionChange, onRunStateChange };
}

/**
 * Start the resume controller and return a callable cleanup handle. Calling
 * the handle (or `handle.dispose()`) removes every listener and releases
 * this pane's share of the K6-1b compat bridge.
 */
export function startChatResume(options: ChatResumeOptions): ChatResumeHandle {
  const controller = createChatResumeController(options);
  controller.start();
  const cleanup = (): void => controller.dispose();
  return Object.assign(cleanup, {
    start: controller.start,
    dispose: controller.dispose,
    onConnectionChange: controller.onConnectionChange,
    onRunStateChange: controller.onRunStateChange,
  });
}
