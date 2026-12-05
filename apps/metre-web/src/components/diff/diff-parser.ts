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

const DIFF_GIT_RE = /^diff --git a\/(.*) b\/(.*)$/;
const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;
const OLD_FILE_RE = /^--- (?:a\/(.*)|\/dev\/null)$/;
const NEW_FILE_RE = /^\+\+\+ (?:b\/(.*)|\/dev\/null)$/;

interface MutableFile {
  oldPath: string | null;
  newPath: string | null;
  status: DiffFileStatus;
  isBinary: boolean;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
}

/**
 * Parses unified diff text (as produced by `git diff`) into a structured,
 * render-ready model. Unrecognized/stray lines are skipped rather than
 * throwing, so a diff with trailing noise or an unsupported section still
 * yields whatever files were successfully recognized.
 */
export function parseUnifiedDiff(text: string, options: ParseUnifiedDiffOptions = {}): ParsedDiff {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_DIFF_BYTES;
  let truncated = false;
  let input = text;
  if (input.length > maxBytes) {
    input = input.slice(0, maxBytes);
    truncated = true;
  }

  if (input.length === 0) {
    return { files: [], truncated };
  }

  const lines = input.split("\n");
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
    const gitMatch = DIFF_GIT_RE.exec(rawLine);
    if (gitMatch) {
      flushHunk();
      current = {
        oldPath: gitMatch[1] ?? null,
        newPath: gitMatch[2] ?? null,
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
      current.oldPath = rawLine.slice("rename from ".length);
      continue;
    }
    if (rawLine.startsWith("rename to ")) {
      current.status = "renamed";
      current.newPath = rawLine.slice("rename to ".length);
      continue;
    }
    if (rawLine.startsWith("similarity index") || rawLine.startsWith("index ")) {
      continue;
    }
    if (rawLine.startsWith("Binary files ") && rawLine.endsWith("differ")) {
      current.isBinary = true;
      continue;
    }

    const oldFileMatch = OLD_FILE_RE.exec(rawLine);
    if (oldFileMatch) {
      if (oldFileMatch[1] !== undefined) {
        current.oldPath = oldFileMatch[1];
      } else if (current.status === "modified") {
        current.oldPath = null;
      }
      continue;
    }
    const newFileMatch = NEW_FILE_RE.exec(rawLine);
    if (newFileMatch) {
      if (newFileMatch[1] !== undefined) {
        current.newPath = newFileMatch[1];
      } else if (current.status === "modified") {
        current.newPath = null;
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
