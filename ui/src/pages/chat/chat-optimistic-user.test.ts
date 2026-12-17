import { afterEach, describe, expect, it } from "vitest";
import { OPTIMISTIC_RUN_ID, pinkieReconcileOptimisticUser } from "./chat-optimistic-user.ts";

type Row = Record<string, unknown>;

const SESSION = "agent:main:main";

function user(text: string, extra: Row = {}): Row {
  return { role: "user", content: [{ type: "text", text }], ...extra };
}

function optimistic(text: string, runId: string, extra: Row = {}): Row {
  return user(text, { [OPTIMISTIC_RUN_ID]: runId, ...extra });
}

function durable(text: string, runId: string, extra: Row = {}): Row {
  return user(text, {
    __openclaw: { id: `m-${runId}`, idempotencyKey: `${runId}:user` },
    ...extra,
  });
}

function mountPane(
  sessionKey: string,
  chatMessages: Row[],
): { sessionKey: string; chatMessages: Row[] } {
  const pane = document.createElement("openclaw-chat-pane") as unknown as HTMLElement & {
    state?: unknown;
  };
  const state = { sessionKey, chatMessages };
  pane.state = state;
  document.body.append(pane);
  return state;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("pinkieReconcileOptimisticUser (apply-optimistic-user-reconcile)", () => {
  it("drops the optimistic row once the durable copy of the same run arrives", () => {
    const echo = optimistic("hi", "run-1");
    const saved = durable("hi", "run-1");
    const reply = { role: "assistant", content: [{ type: "text", text: "hello" }] };
    const messages = [echo, saved, reply];
    const state = mountPane(SESSION, messages);
    const result = pinkieReconcileOptimisticUser(messages, { sessionKey: SESSION });
    expect(result).toEqual([saved, reply]);
    expect(state.chatMessages).toBe(result);
  });

  it("keeps the optimistic row when the run differs", () => {
    const messages = [optimistic("hi", "run-1"), durable("hi", "run-2")];
    mountPane(SESSION, messages);
    expect(pinkieReconcileOptimisticUser(messages, { sessionKey: SESSION })).toBe(messages);
  });

  it("keeps rows that carry an image", () => {
    const image = { type: "image", source: { type: "base64", data: "AAAA" } };
    const echo = optimistic("hi", "run-1", {
      content: [{ type: "text", text: "hi" }, image],
    });
    const messages = [echo, durable("hi", "run-1")];
    mountPane(SESSION, messages);
    expect(pinkieReconcileOptimisticUser(messages, { sessionKey: SESSION })).toBe(messages);
    const withPath = [
      optimistic("hi", "run-1"),
      durable("hi", "run-1", { MediaPath: "/tmp/a.png" }),
    ];
    mountPane(SESSION, withPath);
    expect(pinkieReconcileOptimisticUser(withPath, { sessionKey: SESSION })).toBe(withPath);
  });

  it("keeps the optimistic row when the text differs", () => {
    const messages = [optimistic("hi", "run-1"), durable("hi there", "run-1")];
    mountPane(SESSION, messages);
    expect(pinkieReconcileOptimisticUser(messages, { sessionKey: SESSION })).toBe(messages);
  });

  it("leaves other sessions alone", () => {
    const messages = [optimistic("hi", "run-1"), durable("hi", "run-1")];
    mountPane("agent:main:other", messages);
    expect(pinkieReconcileOptimisticUser(messages, { sessionKey: SESSION })).toBe(messages);
    const plain = [optimistic("hi", "run-1"), durable("hi", "run-1")];
    mountPane("cron:daily", plain);
    expect(pinkieReconcileOptimisticUser(plain, { sessionKey: "cron:daily" })).toBe(plain);
  });

  it("does nothing when the pane holds a different message array", () => {
    const messages = [optimistic("hi", "run-1"), durable("hi", "run-1")];
    const state = mountPane(SESSION, [...messages]);
    const before = state.chatMessages;
    expect(pinkieReconcileOptimisticUser(messages, { sessionKey: SESSION })).toBe(messages);
    expect(state.chatMessages).toBe(before);
  });
});
