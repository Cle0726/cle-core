// Pinkie: drop the optimistic user row once its durable copy arrives, matched by
// the send run ID so distinct sends with the same text are never collapsed.
import { pinkieHistoryPane } from "./chat-timeline-view.ts";

export const PINKIE_ECHO_SESSION = /^agent:(?:main|project|thinking|learning):/;
export const OPTIMISTIC_RUN_ID = "__pinkieOptimisticRunId";

type Loose = Record<string, unknown>;

function asLoose(value: unknown): Loose {
  return value && typeof value === "object" ? (value as Loose) : {};
}

function isUser(message: Loose): boolean {
  return String(message.role || "").toLowerCase() === "user";
}

const TEXT_PARTS = new Set(["text", "input_text", "output_text"]);

function isTextPart(part: unknown): boolean {
  return TEXT_PARTS.has(String(asLoose(part).type));
}

function isNonEmptyText(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

// The gateway may announce an image before its bytes are readable; such a part
// draws nothing, so it must not replace the preview that is already on screen.
function isDrawablePart(part: unknown): boolean {
  const record = asLoose(part);
  const source = asLoose(record.source);
  const image = asLoose(record.image_url);
  return (
    [record.data, record.url, record.openUrl, record.image_url].some(isNonEmptyText) ||
    [source.data, source.url, image.url].some(isNonEmptyText) ||
    isNonEmptyText(asLoose(record.attachment).url)
  );
}

function attachmentParts(message: Loose): unknown[] {
  const { content } = message;
  return Array.isArray(content)
    ? content.filter((part) => !isTextPart(part) && isDrawablePart(part))
    : [];
}

/** The send run a row belongs to: the local echo carries it directly, the
 * durable copy as idempotency key "<runId>:user". */
export function userSendRunId(value: unknown): string {
  const message = asLoose(value);
  if (!isUser(message)) {
    return "";
  }
  const run = message[OPTIMISTIC_RUN_ID];
  if (typeof run === "string" && run) {
    return run;
  }
  const key = asLoose(message["__openclaw"]).idempotencyKey ?? message.idempotencyKey;
  return typeof key === "string" && key.endsWith(":user") ? key.slice(0, -5) : "";
}

function isLocalEcho(value: unknown): boolean {
  const message = asLoose(value);
  return typeof message[OPTIMISTIC_RUN_ID] === "string" && !asLoose(message["__openclaw"]).id;
}

/** Keep showing the pictures and files the user just sent while the durable copy
 * has none (or fewer) it can draw. Text always comes from the durable copy. */
export function keepSentAttachments<T>(durable: T, shown: unknown): T {
  const sent = attachmentParts(asLoose(shown));
  const message = asLoose(durable);
  if (sent.length === 0 || attachmentParts(message).length >= sent.length) {
    return durable;
  }
  const { content } = message;
  const text = Array.isArray(content)
    ? content.filter(isTextPart)
    : typeof content === "string"
      ? [{ type: "text", text: content }]
      : [];
  return { ...message, content: [...text, ...sent] } as T;
}

/** A history snapshot can be read before the gateway has written the turn that
 * is being sent (attachments are saved first). Put that turn back, and keep the
 * sent previews on rows the snapshot returns without them. */
export function keepInFlightUserSends(
  history: unknown[],
  shown: readonly unknown[],
  isInFlight: (runId: string) => boolean,
): unknown[] {
  const shownByRun = new Map<string, unknown>();
  for (const message of shown) {
    const run = userSendRunId(message);
    if (run && (!shownByRun.has(run) || attachmentParts(asLoose(message)).length > 0)) {
      shownByRun.set(run, message);
    }
  }
  if (shownByRun.size === 0) {
    return history;
  }
  const landed = new Set<string>();
  let changed = false;
  const result = history.map((message) => {
    const run = userSendRunId(message);
    if (!run) {
      return message;
    }
    landed.add(run);
    const kept = keepSentAttachments(message, shownByRun.get(run));
    changed ||= kept !== message;
    return kept;
  });
  for (const [run, message] of shownByRun) {
    if (!landed.has(run) && isLocalEcho(message) && isInFlight(run)) {
      result.push(message);
      changed = true;
    }
  }
  return changed ? result : history;
}

export function pinkieReconcileOptimisticUser<T>(
  messages: T[],
  options: { sessionKey?: unknown; paneId?: unknown },
): T[] {
  if (!Array.isArray(messages) || !PINKIE_ECHO_SESSION.test(String(options?.sessionKey || ""))) {
    return messages;
  }
  const state = pinkieHistoryPane({ ...options, messages })?.state;
  if (!state || state.sessionKey !== options.sessionKey || state.chatMessages !== messages) {
    return messages;
  }
  const saved = new Map<string, T>();
  for (const entry of messages) {
    const run = asLoose(asLoose(entry)["__openclaw"]).id ? userSendRunId(entry) : "";
    if (run) {
      saved.set(run, entry);
    }
  }
  // One send is one row: the run ID decides, never the text or the attachments,
  // which the gateway is free to rewrite.
  const echoes = new Map<T, T>();
  for (const entry of messages) {
    const durable = isLocalEcho(entry) ? saved.get(userSendRunId(entry)) : undefined;
    if (durable) {
      echoes.set(entry, durable);
    }
  }
  if (echoes.size === 0) {
    return messages;
  }
  const merged = new Map<T, T>();
  for (const [echo, durable] of echoes) {
    merged.set(durable, keepSentAttachments(merged.get(durable) ?? durable, echo));
  }
  const result = messages
    .filter((entry) => !echoes.has(entry))
    .map((entry) => merged.get(entry) ?? entry);
  state.chatMessages = result;
  return result;
}
