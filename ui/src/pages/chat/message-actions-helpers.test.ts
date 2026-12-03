// Control UI tests cover message-actions pure helpers behavior.
import { describe, expect, it } from "vitest";
import {
  agentIdFromSessionKey,
  entryIdOf,
  extractMessageText,
  formatShortModelName,
  isChatPaneBusy,
  isReadonlySessionKey,
  isSideBySideSupported,
  joinMessagesMarkdown,
  markdownToPlainText,
  matchHistoryItem,
  mergePendingRatings,
} from "./message-actions-helpers.ts";

describe("isReadonlySessionKey", () => {
  it("rejects subagent session keys", () => {
    expect(isReadonlySessionKey("agent:main:subagent:abc-123")).toBe(true);
    expect(isReadonlySessionKey("agent:main:SubAgent:abc")).toBe(true);
  });

  it("rejects persona session keys", () => {
    expect(isReadonlySessionKey("agent:main:persona-x")).toBe(true);
    expect(isReadonlySessionKey("agent:main:persona:x")).toBe(true);
  });

  it("accepts ordinary chat session keys", () => {
    expect(isReadonlySessionKey("agent:main:main")).toBe(false);
    expect(isReadonlySessionKey("agent:main:channel:telegram:123")).toBe(false);
    expect(isReadonlySessionKey("")).toBe(false);
    expect(isReadonlySessionKey(undefined)).toBe(false);
  });
});

describe("agentIdFromSessionKey", () => {
  it("extracts the agent segment", () => {
    expect(agentIdFromSessionKey("agent:pinkie:main")).toBe("pinkie");
    expect(agentIdFromSessionKey("agent:work:subagent:x")).toBe("work");
  });

  it("falls back to main", () => {
    expect(agentIdFromSessionKey("agent::broken")).toBe("main");
    expect(agentIdFromSessionKey("session-123")).toBe("main");
    expect(agentIdFromSessionKey("")).toBe("main");
    expect(agentIdFromSessionKey(undefined)).toBe("main");
  });
});

describe("isChatPaneBusy", () => {
  it("is busy when any run flag is set", () => {
    expect(isChatPaneBusy({ chatRunId: "run-1" })).toBe(true);
    expect(isChatPaneBusy({ chatSending: true })).toBe(true);
    expect(isChatPaneBusy({ chatStream: {} })).toBe(true);
  });

  it("is idle otherwise", () => {
    expect(isChatPaneBusy({})).toBe(false);
    expect(isChatPaneBusy({ chatRunId: "", chatSending: false, chatStream: null })).toBe(false);
    expect(isChatPaneBusy(null)).toBe(false);
    expect(isChatPaneBusy(undefined)).toBe(false);
  });
});

describe("matchHistoryItem", () => {
  const history = [
    { id: "u1", role: "user", timestamp: 100, content: "hi" },
    { messageId: "a1", role: "assistant", timestamp: 200, content: "hello" },
    { role: "user", timestamp: 300, content: "by role" },
  ];

  it("matches by direct id", () => {
    expect(matchHistoryItem("msg:u1", history)).toBe(history[0]);
  });

  it("matches by direct messageId", () => {
    expect(matchHistoryItem("msg:a1", history)).toBe(history[1]);
  });

  it("matches by role:timestamp:index prefix with numeric tail", () => {
    expect(matchHistoryItem("msg:user:300:0", history)).toBe(history[2]);
    expect(matchHistoryItem("msg:user:300:12", history)).toBe(history[2]);
  });

  it("rejects non-numeric tails and wrong prefixes", () => {
    expect(matchHistoryItem("msg:user:300:abc", history)).toBeNull();
    expect(matchHistoryItem("msg:assistant:300:0", history)).toBeNull();
    expect(matchHistoryItem("msg:unknown:999:0", history)).toBeNull();
  });

  it("rejects malformed ids and non-array history", () => {
    expect(matchHistoryItem("bubble-1", history)).toBeNull();
    expect(matchHistoryItem("", history)).toBeNull();
    expect(matchHistoryItem("msg:u1", null)).toBeNull();
    expect(matchHistoryItem("msg:u1", undefined)).toBeNull();
  });

  it("returns null when nothing matches", () => {
    expect(matchHistoryItem("msg:missing", history)).toBeNull();
  });

  it("returns null when several items share an id but no idempotencyKey", () => {
    const dupes = [
      { id: "x", role: "user", timestamp: 1 },
      { id: "x", role: "user", timestamp: 1 },
    ];
    expect(matchHistoryItem("msg:x", dupes)).toBeNull();
  });

  it("takes the last retry candidate when all share one idempotencyKey", () => {
    const retries = [
      { role: "user", timestamp: 100, __openclaw: { idempotencyKey: "send-1" } },
      { role: "user", timestamp: 100, __openclaw: { idempotencyKey: "send-1" } },
    ];
    const match = matchHistoryItem("msg:user:100:1", retries);
    expect(match).toBe(retries[1]);
  });

  it("returns null when retry candidates disagree on idempotencyKey", () => {
    const conflict = [
      { role: "user", timestamp: 100, __openclaw: { idempotencyKey: "send-1" } },
      { role: "user", timestamp: 100, __openclaw: { idempotencyKey: "send-2" } },
    ];
    expect(matchHistoryItem("msg:user:100:1", conflict)).toBeNull();
  });

  it("returns null when retry candidates carry no idempotencyKey", () => {
    const noKey = [
      { role: "user", timestamp: 100, __openclaw: {} },
      { role: "user", timestamp: 100, __openclaw: {} },
    ];
    expect(matchHistoryItem("msg:user:100:1", noKey)).toBeNull();
  });
});

describe("entryIdOf", () => {
  it("reads the openclaw id", () => {
    expect(entryIdOf({ __openclaw: { id: "entry-1" } })).toBe("entry-1");
  });

  it("returns empty string for missing or non-string ids", () => {
    expect(entryIdOf({ __openclaw: {} })).toBe("");
    expect(entryIdOf({ __openclaw: { id: 42 } })).toBe("");
    expect(entryIdOf({})).toBe("");
    expect(entryIdOf(null)).toBe("");
    expect(entryIdOf(undefined)).toBe("");
  });
});

describe("extractMessageText", () => {
  it("returns string content as-is", () => {
    expect(extractMessageText({ content: "hello" })).toBe("hello");
  });

  it("joins text parts with newlines and skips non-text parts", () => {
    expect(
      extractMessageText({
        content: [
          { type: "text", text: "one" },
          { type: "image", url: "x" },
          { type: "text", text: "two" },
          { type: "text", text: 3 },
        ],
      }),
    ).toBe("one\ntwo");
  });

  it("falls back to item.text when content is not an array", () => {
    expect(extractMessageText({ text: "fallback" })).toBe("fallback");
    expect(extractMessageText({ content: 5, text: "fallback" })).toBe("fallback");
  });

  it("returns empty string when nothing usable exists", () => {
    expect(extractMessageText({})).toBe("");
    expect(extractMessageText({ content: [] })).toBe("");
    expect(extractMessageText(null)).toBe("");
    expect(extractMessageText(undefined)).toBe("");
  });
});

describe("joinMessagesMarkdown", () => {
  it("joins non-empty texts with a blank line", () => {
    expect(
      joinMessagesMarkdown([
        { content: "first" },
        { content: "" },
        { content: [{ type: "text", text: "second" }] },
        { content: [] },
      ]),
    ).toBe("first\n\nsecond");
  });

  it("returns empty string when nothing has text", () => {
    expect(joinMessagesMarkdown([])).toBe("");
    expect(joinMessagesMarkdown([{ content: "" }, {}])).toBe("");
  });
});

describe("markdownToPlainText", () => {
  it("strips fenced code blocks but keeps their body", () => {
    expect(markdownToPlainText("```ts\nconst a = 1;\n```")).toBe("const a = 1;");
  });

  it("strips inline code", () => {
    expect(markdownToPlainText("use `npm i` now")).toBe("use npm i now");
  });

  it("strips image syntax keeping alt text", () => {
    expect(markdownToPlainText("![logo](https://x/y.png)")).toBe("logo");
  });

  it("strips link syntax keeping the label", () => {
    expect(markdownToPlainText("see [docs](https://x/y)")).toBe("see docs");
  });

  it("strips ATX headings", () => {
    expect(markdownToPlainText("# Title\n## Sub")).toBe("Title\nSub");
  });

  it("strips blockquote markers", () => {
    expect(markdownToPlainText("> quoted\n> more")).toBe("quoted\nmore");
  });

  it("converts unordered list markers to bullets", () => {
    expect(markdownToPlainText("- one\n* two\n+ three")).toBe("• one\n• two\n• three");
  });

  it("strips bold markers", () => {
    expect(markdownToPlainText("**bold** and __also__")).toBe("bold and also");
  });

  it("strips italic markers", () => {
    expect(markdownToPlainText("*it* and _that_")).toBe("it and that");
  });

  it("strips strikethrough markers", () => {
    expect(markdownToPlainText("~~gone~~")).toBe("gone");
  });

  it("strips table separator rows", () => {
    // The separator line is dropped but its trailing newline stays, matching the source regex.
    expect(markdownToPlainText("a | b\n--- | ---\nc | d")).toBe("a | b\n\nc | d");
  });

  it("collapses runs of blank lines and trims", () => {
    expect(markdownToPlainText("\n\n\nhello\n\n\n\nworld\n\n")).toBe("hello\n\nworld");
  });

  it("keeps line breaks and mixed content intact", () => {
    // `^\s{0,3}` in the source consumes the preceding blank-line newline before list/quote
    // markers, so blank lines around bullets and quotes collapse exactly as upstream does.
    expect(markdownToPlainText("## 标题\n\n- **重点**\n\n> 引用")).toBe("标题\n• 重点\n引用");
  });

  it("returns empty string for empty input", () => {
    expect(markdownToPlainText("")).toBe("");
    expect(markdownToPlainText(null)).toBe("");
    expect(markdownToPlainText(undefined)).toBe("");
  });
});

describe("formatShortModelName", () => {
  const names = new Map([
    ["openai/gpt-5.5", "GPT-5.5"],
    ["minimax/MiniMax-M2.7", "MiniMax M2.7"],
  ]);

  it("prefers the catalog display name", () => {
    expect(formatShortModelName("openai/gpt-5.5", names)).toBe("GPT-5.5");
    expect(formatShortModelName("minimax/MiniMax-M2.7", names)).toBe("MiniMax M2.7");
  });

  it("drops the provider prefix when unknown", () => {
    expect(formatShortModelName("anthropic/claude-sonnet-5", names)).toBe("claude-sonnet-5");
    expect(formatShortModelName("a/b/c", names)).toBe("b/c");
  });

  it("falls back to the default label", () => {
    expect(formatShortModelName("", names)).toBe("这个模型");
    expect(formatShortModelName(undefined, names)).toBe("这个模型");
    expect(formatShortModelName(null, names)).toBe("这个模型");
  });
});

describe("mergePendingRatings", () => {
  it("overwrites truthy pending values and deletes falsy ones", () => {
    const server = { a: "up", b: "down", c: "up" };
    const pending = new Map<string, string | null | undefined>([
      ["b", "up"],
      ["c", null],
      ["d", "down"],
    ]);

    expect(mergePendingRatings(server, pending)).toEqual({ a: "up", b: "up", d: "down" });
  });

  it("does not mutate the inputs", () => {
    const server = { a: "up" };
    const pending = new Map<string, string | null>([["a", null]]);

    const merged = mergePendingRatings(server, pending);

    expect(server).toEqual({ a: "up" });
    expect(pending.get("a")).toBeNull();
    expect(merged).not.toBe(server);
    expect(merged).toEqual({});
  });

  it("handles missing server ratings", () => {
    const pending = new Map<string, string>([["a", "up"]]);
    expect(mergePendingRatings(null, pending)).toEqual({ a: "up" });
    expect(mergePendingRatings(undefined, pending)).toEqual({ a: "up" });
    expect(mergePendingRatings({}, new Map())).toEqual({});
  });
});

describe("isSideBySideSupported", () => {
  it("is supported when the probe returns true or nothing", () => {
    expect(isSideBySideSupported({ supported: () => true })).toBe(true);
    expect(isSideBySideSupported({})).toBe(true);
    expect(isSideBySideSupported({ supported: () => undefined })).toBe(true);
  });

  it("is unsupported when the probe returns false", () => {
    expect(isSideBySideSupported({ supported: () => false })).toBe(false);
  });

  it("is unsupported when absent", () => {
    expect(isSideBySideSupported(null)).toBe(false);
    expect(isSideBySideSupported(undefined)).toBe(false);
  });
});
