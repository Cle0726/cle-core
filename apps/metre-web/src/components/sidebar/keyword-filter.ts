// Pure projection: free-text keyword filter over flattened session tree nodes.
// No DOM, no gateway access, no third-party brand names.

import type { SessionTreeNode } from "../../state/session-tree-store.js";

/**
 * Normalizes a keyword query for matching: trims surrounding whitespace and
 * lower-cases (ASCII only; CJK text has no case to fold, so this is a no-op
 * for Chinese labels and only affects latin-script session titles).
 */
export function normalizeSidebarKeyword(raw: string): string {
  return raw.trim().toLowerCase();
}

export function sessionMatchesKeyword(node: SessionTreeNode, normalizedKeyword: string): boolean {
  if (normalizedKeyword.length === 0) {
    return true;
  }
  const label = (node.session.label ?? "").toLowerCase();
  const key = node.session.key.toLowerCase();
  return label.includes(normalizedKeyword) || key.includes(normalizedKeyword);
}

/**
 * Keeps a tree node when it matches the keyword OR any of its descendants
 * does (so a matching child keeps its ancestor chain visible, mirroring
 * `filterSessionTree`'s ancestor-preserving behavior in session-tree-store).
 */
export function filterSessionTreeByKeyword(
  roots: readonly SessionTreeNode[],
  rawKeyword: string,
): readonly SessionTreeNode[] {
  const normalized = normalizeSidebarKeyword(rawKeyword);
  if (normalized.length === 0) {
    return roots;
  }
  const visit = (node: SessionTreeNode): SessionTreeNode | null => {
    const children = node.children
      .map(visit)
      .filter((child): child is SessionTreeNode => child !== null);
    if (sessionMatchesKeyword(node, normalized) || children.length > 0) {
      return { ...node, children };
    }
    return null;
  };
  return roots.map(visit).filter((node): node is SessionTreeNode => node !== null);
}
