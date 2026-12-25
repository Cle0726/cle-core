// K6-15 ask-user runtime-controller tests, from super-pinkie ask-user behavior.
import { describe, expect, it, vi } from "vitest";
import { createAskUserController } from "./ask-user-controller.ts";
import { ASK_MARKER, type AskUserRecord } from "./ask-user-helpers.ts";

const KEY = "agent:project:dashboard:aaa";
const record: AskUserRecord = {
  id: "q1",
  question: "用哪个配色？",
  options: [
    { label: "粉", description: "暖" },
    { label: "蓝", description: "冷" },
  ],
};

function harness(options: { metre?: boolean; sessionKey?: string } = {}) {
  let storage: string | null = null;
  const answers: string[] = [];
  const errors: string[] = [];
  const snapshots: ReturnType<ReturnType<typeof createAskUserController>["getSnapshot"]>[] = [];
  const controller = createAskUserController({
    isMetre: () => options.metre === true,
    getSessionKey: () => options.sessionKey ?? KEY,
    readClosed: () => storage,
    writeClosed: (raw) => {
      storage = raw;
    },
    onAnswer: (text) => answers.push(text),
    onError: (message) => errors.push(message),
    onChange: (snapshot) => snapshots.push(snapshot),
  });
  return { controller, answers, errors, snapshots, storage: () => storage };
}

describe("createAskUserController", () => {
  it("ignores gateway events from another session", () => {
    const h = harness();
    h.controller.handleGatewayEvent("agent", {
      sessionKey: "agent:main:other",
      stream: "tool",
      data: { name: "ask_user", phase: "result", result: `${ASK_MARKER}${JSON.stringify(record)}` },
    });
    expect(h.controller.getSnapshot().card).toBeNull();

    h.controller.show(record);
    h.controller.handleGatewayEvent("session.message", {
      sessionKey: "agent:main:other",
      message: { role: "user", content: "【回答碧琪的提问】用哪个配色？" },
    });
    expect(h.controller.getSnapshot().card).not.toBeNull();
  });

  it("opens a card on an ask_user tool result", () => {
    const h = harness();
    h.controller.handleGatewayEvent("agent", {
      sessionKey: KEY,
      stream: "tool",
      data: { name: "ask_user", phase: "result", result: `${ASK_MARKER}${JSON.stringify(record)}` },
    });
    expect(h.controller.getSnapshot().card?.record).toEqual(record);
    expect(h.controller.getSnapshot().card?.metre).toBe(false);
  });

  it("marks a metre card with the metre answer prefix", () => {
    const h = harness({ metre: true });
    h.controller.show(record);
    expect(h.controller.getSnapshot().card?.metre).toBe(true);
    h.controller.submit(["粉"]);
    expect(h.answers[0]).toContain("【回答提问】");
  });

  it("ignores error results and non-ask_user tools", () => {
    const h = harness();
    h.controller.handleGatewayEvent("agent", {
      stream: "tool",
      data: {
        name: "ask_user",
        phase: "result",
        isError: true,
        result: `${ASK_MARKER}${JSON.stringify(record)}`,
      },
    });
    h.controller.handleGatewayEvent("agent", {
      stream: "tool",
      data: { name: "other", phase: "result", result: `${ASK_MARKER}${JSON.stringify(record)}` },
    });
    expect(h.controller.getSnapshot().card).toBeNull();
  });

  it("submit builds the answer and closes the card as answered", () => {
    const h = harness();
    h.controller.show(record);
    h.controller.submit(["粉", "蓝"], "再想想");
    expect(h.answers).toEqual(["【回答碧琪的提问】用哪个配色？\n我的选择：粉、蓝\n补充：再想想"]);
    expect(h.controller.getSnapshot().exit).toBe("answered");
    expect(h.controller.getSnapshot().card).toBeNull();
  });

  it("reports a missing composer instead of auto-sending", () => {
    const controller = createAskUserController({
      onError: (message) => expect(message).toBe("没找到输入框，答案没有发出去"),
    });
    controller.show(record);
    controller.submit(["粉"]);
    expect(controller.getSnapshot().card).not.toBeNull();
  });

  it("a real user message settles the card; invisible whitespace does not", () => {
    const h = harness();
    h.controller.show(record);
    h.controller.handleGatewayEvent("session.message", {
      message: { role: "user", content: "  ​​  " },
    });
    expect(h.controller.getSnapshot().card).not.toBeNull();
    h.controller.handleGatewayEvent("session.message", {
      message: { role: "user", content: "【回答碧琪的提问】用哪个配色？" },
    });
    expect(h.controller.getSnapshot().card).toBeNull();
    expect(h.controller.getSnapshot().exit).toBe("dismiss");
  });

  it("closed cards never reopen, even on history restore", () => {
    const h = harness();
    h.controller.show(record);
    h.controller.close("dismiss");
    h.controller.show(record);
    expect(h.controller.getSnapshot().card).toBeNull();
    expect(h.storage()).toContain("q1");
  });

  it("restores a pending question from history", () => {
    const h = harness();
    h.controller.restoreFromHistory([
      { role: "assistant", content: "old" },
      {
        role: "toolresult",
        toolName: "ask_user",
        toolCallId: "t1",
        content: `${ASK_MARKER}${JSON.stringify(record)}`,
      },
    ]);
    expect(h.controller.getSnapshot().card?.record.id).toBe("q1");
    expect(h.controller.getSnapshot().card?.fromHistory).toBe(true);
  });

  it("does not restore when a real user reply follows", () => {
    const h = harness();
    h.controller.restoreFromHistory([
      {
        role: "toolresult",
        toolName: "ask_user",
        toolCallId: "t1",
        content: `${ASK_MARKER}${JSON.stringify(record)}`,
      },
      { role: "user", content: "【回答碧琪的提问】用哪个配色？" },
    ]);
    expect(h.controller.getSnapshot().card).toBeNull();
  });

  it("does not auto-click or create window globals", () => {
    const before = Object.keys(globalThis).filter((key) => key.startsWith("__laolao"));
    const h = harness();
    h.controller.show(record);
    const after = Object.keys(globalThis).filter((key) => key.startsWith("__laolao"));
    expect(after).toEqual(before);
    const dispose = vi.fn();
    h.controller.dispose();
    dispose();
  });
});

it("rejects a late B history result after A to B to C", () => {
  const opts = { sessionKey: "agent:main:A" };
  const h = harness(opts);
  h.controller.show(record);
  opts.sessionKey = "agent:main:B";
  h.controller.handleSessionChange();
  expect(h.controller.getSnapshot().card).toBeNull();
  opts.sessionKey = "agent:main:C";
  h.controller.handleSessionChange();
  h.controller.restoreFromHistory(
    [
      {
        role: "toolResult",
        toolName: "ask_user",
        text: `${ASK_MARKER}${JSON.stringify({ ...record, id: "late-B" })}`,
      },
    ],
    "agent:main:B",
  );
  expect(h.controller.getSnapshot().card).toBeNull();
});

it("never revives a late B receipt or answered history after 3.5 seconds in C", async () => {
  vi.useFakeTimers();
  try {
    const opts = { sessionKey: "agent:main:A" };
    const h = harness(opts);
    h.controller.show(record);
    h.controller.submit(["粉"]);
    opts.sessionKey = "agent:main:B";
    h.controller.handleSessionChange();
    h.controller.show({ ...record, id: "B-live" });
    opts.sessionKey = "agent:main:C";
    h.controller.handleSessionChange();
    h.controller.restoreFromHistory(
      [
        {
          role: "toolresult",
          toolName: "ask_user",
          content: `${ASK_MARKER}${JSON.stringify(record)}`,
        },
        { role: "user", content: "回答" },
      ],
      opts.sessionKey,
    );
    setTimeout(() => {
      h.controller.handleGatewayEvent("agent", {
        sessionKey: "agent:main:B",
        stream: "tool",
        data: {
          name: "ask_user",
          phase: "result",
          result: `${ASK_MARKER}${JSON.stringify({ ...record, id: "B-late" })}`,
        },
      });
      h.controller.restoreFromHistory(
        [
          {
            role: "toolresult",
            toolName: "ask_user",
            content: `${ASK_MARKER}${JSON.stringify({ ...record, id: "B-late" })}`,
          },
        ],
        "agent:main:B",
      );
    }, 3_500);
    await vi.advanceTimersByTimeAsync(3_600);
    expect(h.controller.getSnapshot().card).toBeNull();
    expect(h.answers).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});
