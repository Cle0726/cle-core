// Pure unified-diff parser. No DOM, no gateway access, no third-party deps.
// Parses the output of `git diff` / `git show` style unified diffs into a
// structured file/hunk/line model the diff review components can render.

export type DiffFileStatus = "added" | "deleted" | "modified" | "renamed";

export type DiffLineType = "context" | "add" | "del";

export interface DiffLine {
  readonly type: DiffLineType;
  readonly content: string;
  readonly oldLineNo: number | null;
  readonly newLineNo: number | null;
}

export interface DiffHunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  readonly header: string;
  readonly lines: readonly DiffLine[];
}

export interface DiffFile {
  readonly oldPath: string | null;
  readonly newPath: string | null;
  readonly status: DiffFileStatus;
  readonly isBinary: boolean;
  readonly additions: number;
  readonly deletions: number;
  readonly hunks: readonly DiffHunk[];
}

export interface ParsedDiff {
  readonly files: readonly DiffFile[];
  readonly truncated: boolean;
}

export interface ParseUnifiedDiffOptions {
  readonly maxBytes?: number;
}

/** Default cap on input size before parsing stops and reports truncation. */
export const DEFAULT_MAX_DIFF_BYTES = 2_000_000;

const DIFF_GIT_RE = /^diff --git ("a\/(?:\\.|[^"\\])*"|a\/.*) ("b\/(?:\\.|[^"\\])*"|b\/.*)$/;
const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;
const OLD_FILE_RE = /^--- ("a\/(?:\\.|[^"\\])*"|a\/[^\t]*|\/dev\/null)(?:\t.*)?$/;
const NEW_FILE_RE = /^\+\+\+ ("b\/(?:\\.|[^"\\])*"|b\/[^\t]*|\/dev\/null)(?:\t.*)?$/;

// Git C-quotes unusual filenames. Octal runs encode bytes, not Unicode code points.
const GIT_ESCAPES: Readonly<Record<string, string>> = {
  a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r", '"': '"', "\\": "\\",
};
const pathDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function decodeGitPath(raw: string): string {
  if (!raw.startsWith('"') || !raw.endsWith('"')) {
    return raw;
  }
  return raw.slice(1, -1).replace(/\\(?:[0-3][0-7]{2}(?:\\[0-3][0-7]{2})*|[abtnvfr"\\])/g, (escape) => {
    const code = escape.slice(1);
    if (code.length === 1) {
      return GIT_ESCAPES[code] ?? escape;
    }
    const bytes = Uint8Array.from(code.split("\\"), (octal) => Number.parseInt(octal, 8));
    try {
      return pathDecoder.decode(bytes);
    } catch {
      // Git also permits non-UTF-8 names. Keep these bytes visible rather than fabricating a character.
      return escape;
    }
  });
}

/** Use the same decoded file identity for patch aggregation and review. */
export function parseGitDiffHeader(line: string): { oldPath: string; newPath: string } | null {
  // Git leaves spaces unquoted. For unchanged paths, the separator is
  // exactly in the middle even when the filename itself contains " b/".
  const prefix = "diff --git a/";
  if (line.startsWith(prefix)) {
    const middle = (line.length + prefix.length - " b/".length) / 2;
    if (Number.isInteger(middle) && line.startsWith(" b/", middle)) {
      const path = line.slice(prefix.length, middle);
      if (path === line.slice(middle + " b/".length)) {
        return { oldPath: path, newPath: path };
      }
    }
  }
  const match = DIFF_GIT_RE.exec(line);
  if (!match) {
    return null;
  }
  return {
    oldPath: decodeGitPath(match[1]!).slice(2),
    newPath: decodeGitPath(match[2]!).slice(2),
  };
}

interface MutableFile {
  oldPath: string | null;
  newPath: string | null;
  status: DiffFileStatus;
  isBinary: boolean;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
}

/** Detect transport newlines from the header, never from a source line in a hunk. */
export function splitDiffRecords(text: string): string[] {
  const header = /^(?:diff --git |--- )[^\n]*\n/m.exec(text);
  return header?.[0].endsWith("\r\n") ? text.split(/\r?\n/) : text.split("\n");
}

/**
 * Parses unified diff text (as produced by `git diff`) into a structured,
 * render-ready model. Unrecognized/stray lines are skipped rather than
 * throwing, so a diff with trailing noise or an unsupported section still
 * yields whatever files were successfully recognized.
 */
export function parseUnifiedDiff(text: string, options: ParseUnifiedDiffOptions = {}): ParsedDiff {
  const maxBytes = Math.max(0, Math.floor(options.maxBytes ?? DEFAULT_MAX_DIFF_BYTES));
  // Three bytes per UTF-16 code unit is an upper bound, so ordinary small patches
  // need no byte buffer. encodeInto never splits a multibyte code point.
  const read = text.length <= maxBytes / 3
    ? text.length
    : new TextEncoder().encodeInto(text, new Uint8Array(maxBytes)).read;
  const truncated = read < text.length;
  // A partial record can itself look like a valid filename or added line.
  // If the very next character is LF, the record already fits in full.
  const input = truncated ? text.slice(0, text.lastIndexOf("\n", read) + 1) : text;

  if (input.length === 0) {
    return { files: [], truncated };
  }

  const lines = splitDiffRecords(input);
  const files: MutableFile[] = [];
  let current: MutableFile | null = null;
  let hunk: (DiffHunk & { lines: DiffLine[] }) | null = null;
  let oldLineCursor = 0;
  let newLineCursor = 0;

  const flushHunk = () => {
    if (current && hunk) {
      current.hunks.push(hunk);
    }
    hunk = null;
  };

  for (const rawLine of lines) {
    const gitMatch = parseGitDiffHeader(rawLine);
    if (gitMatch) {
      flushHunk();
      current = {
        oldPath: gitMatch.oldPath,
        newPath: gitMatch.newPath,
        status: "modified",
        isBinary: false,
        additions: 0,
        deletions: 0,
        hunks: [],
      };
      files.push(current);
      continue;
    }

    if (!current) {
      // Stray text before any `diff --git` header: nothing to attach it to.
      continue;
    }

    if (rawLine.startsWith("new file mode")) {
      current.status = "added";
      current.oldPath = null;
      continue;
    }
    if (rawLine.startsWith("deleted file mode")) {
      current.status = "deleted";
      current.newPath = null;
      continue;
    }
    if (rawLine.startsWith("rename from ")) {
      current.status = "renamed";
      current.oldPath = decodeGitPath(rawLine.slice("rename from ".length));
      continue;
    }
    if (rawLine.startsWith("rename to ")) {
      current.status = "renamed";
      current.newPath = decodeGitPath(rawLine.slice("rename to ".length));
      continue;
    }
    if (rawLine.startsWith("similarity index") || rawLine.startsWith("index ")) {
      continue;
    }
    if (
      rawLine === "GIT binary patch" ||
      (rawLine.startsWith("Binary files ") && rawLine.endsWith("differ"))
    ) {
      current.isBinary = true;
      continue;
    }

    const oldFileMatch = !hunk && OLD_FILE_RE.exec(rawLine);
    if (oldFileMatch) {
      if (oldFileMatch[1] !== "/dev/null") {
        current.oldPath = decodeGitPath(oldFileMatch[1]!).slice(2);
      } else if (current.status === "modified") {
        current.oldPath = null;
        current.status = "added";
      }
      continue;
    }
    const newFileMatch = !hunk && NEW_FILE_RE.exec(rawLine);
    if (newFileMatch) {
      if (newFileMatch[1] !== "/dev/null") {
        current.newPath = decodeGitPath(newFileMatch[1]!).slice(2);
      } else if (current.status === "modified") {
        current.newPath = null;
        current.status = "deleted";
      }
      continue;
    }

    const hunkMatch = HUNK_HEADER_RE.exec(rawLine);
    if (hunkMatch) {
      flushHunk();
      const oldStart = Number(hunkMatch[1]);
      const oldLines = hunkMatch[2] !== undefined ? Number(hunkMatch[2]) : 1;
      const newStart = Number(hunkMatch[3]);
      const newLines = hunkMatch[4] !== undefined ? Number(hunkMatch[4]) : 1;
      hunk = {
        oldStart,
        oldLines,
        newStart,
        newLines,
        header: (hunkMatch[5] ?? "").trim(),
        lines: [],
      };
      oldLineCursor = oldStart;
      newLineCursor = newStart;
      continue;
    }

    if (rawLine.startsWith("\\ No newline at end of file")) {
      continue;
    }

    if (!hunk) {
      continue;
    }

    if (rawLine.startsWith("+")) {
      hunk.lines.push({
        type: "add",
        content: rawLine.slice(1),
        oldLineNo: null,
        newLineNo: newLineCursor,
      });
      newLineCursor += 1;
      current.additions += 1;
    } else if (rawLine.startsWith("-")) {
      hunk.lines.push({
        type: "del",
        content: rawLine.slice(1),
        oldLineNo: oldLineCursor,
        newLineNo: null,
      });
      oldLineCursor += 1;
      current.deletions += 1;
    } else if (rawLine.startsWith(" ")) {
      hunk.lines.push({
        type: "context",
        content: rawLine.startsWith(" ") ? rawLine.slice(1) : rawLine,
        oldLineNo: oldLineCursor,
        newLineNo: newLineCursor,
      });
      oldLineCursor += 1;
      newLineCursor += 1;
    }
    // Any other line shape inside a hunk (e.g. stray noise) is skipped.
  }
  flushHunk();

  return {
    files: files.map((file) => Object.assign({}, file)),
    truncated,
  };
}
