// K6 W3-3: native sidebar management using the same per-mode store as the
// legacy injection. No DOM ownership or gateway side effects in grouping.
import { dateGroup, internalRow, isLive } from "../session-list-tree.ts";
import type { SkinMode } from "../skin/skin-catalog.ts";
import { sidebarModeForSessionKey, type SidebarProjectState } from "./state.ts";

export type ManagedSessionRow = {
  key: string;
  updatedAt?: number | null;
  pinned?: boolean;
  archived?: boolean;
  spawnedBy?: string;
  parentSessionKey?: string;
  lineage?: { parentKey?: string; detached?: boolean };
  status?: string;
  phase?: string;
  hasActiveRun?: boolean;
  hasActiveSubagentRun?: boolean;
  agentId?: string;
};

const modeAgent: Record<SkinMode, string> = {
  chat: "main",
  project: "project",
  thinking: "thinking",
  learning: "learning",
  unrestricted: "unrestricted",
  metre: "metre",
};

const isTemporary = (key: string) => /:dashboard:temp-[0-9a-f-]{36}$/i.test(key);
const agentForKey = (key: string) => /^agent:([^:]+):/.exec(key)?.[1] ?? "";
const stamp = (row: ManagedSessionRow) => row.updatedAt ?? 0;

function parentKey(row: ManagedSessionRow): string {
  const parent = row.lineage?.detached
    ? ""
    : row.lineage?.parentKey || row.parentSessionKey || row.spawnedBy || "";
  return parent && parent !== row.key && agentForKey(parent) === agentForKey(row.key) ? parent : "";
}

function live(row: ManagedSessionRow): boolean {
  return isLive({ ...row, updatedAt: row.updatedAt ?? undefined });
}

function systemRow(row: ManagedSessionRow): boolean {
  return internalRow({ ...row, updatedAt: row.updatedAt ?? undefined });
}

export type ManagedSessionGroup<T> = {
  id: string;
  label: string;
  rows: T[];
  collapsed: boolean;
  folder?: string;
  dateBuckets?: { label: string; rows: T[] }[];
};

export interface ManagedGroupOptions {
  mode: SkinMode;
  archived?: boolean;
  currentKey?: string;
  now?: number;
}

export function managedSidebarGroups<T extends ManagedSessionRow>(
  rows: readonly T[],
  state: SidebarProjectState,
  options: ManagedGroupOptions,
): ManagedSessionGroup<T>[] {
  const { mode, archived = false, currentKey = "", now = Date.now() } = options;
  const byKey = new Map<string, T>();
  for (const row of rows) {
    if (
      sidebarModeForSessionKey(row.key) === mode &&
      Boolean(row.archived) === archived &&
      !systemRow(row) &&
      !isTemporary(row.key) &&
      !byKey.has(row.key)
    ) {
      byKey.set(row.key, row);
    }
  }
  // Keep each descendant grouped with its visible root. A malformed cycle
  // falls back to a standalone row; never recurse without a visited set.
  const rootKey = (row: T): string => {
    let root = row.key;
    const visited = new Set([root]);
    while (true) {
      const current = byKey.get(root);
      const parent = current && parentKey(current);
      if (!parent || !byKey.has(parent)) {
        return root;
      }
      if (visited.has(parent)) {
        return row.key;
      }
      visited.add(parent);
      root = parent;
    }
  };
  const trees = new Map<string, T[]>();
  for (const row of byKey.values()) {
    const root = rootKey(row);
    const tree = trees.get(root) ?? [];
    tree.push(row);
    trees.set(root, tree);
  }
  for (const [root, tree] of trees) {
    // Root then breadth-first parent-before-child; chronological order
    // within siblings. All data is non-mutating and deduplicated.
    const pending = tree.toSorted((a, b) => stamp(b) - stamp(a));
    const result: T[] = [];
    const emitted = new Set<string>();
    const emit = (row: T) => {
      result.push(row);
      emitted.add(row.key);
    };
    const first = byKey.get(root);
    if (first) {
      emit(first);
    }
    while (result.length < tree.length) {
      const next =
        pending.find((row) => !emitted.has(row.key) && emitted.has(parentKey(row))) ??
        pending.find((row) => !emitted.has(row.key));
      if (!next) {
        break;
      }
      emit(next);
    }
    trees.set(root, result);
  }
  const ordered = [...trees.values()].toSorted(
    (a, b) => Math.max(...b.map(stamp)) - Math.max(...a.map(stamp)),
  );
  const group = (
    id: string,
    label: string,
    groupRows: T[],
    folder?: string,
  ): ManagedSessionGroup<T> => ({
    id,
    label,
    rows: groupRows,
    collapsed: Boolean(state.collapsed[id]),
    ...(folder ? { folder } : {}),
  });
  if (archived) {
    return [group("__archive", "已归档", ordered.flat())];
  }
  const pins = new Set(state.pins);
  const pinned = ordered.filter((tree) => tree.some((row) => row.pinned || pins.has(row.key)));
  const assigned = new Set(pinned);
  const result: ManagedSessionGroup<T>[] = [];
  if (pinned.length) {
    result.push(group("__pins", "置顶", pinned.flat()));
  }
  for (const [name, keys] of Object.entries(state.projects)) {
    const members = new Set(keys);
    const project = ordered.filter(
      (tree) =>
        !assigned.has(tree) &&
        tree.some(
          (row) =>
            members.has(row.key) ||
            (row.lineage?.detached && members.has(row.lineage.parentKey ?? "")),
        ),
    );
    for (const tree of project) {
      assigned.add(tree);
    }
    result.push(group("proj:" + name, name, project.flat(), state.projectFolders[name]));
  }
  const recent = ordered.filter((tree) => !assigned.has(tree));
  const buckets = ["今天", "昨天", "7 天内", "30 天内", "更早"]
    .map((label) => ({
      label,
      rows: recent.filter((tree) => dateGroup(Math.max(...tree.map(stamp)), now) === label).flat(),
    }))
    .filter((bucket) => bucket.rows.length > 0);
  result.push({ ...group("__recent", "最近", recent.flat()), dateBuckets: buckets });
  // Temporary current session is rendered separately, never a managed group
  // member; retaining currentKey here documents the caller's scope.
  void currentKey;
  return result;
}

function cleanupRows(payload: unknown): ManagedSessionRow[] {
  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const rows = Array.isArray(payload)
    ? payload
    : (record.sessions ?? record.items ?? record.results);
  if (!Array.isArray(rows)) {
    throw new Error("Invalid sessions list response");
  }
  const unique = new Map<string, ManagedSessionRow>();
  for (const value of rows) {
    if (!value || typeof value !== "object") {
      continue;
    }
    const row = value as ManagedSessionRow;
    if (typeof row.key === "string" && row.key && !unique.has(row.key)) {
      unique.set(row.key, row);
    }
  }
  return [...unique.values()];
}

export interface CleanupOptions {
  mode: SkinMode;
  currentKey: string;
  state: SidebarProjectState;
  list: (params: { agentId: string; archived: false; limit: 1000 }) => Promise<unknown>;
  remove: (params: { key: string; agentId: string; deleteTranscript: true }) => Promise<unknown>;
  isCurrent: () => boolean;
  getState?: () => SidebarProjectState;
  getCurrentKey?: () => string;
  getDefaultKey?: () => string;
}

export function cleanupTargets(
  rows: readonly ManagedSessionRow[],
  mode: SkinMode,
  currentKey: string,
  state: SidebarProjectState,
  defaultKey = `agent:${modeAgent[mode]}:main`,
): ManagedSessionRow[] {
  const agent = modeAgent[mode];
  const keep = new Set([
    currentKey,
    defaultKey,
    ...state.pins,
    ...Object.values(state.projects).flat(),
  ]);
  const byKey = new Map(rows.map((row) => [row.key, row]));
  for (const row of rows) {
    if (row.pinned || live(row)) {
      keep.add(row.key);
    }
  }
  // Keep the live, pinned, project and current families intact.
  for (const key of keep) {
    const visited = new Set([key]);
    let parent = byKey.get(key) && parentKey(byKey.get(key)!);
    while (parent && !visited.has(parent)) {
      visited.add(parent);
      keep.add(parent);
      parent = byKey.get(parent) && parentKey(byKey.get(parent)!);
    }
  }
  const protectedTree = (row: ManagedSessionRow): boolean => {
    const visited = new Set<string>();
    let key = row.key;
    while (key && !visited.has(key)) {
      if (keep.has(key)) {
        return true;
      }
      visited.add(key);
      const current = byKey.get(key);
      key = current ? parentKey(current) : "";
    }
    return false;
  };
  return rows.filter(
    (row) =>
      sidebarModeForSessionKey(row.key) === mode &&
      agentForKey(row.key) === agent &&
      (!row.agentId || row.agentId === agent) &&
      !row.archived &&
      !row.key.includes(":subagent:") &&
      !systemRow(row) &&
      !isTemporary(row.key) &&
      !protectedTree(row),
  );
}

export async function cleanupSidebarSessions(options: CleanupOptions): Promise<{
  deleted: number;
  failed: number;
  skipped: number;
  stale: boolean;
}> {
  const result = { deleted: 0, failed: 0, skipped: 0, stale: false };
  if (!options.isCurrent()) {
    return { ...result, stale: true };
  }
  const agentId = modeAgent[options.mode];
  const initialRows = cleanupRows(await options.list({ agentId, archived: false, limit: 1000 }));
  const getTargets = (rows: readonly ManagedSessionRow[]) =>
    cleanupTargets(
      rows,
      options.mode,
      options.getCurrentKey?.() ?? options.currentKey,
      options.getState?.() ?? options.state,
      options.getDefaultKey?.(),
    );
  const targets = getTargets(initialRows);
  for (const row of targets) {
    if (!options.isCurrent()) {
      return { ...result, stale: true };
    }
    // Re-fetch immediately before every destructive request. The original
    // candidate list is only a ceiling; a new session can never enter it.
    // A failed or malformed refresh fails closed, rather than using stale data.
    const latestRows = cleanupRows(await options.list({ agentId, archived: false, limit: 1000 }));
    if (!options.isCurrent()) {
      return { ...result, stale: true };
    }
    if (!getTargets(latestRows).some((target) => target.key === row.key)) {
      result.skipped++;
      continue;
    }
    try {
      const reply = await options.remove({ key: row.key, agentId, deleteTranscript: true });
      if (
        reply === false ||
        (reply && typeof reply === "object" && "deleted" in reply && reply.deleted === false)
      ) {
        result.failed++;
      } else {
        result.deleted++;
      }
    } catch {
      result.failed++;
    }
  }
  return { ...result, stale: !options.isCurrent() };
}
