/**
 * K6-8c native side-by-side ("并排答") runtime controller & coexistence bridge.
 *
 * Reuses all pure rules from `./side-by-side-helpers.ts` and owns the per-session
 * runtime state machine, gateway RPC orchestration, streaming event handling,
 * remembered model-pair persistence, and ref-counted `window.Pinkie` bridges.
 *
 * ZERO DOM mutations and ZERO CSS injection live in this module: `super-pinkie`
 * C7 continues to run legacy `laolao-side-by-side.js` until K6-8d cutover.
 *
 * Coexistence contract:
 * - Always installs `window.Pinkie.sideBySideNative` non-destructively
 *   (ref-counted across chat panes).
 * - Installs `window.Pinkie.sideBySide` compat shim ONLY when absent, tagging
 *   the installed object in `ownedBridgeValues` so this module never mistakes
 *   its own bridge for legacy `laolao-side-by-side.js`.
 * - Whenever a foreign `window.Pinkie.sideBySide` is present (whether loaded
 *   before OR after `start()`), passive `handleGatewayEvent(...)` (without
 *   `{ forceNative: true }`) and passive window listeners yield immediately
 *   with zero RPC or storage side effects.
 * - On last pane `dispose()`, deletes ONLY the keys this module installed.
 */

import {
  SIDE_BY_SIDE_COPY,
  SIDE_BY_SIDE_MESSAGES,
  SIDE_BY_SIDE_SIDES,
  SIDE_BY_SIDE_UNSUPPORTED_MESSAGE,
  computeSideBySideSendLabel,
  computeSideBySideToggleState,
  createStartingSideBySideView,
  decideSideBySideSend,
  extractLastAssistantSideBySideText,
  extractSideBySideText,
  isSideBySideActiveView,
  isSideBySideMethodMissing,
  isSideBySideSessionKey,
  isValidModelPair,
  parseRememberedPair,
  resolveInitialModelPair,
  shouldKeepSideBySideView,
  sideBySideAdoptNotice,
  sideBySideErrorMessage,
  sideBySidePairStorageKey,
  sideBySidePanelPhase,
  sideBySideQuestionFor,
  sideBySideStartFailureMessage,
  sideBySideStateAfterAdopt,
  sideBySideStateAfterDiscard,
  sideBySideSupportedAfterError,
  type SideBySideModelPair,
  type SideBySideSendDecision,
  type SideBySideSide,
  type SideBySideTexts,
  type SideBySideToggleState,
  type SideBySideView,
} from "./side-by-side-helpers.ts";

export type SideBySideStorage = Pick<Storage, "getItem" | "setItem">;

export type SideBySideRequestFn = (method: string, params?: unknown) => Promise<unknown>;

export type SideBySideListener = () => void;

export interface SideBySidePickingState {
  entryId: string;
  pick: [string, string];
}

export interface SideBySideSessionState {
  armed: boolean;
  armedAt: number;
  pick: [string, string];
  picking: SideBySidePickingState | null;
  anchorKey: string | null;
  view: SideBySideView | null;
  texts: SideBySideTexts;
  fetched: Partial<Record<SideBySideSide, string>>;
  busy: boolean;
  checked: boolean;
  polledAt: number;
  epoch: number;
  question: string;
}

export function createSideBySideSessionStore(): Map<string, SideBySideSessionState> {
  return new Map<string, SideBySideSessionState>();
}

export interface SideBySideArmOptions {
  mode?: string;
  availableModels?: readonly string[];
  currentModel?: string;
}

export interface SideBySideStartOptions {
  key?: string;
  entryId?: string;
  text?: string;
  models?: SideBySideModelPair;
  mode?: string;
}

export interface SideBySideStartResult {
  ok: boolean;
  view: SideBySideView | null;
  message?: string;
}

export interface SideBySideAdoptResult {
  ok: boolean;
  notice?: string;
  leaf?: unknown;
  error?: string;
}

export interface SideBySideGatewayEventOptions {
  forceNative?: boolean;
}

export interface SideBySideDecideSendInput {
  key?: string;
  text?: string;
  attachmentCount?: number;
}

export interface SideBySideSnapshot {
  sessionKey: string;
  supported: boolean;
  active: boolean;
  armed: boolean;
  armedAt: number;
  busy: boolean;
  checked: boolean;
  polledAt: number;
  epoch: number;
  phase: string;
  pick: [string, string];
  pickValid: boolean;
  picking: SideBySidePickingState | null;
  anchorKey: string | null;
  view: SideBySideView | null;
  texts: SideBySideTexts;
  fetched: Partial<Record<SideBySideSide, string>>;
  question: string;
  toggleState: SideBySideToggleState;
  sendLabel: string | null;
}

export interface SideBySideControllerOptions {
  /** True when this pane is the active pane (split layouts may have several). */
  isActive: () => boolean;
  /** Current pane session key; empty disables session-scoped operations. */
  getSessionKey: () => string;
  /** Gateway RPC dispatcher. */
  request: SideBySideRequestFn;
  /** Optional: whether the pane currently has a normal chat run in flight. */
  isRunActive?: () => boolean;
  /** Optional: called after a successful adopt so the host can reload chat history. */
  onAdopted?: (key: string, leaf?: unknown) => void | Promise<unknown>;
  /** Optional: surface validation / RPC / modelSaved notices to the host UI. */
  onNotify?: (message: string) => void;
  /** Optional: shared per-session store across split chat panes. */
  sessions?: Map<string, SideBySideSessionState>;
  /** Optional: current UI mode (e.g. "default" | "metre"). */
  getMode?: () => string | undefined;
  /** Optional: current session model identifier. */
  getCurrentModel?: () => string | undefined;
  /** Optional: available model identifiers for initial pair resolution. */
  getAvailableModels?: () => readonly string[] | undefined;
  /** Optional coexistence override (tests). */
  isLegacyActive?: () => boolean;
  /** Optional storage override (tests). */
  storage?: SideBySideStorage | null;
  /** Optional visibility override (tests). */
  visibilityState?: () => DocumentVisibilityState;
  /** Optional clock override (tests). */
  now?: () => number;
  document?: Document;
  window?: Window;
}

export interface SideBySideBridge {
  arm: (key?: string, enabled?: boolean, opts?: SideBySideArmOptions) => boolean;
  setPick: (key: string, sideIndex: 0 | 1, model: string) => [string, string];
  startEntry: (
    key: string,
    entryId: string,
    anchorKey: string,
    pair?: SideBySideModelPair,
  ) => Promise<SideBySideStartResult>;
  confirmEntry: (key?: string) => Promise<SideBySideStartResult>;
  cancelEntry: (key?: string) => void;
  dismiss: (key?: string) => void;
  send: (key: string, text: string, attachmentCount?: number) => boolean;
  startComparison: (opts: SideBySideStartOptions) => Promise<SideBySideStartResult>;
  refresh: (key?: string) => Promise<SideBySideView | null>;
  abort: (key?: string, side?: SideBySideSide) => Promise<boolean>;
  adopt: {
    (key: string | undefined, side: SideBySideSide): Promise<SideBySideAdoptResult>;
    (side: SideBySideSide): Promise<SideBySideAdoptResult>;
  };
  discard: (key?: string) => Promise<boolean>;
  handleGatewayEvent: (
    event: string,
    payload?: unknown,
    opts?: SideBySideGatewayEventOptions,
  ) => boolean;
  active: (key?: string) => boolean;
  armed: (key?: string) => boolean;
  supported: () => boolean;
  view: (key?: string) => SideBySideView | null;
  getSnapshot: (key?: string) => SideBySideSnapshot;
  decideSend: (input: SideBySideDecideSendInput) => SideBySideSendDecision;
  subscribe: (listener: SideBySideListener) => () => void;
}

export interface SideBySideController extends SideBySideBridge {
  start: () => void;
  dispose: () => void;
}

// ---------------------------------------------------------------------------
// Module-level ref-counted `window.Pinkie` bridge state.
//
// Follows the exact pattern established in `chat-resume.ts`:
//   - Always installs `window.Pinkie.sideBySideNative` non-destructively.
//   - Installs `window.Pinkie.sideBySide` ONLY when absent, tagging our value
//     in `ownedBridgeValues` so legacy-presence detection never triggers on
//     our own compat shim.
//   - Tears down ONLY the keys this module actually installed once the last
//     pane using this controller disposes.
// ---------------------------------------------------------------------------

type SideBySideBridgeEntry = {
  isActive: () => boolean;
  getSessionKey: () => string;
  hasSession: (key: string) => boolean;
  controller: SideBySideController;
};

type PinkieBridgeGlobalScope = {
  Pinkie?: Record<string, unknown>;
};

type InstalledSideBySideBridge = {
  pinkie: Record<string, unknown>;
  ownsPinkieNamespace: boolean;
  nativeValue: SideBySideBridge;
  ownsNative: boolean;
  compatValue: SideBySideBridge | null;
  ownsCompat: boolean;
};

const liveBridgeEntries = new Set<SideBySideBridgeEntry>();
const bridgeListeners = new Set<SideBySideListener>();
const ownedBridgeValues = new WeakSet<object>();
let bridgeRefCount = 0;
let installedBridge: InstalledSideBySideBridge | null = null;

function bridgeGlobalScope(): PinkieBridgeGlobalScope & Record<string, unknown> {
  return globalThis as unknown as PinkieBridgeGlobalScope & Record<string, unknown>;
}

/**
 * True when a foreign `window.Pinkie.sideBySide` (e.g. legacy
 * `laolao-side-by-side.js`) is currently present on `window.Pinkie`.
 * Excludes the compat shim installed by this module via `ownedBridgeValues`.
 */
export function isLegacySideBySideActive(): boolean {
  return defaultLegacySideBySideActive();
}

function defaultLegacySideBySideActive(): boolean {
  const pinkie = bridgeGlobalScope().Pinkie;
  if (!pinkie || typeof pinkie !== "object") {
    return false;
  }
  if (!Object.hasOwn(pinkie, "sideBySide")) {
    return false;
  }
  const value = pinkie["sideBySide"];
  if (value === undefined || value === null) {
    return false;
  }
  if (typeof value === "object" || typeof value === "function") {
    return !ownedBridgeValues.has(value);
  }
  return true;
}

function defaultVisibilityState(): DocumentVisibilityState {
  const doc = (globalThis as { document?: Document }).document;
  return doc !== undefined ? doc.visibilityState : "visible";
}

function getDefaultStorage(): SideBySideStorage | null {
  try {
    const storage = (globalThis as { localStorage?: SideBySideStorage }).localStorage;
    if (storage !== undefined) {
      return storage;
    }
  } catch {
    // Restricted storage contexts (e.g. sandboxed iframes / private mode).
  }
  return null;
}

function readRememberedPair(
  storage: SideBySideStorage | null,
  mode: string | null | undefined,
): [string, string] | null {
  if (!storage) {
    return null;
  }
  try {
    return parseRememberedPair(storage.getItem(sideBySidePairStorageKey(mode)));
  } catch {
    return null;
  }
}

function writeRememberedPair(
  storage: SideBySideStorage | null,
  mode: string | null | undefined,
  pair: SideBySideModelPair,
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(sideBySidePairStorageKey(mode), JSON.stringify([pair[0], pair[1]]));
  } catch {
    // Storage quota or permission errors must never fail comparisons.
  }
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

function notifyBridgeListeners(): void {
  for (const listener of Array.from(bridgeListeners)) {
    try {
      listener();
    } catch {
      // Isolate listener errors from other subscribers.
    }
  }
}

function resolveBridgeEntry(key?: string): SideBySideBridgeEntry | null {
  const trimmed = typeof key === "string" ? key.trim() : "";
  const entries = [...liveBridgeEntries];
  if (entries.length === 0) {
    return null;
  }
  if (trimmed) {
    const activeMatch = entries.find(
      (entry) => entry.isActive() && entry.getSessionKey().trim() === trimmed,
    );
    if (activeMatch) {
      return activeMatch;
    }
    const keyMatch = entries.find((entry) => entry.getSessionKey().trim() === trimmed);
    if (keyMatch) {
      return keyMatch;
    }
    const stateMatch = entries.find((entry) => entry.hasSession(trimmed));
    if (stateMatch) {
      return stateMatch;
    }
  }
  return entries.find((entry) => entry.isActive()) ?? entries[0] ?? null;
}

function createEmptySnapshot(sessionKey: string): SideBySideSnapshot {
  return {
    sessionKey,
    supported: true,
    active: false,
    armed: false,
    armedAt: 0,
    busy: false,
    checked: false,
    polledAt: 0,
    epoch: 0,
    phase: "",
    pick: ["", ""],
    pickValid: false,
    picking: null,
    anchorKey: null,
    view: null,
    texts: { left: "", right: "" },
    fetched: {},
    question: "",
    toggleState: computeSideBySideToggleState({ sessionKey }),
    sendLabel: computeSideBySideSendLabel({ armed: false, comparing: false }),
  };
}

function createSideBySideBridge(): SideBySideBridge {
  const adoptBridge = ((
    keyOrSide: string | undefined,
    maybeSide?: SideBySideSide,
  ): Promise<SideBySideAdoptResult> => {
    const targetKey = maybeSide !== undefined ? keyOrSide : undefined;
    const entry = resolveBridgeEntry(targetKey);
    if (!entry) {
      return Promise.resolve({ ok: false });
    }
    if (maybeSide !== undefined) {
      return entry.controller.adopt(keyOrSide, maybeSide);
    }
    if (keyOrSide === "left" || keyOrSide === "right") {
      return entry.controller.adopt(keyOrSide);
    }
    return Promise.resolve({ ok: false });
  }) as SideBySideBridge["adopt"];

  return {
    arm(key?: string, enabled?: boolean, opts?: SideBySideArmOptions): boolean {
      const entry = resolveBridgeEntry(key);
      return entry ? entry.controller.arm(key, enabled, opts) : false;
    },
    setPick(key: string, sideIndex: 0 | 1, model: string): [string, string] {
      const entry = resolveBridgeEntry(key);
      return entry ? entry.controller.setPick(key, sideIndex, model) : ["", ""];
    },
    startEntry(
      key: string,
      entryId: string,
      anchorKey: string,
      pair?: SideBySideModelPair,
    ): Promise<SideBySideStartResult> {
      const entry = resolveBridgeEntry(key);
      return entry
        ? entry.controller.startEntry(key, entryId, anchorKey, pair)
        : Promise.resolve({ ok: false, view: null, message: SIDE_BY_SIDE_COPY.noSession });
    },
    confirmEntry(key?: string): Promise<SideBySideStartResult> {
      const entry = resolveBridgeEntry(key);
      return entry
        ? entry.controller.confirmEntry(key)
        : Promise.resolve({ ok: false, view: null, message: SIDE_BY_SIDE_COPY.noSession });
    },
    cancelEntry(key?: string): void {
      const entry = resolveBridgeEntry(key);
      entry?.controller.cancelEntry(key);
    },
    dismiss(key?: string): void {
      const entry = resolveBridgeEntry(key);
      entry?.controller.dismiss(key);
    },
    send(key: string, text: string, attachmentCount?: number): boolean {
      const entry = resolveBridgeEntry(key);
      return entry ? entry.controller.send(key, text, attachmentCount) : false;
    },
    startComparison(opts: SideBySideStartOptions): Promise<SideBySideStartResult> {
      const entry = resolveBridgeEntry(opts.key);
      return entry
        ? entry.controller.startComparison(opts)
        : Promise.resolve({ ok: false, view: null, message: SIDE_BY_SIDE_COPY.noSession });
    },
    refresh(key?: string): Promise<SideBySideView | null> {
      const entry = resolveBridgeEntry(key);
      return entry ? entry.controller.refresh(key) : Promise.resolve(null);
    },
    abort(key?: string, side?: SideBySideSide): Promise<boolean> {
      const entry = resolveBridgeEntry(key);
      return entry ? entry.controller.abort(key, side) : Promise.resolve(false);
    },
    adopt: adoptBridge,
    discard(key?: string): Promise<boolean> {
      const entry = resolveBridgeEntry(key);
      return entry ? entry.controller.discard(key) : Promise.resolve(false);
    },
    handleGatewayEvent(
      event: string,
      payload?: unknown,
      opts?: SideBySideGatewayEventOptions,
    ): boolean {
      for (const entry of Array.from(liveBridgeEntries)) {
        if (entry.controller.handleGatewayEvent(event, payload, opts)) {
          return true;
        }
      }
      return false;
    },
    active(key?: string): boolean {
      const entry = resolveBridgeEntry(key);
      return entry ? entry.controller.active(key) : false;
    },
    armed(key?: string): boolean {
      const entry = resolveBridgeEntry(key);
      return entry ? entry.controller.armed(key) : false;
    },
    supported(): boolean {
      const entry = resolveBridgeEntry();
      return entry ? entry.controller.supported() : true;
    },
    view(key?: string): SideBySideView | null {
      const entry = resolveBridgeEntry(key);
      return entry ? entry.controller.view(key) : null;
    },
    getSnapshot(key?: string): SideBySideSnapshot {
      const entry = resolveBridgeEntry(key);
      return entry ? entry.controller.getSnapshot(key) : createEmptySnapshot(key?.trim() ?? "");
    },
    decideSend(input: SideBySideDecideSendInput): SideBySideSendDecision {
      const entry = resolveBridgeEntry(input.key);
      return entry ? entry.controller.decideSend(input) : { action: "ignore" };
    },
    subscribe(listener: SideBySideListener): () => void {
      bridgeListeners.add(listener);
      return () => {
        bridgeListeners.delete(listener);
      };
    },
  };
}

function acquireSideBySideBridge(entry: SideBySideBridgeEntry): void {
  liveBridgeEntries.add(entry);
  bridgeRefCount += 1;
  if (installedBridge) {
    return;
  }

  const { pinkie, created: ownsPinkieNamespace } = getOrCreatePinkieNamespace();
  const bridge = createSideBySideBridge();
  ownedBridgeValues.add(bridge);

  const ownsNative = !Object.hasOwn(pinkie, "sideBySideNative");
  if (ownsNative) {
    pinkie["sideBySideNative"] = bridge;
  }

  let compatValue: SideBySideBridge | null = null;
  const ownsCompat = !("sideBySide" in pinkie);
  if (ownsCompat) {
    compatValue = bridge;
    pinkie["sideBySide"] = compatValue;
  }

  installedBridge = {
    pinkie,
    ownsPinkieNamespace,
    nativeValue: bridge,
    ownsNative,
    compatValue,
    ownsCompat,
  };
}

function releaseSideBySideBridge(entry: SideBySideBridgeEntry): void {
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

  if (current.ownsNative && current.pinkie["sideBySideNative"] === current.nativeValue) {
    delete current.pinkie["sideBySideNative"];
  }
  if (
    current.ownsCompat &&
    current.compatValue !== null &&
    current.pinkie["sideBySide"] === current.compatValue
  ) {
    delete current.pinkie["sideBySide"];
  }
  if (current.ownsPinkieNamespace && Object.keys(current.pinkie).length === 0) {
    delete g.Pinkie;
  }
  bridgeListeners.clear();
}

function createEmptySessionState(): SideBySideSessionState {
  return {
    armed: false,
    armedAt: 0,
    pick: ["", ""],
    picking: null,
    anchorKey: null,
    view: null,
    texts: { left: "", right: "" },
    fetched: {},
    busy: false,
    checked: false,
    polledAt: 0,
    epoch: 0,
    question: "",
  };
}

function unwrapSideBySideView(response: unknown): SideBySideView | null {
  if (!response || typeof response !== "object") {
    return null;
  }
  const record = response as Record<string, unknown>;
  if ("view" in record && record["view"] && typeof record["view"] === "object") {
    return record["view"] as SideBySideView;
  }
  if ("phase" in record || "sides" in record || "models" in record) {
    return record as SideBySideView;
  }
  return null;
}

function extractHistoryMessages(response: unknown): readonly unknown[] {
  if (Array.isArray(response)) {
    return response;
  }
  if (response && typeof response === "object") {
    const messages = (response as { messages?: unknown }).messages;
    if (Array.isArray(messages)) {
      return messages;
    }
  }
  return [];
}

function resolveArmInitialPick(
  currentModel: string,
  remembered: readonly string[] | null,
  availableModels: readonly string[] | undefined,
): [string, string] {
  const hasAvailable = Boolean(availableModels && availableModels.length > 0);
  const availableSet = hasAvailable ? new Set(availableModels) : null;
  const validRemembered =
    remembered && availableSet
      ? remembered.map((model) => (availableSet.has(model) ? model : ""))
      : remembered;
  const validCurrent =
    currentModel && (!availableSet || availableSet.has(currentModel)) ? currentModel : "";
  const pair = resolveInitialModelPair(validCurrent, validRemembered);
  if (!pair[0] && availableModels && availableModels.length > 0) {
    pair[0] = availableModels[0] ?? "";
  }
  return pair;
}

export function createSideBySideController(
  options: SideBySideControllerOptions,
): SideBySideController {
  const doc = options.document ?? (globalThis as { document?: Document }).document;
  const win = options.window ?? (globalThis as { window?: Window }).window;
  const now = options.now ?? (() => Date.now());
  const visibilityState = options.visibilityState ?? defaultVisibilityState;
  const isLegacyActive = options.isLegacyActive ?? defaultLegacySideBySideActive;
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();

  const sessions = options.sessions ?? new Map<string, SideBySideSessionState>();
  const latestPollSeq = new Map<string, number>();
  const listeners = new Set<SideBySideListener>();

  const requestWithGuard = async (method: string, params?: unknown): Promise<unknown> => {
    const timeoutMs = method.endsWith(".status")
      ? 15_000
      : method === "chat.history"
        ? 20_000
        : 30_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let result: unknown;
    try {
      result = await Promise.race([
        options.request(method, params),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error("请求超时")), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    if (result && typeof result === "object" && "ok" in result && result.ok === false) {
      throw new Error(String((result as { error?: unknown }).error || "Request failed"));
    }
    return result;
  };

  let supported = true;
  let started = false;
  let disposed = false;

  const resolveKey = (key?: string): string => {
    if (key === undefined) {
      return options.getSessionKey().trim();
    }
    return key.trim();
  };

  const getOrCreateState = (sessionKey: string): SideBySideSessionState => {
    let existing = sessions.get(sessionKey);
    if (!existing) {
      existing = createEmptySessionState();
      sessions.set(sessionKey, existing);
    }
    return existing;
  };

  const notify = (): void => {
    for (const listener of Array.from(listeners)) {
      try {
        listener();
      } catch {
        // Isolate subscriber failures.
      }
    }
    if (started && !disposed) {
      notifyBridgeListeners();
    }
  };

  const fillSideText = async (
    sessionKey: string,
    side: SideBySideSide,
    sideKey: string,
    epoch: number,
  ): Promise<void> => {
    const s = sessions.get(sessionKey);
    if (!s || disposed || s.epoch !== epoch) {
      return;
    }
    s.fetched = { ...s.fetched, [side]: sideKey };
    try {
      const history = await requestWithGuard("chat.history", {
        sessionKey: sideKey,
        limit: 6,
      });
      if (disposed || s.epoch !== epoch || s.view?.sides?.[side]?.key !== sideKey) {
        return;
      }
      const text = extractLastAssistantSideBySideText(extractHistoryMessages(history));
      if (text && text !== s.texts[side]) {
        s.texts = { ...s.texts, [side]: text };
        notify();
      }
    } catch {
      if (!disposed && s.epoch === epoch && s.fetched[side] === sideKey) {
        const nextFetched = { ...s.fetched };
        delete nextFetched[side];
        s.fetched = nextFetched;
      }
    }
  };

  const triggerMissingSideTextFetches = (
    sessionKey: string,
    s: SideBySideSessionState,
    epoch: number,
  ): void => {
    if (!isSideBySideActiveView(s.view)) {
      return;
    }
    for (const side of SIDE_BY_SIDE_SIDES) {
      const info = s.view?.sides?.[side];
      if (!info?.key || info.status === "running") {
        continue;
      }
      if (s.fetched[side] === info.key) {
        continue;
      }
      void fillSideText(sessionKey, side, info.key, epoch).catch(() => {});
    }
  };

  const arm = (key?: string, enabled?: boolean, opts?: SideBySideArmOptions): boolean => {
    if (disposed) {
      return false;
    }
    const sessionKey = resolveKey(key);
    if (!sessionKey) {
      return false;
    }
    const s = getOrCreateState(sessionKey);
    const nextArmed = enabled === undefined ? !s.armed : Boolean(enabled);
    if (!nextArmed) {
      const changed = s.armed;
      s.armed = false;
      s.armedAt = 0;
      if (changed) {
        notify();
      }
      return false;
    }
    if (!supported || isSideBySideActiveView(s.view)) {
      if (isSideBySideActiveView(s.view)) {
        options.onNotify?.(SIDE_BY_SIDE_MESSAGES.WAIT);
      }
      s.armed = false;
      s.armedAt = 0;
      return false;
    }
    const wasArmed = s.armed;
    if (!wasArmed || (!s.pick[0] && !s.pick[1])) {
      const mode = opts?.mode ?? options.getMode?.();
      const currentModel = opts?.currentModel ?? options.getCurrentModel?.() ?? "";
      const availableModels = opts?.availableModels ?? options.getAvailableModels?.();
      const remembered = readRememberedPair(storage, mode);
      s.pick = resolveArmInitialPick(currentModel, remembered, availableModels);
    }
    s.armed = true;
    s.armedAt = now();
    notify();
    return true;
  };

  const setPick = (key: string, sideIndex: 0 | 1, model: string): [string, string] => {
    const sessionKey = resolveKey(key);
    if (!sessionKey || disposed) {
      return ["", ""];
    }
    const s = getOrCreateState(sessionKey);
    const trimmedModel = String(model ?? "").trim();
    if (s.picking) {
      const nextPicking: [string, string] = [s.picking.pick[0], s.picking.pick[1]];
      nextPicking[sideIndex] = trimmedModel;
      s.picking = { entryId: s.picking.entryId, pick: nextPicking };
      notify();
      return [s.picking.pick[0], s.picking.pick[1]];
    }
    const nextPick: [string, string] = [s.pick[0], s.pick[1]];
    nextPick[sideIndex] = trimmedModel;
    s.pick = nextPick;
    notify();
    return [s.pick[0], s.pick[1]];
  };

  const startComparison = async (opts: SideBySideStartOptions): Promise<SideBySideStartResult> => {
    if (disposed) {
      return { ok: false, view: null };
    }
    const failStart = (
      viewValue: SideBySideView | null,
      message: string,
    ): SideBySideStartResult => {
      options.onNotify?.(message);
      return { ok: false, view: viewValue, message };
    };
    const sessionKey = resolveKey(opts.key);
    if (!sessionKey) {
      return failStart(null, SIDE_BY_SIDE_COPY.noSession);
    }
    if (!supported) {
      return failStart(null, SIDE_BY_SIDE_UNSUPPORTED_MESSAGE);
    }
    const s = getOrCreateState(sessionKey);
    if (s.busy || isSideBySideActiveView(s.view)) {
      return failStart(s.view, SIDE_BY_SIDE_MESSAGES.WAIT);
    }
    if (options.isRunActive?.() === true) {
      return failStart(s.view, SIDE_BY_SIDE_MESSAGES.BUSY);
    }
    const candidatePair = opts.models ?? s.pick;
    if (!isValidModelPair(candidatePair)) {
      return failStart(s.view, SIDE_BY_SIDE_MESSAGES.PICK_TWO);
    }
    const pair: [string, string] = [String(candidatePair[0]), String(candidatePair[1])];
    const entryId = typeof opts.entryId === "string" ? opts.entryId.trim() : "";
    const text = typeof opts.text === "string" ? opts.text.trim() : "";
    if (!entryId && !text) {
      return failStart(s.view, SIDE_BY_SIDE_COPY.failureFallback);
    }

    const mode = opts.mode ?? options.getMode?.();
    const epoch = ++s.epoch;
    s.armed = false;
    s.armedAt = 0;
    s.picking = null;
    if (!entryId) {
      s.anchorKey = null;
    }
    s.busy = true;
    s.pick = [pair[0], pair[1]];
    s.texts = { left: "", right: "" };
    s.fetched = {};
    s.question = sideBySideQuestionFor(entryId, text);
    s.view = createStartingSideBySideView(pair);
    notify();

    const params = entryId
      ? { key: sessionKey, models: pair, entryId }
      : { key: sessionKey, models: pair, text };

    try {
      const response = await requestWithGuard("pinkie.chat.sideBySide", params);
      if (disposed || s.epoch !== epoch) {
        return { ok: false, view: s.view };
      }
      s.busy = false;
      s.checked = true;
      s.polledAt = now();
      writeRememberedPair(storage, mode, pair);
      const returnedView = unwrapSideBySideView(response);
      if (returnedView !== null) {
        s.view = shouldKeepSideBySideView(returnedView) ? returnedView : null;
      }
      notify();
      triggerMissingSideTextFetches(sessionKey, s, epoch);
      return { ok: true, view: s.view };
    } catch (error) {
      const missing = isSideBySideMethodMissing(error);
      supported = sideBySideSupportedAfterError(supported, error);
      if (missing) {
        for (const state of sessions.values()) {
          state.armed = false;
          state.armedAt = 0;
        }
      }
      if (!disposed && s.epoch === epoch) {
        s.busy = false;
        s.view = null;
        s.anchorKey = null;
        s.question = "";
        notify();
      }
      const message = sideBySideStartFailureMessage(error);
      options.onNotify?.(message);
      return { ok: false, view: null, message };
    }
  };

  const refresh = async (key?: string): Promise<SideBySideView | null> => {
    if (disposed || !supported) {
      return null;
    }
    const sessionKey = resolveKey(key);
    if (!sessionKey) {
      return null;
    }
    const s = getOrCreateState(sessionKey);
    if (s.view?.phase === "starting") {
      return s.view;
    }
    const epoch = s.epoch;
    const pollSeq = (latestPollSeq.get(sessionKey) ?? 0) + 1;
    latestPollSeq.set(sessionKey, pollSeq);

    try {
      const response = await requestWithGuard("pinkie.chat.sideBySide.status", { key: sessionKey });
      if (
        disposed ||
        s.epoch !== epoch ||
        latestPollSeq.get(sessionKey) !== pollSeq ||
        s.view?.phase === "starting"
      ) {
        return s.view;
      }
      s.checked = true;
      s.polledAt = now();
      const rawView = unwrapSideBySideView(response);
      const nextView = shouldKeepSideBySideView(rawView) ? rawView : null;
      s.view = nextView;
      if (!nextView) {
        s.texts = { left: "", right: "" };
        s.fetched = {};
        s.question = "";
      }
      notify();
      triggerMissingSideTextFetches(sessionKey, s, epoch);
      return s.view;
    } catch (error) {
      const missing = isSideBySideMethodMissing(error);
      supported = sideBySideSupportedAfterError(supported, error);
      if (missing && !disposed && s.epoch === epoch) {
        s.checked = true;
        s.polledAt = now();
        s.view = null;
        s.armed = false;
        s.armedAt = 0;
        notify();
      }
      return s.view;
    }
  };

  const abort = async (key?: string, side?: SideBySideSide): Promise<boolean> => {
    if (disposed || !supported) {
      return false;
    }
    const sessionKey = resolveKey(key);
    if (!sessionKey) {
      return false;
    }
    const s = getOrCreateState(sessionKey);
    if (s.busy || s.view?.phase === "starting") {
      return false;
    }
    s.busy = true;
    notify();

    try {
      const params = side ? { key: sessionKey, side } : { key: sessionKey };
      await requestWithGuard("pinkie.chat.sideBySide.abort", params);
      if (disposed) {
        return false;
      }
      s.busy = false;
      notify();
      await refresh(sessionKey);
      return true;
    } catch (error) {
      supported = sideBySideSupportedAfterError(supported, error);
      if (!disposed) {
        s.busy = false;
        notify();
      }
      const message = sideBySideErrorMessage(error);
      if (message) {
        options.onNotify?.(message);
      }
      return false;
    }
  };

  const adopt = (async (
    keyOrSide: string | undefined,
    maybeSide?: SideBySideSide,
  ): Promise<SideBySideAdoptResult> => {
    if (disposed || !supported) {
      return { ok: false };
    }
    const side: SideBySideSide | undefined =
      maybeSide !== undefined
        ? maybeSide
        : keyOrSide === "left" || keyOrSide === "right"
          ? keyOrSide
          : undefined;
    const rawKey = maybeSide !== undefined ? keyOrSide : undefined;
    const sessionKey = resolveKey(rawKey);
    if (!sessionKey || !side) {
      return { ok: false };
    }
    const s = getOrCreateState(sessionKey);
    if (s.busy || s.view?.phase === "starting") {
      return { ok: false };
    }
    s.busy = true;
    notify();

    try {
      const result = (await requestWithGuard("pinkie.chat.sideBySide.adopt", {
        key: sessionKey,
        side,
      })) as { modelSaved?: boolean; leaf?: unknown } | null | undefined;
      if (disposed) {
        return { ok: false };
      }
      const after = sideBySideStateAfterAdopt();
      s.epoch += 1;
      s.busy = false;
      s.armed = false;
      s.armedAt = 0;
      s.picking = null;
      s.anchorKey = null;
      s.view = after.view;
      s.texts = after.texts;
      s.fetched = {};
      s.question = "";
      notify();

      if (options.onAdopted) {
        try {
          const hookResult = options.onAdopted(sessionKey, result?.leaf);
          if (hookResult && typeof (hookResult as PromiseLike<unknown>).then === "function") {
            void Promise.resolve(hookResult).catch(() => {});
          }
        } catch {
          // Host history reload failures must never break adopt resolution.
        }
      }

      const notice = sideBySideAdoptNotice(result);
      const adoptResult: SideBySideAdoptResult = { ok: true };
      if (notice) {
        adoptResult.notice = notice;
        options.onNotify?.(notice);
      }
      if (result && Object.hasOwn(result, "leaf")) {
        adoptResult.leaf = result.leaf;
      }
      return adoptResult;
    } catch (error) {
      supported = sideBySideSupportedAfterError(supported, error);
      if (!disposed) {
        s.busy = false;
        notify();
      }
      const message = sideBySideErrorMessage(error);
      if (message) {
        options.onNotify?.(message);
      }
      return message ? { ok: false, error: message } : { ok: false };
    }
  }) as SideBySideController["adopt"];

  const discard = async (key?: string): Promise<boolean> => {
    if (disposed || !supported) {
      return false;
    }
    const sessionKey = resolveKey(key);
    if (!sessionKey) {
      return false;
    }
    const s = getOrCreateState(sessionKey);
    if (s.busy || s.view?.phase === "starting") {
      return false;
    }
    s.busy = true;
    notify();

    try {
      await requestWithGuard("pinkie.chat.sideBySide.discard", { key: sessionKey });
      if (disposed) {
        return false;
      }
      const after = sideBySideStateAfterDiscard();
      s.epoch += 1;
      s.busy = false;
      s.armed = false;
      s.armedAt = 0;
      s.picking = null;
      s.anchorKey = null;
      s.view = after.view;
      s.texts = { left: "", right: "" };
      s.fetched = {};
      s.question = "";
      notify();
      return true;
    } catch (error) {
      supported = sideBySideSupportedAfterError(supported, error);
      if (!disposed) {
        s.busy = false;
        notify();
      }
      const message = sideBySideErrorMessage(error);
      if (message) {
        options.onNotify?.(message);
      }
      return false;
    }
  };

  const handleGatewayEvent = (
    event: string,
    payload?: unknown,
    opts?: SideBySideGatewayEventOptions,
  ): boolean => {
    if (disposed) {
      return false;
    }
    if (!opts?.forceNative && isLegacyActive()) {
      return false;
    }
    if (event !== "chat" || !payload || typeof payload !== "object") {
      return false;
    }
    const record = payload as {
      sessionKey?: unknown;
      state?: unknown;
      message?: unknown;
    };
    const sideSessionKey = typeof record.sessionKey === "string" ? record.sessionKey : "";
    if (!isSideBySideSessionKey(sideSessionKey)) {
      return false;
    }

    let matchedKey: string | null = null;
    let matchedSide: SideBySideSide | null = null;
    let matchedState: SideBySideSessionState | null = null;
    for (const [sessionKey, s] of sessions) {
      for (const side of SIDE_BY_SIDE_SIDES) {
        if (s.view?.sides?.[side]?.key === sideSessionKey) {
          matchedKey = sessionKey;
          matchedSide = side;
          matchedState = s;
          break;
        }
      }
      if (matchedState) {
        break;
      }
    }
    if (!matchedKey || !matchedSide || !matchedState) {
      return false;
    }

    const text = extractSideBySideText(record.message);
    if (text && text !== matchedState.texts[matchedSide]) {
      matchedState.texts = { ...matchedState.texts, [matchedSide]: text };
    }
    notify();

    if (record.state !== "delta") {
      void refresh(matchedKey).catch(() => {});
    }
    return true;
  };

  const active = (key?: string): boolean => {
    const sessionKey = resolveKey(key);
    if (!sessionKey) {
      return false;
    }
    return isSideBySideActiveView(sessions.get(sessionKey)?.view);
  };

  const armed = (key?: string): boolean => {
    const sessionKey = resolveKey(key);
    if (!sessionKey) {
      return false;
    }
    return sessions.get(sessionKey)?.armed === true;
  };

  const isSupported = (): boolean => supported;

  const view = (key?: string): SideBySideView | null => {
    const sessionKey = resolveKey(key);
    if (!sessionKey) {
      return null;
    }
    return sessions.get(sessionKey)?.view ?? null;
  };

  const getSnapshot = (key?: string): SideBySideSnapshot => {
    const sessionKey = resolveKey(key);
    const s = sessionKey ? sessions.get(sessionKey) : undefined;
    const currentView = s?.view ?? null;
    const comparing = isSideBySideActiveView(currentView);
    const isArmed = s?.armed === true;
    const running = options.isRunActive?.() === true;
    const pick: [string, string] = s ? [s.pick[0], s.pick[1]] : ["", ""];
    const mode = options.getMode?.();
    return {
      sessionKey,
      supported,
      active: comparing,
      armed: isArmed,
      armedAt: s?.armedAt ?? 0,
      busy: s?.busy === true,
      checked: s?.checked === true,
      polledAt: s?.polledAt ?? 0,
      epoch: s?.epoch ?? 0,
      phase: sideBySidePanelPhase(currentView, isArmed),
      pick,
      pickValid: isValidModelPair(pick),
      picking: s?.picking
        ? { entryId: s.picking.entryId, pick: [s.picking.pick[0], s.picking.pick[1]] }
        : null,
      anchorKey: s?.anchorKey ?? null,
      view: currentView,
      texts: s ? { left: s.texts.left, right: s.texts.right } : { left: "", right: "" },
      fetched: s ? { ...s.fetched } : {},
      question: s?.question ?? "",
      toggleState: computeSideBySideToggleState({
        sessionKey,
        armed: isArmed,
        comparing,
        running,
        mode,
      }),
      sendLabel: computeSideBySideSendLabel({
        armed: isArmed,
        comparing,
      }),
    };
  };

  const decideSend = (input: SideBySideDecideSendInput): SideBySideSendDecision => {
    const sessionKey = resolveKey(input.key);
    const s = sessionKey ? sessions.get(sessionKey) : undefined;
    return decideSideBySideSend({
      armed: s?.armed === true,
      comparing: isSideBySideActiveView(s?.view),
      running: options.isRunActive?.() === true,
      attachmentCount: input.attachmentCount,
      pick: s?.pick,
      text: input.text,
    });
  };

  const startEntry = async (
    key: string,
    entryId: string,
    anchorKey: string,
    pair?: SideBySideModelPair,
  ): Promise<SideBySideStartResult> => {
    const sessionKey = resolveKey(key);
    if (!sessionKey || disposed) {
      return { ok: false, view: null, message: SIDE_BY_SIDE_COPY.noSession };
    }
    const s = getOrCreateState(sessionKey);
    if (s.busy || isSideBySideActiveView(s.view)) {
      options.onNotify?.(SIDE_BY_SIDE_MESSAGES.WAIT);
      return { ok: false, view: s.view, message: SIDE_BY_SIDE_MESSAGES.WAIT };
    }
    if (options.isRunActive?.() === true) {
      options.onNotify?.(SIDE_BY_SIDE_MESSAGES.BUSY);
      return { ok: false, view: s.view, message: SIDE_BY_SIDE_MESSAGES.BUSY };
    }
    const resolvedPair: [string, string] = pair
      ? [pair[0], pair[1]]
      : resolveInitialModelPair(
          options.getCurrentModel?.() ?? "",
          readRememberedPair(storage, options.getMode?.()),
        );
    s.anchorKey = anchorKey;
    if (!isValidModelPair(resolvedPair)) {
      s.picking = { entryId, pick: [resolvedPair[0], resolvedPair[1]] };
      notify();
      return { ok: false, view: null };
    }
    s.picking = null;
    return startComparison({ key: sessionKey, entryId, models: resolvedPair });
  };

  const confirmEntry = async (key?: string): Promise<SideBySideStartResult> => {
    const sessionKey = resolveKey(key);
    if (!sessionKey || disposed) {
      return { ok: false, view: null, message: SIDE_BY_SIDE_COPY.noSession };
    }
    const s = getOrCreateState(sessionKey);
    const picking = s.picking;
    if (!picking || !isValidModelPair(picking.pick)) {
      return { ok: false, view: null, message: SIDE_BY_SIDE_MESSAGES.PICK_TWO };
    }
    const pair: [string, string] = [picking.pick[0], picking.pick[1]];
    s.picking = null;
    return startComparison({ key: sessionKey, entryId: picking.entryId, models: pair });
  };

  const cancelEntry = (key?: string): void => {
    const sessionKey = resolveKey(key);
    if (!sessionKey || disposed) {
      return;
    }
    const s = getOrCreateState(sessionKey);
    s.picking = null;
    s.anchorKey = null;
    notify();
  };

  const dismiss = (key?: string): void => {
    const sessionKey = resolveKey(key);
    if (!sessionKey || disposed) {
      return;
    }
    const s = getOrCreateState(sessionKey);
    s.view = null;
    s.anchorKey = null;
    notify();
  };

  const send = (key: string, text: string, attachmentCount = 0): boolean => {
    const sessionKey = resolveKey(key);
    if (!sessionKey || disposed) {
      return false;
    }
    const decision = decideSend({ key: sessionKey, text, attachmentCount });
    if (decision.action === "toast") {
      options.onNotify?.(decision.message);
      return false;
    }
    if (decision.action !== "start") {
      return false;
    }
    const s = getOrCreateState(sessionKey);
    s.armed = false;
    s.armedAt = 0;
    s.anchorKey = null;
    void startComparison({ key: sessionKey, text: text.trim(), models: [s.pick[0], s.pick[1]] });
    return true;
  };

  const subscribe = (listener: SideBySideListener): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const refreshActiveComparisonOnWake = (): void => {
    if (disposed || !started || isLegacyActive() || !options.isActive()) {
      return;
    }
    const sessionKey = options.getSessionKey().trim();
    if (!sessionKey) {
      return;
    }
    const s = sessions.get(sessionKey);
    if (!s || !isSideBySideActiveView(s.view) || s.view?.phase === "starting") {
      return;
    }
    void refresh(sessionKey).catch(() => {});
  };

  const handleVisibilityChange = (): void => {
    if (visibilityState() === "hidden") {
      return;
    }
    refreshActiveComparisonOnWake();
  };

  const handleAppForeground = (): void => {
    refreshActiveComparisonOnWake();
  };

  const controller: SideBySideController = {
    start: () => {
      if (started || disposed) {
        return;
      }
      started = true;
      doc?.addEventListener("visibilitychange", handleVisibilityChange);
      win?.addEventListener("pinkie:app-foreground", handleAppForeground);
      acquireSideBySideBridge(bridgeEntry);
    },
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      doc?.removeEventListener("visibilitychange", handleVisibilityChange);
      win?.removeEventListener("pinkie:app-foreground", handleAppForeground);
      listeners.clear();
      releaseSideBySideBridge(bridgeEntry);
    },
    arm,
    setPick,
    startEntry,
    confirmEntry,
    cancelEntry,
    dismiss,
    send,
    startComparison,
    refresh,
    abort,
    adopt,
    discard,
    handleGatewayEvent,
    active,
    armed,
    supported: isSupported,
    view,
    getSnapshot,
    decideSend,
    subscribe,
  };

  const bridgeEntry: SideBySideBridgeEntry = {
    isActive: options.isActive,
    getSessionKey: options.getSessionKey,
    hasSession: (key: string) => sessions.has(key),
    controller,
  };

  return controller;
}

export function startSideBySideController(
  options: SideBySideControllerOptions,
): SideBySideController {
  const controller = createSideBySideController(options);
  controller.start();
  return controller;
}
