// Pure projection: flat session rows -> parent/child tree with read-only filters.
// No DOM, no gateway access, no third-party brand names.

import type { SessionRow } from "../transport/rpc-types.js";
import { isSessionRow } from "../transport/rpc-types.js";

export type SessionFilter = "all" | "running" | "waiting" | "unread" | "error";

export interface SessionTreeNode {
  readonly session: SessionRow;
  readonly children: readonly SessionTreeNode[];
  readonly depth: number;
}

/**
 * Pure session-label lookup shared by the topbar title and the command
 * palette's session candidates: resolves `key`'s label from `sessions`,
 * falling back to the raw key itself when the matching row carries no (or
 * an empty) label, or when no row matches at all -- the key the caller
 * asked about is always a safe, non-empty string to show, never a crash.
 */
export function resolveSessionLabel(sessions: readonly SessionRow[], key: string): string {
  const row = sessions.find((session) => session.key === key);
  return row?.label || key;
}

export function inferParentKey(row: SessionRow): string | null {
  if (row.parentSessionKey && row.parentSessionKey !== row.key) {
    return row.parentSessionKey;
  }
  if (row.spawnedBy && row.spawnedBy !== row.key) {
    return row.spawnedBy;
  }
  const parts = row.key.split(":");
  const marker = parts.lastIndexOf("subagent");
  if (marker > 0) {
    return parts.slice(0, marker).join(":");
  }
  return null;
}

export function buildSessionTree(rows: readonly unknown[]): readonly SessionTreeNode[] {
  const sessions = rows.filter(isSessionRow);
  const nodes = new Map<string, SessionTreeNode>();
  for (const session of sessions) {
    nodes.set(session.key, { session, children: [], depth: 0 });
  }
  const roots: SessionTreeNode[] = [];
  for (const session of sessions) {
    const node = nodes.get(session.key);
    if (!node) {
      continue;
    }
    const parentKey = inferParentKey(session);
    const parent = parentKey ? nodes.get(parentKey) : undefined;
    if (parent && parent !== node) {
      (parent.children as SessionTreeNode[]).push(node);
    } else {
      roots.push(node);
    }
  }
  const sort = (items: SessionTreeNode[], depth: number): void => {
    items.sort((a, b) => (b.session.updatedAt ?? 0) - (a.session.updatedAt ?? 0));
    for (const item of items) {
      (item as { depth: number }).depth = depth;
      sort([...item.children] as SessionTreeNode[], depth + 1);
    }
  };
  sort(roots, 0);
  return roots;
}

export function filterSessionTree(
  roots: readonly SessionTreeNode[],
  filter: SessionFilter,
): readonly SessionTreeNode[] {
  if (filter === "all") {
    return roots;
  }
  const visit = (node: SessionTreeNode): SessionTreeNode | null => {
    const children = node.children
      .map(visit)
      .filter((child): child is SessionTreeNode => child !== null);
    if (matchesFilter(node.session, filter) || children.length > 0) {
      return { ...node, children };
    }
    return null;
  };
  return roots.map(visit).filter((node): node is SessionTreeNode => node !== null);
}

function matchesFilter(row: SessionRow, filter: Exclude<SessionFilter, "all">): boolean {
  switch (filter) {
    case "running":
      return row.hasActiveRun === true;
    case "waiting":
      return !row.hasActiveRun && row.label?.includes("等待") === true;
    case "unread":
      return row.label?.includes("未读") === true;
    case "error":
      return row.label?.includes("出错") === true;
  }
}

export function flattenSessionTree(roots: readonly SessionTreeNode[]): readonly SessionTreeNode[] {
  const out: SessionTreeNode[] = [];
  const visit = (node: SessionTreeNode) => {
    out.push(node);
    for (const child of node.children) {
      visit(child);
    }
  };
  for (const root of roots) {
    visit(root);
  }
  return out;
}
