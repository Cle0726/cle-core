import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_DIFF_BYTES, parseGitDiffHeader, parseUnifiedDiff } from "./diff-parser.ts";

const MODIFIED_SAMPLE = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,4 +1,5 @@
 line one
-line two
+line two changed
+line two point five
 line three
 line four
`;

const TWO_HUNK_SAMPLE = `diff --git a/src/b.ts b/src/b.ts
index 3333333..4444444 100644
--- a/src/b.ts
+++ b/src/b.ts
@@ -1,3 +1,3 @@
 top
-old top body
+new top body
 top end
@@ -40,3 +40,4 @@
 bottom
-old bottom body
+new bottom body
+extra bottom line
 bottom end
`;

const ADDED_SAMPLE = `diff --git a/src/new-file.ts b/src/new-file.ts
new file mode 100644
index 0000000..5555555
--- /dev/null
+++ b/src/new-file.ts
@@ -0,0 +1,2 @@
+export const x = 1;
+export const y = 2;
`;

const DELETED_SAMPLE = `diff --git a/src/old-file.ts b/src/old-file.ts
deleted file mode 100644
index 6666666..0000000
--- a/src/old-file.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-export const x = 1;
-export const y = 2;
`;

const RENAMED_SAMPLE = `diff --git a/src/old-name.ts b/src/new-name.ts
similarity index 100%
rename from src/old-name.ts
rename to src/new-name.ts
`;

const BINARY_SAMPLE = `diff --git a/assets/logo.png b/assets/logo.png
index 7777777..8888888 100644
Binary files a/assets/logo.png and b/assets/logo.png differ
`;

const NO_NEWLINE_SAMPLE = `diff --git a/src/c.ts b/src/c.ts
index 9999999..aaaaaaa 100644
--- a/src/c.ts
+++ b/src/c.ts
@@ -1,1 +1,1 @@
-old last line
\\ No newline at end of file
+new last line
\\ No newline at end of file
`;

const MULTI_FILE_SAMPLE = `${MODIFIED_SAMPLE}${ADDED_SAMPLE}${DELETED_SAMPLE}`;

describe("parseUnifiedDiff", () => {
  it("decodes stock Git octets and escapes for mixed quoted/unquoted rename-only headers", () => {
    // A literal backslash before the characters '350' is not an octal escape.
    const diff = String.raw`diff --git a/plain.txt "b/docs/\350\257\264\\350.txt"
similarity index 100%
rename from plain.txt
rename to "docs/\350\257\264\\350.txt"
diff --git "a/docs/tab\tquote\".txt" b/renamed.txt
similarity index 100%
rename from "docs/tab\tquote\".txt"
rename to renamed.txt
`;
    const files = parseUnifiedDiff(diff).files;
    expect(files.map(({oldPath,newPath,status}) => [oldPath,newPath,status])).toEqual([
      ["plain.txt", "docs/说\\350.txt", "renamed"], ['docs/tab\tquote".txt', "renamed.txt", "renamed"],
    ]);
  });

  it("keeps header-like removed and added lines inside their original file's hunk", () => {
    const text = "diff --git a/header.txt b/header.txt\n--- a/header.txt\n+++ b/header.txt\n@@ -1 +1 @@\n--- a/old\n+++ b/new\n";
    const file = parseUnifiedDiff(text).files[0]!;
    expect([file.oldPath, file.newPath, file.additions, file.deletions]).toEqual(["header.txt", "header.txt", 1, 1]);
    expect(file.hunks[0]?.lines.map(({ content }) => content)).toEqual(["-- a/old", "++ b/new"]);
  });

  it("applies the cap to UTF-8 bytes without counting clipped hunk rows", () => {
    const header = "diff --git a/a b/a\n@@ -0,0 +1,3 @@\n";
    const first = header + "+中文";
    const second = first + "\n+🙂";
    const raw = second + "\n+end\n";
    const byteLength = (value: string) => new TextEncoder().encode(value).length;
    const parsed = (maxBytes: number) => parseUnifiedDiff(raw, { maxBytes });
    // The budget fits the entire textual row exactly, even if its LF is next.
    expect(parsed(byteLength(first))).toMatchObject({ truncated: true, files: [{ additions: 1 }] });
    expect(parsed(byteLength(second))).toMatchObject({ truncated: true, files: [{ additions: 2 }] });
    // A partial UTF-8 record, including a cut inside a surrogate pair, is not a changed row.
    const inside = parsed(byteLength(second) - 1);
    expect(inside.files[0]?.hunks[0]?.lines.map(({ content }) => content)).toEqual(["中文"]);
    expect(parsed(byteLength(raw) - 1)).toMatchObject({ truncated: true, files: [{ additions: 3 }] });
    expect(parsed(byteLength(raw))).toMatchObject({ truncated: false, files: [{ additions: 3 }] });
    const noLF = raw.slice(0, -1);
    expect(parseUnifiedDiff(noLF, { maxBytes: byteLength(noLF) })).toMatchObject({
      truncated: false, files: [{ additions: 3 }],
    });
  });

  it("marks a multibyte patch exceeding the default cap even if its JS length fits", () => {
    const raw = "diff --git a/a b/a\n@@ -0,0 +1 @@\n+" + "猫".repeat(700_000);
    expect(raw.length).toBeLessThan(DEFAULT_MAX_DIFF_BYTES);
    expect(parseUnifiedDiff(raw)).toMatchObject({ truncated: true, files: [{ additions: 0 }] });
  });

  it("charges an unpaired surrogate its UTF-8 replacement width without changing intact content", () => {
    const row = "diff --git a/a b/a\n@@ -0,0 +1,2 @@\n+\ud800";
    const raw = row + "\n+tail";
    const bytes = new TextEncoder().encode(row).length;
    expect(parseUnifiedDiff(raw, { maxBytes: bytes - 1 }).files[0]?.additions).toBe(0);
    expect(parseUnifiedDiff(raw, { maxBytes: bytes }).files[0]?.hunks[0]?.lines[0]?.content).toBe("\ud800");
  });

  it("never counts a partial Git filename as a second file at the cap", () => {
    const complete = "diff --git a/one.txt b/one.txt\nnew file mode 100644\n";
    const next = "diff --git a/two.txt b/two.txt";
    const raw = complete + next + "\nnew file mode 100644\n";
    const clipped = parseUnifiedDiff(raw, { maxBytes: complete.length + next.length - 4 });
    expect(clipped.truncated).toBe(true);
    expect(clipped.files.map(({ newPath }) => newPath)).toEqual(["one.txt"]);
    const onBoundary = parseUnifiedDiff(raw, { maxBytes: complete.length + next.length });
    expect(onBoundary.files.map(({ newPath }) => newPath)).toEqual(["one.txt", "two.txt"]);
    expect(parseUnifiedDiff(raw, { maxBytes: 0 })).toEqual({ files: [], truncated: true });
  });

  it("parses a single modified file with additions and deletions", () => {
    const result = parseUnifiedDiff(MODIFIED_SAMPLE);
    expect(result.truncated).toBe(false);
    expect(result.files).toHaveLength(1);
    const file = result.files[0]!;
    expect(file.oldPath).toBe("src/a.ts");
    expect(file.newPath).toBe("src/a.ts");
    expect(file.status).toBe("modified");
    expect(file.additions).toBe(2);
    expect(file.deletions).toBe(1);
    expect(file.isBinary).toBe(false);
    expect(file.hunks).toHaveLength(1);
  });

  it("aligns old/new line numbers within a hunk", () => {
    const result = parseUnifiedDiff(MODIFIED_SAMPLE);
    const hunk = result.files[0]!.hunks[0]!;
    expect(hunk.oldStart).toBe(1);
    expect(hunk.oldLines).toBe(4);
    expect(hunk.newStart).toBe(1);
    expect(hunk.newLines).toBe(5);
    expect(hunk.lines.map((l) => [l.type, l.oldLineNo, l.newLineNo])).toEqual([
      ["context", 1, 1],
      ["del", 2, null],
      ["add", null, 2],
      ["add", null, 3],
      ["context", 3, 4],
      ["context", 4, 5],
    ]);
  });

  it("keeps separate line-number sequences across multiple hunks in one file", () => {
    const result = parseUnifiedDiff(TWO_HUNK_SAMPLE);
    const file = result.files[0]!;
    expect(file.hunks).toHaveLength(2);
    expect(file.additions).toBe(3);
    expect(file.deletions).toBe(2);
    const [first, second] = file.hunks;
    expect(first!.lines[0]).toMatchObject({ oldLineNo: 1, newLineNo: 1 });
    expect(second!.oldStart).toBe(40);
    expect(second!.newStart).toBe(40);
    expect(second!.lines[0]).toMatchObject({ oldLineNo: 40, newLineNo: 40 });
  });

  it("marks a new file as added with a null old path", () => {
    const result = parseUnifiedDiff(ADDED_SAMPLE);
    const file = result.files[0]!;
    expect(file.status).toBe("added");
    expect(file.oldPath).toBeNull();
    expect(file.newPath).toBe("src/new-file.ts");
    expect(file.additions).toBe(2);
    expect(file.deletions).toBe(0);
  });

  it("marks a deleted file as deleted with a null new path", () => {
    const result = parseUnifiedDiff(DELETED_SAMPLE);
    const file = result.files[0]!;
    expect(file.status).toBe("deleted");
    expect(file.oldPath).toBe("src/old-file.ts");
    expect(file.newPath).toBeNull();
    expect(file.additions).toBe(0);
    expect(file.deletions).toBe(2);
  });

  it("marks a pure rename with zero content hunks", () => {
    const result = parseUnifiedDiff(RENAMED_SAMPLE);
    const file = result.files[0]!;
    expect(file.status).toBe("renamed");
    expect(file.oldPath).toBe("src/old-name.ts");
    expect(file.newPath).toBe("src/new-name.ts");
    expect(file.hunks).toHaveLength(0);
    expect(file.additions).toBe(0);
    expect(file.deletions).toBe(0);
  });

  it("flags a binary file without attempting to parse hunks", () => {
    const result = parseUnifiedDiff(BINARY_SAMPLE);
    const file = result.files[0]!;
    expect(file.isBinary).toBe(true);
    expect(file.hunks).toHaveLength(0);
  });

  it("recognizes git diff --binary and still parses the next text file", () => {
    const patch = [
      "diff --git a/image.bin b/image.bin",
      "new file mode 100644",
      "GIT binary patch",
      "literal 4",
      "LcmZQbOiBg-0!{%Z",
      "",
      "literal 0",
      "HcmV?d00001",
      "",
      "diff --git a/file.txt b/file.txt",
      "@@ -1 +1 @@",
      "-before",
      "+after",
    ].join("\n");
    expect(parseUnifiedDiff(patch).files).toMatchObject([
      { status: "added", isBinary: true, hunks: [], additions: 0, deletions: 0 },
      { newPath: "file.txt", isBinary: false, additions: 1, deletions: 1 },
    ]);
  });

  it("does not count a no-newline-at-eof marker as a diff line", () => {
    const result = parseUnifiedDiff(NO_NEWLINE_SAMPLE);
    const file = result.files[0]!;
    expect(file.additions).toBe(1);
    expect(file.deletions).toBe(1);
    expect(file.hunks[0]!.lines.map((l) => l.type)).toEqual(["del", "add"]);
  });

  it("parses multiple files in a single diff, preserving order", () => {
    const result = parseUnifiedDiff(MULTI_FILE_SAMPLE);
    expect(result.files.map((f) => f.newPath ?? f.oldPath)).toEqual([
      "src/a.ts",
      "src/new-file.ts",
      "src/old-file.ts",
    ]);
  });

  it("returns an empty, non-truncated result for empty input", () => {
    const result = parseUnifiedDiff("");
    expect(result.files).toEqual([]);
    expect(result.truncated).toBe(false);
  });

  it("ignores stray non-diff text without throwing", () => {
    const result = parseUnifiedDiff("not a diff at all\njust some text\n");
    expect(result.files).toEqual([]);
    expect(result.truncated).toBe(false);
  });

  it("truncates a diff larger than the byte cap and reports truncated=true", () => {
    const hugeHunkLines = Array.from({ length: 5000 }, (_, i) => `+line ${i}`).join("\n");
    const huge = `diff --git a/src/huge.ts b/src/huge.ts\nindex 0000000..1111111 100644\n--- a/src/huge.ts\n+++ b/src/huge.ts\n@@ -0,0 +1,5000 @@\n${hugeHunkLines}\n`;
    const result = parseUnifiedDiff(huge, { maxBytes: 200 });
    expect(result.truncated).toBe(true);
    expect(huge.length).toBeGreaterThan(200);
  });

  it("does not truncate a diff smaller than the default byte cap", () => {
    expect(MULTI_FILE_SAMPLE.length).toBeLessThan(DEFAULT_MAX_DIFF_BYTES);
    const result = parseUnifiedDiff(MULTI_FILE_SAMPLE);
    expect(result.truncated).toBe(false);
  });
});

describe("Git headers with embedded path separators", () => {
  it.each(["pkg b/x.ts", "nested b/dir b/item", "文 b/😀.ts"])("keeps both copies of %s intact", (path) => {
    const header = `diff --git a/${path} b/${path}`;
    expect(parseGitDiffHeader(header)).toEqual({ oldPath: path, newPath: path });
    // Mode-only changes have no ---/+++ lines to correct the parsed name.
    const diff = parseUnifiedDiff([header, "old mode 100644", "new mode 100755"].join("\n"));
    expect(diff.files[0]).toMatchObject({ oldPath: path, newPath: path });
  });

  it("still handles different paths and quoted paths", () => {
    expect(parseGitDiffHeader("diff --git a/old name b/new name")).toEqual({
      oldPath: "old name", newPath: "new name",
    });
    expect(parseGitDiffHeader('diff --git "a/pkg b/x" "b/pkg b/x"')).toEqual({
      oldPath: "pkg b/x", newPath: "pkg b/x",
    });
  });
});

it("parses CRLF-framed patches without changing the original byte budget", () => {
  const windows = MODIFIED_SAMPLE.replaceAll("\n", "\r\n");
  expect(parseUnifiedDiff(windows)).toEqual(parseUnifiedDiff(MODIFIED_SAMPLE));
  const cut = windows.indexOf("\n+line two point five");
  const partial = parseUnifiedDiff(windows, { maxBytes: cut });
  expect(partial.files[0]?.hunks[0]?.lines.at(-1)?.content).toBe("line two changed");
  expect(parseUnifiedDiff(windows, { maxBytes: MODIFIED_SAMPLE.length }).truncated).toBe(true);
});

it("keeps source carriage returns in an LF-framed Git patch", () => {
  const diff = MODIFIED_SAMPLE.replace("-line two\n", "-line two\r\n");
  expect(parseUnifiedDiff(diff).files[0]?.hunks[0]?.lines[1]?.content).toBe("line two\r");
});

describe("workbench patches without file mode records", () => {
  it.each([
    ["added", "/dev/null", "b/note.txt", "@@ -0,0 +1 @@\n+new", null, "note.txt"],
    ["deleted", "a/note.txt", "/dev/null", "@@ -1 +0,0 @@\n-old", "note.txt", null],
  ] as const)("recognizes %s from the file markers", (status, before, after, hunk, oldPath, newPath) => {
    const patch = `diff --git a/note.txt b/note.txt\n--- ${before}\n+++ ${after}\n${hunk}\n`;
    expect(parseUnifiedDiff(patch).files[0]).toMatchObject({ status, oldPath, newPath });
  });

  it("keeps marker-like lines in hunk bodies as ordinary edits", () => {
    const patch = "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n--- /dev/null\n+++ /dev/null\n";
    expect(parseUnifiedDiff(patch).files[0]).toMatchObject({
      status: "modified", oldPath: "a", newPath: "a", additions: 1, deletions: 1,
    });
  });
});
