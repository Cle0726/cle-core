/**
 * K8F-1: Metre "files touched this turn" row — pure planning functions.
 *
 * Ported from super-pinkie's laolao-metre-files.js (R5 ①/②, see
 * docs/redesign/R5-FILE-PREVIEW-EDIT.md §2.1–2.2 there). The injection did
 * three things in one file: (1) scanned the chat history for which files a
 * turn read/wrote and built a signed chip row, (2) opened/diffed a chip via
 * the workbench, and (3) temporarily held a file read-only in the workbench
 * while Metre was still writing it, releasing on turn end.
 *
 * This module ports only the pure decision logic for (1) and (3) — scanning
 * history, building the chip row's identity/signature, and deciding when a
 * held file should be released. It does not touch the DOM, does not call a
 * gateway, and does not own any timers; a controller (wired separately, as
 * `laolao-metre-perm.js`-adjacent modules were) is expected to drive
 * `window.Pinkie.enginesSync`-style render scheduling and the actual
 * `__pinkieWorkbench.open/diff` calls using the decisions this module makes.
 *
 * Not yet connected to a live chat-pane host; see K6-next.md — 已接/纯函数未接
 * for this block is "纯函数未接": no existing cle-core module reads tool-call
 * history to build a file-touched-this-turn row, and no existing module
 * implements the hold-while-writing lifecycle. The workbench's `held` map
 * (see `../workbench/workbench.ts` `WorkbenchHeldFiles`) already exists and
 * is exactly the sink this module's decisions are meant to feed; wiring that
 * connection is left to a follow-up controller, same split as checkpoint's
 * `checkpoint-helpers.ts` (pure) + `checkpoint-controller.ts` (wiring).
 */

/** One history entry, typed loosely to match what a real chat-pane's
 *  `state.chatMessages` entries look like — only the fields this module
 *  reads are declared. */
export interface MetreHistoryItem {
  role?: string;
  content?: string | MetreContentPart[];
  text?: string;
  toolCallId?: string;
  tool_call_id?: string;
  isError?: boolean;
}

export interface MetreContentPart {
  type?: string;
  text?: string;
  name?: string;
  id?: string;
  callId?: string;
  toolCallId?: string;
  tool_call_id?: string;
  arguments?: unknown;
  args?: unknown;
  input?: unknown;
}

export interface TouchedFile {
  path: string;
  changed: boolean;
}

/** Mirrors the injection's `INTERNAL` regex: sub-session briefings, bridged
 *  messages, continuation markers, heartbeats, and bracketed internal tags
 *  are not "the user started a new turn here". */
const INTERNAL_RE =
  /^\s*(?:【子会话简报】|【来自关联会话的消息】|【就在这里继续】|NO_REPLY\s*$|HEARTBEAT_OK\s*$|\[Pinkie|\[CLE|<\w+-context)/u;

export function isInternalMessage(text: string): boolean {
  return INTERNAL_RE.test(text);
}

/** Mirrors the injection's READ_TOOLS / WRITE_TOOLS name sets — the handful
 *  of single-file tools from `laolao-metre-cat.js`'s own lists. Directory /
 *  pattern tools (code_search, grep, ls) deliberately don't match either. */
const READ_TOOL_RE = /^(?:read|workbench_read)$/;
const WRITE_TOOL_RE = /^(?:write|edit|apply_patch|code_edit|multi_edit)$/;

export function isReadTool(name: string): boolean {
  return READ_TOOL_RE.test(name);
}

export function isWriteTool(name: string): boolean {
  return WRITE_TOOL_RE.test(name);
}

/** Extracts and JSON-parses a tool call's argument bag, accepting any of
 *  the three alt key names different call shapes use. */
export function toolArgsOf(part: MetreContentPart): Record<string, unknown> {
  let args: unknown = part.arguments ?? part.args ?? part.input ?? {};
  if (typeof args === "string") {
    try {
      args = JSON.parse(args);
    } catch {
      return {};
    }
  }
  return args && typeof args === "object" ? (args as Record<string, unknown>) : {};
}

/** Picks the structured path field out of a tool call's arguments — never
 *  regex-guesses a path out of free text. Rejects anything implausible
 *  (too long, containing control characters) the same way the injection's
 *  `pathOf` did. */
export function pathOfToolArgs(args: Record<string, unknown>): string {
  const raw = [args.path, args.file_path, args.filePath].find(
    (value): value is string => typeof value === "string" && value.trim().length > 0,
  );
  // oxlint-disable-next-line no-control-regex -- rejecting control characters in a path is intentional
  if (!raw || raw.length > 1024 || /[\u0000-\u001f]/.test(raw)) {
    return "";
  }
  return raw.trim().replace(/\\/g, "/");
}

/** Reads a tool call's id from whichever of the four alt key names is
 *  present. */
export function toolCallId(part: {
  id?: string;
  callId?: string;
  toolCallId?: string;
  tool_call_id?: string;
}): string {
  return String(part.id || part.callId || part.toolCallId || part.tool_call_id || "");
}

/** Last non-empty path segment; mirrors the injection's `baseName`. */
export function baseName(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : path;
}

function textOf(item: MetreHistoryItem): string {
  const content = item.content;
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return typeof item.text === "string" ? item.text : "";
  }
  return content
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text as string)
    .join("\n");
}

const CALL_RE = /^(?:toolCall|tool_call|toolUse|tool_use|functionCall)$/;

/**
 * Scans `history[0..index]` for the files read/written during the current
 * turn — the turn being everything from the index back to (but not
 * including) the most recent non-internal user message. A tool call whose
 * result reported an error is excluded, matching the injection's
 * `failed` set built from `toolresult` items with `isError === true`.
 *
 * Returns one entry per distinct path, in first-seen order, with
 * `changed` true if any matching call for that path was a write tool.
 */
export function filesTouchedThisTurn(history: MetreHistoryItem[], index: number): TouchedFile[] {
  let start = index;
  for (; start > 0; start--) {
    const item = history[start - 1];
    if (item?.role === "user" && textOf(item).trim() && !isInternalMessage(textOf(item))) {
      break;
    }
  }

  const failed = new Set<string>();
  for (let i = start; i <= index; i++) {
    const item = history[i];
    if (/^toolresult$/i.test(String(item?.role || "")) && item?.isError === true) {
      failed.add(String(item.toolCallId || item.tool_call_id || ""));
    }
  }

  const files: TouchedFile[] = [];
  for (let i = start; i <= index; i++) {
    const item = history[i];
    if (item?.role !== "assistant" || !Array.isArray(item.content)) {
      continue;
    }
    for (const part of item.content) {
      if (!part || !CALL_RE.test(String(part.type || ""))) {
        continue;
      }
      const name = String(part.name || "");
      const write = isWriteTool(name);
      if (!write && !isReadTool(name)) {
        continue;
      }
      const id = toolCallId(part);
      if (id && failed.has(id)) {
        continue;
      }
      const path = pathOfToolArgs(toolArgsOf(part));
      if (!path) {
        continue;
      }
      const known = files.find((f) => f.path === path);
      if (known) {
        known.changed = known.changed || write;
        continue;
      }
      files.push({ path, changed: write });
    }
  }
  return files;
}

/** Stable signature for a file list — used to decide whether a chip row
 *  needs to be repainted. Mirrors the injection's
 *  `files.map(f => (f.changed ? '*' : '') + f.path).join('|')`. */
export function fileRowSignature(files: TouchedFile[]): string {
  return files.map((f) => (f.changed ? "*" : "") + f.path).join("|");
}

/* ---------- R5 §2: hold-while-writing lifecycle decisions ---------- */

/** True when a gateway lifecycle event should release every held file for
 *  the turn — the injection's `phase === 'end' || phase === 'error'` gate
 *  on the `lifecycle` stream. */
export function shouldReleaseOnLifecycle(stream: string, phase: string): boolean {
  return stream === "lifecycle" && (phase === "end" || phase === "error");
}

/**
 * Given a gateway tool-start event, returns the path that should be held
 * read-only, or "" when this event doesn't call for holding anything —
 * mirrors the injection's `stream === 'tool' && phase === 'start' &&
 * WRITE.test(name)` gate plus its path extraction.
 */
export function writeToolStartPath(
  stream: string,
  phase: string,
  toolName: string,
  args: Record<string, unknown>,
): string {
  if (stream !== "tool" || phase !== "start" || !isWriteTool(toolName)) {
    return "";
  }
  return pathOfToolArgs(args);
}

/** True when a `pinkie:run-view` event going inactive should release held
 *  files — only when something is actually held, matching the injection's
 *  `holding.size && event.detail?.live?.active === false` gate. */
export function shouldReleaseOnRunView(hasHeld: boolean, liveActive: boolean | undefined): boolean {
  return hasHeld && liveActive === false;
}
