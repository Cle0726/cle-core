import { describe, expect, it, vi } from "vitest";
import {
  ChatHistoryLoader,
  extractChatHistoryMessageText,
  fetchChatHistory,
  parseChatHistoryResult,
  parseHistoryTimestamp,
} from "./chat-history-client.js";
import type { ThreadRpc } from "./thread-stream-client.js";

describe("parseHistoryTimestamp", () => {
  it("normalizes millisecond numbers, second numbers, numeric strings, and ISO timestamps", () => {
    expect(parseHistoryTimestamp(1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(parseHistoryTimestamp(1_700_000_000)).toBe(1_700_000_000_000);
    expect(parseHistoryTimestamp("1700000000000")).toBe(1_700_000_000_000);
    expect(parseHistoryTimestamp("2026-12-01T00:00:00.000Z")).toBe(Date.parse("2026-12-01T00:00:00.000Z"));
  });

  it("returns null for absent, zero, negative, or invalid values", () => {
    expect(parseHistoryTimestamp(undefined)).toBeNull();
    expect(parseHistoryTimestamp(null)).toBeNull();
    expect(parseHistoryTimestamp(0)).toBeNull();
    expect(parseHistoryTimestamp(-1)).toBeNull();
    expect(parseHistoryTimestamp("0")).toBeNull();
    expect(parseHistoryTimestamp(" -1 ")).toBeNull();
    expect(parseHistoryTimestamp("not-a-date")).toBeNull();
  });
});

describe("extractChatHistoryMessageText", () => {
  it("extracts plain string content, text content blocks, and fallback text/message fields", () => {
    expect(extractChatHistoryMessageText({ content: "你好世界" })).toBe("你好世界");
    expect(
      extractChatHistoryMessageText({
        content: [
          { type: "thinking", text: "内部思考" },
          { type: "text", text: "第一段" },
          { type: "text", text: "第二段" },
        ],
      }),
    ).toBe("第一段\n第二段");
    expect(extractChatHistoryMessageText({ text: "备用文本" })).toBe("备用文本");
    expect(extractChatHistoryMessageText({ message: "消息字段" })).toBe("消息字段");
    expect(extractChatHistoryMessageText({ content: [{ type: "text", text: "  " }] })).toBe("  ");
    expect(extractChatHistoryMessageText({})).toBe("");
  });
});

describe("parseChatHistoryResult", () => {
  it("uses visible fallback text when earlier fields are blank", () => {
    const result = parseChatHistoryResult({
      messages: [
        { role: "user", content: "  ", text: "  保留缩进" },
        { role: "assistant", content: [{ type: "text", text: "\n" }], text: " ", message: "回复" },
        { role: "user", content: "原文", text: "备用" },
        { role: "assistant", content: [{ type: "thinking", text: "隐藏" }], text: " " },
      ],
    }, "session");
    expect(result?.messages.map((entry) => entry.text)).toEqual(["  保留缩进", "回复", "原文"]);
  });

  it("uses the next valid time when a numeric timestamp string is non-positive", () => {
    const parsed = parseChatHistoryResult({
      sessionKey: "agent:metre:s1",
      messages: [
        { role: "user", content: "first", timestamp: "0", at: "1700000000" },
        { role: "assistant", content: "second", timestamp: "-1" },
      ],
    });
    expect(parsed?.messages.map((message) => message.timestamp)).toEqual([1_700_000_000_000, null]);
  });

  it("parses well-formed history payloads and drops malformed/empty messages", () => {
    const parsed = parseChatHistoryResult({
      sessionKey: "agent:metre:old-1",
      sessionId: "sid-1",
      offset: 0,
      nextOffset: 2,
      hasMore: true,
      totalMessages: 5,
      messages: [
        {
          id: "m-1",
          role: "user",
          content: "帮我看一下日志",
          idempotencyKey: "idem-1",
          timestamp: 1_700_000_001_000,
        },
        {
          messageId: "m-2",
          role: "assistant",
          runId: "run-1",
          content: [{ type: "text", text: "日志没有异常。" }],
          createdAt: "2026-12-01T00:00:02.000Z",
        },
        { role: "user", content: "   " }, // blank text: skipped
        { role: "unknown-role", content: "ignored" },
        null,
      ],
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.sessionKey).toBe("agent:metre:old-1");
    expect(parsed?.sessionId).toBe("sid-1");
    expect(parsed?.offset).toBe(0);
    expect(parsed?.nextOffset).toBe(2);
    expect(parsed?.hasMore).toBe(true);
    expect(parsed?.totalMessages).toBe(5);
    expect(parsed?.messages).toHaveLength(2);
    expect(parsed?.messages[0]).toMatchObject({
      messageId: "m-1",
      idempotencyKey: "idem-1",
      role: "user",
      text: "帮我看一下日志",
      timestamp: 1_700_000_001_000,
    });
    expect(parsed?.messages[1]).toMatchObject({
      messageId: "m-2",
      runId: "run-1",
      role: "assistant",
      text: "日志没有异常。",
      timestamp: Date.parse("2026-12-01T00:00:02.000Z"),
    });
  });

  it("uses fallbackSessionKey when the payload omits sessionKey", () => {
    const parsed = parseChatHistoryResult({ messages: [] }, "agent:metre:fallback");
    expect(parsed?.sessionKey).toBe("agent:metre:fallback");
    expect(parsed?.messages).toEqual([]);
  });

  it("returns null for invalid payloads or missing sessionKey", () => {
    expect(parseChatHistoryResult(null, "t1")).toBeNull();
    expect(parseChatHistoryResult({ messages: "bad" }, "t1")).toBeNull();
    expect(parseChatHistoryResult({ messages: [] })).toBeNull();
  });
});

describe("fetchChatHistory", () => {
  it("does not publish another session's history and still accepts legacy responses", async () => {
    const messages = [{ id: "m1", role: "user", content: "hello" }];
    const request = vi.fn()
      .mockResolvedValueOnce({ sessionKey: "other", messages })
      .mockResolvedValueOnce({ messages });
    const loader = new ChatHistoryLoader({ request });
    const publish = vi.fn();
    await loader.load("current", publish);
    expect(publish).not.toHaveBeenCalled();
    await loader.load("current", publish);
    expect(publish).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ text: "hello" })]);
  });

  it("requests chat.history with sessionKey and options", async () => {
    const request = vi.fn(async () => ({
      sessionKey: "agent:metre:s1",
      messages: [{ id: "u1", role: "user", content: "旧消息" }],
    }));
    const rpc: ThreadRpc = { request };

    const result = await fetchChatHistory(rpc, "agent:metre:s1", { limit: 50, offset: 10 });
    expect(request).toHaveBeenCalledWith("chat.history", {
      sessionKey: "agent:metre:s1",
      limit: 50,
      offset: 10,
    });
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]?.text).toBe("旧消息");
  });

  it("rejects on empty sessionKey or unparsable payload", async () => {
    const rpc: ThreadRpc = { request: vi.fn(async () => ({ invalid: true })) };
    await expect(fetchChatHistory(rpc, "   ")).rejects.toThrow("sessionKey");
    await expect(fetchChatHistory(rpc, "agent:metre:s1")).rejects.toThrow("chat.history");
  });
});
