import { describe, expect, it } from "vitest";
import { workFirstDeliveryMessages } from "./chat-work-first.ts";

type Row = Record<string, unknown>;

const SESSION = { sessionKey: "agent:main:main" };

function native(extra: Row = {}): Row {
  return {
    role: "assistant",
    provider: "mm",
    stopReason: "stop",
    timestamp: 1000,
    content: "成品已完成。\nMEDIA:/tmp/shot.png",
    ...extra,
  };
}

function mirror(extra: Row = {}): Row {
  return {
    role: "assistant",
    provider: "openclaw",
    model: "gateway-injected",
    idempotencyKey: "run:assistant-media",
    timestamp: 2000,
    content: [
      { type: "text", text: "成品已完成。" },
      { type: "image", url: "shot" },
    ],
    ...extra,
  };
}

function user(text: string): Row {
  return { role: "user", content: [{ type: "text", text }] };
}

describe("workFirstDeliveryMessages (apply-work-first-chat)", () => {
  it("replaces the native reply with its media mirror", () => {
    const copy = mirror();
    expect(workFirstDeliveryMessages([native(), copy], SESSION)).toEqual([copy]);
  });

  it("only replaces the reply directly before the mirror", () => {
    const messages = [native(), user("a"), user("b"), mirror()];
    expect(workFirstDeliveryMessages(messages, SESSION)).toBe(messages);
  });

  it("keeps both when the mirror text differs", () => {
    const messages = [native(), mirror({ content: [{ type: "text", text: "不同回复" }] })];
    expect(workFirstDeliveryMessages(messages, SESSION)).toBe(messages);
  });

  it("leaves non-work sessions alone", () => {
    const messages = [native(), mirror()];
    expect(workFirstDeliveryMessages(messages, { sessionKey: "agent:unrestricted:test" })).toBe(
      messages,
    );
    expect(workFirstDeliveryMessages(messages, undefined)).toBe(messages);
  });

  it("leaves subagent, internal-effects, cron and heartbeat lanes alone", () => {
    const messages = [native(), mirror()];
    for (const lane of ["subagent", "internal-session-effects", "cron", "heartbeat"]) {
      expect(workFirstDeliveryMessages(messages, { sessionKey: `agent:project:${lane}:x` })).toBe(
        messages,
      );
    }
  });

  it("only replaces within 120 seconds and never backwards in time", () => {
    const late = [native(), mirror({ timestamp: 121_000 })];
    expect(workFirstDeliveryMessages(late, SESSION)).toBe(late);
    const edge = mirror({ timestamp: 120_999 });
    expect(workFirstDeliveryMessages([native(), edge], SESSION)).toEqual([edge]);
    const earlier = [native({ timestamp: 3000 }), mirror()];
    expect(workFirstDeliveryMessages(earlier, SESSION)).toBe(earlier);
  });

  it("does not replace a reply the gateway injected itself", () => {
    const messages = [native({ provider: "openclaw" }), mirror()];
    expect(workFirstDeliveryMessages(messages, SESSION)).toBe(messages);
  });

  it("only replaces a finished reply", () => {
    const toolUse = [native({ stopReason: "toolUse" }), mirror()];
    expect(workFirstDeliveryMessages(toolUse, SESSION)).toBe(toolUse);
    const copy = mirror();
    expect(workFirstDeliveryMessages([native({ stopReason: "end_turn" }), copy], SESSION)).toEqual([
      copy,
    ]);
  });

  it("does not match empty text", () => {
    const messages = [
      native({ content: "MEDIA:/tmp/shot.png" }),
      mirror({ content: [{ type: "image", url: "shot" }] }),
    ];
    expect(workFirstDeliveryMessages(messages, SESSION)).toBe(messages);
  });

  it("requires a gateway-injected assistant-media mirror", () => {
    const otherKey = [native(), mirror({ idempotencyKey: "run:assistant" })];
    expect(workFirstDeliveryMessages(otherKey, SESSION)).toBe(otherKey);
    const otherModel = [native(), mirror({ model: "gpt" })];
    expect(workFirstDeliveryMessages(otherModel, SESSION)).toBe(otherModel);
  });

  it("reads the key and record timestamps from __openclaw", () => {
    const copy = mirror({
      idempotencyKey: undefined,
      timestamp: undefined,
      __openclaw: { idempotencyKey: "run:assistant-media", recordTimestampMs: 5000 },
    });
    const prior = native({ timestamp: 99_999_999, __openclaw: { recordTimestampMs: 4000 } });
    expect(workFirstDeliveryMessages([prior, copy], SESSION)).toEqual([copy]);
  });
});
