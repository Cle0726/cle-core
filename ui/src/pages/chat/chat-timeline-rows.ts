// Control UI chat module: row helpers for the 碧琪 chat timeline (failure
// folding, tool-result pairing, run identity, steered-row rehoming).
import { truncateUtf16Safe } from "@openclaw/normalization-core/utf16-slice";
import type { ToolCard } from "../../lib/chat/chat-types.ts";
import {
  asLoose,
  isInternalUserMessage,
  isToolCallPart,
  isToolResultPart,
  lowerRole,
  partCallId,
  textParts,
  type LearningInlineReference,
  type LooseRecord,
  type SplitRow,
  type TimelineEntry,
  type TimelineItem,
  type TimelineToolParser,
} from "./chat-timeline.ts";
import { normalizeProcessSessionKey } from "./process-card-helpers.ts";

const FAILURE_DETAIL_LIMIT = 180;

function isFailedAssistantMessage(value: unknown): boolean {
  const message = asLoose(value);
  return lowerRole(message.role) === "assistant" && lowerRole(message.stopReason) === "error";
}

function failureDetail(message: LooseRecord): string {
  const detail = String(message.errorMessage || message.error || "")
    .replace(/\s+/gu, " ")
    .trim();
  return /assistant turn failed before producing content/iu.test(detail) ? "" : detail;
}

export function formatFailureSummary(message: LooseRecord, count = 1): string {
  const detail = truncateUtf16Safe(failureDetail(message), FAILURE_DETAIL_LIMIT);
  const summary = detail ? `这次没连上模型：${detail}` : "这次回复没能完成，请稍后再试。";
  return `${summary}${count > 1 ? `（连续 ${count} 次）` : ""}`;
}

type FailureStreak = {
  signature: string;
  count: number;
  carried: boolean;
  last: { group: TimelineItem; entry: TimelineEntry; message: LooseRecord };
};

/** Merge a run of repeated failed assistant replies, even if each retry had
 * its own user bubble. Keep those user messages in order and show one clean,
 * actionable Chinese failure line after the last failed attempt. */
export function collapseFailedAssistantEntries(entries: TimelineItem[]): TimelineItem[] {
  const output: TimelineItem[] = [];
  let pending: FailureStreak | null = null;
  const flush = () => {
    if (!pending) {
      return;
    }
    const { group, entry } = pending.last;
    const source = pending.last.message;
    const message: LooseRecord = {
      ...source,
      role: "assistant",
      content: [{ type: "text", text: formatFailureSummary(source, pending.count) }],
      __pinkieFailureSummary: true,
      __pinkieFailureCount: pending.count,
      // Every failure in this streak belongs to turns before the latest user
      // row: the summary is shown under that row but says nothing about it.
      ...(pending.carried ? { __pinkieFailureCarried: true } : {}),
    };
    for (const key of ["stopReason", "errorMessage", "error", "actions", "retryable", "isError"]) {
      delete message[key];
    }
    output.push({
      ...group,
      messages: [{ ...entry, message }],
      timestamp: group.timestamp ?? source.timestamp ?? source.ts,
    });
    pending = null;
  };

  for (const entry of entries) {
    const messages = entry?.kind === "group" && Array.isArray(entry.messages) ? entry.messages : [];
    const failures = messages.filter((wrapped) => isFailedAssistantMessage(wrapped?.message));
    const isFailureOnlyGroup =
      entry?.kind === "group" &&
      lowerRole(entry.role) === "assistant" &&
      failures.length === messages.length &&
      failures.length > 0;
    if (isFailureOnlyGroup) {
      for (const wrapped of failures) {
        const message = asLoose(wrapped.message);
        const signature = failureDetail(message).slice(0, FAILURE_DETAIL_LIMIT) || "model-failure";
        if (pending && pending.signature !== signature) {
          flush();
        }
        const last = { group: entry, entry: wrapped, message };
        if (!pending) {
          pending = { signature, count: 0, carried: false, last };
        }
        pending.carried = false;
        pending.count += 1;
        pending.last = last;
      }
      continue;
    }
    // Internal control turns were removed before this pass, while real user
    // turns stay visible and do not split a consecutive retry streak.
    if (entry?.kind === "group" && lowerRole(entry.role) === "user") {
      if (pending) {
        pending.carried = true;
      }
      output.push(entry);
      continue;
    }
    flush();
    output.push(entry);
  }
  flush();
  return output;
}

export type TimelineRow = SplitRow & { entry?: TimelineEntry };

export function timelineGroup(group: TimelineItem, row: TimelineRow): TimelineItem {
  const entry: TimelineEntry = { ...row.entry, message: row.message, key: row.key };
  return {
    ...group,
    key: row.key,
    role: row.role,
    senderLabel: null,
    messages: [entry],
    timestamp: row.message.timestamp ?? group.timestamp,
    isTimelineStep: true,
    isStreaming: group.isStreaming === true,
  };
}

export function safeToolCalls(
  getToolCalls: TimelineToolParser,
  message: unknown,
  key: string,
): ToolCard[] {
  try {
    return getToolCalls(message, key) || [];
  } catch {
    return [];
  }
}

export type ToolResultIndex = Map<string, Array<{ entry: TimelineEntry; call: ToolCard }>>;

export function resultParts(
  group: TimelineItem,
  getToolCalls: TimelineToolParser,
): ToolResultIndex {
  const results: ToolResultIndex = new Map();
  for (const entry of group.messages || []) {
    const message = asLoose(entry?.message);
    if (lowerRole(message.role) === "assistant") {
      continue;
    }
    for (const call of safeToolCalls(getToolCalls, message, entry.key)) {
      if (!call.callId || (call.outputText === undefined && call.isError === undefined)) {
        continue;
      }
      const id = String(call.callId);
      const list = results.get(id) || [];
      list.push({ entry, call });
      results.set(id, list);
    }
  }
  return results;
}

export function attachToolResults(
  entry: TimelineEntry,
  groupResults: ToolResultIndex,
  pairedResultKeys: Set<string>,
  getToolCalls: TimelineToolParser,
): TimelineEntry {
  const message = asLoose(entry?.message);
  if (lowerRole(message.role) !== "assistant") {
    return entry;
  }
  const calls = safeToolCalls(getToolCalls, message, entry.key);
  if (!calls.length) {
    return entry;
  }
  const content: unknown[] = Array.isArray(message.content)
    ? [...(message.content as unknown[])]
    : textParts(message);
  for (const call of calls) {
    if (!call.callId || call.outputText !== undefined) {
      continue;
    }
    const result = (groupResults.get(String(call.callId)) || []).at(-1);
    if (!result) {
      continue;
    }
    const { entry: resultEntry, call: output } = result;
    pairedResultKeys.add(resultEntry.key);
    content.push({
      type: "tool_result",
      name: call.name || output.name,
      callId: String(call.callId),
      text: output.outputText ?? "",
      ...(typeof output.isError === "boolean" ? { isError: output.isError } : {}),
    });
  }
  return { ...entry, message: { ...message, content } };
}

export function isRealUserGroup(item: TimelineItem | undefined): boolean {
  return (
    item?.kind === "group" &&
    lowerRole(item.role) === "user" &&
    (item.messages || []).some((entry) => !isInternalUserMessage(entry?.message))
  );
}

export function timelineTimestamp(item: TimelineItem | undefined): unknown {
  const first = item?.messages?.[0];
  return item?.timestamp ?? asLoose(first?.message).timestamp ?? first?.timestamp ?? 0;
}

// When the turn really finished. A message's own timestamp is when 碧琪
// STARTED writing it (thinking and streaming come after), so the finished
// card's 用时 must read the time each message was written to the transcript
// (__openclaw.recordTimestampMs from chat.history), and the latest of them.
export function timelineEndTimestamp(items: TimelineItem[] | undefined): number {
  let end = 0;
  for (const item of items || []) {
    const own = Number(item?.timestamp);
    if (Number.isFinite(own)) {
      end = Math.max(end, own);
    }
    for (const entry of item?.messages || []) {
      const message = asLoose(entry?.message);
      for (const value of [
        asLoose(message["__openclaw"]).recordTimestampMs,
        asLoose(entry?.["__openclaw"]).recordTimestampMs,
        message.timestamp,
        entry?.timestamp,
      ]) {
        const stamp = Number(value);
        if (Number.isFinite(stamp)) {
          end = Math.max(end, stamp);
        }
      }
    }
  }
  return end;
}

export function collapseTimelineRows(
  rows: TimelineItem[],
  maxRows: number,
  ownerKey: string,
): TimelineItem[] {
  const rowLimit = Math.max(4, Number.isFinite(maxRows) ? Math.floor(maxRows) : 80);
  if (rows.length <= rowLimit) {
    return rows;
  }
  const trailingRows = rowLimit - 1;
  const hidden = rows.slice(0, rows.length - trailingRows);
  const overflow: TimelineItem = {
    kind: "group",
    key: `pinkie:timeline:overflow:${ownerKey}`,
    role: "assistant",
    messages: [],
    timestamp: timelineTimestamp(hidden[0]),
    timelineOverflow: true,
    overflowItems: hidden,
    overflowCount: hidden.length,
  };
  return [overflow, ...rows.slice(-trailingRows)];
}

export function formatProcessDuration(ms: unknown): string {
  const seconds = Math.max(1, Math.round(Number(ms) / 1000));
  if (!Number.isFinite(seconds)) {
    return "";
  }
  if (seconds < 60) {
    return `${seconds} 秒`;
  }
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`;
}

export function currentSessionKey(): string {
  try {
    return new URLSearchParams(globalThis.location?.search || "").get("session") || "";
  } catch {
    return "";
  }
}

type ActiveRuns = { has(key: string): boolean; get(key: string): unknown };

function activeRunsRegistry(): ActiveRuns | null {
  const value = (globalThis as { __pinkieActiveChatRuns?: unknown })["__pinkieActiveChatRuns"];
  const runs = asLoose(value);
  return typeof runs.has === "function" && typeof runs.get === "function"
    ? (value as ActiveRuns)
    : null;
}

export function pinkieRunIsActive(paneSessionKey?: string): boolean {
  const activeRuns = activeRunsRegistry();
  const sessionKey = paneSessionKey ?? currentSessionKey();
  if (sessionKey && activeRuns?.has(sessionKey)) {
    return activeRuns.get(sessionKey) === true;
  }
  const panes = Array.from(globalThis.document?.querySelectorAll?.("openclaw-chat-pane") || []).map(
    (pane) => asLoose(asLoose(pane).state),
  );
  const state =
    panes.find((item) => !sessionKey || item.sessionKey === sessionKey) ||
    (!paneSessionKey ? panes[0] : undefined);
  if (!state) {
    return false;
  }
  if (state.chatRunId || state.chatStream) {
    return true;
  }
  const sessions = asLoose(state.sessionsResult).sessions;
  const wanted = sessionKey || state.sessionKey;
  const session = Array.isArray(sessions)
    ? sessions.map(asLoose).find((item) => item.key === wanted)
    : undefined;
  return session?.hasActiveRun === true;
}

/** A sub-agent this session started is still working, so its job is not done
 * even though the turn that started it has answered. */
export function pinkieChildRunIsActive(paneSessionKey: string): boolean {
  const wanted = normalizeProcessSessionKey(paneSessionKey);
  const panes = Array.from(globalThis.document?.querySelectorAll?.("openclaw-chat-pane") || []);
  return panes.some((pane) => {
    const sessions = asLoose(asLoose(asLoose(pane).state).sessionsResult).sessions;
    return (
      Array.isArray(sessions) &&
      sessions
        .map(asLoose)
        .some(
          (row) =>
            typeof row.spawnedBy === "string" &&
            normalizeProcessSessionKey(row.spawnedBy) === wanted &&
            (row.hasActiveRun === true || row.status === "running" || row.status === "queued"),
        )
    );
  });
}

export function pinkieTurnRunId(head: TimelineItem | undefined): string {
  for (const entry of head?.messages || []) {
    const message = asLoose(entry?.message);
    const meta = asLoose(message["__openclaw"]);
    const id =
      message["__pinkieOptimisticRunId"] ||
      meta.runId ||
      message.idempotencyKey ||
      meta.idempotencyKey ||
      "";
    if (typeof id === "string" && id.trim()) {
      return id
        .trim()
        .replace(/:user$/u, "")
        .slice(0, 160);
    }
  }
  return "";
}

/** One turn becomes: the user message, one "process card" holding Pinkie's
 * narration and tool rows in source order, then the final reply bubble. A card
 * belongs to the gateway run, not to the row that happens to head it: the
 * optimistic row and the durable transcript row (idempotencyKey "<runId>:user")
 * give the same key, so nothing migrates. */
export function pinkieProcessTurnKey(
  head: TimelineItem | undefined,
  ownerKey: string,
  byPosition = false,
  session = currentSessionKey(),
): string {
  const runId = byPosition ? "" : pinkieTurnRunId(head);
  if (runId) {
    return `pinkie:process:${session}:run:${runId}`;
  }
  const id = String(asLoose(asLoose(head?.messages?.[0]?.message)["__openclaw"]).id || ownerKey);
  return `pinkie:process:${session}:${id}`;
}

/** Exact run identity for a durable user row accepted by this pane. The
 * gateway can omit the user's idempotency key while still identifying one
 * active run in its session.message snapshot. Never infer a run solely from
 * the latest historical text or the position of a rendered card. */
export type AcceptedProcessUserReceipt = {
  sessionKey: string;
  runId: string;
  messageId: string;
  cardKey: string;
};

export function acceptedProcessUserReceipt(input: {
  payload: unknown;
  sessionKey: string;
  currentSessionId?: unknown;
  previousMessages: unknown[];
  messages: unknown[];
  currentRunId?: unknown;
}): AcceptedProcessUserReceipt | null {
  const event = asLoose(input.payload);
  const snapshot = asLoose(event.session);
  const sessionKey = normalizeProcessSessionKey(input.sessionKey);
  const string = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const eventKey = string(event.sessionKey || snapshot.key);
  const message = asLoose(event.message);
  const marker = asLoose(message["__openclaw"]);
  const persistedId = string(marker.id || event.messageId);
  const sessionId = string(event.sessionId || snapshot.sessionId);
  if (
    !sessionKey ||
    !eventKey ||
    normalizeProcessSessionKey(eventKey) !== sessionKey ||
    (string(snapshot.key) && normalizeProcessSessionKey(string(snapshot.key)) !== sessionKey) ||
    (input.currentSessionId && sessionId && input.currentSessionId !== sessionId) ||
    !persistedId ||
    (string(event.messageId) && string(event.messageId) !== persistedId) ||
    lowerRole(message.role) !== "user" ||
    isInternalUserMessage(message) ||
    input.previousMessages === input.messages
  ) {
    return null;
  }
  // Observe only a newly accepted row, never a duplicate replay or an older
  // history row. The normal session.message reducer owns all row mutation.
  const idOf = (row: unknown) => string(asLoose(asLoose(row)["__openclaw"]).id);
  const latest = input.messages.findLast(
    (row) => lowerRole(asLoose(row).role) === "user" && !isInternalUserMessage(row),
  );
  if (
    !latest ||
    idOf(latest) !== persistedId ||
    input.previousMessages.some((row) => idOf(row) === persistedId)
  ) {
    return null;
  }
  const head: TimelineItem = {
    kind: "group",
    key: persistedId,
    role: "user",
    messages: [{ key: persistedId, message: latest }],
  };
  const explicit = pinkieTurnRunId(head);
  const frameRun = string(
    event.runId || event.clientRunId || snapshot.runId || snapshot.clientRunId,
  );
  const active = snapshot.activeRunIds ?? event.activeRunIds;
  const ids = Array.isArray(active) ? [...new Set(active.map(string).filter(Boolean))] : [];
  const runId = explicit || (ids.length === 1 ? ids[0] : "");
  if (
    !runId ||
    runId.length > 160 ||
    (frameRun && frameRun !== runId) ||
    (string(input.currentRunId) && string(input.currentRunId) !== runId) ||
    (ids.length && !ids.includes(runId)) ||
    (!explicit && (ids.length !== 1 || (snapshot.hasActiveRun ?? event.hasActiveRun) !== true))
  ) {
    return null;
  }
  return {
    sessionKey,
    runId,
    messageId: persistedId,
    cardKey: pinkieProcessTurnKey(head, persistedId, false, sessionKey),
  };
}

export function pinkieGroupCallIds(item: TimelineItem | undefined): string[] {
  const ids = new Set<string>();
  for (const entry of item?.messages || []) {
    const message = asLoose(entry?.message);
    for (const part of textParts(message)) {
      const kind = isToolCallPart(part) ? "call" : isToolResultPart(part) ? "result" : "";
      const id = kind && partCallId(part, message);
      if (id) {
        ids.add(`${kind}:${id}`);
      }
    }
    const direct = message.toolCallId || message.tool_call_id;
    if (direct) {
      ids.add(`result:${String(direct)}`);
    }
  }
  return [...ids];
}

/** Native control-ui renders the live tool stream after every chat message,
 * and a steered follow-up is appended to the messages. Rows that started
 * before that follow-up belong to the run it interrupted; rows that history
 * already holds are not drawn twice. */
export function pinkieRehomeSteeredRows(entries: TimelineItem[]): TimelineItem[] {
  let head = -1;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (isRealUserGroup(entries[index])) {
      head = index;
      break;
    }
  }
  if (head <= 0) {
    return entries;
  }
  const at = Number(timelineTimestamp(entries[head]));
  const persisted = new Set<string>();
  for (const item of entries.slice(0, head)) {
    for (const id of pinkieGroupCallIds(item)) {
      persisted.add(id);
    }
  }
  const before: TimelineItem[] = [];
  const after: TimelineItem[] = [];
  let changed = false;
  for (const item of entries.slice(head + 1)) {
    const role = lowerRole(item?.role);
    if (item?.kind === "group" && (role === "tool" || role === "assistant")) {
      const ids = pinkieGroupCallIds(item);
      if (ids.length && ids.every((id) => persisted.has(id))) {
        changed = true;
        continue;
      }
      const stamp = Number(timelineTimestamp(item));
      if (ids.length && at > 0 && stamp > 0 && stamp < at) {
        before.push(item);
        changed = true;
        continue;
      }
    }
    after.push(item);
  }
  return changed ? [...entries.slice(0, head), ...before, entries[head], ...after] : entries;
}

const LEARNING_TOOLS = new Set(["learning_activity", "learning_desk"]);
const LEARNING_INLINE_KINDS = new Set([
  "quiz",
  "function_plot",
  "process_flow",
  "sentence_parse",
  "mapreduce_lab",
  "c_program",
  "memory_lab",
  "device_lab",
  "illustrated_guide",
  "circuit_lab",
  "network_lab",
  "math_check",
  "english_reading",
  "english_writing",
  "mock_exam",
  "review_queue",
  "concept_lab",
  "logic_lab",
  "timing_lab",
  "sequence_lab",
  "desk_card",
  "desk_receipt",
  "desk_plan",
]);

function parseLearningPayload(outputText: string): LooseRecord | null {
  try {
    let data = asLoose(JSON.parse(outputText) as unknown);
    if (!data.inline && asLoose(data.details).inline) {
      data = asLoose(data.details);
    }
    if (!data.inline && Array.isArray(data.content)) {
      const part = data.content
        .map(asLoose)
        .find((item) => item.type === "text" && typeof item.text === "string");
      if (part) {
        data = asLoose(JSON.parse(part.text as string) as unknown);
      }
    }
    return data;
  } catch {
    return null;
  }
}

/** Only trusted learning-tool results create slots. Prose and arbitrary HTML
 * never become executable content, and the correct answer stays on the server. */
export function pinkieLearningInlineReferences(
  rows: TimelineItem[] | undefined,
  getToolCalls: TimelineToolParser = () => [],
): LearningInlineReference[] {
  const refs = new Map<string, LearningInlineReference>();
  for (const row of rows || []) {
    for (const entry of row.messages || []) {
      for (const call of safeToolCalls(getToolCalls, entry.message || {}, entry.key)) {
        if (
          !LEARNING_TOOLS.has(
            String(call.name || "")
              .split(".")
              .at(-1) || "",
          ) ||
          call.isError ||
          typeof call.outputText !== "string" ||
          call.outputText.length > 500000
        ) {
          continue;
        }
        const data = parseLearningPayload(call.outputText);
        if (!data) {
          continue;
        }
        const value = asLoose(data.inline);
        const { id, kind, sessionKey } = value;
        if (
          value.v !== 1 ||
          typeof kind !== "string" ||
          !LEARNING_INLINE_KINDS.has(kind) ||
          typeof id !== "string" ||
          !id ||
          id.length > 160 ||
          typeof sessionKey !== "string" ||
          !/^agent:learning:[^\r\n]{1,480}$/.test(sessionKey)
        ) {
          continue;
        }
        refs.set(`${sessionKey}:${kind}:${id}`, {
          v: 1,
          id,
          kind,
          sessionKey,
          title: String(value.title || "互动学习").slice(0, 160),
          revision: Number(value.revision) || 0,
        });
      }
    }
  }
  return [...refs.values()];
}
