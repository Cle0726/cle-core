import { describe, expect, it } from "vitest";
import { buildDiffFileTree, flattenDiffFileTree, summarizeDiffFiles } from "./diff-tree-store.ts";
import type { DiffFile } from "./diff-parser.ts";

function makeFile(partial: Partial<DiffFile>): DiffFile {
  return {
    oldPath: null,
    newPath: null,
    status: "modified",
    isBinary: false,
    additions: 0,
    deletions: 0,
    hunks: [],
    ...partial,
  };
}

describe("buildDiffFileTree", () => {
  it("groups files under shared directory segments", () => {
    const files = [
      makeFile({ newPath: "src/components/diff/diff-parser.ts", additions: 5, deletions: 1 }),
      makeFile({ newPath: "src/components/diff/diff-tree-store.ts", additions: 3, deletions: 0 }),
      makeFile({ newPath: "README.md", additions: 1, deletions: 0 }),
    ];
    const tree = buildDiffFileTree(files);
    // Top level: "src" directory node + "README.md" file node.
    expect(tree.map((n) => n.name).toSorted()).toEqual(["README.md", "src"]);
    const src = tree.find((n) => n.name === "src")!;
    expect(src.kind).toBe("directory");
    const components = src.children[0]!;
    expect(components.name).toBe("components");
    const diffDir = components.children[0]!;
    expect(diffDir.name).toBe("diff");
    expect(diffDir.children.map((n) => n.name).toSorted()).toEqual([
      "diff-parser.ts",
      "diff-tree-store.ts",
    ]);
  });

  it("uses the old path for a deleted file with no new path", () => {
    const files = [makeFile({ oldPath: "src/gone.ts", newPath: null, status: "deleted" })];
    const tree = buildDiffFileTree(files);
    expect(tree[0]!.name).toBe("src");
    expect(tree[0]!.children[0]!.name).toBe("gone.ts");
    expect(tree[0]!.children[0]!.file?.status).toBe("deleted");
  });

  it("sorts directories before files, both alphabetically", () => {
    const files = [
      makeFile({ newPath: "zeta.ts" }),
      makeFile({ newPath: "alpha/inner.ts" }),
      makeFile({ newPath: "beta.ts" }),
    ];
    const tree = buildDiffFileTree(files);
    expect(tree.map((n) => n.name)).toEqual(["alpha", "beta.ts", "zeta.ts"]);
  });

  it("skips files with neither an old nor a new path", () => {
    const files = [makeFile({ oldPath: null, newPath: null })];
    const tree = buildDiffFileTree(files);
    expect(tree).toEqual([]);
  });

  it("returns a file node with a stable key matching the path", () => {
    const files = [makeFile({ newPath: "a/b.ts" })];
    const tree = buildDiffFileTree(files);
    const fileNode = tree[0]!.children[0]!;
    expect(fileNode.key).toBe("a/b.ts");
    expect(fileNode.kind).toBe("file");
  });
});

describe("flattenDiffFileTree", () => {
  it("flattens into file nodes only, depth-first, directories expanded inline", () => {
    const files = [
      makeFile({ newPath: "src/a.ts" }),
      makeFile({ newPath: "src/b.ts" }),
      makeFile({ newPath: "top.ts" }),
    ];
    const tree = buildDiffFileTree(files);
    const flat = flattenDiffFileTree(tree);
    expect(flat.filter((n) => n.kind === "file").map((n) => n.key)).toEqual([
      "src/a.ts",
      "src/b.ts",
      "top.ts",
    ]);
  });
});

describe("summarizeDiffFiles", () => {
  it("totals additions and deletions across all files", () => {
    const files = [
      makeFile({ newPath: "a.ts", additions: 3, deletions: 1 }),
      makeFile({ newPath: "b.ts", additions: 0, deletions: 4 }),
    ];
    const summary = summarizeDiffFiles(files);
    expect(summary.totalAdditions).toBe(3);
    expect(summary.totalDeletions).toBe(5);
    expect(summary.fileCount).toBe(2);
  });

  it("counts files by status", () => {
    const files = [
      makeFile({ newPath: "a.ts", status: "added" }),
      makeFile({ oldPath: "b.ts", newPath: null, status: "deleted" }),
      makeFile({ newPath: "c.ts", status: "modified" }),
      makeFile({ oldPath: "d.ts", newPath: "e.ts", status: "renamed" }),
    ];
    const summary = summarizeDiffFiles(files);
    expect(summary.byStatus).toEqual({ added: 1, deleted: 1, modified: 1, renamed: 1 });
  });

  it("returns zeroed summary for an empty file list", () => {
    const summary = summarizeDiffFiles([]);
    expect(summary.totalAdditions).toBe(0);
    expect(summary.totalDeletions).toBe(0);
    expect(summary.fileCount).toBe(0);
    expect(summary.byStatus).toEqual({ added: 0, deleted: 0, modified: 0, renamed: 0 });
  });
});
