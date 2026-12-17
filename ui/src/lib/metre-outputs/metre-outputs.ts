// Pure-function slice of ui/injections/laolao-metre-outputs.js's own testable
// surface: deriving the per-session "files written/edited" list from chat
// history, merging it with artifact-library items, and the small path
// helpers both steps depend on.
//
// No DOM, no window globals, no RPC (pinkie.artifacts.list), no event
// listeners -- the workbench-page lookup (wb()), session/history reads from
// the chat pane, the RPC load() call, render()/open()/openRow(), the status
// bar item, and all pinkie:*/laolao:* event wiring stay in the injection.
// Where the original reads `wb()?.rel` to resolve a path, this module takes
// that function as an explicit `relOf` parameter instead.

export interface ContentPart {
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

export interface HistoryItem {
  role?: string;
  content?: string | ContentPart[];
  text?: string;
  isError?: boolean;
  toolCallId?: string;
  tool_call_id?: string;
}

export interface ArtifactItem {
  path: string;
  exists?: boolean;
  [key: string]: unknown;
}

export interface SessionOutputFile {
  path: string;
  edits: number;
  turns: number[];
}

export interface OutputRow extends SessionOutputFile {
  artifact: ArtifactItem | null;
}

export type RelOf = (path: string) => string;

// Same rule as laolao-metre-files.js / laolao-metre-preview.js for deciding
// "which user message starts a new turn": internal messages don't count.
export const INTERNAL_MESSAGE_RE =
  /^\s*(?:【子会话简报】|【来自关联会话的消息】|【就在这里继续】|NO_REPLY\s*$|HEARTBEAT_OK\s*$|\[Pinkie|\[CLE|<\w+-context)/u;

export const WRITE_TOOL_RE = /^(?:write|edit|apply_patch|code_edit|multi_edit)$/;

export const TOOL_CALL_RE = /^(?:toolCall|tool_call|toolUse|tool_use|functionCall)$/;

// Files the workbench can't preview itself; the artifact-library viewer
// handles these instead (only when the artifact library actually has them).
export const VIEWER_RE = /\.(?:png|jpe?g|gif|webp|bmp|pdf|docx|pptx|xlsx|mp4|mov|webm)$/i;

// Matches ASCII control characters (U+0000-U+001F); same rule as
// laolao-metre-outputs.js uses to reject a path value outright.
// oxlint-disable-next-line no-control-regex -- control-character rejection is intentional
const CONTROL_CHAR_RE = /[\u{0}-\u{1f}]/u;

export function isViewerPath(path: string): boolean {
  return VIEWER_RE.test(path);
}

export function textOf(item: HistoryItem | undefined | null): string {
  const content = item?.content;
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return typeof item?.text === "string" ? item.text : "";
  }
  return content
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text as string)
    .join("\n");
}

export function argsOf(part: ContentPart): Record<string, unknown> {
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

export function pathOf(args: Record<string, unknown>): string {
  const candidates = [args.path, args.file_path, args.filePath];
  const raw = candidates.find((v): v is string => typeof v === "string" && v.trim().length > 0);
  if (!raw || raw.length > 1024 || CONTROL_CHAR_RE.test(raw)) {
    return "";
  }
  return raw.trim().replace(/\\/g, "/");
}

export function callIdOf(part: ContentPart): string {
  return String(part.id || part.callId || part.toolCallId || part.tool_call_id || "");
}

export function baseName(path: string): string {
  return path.split("/").findLast((part) => part.length > 0) ?? path;
}

export function dirName(path: string): string {
  const parts = path.split("/");
  parts.pop();
  return parts.join("/") || (path.startsWith("/") ? "/" : "");
}

// Dedup key: the workbench's relative form of the path, backslashes
// normalized to /; Windows drive-letter paths are case-insensitive.
export function keyOf(path: string, relOf: RelOf): string {
  let rel: string;
  try {
    rel = relOf(path) || path;
  } catch {
    rel = path;
  }
  const p = String(rel).replace(/\\/g, "/");
  return /^[a-z]:\//i.test(p) ? p.toLowerCase() : p;
}

// Everything this session's chat history wrote/edited. Returns files with
// the most-recently-touched turn first; within sessionOutputs() itself
// ordering of discovery doesn't matter since the caller sorts by turns.
export function sessionOutputs(history: HistoryItem[] | undefined | null): SessionOutputFile[] {
  const list = Array.isArray(history) ? history : [];
  const failed = new Set<string>();
  for (const item of list) {
    if (/^toolresult$/i.test(String(item?.role || "")) && item?.isError === true) {
      failed.add(String(item.toolCallId || item.tool_call_id || ""));
    }
  }
  const files = new Map<string, SessionOutputFile>();
  let turn = 0;
  for (const item of list) {
    if (item?.role === "user") {
      const text = textOf(item);
      if (text.trim() && !INTERNAL_MESSAGE_RE.test(text)) {
        turn++;
      }
      continue;
    }
    if (item?.role !== "assistant" || !Array.isArray(item.content)) {
      continue;
    }
    for (const part of item.content) {
      if (
        !part ||
        !TOOL_CALL_RE.test(String(part.type || "")) ||
        !WRITE_TOOL_RE.test(String(part.name || ""))
      ) {
        continue;
      }
      const id = callIdOf(part);
      if (id && failed.has(id)) {
        continue;
      }
      const path = pathOf(argsOf(part));
      if (!path) {
        continue;
      }
      const file = files.get(path) || { path, edits: 0, turns: [] };
      const at = Math.max(turn, 1);
      file.edits += 1;
      if (file.turns.at(-1) !== at) {
        file.turns.push(at);
      }
      files.set(path, file);
    }
  }
  return [...files.values()].toSorted((a, b) => (b.turns.at(-1) ?? 0) - (a.turns.at(-1) ?? 0));
}

// History-derived files + artifact-library items, merged by path. The
// artifact list passed in should already be scoped to the current session
// (the injection only keeps items when s.art.key === sessionNow()).
export function mergeOutputRows(
  sessionFiles: SessionOutputFile[],
  artifactItems: ArtifactItem[],
  relOf: RelOf,
): OutputRow[] {
  const rows: OutputRow[] = sessionFiles.map((f) => ({ ...f, artifact: null }));
  const byKey = new Map<string, OutputRow>(rows.map((row) => [keyOf(row.path, relOf), row]));
  for (const item of artifactItems) {
    if (!item || typeof item.path !== "string" || !item.path) {
      continue;
    }
    const path = item.path.replace(/\\/g, "/");
    const known = byKey.get(keyOf(path, relOf));
    if (known) {
      known.artifact = item;
      continue;
    }
    const row: OutputRow = { path, edits: 0, turns: [], artifact: item };
    byKey.set(keyOf(path, relOf), row);
    rows.push(row);
  }
  return rows;
}

// aria-label of a row's name button; the prefix says where a click goes
// (library viewer / workbench diff / pinned tab), same order as openRow().
export function outputRowLabel(row: OutputRow): string {
  const verb =
    row.artifact && isViewerPath(row.path) ? "在作品库里看 " : row.edits ? "看改动 " : "打开 ";
  return verb + row.path;
}

// The 「第 N 轮 · 改了 N 次」 column; library-only rows say 「作品库」.
export function outputRowWhen(row: OutputRow): string {
  const bits: string[] = [];
  if (row.turns.length) {
    bits.push(`第 ${row.turns.at(-1)} 轮`);
  }
  if (row.edits > 1) {
    bits.push(`改了 ${row.edits} 次`);
  }
  if (!row.turns.length) {
    bits.push("作品库");
  }
  if (row.artifact && row.artifact.exists === false) {
    bits.push("原文件已不在");
  }
  return bits.join(" · ");
}

export interface TurnEventPayload {
  sessionKey?: unknown;
  stream?: unknown;
  state?: unknown;
  data?: { phase?: unknown } | null;
}

// A `pinkie:gateway-event` that ends a turn of `session`: agent lifecycle
// end/error, or chat state final. Events carrying another session's key
// (child sessions included) don't count; events without a key do.
export function isTurnEnd(
  name: unknown,
  payload: TurnEventPayload | null | undefined,
  session: string,
): boolean {
  if (!payload || (name !== "agent" && name !== "chat")) {
    return false;
  }
  const key = String(payload.sessionKey || "");
  if (key && key !== session) {
    return false;
  }
  const phase = payload.data?.phase;
  return (
    (payload.stream === "lifecycle" && (phase === "end" || phase === "error")) ||
    (name === "chat" && payload.state === "final")
  );
}
