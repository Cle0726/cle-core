import { afterEach, describe, expect, it } from "vitest";
import {
  keepInFlightUserSends,
  OPTIMISTIC_RUN_ID,
  pinkieReconcileOptimisticUser,
} from "./chat-optimistic-user.ts";
import { pinkieApplySessionMessage } from "./chat-timeline-live.ts";

type Row = Record<string, unknown>;

const SESSION = "agent:main:main";
const PREVIEW = {
  type: "image",
  url: "blob:preview",
  source: { type: "url", url: "blob:preview" },
};
const FILE = {
  type: "attachment",
  attachment: { url: "blob:file", kind: "document", label: "a.pdf" },
};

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

  it("shows one row for a send with a picture and keeps the preview", () => {
    const echo = optimistic("看图", "run-1", {
      content: [{ type: "text", text: "看图" }, PREVIEW],
    });
    const bare = durable("看图", "run-1", { MediaPath: "/tmp/a.png" });
    const messages = [echo, bare];
    mountPane(SESSION, messages);
    expect(pinkieReconcileOptimisticUser(messages, { sessionKey: SESSION })).toEqual([
      { ...bare, content: [{ type: "text", text: "看图" }, PREVIEW] },
    ]);
  });

  it("uses the stored picture once the durable copy can draw it", () => {
    const stored = { type: "image", data: "AAAA", mimeType: "image/png" };
    const echo = optimistic("看图", "run-1", {
      content: [{ type: "text", text: "看图" }, PREVIEW],
    });
    const saved = durable("看图", "run-1", { content: [{ type: "text", text: "看图" }, stored] });
    const messages = [echo, saved];
    mountPane(SESSION, messages);
    expect(pinkieReconcileOptimisticUser(messages, { sessionKey: SESSION })).toEqual([saved]);
  });

  it("shows one row when the gateway rewrote the text of the same send", () => {
    const saved = durable("[User sent media without caption]", "run-1");
    const messages = [optimistic("", "run-1", { content: [FILE] }), saved];
    mountPane(SESSION, messages);
    expect(pinkieReconcileOptimisticUser(messages, { sessionKey: SESSION })).toEqual([
      { ...saved, content: [...(saved.content as unknown[]), FILE] },
    ]);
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

describe("pinkieApplySessionMessage with a local echo", () => {
  const apply = (state: { sessionKey: string; chatMessages: Row[] }, message: Row) =>
    pinkieApplySessionMessage(state, { message }, true);

  it("replaces the echo of the same send and keeps its picture", () => {
    const echo = optimistic("看图", "run-1", {
      content: [{ type: "text", text: "看图" }, PREVIEW],
    });
    const state = { sessionKey: SESSION, chatMessages: [echo] };
    const pending = { type: "image", pinkieDataOnDisk: true };
    apply(state, durable("看图", "run-1", { content: [{ type: "text", text: "看图" }, pending] }));
    expect(state.chatMessages).toHaveLength(1);
    expect(state.chatMessages[0]?.content).toEqual([{ type: "text", text: "看图" }, PREVIEW]);
  });

  it("replaces the echo of a file sent without words", () => {
    const state = {
      sessionKey: SESSION,
      chatMessages: [optimistic("", "run-1", { content: [FILE] })],
    };
    apply(state, durable("[User sent media without caption]", "run-1"));
    expect(state.chatMessages).toHaveLength(1);
    expect(state.chatMessages[0]?.content).toContainEqual(FILE);
  });

  it("keeps two equal messages sent one after the other", () => {
    const state = {
      sessionKey: SESSION,
      chatMessages: [optimistic("好", "run-1"), optimistic("好", "run-2")],
    };
    apply(state, durable("好", "run-1"));
    expect(state.chatMessages.map((row) => (row["__openclaw"] as Row | undefined)?.id)).toEqual([
      "m-run-1",
      undefined,
    ]);
    expect(state.chatMessages[1]?.[OPTIMISTIC_RUN_ID]).toBe("run-2");
  });
});

describe("keepInFlightUserSends", () => {
  const older = durable("早", "run-0");
  const echo = optimistic("看图", "run-1", { content: [{ type: "text", text: "看图" }, PREVIEW] });
  const inFlight = () => true;

  it("puts back the message being sent when the snapshot predates it", () => {
    expect(keepInFlightUserSends([older], [older, echo], inFlight)).toEqual([older, echo]);
  });

  it("adds it once even if it is shown before and after the request", () => {
    expect(
      keepInFlightUserSends([older], [older, echo, older, { ...echo }], inFlight),
    ).toHaveLength(2);
  });

  it("does not add a send the snapshot already has, and keeps the preview", () => {
    const [, row] = keepInFlightUserSends(
      [older, durable("看图", "run-1")],
      [older, echo],
      inFlight,
    );
    expect((row as Row).content).toEqual([{ type: "text", text: "看图" }, PREVIEW]);
    expect((row as Row)[OPTIMISTIC_RUN_ID]).toBeUndefined();
  });

  it("lets a finished send go", () => {
    const history = [older];
    expect(keepInFlightUserSends(history, [older, echo], () => false)).toBe(history);
  });
});
