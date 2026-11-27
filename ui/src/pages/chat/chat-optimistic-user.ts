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

function messageText(message: Loose): string {
  const { content } = message;
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .map((part) => asLoose(part).text)
    .filter((text): text is string => typeof text === "string")
    .join("");
}

const TEXT_PARTS = new Set(["text", "input_text", "output_text"]);

function hasAttachment(message: Loose): boolean {
  const paths = message.MediaPaths;
  if (message.MediaPath || (Array.isArray(paths) && paths.length > 0)) {
    return true;
  }
  const { content } = message;
  return (
    Array.isArray(content) &&
    content.some((part) => {
      const record = asLoose(part);
      return Boolean(part) && !TEXT_PARTS.has(String(record.type));
    })
  );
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
  const saved = new Map<string, Loose>();
  for (const entry of messages) {
    const message = asLoose(entry);
    const marker = asLoose(message["__openclaw"]);
    const key = marker.idempotencyKey;
    if (isUser(message) && marker.id && typeof key === "string" && key.endsWith(":user")) {
      saved.set(key.slice(0, -5), message);
    }
  }
  const remove = new Set<T>();
  for (const entry of messages) {
    const message = asLoose(entry);
    const run = message[OPTIMISTIC_RUN_ID];
    const durable = typeof run === "string" ? saved.get(run) : undefined;
    if (
      durable &&
      isUser(message) &&
      !asLoose(message["__openclaw"]).id &&
      !hasAttachment(message) &&
      !hasAttachment(durable) &&
      messageText(message) === messageText(durable)
    ) {
      remove.add(entry);
    }
  }
  if (remove.size === 0) {
    return messages;
  }
  const result = messages.filter((entry) => !remove.has(entry));
  state.chatMessages = result;
  return result;
}
