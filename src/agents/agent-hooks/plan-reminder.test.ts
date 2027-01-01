// Super Pinkie plan-list reminder: when it speaks, where, and for which sessions.
import { describe, expect, it } from "vitest";
import type { AgentMessage } from "../runtime/index.js";
import {
  addPlanReminders,
  PLAN_REMINDER_TEXT,
  PLAN_UNFINISHED_REMINDER_TEXT,
  wantsPlanReminder,
} from "./plan-reminder.js";

const user = (text = "帮我改一下登录页") =>
  ({ role: "user", content: text, timestamp: 1 }) as unknown as AgentMessage;
const result = (toolName: string) =>
  ({
    role: "toolResult",
    toolCallId: `call-${toolName}`,
    toolName,
    content: [{ type: "text", text: "ok" }],
    isError: false,
    timestamp: 1,
  }) as unknown as AgentMessage;
const work = (count: number) => Array.from({ length: count }, () => result("exec"));

function reminded(messages: AgentMessage[] | undefined): number[] {
  return (messages ?? []).flatMap((message, index) =>
    JSON.stringify(message).includes("碧琪 App 附注") ? [index] : [],
  );
}

describe("addPlanReminders", () => {
  it("says nothing for a turn with a couple of tool calls", () => {
    expect(addPlanReminders([user(), ...work(2)])).toBeUndefined();
  });

  it("marks the third tool result of a turn with no list, without touching the input", () => {
    const messages = [user(), ...work(4)];
    const next = addPlanReminders(messages)!;
    expect(reminded(next)).toEqual([3]);
    expect((next[3] as { content: unknown[] }).content).toEqual([
      { type: "text", text: "ok" },
      { type: "text", text: PLAN_REMINDER_TEXT },
    ]);
    expect(reminded(messages)).toEqual([]);
  });

  it("keeps the same place on later calls and repeats only after ten more", () => {
    expect(reminded(addPlanReminders([user(), ...work(14)]))).toEqual([3, 13]);
  });

  it("stays quiet once the list is kept up to date, and speaks when it goes stale", () => {
    const kept = [user(), result("plan_update"), ...work(9), result("plan_update"), ...work(9)];
    expect(addPlanReminders(kept)).toBeUndefined();
    expect(reminded(addPlanReminders([user(), result("plan_update"), ...work(10)]))).toEqual([11]);
  });

  it("counts from the latest user message and ignores memory lookups", () => {
    expect(addPlanReminders([user(), ...work(2), user("继续"), ...work(2)])).toBeUndefined();
    expect(
      addPlanReminders([user(), result("memory_search"), result("memory_get"), ...work(2)]),
    ).toBeUndefined();
  });
});

describe("wantsPlanReminder", () => {
  const toolNames = ["exec", "plan_update"];

  it.each(["main", "project", "thinking", "learning", "metre"])("is on for %s chats", (mode) => {
    expect(wantsPlanReminder({ toolNames, sessionKey: `agent:${mode}:main` })).toBe(true);
  });

  it("is off without the list tool and in sessions whose list nobody sees", () => {
    expect(wantsPlanReminder({ toolNames: ["exec"], sessionKey: "agent:main:main" })).toBe(false);
    for (const sessionKey of [
      "agent:unrestricted:main",
      "agent:roles:main",
      "agent:main:subagent:abc",
      "agent:metre:pinkie-child:abc",
      "agent:main:cron:nightly",
      undefined,
    ]) {
      expect(wantsPlanReminder({ toolNames, sessionKey })).toBe(false);
    }
  });
});

describe("a follow-up over an unfinished list", () => {
  const items = (second: string) => [
    { id: "1", text: "读代码", status: "completed" },
    { id: "2", text: "改登录页", status: second },
  ];
  // Replayed history has `details` stripped and keeps the JSON the tool returned.
  const listed = (second: string, details = false) =>
    ({
      ...result("plan_update"),
      content: [{ type: "text", text: JSON.stringify({ items: items(second) }) }],
      ...(details ? { details: { items: items(second) } } : {}),
    }) as unknown as AgentMessage;
  const textAt = (messages: AgentMessage[] | undefined, index: number) =>
    (messages?.[index] as { content: Array<{ text: string }> } | undefined)?.content.at(-1)?.text;

  it.each([true, false])("speaks at the first tool call (details: %s)", (details) => {
    const messages = [
      user(),
      listed("in_progress", details),
      user("顺便把注册页也改了"),
      ...work(2),
    ];
    const next = addPlanReminders(messages);
    expect(reminded(next)).toEqual([3]);
    expect(textAt(next, 3)).toBe(PLAN_UNFINISHED_REMINDER_TEXT);
  });

  it("says nothing early once the list is finished or rewritten first", () => {
    expect(
      addPlanReminders([user(), listed("completed"), user("谢谢"), ...work(2)]),
    ).toBeUndefined();
    const rewritten = [
      user(),
      listed("in_progress"),
      user("加一步"),
      listed("in_progress"),
      ...work(2),
    ];
    expect(addPlanReminders(rewritten)).toBeUndefined();
  });

  it("looks past a rejected update for the list on screen", () => {
    const rejected = {
      ...result("plan_update"),
      content: [{ type: "text", text: '{"error":"x"}' }],
    } as unknown as AgentMessage;
    const next = addPlanReminders([user(), listed("pending"), rejected, user("继续"), ...work(1)]);
    expect(reminded(next)).toEqual([4]);
  });
});
