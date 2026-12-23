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
  return typeof row?.label === "string" && row.label ? row.label : key;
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
  type Node = { session: SessionRow; children: Node[]; depth: number };
  const nodes = new Map<string, Node>();
  for (const row of rows.filter(isSessionRow)) {
    // The wire guard guarantees only the key. Keep the row even if its label is invalid.
    const { label, ...rest } = row;
    const session = label === undefined || typeof label === "string" ? row : rest;
    const prior = nodes.get(session.key);
    if (prior && (prior.session.updatedAt ?? 0) > (session.updatedAt ?? 0)) {
      continue;
    }
    nodes.set(session.key, { session, children: [], depth: 0 });
  }
  const roots: Node[] = [];
  const linked = new Set<Node>();
  for (const start of nodes.values()) {
    if (linked.has(start)) {
      continue;
    }
    // Walk upward once per chain. Break only the edge that would close a loop.
    const path = new Set<Node>();
    let node = start;
    while (!linked.has(node)) {
      path.add(node);
      linked.add(node);
      const parentKey = inferParentKey(node.session);
      const parent = parentKey ? nodes.get(parentKey) : undefined;
      if (!parent || path.has(parent)) {
        roots.push(node);
        break;
      }
      parent.children.push(node);
      node = parent;
    }
  }
  const sort = (items: Node[], depth: number): void => {
    items.sort((a, b) => (b.session.updatedAt ?? 0) - (a.session.updatedAt ?? 0));
    for (const item of items) {
      item.depth = depth;
      sort(item.children, depth + 1);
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
  const running = row.hasActiveRun === true || (Array.isArray(row.activeRunIds) && row.activeRunIds.length > 0);
  switch (filter) {
    case "running":
      return running;
    case "waiting":
      return !running && row.label?.includes("等待") === true;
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
