/**
 * K6-3c context-compaction-controller: native runtime controller for the
 * Control UI chat pane's context-usage tracking and compaction lifecycle,
 * built on top of the pure helpers in `context-compaction.ts` (864 lines of
 * math/copy with no DOM reads or writes).
 *
 * This module adds no CSS and no DOM reads/writes of its own: `super-pinkie`
 * C7 still runs `laolao-context-compact.js` in parallel until the K6-3d
 * cutover, so rendering stays with the legacy injection for now. This
 * controller only maintains state and exposes it via `getSnapshot()` /
 * `subscribe()` for the eventual native render path.
 *
 * Coexistence mirrors `chat-resume.ts`'s ref-counted compat bridge:
 *
 *   - `window.Pinkie.contextCompact` is always installed (first pane to
 *     start), non-destructively, and torn down on the last pane's dispose.
 *   - `window.__laolaoContextCompact` is installed ONLY when absent, so a
 *     real legacy value is never overwritten. Values this module installs
 *     are tagged in `ownedBridgeValues` so a later check never mistakes its
 *     own bridge for legacy evidence.
 *   - While legacy is active (`isLegacyActive()` true), *passive* gateway
 *     events (`handleGatewayEvent` without `forceNative: true`) are no-ops:
 *     no localStorage write, no background `sessions.list` RPC. This avoids
 *     storage races and duplicate requests against the legacy script.
 *     Explicit calls -- `compact()`, `fetchContextCapacity()`, `seedUsage()`,
 *     `handleGatewayEvent(..., { forceNative: true })`, and anything called
 *     through `window.Pinkie.contextCompact` -- always run normally.
 *   - `session.message` live-usage tracking has no storage/RPC side effects
 *     (it only updates in-memory usage figures via the pure `applyLiveMessage`
 *     helper), so it is processed regardless of legacy state.
 */

import { parseAgentSessionKey } from "../../lib/sessions/session-key.ts";
import {
  applyLiveMessage,
  beginCompactionState,
  compactionNoticeCopy,
  compactionStorageKey,
  contextCapacity as pureContextCapacity,
  contextRows,
  contextViewerAmountText,
  contextViewerAria,
  contextViewerCompactButton,
  contextViewerHeadTitle,
  contextViewerLevel,
  contextViewerNotes,
  contextViewerPercentText,
  contextViewerSourceText,
  contextViewerUsedText,
  describeThreshold,
  finishCompactionState,
  isActiveCompactionPhase,
  mergeCompactionAfterTokens,
  mergeCompactionBaseline,
  metreRows,
  readCompactionState as pureReadCompactionState,
  reconcileCompactionState,
  reduceCompactionEvent,
  resolveCapacityWithLiveUsage,
  saveCompactionState,
  type CompactionEventPayload,
  type CompactionNoticeCopy,
  type CompactionState,
  type CompactionStorage,
  type ContextCapacity,
  type ContextDefaults,
  type ContextRow,
  type ContextSessionLike,
  type LiveUsage,
  type SessionInfoLike,
} from "./context-compaction.ts";

export const USAGE_CACHE_TTL_MS = 15_000;
export const USAGE_REFRESH_FOLLOWUP_MS = 1_800;

export type ContextCompactionRequestFn = <T = unknown>(
  method: string,
  params?: unknown,
) => Promise<T>;

export type ContextCompactionViewerSnapshot = {
  headTitle: string;
  percentText: string;
  usedText: string;
  amountText: string;
  sourceText: string;
  level: "" | "high" | "mid" | "low";
  ariaLabel: string;
  notes: string;
  compactButton: { text: string; disabled: boolean };
  rows: ContextRow[];
  thresholdText: string;
};

export type ContextCompactionSnapshot = {
  sessionKey: string;
  usage: ContextCapacity | null;
  compactionState: CompactionState | null;
  busy: boolean;
  viewer: ContextCompactionViewerSnapshot;
  notice: CompactionNoticeCopy | null;
};

export type CompactActionResult = {
  ok: boolean;
  outcome: "complete" | "skipped" | "failed" | "blocked";
  reason?: string;
  state: CompactionState | null;
};

export interface ContextCompactionControllerOptions {
  /** True when this pane is the active pane (split layouts have several). */
  isActive?: () => boolean;
  /** Current pane session key; an empty value disables most actions. */
  getSessionKey: () => string;
  /** Optional: whether the pane currently has a run in flight. */
  isRunActive?: () => boolean;
  /** Gateway RPC entry point. Omit to disable network-backed actions. */
  request?: ContextCompactionRequestFn | null;
  /** Optional storage override (tests). Defaults to a safe localStorage wrapper. */
  storage?: CompactionStorage | null;
  /** Optional event target override (tests). Defaults to `globalThis.window`. */
  windowTarget?: EventTarget | null;
  /** Optional clock override (tests). */
  now?: () => number;
  setTimeoutFn?: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void;
  /** Optional coexistence guard override (tests). */
  isLegacyActive?: () => boolean;
  onStateChange?: (snapshot: ContextCompactionSnapshot) => void;
}

export interface ContextCompactionController {
  start: () => void;
  dispose: () => void;
  currentSessionKey: () => string;
  currentUsage: () => ContextCapacity | null;
  readCompactionState: (key?: string) => CompactionState | null;
  seedUsage: (
    key: string,
    session: ContextSessionLike | null,
    defaults?: ContextDefaults | null,
  ) => ContextCapacity | null;
  handleGatewayEvent: (
    name: string,
    payload?: CompactionEventPayload | null,
    opts?: { forceNative?: boolean },
  ) => boolean;
  fetchContextCapacity: (opts?: { force?: boolean }) => Promise<ContextCapacity | null>;
  compact: (opts?: { sessionKey?: string }) => Promise<CompactActionResult>;
  getSnapshot: (opts?: { metre?: boolean; streaming?: boolean }) => ContextCompactionSnapshot;
  subscribe: (listener: (snapshot: ContextCompactionSnapshot) => void) => () => void;
}

/** A controller that can also be invoked directly as its cleanup function. */
export type ContextCompactionHandle = ContextCompactionController & (() => void);

/**
 * The authoritative K6-3c compat-bridge surface installed at
 * `window.Pinkie.contextCompact`, and -- only when no legacy value is
 * present -- at `window.__laolaoContextCompact`.
 */
export interface PinkieContextCompactBridge {
  currentSessionKey: () => string;
  currentUsage: () => ContextCapacity | null;
  contextCapacity: (
    session: ContextSessionLike | null | undefined,
    defaults?: ContextDefaults | null,
  ) => ContextCapacity | null;
  readCompactionState: (key?: string) => CompactionState | null;
  handleCompactionEvent: (
    nameOrEvent: string | { detail?: { event?: string; payload?: CompactionEventPayload | null } },
    payload?: CompactionEventPayload | null,
    opts?: { forceNative?: boolean },
  ) => boolean;
  fetchContextCapacity: (opts?: { force?: boolean }) => Promise<ContextCapacity | null>;
  compact: (opts?: { sessionKey?: string }) => Promise<CompactActionResult>;
  seedUsage: (
    key: string,
    session: ContextSessionLike | null,
    defaults?: ContextDefaults | null,
  ) => ContextCapacity | null;
  getSnapshot: (opts?: { metre?: boolean; streaming?: boolean }) => ContextCompactionSnapshot;
  subscribe: (listener: (snapshot: ContextCompactionSnapshot) => void) => () => void;
}

// ---------------------------------------------------------------------------
// K6-3c compat bridge: module-level singleton state, ref-counted exactly like
// chat-resume.ts's `window.Pinkie.runState` bridge.
// ---------------------------------------------------------------------------

type BridgeControllerEntry = {
  isActive: () => boolean;
  api: Omit<ContextCompactionController, "start" | "dispose">;
};

type ContextCompactBridgeGlobalScope = {
  Pinkie?: Record<string, unknown>;
  __laolaoContextCompact?: unknown;
};

type InstalledContextCompactBridge = {
  pinkie: Record<string, unknown>;
  ownsPinkieNamespace: boolean;
  bridge: PinkieContextCompactBridge;
  ownsContextCompact: boolean;
  legacyShimValue: unknown;
  ownsLegacyShim: boolean;
};

const liveBridgeEntries = new Set<BridgeControllerEntry>();
const ownedBridgeValues = new WeakSet<object>();
let bridgeRefCount = 0;
let installedBridge: InstalledContextCompactBridge | null = null;

function bridgeGlobalScope(): ContextCompactBridgeGlobalScope & Record<string, unknown> {
  return globalThis as unknown as ContextCompactBridgeGlobalScope & Record<string, unknown>;
}

function isBridgeObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

/**
 * True when a real `__laolaoContextCompact` value from legacy
 * `laolao-context-compact.js` is present. Excludes anything this module
 * installed itself (see `ownedBridgeValues`), so a native-takeover install
 * can never be mistaken for legacy evidence on a later check.
 *
 * Exported so a native DOM render layer (K6-3d) can reuse the exact same
 * coexistence guard instead of re-deriving it, mirroring chat-resume.ts's
 * exported `defaultLegacyResumeActive`.
 */
export function defaultIsLegacyActive(): boolean {
  const g = bridgeGlobalScope();
  const value = g["__laolaoContextCompact"];
  if (value === undefined) {
    return false;
  }
  return !(isBridgeObject(value) && ownedBridgeValues.has(value));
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

function resolveActiveBridgeEntry(): BridgeControllerEntry | null {
  for (const entry of liveBridgeEntries) {
    if (entry.isActive()) {
      return entry;
    }
  }
  const [first] = liveBridgeEntries;
  return first ?? null;
}

function emptyViewerSnapshot(): ContextCompactionViewerSnapshot {
  return {
    headTitle: contextViewerHeadTitle(false),
    percentText: contextViewerPercentText(null),
    usedText: contextViewerUsedText(null, false),
    amountText: contextViewerAmountText(null),
    sourceText: "",
    level: "",
    ariaLabel: contextViewerAria(null, ""),
    notes: contextViewerNotes({ ratio: null, breakdown: null, metre: false, thresholdText: "" }),
    compactButton: contextViewerCompactButton({
      ratio: null,
      metre: false,
      compacting: false,
      streaming: false,
    }),
    rows: [],
    thresholdText: "",
  };
}

function emptySnapshot(): ContextCompactionSnapshot {
  return {
    sessionKey: "",
    usage: null,
    compactionState: null,
    busy: false,
    viewer: emptyViewerSnapshot(),
    notice: null,
  };
}

function createPinkieContextCompactBridge(): PinkieContextCompactBridge {
  return {
    currentSessionKey: () => resolveActiveBridgeEntry()?.api.currentSessionKey() ?? "",
    currentUsage: () => resolveActiveBridgeEntry()?.api.currentUsage() ?? null,
    contextCapacity: (session, defaults) => pureContextCapacity(session, defaults),
    readCompactionState: (key) => resolveActiveBridgeEntry()?.api.readCompactionState(key) ?? null,
    handleCompactionEvent: (nameOrEvent, payload, opts) => {
      const entry = resolveActiveBridgeEntry();
      if (!entry) {
        return false;
      }
      if (typeof nameOrEvent === "string") {
        return entry.api.handleGatewayEvent(nameOrEvent, payload, {
          forceNative: opts?.forceNative ?? true,
        });
      }
      const eventName =
        typeof nameOrEvent?.detail?.event === "string" ? nameOrEvent.detail.event : "";
      if (!eventName) {
        return false;
      }
      return entry.api.handleGatewayEvent(eventName, nameOrEvent.detail?.payload ?? null, {
        forceNative: opts?.forceNative ?? true,
      });
    },
    fetchContextCapacity: (opts) => {
      const entry = resolveActiveBridgeEntry();
      return entry ? entry.api.fetchContextCapacity(opts) : Promise.resolve(null);
    },
    compact: (opts) => {
      const entry = resolveActiveBridgeEntry();
      return entry
        ? entry.api.compact(opts)
        : Promise.resolve({ ok: false, outcome: "blocked", reason: "unavailable", state: null });
    },
    seedUsage: (key, session, defaults) =>
      resolveActiveBridgeEntry()?.api.seedUsage(key, session, defaults) ?? null,
    getSnapshot: (opts) => resolveActiveBridgeEntry()?.api.getSnapshot(opts) ?? emptySnapshot(),
    subscribe: (listener) => {
      const entry = resolveActiveBridgeEntry();
      return entry ? entry.api.subscribe(listener) : () => {};
    },
  };
}

function acquireContextCompactBridge(entry: BridgeControllerEntry): void {
  liveBridgeEntries.add(entry);
  bridgeRefCount += 1;
  if (installedBridge) {
    return;
  }

  const g = bridgeGlobalScope();
  const { pinkie, created: ownsPinkieNamespace } = getOrCreatePinkieNamespace();
  const bridge = createPinkieContextCompactBridge();

  const ownsContextCompact = !("contextCompact" in pinkie);
  if (ownsContextCompact) {
    pinkie.contextCompact = bridge;
  }

  let legacyShimValue: unknown = null;
  const ownsLegacyShim = g["__laolaoContextCompact"] === undefined;
  if (ownsLegacyShim) {
    legacyShimValue = bridge;
    ownedBridgeValues.add(legacyShimValue as object);
    g["__laolaoContextCompact"] = legacyShimValue;
  }

  installedBridge = {
    pinkie,
    ownsPinkieNamespace,
    bridge,
    ownsContextCompact,
    legacyShimValue,
    ownsLegacyShim,
  };
}

function releaseContextCompactBridge(entry: BridgeControllerEntry): void {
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
  installedBridge = null;

  if (current.ownsContextCompact && current.pinkie.contextCompact === current.bridge) {
    delete current.pinkie.contextCompact;
  }
  if (current.ownsPinkieNamespace && Object.keys(current.pinkie).length === 0) {
    delete g.Pinkie;
  }
  if (current.ownsLegacyShim && g["__laolaoContextCompact"] === current.legacyShimValue) {
    delete g["__laolaoContextCompact"];
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function defaultCompactionStorage(): CompactionStorage {
  return {
    getItem(key: string): string | null {
      try {
        return globalThis.localStorage === undefined ? null : globalThis.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string): void {
      try {
        if (globalThis.localStorage !== undefined) {
          globalThis.localStorage.setItem(key, value);
        }
      } catch {
        // Storage may be unavailable (private mode) or full; the in-memory
        // view still works.
      }
    },
    removeItem(key: string): void {
      try {
        if (globalThis.localStorage !== undefined) {
          globalThis.localStorage.removeItem(key);
        }
      } catch {
        // Ignore.
      }
    },
  };
}

function dispatchSessionsChanged(target: EventTarget | null): void {
  if (!target) {
    return;
  }
  try {
    target.dispatchEvent(new Event("laolao:sessions-changed"));
  } catch {
    // Some test doubles / restricted environments may not support
    // constructing Event; dispatching is best-effort.
  }
}

function findSessionRow(response: unknown, key: string): ContextSessionLike | null {
  if (!response || typeof response !== "object") {
    return null;
  }
  const sessions = (response as { sessions?: unknown }).sessions;
  if (!Array.isArray(sessions)) {
    return null;
  }
  for (const row of sessions) {
    if (row && typeof row === "object" && (row as { key?: unknown }).key === key) {
      return row as ContextSessionLike;
    }
  }
  return null;
}

function responseDefaults(response: unknown): ContextDefaults | null {
  if (!response || typeof response !== "object") {
    return null;
  }
  const defaults = (response as { defaults?: unknown }).defaults;
  return defaults && typeof defaults === "object" ? (defaults as ContextDefaults) : null;
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

export function createContextCompactionController(
  options: ContextCompactionControllerOptions,
): ContextCompactionController {
  const getSessionKeyFn = options.getSessionKey;
  const isActiveFn = options.isActive ?? (() => true);
  const isRunActiveFn = options.isRunActive ?? (() => false);
  const requestFn = options.request ?? null;
  const storage = options.storage ?? defaultCompactionStorage();
  const windowTarget =
    options.windowTarget ?? (globalThis.window as EventTarget | undefined) ?? null;
  const nowFn = options.now ?? (() => Date.now());
  const setTimeoutFn = options.setTimeoutFn ?? ((cb: () => void, ms: number) => setTimeout(cb, ms));
  const clearTimeoutFn =
    options.clearTimeoutFn ?? ((id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  const isLegacyActiveFn = options.isLegacyActive ?? defaultIsLegacyActive;

  let usageKey = "";
  let liveUsage: LiveUsage | null = null;
  let sessionInfo: SessionInfoLike | null = null;
  let usage: ContextCapacity | null = null;
  let fetchedAt = 0;
  let inFlightFetch: { key: string; promise: Promise<ContextCapacity | null> } | null = null;
  let busy = false;
  let followupTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let started = false;

  const listeners = new Set<(snapshot: ContextCompactionSnapshot) => void>();
  if (options.onStateChange) {
    listeners.add(options.onStateChange);
  }

  const readState = (key: string): CompactionState | null =>
    pureReadCompactionState(key, storage, nowFn());

  const resolveAgentIdForKey = (key: string): string | undefined =>
    parseAgentSessionKey(key)?.agentId;

  const getSnapshot = (opts?: {
    metre?: boolean;
    streaming?: boolean;
  }): ContextCompactionSnapshot => {
    const metre = opts?.metre === true;
    const streaming = opts?.streaming ?? isRunActiveFn();
    const key = getSessionKeyFn().trim();
    const ratio = usageKey === key ? usage : null;
    const breakdown =
      ratio && sessionInfo?.key === key
        ? (sessionInfo.session?.pinkieContextBreakdown ?? null)
        : null;
    const state = readState(key);
    const compacting = busy || isActiveCompactionPhase(state?.phase);
    const thresholdText = describeThreshold(ratio, metre);
    const baseRows = ratio ? contextRows(ratio, breakdown) : [];
    const rows = metre ? metreRows(baseRows) : baseRows;
    const viewer: ContextCompactionViewerSnapshot = {
      headTitle: contextViewerHeadTitle(metre),
      percentText: contextViewerPercentText(ratio),
      usedText: contextViewerUsedText(ratio, metre),
      amountText: contextViewerAmountText(ratio),
      sourceText: contextViewerSourceText(ratio, breakdown, metre),
      level: contextViewerLevel(ratio),
      ariaLabel: contextViewerAria(ratio, thresholdText),
      notes: contextViewerNotes({ ratio, breakdown, metre, thresholdText }),
      compactButton: contextViewerCompactButton({ ratio, metre, compacting, streaming }),
      rows,
      thresholdText,
    };
    const notice = state ? compactionNoticeCopy(state, { metre, now: nowFn() }) : null;
    return { sessionKey: key, usage: ratio, compactionState: state, busy, viewer, notice };
  };

  const notify = (): void => {
    if (listeners.size === 0) {
      return;
    }
    const snapshot = getSnapshot();
    for (const listener of listeners) {
      listener(snapshot);
    }
  };

  const readSessionInfo = async (key: string): Promise<SessionInfoLike | null> => {
    if (!requestFn) {
      return null;
    }
    const agentId = resolveAgentIdForKey(key);
    const response = await requestFn<unknown>("sessions.list", { agentId, limit: 1000 });
    const session = findSessionRow(response, key);
    const defaults = responseDefaults(response);
    return { key, session, capacity: pureContextCapacity(session, defaults), result: { defaults } };
  };

  const fetchContextCapacity = (opts?: { force?: boolean }): Promise<ContextCapacity | null> => {
    const key = getSessionKeyFn().trim();
    if (!key) {
      return Promise.resolve(usage);
    }
    if (key !== usageKey) {
      usageKey = key;
      sessionInfo = null;
      usage = null;
      fetchedAt = 0;
      if (liveUsage && liveUsage.key !== key) {
        liveUsage = null;
      }
    }
    const force = opts?.force === true;
    const now = nowFn();
    if (!force && fetchedAt && now - fetchedAt < USAGE_CACHE_TTL_MS) {
      return Promise.resolve(usage);
    }
    if (inFlightFetch?.key === key) {
      return inFlightFetch.promise;
    }
    if (!requestFn) {
      return Promise.resolve(usage);
    }

    // A -> B -> A may leave two fetches for A in flight. Only the latest
    // request can update the active meter, even when their session keys match.
    const run = async (): Promise<ContextCapacity | null> => {
      try {
        const agentId = resolveAgentIdForKey(key);
        const response = await requestFn<unknown>("sessions.list", { agentId, limit: 1000 });
        if (disposed || usageKey !== key || inFlightFetch?.promise !== promise) {
          return null;
        }
        const session = findSessionRow(response, key);
        const defaults = responseDefaults(response);
        const resolution = resolveCapacityWithLiveUsage({ key, session, defaults, liveUsage });
        usage = resolution.capacity;
        liveUsage = resolution.liveUsage;
        fetchedAt = nowFn();
        sessionInfo = { key, session, capacity: usage, result: { defaults } };
        const currentState = readState(key);
        const reconciled = reconcileCompactionState(currentState, session, usage);
        if (reconciled) {
          const finished = finishCompactionState(currentState, reconciled, nowFn());
          if (finished) {
            saveCompactionState(key, finished, storage);
          }
        }
        notify();
        return usage;
      } catch {
        return !disposed && usageKey === key ? usage : null;
      }
    };
    const promise: Promise<ContextCapacity | null> = run().finally(() => {
      if (inFlightFetch?.promise === promise) {
        inFlightFetch = null;
      }
    });
    inFlightFetch = { key, promise };
    return promise;
  };

  const refreshUsageSoon = (key: string): void => {
    void fetchContextCapacity({ force: true });
    if (followupTimer !== null) {
      clearTimeoutFn(followupTimer);
      followupTimer = null;
    }
    followupTimer = setTimeoutFn(() => {
      followupTimer = null;
      if (getSessionKeyFn().trim() === key) {
        void fetchContextCapacity({ force: true });
      }
    }, USAGE_REFRESH_FOLLOWUP_MS);
  };

  const applyBaselineWhenReady = async (key: string, startedAt: number): Promise<void> => {
    const info = await readSessionInfo(key);
    if (disposed || !info) {
      return;
    }
    const current = readState(key);
    const merged = mergeCompactionBaseline(current, startedAt, info);
    if (merged && merged !== current) {
      saveCompactionState(key, merged, storage);
      notify();
    }
  };

  const applyAfterTokensWhenReady = async (key: string, completedAt: number): Promise<void> => {
    const info = await readSessionInfo(key);
    if (disposed || !info) {
      return;
    }
    const current = readState(key);
    const merged = mergeCompactionAfterTokens(current, completedAt, info);
    if (merged) {
      saveCompactionState(key, merged, storage);
      notify();
    }
  };

  const handleGatewayEvent = (
    name: string,
    payload?: CompactionEventPayload | null,
    opts?: { forceNative?: boolean },
  ): boolean => {
    if (name === "session.message") {
      const result = applyLiveMessage({
        payload,
        currentSessionKey: getSessionKeyFn().trim(),
        liveUsage,
        usageKey,
        sessionInfo,
        usage,
        now: nowFn(),
      });
      if (!result.handled) {
        return false;
      }
      liveUsage = result.liveUsage;
      usageKey = result.usageKey;
      sessionInfo = result.sessionInfo;
      usage = result.usage;
      if (result.resetFetchedAt) {
        fetchedAt = 0;
      }
      notify();
      return true;
    }

    const forceNative = opts?.forceNative === true;
    if (!forceNative && isLegacyActiveFn()) {
      return false;
    }

    const key = typeof payload?.sessionKey === "string" ? payload.sessionKey : "";
    const state = key ? readState(key) : null;
    const result = reduceCompactionEvent(name, payload ?? null, state);
    let changed = false;

    if (result.kind === "begin") {
      const sessionCompactionCount =
        sessionInfo?.key === key ? (sessionInfo.session?.compactionCount ?? null) : null;
      const begun = beginCompactionState(key, {
        source: result.source,
        runId: result.runId,
        previous: state,
        now: nowFn(),
        usage,
        usageKey,
        sessionCompactionCount,
      });
      if (begun) {
        saveCompactionState(key, begun, storage);
        changed = true;
        notify();
        if (begun.beforeTokens == null || begun.beforeCount == null) {
          void applyBaselineWhenReady(key, begun.startedAt).catch(() => {});
        }
      }
    } else if (result.kind === "retrying") {
      if (state) {
        const next: CompactionState = { ...state, phase: "retrying", runId: result.runId };
        saveCompactionState(key, next, storage);
        changed = true;
        notify();
      }
    } else if (result.kind === "drop") {
      storage.removeItem(compactionStorageKey(key));
      changed = true;
      notify();
    } else if (result.kind === "finish") {
      const finished = finishCompactionState(state, result.details, nowFn());
      if (finished) {
        saveCompactionState(key, finished, storage);
        changed = true;
        notify();
        if (finished.phase === "complete" && finished.afterTokens == null) {
          void applyAfterTokensWhenReady(key, finished.completedAt ?? nowFn()).catch(() => {});
        }
      }
    }

    if (result.refreshUsage && key && key === getSessionKeyFn().trim()) {
      refreshUsageSoon(key);
    }

    return changed;
  };

  const compact = async (opts?: { sessionKey?: string }): Promise<CompactActionResult> => {
    if (busy) {
      return { ok: false, outcome: "blocked", reason: "busy", state: null };
    }
    if (isRunActiveFn()) {
      return { ok: false, outcome: "blocked", reason: "streaming", state: null };
    }
    const key = (opts?.sessionKey ?? getSessionKeyFn()).trim();
    if (!key) {
      return { ok: false, outcome: "blocked", reason: "unavailable", state: null };
    }
    if (key.includes(":subagent:")) {
      return { ok: false, outcome: "blocked", reason: "unavailable", state: null };
    }
    if (!requestFn) {
      return { ok: false, outcome: "blocked", reason: "unavailable", state: null };
    }

    busy = true;
    notify();
    try {
      const previous = readState(key);
      const sessionCompactionCount =
        sessionInfo?.key === key ? (sessionInfo.session?.compactionCount ?? null) : null;
      const begun = beginCompactionState(key, {
        source: "manual",
        previous,
        now: nowFn(),
        usage,
        usageKey,
        sessionCompactionCount,
      });
      if (begun) {
        saveCompactionState(key, begun, storage);
        notify();
      }
      const agentId = resolveAgentIdForKey(key);
      const result = await requestFn<{
        ok?: boolean;
        compacted?: boolean;
        result?: { tokensBefore?: unknown; tokensAfter?: unknown } | null;
      } | null>("sessions.compact", {
        key,
        agentId,
      });
      if (!result?.ok) {
        throw new Error("整理没有完成");
      }
      const completed = result.compacted === true;
      const finished = finishCompactionState(
        readState(key) ?? begun,
        {
          completed,
          outcome: result.compacted === false ? "skipped" : "",
          final: true,
          tokensBefore: result.result?.tokensBefore,
          tokensAfter: result.result?.tokensAfter,
        },
        nowFn(),
      );
      if (finished) {
        saveCompactionState(key, finished, storage);
        if (finished.phase === "complete" && finished.afterTokens == null) {
          void applyAfterTokensWhenReady(key, finished.completedAt ?? nowFn()).catch(() => {});
        }
      }
      dispatchSessionsChanged(windowTarget);
      refreshUsageSoon(key);
      return { ok: true, outcome: completed ? "complete" : "skipped", state: finished };
    } catch (error) {
      const finished = finishCompactionState(
        readState(key),
        { outcome: "failed", final: true },
        nowFn(),
      );
      if (finished) {
        saveCompactionState(key, finished, storage);
      }
      return {
        ok: false,
        outcome: "failed",
        reason: error instanceof Error ? error.message : String(error),
        state: finished,
      };
    } finally {
      busy = false;
      notify();
    }
  };

  const seedUsage = (
    key: string,
    session: ContextSessionLike | null,
    defaults?: ContextDefaults | null,
  ): ContextCapacity | null => {
    if (!key) {
      return null;
    }
    usageKey = key;
    const resolution = resolveCapacityWithLiveUsage({ key, session, defaults, liveUsage });
    usage = resolution.capacity;
    liveUsage = resolution.liveUsage;
    sessionInfo = { key, session, capacity: usage, result: { defaults: defaults ?? null } };
    fetchedAt = nowFn();
    notify();
    return usage;
  };

  const subscribe = (listener: (snapshot: ContextCompactionSnapshot) => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const controllerApi: Omit<ContextCompactionController, "start" | "dispose"> = {
    currentSessionKey: () => getSessionKeyFn(),
    currentUsage: () => usage,
    readCompactionState: (key) => readState((key ?? getSessionKeyFn()).trim()),
    seedUsage,
    handleGatewayEvent,
    fetchContextCapacity,
    compact,
    getSnapshot,
    subscribe,
  };

  const bridgeEntry: BridgeControllerEntry = { isActive: isActiveFn, api: controllerApi };

  const handleWindowGatewayEvent = (event: Event): void => {
    const detail = (
      event as CustomEvent<{ event?: unknown; payload?: CompactionEventPayload | null }>
    ).detail;
    const eventName = typeof detail?.event === "string" ? detail.event : "";
    if (!eventName) {
      return;
    }
    handleGatewayEvent(eventName, detail?.payload ?? null);
  };

  const handleWindowSessionsChanged = (): void => {
    if (isLegacyActiveFn()) {
      return;
    }
    fetchedAt = 0;
    void fetchContextCapacity({ force: true });
  };

  const start = (): void => {
    if (started || disposed) {
      return;
    }
    started = true;
    windowTarget?.addEventListener("pinkie:gateway-event", handleWindowGatewayEvent);
    windowTarget?.addEventListener("laolao:sessions-changed", handleWindowSessionsChanged);
    acquireContextCompactBridge(bridgeEntry);
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    windowTarget?.removeEventListener("pinkie:gateway-event", handleWindowGatewayEvent);
    windowTarget?.removeEventListener("laolao:sessions-changed", handleWindowSessionsChanged);
    if (followupTimer !== null) {
      clearTimeoutFn(followupTimer);
      followupTimer = null;
    }
    listeners.clear();
    releaseContextCompactBridge(bridgeEntry);
  };

  return { start, dispose, ...controllerApi };
}

/**
 * Start the context-compaction controller and return a callable cleanup
 * handle. Calling the handle (or `handle.dispose()`) releases this pane's
 * share of the K6-3c compat bridge.
 */
export function startContextCompactionController(
  options: ContextCompactionControllerOptions,
): ContextCompactionHandle {
  const controller = createContextCompactionController(options);
  controller.start();
  const cleanup = (): void => controller.dispose();
  return Object.assign(cleanup, {
    start: controller.start,
    dispose: controller.dispose,
    currentSessionKey: controller.currentSessionKey,
    currentUsage: controller.currentUsage,
    readCompactionState: controller.readCompactionState,
    seedUsage: controller.seedUsage,
    handleGatewayEvent: controller.handleGatewayEvent,
    fetchContextCapacity: controller.fetchContextCapacity,
    compact: controller.compact,
    getSnapshot: controller.getSnapshot,
    subscribe: controller.subscribe,
  });
}
