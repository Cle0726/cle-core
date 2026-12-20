// Pure multi-tab state machine for the workbench side panel (K8-3 layer-4
// shell). Owns file-preview / terminal tab switching, closing, dirty-state
// protection, and an LRU-capped tab limit. No DOM, no gateway access, no
// third-party brand names -- the Lit view that renders this is left to a
// later slice (same logic-first pattern as the sidebar/search/telemetry
// modules before it).

export type WorkbenchTabKind = "file" | "terminal";

export interface WorkbenchTabInput {
  readonly id: string;
  readonly kind: WorkbenchTabKind;
  readonly label: string;
  readonly path?: string;
  readonly dirty?: boolean;
}

export interface WorkbenchTab {
  readonly id: string;
  readonly kind: WorkbenchTabKind;
  readonly label: string;
  readonly path: string | null;
  readonly dirty: boolean;
  readonly lastActivatedAt: number;
}

export interface WorkbenchTabsState {
  readonly tabs: readonly WorkbenchTab[];
  readonly activeTabId: string | null;
}

export interface CloseTabResult {
  readonly state: WorkbenchTabsState;
  readonly blockedByDirtyState: boolean;
}

const DEFAULT_MAX_TABS = 8;
const BACKSLASH = String.fromCharCode(92);

function isDriveLetterPrefix(segment: string): boolean {
  return segment.length >= 2 && segment[1] === ":" && /^[a-zA-Z]$/.test(segment[0] ?? "");
}

export function sanitizeWorkbenchPath(path: string | undefined | null): string | null {
  if (!path) {
    return null;
  }
  const trimmed = path.trim();
  if (trimmed.length === 0 || trimmed.indexOf(BACKSLASH) !== -1) {
    return null;
  }
  if (trimmed.charAt(0) === "/") {
    return null;
  }
  const segments = trimmed.split("/");
  if (segments.some((segment) => segment === "..")) {
    return null;
  }
  const normalized = segments.filter((segment) => segment.length > 0 && segment !== ".").join("/");
  return normalized && !isDriveLetterPrefix(normalized) ? normalized : null;
}

export function createEmptyWorkbenchTabsState(): WorkbenchTabsState {
  return { tabs: [], activeTabId: null };
}

export function openWorkbenchTab(
  state: WorkbenchTabsState,
  input: WorkbenchTabInput,
  now: number,
  maxTabs: number = DEFAULT_MAX_TABS,
): WorkbenchTabsState {
  const wantsPath = input.kind === "file" && typeof input.path === "string";
  const path = wantsPath ? sanitizeWorkbenchPath(input.path) : null;
  if (wantsPath && path === null) {
    return state;
  }
  const existing = state.tabs.find((tab) =>
    input.kind === "file" ? tab.kind === "file" && tab.path === path : tab.id === input.id,
  );
  if (existing) {
    const tabs = state.tabs.map((tab) =>
      tab.id === existing.id
        ? { ...tab, lastActivatedAt: now, dirty: input.dirty ?? tab.dirty }
        : tab,
    );
    return { tabs, activeTabId: existing.id };
  }
  const newTab: WorkbenchTab = {
    id: input.id,
    kind: input.kind,
    label: input.label,
    path,
    dirty: input.dirty ?? false,
    lastActivatedAt: now,
  };
  let tabs = [...state.tabs, newTab];
  if (tabs.length > maxTabs) {
    const evictable = tabs
      .filter((tab) => tab.id !== newTab.id && !tab.dirty)
      .toSorted((a, b) => a.lastActivatedAt - b.lastActivatedAt);
    // Dirty tabs can leave us more than one tab over budget after a save.
    const toEvict = new Set(evictable.slice(0, tabs.length - maxTabs));
    tabs = tabs.filter((tab) => !toEvict.has(tab));
  }
  return { tabs, activeTabId: newTab.id };
}

export function activateWorkbenchTab(
  state: WorkbenchTabsState,
  id: string,
  now: number,
): WorkbenchTabsState {
  const target = state.tabs.find((tab) => tab.id === id);
  if (!target) {
    return state;
  }
  return {
    tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, lastActivatedAt: now } : tab)),
    activeTabId: id,
  };
}

export function setWorkbenchTabDirty(
  state: WorkbenchTabsState,
  id: string,
  dirty: boolean,
): WorkbenchTabsState {
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, dirty } : tab)),
  };
}

export function closeWorkbenchTab(
  state: WorkbenchTabsState,
  id: string,
  force = false,
): CloseTabResult {
  const target = state.tabs.find((tab) => tab.id === id);
  if (!target) {
    return { state, blockedByDirtyState: false };
  }
  if (target.dirty && !force) {
    return { state, blockedByDirtyState: true };
  }
  const remaining = state.tabs.filter((tab) => tab.id !== id);
  let activeTabId = state.activeTabId;
  if (activeTabId === id) {
    const next = [...remaining].toSorted((a, b) => b.lastActivatedAt - a.lastActivatedAt)[0];
    activeTabId = next ? next.id : null;
  }
  return { state: { tabs: remaining, activeTabId }, blockedByDirtyState: false };
}
