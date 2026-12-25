/**
 * K6-15 native ask-user runtime controller.
 *
 * Owns the question-card lifecycle (show / close / answered state) driven by
 * gateway `ask_user` tool results and history restore, using only the pure
 * helpers in `./ask-user-helpers.ts`. ZERO DOM, ZERO CSS, ZERO `window.__*`
 * globals, ZERO automatic clicking: the host component decides how to render
 * the card and how to deliver the formatted answer through the composer.
 *
 * Migrated behavior from super-pinkie `ui/injections/laolao-ask-user.js`:
 * - a result with `name === "ask_user"`, `phase === "result"`, `isError !== true`
 *   opens the card (2–4 parsed options);
 * - a real visible user message settles the card;
 * - a history restore only opens when no real user reply follows the tool result;
 * - the answer text goes through the composer as a normal message by the host;
 * - closed card ids are persisted per-session, deduplicated and bounded.
 */

import {
  findRestoreRecord,
  formatAskAnswer,
  isClosed,
  parseAskResult,
  withClosedId,
  type AskUserRecord,
} from "./ask-user-helpers.ts";

export type AskUserCardView = {
  record: AskUserRecord;
  sessionKey: string;
  fromHistory: boolean;
  metre: boolean;
};

export type AskUserSnapshot = {
  card: AskUserCardView | null;
  /** Set by close("answered"), cleared by the host after the exit animation. */
  exit: "answered" | "dismiss" | "switch" | null;
};

export type AskUserSnapshotListener = (snapshot: AskUserSnapshot) => void;

export type AskUserControllerOptions = {
  /** Current session key; gateway events from other sessions are ignored. */
  getSessionKey?: () => string;
  isMetre?: () => boolean;
  readClosed?: () => string | null;
  writeClosed?: (raw: string) => void;
  onChange?: AskUserSnapshotListener;
  /** Deliver the formatted answer through the host's composer. */
  onAnswer?: (text: string) => void;
  /** Shown when the host cannot find a composer. */
  onError?: (message: string) => void;
};

export type AskUserControllerApi = {
  handleGatewayEvent: (
    eventName: string,
    payload: {
      sessionKey?: unknown;
      stream?: unknown;
      data?: Record<string, unknown> | null;
      message?: unknown;
    } | null,
  ) => void;
  /** Feed a `chat.history` result for the current session. */
  restoreFromHistory: (
    messages: readonly {
      role?: unknown;
      content?: unknown;
      text?: unknown;
      toolName?: unknown;
      toolCallId?: unknown;
    }[],
    sessionKey?: string,
  ) => void;
  handleSessionChange: () => void;
  show: (record: AskUserRecord, options?: { fromHistory?: boolean }) => void;
  close: (reason?: "answered" | "dismiss" | "switch") => void;
  submit: (labels: readonly string[], other?: string) => void;
  getSnapshot: () => AskUserSnapshot;
  dispose: () => void;
};

const EMPTY: AskUserSnapshot = { card: null, exit: null };
const VISIBLE_USER_TEXT = /[^​-‍⁠﻿\s]/;

export function createAskUserController(
  options: AskUserControllerOptions = {},
): AskUserControllerApi {
  const getSessionKey = options.getSessionKey ?? (() => "");
  const isMetre = options.isMetre ?? (() => false);
  const readClosed = options.readClosed ?? (() => null);
  const writeClosed = options.writeClosed ?? (() => {});
  const onChange = options.onChange;
  const onAnswer = options.onAnswer;
  const onError = options.onError;

  let snapshot: AskUserSnapshot = EMPTY;
  let disposed = false;

  const emit = (): void => {
    if (!disposed) {
      onChange?.(snapshot);
    }
  };

  function markClosed(id: string): void {
    if (!id) {
      return;
    }
    writeClosed(withClosedId(readClosed(), id));
  }

  function show(record: AskUserRecord, settings: { fromHistory?: boolean } = {}): void {
    if (disposed || !record || isClosed(readClosed(), record.id || "")) {
      return;
    }
    if (snapshot.card?.record.id === record.id) {
      return;
    }
    snapshot = {
      card: {
        record: { ...record },
        sessionKey: getSessionKey(),
        fromHistory: settings.fromHistory === true,
        metre: isMetre(),
      },
      exit: null,
    };
    emit();
  }

  function close(reason: "answered" | "dismiss" | "switch" = "dismiss"): void {
    if (disposed || !snapshot.card) {
      return;
    }
    if (snapshot.card.record.id) {
      markClosed(snapshot.card.record.id);
    }
    snapshot = { card: null, exit: reason };
    emit();
  }

  function handleSessionChange(): void {
    if (snapshot.card && snapshot.card.sessionKey !== getSessionKey()) {
      close("switch");
    }
  }

  function submit(labels: readonly string[], other = ""): void {
    handleSessionChange();
    const card = snapshot.card;
    if (!card || (!labels.length && !other.trim())) {
      return;
    }
    const text = formatAskAnswer(card.record, labels, other, card.metre);
    if (!onAnswer) {
      onError?.("没找到输入框，答案没有发出去");
      return;
    }
    onAnswer(text);
    close("answered");
  }

  function handleGatewayEvent(
    eventName: string,
    payload: {
      sessionKey?: unknown;
      stream?: unknown;
      data?: Record<string, unknown> | null;
      message?: unknown;
    } | null,
  ): void {
    if (disposed || !payload) {
      return;
    }
    handleSessionChange();
    // Match the injected filter: an event carrying a sessionKey that is not
    // the current one belongs to another session and must be ignored entirely.
    const own = !payload.sessionKey || payload.sessionKey === getSessionKey();
    if (!own) {
      return;
    }
    if (eventName === "agent" || eventName === "session.tool") {
      if (payload.stream !== "tool") {
        return;
      }
      const data = payload.data && typeof payload.data === "object" ? payload.data : {};
      if (data.name === "ask_user" && data.phase === "result" && data.isError !== true) {
        const record = parseAskResult(data.result);
        if (record) {
          show({ ...record, id: record.id || String(data.toolCallId || "") });
        }
      }
      return;
    }
    if (eventName === "session.message") {
      const message = payload.message as { role?: unknown; content?: unknown } | undefined;
      if (!snapshot.card || message?.role !== "user") {
        return;
      }
      const content = message.content;
      const text = typeof content === "string" ? content : "";
      if (VISIBLE_USER_TEXT.test(text)) {
        close("dismiss");
      }
    }
  }

  function restoreFromHistory(
    messages: readonly {
      role?: unknown;
      content?: unknown;
      text?: unknown;
      toolName?: unknown;
      toolCallId?: unknown;
    }[],
    sessionKey = getSessionKey(),
  ): void {
    if (disposed) {
      return;
    }
    handleSessionChange();
    if (sessionKey !== getSessionKey()) {
      return;
    }
    const record = findRestoreRecord(messages, (text) => VISIBLE_USER_TEXT.test(text));
    if (record) {
      show(record, { fromHistory: true });
    }
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
  }

  return {
    handleGatewayEvent,
    restoreFromHistory,
    handleSessionChange,
    show,
    close,
    submit,
    getSnapshot: () => snapshot,
    dispose,
  };
}
