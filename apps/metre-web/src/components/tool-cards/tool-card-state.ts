// Pure state machine: tool-call / command-output collapse cards (K8-3).
//
// Projects one event-turn's tool invocation into a four-state card view
// model (running / done / failed / rejected), derives a short Chinese label
// for the tool kind, and protects long stdout/stderr output with a
// line-count + byte-length truncation guard so neither the DOM nor the copy
// clipboard ever receives an unbounded blob. No DOM, no gateway access, no
// third-party brand names, zero dependency on `ui/src/**` or sibling PR
// territory (`../panes/`, `../thread/`, `../../state/`, `../approval/`,
// `metre-app.ts`, legacy Control UI).
//
// Design contract: a card defaults to collapsed and never auto-expands --
// expansion is a deliberate user action (keyboard or pointer) surfaced by
// the thin Lit shell in `metre-tool-card.ts`. `redactCardOutputForCopy`
// guards the one path that leaves the card (clipboard), so a credential-
// shaped token embedded in a command or its stdout never copies out intact
// even though the on-screen (already truncated) text is shown as-is.

/** The four states a tool/command card can settle into. */
export type ToolCardStatus = "running" | "done" | "failed" | "rejected";

const STATUS_LABEL: Readonly<Record<ToolCardStatus, string>> = Object.freeze({
  running: "运行中",
  done: "已完成",
  failed: "失败",
  rejected: "被拒",
});

/** Human-readable label for a card status. */
export function describeCardStatus(status: ToolCardStatus): string {
  return STATUS_LABEL[status] ?? "未知";
}

/** Coarse kind buckets for the short label shown on a card's header. */
export type ToolCardKind =
  | "read"
  | "write"
  | "delete"
  | "move"
  | "search"
  | "command"
  | "install"
  | "build"
  | "git"
  | "network"
  | "other";

const KIND_LABEL: Readonly<Record<ToolCardKind, string>> = Object.freeze({
  read: "读取",
  write: "写入",
  delete: "删除",
  move: "移动",
  search: "查找",
  command: "命令",
  install: "安装",
  build: "构建",
  git: "提交",
  network: "联网",
  other: "工具",
});

/** Human-readable label for a card kind. */
export function describeCardKind(kind: ToolCardKind): string {
  return KIND_LABEL[kind] ?? "工具";
}

const TOOL_NAME_KIND: Readonly<Record<string, ToolCardKind>> = Object.freeze({
  read: "read",
  readfile: "read",
  cat: "read",
  glob: "search",
  grep: "search",
  search: "search",
  find: "search",
  write: "write",
  writefile: "write",
  edit: "write",
  patch: "write",
  apply: "write",
  delete: "delete",
  remove: "delete",
  rm: "delete",
  move: "move",
  rename: "move",
  mv: "move",
  bash: "command",
  shell: "command",
  exec: "command",
  command: "command",
  run: "command",
  install: "install",
  npm: "install",
  pnpm: "install",
  yarn: "install",
  build: "build",
  git: "git",
  commit: "git",
  push: "git",
  pull: "git",
  fetch: "git",
  webfetch: "network",
  websearch: "network",
  http: "network",
  curl: "network",
});

/**
 * Classifies a raw tool-name string (as carried on the envelope payload,
 * e.g. `tool_call.name` or `command_output.delta.tool`) into a coarse kind
 * bucket. Case-insensitive, tolerant of a namespaced name
 * (`mcp__fs__write_file` -> `write`) by matching segments from the end
 * first, then the whole lowered string. Unrecognized or absent names fall
 * back to `other` rather than guessing.
 */
export function classifyToolKind(rawName: unknown): ToolCardKind {
  if (typeof rawName !== "string" || rawName.length === 0) {
    return "other";
  }
  const lowered = rawName.trim().toLowerCase();
  // Keep compound gateway names intact before "fetch" or "search" wins on its own.
  if (/(?:^|__|[.:])web_(?:fetch|search)$/.test(lowered)) {
    return "network";
  }
  const segments = lowered.split(/[_.:\s-]+/).filter((segment) => segment.length > 0);
  for (const segment of segments.toReversed()) {
    const kind = TOOL_NAME_KIND[segment];
    if (kind) {
      return kind;
    }
  }
  return TOOL_NAME_KIND[lowered] ?? "other";
}

/** Maximum lines of stdout/stderr text kept for display; the tail beyond this is dropped. */
export const OUTPUT_MAX_LINES = 500;
/** Maximum characters of stdout/stderr text kept for display. */
export const OUTPUT_MAX_CHARS = 20_000;

export interface TruncatedOutput {
  readonly text: string;
  readonly truncated: boolean;
  readonly originalLines: number;
  readonly originalChars: number;
}

/**
 * Clamps raw tool/command output to `OUTPUT_MAX_LINES` lines and
 * `OUTPUT_MAX_CHARS` characters (the first N lines/chars are kept -- the
 * head of a long build or test log is almost always more useful than its
 * tail, and consistently keeping the head avoids a view that silently
 * reflows as more output streams in). Never throws; a non-string input
 * clamps to an empty, non-truncated result.
 */
export function truncateCardOutput(raw: unknown): TruncatedOutput {
  if (typeof raw !== "string" || raw.length === 0) {
    return { text: "", truncated: false, originalLines: 0, originalChars: 0 };
  }
  const lines = raw.split("\n");
  const originalLines = lines.length;
  const originalChars = raw.length;
  let text = raw;
  let truncated = false;
  if (lines.length > OUTPUT_MAX_LINES) {
    text = lines.slice(0, OUTPUT_MAX_LINES).join("\n");
    truncated = true;
  }
  if (text.length > OUTPUT_MAX_CHARS) {
    // A supplementary code point starts at the last retained code unit: omit both halves.
    const splitsPair = (text.codePointAt(OUTPUT_MAX_CHARS - 1) ?? 0) > 0xffff;
    text = text.slice(0, splitsPair ? OUTPUT_MAX_CHARS - 1 : OUTPUT_MAX_CHARS);
    truncated = true;
  }
  return { text, truncated, originalLines, originalChars };
}

// Patterns matched when redacting output bound for the clipboard. Mirrors
// the shapes already guarded elsewhere in this codebase (Authorization
// Bearer headers, generic API-key-looking assignments, common vendor token
// prefixes) without importing any gateway/logging module -- this file stays
// dependency-free per the directory-isolation rule for this PR.
const REDACT_PATTERNS: readonly RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi,
  /\b(?:api[_-]?key|token|secret|password|passwd)\s*[:=]\s*["']?[^\s"']{4,}["']?/gi,
  /\bsk-[A-Za-z0-9]{16,}\b/gi,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/gi,
];
const REDACTED_PLACEHOLDER = "[已脱敏]";

/**
 * Redacts credential-shaped substrings before card output is copied to the
 * clipboard. Applied only on the copy path -- the on-screen (already
 * line/char-truncated) text is left as-is, matching how this codebase's
 * chat message copy guard treats on-screen vs. copied text as separate
 * concerns.
 */
export function redactCardOutputForCopy(text: string): string {
  let result = text;
  for (const pattern of REDACT_PATTERNS) {
    result = result.replace(pattern, REDACTED_PLACEHOLDER);
  }
  return result;
}

export interface ToolCardView {
  readonly id: string;
  readonly kind: ToolCardKind;
  readonly kindLabel: string;
  readonly status: ToolCardStatus;
  readonly statusLabel: string;
  readonly title: string;
  readonly output: TruncatedOutput;
  /** Cards never auto-expand; this is always `false` on a freshly built view. */
  readonly expanded: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readString(payload: unknown, key: string): string | null {
  if (!isRecord(payload)) {
    return null;
  }
  const value = payload[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

const STATUS_FROM_RAW: Readonly<Record<string, ToolCardStatus>> = Object.freeze({
  running: "running",
  in_progress: "running",
  pending: "running",
  started: "running",
  done: "done",
  success: "done",
  completed: "done",
  complete: "done",
  ok: "done",
  failed: "failed",
  failure: "failed",
  error: "failed",
  rejected: "rejected",
  denied: "rejected",
  cancelled: "rejected",
  canceled: "rejected",
});

/**
 * Classifies a raw status string into the four-way card status. Defaults to
 * `running` -- an unrecognized or absent status is presumed still in flight
 * rather than silently marked done.
 */
export function classifyCardStatus(rawStatus: unknown): ToolCardStatus {
  if (typeof rawStatus !== "string") {
    return "running";
  }
  return STATUS_FROM_RAW[rawStatus.toLowerCase()] ?? "running";
}

/** Antigravity retains the ACP tool update under item. Only consume its terminal status. */
function acpTerminalStatus(payload: unknown): "completed" | "failed" | null {
  if (!isRecord(payload) || payload.provider !== "antigravity" || !isRecord(payload.item)) {
    return null;
  }
  const item = payload.item;
  if (
    (item.sessionUpdate !== "tool_call" && item.sessionUpdate !== "tool_call_update") ||
    !readString(item, "toolCallId")?.trim()
  ) {
    return null;
  }
  return item.status === "completed" || item.status === "failed" ? item.status : null;
}

/** Reads the tool name used for both the card heading and category. */
function toolNameOf(payload: unknown): string | null {
  return (
    readString(payload, "toolName") ??
    readString(payload, "name") ??
    readString(payload, "command") ??
    readString(payload, "tool")
  );
}

/**
 * Builds a card's view model from one event's payload. Never throws: every
 * field is read defensively, matching this area's forward-compatibility
 * rule (the backend payload contract for tool/command_output events is not
 * yet pinned down by the gateway contract).
 */
export function buildToolCardView(id: string, payload: unknown): ToolCardView {
  const rawName = toolNameOf(payload);
  const kind = classifyToolKind(rawName);
  const rawStatus = readString(payload, "status") ?? readString(payload, "state") ?? acpTerminalStatus(payload);
  const status = classifyCardStatus(rawStatus);
  const rawOutput =
    readString(payload, "output") ??
    readString(payload, "stdout") ??
    readString(payload, "stderr") ??
    readString(payload, "text");
  return {
    id,
    kind,
    kindLabel: describeCardKind(kind),
    status,
    statusLabel: describeCardStatus(status),
    title: rawName ?? "工具调用",
    output: truncateCardOutput(rawOutput),
    expanded: false,
  };
}
