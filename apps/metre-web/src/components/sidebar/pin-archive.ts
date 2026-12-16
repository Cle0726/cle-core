// Pure projection: pinned/archived grouping over flattened session tree nodes.
// No DOM, no gateway access, no third-party brand names.

import type { SessionTreeNode } from "../../state/session-tree-store.js";

export interface SidebarSessionMeta {
  readonly pinned?: boolean;
  readonly archived?: boolean;
}

export type SidebarGroupId = "pinned" | "active" | "archived";

export interface SidebarGroup {
  readonly id: SidebarGroupId;
  readonly nodes: readonly SessionTreeNode[];
}

/**
 * Groups flattened (already-filtered) nodes into pinned / active / archived
 * buckets, preserving each bucket's relative input order. A root session
 * carries its own pinned/archived state in `metaByKey`; unmarked descendants inherit the
 * nearest ancestor’s group — callers should pass
 * already-flattened, already-filtered nodes (post keyword/status filter) so
 * a child matching a filter still surfaces under its parent's bucket.
 *
 * Archived takes priority over pinned when a session is somehow marked both
 * (defensive: the gateway should not emit that combination).
 */
export function groupSidebarSessions(
  nodes: readonly SessionTreeNode[],
  metaByKey: ReadonlyMap<string, SidebarSessionMeta>,
): readonly SidebarGroup[] {
  const pinned: SessionTreeNode[] = [];
  const active: SessionTreeNode[] = [];
  const archived: SessionTreeNode[] = [];
  const byDepth: SessionTreeNode[][] = [];
  for (const node of nodes) {
    const meta = metaByKey.get(node.session.key);
    // Flattening is depth-first. Explicit per-session actions still take priority.
    byDepth.length = node.depth;
    const parentGroup = byDepth[node.depth - 1] ?? active;
    const group = meta?.archived ? archived : meta?.pinned ? pinned : parentGroup;
    group.push(node);
    byDepth.push(group);
  }
  const groups: SidebarGroup[] = [];
  if (pinned.length > 0) {
    groups.push({ id: "pinned", nodes: pinned });
  }
  groups.push({ id: "active", nodes: active });
  if (archived.length > 0) {
    groups.push({ id: "archived", nodes: archived });
  }
  return groups;
}
