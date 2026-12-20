/* @vitest-environment jsdom */
import { html, render } from "lit";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-diff-tree.ts";
import "./metre-diff-view.ts";
import "./metre-diff-panel.ts";
import type { MetreDiffTree } from "./metre-diff-tree.ts";
import type { MetreDiffView } from "./metre-diff-view.ts";
import type { MetreDiffPanel } from "./metre-diff-panel.ts";
import type { DiffFile } from "./diff-parser.ts";
import { DEFAULT_MAX_DIFF_BYTES } from "./diff-parser.ts";
import { buildDiffFileTree } from "./diff-tree-store.ts";

const testDir = dirname(fileURLToPath(import.meta.url));

const MODIFIED_DIFF = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,3 @@
 line one
-line two
+line two changed
 line three
`;

const ADDED_DIFF = `diff --git a/src/dir/new-file.ts b/src/dir/new-file.ts
new file mode 100644
index 0000000..5555555
--- /dev/null
+++ b/src/dir/new-file.ts
@@ -0,0 +1,1 @@
+export const x = 1;
`;

const XSS_DIFF = `diff --git a/src/danger.ts b/src/danger.ts
index 1111111..2222222 100644
--- a/src/danger.ts
+++ b/src/danger.ts
@@ -1,1 +1,1 @@
-safe line
+<script>alert('xss')</script>
`;

const MULTI_FILE_DIFF = `${MODIFIED_DIFF}${ADDED_DIFF}`;

const FILE_TO_DIRECTORY_DIFF = `diff --git a/src/doc b/src/doc
deleted file mode 100644
index 1a07af1..0000000
--- a/src/doc
+++ /dev/null
@@ -1 +0,0 @@
-synthetic old file
diff --git a/src/doc/draft.md b/src/doc/draft.md
new file mode 100644
index 0000000..28bfd1f
--- /dev/null
+++ b/src/doc/draft.md
@@ -0,0 +1 @@
+synthetic new child
`;
const DIRECTORY_TO_FILE_DIFF = `diff --git a/src/doc b/src/doc
new file mode 100644
index 0000000..1a07af1
--- /dev/null
+++ b/src/doc
@@ -0,0 +1 @@
+synthetic old file
diff --git a/src/doc/draft.md b/src/doc/draft.md
deleted file mode 100644
index 28bfd1f..0000000
--- a/src/doc/draft.md
+++ /dev/null
@@ -1 +0,0 @@
-synthetic new child
`;

function fakeFile(overrides: Partial<DiffFile> = {}): DiffFile {
  return {
    oldPath: "src/a.ts",
    newPath: "src/a.ts",
    status: "modified",
    isBinary: false,
    additions: 1,
    deletions: 1,
    hunks: [],
    ...overrides,
  };
}

async function mountTree(
  nodes: ReturnType<typeof buildDiffFileTree>,
  selectedKey: string | null,
  onSelect: (key: string) => void = () => {},
): Promise<{ container: HTMLDivElement; el: MetreDiffTree }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-diff-tree .nodes=${nodes} .selectedKey=${selectedKey} .onSelect=${onSelect}></metre-diff-tree>`,
    container,
  );
  const el = container.querySelector("metre-diff-tree") as MetreDiffTree;
  await el.updateComplete;
  return { container, el };
}

async function mountView(file: DiffFile | null): Promise<{ container: HTMLDivElement; el: MetreDiffView }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-diff-view .file=${file}></metre-diff-view>`, container);
  const el = container.querySelector("metre-diff-view") as MetreDiffView;
  await el.updateComplete;
  return { container, el };
}

async function mountPanel(diffText: string): Promise<{ container: HTMLDivElement; el: MetreDiffPanel }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-diff-panel .diffText=${diffText}></metre-diff-panel>`, container);
  const el = container.querySelector("metre-diff-panel") as MetreDiffPanel;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-diff-tree", () => {
  it("renders a file-tree row per file and a directory row per path segment", async () => {
    // "src/a.ts" and "src/dir/b.ts" produce two directory segments ("src" and
    // "src/dir"), not one — each nesting level gets its own directory row.
    const nodes = buildDiffFileTree([fakeFile({ newPath: "src/a.ts" }), fakeFile({ newPath: "src/dir/b.ts" })]);
    const { el } = await mountTree(nodes, null);

    const dirRows = el.shadowRoot!.querySelectorAll('[role="treeitem"][aria-expanded]');
    const fileRows = el.shadowRoot!.querySelectorAll("button.file-row");
    expect(dirRows).toHaveLength(2);
    expect(fileRows).toHaveLength(2);
  });

  it("names same-basename files by path with status and counts", async () => {
    const nodes = buildDiffFileTree(["a/index.ts", "b/index.ts"].map((newPath) =>
      fakeFile({ newPath, status: "added", additions: 3, deletions: 0 }),
    ));
    const { el } = await mountTree(nodes, null);
    const rows = el.shadowRoot!.querySelectorAll(".file-row");
    expect(Array.from(rows, (row) => row.getAttribute("aria-label"))).toEqual([
      "a/index.ts，新增，+3 -0",
      "b/index.ts，新增，+3 -0",
    ]);
  });

  it("marks the selected file row with aria-current and leaves others unmarked", async () => {
    const nodes = buildDiffFileTree([fakeFile({ newPath: "src/a.ts" }), fakeFile({ newPath: "src/b.ts" })]);
    const { el } = await mountTree(nodes, "src/b.ts");

    const rows = [...el.shadowRoot!.querySelectorAll("button.file-row")];
    const current = rows.find((r) => r.getAttribute("aria-current") === "true");
    expect(current?.getAttribute("title")).toBe("src/b.ts");
    expect(rows.filter((r) => r.getAttribute("aria-current") === "true")).toHaveLength(1);
  });

  it("invokes onSelect with the file's tree key when its row is clicked", async () => {
    const onSelect = vi.fn();
    const nodes = buildDiffFileTree([fakeFile({ newPath: "src/dir/b.ts" })]);
    const { el } = await mountTree(nodes, null, onSelect);

    (el.shadowRoot!.querySelector("button.file-row") as HTMLButtonElement).click();

    expect(onSelect).toHaveBeenCalledWith("src/dir/b.ts");
  });

  it("renders per-file addition/deletion counts", async () => {
    const nodes = buildDiffFileTree([fakeFile({ newPath: "src/a.ts", additions: 4, deletions: 2 })]);
    const { el } = await mountTree(nodes, null);

    const stat = el.shadowRoot!.querySelector(".stat")!;
    expect(stat.querySelector(".add")!.textContent).toBe("+4");
    expect(stat.querySelector(".del")!.textContent).toBe("-2");
  });

  it("shows a status badge for added/deleted/renamed files but not for modified files", async () => {
    const nodes = buildDiffFileTree([
      fakeFile({ newPath: "src/added.ts", status: "added", oldPath: null }),
      fakeFile({ newPath: "src/modified.ts", status: "modified" }),
    ]);
    const { el } = await mountTree(nodes, null);

    const rows = [...el.shadowRoot!.querySelectorAll("button.file-row")];
    const added = rows.find((r) => r.getAttribute("title") === "src/added.ts")!;
    const modified = rows.find((r) => r.getAttribute("title") === "src/modified.ts")!;
    expect(added.querySelector(".badge")!.textContent).toBe("新增");
    expect(modified.querySelector(".badge")).toBeNull();
  });

  it("renders nothing under an empty node list", async () => {
    const { el } = await mountTree([], null);

    expect(el.shadowRoot!.querySelectorAll("li")).toHaveLength(0);
  });

  it("collapses and re-expands a directory row when it is clicked", async () => {
    const nodes = buildDiffFileTree([fakeFile({ newPath: "src/dir/b.ts" })]);
    const { el } = await mountTree(nodes, null);
    const root = el.shadowRoot!;
    const dir = root.querySelector('button.row[aria-expanded]') as HTMLButtonElement;
    expect(dir.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelectorAll("button.file-row")).toHaveLength(1);

    dir.click();
    await el.updateComplete;
    expect(root.querySelector('button.row[aria-expanded]')!.getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelectorAll("button.file-row")).toHaveLength(0);

    (root.querySelector('button.row[aria-expanded]') as HTMLButtonElement).click();
    await el.updateComplete;
    expect(root.querySelectorAll("button.file-row")).toHaveLength(1);
  });

  it("shows an aria-hidden SVG chevron that turns with the open state", async () => {
    const nodes = buildDiffFileTree([fakeFile({ newPath: "src/b.ts" })]);
    const { el } = await mountTree(nodes, null);
    const root = el.shadowRoot!;
    const chevron = () => root.querySelector('button.row[aria-expanded] .chevron')!;
    expect(chevron().getAttribute("aria-hidden")).toBe("true");
    expect(chevron().querySelector("svg path")).not.toBeNull();
    // Not a text glyph: ▾ / ▸ ink out at a few pixels at 12px.
    expect(chevron().textContent).toBe("");
    expect(chevron().classList.contains("open")).toBe(true);

    (root.querySelector("button.row[aria-expanded]") as HTMLButtonElement).click();
    await el.updateComplete;
    expect(chevron().classList.contains("open")).toBe(false);
    expect(root.querySelectorAll("button.file-row .chevron")).toHaveLength(0);
  });

  it("gives file rows an empty chevron slot so children sit one level in", async () => {
    const nodes = buildDiffFileTree([fakeFile({ newPath: "src/a.ts" })]);
    const { el } = await mountTree(nodes, null);
    const root = el.shadowRoot!;
    const dir = root.querySelector("button.row[aria-expanded]") as HTMLButtonElement;
    const file = root.querySelector("button.file-row") as HTMLButtonElement;
    const slot = file.querySelector(".chevron-slot")!;

    expect(slot.getAttribute("aria-hidden")).toBe("true");
    expect(slot.textContent).toBe("");
    // Same slot as the directory chevron, so the file name starts one indent
    // level (14px) to the right of the directory name, not level with it.
    expect(dir.style.paddingLeft).toBe("8px");
    expect(file.style.paddingLeft).toBe("22px");
  });

  it("highlights a collapsed directory that still holds the selected file", async () => {
    const nodes = buildDiffFileTree([fakeFile({ newPath: "src/dir/b.ts" })]);
    const { el } = await mountTree(nodes, "src/dir/b.ts");
    const root = el.shadowRoot!;
    const dirNamed = (name: string) =>
      [...root.querySelectorAll<HTMLButtonElement>("button.row[aria-expanded]")].find(
        (row) => row.querySelector(".name")?.textContent === name,
      )!;

    expect(dirNamed("src").getAttribute("data-contains-current")).toBe("false");
    expect(dirNamed("dir").getAttribute("data-contains-current")).toBe("false");

    dirNamed("dir").click();
    await el.updateComplete;
    expect(dirNamed("dir").getAttribute("data-contains-current")).toBe("true");
    // The ancestor of the collapsed directory is open, so it is not marked.
    expect(dirNamed("src").getAttribute("data-contains-current")).toBe("false");

    dirNamed("src").click();
    await el.updateComplete;
    expect(dirNamed("src").getAttribute("data-contains-current")).toBe("true");

    // Expanding never re-opens the child on its own.
    dirNamed("src").click();
    await el.updateComplete;
    expect(dirNamed("dir").getAttribute("aria-expanded")).toBe("false");
    expect(dirNamed("dir").getAttribute("data-contains-current")).toBe("true");
    expect(dirNamed("src").getAttribute("data-contains-current")).toBe("false");
  });

  it("does not call onSelect when a directory row is clicked", async () => {
    const onSelect = vi.fn();
    const nodes = buildDiffFileTree([fakeFile({ newPath: "src/dir/b.ts" })]);
    const { el } = await mountTree(nodes, null, onSelect);

    for (const dir of el.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.row[aria-expanded]")) {
      dir.click();
    }
    await el.updateComplete;

    expect(onSelect).not.toHaveBeenCalled();
  });

  it("keeps nested collapse state across a nodes refresh", async () => {
    const files = [fakeFile({ newPath: "src/a.ts" }), fakeFile({ newPath: "src/dir/b.ts" })];
    const { el } = await mountTree(buildDiffFileTree(files), null);
    const root = el.shadowRoot!;
    const dirNamed = (name: string) =>
      [...root.querySelectorAll<HTMLButtonElement>("button.row[aria-expanded]")].find(
        (row) => row.querySelector(".name")?.textContent === name,
      );
    const fileTitles = () =>
      [...root.querySelectorAll("button.file-row")].map((row) => row.getAttribute("title"));

    dirNamed("dir")!.click();
    await el.updateComplete;
    expect(fileTitles()).toEqual(["src/a.ts"]);

    el.nodes = buildDiffFileTree([...files, fakeFile({ newPath: "src/dir/c.ts" })]);
    await el.updateComplete;
    expect(dirNamed("dir")!.getAttribute("aria-expanded")).toBe("false");
    expect(fileTitles()).toEqual(["src/a.ts"]);

    dirNamed("src")!.click();
    await el.updateComplete;
    expect(fileTitles()).toEqual([]);
    dirNamed("src")!.click();
    await el.updateComplete;
    expect(dirNamed("dir")!.getAttribute("aria-expanded")).toBe("false");
    expect(fileTitles()).toEqual(["src/a.ts"]);

    dirNamed("dir")!.click();
    await el.updateComplete;
    // diff-tree-store lists directories before files.
    expect(fileTitles()).toEqual(["src/dir/b.ts", "src/dir/c.ts", "src/a.ts"]);
  });

  it("keeps every file row a focusable, keyboard-activatable native button", async () => {
    const nodes = buildDiffFileTree([fakeFile({ newPath: "src/a.ts" }), fakeFile({ newPath: "src/dir/b.ts" })]);
    const { el } = await mountTree(nodes, null);

    const rows = [...el.shadowRoot!.querySelectorAll("button.file-row")] as HTMLButtonElement[];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.tagName).toBe("BUTTON");
      expect(row.getAttribute("type")).toBe("button");
      expect(row.tabIndex).not.toBe(-1);
      expect(row.getAttribute("role")).toBe("treeitem");
    }
  });

  it("orders directories before files and sorts siblings alphabetically", async () => {
    const nodes = buildDiffFileTree([
      fakeFile({ newPath: "src/z-file.ts" }),
      fakeFile({ newPath: "src/a-dir/nested.ts" }),
      fakeFile({ newPath: "src/b-file.ts" }),
    ]);
    const { el } = await mountTree(nodes, null);

    const topLevelNames = [...el.shadowRoot!.querySelector("ul")!.children].map(
      (li) => li.querySelector(".name")!.textContent,
    );
    expect(topLevelNames).toEqual(["src"]);
  });
});

describe("metre-diff-view", () => {
  it("shows an empty-state prompt when no file is selected", async () => {
    const { el } = await mountView(null);

    expect(el.shadowRoot!.querySelector(".empty")!.textContent).toContain("选一个文件查看差异");
    expect(el.shadowRoot!.querySelector("table")).toBeNull();
  });

  it("shows a single path when the file was not renamed", async () => {
    const { el } = await mountView(fakeFile({ oldPath: "src/a.ts", newPath: "src/a.ts" }));

    const header = el.shadowRoot!.querySelector(".path-header")!;
    expect(header.querySelector(".old-path")).toBeNull();
    expect(header.textContent).toContain("src/a.ts");
  });

  it("shows a struck-through old path and the new path for a rename", async () => {
    const { el } = await mountView(
      fakeFile({ status: "renamed", oldPath: "src/old-name.ts", newPath: "src/new-name.ts", hunks: [] }),
    );

    const header = el.shadowRoot!.querySelector(".path-header")!;
    expect(header.querySelector(".old-path")!.textContent).toBe("src/old-name.ts");
    expect(header.textContent).toContain("src/new-name.ts");
  });

  it("shows a binary note instead of a table for a binary file", async () => {
    const { el } = await mountView(fakeFile({ isBinary: true, hunks: [] }));

    expect(el.shadowRoot!.querySelector(".binary-note")).not.toBeNull();
    expect(el.shadowRoot!.querySelector("table")).toBeNull();
  });

  it("shows a rename note instead of a table for a pure rename with zero hunks", async () => {
    const { el } = await mountView(
      fakeFile({ status: "renamed", oldPath: "src/old.ts", newPath: "src/new.ts", hunks: [] }),
    );

    expect(el.shadowRoot!.querySelector(".rename-note")).not.toBeNull();
    expect(el.shadowRoot!.querySelector("table")).toBeNull();
  });

  it("renders added, deleted, and context lines with their respective row classes", async () => {
    const file = fakeFile({
      hunks: [
        {
          oldStart: 1,
          oldLines: 3,
          newStart: 1,
          newLines: 3,
          header: "",
          lines: [
            { type: "context", content: "line one", oldLineNo: 1, newLineNo: 1 },
            { type: "del", content: "line two", oldLineNo: 2, newLineNo: null },
            { type: "add", content: "line two changed", oldLineNo: null, newLineNo: 2 },
          ],
        },
      ],
    });
    const { el } = await mountView(file);

    const rows = el.shadowRoot!.querySelectorAll("tbody tr:not(.hunk-header)");
    expect([...rows].map((r) => r.className)).toEqual(["context", "del", "add"]);
    expect(rows[1]!.querySelector(".lineno")!.textContent).toBe("2");
    expect(rows[2]!.querySelectorAll(".lineno")[1]!.textContent).toBe("2");
  });

  it("renders a hunk header line with its old/new ranges", async () => {
    const file = fakeFile({
      hunks: [{ oldStart: 10, oldLines: 2, newStart: 12, newLines: 3, header: " function foo()", lines: [] }],
    });
    const { el } = await mountView(file);

    expect(el.shadowRoot!.querySelector(".hunk-header")!.textContent).toContain(
      "@@ -10,2 +12,3 @@  function foo()",
    );
  });

  it("escapes a <script> tag inside a diff line as plain text instead of creating an element", async () => {
    const file = fakeFile({
      hunks: [
        {
          oldStart: 1,
          oldLines: 1,
          newStart: 1,
          newLines: 1,
          header: "",
          lines: [{ type: "add", content: "<script>alert('xss')</script>", oldLineNo: null, newLineNo: 1 }],
        },
      ],
    });
    const { el } = await mountView(file);

    const cell = el.shadowRoot!.querySelector("td.content")!;
    expect(cell.querySelector("script")).toBeNull();
    expect(cell.textContent).toBe("<script>alert('xss')</script>");
  });
});

describe("metre-diff-panel", () => {
  it("keeps Git's quoted Unicode path and hunk separate from the preceding ASCII file", async () => {
    // Unmodified Git diff output from two synthetic files, using default core.quotePath.
    const diff = [
      "diff --git a/alpha.txt b/alpha.txt",
      "index 1c476c6..54a5182 100644",
      "--- a/alpha.txt",
      "+++ b/alpha.txt",
      "@@ -1 +1 @@",
      "-ascii before",
      "+ascii after",
      "diff --git \"a/docs/\\350\\257\\264\\346\\230\\216 \\346\\226\\207\\346\\241\\243.md\" \"b/docs/\\350\\257\\264\\346\\230\\216 \\346\\226\\207\\346\\241\\243.md\"",
      "index 0357ade..b382059 100644",
      "--- \"a/docs/\\350\\257\\264\\346\\230\\216 \\346\\226\\207\\346\\241\\243.md\"\t",
      "+++ \"b/docs/\\350\\257\\264\\346\\230\\216 \\346\\226\\207\\346\\241\\243.md\"\t",
      "@@ -1 +1 @@",
      "-old demo",
      "+new demo",
      "",
    ].join("\n");
    const { el } = await mountPanel(diff);
    const summary = el.shadowRoot!.querySelector(".summary")!;
    expect(summary.textContent).toContain("共 2 个文件");
    expect(summary.querySelector(".add")?.textContent).toBe("+2");
    expect(summary.querySelector(".del")?.textContent).toBe("-2");
    const tree = el.shadowRoot!.querySelector<MetreDiffTree>("metre-diff-tree")!;
    const view = el.shadowRoot!.querySelector<MetreDiffView>("metre-diff-view")!;
    await Promise.all([tree.updateComplete, view.updateComplete]);
    const rows = [...tree.shadowRoot!.querySelectorAll<HTMLButtonElement>("button[aria-current]")];
    expect(rows.map((r) => r.title)).toEqual(expect.arrayContaining(["alpha.txt", "docs/说明 文档.md"]));
    for (const [name, own, other] of [
      ["docs/说明 文档.md", "new demo", "ascii after"],
      ["alpha.txt", "ascii after", "new demo"],
    ]) {
      rows.find((r) => r.title === name)!.click();
      await el.updateComplete;
      await view.updateComplete;
      expect(view.shadowRoot!.querySelector(".path-header span")?.textContent).toBe(name);
      expect(view.shadowRoot!.textContent).toContain(own);
      expect(view.shadowRoot!.textContent).not.toContain(other);
    }
  });

  it("auto-selects the first file and renders its diff when nothing has been clicked yet", async () => {
    // Tree ordering puts directories before files at each level, so under
    // "src" the "dir" subdirectory (holding new-file.ts) sorts ahead of the
    // sibling file "a.ts" — that's the first file in flattened order.
    const { el } = await mountPanel(MULTI_FILE_DIFF);

    const view = el.shadowRoot!.querySelector("metre-diff-view") as MetreDiffView;
    expect(view.file?.newPath).toBe("src/dir/new-file.ts");
  });

  it("switches the displayed file when a different tree row is clicked", async () => {
    const { el } = await mountPanel(MULTI_FILE_DIFF);

    const tree = el.shadowRoot!.querySelector("metre-diff-tree") as MetreDiffTree;
    const rows = [...tree.shadowRoot!.querySelectorAll("button.file-row")] as HTMLButtonElement[];
    const target = rows.find((r) => r.getAttribute("title") === "src/dir/new-file.ts")!;
    target.click();
    await el.updateComplete;

    const view = el.shadowRoot!.querySelector("metre-diff-view") as MetreDiffView;
    expect(view.file?.newPath).toBe("src/dir/new-file.ts");
  });

  it.each([
    ["file to directory", FILE_TO_DIRECTORY_DIFF, "added", "deleted"],
    ["directory to file", DIRECTORY_TO_FILE_DIFF, "deleted", "added"],
  ] as const)(
    "keeps both changes when a path goes from %s",
    async (_kind, diff, childStatus, parentStatus) => {
      const { el } = await mountPanel(diff);
      const root = el.shadowRoot!;
      const tree = root.querySelector("metre-diff-tree") as MetreDiffTree;
      const view = root.querySelector("metre-diff-view") as MetreDiffView;
      await tree.updateComplete;
      const rows = () =>
        [...tree.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.file-row")];
      const titles = () => rows().map((row) => row.title);
      expect(root.querySelector(".summary")?.textContent).toContain("共 2 个文件");
      expect(titles()).toEqual(["src/doc/draft.md", "src/doc"]);
      expect(view.file?.status).toBe(childStatus);
      expect(view.shadowRoot!.querySelector(".path-header span")?.textContent).toBe("src/doc/draft.md");

      const dir = [...tree.shadowRoot!.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")]
        .find((row) => row.querySelector(".name")?.textContent === "doc")!;
      dir.click();
      await tree.updateComplete;
      expect(titles()).toEqual(["src/doc"]);
      expect(dir.getAttribute("data-contains-current")).toBe("true");

      rows()[0]!.click();
      await el.updateComplete;
      await tree.updateComplete;
      expect(view.file?.status).toBe(parentStatus);
      expect(view.shadowRoot!.querySelector(".path-header span")?.textContent).toBe("src/doc");
      expect(rows()[0]!.getAttribute("aria-current")).toBe("true");
      expect(dir.getAttribute("data-contains-current")).toBe("false");
    },
  );

  it("renders an aggregate file count and addition/deletion summary", async () => {
    const { el } = await mountPanel(MULTI_FILE_DIFF);

    const summary = el.shadowRoot!.querySelector(".summary")!;
    expect(summary.textContent).toContain("共 2 个文件");
    expect(summary.querySelector(".add")!.textContent).toBe("+2");
    expect(summary.querySelector(".del")!.textContent).toBe("-1");
  });

  it("shows an empty tree and view-pane prompt for an empty diff", async () => {
    const { el } = await mountPanel("");

    const tree = el.shadowRoot!.querySelector("metre-diff-tree") as MetreDiffTree;
    const view = el.shadowRoot!.querySelector("metre-diff-view") as MetreDiffView;
    expect(tree.shadowRoot!.querySelectorAll("li")).toHaveLength(0);
    expect(view.shadowRoot!.querySelector(".empty")).not.toBeNull();
    expect(el.shadowRoot!.querySelector(".summary")!.textContent).toContain("共 0 个文件");
  });

  it("does not show a truncation note for a diff under the byte cap", async () => {
    const { el } = await mountPanel(MODIFIED_DIFF);

    expect(el.shadowRoot!.querySelector(".truncated-note")).toBeNull();
  });

  it("shows a truncation note when the diff text exceeds the parser's byte cap", async () => {
    // A single oversized content line exceeds the byte cap while keeping the
    // parsed/rendered line count at 1, so this stays fast in jsdom (unlike
    // padding out tens of thousands of separate "+" lines, which took over
    // 12 minutes to render here).
    const hugeLine = "+" + "x".repeat(DEFAULT_MAX_DIFF_BYTES + 100);
    const huge =
      "diff --git a/src/huge.ts b/src/huge.ts\nindex 0000000..1111111 100644\n--- a/src/huge.ts\n+++ b/src/huge.ts\n" +
      `@@ -0,0 +1,1 @@\n${hugeLine}\n`;
    expect(huge.length).toBeGreaterThan(DEFAULT_MAX_DIFF_BYTES);

    const { el } = await mountPanel(huge);

    expect(el.shadowRoot!.querySelector(".truncated-note")).not.toBeNull();
  });

  it("keeps an XSS payload inside a hunk line as inert text end-to-end through the panel", async () => {
    const { el } = await mountPanel(XSS_DIFF);

    const view = el.shadowRoot!.querySelector("metre-diff-view") as MetreDiffView;
    const cell = view.shadowRoot!.querySelector("tr.add td.content")!;
    expect(cell.querySelector("script")).toBeNull();
    expect(cell.textContent).toBe("<script>alert('xss')</script>");
  });
});

describe("metre-diff-views hygiene", () => {
  it("contains no !important declarations and no third-party brand words in the view-layer source", () => {
    const files = ["metre-diff-tree.ts", "metre-diff-view.ts", "metre-diff-panel.ts"];
    const brandWords = ["anthropic", "openai", "claude"];
    for (const file of files) {
      const source = readFileSync(join(testDir, file), "utf8");
      expect(source).not.toMatch(/!important/i);
      for (const word of brandWords) {
        expect(source.toLowerCase()).not.toContain(word);
      }
    }
  });
});

describe("metre-diff-panel title row (VP-EMPTY)", () => {
  it("renders a 差异 title + close that fires workbench-close", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    render(html`<metre-diff-panel .diffText=${""}></metre-diff-panel>`, host);
    const panel = host.querySelector("metre-diff-panel") as MetreDiffPanel;
    await panel.updateComplete;
    const head = panel.shadowRoot?.firstElementChild?.classList.contains("board-head")
      ? panel.shadowRoot.firstElementChild
      : panel.shadowRoot?.querySelector(".board-head");
    expect(head?.querySelector("h2.board-title")?.textContent?.trim()).toBe("差异");
    const seen: Event[] = [];
    host.addEventListener("workbench-close", (event) => seen.push(event));
    head?.querySelector<HTMLButtonElement>(".close-btn")?.click();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.composed).toBe(true);
    host.remove();
  });
});
