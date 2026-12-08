// K6-2: display rules for the session list.
//
// Ported from super-pinkie/ui/injections/laolao-session-list.js. The title
// heuristics themselves live in ./session-titles.ts (isBadTitle, isPersona…);
// this module is the thin display layer above them: which label a row shows,
// its running / waiting / error state, and the calendar grouping labels.
//
// Pure functions only — no DOM, no gateway, no globals. Kept behavior-compatible
// with the injection so both sides can be compared until the injection is removed.
import { isBadTitle, isPersona } from "./session-titles.ts";

/** Session rows passed in from the gateway, reduced to what the list reads. */
export type SessionDisplayRow = {
  key?: string;
  label?: string;
  sessionId?: string;
  status?: string;
  phase?: string;
  subagentRole?: string;
  lastMessagePreview?: string;
  parentSessionKey?: string;
  parentArchived?: boolean;
  updatedAt?: number;
  spawnedBy?: string;
  hasActiveRun?: boolean;
  hasActiveSubagentRun?: boolean;
  lineage?: { parentKey?: string; title?: string };
  meta?: { source?: string; internal?: boolean; hasMessages?: boolean; channelTitle?: string };
};

const INTERNAL_KEY = /:(?:unknown|structured-gap|failed-tool-result)$|:internal-session-effects:/i;

const asKey = (value: unknown): string => (typeof value === "string" ? value : "");

export const internalKey = (key: unknown): boolean => INTERNAL_KEY.test(asKey(key));

/** Runtime-only rows that never represent a conversation the user opened. */
export const internalRow = (row: SessionDisplayRow): boolean =>
  internalKey(row.key) || (!row.lineage?.parentKey && Boolean(row.meta?.internal));

/** True once the session has anything worth titling from. */
export const hasMessages = (row: SessionDisplayRow): boolean =>
  Boolean(row.lastMessagePreview || row.meta?.hasMessages);

/** A session spawned by another session (delegated work). */
export const isChildRow = (row: SessionDisplayRow): boolean =>
  Boolean(row.lineage?.parentKey || row.parentSessionKey || row.spawnedBy);

/** The label a session row shows in the list. */
export function sessionTitle(row: SessionDisplayRow): string {
  if (internalRow(row)) {
    return "后台记录";
  }
  const key = asKey(row.key);
  if (isPersona(key)) {
    return row.label && !isBadTitle(row.label)
      ? row.label
      : row.subagentRole === "orchestrator"
        ? "协调分身"
        : "分身";
  }
  if (row.meta?.source && ["user", "system"].includes(row.meta.source) && row.label) {
    return row.label;
  }
  if (row.lineage?.title && (!row.label || !hasMessages(row))) {
    return row.label || row.lineage.title;
  }
  // A dispatched child keeps its dispatch title until its first reply.
  if (!hasMessages(row)) {
    return isChildRow(row) && row.label && !isBadTitle(row.label, row.key, row.sessionId)
      ? row.label.trim()
      : "新会话";
  }
  const label = typeof row.label === "string" ? row.label.trim() : "";
  if (label && !isBadTitle(label, row.key, row.sessionId)) {
    return label;
  }
  return row.meta?.channelTitle || "新会话";
}

/** Running / waiting / error indicator for a row; empty when idle. */
export function sessionStatus(row: SessionDisplayRow): "running" | "waiting" | "error" | "" {
  if (
    row.hasActiveRun ||
    row.hasActiveSubagentRun ||
    (row.hasActiveRun === undefined && /^(?:running|queued)$/i.test(row.status || ""))
  ) {
    return "running";
  }
  if (row.phase === "waiting") {
    return "waiting";
  }
  if (row.phase === "error" || /^(?:error|failed|timeout)$/i.test(row.status || "")) {
    return "error";
  }
  return "";
}

/**
 * Whole calendar days between two instants. Local calendar days, not elapsed
 * 24-hour periods, because DST days have 23 or 25 hours. Invalid input is
 * treated as infinitely old so it lands in the oldest bucket.
 */
export function calendarAge(value: unknown, now: number = Date.now()): number {
  const date = new Date(value as string | number | Date);
  const today = new Date(now);
  if (!value || !Number.isFinite(date.getTime()) || !Number.isFinite(today.getTime())) {
    return Infinity;
  }
  const day = (d: Date): number => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.max(0, Math.floor((day(today) - day(date)) / 86_400_000));
}

/** Section heading a row belongs to. */
export function dateGroup(value: unknown, now: number = Date.now()): string {
  const age = calendarAge(value, now);
  return age === 0
    ? "今天"
    : age === 1
      ? "昨天"
      : age < 7
        ? "7 天内"
        : age < 30
          ? "30 天内"
          : "更早";
}

/** Right-hand timestamp text for a row. */
export function dateLabel(value: unknown, now: number = Date.now()): string {
  const age = calendarAge(value, now);
  if (!Number.isFinite(age)) {
    return "";
  }
  const date = new Date(value as string | number | Date);
  if (age === 0) {
    return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }
  if (age < 7) {
    return `周${"日一二三四五六"[date.getDay()]}`;
  }
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

/** Parent key for a delegated session, ignoring detached lineage. */
export function parentOf(row: SessionDisplayRow): string {
  const parent = row.lineage?.parentKey || row.parentSessionKey || row.spawnedBy || "";
  const ownAgent = asKey(row.key).split(":")[1];
  return parent && parent !== row.key && parent.split(":")[1] === ownAgent ? parent : "";
}

/** A session that is actively running or awaiting input. */
export const isLive = (row: SessionDisplayRow): boolean => {
  const state = sessionStatus(row);
  return state === "running" || state === "waiting";
};

export type SessionTreeNode = {
  session: SessionDisplayRow;
  children: SessionTreeNode[];
  workers: SessionDisplayRow[];
  parts: SessionDisplayRow[];
  activity?: number;
};

export type BuildTreeOptions = {
  archive?: boolean;
  currentKey?: string;
  query?: string;
  /** Dispatched children in other modes, keyed by parent session key. */
  parts?: Record<string, SessionDisplayRow[]>;
  /** Activity stamps frozen on first sight of a live row (see stampOf). */
  frozenStamps?: Map<string, number>;
};

/**
 * Sort rows newest-first and group delegated work under its parent.
 *
 * Ported from laolao-session-list.js buildTree(). Pure: the injection's
 * module-level frozenStamp map becomes an explicit caller-owned map.
 */
export function buildTree(
  rows: readonly SessionDisplayRow[],
  options: BuildTreeOptions = {},
): SessionTreeNode[] {
  const {
    archive = false,
    currentKey = "",
    query = "",
    parts = {},
    frozenStamps = new Map(),
  } = options;
  const stampOf = (row: SessionDisplayRow): number => {
    const key = asKey(row.key);
    if (!isLive(row)) {
      frozenStamps.delete(key);
      return row.updatedAt || 0;
    }
    if (!frozenStamps.has(key)) {
      frozenStamps.set(key, row.updatedAt || 0);
    }
    return frozenStamps.get(key)!;
  };
  const stamps = new Map(rows.map((row) => [row.key, archive ? row.updatedAt || 0 : stampOf(row)]));
  const stamp = (row: SessionDisplayRow): number =>
    archive ? row.updatedAt || 0 : (stamps.get(row.key) ?? stampOf(row));
  const sorted = [...rows].toSorted((a, b) => stamp(b) - stamp(a));
  const byKey = new Map(sorted.map((row) => [row.key, row]));
  const nodes = new Map<string, SessionTreeNode>();
  const search = query.trim().toLowerCase();
  const matches = (row: SessionDisplayRow): boolean =>
    sessionTitle(row).toLowerCase().includes(search);
  const partMatches = (part: SessionDisplayRow): boolean =>
    String(part.label || "")
      .toLowerCase()
      .includes(search);
  const visible = (row: SessionDisplayRow): boolean =>
    archive ||
    (!internalRow(row) &&
      !row.parentArchived &&
      (row.key === currentKey ||
        hasMessages(row) ||
        row.hasActiveRun ||
        Boolean(row.lineage) ||
        isChildRow(row)));
  const ordinary = sorted.filter((row) => !isPersona(asKey(row.key)) && visible(row));
  for (const row of ordinary) {
    nodes.set(asKey(row.key), { session: row, children: [], workers: [], parts: [] });
  }

  const roots: SessionTreeNode[] = [];
  function ordinaryParent(row: SessionDisplayRow): string {
    const seen = new Set([row.key]);
    let key = parentOf(row);
    while (key && !seen.has(key)) {
      seen.add(key);
      const parent = byKey.get(key);
      if (!parent) {
        return "";
      }
      if (!isPersona(key) && nodes.has(key)) {
        return key;
      }
      key = parentOf(parent);
    }
    return "";
  }
  for (const row of ordinary) {
    const node = nodes.get(asKey(row.key))!;
    const parentKey = ordinaryParent(row);
    const parent = nodes.get(parentKey);
    if (!parent || parentOf(parent.session) === row.key || internalRow(row)) {
      roots.push(node);
    } else {
      parent.children.push(node);
    }
  }
  for (const row of sorted) {
    if (!isPersona(asKey(row.key)) || internalRow(row)) {
      continue;
    }
    const parent = nodes.get(ordinaryParent(row));
    if (parent) {
      parent.workers.push(row);
    } else if (archive || !row.parentArchived || isLive(row)) {
      roots.push({ session: row, children: [], workers: [], parts: [] });
    }
  }
  // Flatten deep native chains under the first visible root.
  for (const root of roots) {
    const visited = new Set([asKey(root.session.key)]);
    const stack = [...root.children];
    const flat: SessionTreeNode[] = [];
    while (stack.length) {
      const child = stack.shift()!;
      if (visited.has(asKey(child.session.key))) {
        continue;
      }
      visited.add(asKey(child.session.key));
      flat.push(child);
      stack.push(...child.children);
      child.children = [];
    }
    root.children = flat;
  }
  for (const root of roots) {
    for (const node of [root, ...root.children]) {
      node.parts = (parts[asKey(node.session.key)] || []).slice();
    }
  }
  for (const root of roots) {
    const activities: number[] = [stamp(root.session)];
    for (const worker of root.workers) {
      activities.push(stamp(worker));
    }
    for (const part of root.parts) {
      activities.push(stamp(part));
    }
    for (const child of root.children) {
      activities.push(stamp(child.session));
      for (const worker of child.workers) {
        activities.push(stamp(worker));
      }
      for (const part of child.parts) {
        activities.push(stamp(part));
      }
    }
    root.activity = Math.max(...activities);
  }
  roots.sort((a, b) => (b.activity ?? 0) - (a.activity ?? 0));
  if (!search) {
    return roots;
  }
  for (const root of roots) {
    const rootMatches = matches(root.session);
    root.workers = root.workers.filter(matches);
    if (!rootMatches) {
      root.parts = root.parts.filter(partMatches);
    }
    root.children = root.children.filter((child) => {
      child.workers = child.workers.filter(matches);
      if (!rootMatches && !matches(child.session)) {
        child.parts = child.parts.filter(partMatches);
      }
      return (
        rootMatches || matches(child.session) || child.workers.length > 0 || child.parts.length > 0
      );
    });
  }
  return roots.filter(
    (root) =>
      matches(root.session) ||
      root.children.length > 0 ||
      root.workers.length > 0 ||
      root.parts.length > 0,
  );
}

/** Page of roots to render: first `limit`, plus the selected row and live rows. */
export function recentPage(
  roots: readonly SessionTreeNode[],
  limit: number,
  currentKey: string,
): SessionTreeNode[] {
  const visible = roots.slice(0, limit);
  const contains = (node: SessionTreeNode): boolean =>
    node.session.key === currentKey ||
    node.workers.some((worker) => worker.key === currentKey) ||
    node.parts.some((part) => part.key === currentKey) ||
    node.children.some(
      (child) =>
        child.session.key === currentKey ||
        child.workers.some((worker) => worker.key === currentKey) ||
        child.parts.some((part) => part.key === currentKey),
    );
  const selected = currentKey ? roots.find(contains) : undefined;
  if (selected && !visible.includes(selected)) {
    visible.push(selected);
  }
  for (const node of roots) {
    if (!visible.includes(node) && isLive(node.session)) {
      visible.push(node);
    }
  }
  return visible;
}

/**
 * Overlapping or out-of-range search-hit spans, clamped to the text length
 * and merged into sorted, non-overlapping ranges.
 *
 * Ported from laolao-session-list.js searchRanges() (lines 301-314).
 */
export function searchRanges(text: unknown, ranges: unknown): [number, number][] {
  const length = String(text || "").length;
  const valid: [number, number][] = (Array.isArray(ranges) ? ranges : [])
    .filter(
      (range): range is [number, number] =>
        Array.isArray(range) && Number.isInteger(range[0]) && Number.isInteger(range[1]),
    )
    .map(([start, end]): [number, number] => [Math.max(0, start), Math.min(length, end)])
    .filter(([start, end]) => end > start)
    .toSorted((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [start, end] of valid) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

/**
 * Next multi-select set after clicking `key` in a list ordered by `order`:
 * toggles `key` alone, or (when `range` is set) selects the contiguous span
 * between `anchor` and `key`, replacing the selection unless `additive`.
 *
 * Ported from laolao-session-list.js nextSelection() (lines 470-479).
 */
export function nextSelection(
  order: readonly string[],
  previous: readonly string[],
  anchor: string,
  key: string,
  range: boolean,
  additive: boolean,
): string[] {
  const picked = new Set(previous);
  const start = order.indexOf(anchor);
  const end = order.indexOf(key);
  if (range && start >= 0 && end >= 0) {
    if (!additive) {
      picked.clear();
    }
    for (const item of order.slice(Math.min(start, end), Math.max(start, end) + 1)) {
      picked.add(item);
    }
  } else if (picked.has(key)) {
    picked.delete(key);
  } else {
    picked.add(key);
  }
  return [...picked];
}
