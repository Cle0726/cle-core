import { describe, expect, it } from "vitest";
import { buildDiffFileTree, flattenDiffFileTree, summarizeDiffFiles } from "./diff-tree-store.ts";
import { parseUnifiedDiff, type DiffFile } from "./diff-parser.ts";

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

describe("same-path text replacement", () => {
  const patch = `diff --git a/src/story.txt b/src/story.txt
deleted file mode 100644
--- a/src/story.txt
+++ /dev/null
@@ -1,2 +0,0 @@
-old title
-old body
diff --git a/src/story.txt b/src/story.txt
new file mode 100644
--- /dev/null
+++ b/src/story.txt
@@ -0,0 +1 @@
+new story
`;
  const { files } = parseUnifiedDiff(patch);
  const removed = files[0]!;
  const added = files[1]!;

  it.each([
    { order: "deletion first", entries: [removed, added] },
    { order: "addition first", entries: [added, removed] },
  ])("shows both original hunks under one selectable path ($order)", ({ entries }) => {
    const rows = flattenDiffFileTree(buildDiffFileTree(entries)).filter(
      (node) => node.kind === "file",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.key).toBe("src/story.txt");
    const file = rows[0]!.file!;
    expect(file).toMatchObject({
      oldPath: "src/story.txt",
      newPath: "src/story.txt",
      status: "modified",
      additions: 1,
      deletions: 2,
    });
    expect(file.hunks).toEqual([...removed.hunks, ...added.hunks]);
    expect(file.hunks.flatMap((hunk) => hunk.lines.map((line) => line.content))).toEqual([
      "old title",
      "old body",
      "new story",
    ]);
    expect(summarizeDiffFiles(entries)).toEqual({
      fileCount: 1,
      totalAdditions: 1,
      totalDeletions: 2,
      byStatus: { added: 0, deleted: 0, modified: 1, renamed: 0 },
    });
    expect(files).toEqual(parseUnifiedDiff(patch).files);
  });

  it("keeps distinct paths separate even when the leaf names match", () => {
    const entries = [removed, { ...added, newPath: "docs/story.txt" }];
    const rows = flattenDiffFileTree(buildDiffFileTree(entries)).filter(
      (node) => node.kind === "file",
    );
    expect(rows.map((node) => node.key)).toEqual(["docs/story.txt", "src/story.txt"]);
    expect(summarizeDiffFiles(entries).fileCount).toBe(2);
  });

  it.each([false, true])("preserves interleaved row order (other replacement: %s)", (withPair) => {
    // Exact paths differ, but the existing tree skips empty segments. The last
    // unpaired record in this visible slot must remain the same object.
    const middle = { ...added, newPath: "src//story.txt" };
    const last = { ...added, additions: 0, hunks: [] };
    const others = withPair
      ? [{ ...removed, oldPath: "docs/item.txt" }, { ...added, newPath: "docs/item.txt" }]
      : [];
    const entries = [removed, middle, ...others, last];
    const rows = flattenDiffFileTree(buildDiffFileTree(entries));
    expect(rows.find((node) => node.key === "src/story.txt")?.file).toBe(last);
    expect(summarizeDiffFiles(entries).fileCount).toBe(withPair ? 4 : 3);
  });

  it.each([
    { kind: "binary deletion", entries: [{ ...removed, isBinary: true }, added] },
    { kind: "binary addition", entries: [removed, { ...added, isBinary: true }] },
    { kind: "empty deletion", entries: [{ ...removed, deletions: 0, hunks: [] }, added] },
    { kind: "empty addition", entries: [removed, { ...added, additions: 0, hunks: [] }] },
    {
      kind: "header only",
      entries: [removed, { ...added, hunks: [{ ...added.hunks[0]!, lines: [] }] }],
    },
    { kind: "mixed lines", entries: [removed, { ...added, hunks: removed.hunks }] },
    { kind: "unexpected old path", entries: [removed, { ...added, oldPath: "src/other.txt" }] },
    { kind: "three records", entries: [removed, added, removed] },
    { kind: "two additions", entries: [added, added] },
  ])("does not infer a text replacement from $kind", ({ entries }) => {
    const row = flattenDiffFileTree(buildDiffFileTree(entries)).find((node) => node.kind === "file");
    expect(entries).toContain(row?.file);
    const summary = summarizeDiffFiles(entries);
    expect(summary.fileCount).toBe(entries.length);
    expect(summary.byStatus.modified).toBe(0);
  });
});
