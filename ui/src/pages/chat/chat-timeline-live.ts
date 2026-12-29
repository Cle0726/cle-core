// Control UI chat module: the two live-message hooks of the 碧琪 chat timeline
// (durable session.message progress and received-final reconciliation).
import { keepSentAttachments, OPTIMISTIC_RUN_ID, userSendRunId } from "./chat-optimistic-user.ts";
import {
  asLoose,
  isInternalUserMessage,
  isToolCallPart,
  isToolPreamble,
  lowerRole,
  partType,
  textParts,
  userText,
  type LooseRecord,
} from "./chat-timeline.ts";

function isVisibleUserRow(value: unknown): boolean {
  return lowerRole(asLoose(value).role) === "user" && !isInternalUserMessage(value);
}

export type SessionMessageState = {
  currentSessionId?: unknown;
  sessionKey?: unknown;
  chatMessages?: unknown;
  chatRunId?: unknown;
};

/** A durable session.message lands in the visible list as soon as it is
 * written; tool rows and thoughts retain their separate native/event owners;
 * history reconciles this same durable message id normally after the run. */
export function pinkieApplySessionMessage(
  state: SessionMessageState | null | undefined,
  payload: unknown,
  selected: unknown,
): boolean {
  if (!selected || !state || !payload || typeof payload !== "object") {
    return false;
  }
  const event = asLoose(payload);
  if (state.currentSessionId && event.sessionId && state.currentSessionId !== event.sessionId) {
    return false;
  }
  const source = event.message;
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    return false;
  }
  const original = source as LooseRecord;
  const role = lowerRole(original.role);
  if (role !== "user" && role !== "assistant") {
    return false;
  }
  if (role === "user" && isInternalUserMessage(original)) {
    return false;
  }
  const content = textParts(original).filter(
    (part) =>
      ["text", "inputtext", "outputtext"].includes(partType(part)) &&
      typeof part.text === "string" &&
      Boolean(part.text.trim()),
  );
  if (!content.length) {
    return false;
  }
  const meta = asLoose(original["__openclaw"]);
  const id = String(meta.id || event.messageId || "");
  if (!id) {
    return false;
  }
  let message: LooseRecord = {
    ...original,
    content: role === "user" ? original.content : content,
    __openclaw: { ...meta, id },
  };
  const messages: unknown[] = Array.isArray(state.chatMessages) ? state.chatMessages : [];
  const head = messages.findLastIndex(isVisibleUserRow);
  // chat.final can precede the durable session.message. Replace only the
  // received final from this user turn; identical replies in older turns or
  // two distinct durable messages must retain their own identities.
  const receipt =
    role === "assistant" && !isToolPreamble(original) && !textParts(original).some(isToolCallPart)
      ? messages.findLastIndex((item, offset) => {
          const row = asLoose(item);
          return (
            offset > head &&
            !asLoose(row["__openclaw"]).id &&
            asLoose(row["__pinkieReceivedFinal"]).sessionKey === state.sessionKey &&
            userText(row) === userText(message)
          );
        })
      : -1;
  if (role === "assistant" && !state.chatRunId && receipt < 0) {
    return false;
  }
  let index = messages.findIndex((item) => asLoose(asLoose(item)["__openclaw"]).id === id);
  if (receipt >= 0) {
    message["__pinkieReceivedFinal"] = asLoose(messages[receipt])["__pinkieReceivedFinal"];
    if (index < 0) {
      index = receipt;
    }
  }
  if (role === "user") {
    // The send run ID identifies the echo of this exact message. Text only
    // decides for rows without one, so two equal sends never swallow each other.
    const run = userSendRunId(message);
    const echo = run ? messages.findIndex((item) => asLoose(item)[OPTIMISTIC_RUN_ID] === run) : -1;
    if (index < 0) {
      index = echo;
    }
    if (index < 0) {
      const previous = messages[head];
      if (
        previous &&
        !asLoose(asLoose(previous)["__openclaw"]).id &&
        (!run || !userSendRunId(previous)) &&
        userText(previous) === userText(original)
      ) {
        index = head;
      }
    }
    if (index >= 0) {
      message = keepSentAttachments(message, messages[index]);
    }
  }
  if (
    index >= 0 &&
    (receipt < 0 || receipt === index) &&
    JSON.stringify(messages[index]) === JSON.stringify(message)
  ) {
    return false;
  }
  state.chatMessages =
    index < 0
      ? [...messages, message]
      : messages.flatMap((item, offset) =>
          offset === index ? [message] : offset === receipt ? [] : [item],
        );
  return true;
}

function plainText(value: unknown): string {
  return textParts(value)
    .filter((part) => partType(part) === "text")
    .map((part) => String(part.text || ""))
    .join("");
}

/** Called only inside the native branch that has accepted this run's final.
 * Mark that received reply for the short race with a stale history snapshot.
 * Some adapters concatenate prior tool preambles into chat.final; remove only
 * an exact prefix that this same turn has already persisted as narration. */
export function pinkieAcceptFinalMessage(
  state: SessionMessageState,
  payload: unknown,
  message: unknown,
): unknown {
  const event = asLoose(payload);
  if (!message || event.state !== "final") {
    return message;
  }
  const messages: unknown[] = Array.isArray(state.chatMessages) ? state.chatMessages : [];
  const head = messages.findLastIndex(isVisibleUserRow);
  const prefix = messages
    .slice(head + 1)
    .filter(isToolPreamble)
    .map((item) => plainText(item).trim())
    .join("");
  const parts = textParts(message);
  const text = plainText(message);
  const remainder = prefix && text.startsWith(prefix) ? text.slice(prefix.length).trimStart() : "";
  let replaced = false;
  const content = remainder
    ? parts.flatMap((part) => {
        if (partType(part) !== "text") {
          return [part];
        }
        if (replaced) {
          return [];
        }
        replaced = true;
        return [{ ...part, text: remainder }];
      })
    : parts;
  const original = asLoose(message);
  const accepted: LooseRecord = {
    ...original,
    content,
    stopReason: original.stopReason || event.stopReason || "stop",
    __pinkieReceivedFinal: {
      sessionKey: state.sessionKey,
      sessionId: state.currentSessionId || "",
      runId: event.runId || "",
    },
  };
  // Reverse event order: native final append deduplicates stream fallbacks,
  // not durable messages. Replace this exact durable id before that append.
  const durable = messages.slice(head + 1).findLast((item) => {
    const row = asLoose(item);
    return (
      Boolean(asLoose(row["__openclaw"]).id) &&
      lowerRole(row.role) === "assistant" &&
      !isToolPreamble(row) &&
      !textParts(row).some(isToolCallPart) &&
      userText(row) === userText(accepted)
    );
  });
  if (!durable) {
    return accepted;
  }
  const durableRow = asLoose(durable);
  const durableId = asLoose(durableRow["__openclaw"]).id;
  state.chatMessages = messages.filter(
    (item, offset) => offset <= head || asLoose(asLoose(item)["__openclaw"]).id !== durableId,
  );
  return { ...durableRow, __pinkieReceivedFinal: accepted["__pinkieReceivedFinal"] };
}
