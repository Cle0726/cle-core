/**
 * K6-12c native process-card runtime controller & coexistence-safe bridge.
 *
 * Replaces the stateful runtime of `super-pinkie/ui/injections/laolao-process-card.js`
 * (storage persistence, live run/thinking state machine, typewriter windows,
 * card-key binding & migration, and history hydration) while reusing every pure
 * helper in `./process-card-helpers.ts`.
 *
 * HARD RULES:
 * - ZERO DOM mutations, ZERO CSS injection, ZERO reads from document nodes.
 * - Coexistence-safe for C7:
 *   - Always installs `window.Pinkie.processCard` non-destructively (ref-counted).
 *   - Installs `window.__laolaoProcessCard` (`{ store, keep, run, schedule }`)
 *     and `window.__pinkieProcessKeep` ONLY when absent, tagging each owned
 *     value in `ownedBridgeValues` so our own bridge is never mistaken for the
 *     legacy injection.
 *   - Whenever legacy `laolao-process-card.js` is active (a foreign
 *     `window.__laolaoProcessCard` present before OR after `start()`), passive
 *     `handleGatewayEvent` calls (without `forceNative: true`), `localStorage`
 *     writes, and passive window listeners (`pinkie:gateway-event`,
 *     `pinkie:session-selected`) are suppressed completely.
 *   - On last pane `dispose()`, cleans up ONLY the keys this module installed.
 */

import type { AcceptedProcessUserReceipt } from "./chat-timeline-rows.ts";
import {
  adoptPriorRecord,
  appendThoughtBurst,
  carryProcessRecord,
  clipProcessText,
  computeThoughtHoldMs,
  computeTypedLength,
  computeTypeOutWindow,
  DONE_PILL_MS,
  findProcessRecord,
  formatProcessDuration,
  hasProcessThinking,
  joinProcessEpisodes,
  normalizeProcessSessionKey,
  parseProcessStore,
  PROCESS_DEFAULTS,
  PROCESS_STICKER_STATES,
  PROCESS_STORE_KEY,
  processCardKey,
  processEpisodeKey,
  processEpisodesOf,
  processStatusPhrase,
  processStatusState,
  processStatusTime,
  processStickerPath,
  processStoppedTypingKey,
  processThoughtLabel,
  processTurnOf,
  processTypingView,
  pruneProcessStore,
  reconcileHistoryAnchors,
  resetTypingDoneAt,
  resolvePendingToolAnchors,
  serializeProcessStore,
  settledTypingKeys,
  shiftTypingWindow,
  shouldAdoptProcessRun,
  startThoughtBurst,
  stopProcessThinking,
  transitionProcessRun,
  trimProcessRecord,
  type GatewayEventPayload,
  type ProcessEpisode,
  type ProcessRecord,
  type ProcessState,
  type ProcessStore,
  type ProcessTurn,
  type ProcessTypingView,
  type TypingWindow,
} from "./process-card-helpers.ts";
import { processTuningNumber } from "./process-card-tuning.ts";

export {
  PROCESS_DEFAULTS,
  PROCESS_STORE_KEY,
  type ProcessEpisode,
  type ProcessRecord,
  type ProcessState,
  type ProcessStore,
  type ProcessTurn,
  type ProcessTypingView,
  type TypingWindow,
};

export const DEFAULT_PROCESS_SAVE_DEBOUNCE_MS = 400;
const MIGRATE_WINDOW_MS = 20_000;
const CHAT_FINAL_GRACE_MS = 15_000;
const LEGACY_PROCESS_CARD_KEY = "__laolaoProcessCard";
const LEGACY_PROCESS_KEEP_KEY = "__pinkieProcessKeep";

export type ProcessCardMigration = {
  from: string;
  session: string;
  until: number;
};

export type ProcessCardRunState = {
  session: string;
  key: string;
  startedAt: number;
  boundaryAt: number;
  boundaryToolId: string;
  thinkingSince: number;
  buffer: string;
  state: ProcessState | "";
  doneKey: string;
  doneAt: number;
  doneMs: number;
  oops: Map<string, number>;
  migrate: ProcessCardMigration | null;
};

export type ProcessCardHydrateInput = {
  key: string;
  legacyKey?: string;
  priorKey?: string;
  runId?: string;
  historySegments?: readonly { text: string; anchor?: number }[];
  historyThinking?: string;
  toolAnchors?: Record<string, number>;
  segmented?: boolean;
};

export type ProcessCardEpisodeTypingView = ProcessTypingView & {
  episodeKey: string;
  index: number;
  visibleText: string;
  label: string;
};

export type ProcessCardSnapshot = {
  cardKey: string;
  run: ProcessCardRunState;
  record: ProcessRecord | null;
  episodes: ProcessEpisode[];
  typingViews: ProcessCardEpisodeTypingView[];
  durationText: string;
  statusState: ProcessState | "";
  statusPhrase: string;
  statusTime: string;
  hasThinking: boolean;
};

export type ProcessCardListener = (snapshot: ProcessCardSnapshot) => void;

export interface ProcessCardStorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export interface ProcessCardControllerOptions {
  /** True when this pane is the active pane (split layouts have several). Defaults to `() => true`. */
  isActive?: () => boolean;
  /** Current pane session key. */
  getSessionKey: () => string;
  /** Optional callback returning the currently live card key if resolved externally. */
  resolveCardKey?: (gatewayRunId?: string) => string;
  /** Optional callback returning the current work-row anchor for a new burst (defaults to 0). */
  getRowAnchor?: (cardKey: string) => number | null | undefined;
  /** Optional storage override (tests); pass `null` to disable persistence. */
  storage?: ProcessCardStorageLike | null;
  /** Optional wall-clock override (epoch ms, tests). */
  now?: () => number;
  /** Optional monotonic clock override (performance ms, tests). */
  perfNow?: () => number;
  /** Optional reduced-motion preference override (tests). */
  reducedMotion?: () => boolean;
  /** Optional coexistence guard override (tests). */
  isLegacyProcessCardActive?: () => boolean;
  /** Maximum records kept in storage (defaults to `PROCESS_DEFAULTS.MAX_CARDS`). */
  maxCards?: number;
  /** Maximum characters kept per card (defaults to `PROCESS_DEFAULTS.MAX_TEXT`). */
  maxText?: number;
  /** Debounce delay in ms for storage writes (defaults to 400; <= 0 writes immediately). */
  saveDebounceMs?: number;
  /** Listen to passive `window` `pinkie:gateway-event` events (defaults to `true`). */
  listenWindowGatewayEvents?: boolean;
  /** Listen to passive `window` `pinkie:session-selected` events (defaults to `true`). */
  listenWindowSessionEvents?: boolean;
  /** Optional window override (tests). */
  window?: Window;
}

export interface ProcessCardController {
  readonly store: ProcessStore;
  readonly keep: Set<string>;
  readonly typing: Map<string, TypingWindow>;
  readonly run: ProcessCardRunState;
  start: () => void;
  dispose: () => void;
  handleGatewayEvent: (
    event: string,
    payload?: unknown,
    opts?: { forceNative?: boolean },
  ) => boolean;
  handleSessionSelected: (nextSessionKey?: string) => void;
  bindCardKey: (cardKey: string, opts?: { historyThinking?: string }) => void;
  /** Pane-only binding from an accepted, run-scoped durable user event. */
  observeAcceptedUserReceipt: (receipt: AcceptedProcessUserReceipt) => boolean;
  hydrateRecord: (input: ProcessCardHydrateInput) => ProcessRecord | null;
  getSnapshot: (cardKey?: string, opts?: { perfNowMs?: number }) => ProcessCardSnapshot;
  subscribe: (listener: ProcessCardListener) => () => void;
  schedule: () => void;
  flushSave: () => void;
  hasActiveTyping: (perfNowMs?: number) => boolean;
  buildCardKey: (id: string, session?: string) => string;
  isLegacyActive: () => boolean;
}

/** A controller that can also be invoked directly as its cleanup function. */
export type ProcessCardHandle = ProcessCardController & (() => void);

export interface PinkieProcessCardBridge {
  readonly store: ProcessStore;
  readonly keep: Set<string>;
  readonly run: ProcessCardRunState;
  readonly schedule: () => void;
  getSnapshot: (cardKey?: string, opts?: { perfNowMs?: number }) => ProcessCardSnapshot;
  handleGatewayEvent: (
    event: string,
    payload?: unknown,
    opts?: { forceNative?: boolean },
  ) => boolean;
  handleSessionSelected: (nextSessionKey?: string) => void;
  bindCardKey: (cardKey: string, opts?: { historyThinking?: string }) => void;
  hydrateRecord: (input: ProcessCardHydrateInput) => ProcessRecord | null;
  subscribe: (listener: ProcessCardListener) => () => void;
  isLegacyActive: () => boolean;
}

type LegacyProcessCardBridge = {
  readonly store: ProcessStore;
  readonly keep: Set<string>;
  readonly run: ProcessCardRunState;
  readonly schedule: () => void;
};

type ProcessCardBridgeEntry = {
  isActive: () => boolean;
  controller: ProcessCardController;
  claimCompletion: (key: string) => (() => boolean) | null;
};

type ProcessCardBridgeGlobalScope = {
  Pinkie?: Record<string, unknown>;
  [LEGACY_PROCESS_CARD_KEY]?: unknown;
  [LEGACY_PROCESS_KEEP_KEY]?: unknown;
};

type InstalledProcessCardBridge = {
  pinkie: Record<string, unknown>;
  ownsPinkieNamespace: boolean;
  processCardBridge: PinkieProcessCardBridge;
  ownsProcessCardBridge: boolean;
  legacyBridgeValue: LegacyProcessCardBridge | null;
  ownsLegacyBridge: boolean;
  processKeepSet: Set<string> | null;
  ownsProcessKeep: boolean;
};

const liveBridgeEntries = new Set<ProcessCardBridgeEntry>();
const ownedBridgeValues = new WeakSet<object>();
let bridgeRefCount = 0;
let installedBridge: InstalledProcessCardBridge | null = null;

// The Product injection warms the six sticker images before the first status
// pulse. A window can host several chat panes (or replace them on navigation),
// so retain one batch per window rather than reloading on every controller.
const processStickerPreloads = new WeakMap<Window, HTMLImageElement[]>();

function preloadProcessStickers(win: Window | undefined, legacyActive: boolean): void {
  if (!win || processStickerPreloads.has(win)) {
    return;
  }
  if (legacyActive) {
    // The legacy owner publishes its bridge only after warming the same six
    // URLs. Remember that ownership across pane disposal as well.
    processStickerPreloads.set(win, []);
    return;
  }
  const ImageConstructor = (win as Window & { Image?: typeof Image }).Image;
  if (typeof ImageConstructor !== "function") {
    return;
  }
  const images: HTMLImageElement[] = [];
  processStickerPreloads.set(win, images);
  for (const state of PROCESS_STICKER_STATES) {
    try {
      const image = new ImageConstructor();
      image.src = processStickerPath(state);
      images.push(image);
    } catch {
      // Preloading is best-effort; an unsupported image adapter must never
      // stop the controller or prevent the remaining stickers from warming.
    }
  }
}

function createEmptyRunState(): ProcessCardRunState {
  return {
    session: "",
    key: "",
    startedAt: 0,
    boundaryAt: 0,
    boundaryToolId: "",
    thinkingSince: 0,
    buffer: "",
    state: "",
    doneKey: "",
    doneAt: 0,
    doneMs: 0,
    oops: new Map<string, number>(),
    migrate: null,
  };
}

function cloneRunState(run: ProcessCardRunState): ProcessCardRunState {
  return {
    session: run.session,
    key: run.key,
    startedAt: run.startedAt,
    boundaryAt: run.boundaryAt,
    boundaryToolId: run.boundaryToolId,
    thinkingSince: run.thinkingSince,
    buffer: run.buffer,
    state: run.state,
    doneKey: run.doneKey,
    doneAt: run.doneAt,
    doneMs: run.doneMs,
    oops: new Map(run.oops),
    migrate: run.migrate ? { ...run.migrate } : null,
  };
}

function bridgeGlobalScope(): ProcessCardBridgeGlobalScope & Record<string, unknown> {
  return globalThis as unknown as ProcessCardBridgeGlobalScope & Record<string, unknown>;
}

/**
 * True when a foreign `window.__laolaoProcessCard` (installed by legacy
 * `laolao-process-card.js` or another external script) is present on globalThis.
 * Values installed by this module are tagged in `ownedBridgeValues`, so our own
 * compat bridge is never mistaken for legacy presence.
 */
function hasForeignProcessCardBridge(g: ProcessCardBridgeGlobalScope): boolean {
  const card = g[LEGACY_PROCESS_CARD_KEY];
  if (card === undefined || card === null) {
    return false;
  }
  if ((typeof card === "object" || typeof card === "function") && ownedBridgeValues.has(card)) {
    return false;
  }
  return Boolean(card);
}

export function defaultLegacyProcessCardActive(): boolean {
  return hasForeignProcessCardBridge(bridgeGlobalScope());
}

function defaultPerfNow(): number {
  const perf = globalThis.performance;
  return perf !== undefined && typeof perf.now === "function" ? perf.now() : Date.now();
}

function defaultReducedMotion(): boolean {
  const matchMediaFn = globalThis.matchMedia;
  if (typeof matchMediaFn !== "function") {
    return false;
  }
  try {
    return matchMediaFn("(prefers-reduced-motion: reduce)").matches === true;
  } catch {
    return false;
  }
}

function defaultStorage(): ProcessCardStorageLike | null {
  try {
    const storage = globalThis.localStorage;
    if (
      storage !== undefined &&
      storage !== null &&
      typeof storage.getItem === "function" &&
      typeof storage.setItem === "function"
    ) {
      return storage;
    }
  } catch {
    // Restricted storage context (opaque origin or private mode).
  }
  return null;
}

function safeGetItem(storage: ProcessCardStorageLike | null, key: string): string | null {
  if (!storage) {
    return null;
  }
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(storage: ProcessCardStorageLike | null, key: string, value: string): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore quota or storage security errors.
  }
}

function getOrCreatePinkieNamespace(): { pinkie: Record<string, unknown>; created: boolean } {
  const g = bridgeGlobalScope();
  const existing = g.Pinkie;
  if (existing !== undefined && existing !== null && typeof existing === "object") {
    return { pinkie: existing, created: false };
  }
  const created: Record<string, unknown> = {};
  g.Pinkie = created;
  return { pinkie: created, created: true };
}

function selectPrimaryEntry(): ProcessCardBridgeEntry | null {
  for (const entry of liveBridgeEntries) {
    if (entry.isActive()) {
      return entry;
    }
  }
  for (const entry of liveBridgeEntries) {
    return entry;
  }
  return null;
}

/** Claim the active, successfully completed native run once, not a history card. */
export function claimProcessCardCompletion(cardKey: string): (() => boolean) | null {
  const entry = selectPrimaryEntry();
  if (!entry?.isActive() || hasForeignProcessCardBridge(bridgeGlobalScope())) {
    return null;
  }
  const owns = entry.claimCompletion(cardKey);
  return owns
    ? () =>
        selectPrimaryEntry() === entry &&
        !hasForeignProcessCardBridge(bridgeGlobalScope()) &&
        owns()
    : null;
}

const FALLBACK_STORE: ProcessStore = {};
const FALLBACK_KEEP = new Set<string>();
const FALLBACK_RUN: ProcessCardRunState = createEmptyRunState();

function emptySnapshot(): ProcessCardSnapshot {
  return {
    cardKey: "",
    run: createEmptyRunState(),
    record: null,
    episodes: [],
    typingViews: [],
    durationText: "",
    statusState: "",
    statusPhrase: "",
    statusTime: "",
    hasThinking: false,
  };
}

function syncOwnedProcessKeep(): void {
  if (!installedBridge?.ownsProcessKeep || !installedBridge.processKeepSet) {
    return;
  }
  const g = bridgeGlobalScope();
  if (
    hasForeignProcessCardBridge(g) ||
    g[LEGACY_PROCESS_KEEP_KEY] !== installedBridge.processKeepSet
  ) {
    return;
  }
  const keepSet = installedBridge.processKeepSet;
  keepSet.clear();
  for (const entry of liveBridgeEntries) {
    for (const key of entry.controller.keep) {
      keepSet.add(key);
    }
  }
}

function createLegacyProcessCardBridge(): LegacyProcessCardBridge {
  const bridge = {} as LegacyProcessCardBridge;
  Object.defineProperties(bridge, {
    store: {
      enumerable: true,
      configurable: true,
      get(): ProcessStore {
        return selectPrimaryEntry()?.controller.store ?? FALLBACK_STORE;
      },
    },
    keep: {
      enumerable: true,
      configurable: true,
      get(): Set<string> {
        return selectPrimaryEntry()?.controller.keep ?? FALLBACK_KEEP;
      },
    },
    run: {
      enumerable: true,
      configurable: true,
      get(): ProcessCardRunState {
        return selectPrimaryEntry()?.controller.run ?? FALLBACK_RUN;
      },
    },
    schedule: {
      enumerable: true,
      configurable: true,
      value(): void {
        selectPrimaryEntry()?.controller.schedule();
      },
    },
  });
  return bridge;
}

function createPinkieProcessCardBridge(): PinkieProcessCardBridge {
  const bridge = {
    get store(): ProcessStore {
      return selectPrimaryEntry()?.controller.store ?? FALLBACK_STORE;
    },
    get keep(): Set<string> {
      return selectPrimaryEntry()?.controller.keep ?? FALLBACK_KEEP;
    },
    get run(): ProcessCardRunState {
      return selectPrimaryEntry()?.controller.run ?? FALLBACK_RUN;
    },
    schedule(): void {
      selectPrimaryEntry()?.controller.schedule();
    },
    getSnapshot(cardKey?: string, opts?: { perfNowMs?: number }): ProcessCardSnapshot {
      const primary = selectPrimaryEntry();
      return primary ? primary.controller.getSnapshot(cardKey, opts) : emptySnapshot();
    },
    handleGatewayEvent(
      event: string,
      payload?: unknown,
      opts?: { forceNative?: boolean },
    ): boolean {
      const primary = selectPrimaryEntry();
      return primary ? primary.controller.handleGatewayEvent(event, payload, opts) : false;
    },
    handleSessionSelected(nextSessionKey?: string): void {
      selectPrimaryEntry()?.controller.handleSessionSelected(nextSessionKey);
    },
    bindCardKey(cardKey: string, opts?: { historyThinking?: string }): void {
      selectPrimaryEntry()?.controller.bindCardKey(cardKey, opts);
    },
    hydrateRecord(input: ProcessCardHydrateInput): ProcessRecord | null {
      const primary = selectPrimaryEntry();
      return primary ? primary.controller.hydrateRecord(input) : null;
    },
    subscribe(listener: ProcessCardListener): () => void {
      const primary = selectPrimaryEntry();
      return primary ? primary.controller.subscribe(listener) : () => undefined;
    },
    isLegacyActive(): boolean {
      const primary = selectPrimaryEntry();
      return primary ? primary.controller.isLegacyActive() : defaultLegacyProcessCardActive();
    },
  };
  return bridge;
}

function acquireProcessCardBridge(entry: ProcessCardBridgeEntry): void {
  liveBridgeEntries.add(entry);
  bridgeRefCount += 1;
  if (installedBridge) {
    syncOwnedProcessKeep();
    return;
  }

  const g = bridgeGlobalScope();
  const { pinkie, created: ownsPinkieNamespace } = getOrCreatePinkieNamespace();
  const processCardBridge = createPinkieProcessCardBridge();

  const ownsProcessCardBridge = !Object.hasOwn(pinkie, "processCard");
  if (ownsProcessCardBridge) {
    pinkie.processCard = processCardBridge;
  }

  let legacyBridgeValue: LegacyProcessCardBridge | null = null;
  const ownsLegacyBridge = g[LEGACY_PROCESS_CARD_KEY] === undefined;
  if (ownsLegacyBridge) {
    legacyBridgeValue = createLegacyProcessCardBridge();
    ownedBridgeValues.add(legacyBridgeValue);
    g[LEGACY_PROCESS_CARD_KEY] = legacyBridgeValue;
  }

  let processKeepSet: Set<string> | null = null;
  const ownsProcessKeep =
    !hasForeignProcessCardBridge(g) && g[LEGACY_PROCESS_KEEP_KEY] === undefined;
  if (ownsProcessKeep) {
    processKeepSet = new Set<string>(entry.controller.keep);
    ownedBridgeValues.add(processKeepSet);
    g[LEGACY_PROCESS_KEEP_KEY] = processKeepSet;
  }

  installedBridge = {
    pinkie,
    ownsPinkieNamespace,
    processCardBridge,
    ownsProcessCardBridge,
    legacyBridgeValue,
    ownsLegacyBridge,
    processKeepSet,
    ownsProcessKeep,
  };
}

function releaseProcessCardBridge(entry: ProcessCardBridgeEntry): void {
  if (!liveBridgeEntries.has(entry)) {
    return;
  }
  liveBridgeEntries.delete(entry);
  bridgeRefCount = Math.max(0, bridgeRefCount - 1);
  if (bridgeRefCount > 0 || !installedBridge) {
    syncOwnedProcessKeep();
    return;
  }

  const g = bridgeGlobalScope();
  const current = installedBridge;
  installedBridge = null;

  if (current.ownsProcessCardBridge && current.pinkie.processCard === current.processCardBridge) {
    delete current.pinkie.processCard;
  }
  if (current.ownsPinkieNamespace && Object.keys(current.pinkie).length === 0) {
    delete g.Pinkie;
  }
  if (current.ownsLegacyBridge && g[LEGACY_PROCESS_CARD_KEY] === current.legacyBridgeValue) {
    delete g[LEGACY_PROCESS_CARD_KEY];
  }
  if (current.ownsProcessKeep && g[LEGACY_PROCESS_KEEP_KEY] === current.processKeepSet) {
    delete g[LEGACY_PROCESS_KEEP_KEY];
  }
}

export function createProcessCardController(
  options: ProcessCardControllerOptions,
): ProcessCardController {
  const isActive = options.isActive ?? (() => true);
  const getSessionKey = options.getSessionKey;
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const now = options.now ?? (() => Date.now());
  const perfNow = options.perfNow ?? defaultPerfNow;
  const isReducedMotion = options.reducedMotion ?? defaultReducedMotion;
  const isLegacyActive = options.isLegacyProcessCardActive ?? defaultLegacyProcessCardActive;
  const saveDebounceMs = options.saveDebounceMs ?? DEFAULT_PROCESS_SAVE_DEBOUNCE_MS;
  const listenWindowGatewayEvents = options.listenWindowGatewayEvents !== false;
  const listenWindowSessionEvents = options.listenWindowSessionEvents !== false;
  const win = options.window ?? (globalThis.window !== undefined ? globalThis.window : undefined);

  const maxCards = () =>
    Math.max(
      1,
      Math.floor(
        options.maxCards ??
          processTuningNumber(win, "process.maxCards", PROCESS_DEFAULTS.MAX_CARDS),
      ),
    );
  const maxText = () =>
    Math.max(
      1,
      Math.floor(
        options.maxText ?? processTuningNumber(win, "process.maxText", PROCESS_DEFAULTS.MAX_TEXT),
      ),
    );
  let completion: { claimed: boolean } | null = null;

  const parsedStore = parseProcessStore(safeGetItem(storage, PROCESS_STORE_KEY));
  const store: ProcessStore = Array.isArray(parsedStore) ? {} : parsedStore;
  const keep = new Set<string>(Object.keys(store));
  const typing = new Map<string, TypingWindow>();
  const run: ProcessCardRunState = createEmptyRunState();
  const listeners = new Set<ProcessCardListener>();

  let started = false;
  let disposed = false;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let doneExpiryTimer: ReturnType<typeof setTimeout> | null = null;
  let doneExpiryAt = 0;
  let activeGatewayRunId = "";
  let pendingReceipt: (AcceptedProcessUserReceipt & { until: number }) | null = null;
  let boundReceipt: AcceptedProcessUserReceipt | null = null;

  const currentSession = (): string => normalizeProcessSessionKey(getSessionKey().trim());

  const buildCardKey = (id: string, session?: string): string =>
    processCardKey(
      session === undefined ? currentSession() : normalizeProcessSessionKey(session.trim()),
      id,
    );

  const flushSave = (): void => {
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (isLegacyActive()) {
      return;
    }
    pruneProcessStore(store, keep, maxCards());
    for (const key of Object.keys(store)) {
      const record = store[key];
      if (record) {
        const trimmed = trimProcessRecord(record, maxText());
        record.text = trimmed.text;
        if (trimmed.dropped > 0 && record.eps?.length) {
          const episode = processEpisodeKey(key, record.eps.length - 1);
          const window = typing.get(episode);
          if (window) {
            typing.set(episode, shiftTypingWindow(window, trimmed.dropped));
          }
        }
      }
    }
    syncOwnedProcessKeep();
    safeSetItem(storage, PROCESS_STORE_KEY, serializeProcessStore(store));
  };

  const scheduleSave = (): void => {
    if (isLegacyActive()) {
      return;
    }
    syncOwnedProcessKeep();
    if (saveDebounceMs <= 0) {
      flushSave();
      return;
    }
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
    }
    saveTimer = setTimeout(() => {
      saveTimer = null;
      flushSave();
    }, saveDebounceMs);
  };

  const buildSnapshot = (
    cardKey: string | undefined,
    perfNowMs: number,
    mutateTyping: boolean,
  ): ProcessCardSnapshot => {
    const nowMs = now();
    const targetKey = (cardKey === undefined ? run.key || run.doneKey : cardKey).trim();
    const record: ProcessRecord | null = targetKey ? (store[targetKey] ?? null) : null;
    const episodes = processEpisodesOf(record);
    const lastIndex = episodes.length - 1;
    const typingViews: ProcessCardEpisodeTypingView[] = episodes.map((episode, index) => {
      const episodeKey = processEpisodeKey(targetKey, index);
      const isLiveBurst = Boolean(
        index === lastIndex && run.thinkingSince && run.key && run.key === targetKey,
      );
      const existingWindow = typing.get(episodeKey);
      const view = processTypingView({
        window: existingWindow,
        textLength: episode.text.length,
        holdMs: computeThoughtHoldMs(episode.text.length),
        thinking: isLiveBurst,
        nowMs: perfNowMs,
      });
      if (mutateTyping && existingWindow) {
        if (view.dropTyping) {
          typing.delete(episodeKey);
        } else if (view.finishedAt !== existingWindow.doneAt) {
          typing.set(episodeKey, { ...existingWindow, doneAt: view.finishedAt });
        }
      }
      const visibleText = view.isTyping ? episode.text.slice(0, view.typed) : episode.text;
      const label = processThoughtLabel({
        episode,
        recordMs: record?.ms ?? 0,
        recordCount: record?.count ?? 0,
        thinking: view.live,
        thinkingSince: isLiveBurst ? run.thinkingSince : nowMs,
        nowMs,
      });
      return {
        ...view,
        episodeKey,
        index,
        visibleText,
        label,
      };
    });

    const isLiveCard = Boolean(run.startedAt && (!targetKey || !run.key || run.key === targetKey));
    const liveRunMs = isLiveCard ? Math.max(0, nowMs - run.startedAt) : 0;
    const recordBaseMs = record?.ms ?? 0;
    const thinkingExtraMs =
      targetKey && targetKey === run.key && run.thinkingSince
        ? Math.max(0, nowMs - run.thinkingSince)
        : 0;
    const doneRunMs =
      targetKey && targetKey === run.doneKey
        ? run.doneMs
        : !targetKey && run.doneMs > 0
          ? run.doneMs
          : 0;
    const effectiveMs = Math.max(liveRunMs, doneRunMs, recordBaseMs + thinkingExtraMs);
    const durationText = effectiveMs > 0 ? formatProcessDuration(effectiveMs) : "";

    const oopsKeys = new Set(run.oops.keys());
    const statusState: ProcessState | "" = targetKey
      ? processStatusState({
          key: targetKey,
          live: Boolean(run.startedAt && (!run.key || run.key === targetKey)),
          state: run.state,
          doneKey: run.doneKey,
          doneAt: run.doneAt,
          oops: oopsKeys,
          restoredState: "",
          nowMs,
        })
      : run.state === "done" && nowMs - run.doneAt >= DONE_PILL_MS
        ? ""
        : run.state;
    const statusPhrase = processStatusPhrase(statusState);
    const statusTime = processStatusTime({
      state: statusState,
      startedAt: run.startedAt,
      nowMs,
    });

    return {
      cardKey: targetKey,
      run: cloneRunState(run),
      record,
      episodes,
      typingViews,
      durationText,
      statusState,
      statusPhrase,
      statusTime,
      hasThinking: hasProcessThinking(record),
    };
  };

  const cancelDoneExpiry = (): void => {
    if (doneExpiryTimer !== null) {
      clearTimeout(doneExpiryTimer);
      doneExpiryTimer = null;
    }
    doneExpiryAt = 0;
  };

  const completionDeadline = (): number =>
    !disposed &&
    listeners.size > 0 &&
    !isLegacyActive() &&
    run.state === "done" &&
    !run.startedAt &&
    run.session === currentSession() &&
    run.doneAt > 0
      ? run.doneAt + DONE_PILL_MS
      : 0;

  // Like the legacy poll, wake the rendered status at the done deadline even
  // when the gateway and live typewriter have both gone idle. This is a
  // one-shot timer tied to the current completion, not a new periodic poll.
  const syncDoneExpiry = (): void => {
    const deadline = completionDeadline();
    const delay = deadline - now();
    if (delay <= 0) {
      cancelDoneExpiry();
      return;
    }
    if (doneExpiryTimer !== null && doneExpiryAt === deadline) {
      return;
    }
    cancelDoneExpiry();
    doneExpiryAt = deadline;
    const timer = setTimeout(() => {
      if (doneExpiryTimer !== timer) {
        return;
      }
      doneExpiryTimer = null;
      doneExpiryAt = 0;
      if (completionDeadline() === deadline) {
        notify();
      }
    }, delay);
    doneExpiryTimer = timer;
  };

  const notify = (): void => {
    syncDoneExpiry();
    if (disposed || listeners.size === 0) {
      return;
    }
    const snapshot = buildSnapshot(undefined, perfNow(), false);
    for (const listener of Array.from(listeners)) {
      try {
        listener(snapshot);
      } catch {
        // Isolate subscriber failures.
      }
    }
  };

  const migrateTypingKeys = (fromKey: string, toKey: string, record: ProcessRecord): void => {
    const episodes = processEpisodesOf(record);
    episodes.forEach((_, index) => {
      const fromEpisode = processEpisodeKey(fromKey, index);
      const toEpisode = processEpisodeKey(toKey, index);
      const existing = typing.get(fromEpisode);
      if (existing) {
        typing.set(toEpisode, existing);
        typing.delete(fromEpisode);
      }
    });
  };

  const stopThinking = (): void => {
    if (!run.thinkingSince) {
      return;
    }
    const record = run.key ? store[run.key] : undefined;
    const spent = Math.max(0, now() - run.thinkingSince);
    if (record) {
      stopProcessThinking(record, spent);
      scheduleSave();
    }
    run.thinkingSince = 0;
    const stoppedKey = run.key ? processStoppedTypingKey(record, run.key) : null;
    if (stoppedKey) {
      const existing = typing.get(stoppedKey);
      if (existing) {
        typing.set(stoppedKey, resetTypingDoneAt(existing));
      }
    }
  };

  const appendThinking = (text: string): void => {
    if (!text) {
      return;
    }
    if (!run.key && options.resolveCardKey) {
      const externalKey = options.resolveCardKey().trim();
      if (externalKey) {
        bindCardKey(externalKey);
      }
    }
    const key = run.key;
    if (!key) {
      run.buffer = clipProcessText(run.buffer + text, maxText());
      return;
    }
    const nowMs = now();
    const session = run.session || currentSession();
    const record =
      store[key] ??
      (store[key] = {
        text: "",
        ms: 0,
        count: 0,
        at: nowMs,
      });
    record.turn = processTurnOf(session, key);
    if (!run.thinkingSince || !Array.isArray(record.eps) || record.eps.length === 0) {
      run.thinkingSince = run.boundaryAt || nowMs;
      const anchor = Math.max(0, options.getRowAnchor?.(key) ?? 0);
      startThoughtBurst({
        record,
        anchor,
        afterTool: run.boundaryToolId || undefined,
      });
    }
    const episodes = record.eps as ProcessEpisode[];
    const before = episodes[episodes.length - 1].text.length;
    const { index, dropped } = appendThoughtBurst({
      record,
      text,
      maxText: maxText(),
    });
    const episode = episodes[index];
    const episodeKey = processEpisodeKey(key, index);
    const previous = typing.get(episodeKey);
    const shifted = previous && dropped > 0 ? shiftTypingWindow(previous, dropped) : previous;
    const nextWindow = computeTypeOutWindow({
      nowMs: perfNow(),
      before: Math.max(0, before - dropped),
      length: episode.text.length,
      current: shifted,
      reduced: isReducedMotion(),
    });
    typing.set(episodeKey, nextWindow);
    record.at = nowMs;
    keep.add(key);
    scheduleSave();
  };

  const setState = (state: ProcessState, shouldNotify = true): void => {
    run.state = state;
    if (state !== "thinking") {
      stopThinking();
    }
    if (shouldNotify) {
      notify();
    }
  };

  const bindCardKey = (cardKey: string, opts?: { historyThinking?: string }): void => {
    if (disposed) {
      return;
    }
    const nextKey = cardKey.trim();
    if (!nextKey) {
      return;
    }
    const nowMs = now();
    const session = currentSession();
    let changed = false;

    // 1. Post-run reconciliation migration (mirrors laolao-process-card.js:516-538).
    if (run.migrate) {
      const move = run.migrate;
      if (nowMs > move.until || session !== move.session || run.startedAt) {
        run.migrate = null;
      } else if (nextKey !== move.from) {
        const source = store[move.from];
        if (source?.text) {
          const historyCheck = String(opts?.historyThinking ?? "").trim();
          if (historyCheck && !source.text.includes(historyCheck)) {
            run.migrate = null;
          } else {
            const carried = carryProcessRecord({
              store,
              from: move.from,
              to: nextKey,
              session: move.session,
            });
            if (carried) {
              keep.add(nextKey);
              migrateTypingKeys(move.from, nextKey, source);
              if (run.doneKey === move.from) {
                run.doneKey = nextKey;
              }
              const oopsAt = run.oops.get(move.from);
              if (oopsAt !== undefined) {
                run.oops.set(nextKey, oopsAt);
              }
              if (run.key === move.from) {
                run.key = nextKey;
              }
              run.migrate = null;
              scheduleSave();
              changed = true;
            }
          }
        }
      }
    }

    // 2. Live optimistic -> durable card key swap (mirrors laolao-process-card.js:125-146).
    if (run.key && run.key !== nextKey && run.startedAt && run.session === session) {
      const oldKey = run.key;
      const previous = store[oldKey];
      if (previous?.text && !store[nextKey]?.text) {
        const carried = carryProcessRecord({
          store,
          from: oldKey,
          to: nextKey,
          session: run.session || session,
        });
        if (carried) {
          keep.add(nextKey);
          migrateTypingKeys(oldKey, nextKey, previous);
          scheduleSave();
          changed = true;
        }
      }
    }

    if (run.key !== nextKey) {
      run.key = nextKey;
      changed = true;
    }

    // 3. Flush any thinking buffered before the card key was known.
    if (run.buffer) {
      const buffered = run.buffer;
      run.buffer = "";
      appendThinking(buffered);
      if (!run.startedAt) {
        stopThinking();
        if (!run.doneKey) {
          run.doneKey = nextKey;
        }
      }
      changed = true;
    }

    if (changed) {
      notify();
    }
  };

  // A persisted user event may be delivered before lifecycle.start or replace
  // its optimistic row during/just after the run. Only the owning pane calls
  // this with a receipt proven by its real session.message reducer. Never pick
  // an arbitrary historical process card by position or matching text.
  const observeAcceptedUserReceipt = (receipt: AcceptedProcessUserReceipt): boolean => {
    const session = currentSession();
    const nowMs = now();
    const stableKey = buildCardKey(`run:${receipt.runId}`);
    const fallbackKey = buildCardKey(receipt.messageId);
    if (
      disposed ||
      isLegacyActive() ||
      receipt.sessionKey !== session ||
      !receipt.runId ||
      !receipt.messageId ||
      (receipt.cardKey !== stableKey && receipt.cardKey !== fallbackKey)
    ) {
      return false;
    }
    if (run.startedAt && activeGatewayRunId !== receipt.runId) {
      return false;
    }
    if (activeGatewayRunId === receipt.runId) {
      const finishing = !run.startedAt;
      if (
        run.session !== session ||
        (finishing && (!run.doneAt || nowMs - run.doneAt > MIGRATE_WINDOW_MS)) ||
        (boundReceipt &&
          (boundReceipt.runId !== receipt.runId || boundReceipt.messageId !== receipt.messageId)) ||
        (run.key &&
          run.key !== receipt.cardKey &&
          run.key !== stableKey &&
          run.key !== boundReceipt?.cardKey)
      ) {
        return false;
      }
      const oldKey = run.key;
      boundReceipt = receipt;
      if (oldKey !== receipt.cardKey) {
        if (finishing && oldKey) {
          // A run that only used tools can finish without any thought record.
          // Its authoritative receipt must carry transient done/oops as well.
          if (run.doneKey === oldKey) {
            run.doneKey = receipt.cardKey;
          }
          const oopsAt = run.oops.get(oldKey);
          if (oopsAt !== undefined) {
            run.oops.set(receipt.cardKey, oopsAt);
            run.oops.delete(oldKey);
          }
        }
        bindCardKey(receipt.cardKey);
        if (finishing && run.migrate?.from === oldKey) {
          run.migrate = null;
        }
      }
      return true;
    }
    if (
      pendingReceipt?.until &&
      nowMs <= pendingReceipt.until &&
      pendingReceipt.sessionKey === session &&
      (pendingReceipt.runId !== receipt.runId || pendingReceipt.messageId !== receipt.messageId)
    ) {
      return false;
    }
    pendingReceipt = { ...receipt, until: nowMs + MIGRATE_WINDOW_MS };
    return true;
  };

  const finish = (state: "done" | "oops"): boolean => {
    if (!run.startedAt && state === "done") {
      return false;
    }
    if (!run.key && options.resolveCardKey) {
      const externalKey = options.resolveCardKey().trim();
      if (externalKey) {
        bindCardKey(externalKey);
      }
    }
    stopThinking();
    const currentPerfNow = perfNow();
    const doneAt = now();
    if (run.key) {
      for (const settledKey of settledTypingKeys(typing, run.key, currentPerfNow)) {
        typing.delete(settledKey);
      }
      run.migrate = {
        from: run.key,
        session: run.session || currentSession(),
        until: doneAt + MIGRATE_WINDOW_MS,
      };
      if (state === "oops") {
        run.oops.set(run.key, doneAt);
      }
    }
    const recordMs = run.key ? (store[run.key]?.ms ?? 0) : 0;
    run.doneMs = Math.max(
      run.doneMs || 0,
      run.startedAt ? Math.max(0, doneAt - run.startedAt) : 0,
      recordMs,
    );
    run.state = state;
    run.doneKey = run.key;
    run.doneAt = doneAt;
    run.startedAt = 0;
    completion =
      state === "done" && isActive() && !isLegacyActive() && !isReducedMotion()
        ? { claimed: false }
        : null;
    notify();
    return true;
  };

  const handleGatewayEvent = (
    event: string,
    payload?: unknown,
    opts?: { forceNative?: boolean },
  ): boolean => {
    if (disposed) {
      return false;
    }
    if (isLegacyActive() && opts?.forceNative !== true) {
      return false;
    }
    if (payload === undefined || payload === null || typeof payload !== "object") {
      return false;
    }
    const typedPayload = payload as GatewayEventPayload;
    const session = currentSession();
    const own =
      !typedPayload.sessionKey || normalizeProcessSessionKey(typedPayload.sessionKey) === session;
    const nowMs = now();

    // The gateway already knows the durable turn id before chat.history has
    // reconciled the pane's transient chatRunId. Bind only a matching session.
    const gatewayId = typeof typedPayload.runId === "string" ? typedPayload.runId.trim() : "";
    const startingKey = () => {
      const receipt = pendingReceipt;
      pendingReceipt = null;
      activeGatewayRunId = gatewayId;
      boundReceipt =
        own &&
        gatewayId &&
        receipt?.runId === gatewayId &&
        receipt.sessionKey === session &&
        nowMs <= receipt.until
          ? receipt
          : null;
      return (
        boundReceipt?.cardKey ||
        (own && gatewayId ? options.resolveCardKey?.(gatewayId)?.trim() : "") ||
        ""
      );
    };
    // Mid-run adoption when lifecycle.start was missed.
    let adopted = false;
    if (
      (event === "agent" || event === "session.tool") &&
      own &&
      typedPayload.stream !== "lifecycle" &&
      shouldAdoptProcessRun({ stream: typedPayload.stream, run, nowMs })
    ) {
      run.session = session;
      run.key = startingKey();
      run.startedAt = nowMs;
      run.boundaryAt = nowMs;
      run.boundaryToolId = "";
      run.thinkingSince = 0;
      run.buffer = "";
      run.migrate = null;
      completion = null;
      adopted = true;
    }

    const transition = transitionProcessRun({
      event,
      payload: typedPayload,
      session,
      run,
    });

    switch (transition.kind) {
      case "run-start": {
        completion = null;
        stopThinking();
        run.session = session;
        run.key = startingKey();
        run.startedAt = nowMs;
        run.boundaryAt = nowMs;
        run.boundaryToolId = "";
        run.thinkingSince = 0;
        run.buffer = "";
        run.doneAt = 0;
        run.doneMs = 0;
        run.migrate = null;
        run.oops.clear();
        setState("thinking");
        return true;
      }
      case "finish": {
        return finish(transition.state);
      }
      case "thinking": {
        if (run.state !== "thinking") {
          setState("thinking", false);
        }
        appendThinking(transition.text);
        notify();
        return true;
      }
      case "writing": {
        setState("writing");
        return true;
      }
      case "tool-start": {
        setState(transition.name === "ask_user" ? "asking" : "working");
        return true;
      }
      case "tool-result": {
        run.boundaryAt = nowMs;
        run.boundaryToolId = transition.toolId;
        if (run.state === "working" || run.state === "") {
          setState("thinking");
        } else {
          notify();
        }
        return true;
      }
      case "set-state": {
        setState(transition.state);
        return true;
      }
      case "none": {
        // Follow-up lifecycle.start while waiting in "asking" keeps the same run
        // and resumes the "thinking" state (mirrors laolao-process-card.js:239-245).
        if (
          (event === "agent" || event === "session.tool") &&
          own &&
          typedPayload.stream === "lifecycle" &&
          typedPayload.data?.phase === "start"
        ) {
          setState("thinking");
          return true;
        }
        // `chat` `final` stamps doneAt & doneMs (mirrors laolao-process-card.js:279-284).
        if (
          event === "chat" &&
          own &&
          typedPayload.state === "final" &&
          (run.startedAt > 0 || (run.doneAt > 0 && nowMs - run.doneAt <= CHAT_FINAL_GRACE_MS))
        ) {
          const recordKey = run.key || run.doneKey;
          const recordMs = recordKey ? (store[recordKey]?.ms ?? 0) : 0;
          const thinkingExtra = run.thinkingSince ? Math.max(0, nowMs - run.thinkingSince) : 0;
          const liveMs = Math.max(
            run.startedAt ? Math.max(0, nowMs - run.startedAt) : run.doneMs || 0,
            recordMs + thinkingExtra,
          );
          run.doneAt = nowMs;
          if (liveMs > run.doneMs) {
            run.doneMs = liveMs;
          }
          notify();
          return true;
        }
        if (adopted) {
          notify();
        }
        return adopted;
      }
    }
  };

  const handleSessionSelected = (nextSessionKey?: string): void => {
    if (disposed) {
      return;
    }
    completion = null;
    typing.clear();
    activeGatewayRunId = "";
    pendingReceipt = null;
    boundReceipt = null;
    run.session =
      typeof nextSessionKey === "string"
        ? normalizeProcessSessionKey(nextSessionKey.trim())
        : currentSession();
    run.key = "";
    run.startedAt = 0;
    run.boundaryAt = 0;
    run.boundaryToolId = "";
    run.thinkingSince = 0;
    run.doneKey = "";
    run.doneAt = 0;
    run.doneMs = 0;
    run.buffer = "";
    run.state = "";
    run.migrate = null;
    notify();
  };

  const hydrateRecord = (input: ProcessCardHydrateInput): ProcessRecord | null => {
    const key = input.key.trim();
    if (!key) {
      return null;
    }
    const session = currentSession();
    let changed = false;

    if (input.priorKey) {
      const adopted = adoptPriorRecord({
        store,
        prior: input.priorKey,
        key,
        run: input.runId,
      });
      if (adopted) {
        keep.delete(input.priorKey);
        keep.add(key);
        changed = true;
      }
    }

    let record: ProcessRecord | undefined = store[key];
    if (!record?.text) {
      const previous = findProcessRecord({
        store,
        key,
        legacyKey: input.legacyKey,
        session,
      });
      if (previous?.text) {
        record = {
          ...previous,
          ...(previous.eps ? { eps: previous.eps.map((ep) => Object.assign({}, ep)) } : {}),
        };
        store[key] = record;
        keep.add(key);
        changed = true;
      }
    }

    const allowSegments = input.segmented !== false;
    const history =
      allowSegments && Array.isArray(input.historySegments)
        ? input.historySegments
            .filter((ep) => Boolean(ep?.text))
            .map((ep) => ({ text: ep.text, anchor: ep.anchor ?? 0 }))
        : [];

    if (!record?.text && (history.length > 0 || input.historyThinking)) {
      const episodes: ProcessEpisode[] | undefined =
        history.length > 0
          ? history.map((ep) => ({ text: ep.text, ms: 0, anchor: ep.anchor }))
          : undefined;
      const rawText = episodes
        ? joinProcessEpisodes(episodes)
        : String(input.historyThinking ?? "");
      const created: ProcessRecord = {
        text: clipProcessText(rawText, maxText()),
        ms: 0,
        count: history.length || 1,
        ...(episodes ? { eps: episodes } : {}),
        at: now(),
        fromHistory: true,
        turn: processTurnOf(session, key),
      };
      if (episodes) {
        const trimmed = trimProcessRecord(created, maxText());
        created.text = trimmed.text;
      }
      record = created;
      store[key] = record;
      keep.add(key);
      changed = true;
    }

    if (record && input.toolAnchors && resolvePendingToolAnchors(record, input.toolAnchors)) {
      changed = true;
    }

    if (record && reconcileHistoryAnchors(record, history, Boolean(run.startedAt))) {
      changed = true;
    }

    if (changed) {
      scheduleSave();
      notify();
    }

    return record ?? null;
  };

  const getSnapshot = (cardKey?: string, opts?: { perfNowMs?: number }): ProcessCardSnapshot =>
    buildSnapshot(cardKey, opts?.perfNowMs ?? perfNow(), true);

  const subscribe = (listener: ProcessCardListener): (() => void) => {
    listeners.add(listener);
    syncDoneExpiry();
    return () => {
      listeners.delete(listener);
      syncDoneExpiry();
    };
  };

  const schedule = (): void => {
    notify();
  };

  const hasActiveTyping = (perfNowMs?: number): boolean => {
    const sampleAt = perfNowMs ?? perfNow();
    for (const window of typing.values()) {
      if (computeTypedLength(window, sampleAt) < window.to) {
        return true;
      }
    }
    return false;
  };

  const handleWindowGatewayEvent = (event: Event): void => {
    if (disposed || isLegacyActive()) {
      return;
    }
    const detail = (event as CustomEvent<{ event?: unknown; payload?: unknown } | undefined>)
      .detail;
    if (typeof detail?.event !== "string" || !detail.event) {
      return;
    }
    handleGatewayEvent(detail.event, detail.payload);
  };

  const handleWindowSessionSelected = (event: Event): void => {
    if (disposed || isLegacyActive() || !isActive()) {
      return;
    }
    const detail = (event as CustomEvent<{ sessionKey?: unknown } | undefined>).detail;
    const nextSessionKey = typeof detail?.sessionKey === "string" ? detail.sessionKey : undefined;
    handleSessionSelected(nextSessionKey);
  };

  const controller: ProcessCardController = {
    store,
    keep,
    typing,
    run,
    start: () => {
      if (started || disposed) {
        return;
      }
      started = true;
      if (listenWindowGatewayEvents) {
        win?.addEventListener("pinkie:gateway-event", handleWindowGatewayEvent);
      }
      if (listenWindowSessionEvents) {
        win?.addEventListener("pinkie:session-selected", handleWindowSessionSelected);
      }
      acquireProcessCardBridge(bridgeEntry);
      preloadProcessStickers(win, isLegacyActive());
    },
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      cancelDoneExpiry();
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (listenWindowGatewayEvents) {
        win?.removeEventListener("pinkie:gateway-event", handleWindowGatewayEvent);
      }
      if (listenWindowSessionEvents) {
        win?.removeEventListener("pinkie:session-selected", handleWindowSessionSelected);
      }
      listeners.clear();
      releaseProcessCardBridge(bridgeEntry);
    },
    handleGatewayEvent,
    handleSessionSelected,
    bindCardKey,
    observeAcceptedUserReceipt,
    hydrateRecord,
    getSnapshot,
    subscribe,
    schedule,
    flushSave,
    hasActiveTyping,
    buildCardKey,
    isLegacyActive,
  };

  const bridgeEntry: ProcessCardBridgeEntry = {
    isActive,
    controller,
    claimCompletion: (key) => {
      const token = completion;
      const owns = () =>
        !disposed &&
        started &&
        isActive() &&
        !isLegacyActive() &&
        !isReducedMotion() &&
        completion === token &&
        run.session === currentSession() &&
        run.doneKey === key &&
        run.state === "done" &&
        buildSnapshot(key, perfNow(), false).statusState === "done";
      if (!token || token.claimed || !owns()) {
        return null;
      }
      token.claimed = true;
      return owns;
    },
  };

  return controller;
}

/**
 * Start the process-card runtime controller and return a callable cleanup handle.
 * Calling the handle (or `handle.dispose()`) removes every listener and releases
 * this pane's ref-counted share of the bridge.
 */
export function startProcessCardController(
  options: ProcessCardControllerOptions,
): ProcessCardHandle {
  const controller = createProcessCardController(options);
  controller.start();
  const cleanup = (): void => controller.dispose();
  return Object.assign(cleanup, controller);
}
