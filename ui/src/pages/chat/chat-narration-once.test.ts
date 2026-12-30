import { describe, expect, it } from "vitest";
import { buildChatTimelineItems, type BuildChatItemsProps } from "./chat-thread.ts";
import { pinkieApplySessionMessage } from "./chat-timeline-live.ts";
import { withoutSavedNarration } from "./chat-timeline.ts";

const FIRST = "碧琪先打开学习通看看。";
const SECOND = "浏览器小窗提示需要接管，碧琪直接换用后台搜索来找。";

/** What one turn looks like on screen: every piece of prose, in order. */
function prose(props: Partial<BuildChatItemsProps>): string[] {
  const found: string[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    const item = (value ?? {}) as Record<string, any>;
    if (item.kind === "stream") {
      found.push(item.text);
    }
    for (const entry of item.messages ?? []) {
      for (const part of entry.message?.content ?? []) {
        if (part.type === "text" && ["assistant"].includes(entry.message.role)) {
          found.push(part.text);
        }
      }
    }
    walk(item.processRows ?? []);
  };
  walk(
    buildChatTimelineItems({
      sessionKey: "agent:main:narration",
      messages: [],
      toolMessages: [],
      streamSegments: [],
      stream: null,
      streamStartedAt: null,
      showToolCalls: true,
      ...props,
    }),
  );
  return found.filter((text) => text.trim());
}

const user = {
  role: "user",
  content: [{ type: "text", text: "学习通的窗口化技术是什么" }],
  timestamp: 1,
  __openclaw: { id: "u1" },
};

/** The kernel saves a sentence together with the tool call it introduces. */
function saved(texts: string[]): unknown[] {
  const state: Record<string, unknown> = {
    sessionKey: "agent:main:narration",
    currentSessionId: "s1",
    chatRunId: "run",
    chatMessages: [user],
  };
  texts.forEach((text, index) =>
    pinkieApplySessionMessage(
      state,
      {
        sessionId: "s1",
        message: {
          role: "assistant",
          stopReason: "toolUse",
          timestamp: 10 + index * 10,
          __openclaw: { id: `a${index}` },
          content: [
            { type: "text", text },
            { type: "toolCall", id: `call-${index}`, name: "web_search", arguments: {} },
          ],
        },
      },
      true,
    ),
  );
  return state.chatMessages as unknown[];
}

const tool = (index: number) => ({
  role: "assistant",
  toolCallId: `call-${index}`,
  timestamp: 11 + index * 10,
  content: [{ type: "toolcall", name: "web_search", arguments: {} }],
});
const segment = (text: string, index: number) => ({
  text,
  ts: 11 + index * 10,
  toolCallId: `call-${index}`,
});

describe("a sentence said between two steps", () => {
  it("shows once when the first sentence is both live and saved", () => {
    expect(
      prose({
        messages: saved([FIRST]),
        toolMessages: [tool(0)],
        streamSegments: [segment(FIRST, 0)],
      }),
    ).toEqual([FIRST]);
  });

  it("shows once for the second sentence as well", () => {
    expect(
      prose({
        messages: saved([FIRST, SECOND]),
        toolMessages: [tool(0), tool(1)],
        streamSegments: [segment(FIRST, 0), segment(SECOND, 1)],
      }),
    ).toEqual([FIRST, SECOND]);
  });

  it("shows once when only the newest step is still live", () => {
    expect(
      prose({
        messages: saved([FIRST, SECOND]),
        toolMessages: [tool(1)],
        streamSegments: [segment(SECOND, 1)],
      }),
    ).toEqual([FIRST, SECOND]);
  });

  it("shows once while the sentence has not left the live line yet", () => {
    expect(
      prose({ messages: saved([FIRST, SECOND]), stream: SECOND, streamStartedAt: 21 }),
    ).toEqual([FIRST, SECOND]);
  });

  it("keeps new words that follow what is already saved", () => {
    const next = "找到了，下面说重点。";
    expect(
      prose({
        messages: saved([FIRST, SECOND]),
        stream: `${FIRST}\n\n${SECOND}\n\n${next}`,
        streamStartedAt: 31,
      }),
    ).toEqual([FIRST, SECOND, next]);
  });

  it("shows once when a parallel tool call and clock-skewed stream segment sit beside saved narration", () => {
    const note = "Documents 里都是老板自己的项目，不能乱删。碧琪去看里面哪些是可再生的构建产物，同时扫 F 盘。";
    expect(
      prose({
        messages: saved([note]),
        toolMessages: [
          { ...tool(0), timestamp: 11 },
          { ...tool(1), timestamp: 12 },
        ],
        streamSegments: [{ text: note, ts: 25, toolCallId: "call-0" }],
      }),
    ).toEqual([note]);
  });

  it("shows once even when the saved pre-tool assistant message has no stopReason", () => {
    expect(
      prose({
        messages: [
          user,
          {
            role: "assistant",
            timestamp: 10,
            __openclaw: { id: "a-no-stop" },
            content: [{ type: "text", text: FIRST }],
          },
        ],
        toolMessages: [tool(0), tool(1)],
        streamSegments: [segment(FIRST, 0)],
      }),
    ).toEqual([FIRST]);
  });

  it("drops a duplicate materialized stream fallback separated from durable narration by a tool row", () => {
    expect(
      prose({
        messages: [
          ...saved([FIRST]),
          {
            role: "assistant",
            timestamp: 15,
            content: [{ type: "text", text: FIRST }],
            openclawStreamFallback: { replacementText: FIRST, source: "segment" },
          },
        ],
        toolMessages: [tool(0), tool(1)],
      }),
    ).toEqual([FIRST]);
  });

  it("shows once when two live stream segments carry the same narration across tool rows before save", () => {
    expect(
      prose({
        messages: [user],
        toolMessages: [tool(0), tool(1)],
        streamSegments: [
          { text: FIRST, ts: 10, itemId: "preamble-1" },
          { text: FIRST, ts: 20, toolCallId: "call-1" },
        ],
      }),
    ).toEqual([FIRST]);
  });
});

describe("withoutSavedNarration", () => {
  it("ignores line breaks that only one copy has", () => {
    expect(withoutSavedNarration("第一句。\n\n第二句。", ["第一句。", "第二句。"])).toBe("");
  });
  it("hides the part of a saved sentence that has arrived so far", () => {
    expect(withoutSavedNarration("浏览器小窗", [FIRST, SECOND])).toBe("");
  });
  it("hides a partial copy of a middle saved sentence in a three-step turn", () => {
    expect(withoutSavedNarration("浏览器小窗", [FIRST, SECOND, "第三步开始。"])).toBe("");
  });
  it("leaves different words alone", () => {
    expect(withoutSavedNarration("换个办法。", [FIRST, SECOND])).toBe("换个办法。");
    expect(withoutSavedNarration("换个办法。", [])).toBe("换个办法。");
  });
  it("does not take a sentence away because an older one is inside it", () => {
    expect(withoutSavedNarration("好的，继续找。", ["继续找。"])).toBe("好的，继续找。");
  });
});
