// C.le. multi-session board pure data layer (K6-9).
//
// Ported 1:1 from the Pinkie injection data layer: reads the session list, throttles
// list refreshes, arms the 20s watchdog, folds gateway events into "doing / waiting"
// text, and ranks rows. No DOM, no CSS, no globals: the caller injects the clock,
// timers, gateway request, event target, native bridge and tool-kind refiner.
//
// A view row carries:
//   {key, mode, modeLabel, title, state: "ask"|"run"|"queued"|"error"|"done",
//    doing, since, sinceEstimated, tokens, contextTokens, over, model, tools,
//    children, childMore}

export const MAX_VISIBLE = 12;
export const MAX_DONE = 5;
export const DONE_MS = 10 * 60_000;
export const MAX_CHILDREN = 10;
export const LIST_LIMIT = 200;
export const LIST_THROTTLE_MS = 1000;
export const WATCH_MS = 20_000;
export const BADGE_THROTTLE_MS = 5000;
export const PREVIEW_CHARS = 40;

const AGENT_MODE: Record<string, string> = {
  main: "chat",
  project: "project",
  thinking: "thinking",
  learning: "learning",
  unrestricted: "unrestricted",
  metre: "metre",
};
const MODE_LABEL: Record<string, string> = {
  chat: "唠嗑",
  project: "项目",
  thinking: "想法",
  learning: "学习",
  unrestricted: "无限制",
  metre: "Metre",
};
const TOOL_WORDS: Array<[RegExp, string]> = [
  [
    /^(?:read|workbench_read|code_search|code_refs|code_check|grep|glob|ls|find|pinkie_session_list|learning_library|clekk_memory)$/u,
    "读取",
  ],
  [/^(?:web_search|web_fetch|pinkie_search|browser|app_browser|web_gpt_activity)$/u, "搜索"],
  [/^(?:web_gpt)$/u, "网页 GPT"],
  [/^(?:write|edit|apply_patch|code_edit|multi_edit)$/u, "修改"],
  [/^(?:exec|bash|process|run_tests)$/u, "命令"],
  [/^(?:computer|computer_flow)$/u, "电脑"],
  [/^(?:pinkie_session_message)$/u, "发消息"],
  [/^(?:plan_update)$/u, "更新计划"],
  [/^(?:pinkie_session_start)$/u, "派发"],
  [/^(?:pinkie_models|pinkie_model_capability)$/u, "可用模型"],
  [/^(?:metre_memory)$/u, "项目记忆"],
];

export type SessionBoardState = "ask" | "run" | "queued" | "error" | "done";
export type SessionBoardStatus =
  | "stale-running"
  | "waiting"
  | "queued"
  | "error"
  | "running"
  | "done";

type AnyRecord = Record<string, unknown>;

export interface SessionRow {
  key: string;
  label?: string;
  displayName?: string;
  derivedTitle?: string;
  kind?: string;
  status?: string;
  hasActiveRun?: boolean;
  activeRunIds?: unknown;
  startedAt?: number;
  updatedAt?: number;
  endedAt?: number;
  lastRunError?: unknown;
  lastMessagePreview?: string;
  totalTokens?: number;
  contextTokens?: number;
  model?: string;
  activeModel?: string;
  spawnedBy?: string;
  session?: unknown;
  reason?: string;
  [extra: string]: unknown;
}

type RowKeyFields = { key?: unknown; kind?: unknown };
type RowTitleFields = { label?: unknown; displayName?: unknown; derivedTitle?: unknown };
type RowRunFields = { hasActiveRun?: unknown; status?: unknown; lastRunError?: unknown };
type RowPreviewFields = { lastMessagePreview?: unknown };
type RowStartFields = { startedAt?: unknown };

export interface SessionBoardStartedInfo {
  at: number;
  estimated: boolean;
}
export interface SessionBoardDoingInfo {
  toolName?: string;
  chat?: boolean;
  at?: number;
}
export interface SessionBoardWaitingInfo {
  id?: string;
  command?: string;
}

export interface SessionBoardLiveBag {
  doing: Map<string, SessionBoardDoingInfo>;
  waiting: Map<string, SessionBoardWaitingInfo>;
  errors: Map<string, { at: number }>;
  started: Map<string, SessionBoardStartedInfo>;
  tools?: Map<string, string[]>;
  stale: boolean;
  openedAt: number;
  expandedParents?: Set<string>;
}

export interface SessionBoardLiveInfo {
  waiting?: boolean;
  command?: string;
  toolName?: string;
  chat?: boolean;
  running?: boolean;
  error?: boolean;
  stale?: boolean;
  startedAt?: number;
  estimated?: boolean;
  openedAt?: number;
  status?: string;
  preview?: string;
}

export interface ToolKindApi {
  refine?: (kind: string, name: string, args: unknown, context: unknown) => string;
  ing?: (kind: string) => string;
  ING?: Record<string, string>;
}

export interface SessionBoardRow {
  key: string;
  title: string;
  mode: string;
  modeLabel: string;
  state: SessionBoardState;
  doing: string;
  since: number;
  sinceEstimated: boolean;
  tokens: number | undefined;
  contextTokens: number | undefined;
  over: boolean;
  model: string;
  tools: string[];
  startedAt: number;
  estimated: boolean;
  elapsed: string;
  spawnedBy: string;
  subagent: boolean;
  source: SessionRow;
}

export interface SessionBoardTopRow extends SessionBoardRow {
  childCount: number;
  runningChildren: number;
  childHint: string;
  children: SessionBoardRow[];
  childMore: number;
  expanded: boolean;
}

export interface SessionBoardView {
  rows: SessionBoardTopRow[];
  more: number;
  recent: SessionBoardTopRow[];
  offline: boolean;
  running: number;
}

export interface SessionBoardViewOptions {
  allRows?: boolean;
  expandedParents?: Set<string>;
  toolKind?: ToolKindApi | null;
}

export type SessionBoardGatewayRequest = (
  method: string,
  params?: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<unknown>;

type TimerHandle = unknown;

export interface SessionBoardEventTarget {
  addEventListener: (type: string, listener: EventListener) => void;
  removeEventListener?: (type: string, listener: EventListener) => void;
}

export interface SessionBoardNativeBridge {
  openSession?: (key: string) => unknown;
}

export interface SessionBoardDeps {
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => TimerHandle;
  clearTimeout?: (id: TimerHandle) => void;
  gwRequest?: SessionBoardGatewayRequest;
  target?: SessionBoardEventTarget | null;
  nativeBridge?: SessionBoardNativeBridge | null;
  toolKind?: ToolKindApi | null;
  badgeCount?: number;
}

export interface SessionBoard {
  start: () => Promise<SessionBoardView>;
  stop: () => void;
  view: (opts?: SessionBoardViewOptions) => SessionBoardView;
  subscribe: (fn: (view: SessionBoardView) => void) => () => void;
  open: (key: string) => unknown;
  usage: (key: string) => Promise<{ cost: number | undefined }>;
  dispose: () => void;
  isOpen: () => boolean;
  requestList: () => void;
  readList: () => Promise<void>;
  toggleChildren: (key: string) => SessionBoardView;
  refreshBadge: () => Promise<number>;
  handleGateway: (detail: unknown) => void;
  handleLost: () => void;
  handleReady: () => Promise<void>;
}

function asRecord(value: unknown): AnyRecord {
  return value && typeof value === "object" ? (value as AnyRecord) : {};
}

export function agentOf(key: unknown): string {
  return /^agent:([^:]+):/u.exec(String(key || ""))?.[1] || "";
}

export function modeOf(key: unknown): string {
  return AGENT_MODE[agentOf(key)] || "";
}

export function modeLabel(key: unknown): string {
  return MODE_LABEL[modeOf(key)] || "";
}

export function titleOf(row: RowTitleFields = {}): string {
  for (const candidate of [row.label, row.displayName, row.derivedTitle]) {
    const value = String(candidate || "").trim();
    if (value && !/^agent:[a-z0-9_-]+:/i.test(value)) {
      return value;
    }
  }
  return "新会话";
}

export function isSubagent(row: RowKeyFields | null | undefined): boolean {
  return String(row?.key || "").includes(":subagent:") || String(row?.kind || "") === "subagent";
}

/** Plain-text board-preview formatting; not an HTML sanitizer or a command formatter. */
export function stripMarkdown(text: unknown): string {
  let s = String(text || "");
  if (!s) {
    return "";
  }
  // Code fences: strip fence lines / markers, keep inner code text.
  s = s.replace(/(?:^|\n)[ \t]*(?:`{3,}|~{3,})[^\n]*\n?/g, "\n");
  s = s.replace(/(?:`{3,}|~{3,})[a-zA-Z0-9_-]*/g, " ");
  // Markdown tables: remove divider rows (both multiline and pre-collapsed single-line).
  s = s.replace(
    /(?:^|\n)[ \t]*\|?(?:[ \t]*:?-{2,}:?[ \t]*\|)+[ \t]*:?-{2,}:?[ \t]*\|?[ \t]*(?=\n|$)/g,
    "\n",
  );
  s = s.replace(/\|\s*:?-{2,}:?(?:\s*\|\s*:?-{2,}:?)*(?:\s*\|\s*-*)?\s*\|?/g, " ");
  s = s.replace(/\|\s*-+\s*$/g, "");
  // Images & links: ![alt](url) -> alt, [text](url) -> text.
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  // Headings, blockquotes, horizontal rules at line starts.
  s = s.replace(/(?:^|\n)[ \t]{0,3}#{1,6}[ \t]+/g, "\n");
  s = s.replace(/(?:^|\n)[ \t]{0,3}(?:>[ \t]?)+/g, "\n");
  s = s.replace(/(?:^|\n)[ \t]*(?:[-*_][ \t]*){3,}(?=\n|$)/g, "\n");
  // Table pipes -> readable separator; strip leading/trailing/empty pipes.
  s = s.replace(/(?:^|\n)[ \t]*\|+[ \t]*/g, "\n");
  s = s.replace(/[ \t]*\|+[ \t]*(?=\n|$)/g, "\n");
  s = s.replace(/[ \t]*\|[ \t]*(?:\|[ \t]*)*/g, " · ");
  // Inline code, bold, italic, strikethrough (and truncated trailing markers).
  s = s.replace(/`+([^`\n]+)`+/g, "$1").replace(/`+/g, "");
  s = s.replace(/(\*\*|__)(?=\S)([\s\S]+?)(?<=\S)\1/g, "$2");
  s = s.replace(/(\*\*|__)(?=\S)([\s\S]+?)(?<=\S)\1/g, "$2");
  s = s.replace(/~~(?=\S)([\s\S]+?)(?<=\S)~~/g, "$1");
  s = s.replace(/\*(?=\S)([^*\n]+?)(?<=\S)\*/g, "$1");
  s = s.replace(
    /(^|[\s(（【「『“'"：:，,。.;；!！?？])_(?=\S)([^_\n]+?)(?<=\S)_(?=$|[\s)）】」』”'"：:，,。.;；!！?？])/g,
    "$1$2",
  );
  s = s.replace(/\*\*|~~/g, "");
  return s
    .replace(/\s+/g, " ")
    .replace(/^(?:·\s*)+|(?:\s*·)+$/g, "")
    .trim();
}

export function clip(text: unknown, n = PREVIEW_CHARS): string {
  const s = String(text || "")
    .replace(/\s+/gu, " ")
    .trim();
  return s.length > n ? s.slice(0, n) : s;
}

export function toolLabel(name: unknown, toolKind?: ToolKindApi | null): string {
  const raw = String(name || "");
  if (!raw) {
    return "";
  }
  const api = toolKind || null;
  if (api) {
    const kind = typeof api.refine === "function" ? api.refine("", raw, {}, null) : "";
    const phrase =
      (kind ? (typeof api.ing === "function" ? api.ing(kind) : "") : "") ||
      (api.ING ? api.ING[kind] : "") ||
      "";
    if (phrase) {
      return String(phrase)
        .replace(/^正在/u, "")
        .replace(/^在/u, "");
    }
  }
  const hit = TOOL_WORDS.find(([re]) => re.test(raw));
  return hit ? hit[1] : raw;
}

export function describeRow(
  row: RowPreviewFields = {},
  live: SessionBoardLiveInfo = {},
  toolKind?: ToolKindApi | null,
): string {
  if (live.waiting) {
    const cmd = clip(live.command);
    return cmd ? `等你确认：${cmd}` : "等你确认";
  }
  if (live.toolName) {
    return `在用${toolLabel(live.toolName, toolKind)}`;
  }
  if (live.chat) {
    return "正在回复";
  }
  if (live.running) {
    return "在跑";
  }
  const preview = String(row.lastMessagePreview || live.preview || "").trim();
  if (/^\[system\]/iu.test(preview)) {
    return "";
  }
  if (
    /^(?:Agent failed before reply|The agent run failed before producing a reply)/iu.test(preview)
  ) {
    return "模型回复失败，请稍后重试";
  }
  return clip(stripMarkdown(preview));
}

export function isRunning(row: RowRunFields, live: SessionBoardLiveInfo = {}): boolean {
  if (live.waiting) {
    return false;
  }
  return row.hasActiveRun === true || row.status === "running" || row.status === "queued";
}

export function statusOf(row: RowRunFields, live: SessionBoardLiveInfo = {}): SessionBoardStatus {
  if (live.stale && isRunning(row, { ...live, waiting: false }) && !live.waiting) {
    return "stale-running";
  }
  if (live.waiting) {
    return "waiting";
  }
  if (row.status === "queued" || live.status === "queued") {
    return "queued";
  }
  if (live.error) {
    return "error";
  }
  if (row.status === "error" || row.lastRunError) {
    return "error";
  }
  if (isRunning(row, live)) {
    return "running";
  }
  return "done";
}

export function stateOf(status: SessionBoardStatus | string): SessionBoardState {
  if (status === "waiting") {
    return "ask";
  }
  if (status === "running" || status === "stale-running") {
    return "run";
  }
  if (status === "queued") {
    return "queued";
  }
  if (status === "error") {
    return "error";
  }
  return "done";
}

export function formatElapsed(ms: number, estimated?: boolean): string {
  if (!Number.isFinite(ms) || ms < 0) {
    return "";
  }
  const m = Math.floor(ms / 60000);
  if (estimated) {
    return `至少 ${Math.max(m, 1)} 分钟`;
  }
  const s = Math.floor((ms % 60000) / 1000);
  return m > 0 ? `${m} 分${s ? ` ${s} 秒` : ""}` : `${s} 秒`;
}

export function startOf(
  row: RowStartFields,
  live: SessionBoardLiveInfo = {},
): { at: number; estimated: boolean } | null {
  if (typeof live.startedAt === "number" && Number.isFinite(live.startedAt)) {
    return { at: live.startedAt, estimated: Boolean(live.estimated) };
  }
  if (typeof row.startedAt === "number" && Number.isFinite(row.startedAt)) {
    return {
      at: row.startedAt,
      estimated:
        Boolean(live.openedAt) &&
        typeof live.openedAt === "number" &&
        row.startedAt < live.openedAt,
    };
  }
  return null;
}

function rankOf(state: SessionBoardState): number {
  if (state === "ask") {
    return 0;
  }
  if (state === "run" || state === "queued") {
    return 1;
  }
  if (state === "error") {
    return 2;
  }
  return 3;
}

function decorate(
  row: SessionRow,
  liveBag: SessionBoardLiveBag,
  now: number,
  toolKind?: ToolKindApi | null,
): SessionBoardRow {
  const key = row.key;
  const waiting = liveBag.waiting.get(key);
  const doing = liveBag.doing.get(key) || {};
  const started = liveBag.started.get(key);
  const live: SessionBoardLiveInfo = {
    waiting: Boolean(waiting),
    command: waiting?.command || "",
    toolName: doing.toolName || "",
    chat: doing.chat === true,
    running: isRunning(row, { waiting: false }),
    error: liveBag.errors.has(key),
    stale: liveBag.stale,
    startedAt: started?.at,
    estimated: started?.estimated,
    openedAt: liveBag.openedAt,
    status: row.status,
  };
  // Kept as a no-op to mirror the source data layer exactly.
  if (live.running && !doing.toolName && !doing.chat && !waiting) {
    live.running = true;
  }
  const status = statusOf(row, live);
  const startedInfo = startOf(row, live);
  let elapsed = "";
  if (
    startedInfo &&
    (status === "running" ||
      status === "queued" ||
      status === "stale-running" ||
      status === "waiting")
  ) {
    elapsed = formatElapsed(now - startedInfo.at, Boolean(startedInfo.estimated));
  }
  const text = describeRow(
    row,
    {
      waiting: live.waiting,
      command: live.command,
      toolName: doing.toolName,
      chat: doing.chat,
      running: status === "running" || status === "queued" || status === "stale-running",
    },
    toolKind,
  );
  const state = stateOf(status);
  const tokens = Number.isFinite(Number(row.totalTokens)) ? Number(row.totalTokens) : undefined;
  const contextTokens = Number.isFinite(Number(row.contextTokens))
    ? Number(row.contextTokens)
    : undefined;
  const tools = liveBag.tools?.get(key) ?? [];
  return {
    key,
    title: titleOf(row),
    mode: modeOf(key),
    modeLabel: modeLabel(key),
    state,
    doing: status === "stale-running" ? "断线前在跑" : text,
    since: startedInfo?.at || 0,
    sinceEstimated: Boolean(startedInfo?.estimated),
    tokens,
    contextTokens,
    over: Boolean(
      tokens !== undefined &&
      contextTokens !== undefined &&
      tokens >= 0 &&
      contextTokens > 0 &&
      tokens >= contextTokens,
    ),
    model: (row.model || row.activeModel || "") as string,
    tools: tools.slice(),
    startedAt: startedInfo?.at || 0,
    estimated: Boolean(startedInfo?.estimated),
    elapsed,
    spawnedBy: (row.spawnedBy || "") as string,
    subagent: isSubagent(row),
    source: row,
  };
}

export function buildView(
  sessions: SessionRow[],
  liveBag: SessionBoardLiveBag,
  now: number,
  opts: SessionBoardViewOptions = {},
): SessionBoardView {
  const expanded = opts.expandedParents ?? liveBag.expandedParents ?? new Set<string>();
  const parents = new Map<string, SessionBoardRow[]>();
  const orphans: SessionBoardRow[] = [];
  const decorated = sessions.map((row) => decorate(row, liveBag, now, opts.toolKind));
  for (const row of decorated) {
    if (row.subagent) {
      const parentKey = row.spawnedBy || "";
      if (parentKey) {
        if (!parents.has(parentKey)) {
          parents.set(parentKey, []);
        }
        parents.get(parentKey)?.push(row);
      } else {
        orphans.push(row);
      }
      continue;
    }
    if (!parents.has(row.key)) {
      parents.set(row.key, parents.get(row.key) || []);
    }
  }
  const top: SessionBoardTopRow[] = [];
  for (const row of decorated) {
    if (row.subagent) {
      continue;
    }
    const children = (parents.get(row.key) || [])
      .slice()
      .toSorted((a, b) => (a.startedAt || a.since || 0) - (b.startedAt || b.since || 0));
    const runningKids = children.filter(
      (c) => c.state === "run" || c.state === "queued" || c.state === "ask",
    ).length;
    const shownKids = children.slice(0, MAX_CHILDREN);
    const hiddenKids = Math.max(0, children.length - MAX_CHILDREN);
    top.push({
      ...row,
      childCount: children.length,
      runningChildren: runningKids,
      childHint: runningKids
        ? `另有 ${runningKids} 个分身在跑`
        : children.length
          ? `另有 ${children.length} 个分身`
          : "",
      children: shownKids,
      childMore: hiddenKids,
      expanded: expanded.has(row.key),
    });
  }
  for (const row of orphans) {
    top.push({
      ...row,
      childCount: 0,
      runningChildren: 0,
      childHint: "",
      children: [],
      childMore: 0,
      expanded: false,
    });
  }

  const active: SessionBoardTopRow[] = [];
  const done: SessionBoardTopRow[] = [];
  for (const row of top) {
    if (row.state === "done") {
      const at = row.source.updatedAt || row.source.endedAt || 0;
      if (at && now - at <= DONE_MS) {
        done.push(row);
      }
      continue;
    }
    active.push(row);
  }
  active.sort((a, b) => {
    const d = rankOf(a.state) - rankOf(b.state);
    if (d) {
      return d;
    }
    if (rankOf(a.state) === 1) {
      return (a.since || a.startedAt || 0) - (b.since || b.startedAt || 0);
    }
    return (b.source.updatedAt || 0) - (a.source.updatedAt || 0);
  });
  done.sort((a, b) => (b.source.updatedAt || 0) - (a.source.updatedAt || 0));
  const visible = opts.allRows ? active : active.slice(0, MAX_VISIBLE);
  const hidden = active.length - visible.length;
  const running = active.filter(
    (r) => r.state === "ask" || r.state === "run" || r.state === "queued",
  ).length;
  return {
    rows: visible,
    more: hidden,
    recent: done.slice(0, MAX_DONE),
    offline: Boolean(liveBag.stale),
    running,
  };
}

function asArray(res: unknown, key: string): unknown[] {
  if (Array.isArray(res)) {
    return res;
  }
  const record = asRecord(res);
  if (Array.isArray(record[key])) {
    return record[key] as unknown[];
  }
  if (Array.isArray(record.items)) {
    return record.items as unknown[];
  }
  if (Array.isArray(record.sessions)) {
    return record.sessions as unknown[];
  }
  return [];
}

function approvalKey(item: unknown): string {
  const row = asRecord(item);
  const request = asRecord(row.request);
  return String(row.sessionKey || request.sessionKey || request.session_key || row.key || "");
}

function approvalCommand(item: unknown): string {
  const row = asRecord(item);
  const request = asRecord(row.request);
  const c = request.command ?? row.command ?? "";
  return Array.isArray(c) ? c.join(" ") : String(c || "");
}

function approvalId(item: unknown): string {
  const row = asRecord(item);
  const request = asRecord(row.request);
  return (row.id || request.id || "") as string;
}

function eventName(detail: unknown): string {
  const record = asRecord(detail);
  return String(record.event || record.name || "");
}

function eventPayload(detail: unknown): AnyRecord {
  const record = asRecord(detail);
  return record.payload && typeof record.payload === "object"
    ? (record.payload as AnyRecord)
    : record;
}

function payloadKey(payload: unknown): string {
  const record = asRecord(payload);
  const request = asRecord(record.request);
  const data = asRecord(record.data);
  return String(record.sessionKey || record.key || request.sessionKey || data.sessionKey || "");
}

function snapshotRow(payload: unknown): SessionRow | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const record = payload as AnyRecord;
  const row = (
    record.session && typeof record.session === "object"
      ? { ...(record.session as AnyRecord) }
      : { ...record }
  ) as SessionRow;
  const key = row.key || record.sessionKey;
  if (!key) {
    return null;
  }
  if (
    record.hasActiveRun === undefined &&
    record.status === undefined &&
    record.startedAt === undefined &&
    !record.session
  ) {
    return null;
  }
  row.key = String(key);
  if (record.hasActiveRun !== undefined) {
    row.hasActiveRun = record.hasActiveRun as boolean;
  }
  if (record.activeRunIds !== undefined) {
    row.activeRunIds = record.activeRunIds;
  }
  if (record.status !== undefined) {
    row.status = record.status as string;
  }
  if (record.startedAt !== undefined) {
    row.startedAt = record.startedAt as number;
  }
  if (record.updatedAt !== undefined) {
    row.updatedAt = record.updatedAt as number;
  }
  if (record.reason === "send" && !row.status) {
    row.status = "running";
  }
  return row;
}

export function createSessionBoard(deps: SessionBoardDeps = {}): SessionBoard {
  const now = deps.now ?? Date.now;
  const setTimer: (fn: () => void, ms: number) => TimerHandle =
    deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer: (id: TimerHandle) => void =
    deps.clearTimeout ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const gwRequest = deps.gwRequest;
  const target = deps.target ?? null;
  const toolKind = deps.toolKind ?? null;

  const liveBag: SessionBoardLiveBag = {
    doing: new Map(),
    waiting: new Map(),
    errors: new Map(),
    started: new Map(),
    tools: new Map(),
    stale: false,
    openedAt: 0,
    expandedParents: new Set(),
  };
  const subs = new Set<(view: SessionBoardView) => void>();
  let sessions: SessionRow[] = [];
  let opened = false;
  // An old read may settle after the same board is reopened or reconnected.
  let generation = 0;
  let listRequest = 0;
  let appliedListRequest = 0;
  // Only track events that can race the two opening snapshots.
  let pendingApprovals: { liveKeys: Set<string>; resolvedIds: Set<string> } | undefined;
  let lastEventAt = 0;
  let lastListAt = 0;
  let listTimer: TimerHandle = 0;
  let watchTimer: TimerHandle = 0;
  const badgeTimer: TimerHandle = 0;
  let lastBadgeAt = 0;
  let listQueued = false;
  const listeners: Array<[string, EventListener]> = [];

  const nativeOpen = (key: string): unknown => {
    const bridge = deps.nativeBridge ?? null;
    if (bridge && typeof bridge.openSession === "function") {
      return bridge.openSession(key);
    }
    return undefined;
  };

  function view(opts?: SessionBoardViewOptions): SessionBoardView {
    return buildView(sessions, liveBag, now(), { ...opts, toolKind });
  }

  function hasRunning(): boolean {
    return (view().running || 0) > 0;
  }

  function subscribe(fn: (view: SessionBoardView) => void): () => void {
    if (typeof fn !== "function") {
      return () => {};
    }
    subs.add(fn);
    return () => {
      subs.delete(fn);
    };
  }

  function notify(): void {
    if (!subs.size) {
      return;
    }
    const snap = view();
    // oxlint-disable-next-line unicorn/no-useless-spread -- snapshot: subscribers may unsubscribe while being notified
    for (const fn of [...subs]) {
      try {
        fn(snap);
      } catch {
        // Subscriber errors must not break the board.
      }
    }
  }

  function noteEvent(): void {
    lastEventAt = now();
    armWatch();
  }

  function armWatch(): void {
    if (watchTimer) {
      clearTimer(watchTimer);
      watchTimer = 0;
    }
    if (!opened || liveBag.stale || !hasRunning()) {
      return;
    }
    watchTimer = setTimer(() => {
      watchTimer = 0;
      if (!opened || liveBag.stale || !hasRunning()) {
        return;
      }
      if (now() - lastEventAt >= WATCH_MS) {
        // Gateway briefly unreachable: keep the old list, the next event retries.
        void readList().catch(() => {});
      } else {
        armWatch();
      }
    }, WATCH_MS);
  }

  function mergeSnapshot(row: SessionRow): void {
    if (!row?.key) {
      return;
    }
    const i = sessions.findIndex((s) => s.key === row.key);
    if (i >= 0) {
      sessions[i] = { ...sessions[i], ...row };
    } else {
      sessions.push(row);
    }
  }

  async function readList(): Promise<void> {
    if (!opened || liveBag.stale || typeof gwRequest !== "function") {
      return;
    }
    listQueued = false;
    if (listTimer) {
      clearTimer(listTimer);
      listTimer = 0;
    }
    lastListAt = now();
    const owner = generation;
    const request = ++listRequest;
    const listed = await gwRequest("sessions.list", {
      limit: LIST_LIMIT,
      includeLastMessage: true,
    });
    // Only a successful newer read supersedes an outstanding list.
    if (!opened || owner !== generation || request < appliedListRequest) {
      return;
    }
    // oxlint-disable-next-line oxc/no-map-spread -- shallow-copies each row so later mutation does not touch the listed payload
    sessions = asArray(listed, "sessions").map((s) => ({ ...(s as AnyRecord) }) as SessionRow);
    appliedListRequest = request;
    notify();
  }

  async function readApprovals(): Promise<void> {
    if (!opened || typeof gwRequest !== "function") {
      return;
    }
    const owner = generation;
    const pending = { liveKeys: new Set<string>(), resolvedIds: new Set<string>() };
    pendingApprovals = pending;
    const take = (items: unknown[]): void => {
      if (owner !== generation) {
        return;
      }
      for (const item of items) {
        const key = approvalKey(item);
        const id = approvalId(item);
        if (!key || pending.liveKeys.has(key) || pending.resolvedIds.has(id)) {
          continue;
        }
        liveBag.waiting.set(key, { id, command: approvalCommand(item) });
      }
    };
    try {
      take(asArray(await gwRequest("exec.approval.list", {}), "approvals"));
    } catch {
      // Approvals are best-effort.
    }
    if (owner !== generation) {
      return;
    }
    try {
      take(asArray(await gwRequest("plugin.approval.list", {}), "approvals"));
    } catch {
      // Approvals are best-effort.
    }
    if (opened && owner === generation) {
      pendingApprovals = undefined;
      notify();
    }
  }

  function requestList(): void {
    if (!opened || liveBag.stale) {
      return;
    }
    const wait = Math.max(0, LIST_THROTTLE_MS - (now() - lastListAt));
    if (wait === 0 && !listTimer) {
      void readList().catch(() => {});
      return;
    }
    listQueued = true;
    if (listTimer) {
      return;
    }
    listTimer = setTimer(() => {
      listTimer = 0;
      if (listQueued && opened) {
        void readList().catch(() => {});
      }
    }, wait || LIST_THROTTLE_MS);
  }

  async function start(): Promise<SessionBoardView> {
    const owner = ++generation;
    opened = true;
    liveBag.waiting.clear();
    liveBag.stale = false;
    liveBag.openedAt = now();
    lastEventAt = now();
    await Promise.all([readList(), readApprovals()]);
    if (owner !== generation) {
      return view();
    }
    armWatch();
    notify();
    return view();
  }

  function stop(): void {
    generation++;
    pendingApprovals = undefined;
    opened = false;
    if (listTimer) {
      clearTimer(listTimer);
      listTimer = 0;
    }
    if (watchTimer) {
      clearTimer(watchTimer);
      watchTimer = 0;
    }
    listQueued = false;
  }

  function markWaiting(payload: unknown): void {
    const key = payloadKey(payload);
    if (!key) {
      return;
    }
    const record = asRecord(payload);
    const request = asRecord(record.request);
    pendingApprovals?.liveKeys.add(key);
    liveBag.waiting.set(key, {
      id: (record.id || request.id || "") as string,
      command: approvalCommand(payload),
    });
  }

  function clearWaiting(payload: unknown): void {
    const record = asRecord(payload);
    const request = asRecord(record.request);
    const id = (record.id || request.id || "") as string;
    const key = payloadKey(payload);
    // A resolution may carry only an id, before the session is known locally.
    if (id) {
      pendingApprovals?.resolvedIds.add(id);
    } else if (key) {
      pendingApprovals?.liveKeys.add(key);
    }
    if (key && liveBag.waiting.has(key)) {
      const cur = liveBag.waiting.get(key);
      if (!id || !cur?.id || cur.id === id) {
        liveBag.waiting.delete(key);
      }
      return;
    }
    if (!id) {
      return;
    }
    for (const [k, v] of liveBag.waiting) {
      if (v.id === id) {
        liveBag.waiting.delete(k);
      }
    }
  }

  function onGateway(detail: unknown): void {
    if (!opened) {
      return;
    }
    try {
      const name = eventName(detail);
      const payload = eventPayload(detail);
      const data = asRecord(payload.data);
      const key = payloadKey(payload);

      if (name === "sessions.changed") {
        noteEvent();
        const row = snapshotRow(payload);
        if (row) {
          mergeSnapshot(row);
          if (
            typeof row.startedAt === "number" &&
            Number.isFinite(row.startedAt) &&
            (row.hasActiveRun || row.status === "running")
          ) {
            liveBag.started.set(row.key, {
              at: row.startedAt,
              estimated: Boolean(liveBag.openedAt && row.startedAt < liveBag.openedAt),
            });
          }
        }
        requestList();
        return;
      }
      if (name === "agent" && payload.stream === "lifecycle") {
        noteEvent();
        if (data.phase === "start") {
          const at =
            typeof data.startedAt === "number" && Number.isFinite(data.startedAt)
              ? data.startedAt
              : now();
          if (key) {
            liveBag.started.set(key, { at, estimated: false });
          }
        }
        if (data.phase === "start" || data.phase === "end" || data.phase === "error") {
          requestList();
        }
        if (data.phase === "error" && key) {
          liveBag.errors.set(key, { at: now() });
        }
        if (data.phase === "end" && key) {
          liveBag.doing.delete(key);
          liveBag.errors.delete(key);
        }
        return;
      }
      if (name === "agent" && payload.stream === "tool") {
        noteEvent();
        const tool = data.name || data.toolName || payload.name || payload.toolName || "";
        if (key && tool) {
          liveBag.doing.set(key, { toolName: String(tool), chat: false, at: now() });
          const list = liveBag.tools?.get(key) || [];
          const label = toolLabel(tool, toolKind) || String(tool);
          if (list[list.length - 1] !== label) {
            list.push(label);
          }
          liveBag.tools?.set(key, list);
        }
        notify();
        return;
      }
      if (name === "chat") {
        noteEvent();
        const state = payload.state || data.state || "";
        if (state === "delta" || data.delta || payload.delta) {
          if (key) {
            liveBag.doing.set(key, { ...liveBag.doing.get(key), chat: true, at: now() });
          }
        }
        if (state === "error" && key) {
          liveBag.errors.set(key, { at: now() });
        }
        if ((state === "final" || state === "aborted" || state === "error") && key) {
          if (state !== "error") {
            liveBag.doing.delete(key);
          }
        }
        return;
      }
      if (name === "exec.approval.requested" || name === "plugin.approval.requested") {
        noteEvent();
        markWaiting(payload);
        return;
      }
      if (name === "exec.approval.resolved" || name === "plugin.approval.resolved") {
        noteEvent();
        clearWaiting(payload);
      }
    } finally {
      notify();
    }
  }

  function onLost(): void {
    if (!opened) {
      return;
    }
    generation++;
    pendingApprovals = undefined;
    liveBag.stale = true;
    // A scheduled refresh belongs to the disconnected gateway. The fresh
    // generation reads once on ready; do not let the old timer issue RPCs.
    listQueued = false;
    if (listTimer) {
      clearTimer(listTimer);
      listTimer = 0;
    }
    if (watchTimer) {
      clearTimer(watchTimer);
      watchTimer = 0;
    }
    notify();
  }

  async function onReady(): Promise<void> {
    if (!opened) {
      return;
    }
    const owner = ++generation;
    pendingApprovals = undefined;
    liveBag.stale = false;
    liveBag.doing.clear();
    liveBag.waiting.clear();
    liveBag.errors.clear();
    liveBag.started.clear();
    liveBag.tools?.clear();
    lastEventAt = now();
    try {
      await readList();
    } catch {
      // First read after reconnect failed: the watchdog is still armed.
    }
    if (owner !== generation) {
      return;
    }
    armWatch();
    notify();
  }

  function on(type: string, fn: EventListener): void {
    if (!target || typeof target.addEventListener !== "function") {
      return;
    }
    target.addEventListener(type, fn);
    listeners.push([type, fn]);
  }
  on("pinkie:gateway-event", (event) => {
    onGateway((event as CustomEvent).detail || event);
  });
  on("laolao:sessions-changed", () => {
    if (!opened) {
      return;
    }
    noteEvent();
    requestList();
  });
  on("pinkie:sidebar-gateway-lost", onLost);
  on("pinkie:sidebar-gateway-ready", () => {
    void onReady();
  });

  async function refreshBadge(): Promise<number> {
    if (typeof gwRequest !== "function") {
      return 0;
    }
    const wait = Math.max(0, BADGE_THROTTLE_MS - (now() - lastBadgeAt));
    if (wait && lastBadgeAt) {
      return deps.badgeCount || 0;
    }
    lastBadgeAt = now();
    const listed = await gwRequest("sessions.list", {
      limit: LIST_LIMIT,
      includeLastMessage: true,
    });
    const rows = asArray(listed, "sessions").filter((s) => {
      const row = asRecord(s);
      return (
        !isSubagent(row) &&
        Boolean(row.hasActiveRun || row.status === "running" || row.status === "queued")
      );
    });
    return rows.length;
  }

  async function usage(key: string): Promise<{ cost: number | undefined }> {
    if (typeof gwRequest !== "function") {
      return { cost: undefined };
    }
    const res = await gwRequest("sessions.usage", { key }, 15000);
    const record = asRecord(res);
    if (record.cost != null) {
      return { cost: record.cost as number };
    }
    const list = Array.isArray(record.sessions) ? (record.sessions as unknown[]) : [];
    const row = list.find((item) => asRecord(item).key === key) || list[0] || null;
    const rowRecord = asRecord(row);
    const rowUsage = asRecord(rowRecord.usage);
    const cost =
      rowUsage.totalCost ??
      rowUsage.cost ??
      rowRecord.totalCost ??
      rowRecord.cost ??
      record.totalCost;
    return { cost: cost as number | undefined };
  }

  function dispose(): void {
    stop();
    subs.clear();
    if (badgeTimer) {
      clearTimer(badgeTimer);
    }
    if (target && typeof target.removeEventListener === "function") {
      for (const [type, fn] of listeners) {
        target.removeEventListener(type, fn);
      }
    }
    listeners.length = 0;
  }

  return {
    start,
    stop,
    view,
    subscribe,
    open: nativeOpen,
    usage,
    dispose,
    isOpen: () => opened,
    requestList,
    readList,
    toggleChildren(key: string): SessionBoardView {
      if (liveBag.expandedParents?.has(key)) {
        liveBag.expandedParents.delete(key);
      } else {
        liveBag.expandedParents?.add(key);
      }
      notify();
      return view();
    },
    refreshBadge,
    handleGateway: onGateway,
    handleLost: onLost,
    handleReady: onReady,
  };
}
