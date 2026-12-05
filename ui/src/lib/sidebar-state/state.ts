// Control UI module for the K6-26 sidebar per-mode state. Migrated from
// laolao-sidebar.js section 1 ("状态与模式隔离"): each Pinkie mode owns its
// pins / project mapping / folder bindings / collapsed groups, and the legacy
// v1 payload is split once by the owning agent. All storage is injected — the
// module never touches `window`, `localStorage` or the DOM itself.
import type { SkinMode } from "../skin/skin-catalog.ts";

export const SIDEBAR_LEGACY_STORAGE_KEY = "laolao.sidebar.v1";
export const SIDEBAR_MIGRATION_KEY = "laolao.sidebar.v2.migrated";
export const SIDEBAR_ACTIVE_MODE_KEY = "laolao:active-mode";

export const SIDEBAR_MODES: readonly SkinMode[] = [
  "chat",
  "project",
  "thinking",
  "learning",
  "unrestricted",
  "metre",
];

const METRE_ROLE_CHILD_RE = /^agent:roles:pinkie-child:[^:\s]+$/;

const MODE_AGENT: Readonly<Record<SkinMode, string>> = {
  chat: "main",
  project: "project",
  thinking: "thinking",
  learning: "learning",
  unrestricted: "unrestricted",
  metre: "metre",
};

const AGENT_MODE: Readonly<Record<string, SkinMode>> = Object.fromEntries(
  Object.entries(MODE_AGENT).map(([mode, agent]) => [agent, mode as SkinMode]),
);

export interface SidebarProjectState {
  pins: string[];
  projects: Record<string, string[]>;
  projectFolders: Record<string, string>;
  collapsed: Record<string, unknown>;
}

export interface SidebarStateStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function emptySidebarState(): SidebarProjectState {
  return { pins: [], projects: {}, projectFolders: {}, collapsed: {} };
}

export function sidebarStateStorageKey(mode: SkinMode): string {
  return `laolao.sidebar.v2.${mode}`;
}

/** Resolves the mode owning a gateway session key, or null for unscoped keys. */
export function sidebarModeForSessionKey(key: unknown): SkinMode | null {
  const session = String(key ?? "");
  if (METRE_ROLE_CHILD_RE.test(session)) {
    return "metre";
  }
  return AGENT_MODE[session.match(/^agent:([^:]+):/)?.[1] ?? ""] ?? null;
}

export function normalizeSidebarState(value: unknown): SidebarProjectState {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const pins = Array.isArray(source.pins)
    ? source.pins.filter((key): key is string => typeof key === "string")
    : [];
  const projects: Record<string, string[]> = {};
  if (source.projects && typeof source.projects === "object") {
    for (const [name, keys] of Object.entries(source.projects)) {
      projects[name] = Array.isArray(keys)
        ? keys.filter((key): key is string => typeof key === "string")
        : [];
    }
  }
  const projectFolders: Record<string, string> = {};
  if (source.projectFolders && typeof source.projectFolders === "object") {
    for (const [name, path] of Object.entries(source.projectFolders)) {
      if (typeof path === "string" && path) {
        projectFolders[name] = path;
      }
    }
  }
  const collapsed: Record<string, unknown> =
    source.collapsed && typeof source.collapsed === "object"
      ? (source.collapsed as Record<string, unknown>)
      : {};
  return { pins, projects, projectFolders, collapsed };
}

export function readSidebarModeState(
  mode: SkinMode,
  storage: SidebarStateStorage,
): SidebarProjectState {
  try {
    const raw = storage.getItem(sidebarStateStorageKey(mode));
    return raw ? normalizeSidebarState(JSON.parse(raw)) : emptySidebarState();
  } catch {
    return emptySidebarState();
  }
}

export function writeSidebarModeState(
  mode: SkinMode,
  state: SidebarProjectState,
  storage: SidebarStateStorage,
): void {
  try {
    storage.setItem(sidebarStateStorageKey(mode), JSON.stringify(state));
  } catch {
    // Storage may be unavailable (private mode / quota); keep the in-memory state usable.
  }
}

/**
 * One-time migration of the legacy shared `laolao.sidebar.v1` payload: pins,
 * project keys and folder bindings are split by owning agent and merged into
 * the existing per-mode state. The flag is written only after every mode has
 * been saved, so a malformed payload leaves the migration pending for retry.
 */
export function migrateLegacySidebarState(
  storage: SidebarStateStorage,
  currentModeId: () => SkinMode,
): void {
  try {
    if (storage.getItem(SIDEBAR_MIGRATION_KEY) === "1") {
      return;
    }
    const byMode = Object.fromEntries(
      SIDEBAR_MODES.map((mode) => [mode, readSidebarModeState(mode, storage)]),
    ) as Record<SkinMode, SidebarProjectState>;
    const legacyRaw = storage.getItem(SIDEBAR_LEGACY_STORAGE_KEY);
    if (legacyRaw) {
      const legacy = normalizeSidebarState(JSON.parse(legacyRaw));
      const fallbackMode = currentModeId();
      for (const key of legacy.pins) {
        const mode = sidebarModeForSessionKey(key) ?? fallbackMode;
        if (!byMode[mode].pins.includes(key)) {
          byMode[mode].pins.push(key);
        }
      }
      for (const [name, keys] of Object.entries(legacy.projects)) {
        const buckets = new Map<SkinMode, string[]>();
        for (const key of keys) {
          const mode = sidebarModeForSessionKey(key) ?? fallbackMode;
          const bucket = buckets.get(mode) ?? [];
          bucket.push(key);
          buckets.set(mode, bucket);
        }
        if (buckets.size === 0) {
          buckets.set(fallbackMode, []);
        }
        for (const [mode, modeKeys] of buckets) {
          const existing = byMode[mode].projects[name] ?? [];
          byMode[mode].projects[name] = [...new Set([...existing, ...modeKeys])];
        }
        const folderOwner = sidebarModeForSessionKey(keys[0]) ?? fallbackMode;
        const folder = legacy.projectFolders[name];
        if (folder && !byMode[folderOwner].projectFolders[name]) {
          byMode[folderOwner].projectFolders[name] = folder;
        }
      }
      for (const mode of SIDEBAR_MODES) {
        byMode[mode].collapsed = { ...legacy.collapsed, ...byMode[mode].collapsed };
      }
    }
    for (const mode of SIDEBAR_MODES) {
      writeSidebarModeState(mode, byMode[mode], storage);
    }
    storage.setItem(SIDEBAR_MIGRATION_KEY, "1");
  } catch {
    // Leave migration pending; the next call retries from the untouched payload.
  }
}

export function projectOfSession(state: SidebarProjectState, key: string): string | null {
  for (const [name, keys] of Object.entries(state.projects)) {
    if (Array.isArray(keys) && keys.includes(key)) {
      return name;
    }
  }
  return null;
}
