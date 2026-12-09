// Channel shared helper tests cover MCP payload normalization and event filtering.
import { describe, expect, it } from "vitest";
import {
  ClaudePermissionRequestSchema,
  extractAttachmentsFromMessage,
  matchEventFilter,
  normalizeApprovalId,
  resolveMessageId,
  summarizeResult,
  summarizeStructuredResult,
  toConversation,
  type QueueEvent,
} from "./channel-shared.js";

describe("resolveMessageId", () => {
  it("prefers the top-level id", () => {
    expect(resolveMessageId({ id: " m1 ", __openclaw: { id: "m2" } })).toBe("m1");
  });

  it("falls back to __openclaw metadata id", () => {
    expect(resolveMessageId({ __openclaw: { id: "m2" } })).toBe("m2");
  });

  it("returns undefined when no id is present", () => {
    expect(resolveMessageId({})).toBeUndefined();
    expect(resolveMessageId({ __openclaw: "nope" })).toBeUndefined();
    expect(resolveMessageId({ id: "   " })).toBeUndefined();
  });
});

describe("summarizeResult", () => {
  it("formats label and count as text content", () => {
    expect(summarizeResult("conversations", 3)).toEqual({
      content: [{ type: "text", text: "conversations: 3" }],
    });
  });
});

describe("summarizeStructuredResult", () => {
  it("appends pretty JSON after the summary line", () => {
    const result = summarizeStructuredResult("events", 1, { a: 1 });
    expect(result.content).toHaveLength(1);
    expect(result.content[0]?.text).toBe('events: 1\n\n{\n  "a": 1\n}');
  });
});

describe("toConversation", () => {
  it("returns null without a channel or recipient", () => {
    expect(toConversation({ key: "k" })).toBeNull();
    expect(toConversation({ key: "k", lastChannel: "slack" })).toBeNull();
    expect(toConversation({ key: "k", lastTo: "u1" })).toBeNull();
  });

  it("prefers deliveryContext and lowercases the channel", () => {
    expect(
      toConversation({
        key: "k",
        lastChannel: "telegram",
        lastTo: "old",
        deliveryContext: { channel: " Slack ", to: "C1", accountId: "a1", threadId: 7 },
        label: "L",
        updatedAt: 42,
      }),
    ).toMatchObject({
      sessionKey: "k",
      channel: "slack",
      to: "C1",
      accountId: "a1",
      threadId: 7,
      label: "L",
      updatedAt: 42,
    });
  });

  it("falls back through last*, channel and origin fields", () => {
    expect(
      toConversation({
        key: "k",
        origin: { provider: "Discord", accountId: "oa", threadId: "t9" },
        lastTo: "U2",
      }),
    ).toMatchObject({
      channel: "discord",
      to: "U2",
      accountId: "oa",
      threadId: "t9",
      updatedAt: null,
    });
    expect(
      toConversation({ key: "k", channel: "Signal", lastTo: "U3", lastAccountId: "la" }),
    ).toMatchObject({ channel: "signal", accountId: "la" });
  });

  it("maps non-numeric updatedAt to null", () => {
    const row = { key: "k", lastChannel: "x", lastTo: "y", updatedAt: null };
    expect(toConversation(row)?.updatedAt).toBeNull();
  });
});

describe("matchEventFilter", () => {
  const message: QueueEvent = {
    cursor: 5,
    type: "message",
    sessionKey: "s1",
    raw: {} as never,
  };
  const approval: QueueEvent = {
    cursor: 6,
    type: "exec_approval_requested",
    raw: {},
  };

  it("drops events at or before the cursor", () => {
    expect(matchEventFilter(message, { afterCursor: 5 })).toBe(false);
    expect(matchEventFilter(message, { afterCursor: 4 })).toBe(true);
  });

  it("matches any event when no session filter is set", () => {
    expect(matchEventFilter(approval, { afterCursor: 0 })).toBe(true);
  });

  it("filters by sessionKey and excludes events without one", () => {
    expect(matchEventFilter(message, { afterCursor: 0, sessionKey: "s1" })).toBe(true);
    expect(matchEventFilter(message, { afterCursor: 0, sessionKey: "s2" })).toBe(false);
    expect(matchEventFilter(approval, { afterCursor: 0, sessionKey: "s1" })).toBe(false);
  });
});

describe("extractAttachmentsFromMessage", () => {
  it("returns [] for non-object or non-array content", () => {
    expect(extractAttachmentsFromMessage(null)).toEqual([]);
    expect(extractAttachmentsFromMessage("x")).toEqual([]);
    expect(extractAttachmentsFromMessage({ content: "text" })).toEqual([]);
  });

  it("keeps only non-text blocks", () => {
    const image = { type: "image", url: "u" };
    expect(
      extractAttachmentsFromMessage({
        content: [{ type: "text", text: "hi" }, image, null, "str", { type: "file" }],
      }),
    ).toEqual([image, { type: "file" }]);
  });
});

describe("normalizeApprovalId", () => {
  it("trims strings and rejects empty or non-string values", () => {
    expect(normalizeApprovalId("  abc ")).toBe("abc");
    expect(normalizeApprovalId("")).toBeUndefined();
    expect(normalizeApprovalId(42)).toBeUndefined();
    expect(normalizeApprovalId(undefined)).toBeUndefined();
  });
});

describe("ClaudePermissionRequestSchema", () => {
  it("rejects payloads missing required params", () => {
    expect(ClaudePermissionRequestSchema.safeParse({}).success).toBe(false);
  });
});
