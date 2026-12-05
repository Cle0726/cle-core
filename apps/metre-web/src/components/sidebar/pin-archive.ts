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
 * carries its own pinned/archived state in `metaByKey`; children are never
 * independently grouped away from an active ancestor — callers should pass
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
  for (const node of nodes) {
    const meta = metaByKey.get(node.session.key);
    if (meta?.archived === true) {
      archived.push(node);
    } else if (meta?.pinned === true) {
      pinned.push(node);
    } else {
      active.push(node);
    }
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
