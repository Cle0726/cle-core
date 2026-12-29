// C.le.: turns a file-editing tool call into a line diff for the chat.
// The diff is rebuilt from the call's own arguments: history strips tool result
// details, and the arguments are present both while a run is live and afterwards.

export type ToolDiffLine = { kind: "add" | "del" | "ctx" | "gap"; text: string };

export type ToolDiffFile = {
  path?: string;
  /** "write" replaces a whole file whose earlier content the call does not carry. */
  action: "edit" | "write" | "create" | "delete";
  lines: ToolDiffLine[];
};

export type ToolDiff = {
  files: ToolDiffFile[];
  added: number;
  removed: number;
  /** Lines sent by whole-file writes; they are not counted as added. */
  written: number;
  /** The call replaces every occurrence, not only the one shown. */
  everyMatch: boolean;
  /** Lines left out of `files` to keep the chat responsive. */
  hidden: number;
};

const EDIT_TOOLS = new Set(["edit", "multiedit", "multi_edit", "str_replace", "code_edit"]);
const WRITE_TOOLS = new Set(["write", "write_file"]);
const PATCH_TOOLS = new Set(["apply_patch"]);

/** Lines of unchanged text kept around a change. */
const CONTEXT_LINES = 3;
/** Above this many cell comparisons the changed block is shown as removed then added. */
const MAX_DIFF_CELLS = 400_000;
export const MAX_DIFF_LINES = 400;

export function isFileChangeTool(name: string): boolean {
  const key = name.trim().toLowerCase();
  return EDIT_TOOLS.has(key) || WRITE_TOOLS.has(key) || PATCH_TOOLS.has(key);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string") {
      return value;
    }
  }
  return undefined;
}

function splitLines(text: string): string[] {
  if (!text) {
    return [];
  }
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.at(-1) === "") {
    lines.pop();
  }
  return lines;
}

function diffMiddle(before: string[], after: string[]): ToolDiffLine[] {
  const rows = before.length;
  const cols = after.length;
  if (!rows || !cols || rows * cols > MAX_DIFF_CELLS) {
    return [
      ...before.map((text): ToolDiffLine => ({ kind: "del", text })),
      ...after.map((text): ToolDiffLine => ({ kind: "add", text })),
    ];
  }
  // Longest common subsequence, filled from the end so it can be walked forwards.
  const width = cols + 1;
  const table = new Uint32Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) {
      table[i * width + j] =
        before[i] === after[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const out: ToolDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < rows || j < cols) {
    if (i < rows && j < cols && before[i] === after[j]) {
      out.push({ kind: "ctx", text: before[i] });
      i++;
      j++;
    } else if (i < rows && (j >= cols || table[(i + 1) * width + j] >= table[i * width + j + 1])) {
      out.push({ kind: "del", text: before[i] });
      i++;
    } else {
      out.push({ kind: "add", text: after[j] });
      j++;
    }
  }
  return out;
}

function collapseContext(lines: ToolDiffLine[]): ToolDiffLine[] {
  const keep = lines.map((line) => line.kind !== "ctx");
  for (let index = 0; index < lines.length; index++) {
    if (lines[index].kind === "ctx") {
      continue;
    }
    const from = Math.max(0, index - CONTEXT_LINES);
    const to = Math.min(lines.length - 1, index + CONTEXT_LINES);
    for (let near = from; near <= to; near++) {
      keep[near] = true;
    }
  }
  const out: ToolDiffLine[] = [];
  let skipped = false;
  lines.forEach((line, index) => {
    if (keep[index]) {
      if (skipped && out.length) {
        out.push({ kind: "gap", text: "" });
      }
      out.push(line);
      skipped = false;
    } else {
      skipped = true;
    }
  });
  return out;
}

export function diffText(beforeText: string, afterText: string): ToolDiffLine[] {
  const before = splitLines(beforeText);
  const after = splitLines(afterText);
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) {
    head++;
  }
  let tail = 0;
  while (
    tail < before.length - head &&
    tail < after.length - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  ) {
    tail++;
  }
  const context = (text: string): ToolDiffLine => ({ kind: "ctx", text });
  return collapseContext([
    ...before.slice(0, head).map(context),
    ...diffMiddle(before.slice(head, before.length - tail), after.slice(head, after.length - tail)),
    ...before.slice(before.length - tail).map(context),
  ]);
}

function editFiles(name: string, args: Record<string, unknown>): ToolDiffFile[] | null {
  const path = firstString(args, ["path", "file_path", "filePath"]);
  const edits = Array.isArray(args.edits) ? args.edits : [args];
  const lines: ToolDiffLine[] = [];
  let creates = false;
  for (const entry of edits) {
    const edit = asRecord(entry);
    const before = edit && firstString(edit, ["oldText", "old_text", "old_string"]);
    const after = edit && firstString(edit, ["newText", "new_text", "new_string"]);
    if (typeof before !== "string" || typeof after !== "string") {
      return null;
    }
    creates = creates || (name === "code_edit" && before === "");
    const changed = diffText(before, after);
    if (changed.length && lines.length) {
      lines.push({ kind: "gap", text: "" });
    }
    // A large generated edit can exceed the engine's argument limit before
    // the preview is truncated. Count every change without spreading a call.
    for (const line of changed) {
      lines.push(line);
    }
  }
  return lines.length ? [{ path, action: creates ? "create" : "edit", lines }] : null;
}

function writeFiles(args: Record<string, unknown>): ToolDiffFile[] | null {
  const content = firstString(args, ["content"]);
  if (content === undefined) {
    return null;
  }
  const path = firstString(args, ["path", "file_path", "filePath"]);
  const lines = splitLines(content).map((text): ToolDiffLine => ({ kind: "ctx", text }));
  return [{ path, action: "write", lines }];
}

function patchFiles(args: Record<string, unknown>): ToolDiffFile[] | null {
  const patch = firstString(args, ["input", "patch"]);
  if (!patch) {
    return null;
  }
  const files: ToolDiffFile[] = [];
  let file: ToolDiffFile | undefined;
  for (const raw of splitLines(patch)) {
    const header = raw.match(/^\*\*\* (Add|Update|Delete) File: (.+)$/);
    if (header) {
      const action = header[1] === "Add" ? "create" : header[1] === "Delete" ? "delete" : "edit";
      file = { path: header[2].trim(), action, lines: [] };
      files.push(file);
      continue;
    }
    const moved = raw.match(/^\*\*\* Move to: (.+)$/);
    if (moved && file) {
      file.path = `${file.path} → ${moved[1].trim()}`;
      continue;
    }
    if (/^\*\*\* (Begin Patch|End Patch|End of File)\s*$/.test(raw)) {
      continue;
    }
    if (raw === "") {
      // A bare blank line inside a hunk is an empty context line.
      if (file?.lines.length) {
        file.lines.push({ kind: "ctx", text: "" });
      }
      continue;
    }
    if (!file) {
      return null;
    }
    if (raw.startsWith("@@")) {
      const anchor = raw.slice(2).trim();
      if (anchor || file.lines.length) {
        file.lines.push({ kind: "gap", text: anchor });
      }
      continue;
    }
    const sign = raw[0];
    if (sign !== "+" && sign !== "-" && sign !== " ") {
      return null;
    }
    const kind = sign === "+" ? "add" : sign === "-" ? "del" : "ctx";
    file.lines.push({ kind, text: raw.slice(1) });
  }
  return files.length ? files : null;
}

/** The change a tool call makes to files, or null when the call is not one. */
export function buildToolDiff(name: string, args: unknown): ToolDiff | null {
  const key = name.trim().toLowerCase();
  const record = asRecord(args);
  if (!record || !isFileChangeTool(key)) {
    return null;
  }
  const files = PATCH_TOOLS.has(key)
    ? patchFiles(record)
    : WRITE_TOOLS.has(key)
      ? writeFiles(record)
      : editFiles(key, record);
  if (!files) {
    return null;
  }
  let added = 0;
  let removed = 0;
  let written = 0;
  for (const file of files) {
    if (file.action === "write") {
      written += file.lines.length;
      continue;
    }
    for (const line of file.lines) {
      added += line.kind === "add" ? 1 : 0;
      removed += line.kind === "del" ? 1 : 0;
    }
  }
  let room = MAX_DIFF_LINES;
  let hidden = 0;
  for (const file of files) {
    if (file.lines.length > room) {
      hidden += file.lines.length - room;
      file.lines = file.lines.slice(0, room);
    }
    room -= file.lines.length;
  }
  return {
    files,
    added,
    removed,
    written,
    everyMatch: record.replace_all === true || record.replaceAll === true,
    hidden,
  };
}
