// Pure projection: flat parsed diff files -> a directory/file tree for the
// left-hand file browser, plus small aggregate summaries for header chips.
// No DOM, no gateway access.

import type { DiffFile, DiffFileStatus } from "./diff-parser.ts";

export interface DiffTreeNode {
  readonly kind: "directory" | "file";
  readonly name: string;
  readonly key: string;
  readonly children: readonly DiffTreeNode[];
  readonly file: DiffFile | null;
}

interface MutableNode {
  kind: "directory" | "file";
  name: string;
  key: string;
  children: Map<string, MutableNode>;
  file: DiffFile | null;
}

function pathForFile(file: DiffFile): string | null {
  return file.newPath ?? file.oldPath ?? null;
}

/** Builds a directory/file tree from a flat list of parsed diff files. */
export function buildDiffFileTree(files: readonly DiffFile[]): readonly DiffTreeNode[] {
  const root: MutableNode = { kind: "directory", name: "", key: "", children: new Map(), file: null };

  for (const file of files) {
    const path = pathForFile(file);
    if (!path) {
      continue;
    }
    const segments = path.split("/").filter((s) => s.length > 0);
    let node = root;
    let keyPrefix = "";
    for (let i = 0; i < segments.length; i += 1) {
      const segment = segments[i]!;
      keyPrefix = keyPrefix ? `${keyPrefix}/${segment}` : segment;
      const isLeaf = i === segments.length - 1;
      // A diff can remove a file and add a directory at its old path, or the reverse.
      // Keep both rows even though their filesystem path is the same.
      const childKey = isLeaf ? `file:${segment}` : `directory:${segment}`;
      let child = node.children.get(childKey);
      if (!child) {
        child = {
          kind: isLeaf ? "file" : "directory",
          name: segment,
          key: keyPrefix,
          children: new Map(),
          file: null,
        };
        node.children.set(childKey, child);
      }
      if (isLeaf) {
        child.file = file;
      }
      node = child;
    }
  }

  return freeze(root).children;
}

function freeze(node: MutableNode): DiffTreeNode {
  const children = [...node.children.values()]
    .map(freeze)
    .toSorted((a, b) => {
      if (a.kind !== b.kind) {
        return a.kind === "directory" ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
  return {
    kind: node.kind,
    name: node.name,
    key: node.key,
    children,
    file: node.file,
  };
}

/** Depth-first flattening of the tree (directories inline, before their children). */
export function flattenDiffFileTree(nodes: readonly DiffTreeNode[]): readonly DiffTreeNode[] {
  const out: DiffTreeNode[] = [];
  const visit = (node: DiffTreeNode) => {
    out.push(node);
    for (const child of node.children) {
      visit(child);
    }
  };
  for (const node of nodes) {
    visit(node);
  }
  return out;
}

export interface DiffFilesSummary {
  readonly fileCount: number;
  readonly totalAdditions: number;
  readonly totalDeletions: number;
  readonly byStatus: Readonly<Record<DiffFileStatus, number>>;
}

/** Aggregate additions/deletions/status counts across all parsed files. */
export function summarizeDiffFiles(files: readonly DiffFile[]): DiffFilesSummary {
  const byStatus: Record<DiffFileStatus, number> = {
    added: 0,
    deleted: 0,
    modified: 0,
    renamed: 0,
  };
  let totalAdditions = 0;
  let totalDeletions = 0;
  for (const file of files) {
    totalAdditions += file.additions;
    totalDeletions += file.deletions;
    byStatus[file.status] += 1;
  }
  return {
    fileCount: files.length,
    totalAdditions,
    totalDeletions,
    byStatus,
  };
}
