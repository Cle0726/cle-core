// Local persistence bridge for K8-3 workspace preferences
// (apps/metre-web/src/state/workspace-prefs-bridge.ts only). No DOM, no
// gateway access, no third-party brand names.
//
// The host owns the real storage (localStorage, or an in-memory stub for
// SSR/tests) and injects it as a `StorageLike`; this module never touches
// `localStorage` or `window` directly. It centralizes read/write for every
// K8-3 frontend preference that persists locally:
//   - Metre settings (send-key preference, accessibility, and the "new
//     Metre" grayscale switch -- which MUST default to false even when the
//     persisted payload is corrupted or hand-edited).
//   - the board/panel drag width (`pk.metre.board.width`), clamped to
//     [MIN_BOARD_WIDTH, MAX_BOARD_WIDTH].
//   - the sidebar's collapsed/expanded state.
//   - the pinned-session id list.
//
// Every read is fail-safe: a missing key, malformed JSON, wrong-typed
// value, or a storage access failure (including `QuotaExceededError` on
// write) all fall back to the documented default and never throw.

import {
  DEFAULT_METRE_SETTINGS,
  type MetreSettingsState,
  parseMetreSettings,
  serializeMetreSettings,
} from "../components/settings/settings-store.ts";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const SETTINGS_STORAGE_KEY = "pk.metre.settings";
export const BOARD_WIDTH_STORAGE_KEY = "pk.metre.board.width";
export const SIDEBAR_COLLAPSED_STORAGE_KEY = "pk.metre.sidebar.collapsed";
export const PINNED_SESSIONS_STORAGE_KEY = "pk.metre.sidebar.pinned";

export const MIN_BOARD_WIDTH = 400;
export const MAX_BOARD_WIDTH = 900;

export const DEFAULT_SIDEBAR_COLLAPSED = false;
export const DEFAULT_PINNED_SESSION_IDS: readonly string[] = Object.freeze([]);

/** Clamps a board width into the persisted range [MIN_BOARD_WIDTH, MAX_BOARD_WIDTH]. */
export function clampBoardWidth(width: number): number {
  if (!Number.isFinite(width)) {
    return MIN_BOARD_WIDTH;
  }
  return Math.min(Math.max(Math.round(width), MIN_BOARD_WIDTH), MAX_BOARD_WIDTH);
}

function readRaw(storage: StorageLike, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(storage: StorageLike, key: string, value: string): void {
  try {
    storage.setItem(key, value);
  } catch {
    // Best-effort persistence only (quota exceeded, private mode, etc.) --
    // a failed write must never surface as an exception to the caller.
  }
}

// ---------------------------------------------------------------------------
// Metre settings
// ---------------------------------------------------------------------------

/**
 * Reads the persisted Metre settings. A missing key, malformed JSON, or a
 * malformed field (including a truthy-but-non-boolean `newMetreWebEnabled`)
 * all fall back to `DEFAULT_METRE_SETTINGS` field-by-field via
 * `parseMetreSettings` -- the grayscale switch's strict default-off
 * contract holds even through this bridge.
 */
export function readMetreSettings(storage: StorageLike): MetreSettingsState {
  const raw = readRaw(storage, SETTINGS_STORAGE_KEY);
  if (raw === null) {
    return DEFAULT_METRE_SETTINGS;
  }
  let candidate: unknown;
  try {
    candidate = JSON.parse(raw);
  } catch {
    return DEFAULT_METRE_SETTINGS;
  }
  return parseMetreSettings(candidate);
}

/** Persists Metre settings. Silently no-ops on a storage write failure. */
export function writeMetreSettings(storage: StorageLike, state: MetreSettingsState): void {
  writeRaw(storage, SETTINGS_STORAGE_KEY, serializeMetreSettings(state));
}

// ---------------------------------------------------------------------------
// Board/panel drag width
// ---------------------------------------------------------------------------

/**
 * Reads the persisted board width, clamped into range. Returns `null` when
 * nothing was saved yet (first open) or the persisted value is not a
 * finite number, so the caller can supply its own first-run default.
 */
export function readBoardWidth(storage: StorageLike): number | null {
  const raw = readRaw(storage, BOARD_WIDTH_STORAGE_KEY);
  if (raw === null) {
    return null;
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) {
    return null;
  }
  return clampBoardWidth(value);
}

/** Persists the board width, clamped to range. Silently no-ops on a storage write failure. */
export function writeBoardWidth(storage: StorageLike, width: number): void {
  writeRaw(storage, BOARD_WIDTH_STORAGE_KEY, String(clampBoardWidth(width)));
}

// ---------------------------------------------------------------------------
// Sidebar collapsed state
// ---------------------------------------------------------------------------

/** Reads the sidebar's collapsed state. Falls back to expanded (`false`) on any failure. */
export function readSidebarCollapsed(storage: StorageLike): boolean {
  const raw = readRaw(storage, SIDEBAR_COLLAPSED_STORAGE_KEY);
  if (raw === "true") {
    return true;
  }
  if (raw === "false") {
    return false;
  }
  return DEFAULT_SIDEBAR_COLLAPSED;
}

/** Persists the sidebar's collapsed state. Silently no-ops on a storage write failure. */
export function writeSidebarCollapsed(storage: StorageLike, collapsed: boolean): void {
  writeRaw(storage, SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? "true" : "false");
}

// ---------------------------------------------------------------------------
// Pinned session id list
// ---------------------------------------------------------------------------

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/**
 * Reads the persisted pinned-session id list. Malformed JSON, a non-array
 * value, or an array containing a non-string element all fall back to the
 * empty list rather than partially trusting the payload.
 */
export function readPinnedSessionIds(storage: StorageLike): readonly string[] {
  const raw = readRaw(storage, PINNED_SESSIONS_STORAGE_KEY);
  if (raw === null) {
    return DEFAULT_PINNED_SESSION_IDS;
  }
  let candidate: unknown;
  try {
    candidate = JSON.parse(raw);
  } catch {
    return DEFAULT_PINNED_SESSION_IDS;
  }
  return isStringArray(candidate) ? Object.freeze([...candidate]) : DEFAULT_PINNED_SESSION_IDS;
}

/** Persists the pinned-session id list. Silently no-ops on a storage write failure. */
export function writePinnedSessionIds(storage: StorageLike, ids: readonly string[]): void {
  writeRaw(storage, PINNED_SESSIONS_STORAGE_KEY, JSON.stringify(ids));
}

// ---------------------------------------------------------------------------
// Test/SSR helper
// ---------------------------------------------------------------------------

/** An in-memory `StorageLike` for tests and SSR/guest contexts without a real store. */
export function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => (map.has(key) ? (map.get(key) ?? null) : null),
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}
