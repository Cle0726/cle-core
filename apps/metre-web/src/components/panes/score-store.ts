// Pure projection: thread events + pending requests -> K8-4 "score" (总谱)
// view model. Answers METRE-BOARD-SPEC.md 一 ("the five questions, each
// answered exactly once"): who is working, how far along, what is waiting on
// the user, what changed, what failed. No DOM, no gateway access, no
// third-party brand names, zero dependency on `ui/src/**` or sibling PR
// territory (`../../state/`, `../../a11y/`, `../approval/`).
//
// Design contract (METRE-BOARD-SPEC.md 一 & 四): a section renders only when
// its backing data is actually supplied -- there is no placeholder/sample
// content and no button for an action with no backend support. Callers that
// have not wired a data source simply omit that argument (or pass an empty
// array), and the corresponding view section comes back empty; it is the
// shell component's job to not render UI for an empty section.
//
// Event payload field names below (`plan.updated` steps, `agent_patch`
// path/added/removed, `agent_error` reason) are read defensively -- the
// backend contract for these payloads is not yet typed in
// `transport/rpc-types.ts`, only the envelope `kind` strings are confirmed
// (see `components/thread/metre-turn-item.ts`'s label map). Until a typed
// payload contract lands, every field read here tolerates being absent or
// malformed and simply omits that entry rather than guessing.

import type { PendingRequestRecord, SessionRow, ThreadEventEnvelope } from "../../transport/rpc-types.js";

/** The four status marks used uniformly across the score (METRE-BOARD-SPEC.md 一). */
export type VoiceMark = "done" | "run" | "fail" | "wait";

export interface VoiceRow {
  readonly key: string;
  readonly title: string;
  readonly model: string | null;
  readonly mark: VoiceMark;
}

export interface PlanStepView {
  readonly id: string;
  readonly text: string;
  readonly state: "done" | "active" | "stuck" | "pending";
}

export interface PendingQuestionView {
  readonly id: string;
  readonly sessionKey: string | null;
  readonly summary: string;
  readonly createdAt: number;
}

export interface FileChangeView {
  readonly sessionKey: string;
  readonly path: string;
  readonly added: number;
  readonly removed: number;
}

export interface VoiceErrorView {
  readonly sessionKey: string;
  readonly reason: string;
  readonly at: number;
}

export interface ScoreView {
  readonly voices: readonly VoiceRow[];
  readonly plan: readonly PlanStepView[];
  readonly pending: readonly PendingQuestionView[];
  readonly changes: readonly FileChangeView[];
  readonly errors: readonly VoiceErrorView[];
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

function readFiniteNumber(payload: unknown, key: string): number | null {
  if (!isRecord(payload)) {
    return null;
  }
  const value = payload[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readArray(payload: unknown, key: string): readonly unknown[] {
  if (!isRecord(payload)) {
    return [];
  }
  const value = payload[key];
  return Array.isArray(value) ? value : [];
}

/** Derives the voice title from a session row; never surfaces a blank title. */
function titleOfVoice(row: SessionRow): string {
  return row.label && row.label.length > 0 ? row.label : "新会话";
}

/**
 * The four-way status mark for one voice. `fail` wins over `run`/`done`
 * (an errored voice is never shown as still running), `wait` is reserved for
 * a voice with an unresolved question pending on the user.
 */
export function markOfVoice(row: SessionRow, hasError: boolean, hasPending: boolean): VoiceMark {
  if (hasPending) {
    return "wait";
  }
  if (hasError) {
    return "fail";
  }
  return row.hasActiveRun === true || (row.activeRunIds?.length ?? 0) > 0 ? "run" : "done";
}

/** 谁在做：one row per voice (child session), each with exactly one status mark. */
export function buildVoices(
  sessions: readonly SessionRow[],
  pending: readonly PendingQuestionView[],
  errors: readonly VoiceErrorView[],
): readonly VoiceRow[] {
  const pendingKeys = new Set(pending.map((item) => item.sessionKey).filter((key): key is string => key !== null));
  const errorKeys = new Set(errors.map((item) => item.sessionKey));
  return sessions.map((row) => ({
    key: row.key,
    title: titleOfVoice(row),
    model: row.model ?? row.modelProvider ?? null,
    mark: markOfVoice(row, errorKeys.has(row.key), pendingKeys.has(row.key)),
  }));
}

const PLAN_STEP_STATE: Readonly<Record<string, PlanStepView["state"]>> = Object.freeze({
  done: "done",
  complete: "done",
  completed: "done",
  active: "active",
  running: "active",
  in_progress: "active",
  blocked: "stuck",
  stuck: "stuck",
  pending: "pending",
});

function planStepState(raw: unknown): PlanStepView["state"] {
  if (typeof raw !== "string") {
    return "pending";
  }
  return PLAN_STEP_STATE[raw] ?? "pending";
}

/**
 * 做到哪：the plan step list from the latest `plan.updated` event. Only the
 * most recent `plan.updated` envelope matters -- it is a full replacement,
 * not a delta -- so earlier ones are ignored once a later one exists.
 */
export function buildPlan(events: readonly ThreadEventEnvelope[]): readonly PlanStepView[] {
  let latest: ThreadEventEnvelope | null = null;
  for (const event of events) {
    if (event.kind !== "plan.updated") {
      continue;
    }
    if (!latest || event.sequence > latest.sequence) {
      latest = event;
    }
  }
  if (!latest) {
    return [];
  }
  const steps = readArray(latest.payload, "steps");
  const out: PlanStepView[] = [];
  steps.forEach((step, index) => {
    const text = readString(step, "text") ?? readString(step, "title");
    if (!text) {
      return;
    }
    const id = readString(step, "id") ?? `${latest.id ?? latest.sequence}:${index}`;
    out.push({ id, text, state: planStepState(isRecord(step) ? step.status ?? step.state : null) });
  });
  return out;
}

/**
 * 等我什么：one entry per still-pending user question, sourced from the
 * already-typed `PendingRequestRecord` contract rather than re-deriving it
 * from raw envelopes (the record already carries the resolved/expired state
 * that answers "is this still waiting").
 */
export function buildPending(records: readonly PendingRequestRecord[]): readonly PendingQuestionView[] {
  const out: PendingQuestionView[] = [];
  for (const record of records) {
    if (record.source !== "user_question" || record.state !== "pending") {
      continue;
    }
    const summary = readString(record.payload, "summary") ?? readString(record.payload, "command") ?? "等你确认";
    out.push({
      id: record.id,
      sessionKey: readString(record.payload, "sessionKey"),
      summary,
      createdAt: record.createdAt,
    });
  }
  return out;
}

/** 改了什么：file changes grouped by voice, from `agent_patch` events. */
export function buildChanges(events: readonly ThreadEventEnvelope[]): readonly FileChangeView[] {
  const out: FileChangeView[] = [];
  for (const event of events) {
    if (event.kind !== "agent_patch") {
      continue;
    }
    const path = readString(event.payload, "path") ?? readString(event.payload, "file");
    if (!path) {
      continue;
    }
    const added = readFiniteNumber(event.payload, "added") ?? readFiniteNumber(event.payload, "insertions") ?? 0;
    const removed = readFiniteNumber(event.payload, "removed") ?? readFiniteNumber(event.payload, "deletions") ?? 0;
    out.push({ sessionKey: event.threadId, path, added, removed });
  }
  return out;
}

/** 出了什么错：one reason per failing voice, from `agent_error` events. */
export function buildErrors(events: readonly ThreadEventEnvelope[]): readonly VoiceErrorView[] {
  const latest = new Map<string, ThreadEventEnvelope>();
  for (const event of events) {
    if (event.kind !== "agent_error") {
      continue;
    }
    const previous = latest.get(event.threadId);
    if (!previous || event.sequence > previous.sequence) {
      latest.set(event.threadId, event);
    }
  }
  return Array.from(latest.values(), (event) => ({
    sessionKey: event.threadId,
    reason: readString(event.payload, "reason") ?? readString(event.payload, "message") ?? "出错",
    at: event.at ?? 0,
  }));
}

/**
 * Assembles the full score view from already-fetched inputs. Each of the
 * five sections is built independently so a missing input (empty array)
 * degrades that section to empty rather than throwing or guessing.
 */
export function buildScoreView(
  sessions: readonly SessionRow[],
  events: readonly ThreadEventEnvelope[],
  pendingRecords: readonly PendingRequestRecord[],
): ScoreView {
  const pending = buildPending(pendingRecords);
  const errors = buildErrors(events);
  return {
    voices: buildVoices(sessions, pending, errors),
    plan: buildPlan(events),
    pending,
    changes: buildChanges(events),
    errors,
  };
}
