// Pure rollups over the session tree: per-branch running counts and
// descendant pending-approval bubbles for the nested sidebar tree view.
// No DOM, no gateway access, no third-party brand names.

import type { SessionTreeNode } from "../../state/session-tree-store.js";

export interface SessionTreeBadgeCounts {
  readonly runningCount: number;
  readonly pendingDescendantCount: number;
}

/**
 * Aggregates, for every node in the tree, the number of running sessions in
 * its branch (itself plus all descendants) and the number of its
 * descendants (not counting itself) that have a pending approval/question.
 * A node's own pending state is surfaced separately by `badges.ts`
 * (`classifySessionRowBadge`); this module only rolls up what is hidden
 * inside nested descendants so a collapsed branch still signals attention.
 *
 * Defends against a malformed tree with a reference cycle (not expected
 * from `buildSessionTree`, but cheap to guard here): a node already on the
 * current recursion path contributes nothing further instead of recursing
 * forever.
 */
export function computeSessionTreeBadgeCounts(
  roots: readonly SessionTreeNode[],
  pendingSessionKeys: ReadonlySet<string>,
): ReadonlyMap<string, SessionTreeBadgeCounts> { 
  const out = new Map<string, SessionTreeBadgeCounts>();
  const visiting = new Set<string>();

  const visit = (node: SessionTreeNode): SessionTreeBadgeCounts => {
    const key = node.session.key;
    const cached = out.get(key);
    if (cached) {
      return cached;
    }
    if (visiting.has(key)) {
      return { runningCount: 0, pendingDescendantCount: 0 };
    }
    visiting.add(key);

    const running = node.session.hasActiveRun === true || (node.session.activeRunIds?.length ?? 0) > 0;
    let runningCount = running ? 1 : 0;
    let pendingDescendantCount = 0;
    for (const child of node.children) {
      const childCounts = visit(child);
      runningCount += childCounts.runningCount;
      pendingDescendantCount += childCounts.pendingDescendantCount;
      if (pendingSessionKeys.has(child.session.key)) {
        pendingDescendantCount += 1;
      }
    }

    visiting.delete(key);
    const counts: SessionTreeBadgeCounts = { runningCount, pendingDescendantCount };
    out.set(key, counts);
    return counts;
  };

  for (const root of roots) {
    visit(root);
  }
  return out;
}
