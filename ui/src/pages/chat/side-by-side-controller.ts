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

import type { NativeSendPrepareFn } from "../../lib/companion/startup-home-controller.ts";
import { entryIdOf, matchHistoryItem } from "./message-actions-helpers.ts";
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
  sideBySideModelValueKey,
  sideBySidePairStorageKey,
  sideBySidePanelPhase,
  sideBySideQuestionFor,
  sideBySideStartFailureMessage,
  sideBySideStateAfterAdopt,
  sideBySideStateAfterDiscard,
  sideBySideSupportedAfterError,
  type SideBySideModelOption,
  type SideBySideModelPair,
  type SideBySideSendDecision,
  type SideBySideSide,
  type SideBySideTexts,
  type SideBySideToggleState,
  type SideBySideView,
} from "./side-by-side-helpers.ts";
import { onSideBySideReady } from "./side-by-side-ready.ts";

export type SideBySideStorage = Pick<Storage, "getItem" | "setItem">;

export type SideBySideRequestFn = (method: string, params?: unknown) => Promise<unknown>;

export type SideBySideListener = () => void;

export interface SideBySideSessionState {
  armed: boolean;
  armedAt: number;
  /** Explicit compatibility starts do not consume an already-armed next send. */
  retainArmAfterComparison: boolean;
  pick: [string, string];
  view: SideBySideView | null;
  texts: SideBySideTexts;
  fetched: Partial<Record<SideBySideSide, string>>;
  busy: boolean;
  checked: boolean;
  polledAt: number;
  epoch: number;
  question: string;
  anchorEntryId: string;
  anchoredView?: { source: SideBySideView; view: SideBySideView; entryId: string };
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
  /** Local projection hint only. Never included in the gateway request. */
  nativeAnchorEntryId?: string;
}

/** The existing Product action bar passes DOM context as well as RPC inputs. */
export interface SideBySideCompatStartOptions extends SideBySideStartOptions {
  pane?: (Element & { state?: { sessionKey?: string; chatMessages?: unknown } }) | null;
  anchor?: Element | null;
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
  /** The comparison picker has exposed its model catalog in this pane. */
  catalogPrimed: boolean;
  pick: [string, string];
  pickValid: boolean;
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
  /** Optional: current UI mode (e.g. "default" | "metre"). */
  getMode?: () => string | undefined;
  /** Optional: current session model identifier. */
  getCurrentModel?: () => string | undefined;
  /** Optional: available model identifiers for initial pair resolution. */
  getAvailableModels?: () => readonly string[] | undefined;
  /** Presented picker catalog for the anchored history chooser. */
  getHistoryModelOptions?: () => readonly SideBySideModelOption[];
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
  startComparison: (opts: SideBySideStartOptions) => Promise<SideBySideStartResult>;
  start: (opts?: SideBySideCompatStartOptions) => Promise<SideBySideView | null>;
  refresh: (key?: string) => Promise<SideBySideView | null>;
  abort: (key?: string, side?: SideBySideSide) => Promise<boolean>;
  adopt: {
    (key: string | undefined, side: SideBySideSide): Promise<SideBySideAdoptResult>;
    (side: SideBySideSide): Promise<SideBySideAdoptResult>;
  };
  discard: (key?: string) => Promise<boolean>;
  dismissLost: (key?: string) => boolean;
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

export interface SideBySideController extends Omit<SideBySideBridge, "start"> {
  start: () => void;
  startComparison: (
    opts: SideBySideStartOptions,
    preserveComposerArm?: boolean,
  ) => Promise<SideBySideStartResult>;
  dispose: () => void;
  /** True when a foreign legacy bridge (e.g. `laolao-side-by-side.js`) currently owns rendering. */
  isLegacyActive: () => boolean;
  compatPair: (key: string) => [string, string];
  openHistoryPicker: (opts: SideBySideCompatStartOptions) => boolean;
}

// ---------------------------------------------------------------------------
// Module-level ref-counted `window.Pinkie` bridge state.
//
// Follows the exact pattern established in `chat-resume.ts`:
//   - Always installs `window.Pinkie.sideBySideNative` non-destructively.
//   - Installs `window.Pinkie.sideBySide` ONLY when absent and no legacy
//     `laolao-side-by-side.js` tag is in the page, tagging our value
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

// Only native snapshots are annotated; gateway responses and compat .view()
// retain their original shape. Reuse each projection until source/anchor changes.
const comparisonAnchors = new WeakMap<SideBySideView, string>();
export function nativeComparisonAnchor(
  view: SideBySideView | null | undefined,
): string | undefined {
  return view ? comparisonAnchors.get(view) : undefined;
}

function nativeAnchorForHistory(
  pane: SideBySideCompatStartOptions["pane"],
  anchor: Element | null | undefined,
): string {
  if (!pane?.isConnected || !anchor?.isConnected || !pane.contains(anchor)) {
    return "";
  }
  const history = pane.state?.chatMessages;
  for (const node of [
    ...anchor.querySelectorAll<HTMLElement>(".chat-bubble[data-message-id]"),
  ].toReversed()) {
    const item = matchHistoryItem(node.dataset.messageId, history);
    if (item?.role === "assistant") {
      const id = entryIdOf(item);
      if (id) {
        return id;
      }
    }
  }
  return "";
}

function snapshotView(state: SideBySideSessionState | undefined): SideBySideView | null {
  const source = state?.view;
  const entryId = state?.anchorEntryId;
  if (!state || !source || !entryId) {
    return source ?? null;
  }
  const existing = state.anchoredView;
  if (existing?.source === source && existing.entryId === entryId) {
    return existing.view;
  }
  const view = { ...source };
  comparisonAnchors.set(view, entryId);
  state.anchoredView = { source, view, entryId };
  return view;
}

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

/**
 * The legacy `laolao-side-by-side.js` is a deferred classic script, so it runs after this
 * module and its first-owner rule (`if (ns.sideBySide) return;`) would see the compat shim
 * and bail, leaving native to draw in a page that still ships the injection (C7). While its
 * tag is in the page, leave `Pinkie.sideBySide` for it to claim; `isLegacyActive()` then
 * makes native yield. Once super-pinkie drops the tag, the shim installs as before.
 */
const LEGACY_SIDE_BY_SIDE_SCRIPT = 'script[src*="/laolao-side-by-side.js"]';

function legacySideBySideScriptPresent(): boolean {
  const doc = (globalThis as { document?: Document }).document;
  return Boolean(doc?.querySelector(LEGACY_SIDE_BY_SIDE_SCRIPT));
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

const comparisonMarkers = new WeakMap<Document, string>();
function syncComparisonMarker(doc: Document | undefined): void {
  const root = doc?.documentElement;
  if (!doc || !root) {
    return;
  }
  const entry = resolveBridgeEntry();
  if (entry?.controller.isLegacyActive() || legacySideBySideScriptPresent()) {
    // The foreign owner writes its own marker; do not remove its value.
    comparisonMarkers.delete(doc);
    return;
  }
  const key = entry?.getSessionKey() ?? "";
  const marker =
    entry?.isActive() && key
      ? entry.controller.active(key)
        ? "comparing"
        : entry.controller.armed(key)
          ? "armed"
          : null
      : null;
  const prior = comparisonMarkers.get(doc);
  if (marker) {
    if (root.getAttribute("data-pinkie-sbs") !== marker) {
      root.setAttribute("data-pinkie-sbs", marker);
    }
    comparisonMarkers.set(doc, marker);
  } else {
    if (prior && root.getAttribute("data-pinkie-sbs") === prior) {
      root.removeAttribute("data-pinkie-sbs");
    }
    comparisonMarkers.delete(doc);
  }
}

function resolveBridgeEntry(key?: string, currentOnly = false): SideBySideBridgeEntry | null {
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
    if (currentOnly) {
      return null;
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
    catalogPrimed: false,
    pick: ["", ""],
    pickValid: false,
    view: null,
    texts: { left: "", right: "" },
    fetched: {},
    question: "",
    toggleState: computeSideBySideToggleState({ sessionKey }),
    sendLabel: computeSideBySideSendLabel({ armed: false, comparing: false }),
  };
}

/** Compatibility callers and panel controls share the existing toast route on failure. */
function notifySideBySideFailure(message: string): void {
  const scope = bridgeGlobalScope();
  const toast = scope["__laolaoToast"];
  if (typeof toast === "function") {
    toast.call(scope, message);
  } else if (typeof window !== "undefined" && typeof CustomEvent === "function") {
    window.dispatchEvent(new CustomEvent("laolao:toast", { detail: { message } }));
  }
}

// Gateway transport success is not necessarily an accepted comparison action.
function assertSideBySideActionAccepted(response: unknown): void {
  const result = response as { ok?: boolean; error?: string } | null | undefined;
  if (result?.ok === false) {
    throw new Error(result.error || "没有成功，稍后再试");
  }
}

function createSideBySideBridge(): SideBySideBridge {
  const startComparisonBridge = (
    opts: SideBySideStartOptions,
    currentOnly = false,
  ): Promise<SideBySideStartResult> => {
    const entry = resolveBridgeEntry(opts.key, currentOnly);
    if (!entry) {
      return Promise.resolve({ ok: false, view: null, message: SIDE_BY_SIDE_COPY.noSession });
    }
    if (currentOnly) {
      // Two live panes can display one session. Changing the focused pane
      // must not submit a second comparison while the first is pending.
      const key = (opts.key ?? entry.getSessionKey()).trim();
      const other = key
        ? [...liveBridgeEntries].find(
            (candidate) => candidate !== entry && candidate.controller.active(key),
          )
        : undefined;
      if (other) {
        return Promise.resolve({
          ok: false,
          view: other.controller.view(key),
          message: SIDE_BY_SIDE_MESSAGES.WAIT,
        });
      }
    }
    // Unlike an actual composer send, the compatibility action can ask for a
    // comparison without consuming the separately armed next composer draft.
    return entry.controller.startComparison(opts, currentOnly);
  };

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
    startComparison: (opts) => startComparisonBridge(opts),
    async start({ pane, anchor, ...opts }: SideBySideCompatStartOptions = {}) {
      const paneKey = pane?.state?.sessionKey;
      const key = opts.key ?? paneKey;
      // A retained message action may outlive the pane's selected session.
      // Never fall back to another controller with a stale explicit key.
      if (pane && (!key || (paneKey !== undefined && paneKey.trim() !== key.trim()))) {
        notifySideBySideFailure(SIDE_BY_SIDE_COPY.noSession);
        return null;
      }
      const entry = resolveBridgeEntry(key, true);
      const sessionKey = key ?? entry?.getSessionKey() ?? "";
      const models = opts.models ?? entry?.controller.compatPair(sessionKey);
      const result = await startComparisonBridge(
        {
          ...opts,
          key,
          models,
          nativeAnchorEntryId: opts.entryId ? nativeAnchorForHistory(pane, anchor) : "",
        },
        true,
      );
      if (!result.ok) {
        if (
          !opts.models &&
          result.message === SIDE_BY_SIDE_MESSAGES.PICK_TWO &&
          entry?.controller.openHistoryPicker({ ...opts, key: sessionKey, pane, anchor })
        ) {
          return null;
        }
        if (result.message) {
          notifySideBySideFailure(result.message);
        }
        return null;
      }
      return result.view;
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
    dismissLost(key?: string): boolean {
      const entry = resolveBridgeEntry(key);
      return entry ? entry.controller.dismissLost(key) : false;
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
  const ownsCompat = !("sideBySide" in pinkie) && !legacySideBySideScriptPresent();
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
    retainArmAfterComparison: false,
    pick: ["", ""],
    view: null,
    texts: { left: "", right: "" },
    fetched: {},
    busy: false,
    checked: false,
    polledAt: 0,
    epoch: 0,
    question: "",
    anchorEntryId: "",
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

function createAvailableModelIndex(
  availableModels: readonly string[] | undefined,
): Map<string, string> | null {
  if (!availableModels || availableModels.length === 0) {
    return null;
  }
  const index = new Map<string, string>();
  for (const model of availableModels) {
    const key = sideBySideModelValueKey(model);
    if (key && !index.has(key)) {
      index.set(key, model);
    }
  }
  return index;
}

function resolveArmInitialPick(
  currentModel: string,
  remembered: readonly string[] | null,
  availableModels: readonly string[] | undefined,
): [string, string] {
  const availableIndex = createAvailableModelIndex(availableModels);
  const validRemembered = remembered
    ? remembered.map((model) =>
        availableIndex ? (availableIndex.get(sideBySideModelValueKey(model)) ?? "") : model,
      )
    : remembered;
  // The live session model stays the left pick even when the catalog cannot
  // resolve it: the model picker keeps such a value too, and silently swapping
  // it for the first available model would compare against a model the user
  // never picked. Only a missing current model falls back to the catalog.
  const validCurrent = currentModel
    ? (availableIndex?.get(sideBySideModelValueKey(currentModel)) ?? currentModel)
    : "";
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

  const sessions = new Map<string, SideBySideSessionState>();
  const latestPollSeq = new Map<string, number>();
  const listeners = new Set<SideBySideListener>();

  let supported = true;
  let statusUnsupported = false;
  // The legacy comparison's names map is populated by its picker, not merely
  // by the app-wide model catalog. A cold explicit start shows raw model ids.
  let catalogPrimed = false;
  let started = false;
  let disposed = false;
  let closeHistoryPicker: (() => void) | null = null;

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
      syncComparisonMarker(doc);
      notifyBridgeListeners();
    }
  };

  const disableStart = (missingStatus = false): void => {
    statusUnsupported ||= missingStatus;
    if (!supported) {
      return;
    }
    supported = false;
    for (const state of sessions.values()) {
      state.armed = false;
      state.armedAt = 0;
      state.retainArmAfterComparison = false;
    }
    closeHistoryPicker?.();
    notify();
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
      const history = await options.request("chat.history", {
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
      s.retainArmAfterComparison = false;
      if (changed) {
        notify();
      }
      return false;
    }
    if (!supported) {
      s.armed = false;
      s.armedAt = 0;
      s.retainArmAfterComparison = false;
      return false;
    }
    if (isSideBySideActiveView(s.view)) {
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
    catalogPrimed = true;
    notify();
    return true;
  };

  const setPick = (key: string, sideIndex: 0 | 1, model: string): [string, string] => {
    const sessionKey = resolveKey(key);
    if (!sessionKey || disposed) {
      return ["", ""];
    }
    const s = getOrCreateState(sessionKey);
    const nextPick: [string, string] = [s.pick[0], s.pick[1]];
    nextPick[sideIndex] = String(model ?? "").trim();
    s.pick = nextPick;
    notify();
    return [s.pick[0], s.pick[1]];
  };

  const compatPair = (key: string): [string, string] => {
    const existing = sessions.get(key)?.pick;
    if (existing && isValidModelPair(existing)) {
      return [existing[0], existing[1]];
    }
    return resolveArmInitialPick(
      options.getCurrentModel?.() ?? "",
      readRememberedPair(storage, options.getMode?.()),
      options.getAvailableModels?.(),
    );
  };

  const openHistoryPicker = (opts: SideBySideCompatStartOptions): boolean => {
    const sessionKey = resolveKey(opts.key);
    const pane = opts.pane;
    const thread = pane?.querySelector(".chat-thread-inner");
    const selectedAnchor = opts.anchor;
    if (
      disposed ||
      isLegacyActive() ||
      !pane?.isConnected ||
      !thread ||
      !sessionKey ||
      options.getSessionKey().trim() !== sessionKey ||
      (pane.state?.sessionKey !== undefined && pane.state.sessionKey.trim() !== sessionKey) ||
      (!opts.entryId?.trim() && !opts.text?.trim()) ||
      (selectedAnchor && !thread.contains(selectedAnchor))
    ) {
      return false;
    }
    let anchor = selectedAnchor ?? null;
    while (anchor && anchor.parentElement !== thread) {
      anchor = anchor.parentElement;
    }
    closeHistoryPicker?.();
    const ownerDoc = pane.ownerDocument;
    const create = <K extends keyof HTMLElementTagNameMap>(
      tag: K,
      cls: string,
      text?: string,
    ): HTMLElementTagNameMap[K] => {
      const node = ownerDoc.createElement(tag);
      node.className = cls;
      if (text !== undefined) {
        node.textContent = text;
      }
      return node;
    };
    const picker = create(
      "section",
      "pinkie-sbs" + (options.getMode?.() === "metre" ? " pinkie-sbs--metre" : ""),
    );
    picker.dataset.key = sessionKey;
    picker.dataset.phase = "pick";
    picker.setAttribute("role", "region");
    picker.setAttribute("aria-label", SIDE_BY_SIDE_COPY.title);
    const row = create("span", "pinkie-sbs-pick pinkie-sbs__pick");
    catalogPrimed = true;
    const pair = compatPair(sessionKey);
    const available =
      options.getHistoryModelOptions?.() ??
      (options.getAvailableModels?.() ?? []).map((value) => ({ value, label: value }));
    const availableValues = new Set(available.map((model) => model.value));
    const go = create("button", "pinkie-sbs__btn pinkie-sbs__go", SIDE_BY_SIDE_COPY.start);
    go.type = "button";
    go.disabled = !isValidModelPair(pair);
    const selectFor = (index: 0 | 1) => {
      const select = create("select", "pinkie-sbs-pick__select");
      select.setAttribute(
        "aria-label",
        index === 0 ? SIDE_BY_SIDE_COPY.leftModel : SIDE_BY_SIDE_COPY.rightModel,
      );
      const option = (value: string, label: string) => {
        const node = ownerDoc.createElement("option");
        node.value = value;
        node.textContent = label;
        return node;
      };
      select.append(
        option(
          "",
          index === 0 ? SIDE_BY_SIDE_COPY.leftPlaceholder : SIDE_BY_SIDE_COPY.rightPlaceholder,
        ),
      );
      // Preserve a current model absent from the picker, as the legacy chooser
      // does, without moving an existing catalog entry ahead of the human order.
      if (pair[index] && !availableValues.has(pair[index])) {
        select.append(option(pair[index], pair[index]));
      }
      for (const model of available) {
        select.append(option(model.value, model.label));
      }
      select.value = pair[index];
      select.addEventListener("change", () => {
        pair[index] = select.value;
        go.disabled = !isValidModelPair(pair);
      });
      return select;
    };
    row.append(selectFor(0), create("span", "pinkie-sbs-pick__vs", "vs"), selectFor(1));
    const cancel = create("button", "pinkie-sbs__btn", SIDE_BY_SIDE_COPY.cancel);
    cancel.type = "button";
    const activePicker = () =>
      !disposed &&
      !isLegacyActive() &&
      closeHistoryPicker === cleanup &&
      picker.isConnected &&
      pane.isConnected &&
      options.getSessionKey().trim() === sessionKey &&
      (pane.state?.sessionKey === undefined || pane.state.sessionKey.trim() === sessionKey) &&
      (!selectedAnchor || (selectedAnchor.isConnected && thread.contains(selectedAnchor)));
    const cleanup = () => {
      picker.remove();
      win?.removeEventListener("pinkie:session-selected", checkCurrent);
      if (closeHistoryPicker === cleanup) {
        closeHistoryPicker = null;
      }
    };
    const checkCurrent = () => {
      if (!activePicker()) {
        cleanup();
      }
    };
    closeHistoryPicker = cleanup;
    cancel.addEventListener("click", cleanup);
    picker.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        cleanup();
      }
    });
    go.addEventListener("click", () => {
      if (!activePicker() || !isValidModelPair(pair)) {
        cleanup();
        return;
      }
      // The compatibility bridge rechecks cross-pane concurrent starts.
      cleanup();
      void createSideBySideBridge().start({ ...opts, key: sessionKey, models: [pair[0], pair[1]] });
    });
    picker.append(create("p", "pinkie-sbs__lead", "选两个模型，对这一题各答一份"), row, go, cancel);
    if (anchor) {
      anchor.after(picker);
    } else {
      thread.append(picker);
    }
    win?.addEventListener("pinkie:session-selected", checkCurrent);
    return true;
  };

  const startComparison = async (
    opts: SideBySideStartOptions,
    preserveComposerArm = false,
  ): Promise<SideBySideStartResult> => {
    if (disposed) {
      return { ok: false, view: null };
    }
    const sessionKey = resolveKey(opts.key);
    if (!sessionKey) {
      return { ok: false, view: null, message: SIDE_BY_SIDE_COPY.noSession };
    }
    if (!supported) {
      return { ok: false, view: null, message: SIDE_BY_SIDE_UNSUPPORTED_MESSAGE };
    }
    const s = getOrCreateState(sessionKey);
    if (s.busy || isSideBySideActiveView(s.view)) {
      return { ok: false, view: s.view, message: SIDE_BY_SIDE_MESSAGES.WAIT };
    }
    if (options.isRunActive?.() === true) {
      return { ok: false, view: s.view, message: SIDE_BY_SIDE_MESSAGES.BUSY };
    }
    const candidatePair = opts.models ?? s.pick;
    if (!isValidModelPair(candidatePair)) {
      return { ok: false, view: s.view, message: SIDE_BY_SIDE_MESSAGES.PICK_TWO };
    }
    const pair: [string, string] = [String(candidatePair[0]), String(candidatePair[1])];
    const entryId = typeof opts.entryId === "string" ? opts.entryId.trim() : "";
    const text = typeof opts.text === "string" ? opts.text.trim() : "";
    if (!entryId && !text) {
      return { ok: false, view: s.view, message: SIDE_BY_SIDE_COPY.failureFallback };
    }

    const mode = opts.mode ?? options.getMode?.();
    closeHistoryPicker?.();
    const epoch = ++s.epoch;
    s.retainArmAfterComparison = preserveComposerArm && s.armed;
    if (!s.retainArmAfterComparison) {
      s.armed = false;
      s.armedAt = 0;
      s.pick = [pair[0], pair[1]];
    }
    s.busy = true;
    s.texts = { left: "", right: "" };
    s.fetched = {};
    s.question = sideBySideQuestionFor(entryId, text);
    s.anchorEntryId = entryId ? opts.nativeAnchorEntryId || "" : "";
    s.anchoredView = undefined;
    s.view = createStartingSideBySideView(pair);
    notify();

    const params = entryId
      ? { key: sessionKey, models: pair, entryId }
      : { key: sessionKey, models: pair, text };

    try {
      const response = await options.request("pinkie.chat.sideBySide", params);
      if (disposed || s.epoch !== epoch) {
        return { ok: false, view: s.view };
      }
      const ack =
        response && typeof response === "object" ? (response as Record<string, unknown>) : null;
      if (ack?.supported === false) {
        disableStart();
        throw new Error(SIDE_BY_SIDE_UNSUPPORTED_MESSAGE);
      }
      // Match the Product gateway's actual acceptance envelope. A bare view,
      // missing id, or ok:false response is not permission to discard a draft.
      if (
        ack?.ok !== true ||
        ack.active !== true ||
        typeof ack.id !== "string" ||
        !ack.id.trim() ||
        (ack.phase !== "running" && ack.phase !== "choosing")
      ) {
        throw new Error(
          typeof ack?.error === "string" && ack.error ? ack.error : "没有收到并排答受理确认",
        );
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
      if (isSideBySideMethodMissing(error)) {
        disableStart();
      }
      if (!disposed && s.epoch === epoch) {
        s.busy = false;
        s.retainArmAfterComparison = false;
        s.view = null;
        s.question = "";
        s.anchorEntryId = "";
        s.anchoredView = undefined;
        notify();
      }
      return { ok: false, view: null, message: sideBySideStartFailureMessage(error) };
    }
  };

  const refresh = async (key?: string): Promise<SideBySideView | null> => {
    if (disposed || statusUnsupported) {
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
      const response = await options.request("pinkie.chat.sideBySide.status", { key: sessionKey });
      if (
        disposed ||
        s.epoch !== epoch ||
        latestPollSeq.get(sessionKey) !== pollSeq ||
        s.view?.phase === "starting"
      ) {
        return s.view;
      }
      const status = response as { supported?: boolean; ok?: boolean; error?: string } | null;
      if (status?.supported === false) {
        disableStart();
      }
      if (status?.ok === false) {
        throw new Error(status.error || "没有成功，稍后再试");
      }
      s.checked = true;
      s.polledAt = now();
      const rawView = unwrapSideBySideView(response);
      if (status?.supported === false && !rawView?.phase && isSideBySideActiveView(s.view)) {
        return s.view;
      }
      const nextView = shouldKeepSideBySideView(rawView) ? rawView : null;
      s.view = nextView;
      if (!nextView) {
        s.texts = { left: "", right: "" };
        s.fetched = {};
        s.question = "";
        s.anchorEntryId = "";
        s.anchoredView = undefined;
      }
      notify();
      triggerMissingSideTextFetches(sessionKey, s, epoch);
      return s.view;
    } catch (error) {
      if (isSideBySideMethodMissing(error) && !disposed && s.epoch === epoch) {
        s.checked = true;
        s.polledAt = now();
        disableStart(true);
      }
      return s.view;
    }
  };

  const abort = async (key?: string, side?: SideBySideSide): Promise<boolean> => {
    if (disposed) {
      return false;
    }
    const sessionKey = resolveKey(key);
    if (!sessionKey) {
      return false;
    }
    const s = getOrCreateState(sessionKey);
    if (!supported && !isSideBySideActiveView(s.view)) {
      return false;
    }
    if (s.busy || s.view?.phase === "starting") {
      return false;
    }
    s.busy = true;
    notify();

    try {
      const params = side ? { key: sessionKey, side } : { key: sessionKey };
      const result = await options.request("pinkie.chat.sideBySide.abort", params);
      assertSideBySideActionAccepted(result);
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
        notifySideBySideFailure(sideBySideErrorMessage(error) || "没有成功，稍后再试");
      }
      return false;
    }
  };

  const adopt = (async (
    keyOrSide: string | undefined,
    maybeSide?: SideBySideSide,
  ): Promise<SideBySideAdoptResult> => {
    if (disposed) {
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
    if (!supported && !isSideBySideActiveView(s.view)) {
      return { ok: false };
    }
    if (s.busy || s.view?.phase === "starting") {
      return { ok: false };
    }
    s.busy = true;
    notify();

    try {
      const result = (await options.request("pinkie.chat.sideBySide.adopt", {
        key: sessionKey,
        side,
      })) as { modelSaved?: boolean; leaf?: unknown } | null | undefined;
      assertSideBySideActionAccepted(result);
      if (disposed) {
        return { ok: false };
      }
      const after = sideBySideStateAfterAdopt();
      s.epoch += 1;
      s.busy = false;
      if (!s.retainArmAfterComparison) {
        s.armed = false;
        s.armedAt = 0;
      }
      s.retainArmAfterComparison = false;
      s.view = after.view;
      s.texts = after.texts;
      s.fetched = {};
      s.question = "";
      s.anchorEntryId = "";
      s.anchoredView = undefined;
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
        notifySideBySideFailure(sideBySideErrorMessage(error) || "没有成功，稍后再试");
      }
      const message = sideBySideErrorMessage(error);
      return message ? { ok: false, error: message } : { ok: false };
    }
  }) as SideBySideController["adopt"];

  const discard = async (key?: string): Promise<boolean> => {
    if (disposed) {
      return false;
    }
    const sessionKey = resolveKey(key);
    if (!sessionKey) {
      return false;
    }
    const s = getOrCreateState(sessionKey);
    if (!supported && !shouldKeepSideBySideView(s.view)) {
      return false;
    }
    if (s.busy || s.view?.phase === "starting") {
      return false;
    }
    s.busy = true;
    notify();

    try {
      const result = await options.request("pinkie.chat.sideBySide.discard", { key: sessionKey });
      assertSideBySideActionAccepted(result);
      if (disposed) {
        return false;
      }
      const after = sideBySideStateAfterDiscard();
      s.epoch += 1;
      s.busy = false;
      if (!s.retainArmAfterComparison) {
        s.armed = false;
        s.armedAt = 0;
      }
      s.retainArmAfterComparison = false;
      s.view = after.view;
      s.texts = { left: "", right: "" };
      s.fetched = {};
      s.question = "";
      s.anchorEntryId = "";
      s.anchoredView = undefined;
      notify();
      return true;
    } catch (error) {
      supported = sideBySideSupportedAfterError(supported, error);
      if (!disposed) {
        s.busy = false;
        notify();
        notifySideBySideFailure(sideBySideErrorMessage(error) || "没有成功，稍后再试");
      }
      return false;
    }
  };

  /**
   * Dismisses a "lost" comparison view locally (mirrors the legacy
   * injection's inline dismiss button): no RPC, just clears the session's
   * view so the panel stops rendering it.
   */
  const dismissLost = (key?: string): boolean => {
    const sessionKey = resolveKey(key);
    if (!sessionKey) {
      return false;
    }
    const s = sessions.get(sessionKey);
    if (!s || s.view?.phase !== "lost") {
      return false;
    }
    s.view = null;
    notify();
    return true;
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
    const currentView = snapshotView(s);
    const comparing = isSideBySideActiveView(currentView);
    const isArmed = s?.armed === true;
    const running = options.isRunActive?.() === true;
    const pick: [string, string] = s ? [s.pick[0], s.pick[1]] : ["", ""];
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
      catalogPrimed,
      pick,
      pickValid: isValidModelPair(pick),
      view: currentView,
      texts: s ? { left: s.texts.left, right: s.texts.right } : { left: "", right: "" },
      fetched: s ? { ...s.fetched } : {},
      question: s?.question ?? "",
      toggleState: computeSideBySideToggleState({
        sessionKey,
        armed: isArmed,
        comparing,
        running,
        supported,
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

  // The legacy injection is a `<script defer>` that may run after this module
  // rendered once; it claims `window.Pinkie.sideBySide` synchronously, and every
  // deferred script has run by DOMContentLoaded. Re-notify then so the pane
  // re-renders and yields (see resolveNativeSideBySideSnapshot).
  let legacyAtStart = false;
  let stopReady: (() => void) | undefined;
  const handleDocumentReady = (): void => {
    if (disposed) {
      return;
    }
    if (isLegacyActive() !== legacyAtStart) {
      notify();
    }
  };

  const controller: SideBySideController = {
    start: () => {
      if (started || disposed) {
        return;
      }
      started = true;
      doc?.addEventListener("visibilitychange", handleVisibilityChange);
      if (doc && doc.readyState !== "complete") {
        legacyAtStart = isLegacyActive();
        stopReady = onSideBySideReady(doc, win, handleDocumentReady);
      }
      win?.addEventListener("pinkie:app-foreground", handleAppForeground);
      acquireSideBySideBridge(bridgeEntry);
      syncComparisonMarker(doc);
    },
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      closeHistoryPicker?.();
      doc?.removeEventListener("visibilitychange", handleVisibilityChange);
      stopReady?.();
      stopReady = undefined;
      win?.removeEventListener("pinkie:app-foreground", handleAppForeground);
      listeners.clear();
      releaseSideBySideBridge(bridgeEntry);
      syncComparisonMarker(doc);
    },
    arm,
    setPick,
    startComparison,
    refresh,
    abort,
    adopt,
    discard,
    dismissLost,
    handleGatewayEvent,
    active,
    armed,
    supported: isSupported,
    view,
    getSnapshot,
    decideSend,
    subscribe,
    isLegacyActive,
    compatPair,
    openHistoryPicker,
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

/** The registry stores pane controllers, never a foreign legacy/global bridge. */
export function hasNativeSideBySideComparison(key: string): boolean {
  if (!key) {
    return false;
  }
  return [...liveBridgeEntries].some(
    ({ controller }) => !controller.isLegacyActive() && controller.active(key),
  );
}

/**
 * Read comparison busy state from the pane's actual owner. A native pane
 * never consults the global compatibility bridge (which may select another
 * pane); a yielded pane reads only the retained legacy owner for its key.
 */
export function isSideBySidePaneBusy(
  controller: Pick<SideBySideController, "isLegacyActive" | "active"> | null | undefined,
  key: string,
): boolean {
  if (!key || !controller) {
    return false;
  }
  if (!controller.isLegacyActive()) {
    return controller.active(key) || hasNativeSideBySideComparison(key);
  }
  const legacy = bridgeGlobalScope().Pinkie?.sideBySide as
    | { active?: (key: string) => boolean }
    | undefined;
  try {
    return legacy?.active?.(key) === true;
  } catch {
    // Do not permit a transcript mutation when its owner cannot report status.
    return true;
  }
}

/**
 * Snapshot the chat pane may render natively, or null while a foreign legacy
 * `laolao-side-by-side.js` bridge owns `window.Pinkie.sideBySide`. Mirrors the
 * legacy injection's own first-owner rule (`if (ns.sideBySide) return;`) so
 * the native composer row / comparison panel yield instead of rendering a
 * second `.pinkie-sbs-*` tree the legacy poll loop would tear down.
 */
export function resolveNativeSideBySideSnapshot(
  controller: Pick<SideBySideController, "isLegacyActive" | "getSnapshot"> | null | undefined,
  key: string,
): SideBySideSnapshot | null {
  if (!controller || controller.isLegacyActive()) {
    return null;
  }
  return controller.getSnapshot(key);
}

/** Native composer sends are owned either by a comparison or by normal chat,
 * never both. The startup-home handoff must be registered synchronously with
 * its synthetic click, but the comparison starts only while that lease is valid.
 */
export function interceptSideBySideComposerSend(options: {
  controller: Pick<SideBySideController, "isLegacyActive" | "decideSend" | "startComparison">;
  key: string;
  text: string;
  getDraft: () => string;
  getAttachmentCount: () => number;
  input: HTMLTextAreaElement | null;
  button: HTMLButtonElement | null;
  isCurrent: () => boolean;
  clearDraft: () => void;
  notify: (message: string) => void;
  delegateNativeSend?: (button: HTMLButtonElement, prepare: NativeSendPrepareFn) => boolean;
}): boolean {
  const { controller, key, text, input } = options;
  if (controller.isLegacyActive()) {
    return false;
  }
  const decide = () =>
    controller.decideSend({ key, text, attachmentCount: options.getAttachmentCount() });
  const decision = decide();
  if (decision.action === "ignore") {
    return false;
  }
  const currentDraft = () =>
    options.isCurrent() &&
    options.getDraft() === text &&
    (!input || (input.isConnected && input.value === text));
  const start = () => {
    const watch = new AbortController();
    const invalidate = () => watch.abort();
    input?.addEventListener("input", invalidate, { signal: watch.signal });
    input?.ownerDocument.defaultView?.addEventListener("pinkie:session-selected", invalidate, {
      signal: watch.signal,
    });
    return controller
      .startComparison({ key, text: text.trim() })
      .then((result) => {
        if (result.ok) {
          if (!watch.signal.aborted && currentDraft() && options.getAttachmentCount() === 0) {
            options.clearDraft();
          }
        } else if (options.isCurrent() && result.message) {
          options.notify(result.message);
        }
        return result.ok;
      })
      .catch((error: unknown) => {
        if (options.isCurrent()) {
          options.notify(sideBySideStartFailureMessage(error));
        }
        return false;
      })
      .finally(() => watch.abort());
  };
  const prepare: NativeSendPrepareFn = (_replay, isCurrent, context) => {
    if (
      !isCurrent() ||
      !currentDraft() ||
      context.text !== text ||
      (input && context.input !== input)
    ) {
      return { status: "cancelled", reason: "会话已切换，原文已保留。" };
    }
    const latest = decide();
    if (latest.action !== "start") {
      return {
        status: "blocked",
        reason: latest.action === "toast" ? latest.message : "并排答暂时不可用，原文已保留。",
      };
    }
    return { status: "side-by-side", submission: start() };
  };
  if (options.button && options.delegateNativeSend?.(options.button, prepare)) {
    return true;
  }
  if (decision.action === "toast") {
    options.notify(decision.message);
    return true;
  }
  if (currentDraft()) {
    void start();
  }
  return true;
}
