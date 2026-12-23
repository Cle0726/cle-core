// Pure payload parsers & Chinese formatters for rich timeline turn-items (K8-3 W2).
//
// Zero DOM access, zero gateway access, zero third-party brand names.
// Covers every structured kind in T3-EVENTS §7.2 / K8-3-gap W2:
//  - `agent_patch` (file list with added/modified/deleted status + line counts)
//  - `agent_error` (delegates to error-zh-mapper for Chinese copy & secret/path scrubbing)
//  - `agent_lifecycle` / `lifecycle` / `run.*` / `turn_completed` / `turn_failed` / `session_closed`
//  - `plan.updated` (step checklist + progress)
//  - `subagent.updated` / `subagent.*` (start / running / report / failed + clickable target key)
//  - `approval_request` / `pending_request` (compact status line)
//  - `background_work` / `continuation_cancelled` (inline hint)

import { mapError, type RawErrorInput, type UserFacingError } from "../error-boundary/error-zh-mapper.js";

export type PatchFileStatus = "added" | "modified" | "deleted";

export interface PatchFileEntry {
  readonly path: string;
  readonly status: PatchFileStatus;
  readonly insertions: number | null;
  readonly deletions: number | null;
}

export interface ParsedPatchPayload {
  readonly files: readonly PatchFileEntry[];
  readonly totalInsertions: number | null;
  readonly totalDeletions: number | null;
  readonly summary: string | null;
}

export type LifecycleTone = "running" | "waiting" | "queued" | "done" | "fail" | "interrupted";

export interface ParsedLifecyclePayload {
  readonly labelZh: string;
  readonly tone: LifecycleTone;
  readonly durationZh: string | null;
  readonly detailZh: string | null;
}

export type PlanStepStatus = "pending" | "in_progress" | "completed" | "failed" | "skipped";

export interface PlanStepItem {
  readonly text: string;
  readonly status: PlanStepStatus;
}

export interface ParsedPlanPayload {
  readonly title: string | null;
  readonly steps: readonly PlanStepItem[];
  readonly completedCount: number;
}

export type SubagentPhase = "started" | "running" | "completed" | "failed";

export interface ParsedSubagentPayload {
  readonly childThreadId: string | null;
  /** Explicit `childThreadId` only (no fallback chain); gates the stop button. */
  readonly stopThreadId: string | null;
  readonly title: string;
  readonly phase: SubagentPhase;
  readonly phaseLabelZh: string;
  readonly summary: string | null;
}

export interface ParsedApprovalPayload {
  readonly statusLabelZh: string;
  readonly detail: string | null;
}

export interface ParsedBackgroundPayload {
  readonly statusLabelZh: string;
  readonly jobId: string | null;
  readonly detail: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unwrap(payload: unknown): {
  readonly outer: Record<string, unknown> | null;
  readonly inner: Record<string, unknown> | null;
} {
  if (!isRecord(payload)) {
    return { outer: null, inner: null };
  }
  return { outer: payload, inner: isRecord(payload.data) ? payload.data : null };
}

function readStr(record: Record<string, unknown> | null, key: string): string | null {
  if (!record) {
    return null;
  }
  const value = record[key];
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readFieldStr(payload: unknown, key: string): string | null {
  const { outer, inner } = unwrap(payload);
  return readStr(outer, key) ?? readStr(inner, key);
}

function readNum(record: Record<string, unknown> | null, key: string): number | null {
  if (!record) {
    return null;
  }
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readFieldNum(payload: unknown, key: string): number | null {
  const { outer, inner } = unwrap(payload);
  return readNum(outer, key) ?? readNum(inner, key);
}

function readStringList(record: Record<string, unknown> | null, key: string): readonly string[] {
  if (!record) {
    return [];
  }
  const value = record[key];
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function readFieldArray(payload: unknown, key: string): readonly unknown[] | null {
  const { outer, inner } = unwrap(payload);
  if (outer && Array.isArray(outer[key])) {
    return outer[key] as readonly unknown[];
  }
  if (inner && Array.isArray(inner[key])) {
    return inner[key] as readonly unknown[];
  }
  return null;
}

function normalizePatchStatus(raw: string | null): PatchFileStatus {
  const lower = raw?.toLowerCase();
  if (lower === "added" || lower === "add" || lower === "create" || lower === "created" || lower === "new") {
    return "added";
  }
  if (lower === "deleted" || lower === "delete" || lower === "remove" || lower === "removed") {
    return "deleted";
  }
  return "modified";
}

export function patchStatusLabelZh(status: PatchFileStatus): string {
  switch (status) {
    case "added":
      return "新增";
    case "deleted":
      return "删除";
    case "modified":
      return "修改";
  }
}

/**
 * Parses an `agent_patch` payload (both gateway `{ data: { added, modified, deleted, summary } }`
 * and structured `{ files: [{ path, status, insertions, deletions }], ... }`).
 * Returns `null` when no patch fields exist so unrecognized payloads keep the safe fallback.
 */
export function parsePatchPayload(payload: unknown): ParsedPatchPayload | null {
  if (typeof payload === "string") {
    const trimmed = payload.trim();
    return trimmed.length > 0
      ? { files: [], totalInsertions: null, totalDeletions: null, summary: trimmed }
      : null;
  }
  const { outer, inner } = unwrap(payload);
  if (!outer) {
    return null;
  }
  const files: PatchFileEntry[] = [];
  const seen = new Set<string>();

  const pushFile = (entry: PatchFileEntry) => {
    const key = `${entry.status}:${entry.path}`;
    if (!seen.has(key)) {
      seen.add(key);
      files.push(entry);
    }
  };

  const structuredFiles = readFieldArray(payload, "files") ?? readFieldArray(payload, "changes");
  if (structuredFiles) {
    for (const item of structuredFiles) {
      if (typeof item === "string" && item.trim().length > 0) {
        pushFile({ path: item.trim(), status: "modified", insertions: null, deletions: null });
        continue;
      }
      if (!isRecord(item)) {
        continue;
      }
      const path = readStr(item, "path") ?? readStr(item, "file") ?? readStr(item, "filename");
      if (!path) {
        continue;
      }
      const insertions = readNum(item, "insertions") ?? readNum(item, "addedLines") ?? readNum(item, "additions");
      const deletions = readNum(item, "deletions") ?? readNum(item, "deletedLines") ?? readNum(item, "removed");
      pushFile({
        path,
        status: normalizePatchStatus(readStr(item, "status") ?? readStr(item, "action") ?? readStr(item, "kind")),
        insertions,
        deletions,
      });
    }
  }

  for (const path of [...readStringList(outer, "added"), ...readStringList(inner, "added")]) {
    pushFile({ path: path.trim(), status: "added", insertions: null, deletions: null });
  }
  for (const path of [...readStringList(outer, "modified"), ...readStringList(inner, "modified")]) {
    pushFile({ path: path.trim(), status: "modified", insertions: null, deletions: null });
  }
  for (const path of [...readStringList(outer, "deleted"), ...readStringList(inner, "deleted")]) {
    pushFile({ path: path.trim(), status: "deleted", insertions: null, deletions: null });
  }

  const singlePath = readFieldStr(payload, "path") ?? readFieldStr(payload, "file");
  if (singlePath && files.length === 0) {
    pushFile({
      path: singlePath,
      status: normalizePatchStatus(readFieldStr(payload, "status") ?? readFieldStr(payload, "action")),
      insertions: readFieldNum(payload, "insertions") ?? readFieldNum(payload, "additions"),
      deletions: readFieldNum(payload, "deletions") ?? readFieldNum(payload, "removed"),
    });
  }

  const summary = readFieldStr(payload, "summary");
  const explicitInsertions = readFieldNum(payload, "insertions") ?? readFieldNum(payload, "additions");
  const explicitDeletions = readFieldNum(payload, "deletions") ?? readFieldNum(payload, "removed");

  let summedIns = 0;
  let hasIns = false;
  let summedDel = 0;
  let hasDel = false;
  for (const file of files) {
    if (file.insertions !== null) {
      summedIns += file.insertions;
      hasIns = true;
    }
    if (file.deletions !== null) {
      summedDel += file.deletions;
      hasDel = true;
    }
  }

  const totalInsertions = explicitInsertions ?? (hasIns ? summedIns : null);
  const totalDeletions = explicitDeletions ?? (hasDel ? summedDel : null);

  if (files.length === 0 && summary === null && totalInsertions === null && totalDeletions === null) {
    return null;
  }

  return {
    files,
    totalInsertions,
    totalDeletions,
    summary,
  };
}

/**
 * Extracts raw error fields from an `agent_error` or `turn_failed` payload and
 * maps them through `error-zh-mapper` so Chinese titles/suggestions are shown
 * and stack traces / personal paths / credentials are always scrubbed.
 */
export function parseErrorPayload(payload: unknown): UserFacingError {
  if (typeof payload === "string") {
    return mapError({ message: payload });
  }
  const { outer, inner } = unwrap(payload);
  const nestedError =
    (outer && isRecord(outer.error) ? outer.error : null) ??
    (outer && isRecord(outer.failure) ? outer.failure : null) ??
    (inner && isRecord(inner.error) ? inner.error : null) ??
    (inner && isRecord(inner.failure) ? inner.failure : null);

  const rawCode =
    nestedError?.code ??
    outer?.code ??
    inner?.code ??
    nestedError?.statusCode ??
    outer?.statusCode ??
    nestedError?.kind ??
    readStr(nestedError, "class") ??
    outer?.errorKind;
  const code =
    typeof rawCode === "string" || typeof rawCode === "number" ? rawCode : undefined;

  const message =
    readStr(nestedError, "message") ??
    readStr(outer, "errorMessage") ??
    readStr(inner, "errorMessage") ??
    readStr(outer, "message") ??
    readStr(inner, "message") ??
    (typeof outer?.error === "string" ? outer.error : null) ??
    (typeof inner?.error === "string" ? inner.error : null) ??
    readStr(nestedError, "reason") ??
    readStr(outer, "reason") ??
    undefined;

  const name = readStr(nestedError, "name") ?? readStr(outer, "name") ?? undefined;
  const stack = readStr(nestedError, "stack") ?? readStr(outer, "stack") ?? readStr(inner, "stack") ?? undefined;

  const input: RawErrorInput = {
    ...(name ? { name } : {}),
    ...(code !== undefined ? { code } : {}),
    ...(message ? { message } : {}),
    ...(stack ? { stack } : {}),
  };
  return mapError(input);
}

function formatDurationMsZh(durationMs: number): string | null {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    return null;
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)} 毫秒`;
  }
  const seconds = durationMs / 1000;
  if (seconds < 60) {
    return `${seconds.toFixed(1).replace(/\.0$/, "")} 秒`;
  }
  const roundedSeconds = Math.round(seconds);
  const mins = Math.floor(roundedSeconds / 60);
  const remSec = roundedSeconds % 60;
  return remSec > 0 ? `${mins} 分 ${remSec} 秒` : `${mins} 分钟`;
}

export function parseLifecyclePayload(kind: string, payload: unknown): ParsedLifecyclePayload {
  const { outer, inner } = unwrap(payload);
  const phase = (
    readFieldStr(payload, "phase") ??
    readFieldStr(payload, "state") ??
    readFieldStr(payload, "status") ??
    ""
  ).toLowerCase();
  const aborted = outer?.aborted === true || inner?.aborted === true;

  const startedAt = readFieldNum(payload, "startedAt");
  const endedAt = readFieldNum(payload, "endedAt");
  const durationMs =
    readFieldNum(payload, "durationMs") ??
    (startedAt !== null && endedAt !== null && endedAt >= startedAt ? endedAt - startedAt : null);
  const durationZh = durationMs !== null ? formatDurationMsZh(durationMs) : null;

  const failureClass =
    readStr(isRecord(outer?.failure) ? outer.failure : null, "class") ??
    readStr(isRecord(inner?.failure) ? inner.failure : null, "class");
  if (kind === "turn_failed" && failureClass?.toLowerCase() === "interrupted") {
    return { labelZh: "已中断", tone: "interrupted", durationZh, detailZh: null };
  }

  if (kind === "run.started" || phase === "start" || phase === "running") {
    return { labelZh: phase === "start" ? "开始执行" : "运行中", tone: "running", durationZh, detailZh: null };
  }
  if (phase === "finishing") {
    return { labelZh: "正在收尾", tone: "running", durationZh, detailZh: null };
  }
  if (phase === "queued") {
    return { labelZh: "排队等待中", tone: "queued", durationZh, detailZh: null };
  }
  if (phase === "waiting") {
    return { labelZh: "等待确认", tone: "waiting", durationZh, detailZh: null };
  }
  if (kind === "run.aborted" || phase === "aborted" || (phase === "end" && aborted)) {
    return { labelZh: "已中止", tone: "interrupted", durationZh, detailZh: null };
  }
  if (
    kind === "session_closed" ||
    phase === "interrupted" ||
    phase === "cancelled" ||
    (kind === "turn_failed" && (phase === "interrupted" || phase === "cancelled"))
  ) {
    return { labelZh: "已中断", tone: "interrupted", durationZh, detailZh: null };
  }
  if (kind === "run.failed" || kind === "turn_failed" || phase === "error" || phase === "failed") {
    const mapped = parseErrorPayload(payload);
    const hasSpecificDetail = mapped.sanitizedDetail !== "无可用详情";
    const detailZh = hasSpecificDetail ? `${mapped.title}：${mapped.sanitizedDetail}` : mapped.title;
    return { labelZh: "执行失败", tone: "fail", durationZh, detailZh };
  }
  if (kind === "run.completed" || kind === "turn_completed" || phase === "end" || phase === "completed") {
    return { labelZh: "本轮已完成", tone: "done", durationZh, detailZh: null };
  }
  return { labelZh: "状态已更新", tone: "running", durationZh, detailZh: null };
}

function normalizePlanStepStatus(raw: string | null, completedFlag: unknown): PlanStepStatus {
  if (completedFlag === true) {
    return "completed";
  }
  switch (raw?.toLowerCase()) {
    case "completed":
    case "done":
    case "finished":
      return "completed";
    case "inprogress":
    case "in_progress":
    case "running":
    case "active":
    case "working":
      return "in_progress";
    case "failed":
    case "error":
      return "failed";
    case "skipped":
    case "cancelled":
      return "skipped";
    default:
      return "pending";
  }
}

export function planStepStatusGlyph(status: PlanStepStatus): string {
  switch (status) {
    case "completed":
      return "✓";
    case "in_progress":
      return "◐";
    case "failed":
      return "✕";
    case "skipped":
      return "−";
    case "pending":
      return "○";
  }
}

export function planStepStatusLabelZh(status: PlanStepStatus): string {
  switch (status) {
    case "completed":
      return "已完成";
    case "in_progress":
      return "进行中";
    case "failed":
      return "失败";
    case "skipped":
      return "已跳过";
    case "pending":
      return "待办";
  }
}

function parseChecklistStep(line: string): PlanStepItem | null {
  const match = /^[-*]\s*\[([xX\s])\]\s+(.+)$/.exec(line);
  return match ? { text: match[2]!.trim(), status: match[1]!.trim() ? "completed" : "pending" } : null;
}

function parseChecklistText(text: string): PlanStepItem[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map(
      (line) =>
        parseChecklistStep(line) ?? { text: line.replace(/^[-*]\s+/, ""), status: "pending" },
    );
}

export function parsePlanPayload(payload: unknown): ParsedPlanPayload | null {
  const { outer, inner } = unwrap(payload);
  if (!outer && typeof payload !== "string") {
    return null;
  }
  const plan = isRecord(outer?.plan) ? outer.plan : isRecord(inner?.plan) ? inner.plan : null;
  const title =
    readFieldStr(payload, "title") ??
    readFieldStr(payload, "summary") ??
    readStr(plan, "title") ??
    readStr(plan, "explanation");
  const rawSteps =
    readFieldArray(payload, "steps") ??
    readFieldArray(payload, "items") ??
    readFieldArray(payload, "tasks") ??
    readFieldArray(payload, "todos") ??
    readFieldArray(payload, "plan") ??
    readFieldArray(plan, "steps") ??
    readFieldArray(plan, "items") ??
    readFieldArray(plan, "tasks") ??
    readFieldArray(plan, "todos");

  const steps: PlanStepItem[] = [];
  if (rawSteps) {
    for (const raw of rawSteps) {
      if (typeof raw === "string" && raw.trim().length > 0) {
        const text = raw.trim();
        // One array item is one step. A checkbox cannot mark text on another line.
        const parsed = /[\r\n\u2028\u2029]/.test(text) ? null : parseChecklistStep(text);
        steps.push(parsed ?? { text, status: "pending" });
        continue;
      }
      if (!isRecord(raw)) {
        continue;
      }
      const text =
        readStr(raw, "text") ??
        readStr(raw, "title") ??
        readStr(raw, "label") ??
        readStr(raw, "step") ??
        readStr(raw, "content") ??
        readStr(raw, "description");
      if (!text) {
        continue;
      }
      steps.push({
        text,
        status: normalizePlanStepStatus(readStr(raw, "status") ?? readStr(raw, "state"), raw.completed ?? raw.done),
      });
    }
  }

  const text = typeof payload === "string" ? payload : readFieldStr(payload, "delta");
  const visibleSteps = steps.length === 0 && text ? parseChecklistText(text) : steps;
  if (visibleSteps.length === 0 && title === null) {
    return null;
  }
  return {
    title,
    steps: visibleSteps,
    completedCount: visibleSteps.filter((s) => s.status === "completed").length,
  };
}

export function parseSubagentPayload(kind: string, payload: unknown): ParsedSubagentPayload | null {
  if (typeof payload === "string") {
    const trimmed = payload.trim();
    if (!trimmed) {
      return null;
    }
    const phase: SubagentPhase =
      kind === "subagent.completed" || kind === "subagent_report"
        ? "completed"
        : kind === "subagent.failed"
          ? "failed"
          : "started";
    return {
      childThreadId: null,
      stopThreadId: null,
      title: trimmed,
      phase,
      phaseLabelZh: subagentPhaseLabelZh(phase),
      summary: null,
    };
  }
  const { outer, inner } = unwrap(payload);
  if (!outer) {
    return null;
  }
  // Only an explicit child session key is navigable. Never fall back to the
  // parent threadId, and never treat a tool-use id (toolu_...) as a session.
  const explicitChildKey =
    readFieldStr(payload, "childThreadId") ?? readFieldStr(payload, "childSessionKey");
  // Stop needs an explicit childThreadId, with the same toolu_ guard as navigation.
  const explicitStopId = readFieldStr(payload, "childThreadId");
  const stopThreadId =
    explicitStopId && !explicitStopId.startsWith("toolu_") ? explicitStopId : null;
  const childThreadId =
    explicitChildKey && !explicitChildKey.startsWith("toolu_") ? explicitChildKey : null;
  const title =
    readFieldStr(payload, "title") ??
    readFieldStr(payload, "label") ??
    readFieldStr(payload, "task") ??
    (childThreadId ? `子会话 ${childThreadId.split(":").at(-1) ?? childThreadId}` : "子会话");
  const rawStatus = (
    readFieldStr(payload, "status") ??
    readFieldStr(payload, "phase") ??
    readFieldStr(payload, "state") ??
    ""
  ).toLowerCase();

  let phase: SubagentPhase;
  if (
    kind === "subagent.completed" ||
    kind === "subagent_report" ||
    rawStatus === "completed" ||
    rawStatus === "done" ||
    rawStatus === "reported"
  ) {
    phase = "completed";
  } else if (kind === "subagent.failed" || rawStatus === "failed" || rawStatus === "error") {
    phase = "failed";
  } else if (rawStatus === "running" || rawStatus === "in_progress") {
    phase = "running";
  } else {
    phase = "started";
  }

  const summary =
    readFieldStr(payload, "summary") ??
    readFieldStr(payload, "report") ??
    readFieldStr(payload, "result") ??
    readFieldStr(payload, "message") ??
    (inner && typeof inner.text === "string" && inner.text.trim().length > 0 ? inner.text.trim() : null);

  return {
    childThreadId,
    stopThreadId,
    title,
    phase,
    phaseLabelZh: subagentPhaseLabelZh(phase),
    summary,
  };
}

function subagentPhaseLabelZh(phase: SubagentPhase): string {
  switch (phase) {
    case "started":
      return "子会话开始";
    case "running":
      return "子会话进行中";
    case "completed":
      return "子会话回报";
    case "failed":
      return "子会话失败";
  }
}

function readToolCallDetail(value: unknown): string | null {
  if (typeof value === "string") {
    return value.trim() || null;
  }
  return isRecord(value)
    ? (readStr(value, "title") ??
        readStr(value, "name") ??
        readStr(value, "command") ??
        readStr(value, "kind"))
    : null;
}

export function parseApprovalPayload(payload: unknown): ParsedApprovalPayload | null {
  if (typeof payload === "string") {
    return payload.trim().length > 0 ? { statusLabelZh: "等待审批", detail: payload.trim() } : null;
  }
  const { outer, inner } = unwrap(payload);
  if (!outer) {
    return null;
  }
  const status = (readFieldStr(payload, "status") ?? readFieldStr(payload, "state") ?? "pending").toLowerCase();
  const statusLabelZh =
    status === "resolved" || status === "completed" || status === "approved"
      ? "审批已处理"
      : status === "cancelled" || status === "denied" || status === "rejected"
        ? "审批已拒绝"
        : status === "expired"
          ? "审批已过期"
          : "等待审批";
  const detail =
    readFieldStr(payload, "command") ??
    readFieldStr(payload, "tool") ??
    readFieldStr(payload, "summary") ??
    readFieldStr(payload, "title") ??
    readToolCallDetail(outer.toolCall) ??
    readToolCallDetail(inner?.toolCall);
  return { statusLabelZh, detail };
}

export function parseBackgroundPayload(kind: string, payload: unknown): ParsedBackgroundPayload | null {
  const jobId =
    readFieldStr(payload, "jobId") ??
    readFieldStr(payload, "id") ??
    readFieldStr(payload, "toolCallId");
  const rawStatus = (readFieldStr(payload, "status") ?? "").toLowerCase();
  const statusLabelZh =
    kind === "continuation_cancelled" || rawStatus === "cancelled" || rawStatus === "interrupted"
      ? "后台任务已取消"
      : rawStatus === "completed" || rawStatus === "done"
        ? "后台任务已完成"
        : rawStatus === "failed"
          ? "后台任务失败"
          : rawStatus === "pending"
            ? "后台任务等待执行"
            : "后台任务运行中";
  const detail =
    readFieldStr(payload, "summary") ??
    readFieldStr(payload, "command") ??
    readFieldStr(payload, "detail");
  if (!jobId && !detail && kind === "background_work" && !rawStatus) {
    return null;
  }
  return { statusLabelZh, jobId, detail };
}
