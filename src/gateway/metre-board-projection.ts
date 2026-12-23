/**
 * K8-4 总谱重做的纯事件流投影引擎。
 *
 * 只消费事件信封以及调用方传入的定型记录，不读取全局缓存、网关、磁盘或界面状态。
 * 所有结果都来自输入：字段缺失时返回空数组或 null，不补造示例数据。
 */

import type { ThreadEventEnvelope } from "./thread-events.js";

export type VoiceMark = "done" | "run" | "fail" | "wait";

export type BoardUsageSummary = {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  points: number;
};

export type BoardVoiceView = {
  threadId: string;
  parentThreadId: string | null;
  title: string;
  model: string | null;
  external: boolean;
  provider: string | null;
  mark: VoiceMark;
  status: string | null;
  doing: boolean;
  startedAt: number | null;
  endedAt: number | null;
  requestAt: number | null;
  /** 最近一次有动静的事件时间（总谱「N 没有动静」只用它，不看账本）。 */
  lastActiveAt: number | null;
  /** 正在做的事：最近启动且尚未返回的工具；声部结束、失败或等人后清空。 */
  doingText: string | null;
  /** 声部失败的一句原因（只来自事件，声部行直接显示，不再进基建错误列表）。 */
  failReason: string | null;
  usage: BoardUsageSummary;
  /** now - lastActiveAt 超过 90 秒：没动静判定，由投影算好，前端不用重复算阈值。 */
  stale: boolean;
};

export type BoardPlanStepView = {
  id: string;
  text: string;
  state: "done" | "active" | "stuck" | "pending";
};

export type BoardPendingView = {
  id: string;
  threadId: string;
  source: "user_question" | "approval";
  summary: string;
  createdAt: number | null;
};

export type BoardFileChangeView = {
  threadId: string;
  path: string;
  added: number;
  removed: number;
  at: number | null;
};

export type BoardMeasureView = {
  id: string;
  sequence: number;
  threadId: string;
  kind: string;
  label: string;
  at: number;
};

export type BoardVoiceErrorView = {
  threadId: string;
  reason: string;
  at: number;
  kind: string;
};

export type BoardInfraErrorView = {
  threadId: string;
  reason: string;
  at: number;
  kind: string;
};

export type BoardCounts = {
  total: number;
  running: number;
  done: number;
  failed: number;
  waiting: number;
  /** 已交回：声部已结束（endedAt 非空）且没有失败。 */
  returned: number;
};

/** 「此刻」状态词（不带数字）：起拍前 / 在奏 / 等你 / 休止。暂停、收住、断线不在事件流里，由前台另叠。 */
export type BoardPhase = "before" | "run" | "wait" | "rest";

/** 声部元数据只作为补充信息；用量之类的数据不会从这里回退。 */
export type BoardThreadMeta = {
  readonly threadId: string;
  readonly title?: string | null;
  readonly model?: string | null;
  readonly external?: boolean;
  readonly provider?: string | null;
  readonly parentThreadId?: string | null;
  readonly status?: string | null;
  readonly mark?: VoiceMark | null;
};

/** 与定型待答记录结构兼容（含状态字段），也兼容本模块的精简输入。 */
export type BoardPendingInput = {
  readonly id: string;
  readonly threadId: string;
  readonly source?: string | null;
  readonly state?: string | null;
  readonly summary?: string | null;
  readonly createdAt?: number | null;
  readonly payload?: unknown;
};

export type ProjectMetreBoardInput = {
  readonly events?: readonly ThreadEventEnvelope[] | null;
  readonly threads?: readonly BoardThreadMeta[] | null;
  readonly pendingRecords?: readonly BoardPendingInput[] | null;
  readonly now?: number;
};

export type MetreBoardSnapshot = {
  generatedAt: number;
  voices: BoardVoiceView[];
  plan: BoardPlanStepView[];
  pending: BoardPendingView[];
  changes: BoardFileChangeView[];
  measures: BoardMeasureView[];
  /** 只含声部（业务）错误；网关 / 存储 / 网络这类基建错误在 infraErrors。 */
  errors: BoardVoiceErrorView[];
  infraErrors: BoardInfraErrorView[];
  /** 第一次派发（start）事件的时间；没有派发事件为 null。 */
  startedAt: number | null;
  counts: BoardCounts;
  phase: BoardPhase;
  usage: BoardUsageSummary;
  rawCount: number;
  lastSequence: number;
  /** 处于 run 状态但没动静的声部个数（见 BoardVoiceView.stale）。 */
  staleVoiceCount: number;
  /** staleVoiceCount > 0：整板「没动静」判定，供总览一眼判断。 */
  stale: boolean;
};

/** 「没动静」判定阈值：声部超过这么久没有任何事件触及就算没动静。 */
export const STALE_VOICE_THRESHOLD_MS = 90_000;

type UnknownRecord = Record<string, unknown>;

type UsageAccumulator = {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  points: number;
};

type VoiceAccumulator = {
  threadId: string;
  parentThreadId: string | null;
  title: string | null;
  model: string | null;
  external: boolean;
  provider: string | null;
  mark: VoiceMark;
  status: string | null;
  startedAt: number | null;
  endedAt: number | null;
  requestAt: number | null;
  lastActiveAt: number | null;
  activeTools: Map<string, { name: string; count: number }>;
  failReason: string | null;
  usage: UsageAccumulator;
};

type PendingAccumulator = {
  id: string;
  threadId: string;
  source: "user_question" | "approval";
  summary: string;
  createdAt: number | null;
};

const MARK_RANK: Readonly<Record<VoiceMark, number>> = Object.freeze({
  done: 0,
  run: 1,
  fail: 2,
  wait: 3,
});

const CONTAINER_KEYS = [
  "args",
  "arguments",
  "input",
  "params",
  "payload",
  "result",
  "output",
  "details",
  "data",
  "error",
  "meta",
  "metadata",
] as const;

const INFRA_KIND_TOKENS = [
  "gateway",
  "disconnect",
  "network",
  "offline",
  "connection",
  "transport",
  "websocket",
  "storage",
  "persist",
  "database",
  "disk",
  "filesystem",
  "infra",
  "healthcheck",
] as const;

const INFRA_CATEGORY_TOKENS = [
  "infra",
  "infrastructure",
  "gateway",
  "storage",
  "persistence",
  "database",
  "network",
  "transport",
  "websocket",
  "connection",
  "disk",
  "filesystem",
] as const;

const INFRA_TEXT_TOKENS = [
  "gateway",
  "disconnect",
  "connection lost",
  "storage error",
  "failed to persist",
  "database error",
  "network error",
  "econnreset",
  "socket hang up",
  "网关",
  "断线",
  "掉线",
  "连接中断",
  "网络中断",
  "持久化失败",
  "数据库错误",
  "存储错误",
] as const;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function payloadOf(event: ThreadEventEnvelope): UnknownRecord {
  return isRecord(event.payload) ? event.payload : {};
}

function normalizedKind(kind: unknown): string {
  return typeof kind === "string" ? kind.toLowerCase().replace(/[^a-z0-9]/g, "") : "";
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

function readBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    const lowered = value.trim().toLowerCase();
    if (lowered === "true" || lowered === "1") {
      return true;
    }
    if (lowered === "false" || lowered === "0") {
      return false;
    }
  }
  return null;
}

function normalForMatch(value: string | null): string {
  return (value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function firstOf(
  record: UnknownRecord,
  keys: readonly string[],
  read: (value: unknown) => unknown,
): unknown {
  for (const key of keys) {
    const value = read(record[key]);
    if (value !== null && value !== undefined) {
      return value;
    }
  }
  return null;
}

function deepOf(
  record: UnknownRecord,
  keys: readonly string[],
  read: (value: unknown) => unknown,
  maxDepth = 2,
): unknown {
  const direct = firstOf(record, keys, read);
  if (direct !== null || maxDepth <= 0) {
    return direct;
  }
  for (const container of CONTAINER_KEYS) {
    const nested = record[container];
    if (isRecord(nested)) {
      const found = deepOf(nested, keys, read, maxDepth - 1);
      if (found !== null) {
        return found;
      }
    }
  }
  return null;
}

function stringOf(record: UnknownRecord, keys: readonly string[]): string | null {
  return firstOf(record, keys, readString) as string | null;
}

function deepString(record: UnknownRecord, keys: readonly string[], maxDepth = 2): string | null {
  return deepOf(record, keys, readString, maxDepth) as string | null;
}

function deepNumber(record: UnknownRecord, keys: readonly string[], maxDepth = 2): number | null {
  return deepOf(record, keys, finiteNumber, maxDepth) as number | null;
}

function deepBoolean(record: UnknownRecord, keys: readonly string[], maxDepth = 2): boolean | null {
  return deepOf(record, keys, readBoolean, maxDepth) as boolean | null;
}

function higherMark(current: VoiceMark, incoming: VoiceMark): VoiceMark {
  return MARK_RANK[incoming] > MARK_RANK[current] ? incoming : current;
}

/** lastActiveAt 只会往大走：取 event.at 与声部自己时间段字段（如 endedAt）里的最大值。 */
function touchLastActive(voice: VoiceAccumulator, candidate: number | null): void {
  if (candidate !== null && (voice.lastActiveAt === null || candidate > voice.lastActiveAt)) {
    voice.lastActiveAt = candidate;
  }
}

function emptyUsage(): UsageAccumulator {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 };
}

function usageSummary(usage: UsageAccumulator): BoardUsageSummary {
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    totalTokens: usage.totalTokens || usage.inputTokens + usage.outputTokens,
    points: usage.points,
  };
}

function addUsage(target: UsageAccumulator, part: BoardUsageSummary): void {
  target.inputTokens += part.inputTokens;
  target.outputTokens += part.outputTokens;
  target.totalTokens += part.totalTokens;
  target.points += part.points;
}

function usageFromPayload(payload: UnknownRecord): BoardUsageSummary {
  const source = isRecord(payload.usage) ? payload.usage : payload;
  const inputTokens = finiteNumber(
    firstOf(
      source,
      ["inputTokens", "input_tokens", "promptTokens", "prompt_tokens", "input", "prompt"],
      finiteNumber,
    ),
  );
  const outputTokens = finiteNumber(
    firstOf(
      source,
      [
        "outputTokens",
        "output_tokens",
        "completionTokens",
        "completion_tokens",
        "output",
        "completion",
      ],
      finiteNumber,
    ),
  );
  const totalTokens = finiteNumber(
    firstOf(source, ["totalTokens", "total_tokens", "total"], finiteNumber),
  );
  const points = finiteNumber(firstOf(source, ["points", "credits"], finiteNumber));
  const inTokens = Math.max(0, Math.trunc(inputTokens ?? 0));
  const outTokens = Math.max(0, Math.trunc(outputTokens ?? 0));
  return {
    inputTokens: inTokens,
    outputTokens: outTokens,
    totalTokens: Math.max(0, Math.trunc(totalTokens ?? inTokens + outTokens)),
    points: Math.max(0, Math.trunc(points ?? 0)),
  };
}

function usageKind(kind: string): boolean {
  return (
    kind === "usage" ||
    kind === "llmoutput" ||
    kind === "tokenusage" ||
    kind.endsWith("usage") ||
    kind.startsWith("llmoutput")
  );
}

// External turns report final usage on their terminal record, not on a
// separate usage event. Other provider updates are not billable usage.
function carriesEventUsage(kind: string, payload: UnknownRecord): boolean {
  return (
    usageKind(kind) ||
    ((kind === "turncompleted" || kind === "turnfailed") && isRecord(payload.usage))
  );
}

function planStateOf(value: unknown): BoardPlanStepView["state"] {
  const raw = readString(value) ?? "";
  const normalized = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (
    ["done", "completed", "complete", "finished", "success", "succeeded", "ok"].includes(normalized)
  ) {
    return "done";
  }
  if (["active", "inprogress", "running", "doing", "current", "working"].includes(normalized)) {
    return "active";
  }
  if (["stuck", "blocked", "failed", "fail", "error", "errored"].includes(normalized)) {
    return "stuck";
  }
  if (raw.includes("完成") || raw.includes("结束")) {
    return "done";
  }
  if (raw.includes("进行") || raw.includes("执行中")) {
    return "active";
  }
  if (raw.includes("卡") || raw.includes("失败") || raw.includes("阻塞")) {
    return "stuck";
  }
  return "pending";
}

function planStepsFrom(payload: UnknownRecord): BoardPlanStepView[] {
  let candidates: readonly unknown[] = [];
  if (Array.isArray(payload.steps)) {
    candidates = payload.steps;
  } else if (Array.isArray(payload.items)) {
    candidates = payload.items;
  } else if (isRecord(payload.plan)) {
    if (Array.isArray(payload.plan.steps)) {
      candidates = payload.plan.steps;
    } else if (Array.isArray(payload.plan.items)) {
      candidates = payload.plan.items;
    }
  } else if (Array.isArray(payload.plan)) {
    candidates = payload.plan;
  }
  const steps: BoardPlanStepView[] = [];
  for (const candidate of candidates) {
    if (!isRecord(candidate)) {
      const text = readString(candidate);
      if (text) {
        steps.push({ id: text, text, state: "pending" });
      }
      continue;
    }
    const text =
      stringOf(candidate, ["text", "title", "label", "content", "description", "step"]) ?? "";
    const id = stringOf(candidate, ["id", "stepId", "step_id", "key"]) ?? text;
    if (!id && !text) {
      continue;
    }
    const stateValue = firstOf(candidate, ["state", "status"], readString);
    steps.push({
      id: id || text,
      text,
      state: planStateOf(stateValue),
    });
  }
  return steps;
}

function pendingSourceOf(value: unknown): "user_question" | "approval" {
  const normalized = normalForMatch(readString(value));
  return normalized === "userquestion" ||
    normalized === "question" ||
    normalized === "askuser" ||
    normalized === "userasks"
    ? "user_question"
    : "approval";
}

function pendingSummaryOf(payload: UnknownRecord): string {
  return (
    deepString(
      payload,
      [
        "summary",
        "question",
        "text",
        "message",
        "prompt",
        "title",
        "description",
        "reason",
        "command",
        "toolName",
        "toolname",
      ],
      2,
    ) ?? ""
  );
}

function isStartKind(kind: string): boolean {
  return (
    kind === "start" ||
    kind === "dispatch" ||
    kind.startsWith("dispatch") ||
    kind.endsWith("started") ||
    kind.endsWith("created") ||
    kind === "runbegin" ||
    kind === "turnbegin"
  );
}

function isEndKind(kind: string): boolean {
  return (
    kind === "aborted" ||
    kind.endsWith("aborted") ||
    kind === "end" ||
    kind === "done" ||
    kind === "finished" ||
    kind === "completed" ||
    kind.endsWith("ended") ||
    kind.endsWith("completed") ||
    kind.endsWith("finished") ||
    kind.endsWith("succeeded") ||
    kind.endsWith("end")
  );
}

function isAskKind(kind: string): boolean {
  return (
    kind === "askuser" ||
    kind === "userquestion" ||
    kind === "questionasked" ||
    kind === "userasked" ||
    (kind.includes("ask") && kind.includes("user"))
  );
}

const EXTERNAL_BRIDGE_PROVIDERS = new Set(["claude", "codex", "antigravity"]);

function isExternalBridgeProvider(provider: string | null): boolean {
  return provider !== null && EXTERNAL_BRIDGE_PROVIDERS.has(provider.trim().toLowerCase());
}

function isExternalReplyKind(kind: string): boolean {
  return (
    kind.includes("external") &&
    (kind.includes("reply") ||
      kind.includes("response") ||
      kind.includes("message") ||
      kind.includes("voice") ||
      kind === "external")
  );
}

function isPendingCreatedKind(kind: string): boolean {
  return kind === "pendingrequestcreated";
}

function isPendingClearedKind(kind: string): boolean {
  return (
    kind === "pendingrequestresolved" ||
    kind === "pendingrequestcancelled" ||
    kind === "pendingrequestexpired" ||
    kind === "pendingrequestrejected"
  );
}

function isMessageReceivedKind(kind: string): boolean {
  return kind === "messagereceived" || (kind.includes("message") && kind.includes("received"));
}

function isLifecycleKind(kind: string): boolean {
  return kind === "lifecycle" || kind === "agentlifecycle";
}

function isToolActivityKind(kind: string): boolean {
  return kind === "agentthinking" || kind === "agentitem" || kind === "commandoutputdelta";
}

function lifecyclePhaseOf(payload: UnknownRecord): string {
  return normalForMatch(deepString(payload, ["phase", "state", "status"], 1));
}

function lifecycleAbortedOf(payload: UnknownRecord): boolean {
  return (
    deepBoolean(payload, ["aborted"], 1) === true ||
    ["aborted", "cancelled", "canceled"].includes(lifecyclePhaseOf(payload))
  );
}

function lifecycleSignalsOf(payload: UnknownRecord): string[] {
  const detail = isRecord(payload.detail) ? payload.detail : null;
  const data = isRecord(payload.data) ? payload.data : null;
  const candidates = [
    stringOf(payload, ["phase"]),
    stringOf(payload, ["state", "status"]),
    detail ? stringOf(detail, ["phase", "state", "status"]) : null,
    data ? stringOf(data, ["phase", "state", "status"]) : null,
  ];
  return candidates.map((value) => normalForMatch(value)).filter(Boolean);
}

function lifecycleHasSignal(payload: UnknownRecord, tokens: readonly string[]): boolean {
  return lifecycleSignalsOf(payload).some((signal) => tokens.includes(signal));
}

function lifecycleErrorOf(payload: UnknownRecord): boolean {
  return lifecycleHasSignal(payload, ["error", "failed", "failure"]);
}

function lifecycleEndedAtOf(event: ThreadEventEnvelope, payload: UnknownRecord): number {
  return (
    finiteNumber(
      deepOf(payload, ["endedAt", "ended_at", "finishedAt", "completedAt"], finiteNumber, 1),
    ) ?? event.at
  );
}

/** 明确的基础设施错误谓词：这类事件不进错误列表，也不会把声部标成失败。 */
export function isInfraErrorEvent(event: ThreadEventEnvelope): boolean {
  const kind = normalizedKind(event.kind);
  if (INFRA_KIND_TOKENS.some((token) => kind.includes(token))) {
    return true;
  }
  const payload = payloadOf(event);
  for (const key of ["infra", "infrastructure", "isInfra", "systemError", "transportError"]) {
    if (readBoolean(payload[key]) === true) {
      return true;
    }
  }
  const category = normalForMatch(
    deepString(payload, ["category", "errorCategory", "scope", "type", "code", "source", "kind"]),
  );
  if (INFRA_CATEGORY_TOKENS.some((token) => category.includes(token))) {
    return true;
  }
  const message = (
    deepString(payload, ["message", "reason", "error", "detail"]) ?? ""
  ).toLowerCase();
  return INFRA_TEXT_TOKENS.some((token) => message.includes(token));
}

function toolNameOf(payload: UnknownRecord): string | null {
  return deepString(payload, ["tool", "toolName", "tool_name", "name"], 1);
}

// The gateway sends starts, progress and results as tool_call with the phase inside data.
function toolActivityOf(threadId: string, kind: string, payload: UnknownRecord) {
  if (!kind.endsWith("toolcall") && !kind.endsWith("toolresult")) {
    return null;
  }
  const frame = payload.stream === "tool" && isRecord(payload.data) ? payload.data : payload;
  const result = kind.endsWith("toolresult") || frame.phase === "result";
  const name = toolNameOf(payload);
  const callId = stringOf(frame, ["toolCallId", "tool_call_id"]);
  const key = JSON.stringify([
    threadId,
    readString(payload.runId),
    callId,
    callId === null ? name : null,
  ]);
  return {
    key,
    name,
    result,
    identified: callId !== null,
    started: frame.phase === "start",
    update: !result && frame.phase === "update",
  };
}

function applyToolActivity(
  voice: VoiceAccumulator,
  tool: NonNullable<ReturnType<typeof toolActivityOf>>,
) {
  const active = voice.activeTools.get(tool.key);
  if (tool.result) {
    if (active && active.count > 1) {
      active.count--;
    } else {
      voice.activeTools.delete(tool.key);
    }
  } else if (tool.name !== null) {
    // Without an ID, counted starts with the same name each require a result.
    // Legacy name-only events still reorder the visible label without adding starts.
    if (!tool.identified) {
      voice.activeTools.delete(tool.key);
    }
    const count =
      !tool.identified && tool.started ? (active?.count ?? 0) + 1 : (active?.count ?? 1);
    voice.activeTools.set(tool.key, { name: tool.name, count });
  }
}

function isWriteTool(name: string | null): boolean {
  const normalized = normalForMatch(name);
  if (!normalized) {
    return false;
  }
  const readOnly = ["read", "list", "search", "grep", "glob", "view", "get", "find"];
  if (readOnly.some((token) => normalized.startsWith(token))) {
    return false;
  }
  return ["write", "edit", "patch", "apply", "replace", "save", "create", "modify", "delete"].some(
    (token) => normalized.includes(token),
  );
}

function toolFailureReason(payload: UnknownRecord): string | null {
  const success = deepBoolean(payload, ["success", "ok", "isSuccess"]);
  const isError = deepBoolean(payload, ["isError", "failed", "isFailure"]);
  const status = normalForMatch(deepString(payload, ["status", "state"], 1));
  const errorText = deepString(payload, ["error", "errorMessage", "error_message"]);
  const failed =
    success === false ||
    isError === true ||
    status === "error" ||
    status === "failed" ||
    status === "failure" ||
    errorText !== null;
  if (!failed) {
    return null;
  }
  return (
    deepString(payload, ["error", "errorMessage", "message", "reason", "detail"]) ?? "工具执行失败"
  );
}

function isBusinessErrorEvent(event: ThreadEventEnvelope, kind: string): boolean {
  if (isInfraErrorEvent(event)) {
    return false;
  }
  if (
    kind === "error" ||
    kind === "failed" ||
    kind === "agenterror" ||
    kind === "agentfailed" ||
    kind === "turnfailed" ||
    kind === "runfailed" ||
    kind === "sessionfailed" ||
    kind.endsWith("error") ||
    kind.endsWith("failed")
  ) {
    return true;
  }
  if (kind === "toolresult" || kind.endsWith("toolresult")) {
    return toolFailureReason(payloadOf(event)) !== null;
  }
  if (isLifecycleKind(kind)) {
    if (lifecycleErrorOf(payloadOf(event))) {
      return true;
    }
  }
  if (kind === "toolcall" || kind.endsWith("toolcall")) {
    return toolFailureReason(payloadOf(event)) !== null;
  }
  return false;
}

function errorReasonOf(payload: UnknownRecord): string {
  return deepString(payload, ["error", "message", "reason", "detail", "description"]) ?? "";
}

function splitLines(text: string): string[] {
  if (text.length === 0) {
    return [];
  }
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

/** 行数估算：先吃掉公共前缀与后缀，剩下的行算作本次变更。 */
export function estimateLineDelta(
  before?: string | null,
  after?: string | null,
): { added: number; removed: number } {
  const oldLines = splitLines(typeof before === "string" ? before : "");
  const newLines = splitLines(typeof after === "string" ? after : "");
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  return {
    added: newLines.length - prefix - suffix,
    removed: oldLines.length - prefix - suffix,
  };
}

function countDiffLines(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) {
      added += 1;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      removed += 1;
    }
  }
  return { added, removed };
}

function pathFromDiff(diff: string): string | null {
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      const candidate = line.slice(4).trim().split("\t")[0];
      if (candidate && candidate !== "/dev/null") {
        return candidate.replace(/^b\//, "");
      }
    }
  }
  return "__diff__";
}

function changeCountsFromPayload(payload: UnknownRecord): { added: number; removed: number } {
  const explicitAdded = deepNumber(payload, [
    "added",
    "additions",
    "insertions",
    "addedLines",
    "linesAdded",
  ]);
  const explicitRemoved = deepNumber(payload, [
    "removed",
    "deletions",
    "removedLines",
    "linesRemoved",
  ]);
  if (explicitAdded !== null && explicitRemoved !== null) {
    return {
      added: Math.max(0, Math.trunc(explicitAdded)),
      removed: Math.max(0, Math.trunc(explicitRemoved)),
    };
  }
  const delta = estimateLineDelta(
    deepString(payload, ["before", "oldContent", "previous", "old"], 1),
    deepString(payload, ["after", "newContent", "content", "new"], 1),
  );
  const diff = deepString(payload, ["patch", "diff"], 1);
  if (explicitAdded === null && explicitRemoved === null && diff !== null) {
    return countDiffLines(diff);
  }
  return {
    added: explicitAdded === null ? delta.added : Math.max(0, Math.trunc(explicitAdded)),
    removed: explicitRemoved === null ? delta.removed : Math.max(0, Math.trunc(explicitRemoved)),
  };
}

function changeFromEvent(event: ThreadEventEnvelope, kind: string): BoardFileChangeView | null {
  const payload = payloadOf(event);
  const pathKeys = ["path", "file", "filePath", "file_path", "filename"];
  const diff = deepString(payload, ["patch", "diff", "content"], 1);
  const isPatchEvent =
    kind.includes("agentpatch") || (kind.includes("patch") && !kind.includes("tool"));
  const isWriteToolEvent =
    (kind === "toolcall" || kind === "toolresult" || kind.includes("tool")) &&
    isWriteTool(toolNameOf(payload));
  if (!isPatchEvent && !isWriteToolEvent) {
    return null;
  }
  const explicitPath = deepString(payload, pathKeys, isPatchEvent ? 1 : 2);
  const path = explicitPath ?? (diff !== null ? pathFromDiff(diff) : null);
  if (path === null) {
    return null;
  }
  const counts = changeCountsFromPayload(payload);
  return {
    threadId: event.threadId,
    path,
    added: counts.added,
    removed: counts.removed,
    at: finiteNumber(event.at),
  };
}

function measureLabel(event: ThreadEventEnvelope, kind: string): string | null {
  if (isInfraErrorEvent(event)) {
    return null;
  }
  if (isLifecycleKind(kind)) {
    const payload = payloadOf(event);
    if (lifecycleErrorOf(payload)) {
      return "错误";
    }
    if (
      lifecycleAbortedOf(payload) ||
      lifecycleHasSignal(payload, ["end", "ended", "done", "completed", "finished"])
    ) {
      return "结束";
    }
    if (lifecycleHasSignal(payload, ["waiting", "interrupted", "queued"])) {
      return "等待";
    }
    if (lifecycleHasSignal(payload, ["start", "started", "running", "inprogress"])) {
      return "派发";
    }
  }
  if (isStartKind(kind)) {
    return "派发";
  }
  if (isAskKind(kind)) {
    return "提问";
  }
  if (isExternalReplyKind(kind)) {
    return "外部回复";
  }
  if (isBusinessErrorEvent(event, kind)) {
    return "错误";
  }
  if (kind === "toolcall" || kind.endsWith("toolcall")) {
    return "工具调用";
  }
  if (kind === "toolresult" || kind.endsWith("toolresult")) {
    return "工具结果";
  }
  if (kind === "planupdated") {
    return "计划更新";
  }
  if (kind === "agentpatch" || kind.includes("patch")) {
    return "文件变更";
  }
  if (kind === "pendingrequestcreated") {
    return "等待答复";
  }
  if (isEndKind(kind)) {
    return "结束";
  }
  return null;
}

function emptySnapshot(now: number): MetreBoardSnapshot {
  return {
    generatedAt: now,
    voices: [],
    plan: [],
    pending: [],
    changes: [],
    measures: [],
    errors: [],
    infraErrors: [],
    startedAt: null,
    counts: { total: 0, running: 0, done: 0, failed: 0, waiting: 0, returned: 0 },
    phase: "before",
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 },
    rawCount: 0,
    lastSequence: 0,
    staleVoiceCount: 0,
    stale: false,
  };
}

function sortedEvents(
  events: readonly ThreadEventEnvelope[] | null | undefined,
): ThreadEventEnvelope[] {
  if (!Array.isArray(events)) {
    return [];
  }
  return events
    .map((event, index) => ({ event, index }))
    .filter((entry) => isRecord(entry.event))
    .toSorted((left, right) => {
      const leftSequence = finiteNumber(left.event.sequence) ?? 0;
      const rightSequence = finiteNumber(right.event.sequence) ?? 0;
      return leftSequence - rightSequence || left.index - right.index;
    })
    .map((entry) => entry.event);
}

function projectPending(
  events: readonly ThreadEventEnvelope[],
  pendingRecords: readonly BoardPendingInput[] | null | undefined,
): BoardPendingView[] {
  const byId = new Map<string, PendingAccumulator>();
  const recordList = Array.isArray(pendingRecords) ? pendingRecords : [];
  for (const record of recordList) {
    if (!isRecord(record)) {
      continue;
    }
    const id = stringOf(record, ["id", "requestId"]);
    const threadId = stringOf(record, ["threadId", "thread_id"]);
    if (id === null || threadId === null || byId.has(id)) {
      continue;
    }
    const state = normalForMatch(stringOf(record, ["state", "status"]));
    if (state && state !== "pending") {
      continue;
    }
    const nested = isRecord(record.payload) ? record.payload : {};
    byId.set(id, {
      id,
      threadId,
      source: pendingSourceOf(record.source ?? nested.source),
      summary:
        stringOf(record, ["summary"]) ?? (pendingSummaryOf(nested) || pendingSummaryOf(record)),
      createdAt: finiteNumber(record.createdAt) ?? finiteNumber(nested.createdAt),
    });
  }

  for (const event of events) {
    const kind = normalizedKind(event.kind);
    const payload = payloadOf(event);
    if (
      isPendingCreatedKind(kind) ||
      isAskKind(kind) ||
      kind === "userquestion" ||
      kind === "approvalrequested"
    ) {
      const id =
        deepString(payload, ["id", "requestId", "request_id", "questionId"], 1) ??
        (isAskKind(kind) || kind === "userquestion" ? `ask:${event.id}` : null);
      if (id === null || byId.has(id)) {
        continue;
      }
      const threadId = deepString(payload, ["threadId", "thread_id"], 1) ?? event.threadId;
      byId.set(id, {
        id,
        threadId,
        source:
          isAskKind(kind) || kind === "userquestion"
            ? "user_question"
            : pendingSourceOf(payload.source),
        summary: pendingSummaryOf(payload),
        createdAt:
          finiteNumber(deepOf(payload, ["createdAt", "created_at", "at"], finiteNumber, 1)) ??
          finiteNumber(deepOf(payload, ["createdAtMs", "ts"], finiteNumber, 1)) ??
          event.at,
      });
    } else if (isPendingClearedKind(kind)) {
      const id = deepString(payload, ["id", "requestId", "request_id"], 1);
      if (id !== null) {
        byId.delete(id);
      }
    } else if (isMessageReceivedKind(kind)) {
      const threadId = deepString(payload, ["threadId", "thread_id"], 1) ?? event.threadId;
      for (const [id, pending] of byId) {
        if (pending.threadId === threadId && pending.source === "user_question") {
          byId.delete(id);
        }
      }
    } else if (kind === "approvalrequest") {
      const id = deepString(payload, ["requestId", "request_id", "id"], 1);
      if (id === null) {
        continue;
      }
      const status = normalForMatch(stringOf(payload, ["status", "state"]));
      if (status && status !== "pending") {
        byId.delete(id);
        continue;
      }
      if (!byId.has(id)) {
        const threadId = deepString(payload, ["threadId", "thread_id"], 1) ?? event.threadId;
        byId.set(id, {
          id,
          threadId,
          source: pendingSourceOf(payload.source),
          summary:
            pendingSummaryOf(payload) || deepString(payload, ["tool", "toolCall"], 1) || "等待审批",
          createdAt:
            finiteNumber(deepOf(payload, ["createdAt", "created_at", "at"], finiteNumber, 1)) ??
            event.at,
        });
      }
    } else if (kind === "pendingrequest") {
      const record = isRecord(event.payload) ? event.payload : {};
      const state = normalForMatch(stringOf(record, ["state", "status"]));
      const id = stringOf(record, ["id", "requestId"]);
      if (id === null) {
        continue;
      }
      if (state && state !== "pending") {
        byId.delete(id);
        continue;
      }
      if (!byId.has(id)) {
        const nested = isRecord(record.payload) ? record.payload : {};
        byId.set(id, {
          id,
          threadId: stringOf(record, ["threadId", "thread_id"]) ?? event.threadId,
          source: pendingSourceOf(record.source ?? nested.source),
          summary:
            stringOf(record, ["summary"]) ?? (pendingSummaryOf(nested) || pendingSummaryOf(record)),
          createdAt: finiteNumber(record.createdAt) ?? event.at,
        });
      }
    }
  }

  return [...byId.values()]
    .toSorted(
      (left, right) =>
        (left.createdAt ?? Number.POSITIVE_INFINITY) -
          (right.createdAt ?? Number.POSITIVE_INFINITY) || left.id.localeCompare(right.id),
    )
    .map((entry) => Object.assign({}, entry));
}

/** 侧栏徽标计数：与总谱的待答项共用同一段投影逻辑，不会两边不同数。 */
export function countPendingQuestionsFromEvents(
  events: readonly ThreadEventEnvelope[] | null | undefined,
  pendingRecords?: readonly BoardPendingInput[] | null,
): number {
  return projectPending(sortedEvents(events), pendingRecords).filter(
    (pending) => pending.source === "user_question",
  ).length;
}

/** 后台引擎声部条：与总谱共用同一段声部投影逻辑，只筛出外部声部。 */
export function projectExternalVoicesFromEvents(
  events: readonly ThreadEventEnvelope[] | null | undefined,
  threads?: readonly BoardThreadMeta[] | null,
): readonly BoardVoiceView[] {
  const snapshot = projectMetreBoardFromEvents({ events, threads });
  return snapshot.voices.filter((voice) => voice.external);
}

export function projectMetreBoardFromEvents(
  input: ProjectMetreBoardInput | null | undefined,
): MetreBoardSnapshot {
  const now = finiteNumber(input?.now) ?? Date.now();
  const events = sortedEvents(input?.events);
  if (events.length === 0 && !(input?.pendingRecords && input.pendingRecords.length > 0)) {
    return emptySnapshot(now);
  }

  const voices = new Map<string, VoiceAccumulator>();
  // Only observed terminal calls in this replay; an earlier start can already be out of the window.
  const settledToolCalls = new Set<string>();
  const planUpdates: ThreadEventEnvelope[] = [];
  const measures: BoardMeasureView[] = [];
  const changes: BoardFileChangeView[] = [];
  const errors: BoardVoiceErrorView[] = [];
  const infraErrors: BoardInfraErrorView[] = [];
  let boardStartedAt: number | null = null;
  const usage = emptyUsage();

  function voiceFor(threadId: string): VoiceAccumulator {
    const existing = voices.get(threadId);
    if (existing) {
      return existing;
    }
    const created: VoiceAccumulator = {
      threadId,
      parentThreadId: null,
      title: null,
      model: null,
      external: false,
      provider: null,
      mark: "done",
      status: null,
      startedAt: null,
      endedAt: null,
      requestAt: null,
      lastActiveAt: null,
      activeTools: new Map(),
      failReason: null,
      usage: emptyUsage(),
    };
    voices.set(threadId, created);
    return created;
  }

  for (const event of events) {
    const kind = normalizedKind(event.kind);
    const payload = payloadOf(event);
    const infra = isInfraErrorEvent(event);
    const tool = toolActivityOf(event.threadId, kind, payload);
    if (tool?.identified) {
      if (tool.result) {
        // Includes filtered infra results, even if no visible voice has been created yet.
        settledToolCalls.add(tool.key);
      } else if (tool.started && !infra) {
        settledToolCalls.delete(tool.key);
      }
    }

    const eventUsage =
      !infra && carriesEventUsage(kind, payload) ? usageFromPayload(payload) : null;
    if (eventUsage) {
      addUsage(usage, eventUsage);
    }
    if (kind === "planupdated") {
      planUpdates.push(event);
    }

    const label = measureLabel(event, kind);
    if (label !== null) {
      measures.push({
        id: event.id || `measure:${event.sequence}:${event.threadId}`,
        sequence: finiteNumber(event.sequence) ?? 0,
        threadId: event.threadId,
        kind: event.kind,
        label,
        at: event.at,
      });
    }

    const change = changeFromEvent(event, kind);
    if (change !== null) {
      changes.push(change);
    }

    if (isBusinessErrorEvent(event, kind)) {
      errors.push({
        threadId: event.threadId,
        reason: errorReasonOf(payload),
        at: event.at,
        kind: event.kind,
      });
    }

    if (infra) {
      // A filtered result can still settle a known call, without creating or failing a voice.
      const existing = voices.get(event.threadId);
      if (existing && tool?.result) {
        applyToolActivity(existing, tool);
      }
      // 基建错误单独成列：不进声部错误、不改声部记号、不算用量。
      if (
        /error|fail|disconnect|offline|lost|reset|timeout/.test(kind) ||
        deepString(payload, ["error", "errorMessage"]) !== null
      ) {
        infraErrors.push({
          threadId: event.threadId,
          reason: errorReasonOf(payload) || event.kind,
          at: event.at,
          kind: event.kind,
        });
      }
      continue;
    }
    if (
      boardStartedAt === null &&
      (isStartKind(kind) ||
        (isLifecycleKind(kind) &&
          lifecycleHasSignal(payload, ["start", "started", "running", "inprogress"])))
    ) {
      boardStartedAt = event.at;
    }

    const voiceRelated =
      isStartKind(kind) ||
      isEndKind(kind) ||
      isLifecycleKind(kind) ||
      isAskKind(kind) ||
      isExternalReplyKind(kind) ||
      isToolActivityKind(kind) ||
      isPendingCreatedKind(kind) ||
      isPendingClearedKind(kind) ||
      isMessageReceivedKind(kind) ||
      isBusinessErrorEvent(event, kind) ||
      eventUsage !== null ||
      kind === "planupdated" ||
      kind.includes("patch") ||
      kind.includes("tool") ||
      kind === "assistantmessage" ||
      kind === "approvalrequest" ||
      kind === "backgroundwork" ||
      kind === "providerturnupdated" ||
      kind === "providerthreadupdated" ||
      kind === "pendingrequest";
    if (!voiceRelated || !event.threadId) {
      continue;
    }
    const voice = voiceFor(event.threadId);
    touchLastActive(voice, finiteNumber(event.at));

    const parent = deepString(payload, ["parentThreadId", "parent_thread_id", "parentId"], 1);
    if (parent !== null) {
      voice.parentThreadId = parent;
    }
    const title = stringOf(payload, ["title", "name", "subject"]);
    if (title !== null) {
      voice.title = title;
    }
    const model = deepString(payload, ["model", "modelId", "model_id"], 1);
    if (model !== null) {
      voice.model = model;
    }
    const provider = deepString(payload, ["provider", "providerId", "provider_id"], 1);
    if (provider !== null) {
      voice.provider = provider;
    }
    const status =
      stringOf(payload, ["status", "state"]) ??
      (isLifecycleKind(kind) ? stringOf(payload, ["phase"]) : null);
    if (status !== null) {
      voice.status = status;
    }
    const explicitExternal = deepBoolean(payload, ["external", "isExternal"], 1);
    if (
      explicitExternal === true ||
      isExternalReplyKind(kind) ||
      kind.includes("external") ||
      (explicitExternal !== false && isExternalBridgeProvider(provider))
    ) {
      voice.external = true;
    }
    if (voice.startedAt === null) {
      voice.startedAt =
        finiteNumber(
          deepOf(payload, ["startedAt", "started_at", "createdAt", "timestamp"], finiteNumber, 1),
        ) ?? event.at;
    }

    const activityState = normalForMatch(stringOf(payload, ["status", "state"]));
    if (
      isAskKind(kind) ||
      isPendingCreatedKind(kind) ||
      (kind === "pendingrequest" && (!activityState || activityState === "pending")) ||
      (kind === "approvalrequest" && (!activityState || activityState === "pending"))
    ) {
      voice.mark = higherMark(voice.mark, "wait");
      voice.requestAt = event.at;
    }
    if (
      isExternalReplyKind(kind) ||
      isToolActivityKind(kind) ||
      isStartKind(kind) ||
      kind === "assistantmessage" ||
      kind === "toolcall" ||
      kind.endsWith("toolcall") ||
      (kind === "providerturnupdated" &&
        (activityState === "running" || activityState === "inprogress"))
    ) {
      voice.mark = higherMark(voice.mark, "run");
    }
    if (isLifecycleKind(kind)) {
      if (lifecycleErrorOf(payload) || isBusinessErrorEvent(event, kind)) {
        voice.mark = higherMark(voice.mark, "fail");
      }
      if (
        lifecycleAbortedOf(payload) ||
        lifecycleHasSignal(payload, ["end", "ended", "done", "completed", "finished"])
      ) {
        voice.mark = higherMark(voice.mark, "done");
        voice.endedAt = lifecycleEndedAtOf(event, payload);
        touchLastActive(voice, voice.endedAt);
      } else if (lifecycleHasSignal(payload, ["waiting", "interrupted", "queued"])) {
        voice.mark = higherMark(voice.mark, "wait");
      } else if (lifecycleHasSignal(payload, ["start", "started", "running", "inprogress"])) {
        voice.mark = higherMark(voice.mark, "run");
      }
    }
    if (isBusinessErrorEvent(event, kind)) {
      voice.mark = higherMark(voice.mark, "fail");
      voice.failReason = errorReasonOf(payload) || voice.failReason || "出错";
    }
    // A keyed update can recover an evicted start, but cannot revive an observed result.
    if (tool && (!tool.update || (tool.identified && !settledToolCalls.has(tool.key)))) {
      applyToolActivity(voice, tool);
    }
    if (isEndKind(kind)) {
      voice.mark = higherMark(voice.mark, "done");
      voice.endedAt = lifecycleEndedAtOf(event, payload);
      touchLastActive(voice, voice.endedAt);
    }
    if (eventUsage) {
      addUsage(voice.usage, eventUsage);
    }
  }

  const threadMetas = Array.isArray(input?.threads) ? input.threads : [];
  for (const meta of threadMetas) {
    if (!isRecord(meta)) {
      continue;
    }
    const threadId = stringOf(meta, ["threadId", "thread_id", "id"]);
    if (threadId === null) {
      continue;
    }
    const voice = voiceFor(threadId);
    const title = stringOf(meta, ["title", "name"]);
    if (title !== null) {
      voice.title = title;
    }
    const model = stringOf(meta, ["model", "modelId"]);
    if (model !== null) {
      voice.model = model;
    }
    const provider = stringOf(meta, ["provider", "providerId"]);
    if (provider !== null && voice.provider === null) {
      voice.provider = provider;
    }
    const parent = stringOf(meta, ["parentThreadId", "parent_thread_id", "parentId"]);
    if (parent !== null) {
      voice.parentThreadId = parent;
    }
    const status = stringOf(meta, ["status", "state"]);
    if (status !== null) {
      voice.status = status;
    }
    if (readBoolean(meta.external) === true) {
      voice.external = true;
    } else if (readBoolean(meta.external) !== false && isExternalBridgeProvider(provider)) {
      voice.external = true;
    }
    const mark = meta.mark;
    if (mark === "wait" || mark === "fail" || mark === "run" || mark === "done") {
      voice.mark = higherMark(voice.mark, mark);
    }
  }

  // 只有定型待答记录、没有线程事件时（例如打开会话前就已挂起的审批），事件循环
  // 不会建出声部；按待答项补一个「等你」声部，否则总谱把它当成已完成/不显示。
  const pendingViews = projectPending(events, input?.pendingRecords);
  for (const pending of pendingViews) {
    const voice = voiceFor(pending.threadId);
    voice.mark = higherMark(voice.mark, "wait");
    if (voice.requestAt === null && pending.createdAt !== null) {
      voice.requestAt = pending.createdAt;
    }
  }

  const voiceViews: BoardVoiceView[] = [...voices.values()].map((entry) => ({
    threadId: entry.threadId,
    parentThreadId: entry.parentThreadId,
    title: entry.title ?? "新会话",
    model: entry.model,
    external: entry.external,
    provider: entry.provider,
    mark: entry.mark,
    status: entry.status,
    doing: entry.mark === "run" && entry.endedAt === null,
    startedAt: entry.startedAt,
    endedAt: entry.endedAt,
    requestAt: entry.requestAt,
    lastActiveAt: entry.lastActiveAt,
    doingText:
      entry.mark === "run" && entry.endedAt === null
        ? ([...entry.activeTools.values()].at(-1)?.name ?? null)
        : null,
    failReason: entry.mark === "fail" ? entry.failReason : null,
    usage: usageSummary(entry.usage),
    stale:
      entry.mark === "run" &&
      entry.lastActiveAt !== null &&
      now - entry.lastActiveAt > STALE_VOICE_THRESHOLD_MS,
  }));
  const staleVoiceCount = voiceViews.filter((voice) => voice.stale).length;
  // 标记取最高优先级，所以已结束（endedAt 非空）的声部即使记号仍是 run 也不算在奏。
  const settled = (v: BoardVoiceView) => v.endedAt !== null && v.mark === "run";
  const counts: BoardCounts = {
    total: voiceViews.length,
    running: voiceViews.filter((v) => v.mark === "run" && !settled(v)).length,
    done: voiceViews.filter((v) => v.mark === "done" || settled(v)).length,
    failed: voiceViews.filter((v) => v.mark === "fail").length,
    waiting: voiceViews.filter((v) => v.mark === "wait").length,
    returned: voiceViews.filter((v) => v.endedAt !== null && v.mark !== "fail").length,
  };
  const phase: BoardPhase =
    pendingViews.length > 0
      ? "wait"
      : counts.running > 0
        ? "run"
        : voiceViews.length === 0 || boardStartedAt === null
          ? "before"
          : "rest";

  const lastPlanUpdate = planUpdates[planUpdates.length - 1];
  const plan = lastPlanUpdate ? planStepsFrom(payloadOf(lastPlanUpdate)) : [];

  return {
    generatedAt: now,
    voices: voiceViews,
    plan,
    pending: pendingViews,
    changes,
    measures,
    errors,
    infraErrors,
    startedAt: boardStartedAt,
    counts,
    phase,
    usage: usageSummary(usage),
    rawCount: events.length,
    lastSequence: events.length > 0 ? (finiteNumber(events[events.length - 1].sequence) ?? 0) : 0,
    staleVoiceCount,
    stale: staleVoiceCount > 0,
  };
}
