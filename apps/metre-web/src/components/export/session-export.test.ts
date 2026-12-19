import { describe, expect, it } from "vitest";
import type {
  ContinuationWakeHintItem,
  EventTurnItem,
  SessionReplacedBannerItem,
  ThreadTurnItem,
} from "../../state/thread-store.js";
import { exportSession, exportSessionAsJson, exportSessionAsMarkdown } from "./session-export.js";

function fakeSecret(): string {
  return "sk-" + "a1b2c3".repeat(3);
}

function assistantEvent(sequence: number, text: string): EventTurnItem {
  return {
    type: "event",
    id: `evt-${sequence}`,
    sequence,
    threadId: "thread-1",
    kind: "message",
    envelope: {
      sequence,
      threadId: "thread-1",
      kind: "message",
      payload: { role: "assistant", text },
    },
  };
}

function userEventWithSpeaker(sequence: number, text: string): EventTurnItem {
  return {
    type: "event",
    id: `evt-${sequence}`,
    sequence,
    threadId: "thread-1",
    kind: "message",
    envelope: {
      sequence,
      threadId: "thread-1",
      kind: "message",
      payload: { speaker: "user", content: text },
    },
  };
}

function opaqueEvent(sequence: number, kind: string): EventTurnItem {
  return {
    type: "event",
    id: `evt-${sequence}`,
    sequence,
    threadId: "thread-1",
    kind,
    envelope: {
      sequence,
      threadId: "thread-1",
      kind,
      payload: { someOtherField: 1 },
    },
  };
}

function sessionReplacedBanner(sequence: number, text: string): SessionReplacedBannerItem {
  return {
    type: "session_replaced",
    id: `sr-${sequence}`,
    sequence,
    threadId: "thread-1",
    reason: "compaction",
    previousSessionKey: "a",
    newSessionKey: "b",
    label: "压缩换记录",
    text,
  };
}

function continuationWake(sequence: number, jobId: string | null): ContinuationWakeHintItem {
  return {
    type: "continuation_wake",
    id: `cw-${sequence}`,
    sequence,
    threadId: "thread-1",
    jobId,
    detail: null,
  };
}

describe("exportSessionAsMarkdown", () => {
  it("renders the session title as an H1 heading", () => {
    const md = exportSessionAsMarkdown({ sessionTitle: "My Title", threadId: "t1", items: [] });
    expect(md.startsWith("# My Title\n")).toBe(true);
  });

  it("falls back to a default heading for an empty title", () => {
    const md = exportSessionAsMarkdown({ sessionTitle: "", threadId: "t1", items: [] });
    expect(md.startsWith("# 会话记录\n")).toBe(true);
  });

  it("strips newlines from the title", () => {
    const md = exportSessionAsMarkdown({ sessionTitle: "line1\nline2", threadId: "t1", items: [] });
    expect(md.startsWith("# line1 line2\n")).toBe(true);
  });

  it("redacts a secret embedded in the title", () => {
    const title = `prefix ${fakeSecret()} suffix`;
    const md = exportSessionAsMarkdown({ sessionTitle: title, threadId: "t1", items: [] });
    expect(md).not.toContain(fakeSecret());
  });

  it("renders an assistant message event using the role field", () => {
    const items: ThreadTurnItem[] = [assistantEvent(1, "hello there")];
    const md = exportSessionAsMarkdown({ sessionTitle: "T", threadId: "t1", items });
    expect(md).toContain("**assistant**");
    expect(md).toContain("hello there");
  });

  it("falls back to the speaker field and content field when role and text are absent", () => {
    const items: ThreadTurnItem[] = [userEventWithSpeaker(1, "a question")];
    const md = exportSessionAsMarkdown({ sessionTitle: "T", threadId: "t1", items });
    expect(md).toContain("**user**");
    expect(md).toContain("a question");
  });

  it("redacts a secret embedded in event text", () => {
    const items: ThreadTurnItem[] = [assistantEvent(1, `here: ${fakeSecret()}`)];
    const md = exportSessionAsMarkdown({ sessionTitle: "T", threadId: "t1", items });
    expect(md).not.toContain(fakeSecret());
  });

  it("renders an opaque or unknown event kind by showing role and kind without a text field", () => {
    const items: ThreadTurnItem[] = [opaqueEvent(1, "tool_call")];
    const md = exportSessionAsMarkdown({ sessionTitle: "T", threadId: "t1", items });
    expect(md).toContain("tool_call");
  });

  it("renders a session_replaced banner as a blockquote with its label and redacted text", () => {
    const items: ThreadTurnItem[] = [sessionReplacedBanner(1, `switched, secret ${fakeSecret()}`)];
    const md = exportSessionAsMarkdown({ sessionTitle: "T", threadId: "t1", items });
    expect(md).toContain("> **压缩换记录**");
    expect(md).not.toContain(fakeSecret());
  });

  it("renders a continuation_wake hint with its job id when present", () => {
    const items: ThreadTurnItem[] = [continuationWake(1, "job-42")];
    const md = exportSessionAsMarkdown({ sessionTitle: "T", threadId: "t1", items });
    expect(md).toContain("job-42");
  });

  it("renders a continuation_wake hint without a job suffix when jobId is null", () => {
    const items: ThreadTurnItem[] = [continuationWake(1, null)];
    const md = exportSessionAsMarkdown({ sessionTitle: "T", threadId: "t1", items });
    expect(md).toContain("已从后台继续执行");
    expect(md).not.toContain("（job");
  });

  it("collapses runs of blank lines down to a single blank line", () => {
    const items: ThreadTurnItem[] = [assistantEvent(1, "a"), assistantEvent(2, "b")];
    const md = exportSessionAsMarkdown({ sessionTitle: "T", threadId: "t1", items });
    expect(md).not.toMatch(/\n{3,}/);
  });

  it("ends with exactly one trailing newline", () => {
    const md = exportSessionAsMarkdown({ sessionTitle: "T", threadId: "t1", items: [] });
    expect(md.endsWith("\n")).toBe(true);
    expect(md.endsWith("\n\n")).toBe(false);
  });

  it("renders multiple items in sequence order as given", () => {
    const items: ThreadTurnItem[] = [assistantEvent(1, "first"), assistantEvent(2, "second")];
    const md = exportSessionAsMarkdown({ sessionTitle: "T", threadId: "t1", items });
    expect(md.indexOf("first")).toBeLessThan(md.indexOf("second"));
  });
});

describe("exportSessionAsJson", () => {
  it("produces valid JSON containing the redacted session title and threadId", () => {
    const title = `secret ${fakeSecret()}`;
    const json = exportSessionAsJson({ sessionTitle: title, threadId: "thread-9", items: [] });
    const parsed = JSON.parse(json) as { sessionTitle: string; threadId: string; items: unknown[] };
    expect(parsed.sessionTitle).not.toContain(fakeSecret());
    expect(parsed.threadId).toBe("thread-9");
    expect(parsed.items).toEqual([]);
  });

  it("redacts a secret inside an event text field", () => {
    const items: ThreadTurnItem[] = [assistantEvent(1, `leak: ${fakeSecret()}`)];
    const json = exportSessionAsJson({ sessionTitle: "T", threadId: "t1", items });
    expect(json).not.toContain(fakeSecret());
  });

  it("is valid, parseable JSON for a non-trivial payload", () => {
    const items: ThreadTurnItem[] = [
      assistantEvent(1, "hello"),
      sessionReplacedBanner(2, "switched"),
      continuationWake(3, "job-1"),
    ];
    const json = exportSessionAsJson({ sessionTitle: "T", threadId: "t1", items });
    expect(() => JSON.parse(json)).not.toThrow();
  });
});

describe("exportSession", () => {
  it("dispatches to the markdown renderer and tags the result accordingly", () => {
    const result = exportSession({ sessionTitle: "T", threadId: "t1", items: [] }, "markdown");
    expect(result.format).toBe("markdown");
    expect(result.content.startsWith("# T")).toBe(true);
  });

  it("dispatches to the json renderer and tags the result accordingly", () => {
    const result = exportSession({ sessionTitle: "T", threadId: "t1", items: [] }, "json");
    expect(result.format).toBe("json");
    expect(() => JSON.parse(result.content)).not.toThrow();
  });
});

it("exports the same conversational text shown in the timeline without expanding unknown events", () => {
  function event(kind: string, payload: unknown, sequence: number): EventTurnItem {
    const base = assistantEvent(sequence, "");
    return { ...base, kind, envelope: { ...base.envelope, kind, payload } };
  }
  const items = [
    event("user_message", "问题", 1),
    event("assistant_message", { data: { delta: "回答" } }, 2),
    event("agent_item", { data: { role: "assistant", text: "补充 " + fakeSecret() } }, 3),
    event("other", { data: { text: "不可见" } }, 4),
    event("assistant_message", { text: "优先", data: { role: "internal", delta: "不可见" } }, 5),
  ];
  const md = exportSessionAsMarkdown({ sessionTitle: "T", threadId: "thread-1", items });
  expect(md).toContain("**user**：问题");
  expect(md).toContain("**assistant**：回答");
  expect(md).toContain("**assistant**：补充");
  expect(md).not.toContain(fakeSecret());
  expect(md).toContain("**assistant**：优先");
  expect(md).not.toContain("不可见");
});

it("redacts the JSON thread ID as well as nested event metadata", () => {
  const json = exportSessionAsJson({ sessionTitle: "T", threadId: fakeSecret(), items: [] });
  expect(json).not.toContain(fakeSecret());
});

it("redacts a free-text role even when the message body is safe", () => {
  const item = assistantEvent(1, "hello");
  const envelope = { ...item.envelope, payload: { role: fakeSecret(), text: "hello" } };
  const md = exportSessionAsMarkdown({ sessionTitle: "T", threadId: "t", items: [{ ...item, envelope }] });
  expect(md).toContain("hello");
  expect(md).not.toContain(fakeSecret());
});

it("redacts unknown event kinds and speakers in the markdown fallback", () => {
  const item = assistantEvent(1, "");
  const envelope = { ...item.envelope, kind: fakeSecret(), payload: { speaker: fakeSecret() } };
  const items = [{ ...item, kind: envelope.kind, envelope }];
  expect(exportSessionAsMarkdown({ sessionTitle: "T", threadId: "t", items })).not.toContain(fakeSecret());
});

it("keeps lone carriage returns out of the heading but preserves body line breaks", () => {
  const md = exportSessionAsMarkdown({
    sessionTitle: "One\r# Two\r\nThree\nFour",
    threadId: "t1",
    items: [assistantEvent(1, "body\rnext")],
  });
  expect(md.startsWith("# One # Two Three Four\n\n")).toBe(true);
  expect(md).toContain("body\rnext");
});
