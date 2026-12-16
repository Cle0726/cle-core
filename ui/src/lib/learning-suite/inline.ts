/**
 * Native Learning Inline card protocol helpers, state merging, tool-result
 * reference extraction, and controller factory
 * (migrated from `laolao-learning-inline.js`).
 *
 * Strictly event-driven with ZERO `MutationObserver` and ZERO `window.__*`.
 */

export const INLINE_PRACTICE_KINDS = [
  "c_program",
  "memory_lab",
  "circuit_lab",
  "network_lab",
  "math_check",
  "english_reading",
  "english_writing",
  "mock_exam",
  "review_queue",
] as const;

export const INLINE_DEVICE_KINDS = ["device_lab", "illustrated_guide"] as const;

export const INLINE_EXPLORE_KINDS = [
  "concept_lab",
  "logic_lab",
  "timing_lab",
  "sequence_lab",
] as const;

export const INLINE_ALL_KINDS: ReadonlySet<string> = new Set([
  "quiz",
  "function_plot",
  "process_flow",
  "sentence_parse",
  "mapreduce_lab",
  ...INLINE_PRACTICE_KINDS,
  ...INLINE_EXPLORE_KINDS,
  ...INLINE_DEVICE_KINDS,
]);

export const INLINE_SENTENCE_ROLES: Readonly<Record<string, string>> = Object.freeze({
  subject: "主语",
  predicate: "谓语",
  object: "宾语",
  complement: "表语/补语",
  clause: "从句",
  modifier: "修饰成分",
  linker: "连接成分",
});

export interface LearningInlineRef {
  v: 1;
  kind: string;
  id: string;
  sessionKey: string;
  title?: string;
  revision?: number;
}

export function isValidInlineRef(ref: unknown): ref is LearningInlineRef {
  if (!ref || typeof ref !== "object") {
    return false;
  }
  const r = ref as Record<string, unknown>;
  return (
    r.v === 1 &&
    typeof r.kind === "string" &&
    INLINE_ALL_KINDS.has(r.kind) &&
    typeof r.id === "string" &&
    r.id.length > 0 &&
    r.id.length <= 160 &&
    typeof r.sessionKey === "string" &&
    /^agent:learning:[^\r\n]{1,480}$/.test(r.sessionKey)
  );
}

const MERGED_RECORD_KEYS = [
  "values",
  "labels",
  "assignments",
  "parameters",
  "answers",
  "flags",
  "inputs",
  "seeds",
] as const;

export function mergeInlineState(
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
): Record<string, unknown> {
  let base = previous;
  if (next.input !== undefined && next.input !== previous.input) {
    base = { ...previous, assignments: {} };
    delete base.demonstrate;
  }
  const merged: Record<string, unknown> = { ...base, ...next };
  if (Array.isArray(base.events) && Array.isArray(next.events)) {
    merged.events = [...base.events, ...next.events];
  }
  for (const key of MERGED_RECORD_KEYS) {
    const prevVal = base[key];
    const nextVal = next[key];
    if (
      prevVal &&
      typeof prevVal === "object" &&
      !Array.isArray(prevVal) &&
      nextVal &&
      typeof nextVal === "object" &&
      !Array.isArray(nextVal)
    ) {
      merged[key] = {
        ...(prevVal as Record<string, unknown>),
        ...(nextVal as Record<string, unknown>),
      };
    }
  }
  return merged;
}

export function formatInlineOptionTag(
  options: ReadonlyArray<{ id: string; label: string }>,
  option: { id: string; label: string },
): string {
  if (/^\s*[A-HＡ-Ｈ][.．、:：)）]/i.test(option.label)) {
    return "";
  }
  if (/^\d+$/.test(option.id)) {
    return String.fromCharCode(65 + options.indexOf(option));
  }
  return option.id;
}

export function formatInlineOptionText(
  options: ReadonlyArray<{ id: string; label: string }>,
  option: { id: string; label: string },
): string {
  const tag = formatInlineOptionTag(options, option);
  return tag ? `${tag}. ${option.label}` : option.label;
}

export function looksLikeCodeSnippet(text: unknown): boolean {
  return /\n|[;{}]|#include|printf|scanf/.test(String(text ?? ""));
}

export function extractInlineRefsFromMessages(group: unknown): LearningInlineRef[] {
  const rows: unknown[] = Array.isArray(group)
    ? group
    : group && typeof group === "object" && Array.isArray((group as { groups?: unknown[] }).groups)
      ? (group as { groups: unknown[] }).groups
      : [group];
  const messages = rows
    .flatMap((row) =>
      row && typeof row === "object" && Array.isArray((row as { messages?: unknown[] }).messages)
        ? (row as { messages: unknown[] }).messages
        : [],
    )
    .map((entry) =>
      entry && typeof entry === "object" && "message" in entry
        ? (entry as { message: Record<string, unknown> }).message
        : (entry as Record<string, unknown>),
    )
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === "object"));

  const names = new Map<string, string>();
  const result: LearningInlineRef[] = [];

  for (const message of messages) {
    const content = Array.isArray(message.content) ? message.content : [];
    for (const part of content) {
      if (
        part &&
        typeof part === "object" &&
        /^tool[_-]?(call|use)$/i.test(String((part as { type?: unknown }).type ?? ""))
      ) {
        const rec = part as Record<string, unknown>;
        const id = String(rec.id ?? rec.callId ?? rec.toolCallId ?? "");
        const name = String(rec.name ?? "");
        if (id && name) {
          names.set(id, name);
        }
      }
    }
  }

  const add = (value: unknown): void => {
    if (typeof value !== "string" || value.length > 500_000) {
      return;
    }
    try {
      let data = JSON.parse(value) as Record<string, unknown> | null;
      if (data && !data.inline && data.details && typeof data.details === "object") {
        data = data.details as Record<string, unknown>;
      }
      if (data && !data.inline && Array.isArray(data.content)) {
        const textPart = data.content.find((p): p is { type: string; text?: string } =>
          Boolean(p && typeof p === "object" && (p as { type?: unknown }).type === "text"),
        );
        data = JSON.parse(textPart?.text || "null") as Record<string, unknown> | null;
      }
      if (isValidInlineRef(data?.inline)) {
        result.push(data.inline);
      }
    } catch {
      // ignore non-inline tool output
    }
  };

  for (const message of messages) {
    const toolName = String(message.toolName ?? message.name ?? "")
      .split(".")
      .at(-1);
    const role = String(message.role ?? "");
    if (
      toolName === "learning_activity" &&
      /^(tool|toolresult|tool_result)$/i.test(role) &&
      !message.isError
    ) {
      const content = message.content;
      add(
        typeof content === "string"
          ? content
          : Array.isArray(content)
            ? content
                .filter(
                  (p) => p && typeof p === "object" && (p as { type?: unknown }).type === "text",
                )
                .map((p) => String((p as { text?: unknown }).text ?? ""))
                .join("")
            : "",
      );
    }
    const parts = Array.isArray(message.content) ? message.content : [];
    for (const part of parts) {
      if (!part || typeof part !== "object") {
        continue;
      }
      const rec = part as Record<string, unknown>;
      if (!/^tool[_-]?result$/i.test(String(rec.type ?? "")) || rec.isError) {
        continue;
      }
      const resolvedName =
        String(rec.name ?? "") ||
        names.get(String(rec.callId ?? rec.toolCallId ?? rec.tool_use_id ?? "")) ||
        "";
      if (resolvedName.split(".").at(-1) !== "learning_activity") {
        continue;
      }
      const payload =
        rec.text ??
        rec.output ??
        (Array.isArray(rec.content)
          ? rec.content
              .filter(
                (p) => p && typeof p === "object" && (p as { type?: unknown }).type === "text",
              )
              .map((p) => String((p as { text?: unknown }).text ?? ""))
              .join("")
          : rec.content);
      add(payload);
    }
  }
  return result;
}

export function buildInlineJournalKey(
  ref: Pick<LearningInlineRef, "sessionKey" | "kind" | "id">,
): string {
  return `pinkie.inline.pending.v1:${encodeURIComponent(ref.sessionKey)}:${ref.kind}:${encodeURIComponent(ref.id)}`;
}
