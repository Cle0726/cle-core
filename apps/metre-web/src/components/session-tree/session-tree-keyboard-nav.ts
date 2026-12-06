// Pure index/tree math for the nested session tree's `ArrowUp/Down/Left/
// Right` keyboard navigation contract. No DOM, no gateway access.

import { flattenSessionTree, type SessionTreeNode } from "../../state/session-tree-store.js";

export type SessionTreeArrowKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

/**
 * Resolves one `ArrowUp/Down/Left/Right` key press to the session key that
 * should receive focus next, given the currently visible tree.
 *
 * - `ArrowDown` / `ArrowUp`: step to the next/previous node in depth-first
 *   pre-order (nested children and siblings form one flat visual list,
 *   matching "子会话在侧栏嵌套" — there is no collapsed state to skip).
 * - `ArrowRight`: move into the first child, or stay put at a leaf.
 * - `ArrowLeft`: move to the parent, or stay put at a root.
 *
 * Returns `null` only when the tree is empty. When `focusedKey` is not
 * found (stale focus after the session list changed), the first node is
 * returned so navigation recovers rather than getting stuck, mirroring
 * `stepSessionKey` in the sidebar's flat keyboard-nav module.
 */
export function stepSessionTreeFocus(
  roots: readonly SessionTreeNode[],
  focusedKey: string | null,
  key: SessionTreeArrowKey,
): string | null {
  const flat = flattenSessionTree(roots);
  if (flat.length === 0) {
    return null;
  }
  const currentIndex =
    focusedKey === null ? -1 : flat.findIndex((node) => node.session.key === focusedKey);
  if (currentIndex === -1) {
    return flat[0]!.session.key;
  }
  const current = flat[currentIndex]!;

  switch (key) {
    case "ArrowDown": {
      const next = flat[currentIndex + 1];
      return next ? next.session.key : current.session.key;
    }
    case "ArrowUp": {
      const previous = flat[currentIndex - 1];
      return previous ? previous.session.key : current.session.key;
    }
    case "ArrowRight": {
      const firstChild = current.children[0];
      return firstChild ? firstChild.session.key : current.session.key;
    }
    case "ArrowLeft": {
      const parent = findParent(roots, current.session.key);
      return parent ? parent.session.key : current.session.key;
    }
  }
}

/**
 * Finds the parent of the node with the given key, or `null` if that node
 * is a root (or the key does not exist in the tree). Guards against a
 * reference cycle with a `visited` set shared across the whole search.
 */
function findParent(roots: readonly SessionTreeNode[], key: string): SessionTreeNode | null {
  const visited = new Set<string>();

  const search = (
    node: SessionTreeNode,
    parent: SessionTreeNode | null,
  ): SessionTreeNode | null | undefined => {
    if (visited.has(node.session.key)) {
      return undefined;
    }
    visited.add(node.session.key);
    if (node.session.key === key) {
      return parent;
    }
    for (const child of node.children) {
      const found = search(child, node);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  };

  for (const root of roots) {
    const found = search(root, null);
    if (found !== undefined) {
      return found;
    }
  }
  return null;
}
