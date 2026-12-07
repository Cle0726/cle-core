/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import "./metre-turn-item.ts";
import {
  describeEventKind,
  normalizeCodeBlockPayload,
  normalizeMessagePayload,
  normalizeThinkingPayload,
  normalizeToolCardPayload,
} from "./metre-turn-item.ts";
import type { MetreTurnItem } from "./metre-turn-item.ts";
import type { ThreadTurnItem } from "../../state/thread-store.ts";

async function mountItem(
  item: ThreadTurnItem,
): Promise<{ container: HTMLDivElement; el: MetreTurnItem }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(html`<metre-turn-item .item=${item}></metre-turn-item>`, container);
  const el = container.querySelector("metre-turn-item") as MetreTurnItem;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("describeEventKind", () => {
  it("maps known kinds to their Chinese label", () => {
    expect(describeEventKind("assistant_message")).toBe("消息");
    expect(describeEventKind("tool_call")).toBe("工具调用");
    expect(describeEventKind("agent_patch")).toBe("改文件");
  });

  it("falls back to the raw kind string for an unrecognized kind", () => {
    expect(describeEventKind("some.future.kind")).toBe("some.future.kind");
  });
});

describe("normalizeThinkingPayload", () => {
  it("wraps a non-empty string payload as { text }", () => {
    expect(normalizeThinkingPayload("正在读取代码")).toEqual({ text: "正在读取代码" });
  });

  it("passes an empty string through unchanged", () => {
    expect(normalizeThinkingPayload("")).toBe("");
  });

  it("passes a structured object payload through unchanged", () => {
    const payload = { status: "done", text: "分析完成" };
    expect(normalizeThinkingPayload(payload)).toBe(payload);
  });
});

describe("normalizeToolCardPayload", () => {
  it("wraps a non-empty string payload as { name }", () => {
    expect(normalizeToolCardPayload("ls -la")).toEqual({ name: "ls -la" });
  });

  it("passes an empty string through unchanged", () => {
    expect(normalizeToolCardPayload("")).toBe("");
  });

  it("passes a structured object payload through unchanged", () => {
    const payload = { toolName: "bash", status: "running" };
    expect(normalizeToolCardPayload(payload)).toBe(payload);
  });
});

describe("normalizeCodeBlockPayload", () => {
  it("treats a string payload as the code verbatim with no language hint", () => {
    expect(normalizeCodeBlockPayload("echo hi")).toEqual({ code: "echo hi", language: null });
  });

  it("reads code/language fields off a structured object payload", () => {
    expect(normalizeCodeBlockPayload({ code: "echo hi", language: "bash" })).toEqual({
      code: "echo hi",
      language: "bash",
    });
  });

  it("falls back through text/output/stdout/stderr in order when code is absent", () => {
    expect(normalizeCodeBlockPayload({ text: "a" })).toEqual({ code: "a", language: null });
    expect(normalizeCodeBlockPayload({ output: "b" })).toEqual({ code: "b", language: null });
    expect(normalizeCodeBlockPayload({ stdout: "c" })).toEqual({ code: "c", language: null });
    expect(normalizeCodeBlockPayload({ stderr: "d" })).toEqual({ code: "d", language: null });
  });

  it("clamps a missing or unrecognized shape to an empty block", () => {
    expect(normalizeCodeBlockPayload(undefined)).toEqual({ code: "", language: null });
    expect(normalizeCodeBlockPayload(42)).toEqual({ code: "", language: null });
    expect(normalizeCodeBlockPayload({})).toEqual({ code: "", language: null });
  });
});

describe("metre-turn-item: session_replaced banner", () => {
  it("renders the label and text with a separator role", async () => {
    const item: ThreadTurnItem = {
      type: "session_replaced",
      id: "sr-1",
      sequence: 1,
      threadId: "t1",
      reason: "compaction",
      label: "压缩换记录",
      text: "上下文已压缩，已切换到新记录",
      previousSessionKey: "a",
      newSessionKey: "b",
    };
    const { el } = await mountItem(item);
    const banner = el.shadowRoot!.querySelector(".banner");
    expect(banner?.getAttribute("role")).toBe("separator");
    expect(banner?.getAttribute("aria-label")).toBe("压缩换记录");
    expect(banner?.querySelector(".label")?.textContent).toBe("压缩换记录");
    expect(banner?.textContent).toContain("上下文已压缩，已切换到新记录");
  });
});

describe("metre-turn-item: continuation_wake hint", () => {
  it("renders the wake hint with a status role and shows the job id when present", async () => {
    const item: ThreadTurnItem = {
      type: "continuation_wake",
      id: "cw-1",
      sequence: 1,
      threadId: "t1",
      jobId: "job-42",
      detail: { exitCode: 0 },
    };
    const { el } = await mountItem(item);
    const hint = el.shadowRoot!.querySelector(".hint");
    expect(hint?.getAttribute("role")).toBe("status");
    expect(hint?.textContent).toContain("后台任务已唤醒");
    expect(hint?.textContent).toContain("job-42");
  });

  it("omits the job id segment when jobId is null", async () => {
    const item: ThreadTurnItem = {
      type: "continuation_wake",
      id: "cw-2",
      sequence: 2,
      threadId: "t1",
      jobId: null,
      detail: undefined,
    };
    const { el } = await mountItem(item);
    const hint = el.shadowRoot!.querySelector(".hint");
    expect(hint?.textContent?.trim()).toBe("后台任务已唤醒");
  });
});

describe("metre-turn-item: event (generic fallback)", () => {
  it("shows the mapped kind label and a printable JSON payload", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "ev-1",
      sequence: 1,
      threadId: "t1",
      kind: "agent_patch",
      envelope: {
        sequence: 1,
        threadId: "t1",
        kind: "agent_patch",
        payload: { name: "ls", args: ["-la"] },
      },
    };
    const { el } = await mountItem(item);
    expect(el.shadowRoot!.querySelector(".kind")?.textContent).toBe("改文件");
    expect(el.shadowRoot!.querySelector("pre")?.textContent).toBe(
      JSON.stringify({ name: "ls", args: ["-la"] }),
    );
  });

  it("falls back to the raw kind string and renders no <pre> when the payload is empty", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "ev-2",
      sequence: 2,
      threadId: "t1",
      kind: "some.future.kind",
      envelope: {
        sequence: 2,
        threadId: "t1",
        kind: "some.future.kind",
        payload: undefined,
      },
    };
    const { el } = await mountItem(item);
    expect(el.shadowRoot!.querySelector(".kind")?.textContent).toBe("some.future.kind");
    expect(el.shadowRoot!.querySelector("pre")).toBeNull();
  });

  it("renders a string payload verbatim without JSON-stringifying it", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "ev-3",
      sequence: 3,
      threadId: "t1",
      kind: "assistant_message",
      envelope: {
        sequence: 3,
        threadId: "t1",
        kind: "assistant_message",
        payload: "plain text reply",
      },
    };
    const { el } = await mountItem(item);
    expect(el.shadowRoot!.querySelector("pre")?.textContent).toBe("plain text reply");
  });

  it("renders only the text field of a structured assistant_message payload, never the raw JSON or model name", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "ev-4",
      sequence: 4,
      threadId: "t1",
      kind: "assistant_message",
      envelope: {
        sequence: 4,
        threadId: "t1",
        kind: "assistant_message",
        payload: { text: "你好，这是真实回复", model: "hy4-flash-free" },
      },
    };
    const { el } = await mountItem(item);
    const pre = el.shadowRoot!.querySelector("pre");
    expect(pre?.textContent).toBe("你好，这是真实回复");
    expect(pre?.textContent).not.toContain("hy4-flash-free");
    expect(pre?.textContent).not.toContain("{");
  });

  it("renders only the text field of a structured agent_item payload, never the raw JSON or role", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "ev-5",
      sequence: 5,
      threadId: "t1",
      kind: "agent_item",
      envelope: {
        sequence: 5,
        threadId: "t1",
        kind: "agent_item",
        payload: { role: "user", text: "帮我看看这段代码" },
      },
    };
    const { el } = await mountItem(item);
    const pre = el.shadowRoot!.querySelector("pre");
    expect(pre?.textContent).toBe("帮我看看这段代码");
    expect(pre?.textContent).not.toContain("role");
  });

  it("renders nothing for a structured payload with no text field", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "ev-6",
      sequence: 6,
      threadId: "t1",
      kind: "assistant_message",
      envelope: {
        sequence: 6,
        threadId: "t1",
        kind: "assistant_message",
        payload: { model: "hy4-flash-free" },
      },
    };
    const { el } = await mountItem(item);
    expect(el.shadowRoot!.querySelector("pre")).toBeNull();
  });
});

describe("normalizeMessagePayload", () => {
  it("passes a non-empty string payload through verbatim", () => {
    expect(normalizeMessagePayload("hello")).toBe("hello");
  });

  it("returns null for an empty string payload", () => {
    expect(normalizeMessagePayload("")).toBeNull();
  });

  it("reads only the text field off a structured object payload, dropping model/role", () => {
    expect(normalizeMessagePayload({ text: "hi", model: "hy4-flash-free" })).toBe("hi");
    expect(normalizeMessagePayload({ role: "user", text: "hi" })).toBe("hi");
  });

  it("returns null when the structured payload has no text field", () => {
    expect(normalizeMessagePayload({ model: "hy4-flash-free" })).toBeNull();
  });

  it("returns null for a non-record, non-string payload", () => {
    expect(normalizeMessagePayload(undefined)).toBeNull();
    expect(normalizeMessagePayload(null)).toBeNull();
  });
});

describe("metre-turn-item: agent_thinking renders <metre-thinking-block>", () => {
  it("wires a string payload through as the block's summary text", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "think-1",
      sequence: 4,
      threadId: "t1",
      kind: "agent_thinking",
      envelope: {
        sequence: 4,
        threadId: "t1",
        kind: "agent_thinking",
        payload: "正在比对两份清单的差异",
      },
    };
    const { el } = await mountItem(item);
    expect(el.shadowRoot!.querySelector(".kind")?.textContent).toBe("思考");
    const block = el.shadowRoot!.querySelector("metre-thinking-block");
    expect(block).not.toBeNull();
    expect(el.shadowRoot!.querySelector("pre")).toBeNull();
    await (block as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete;
    expect(block!.shadowRoot!.textContent).toContain("正在比对两份清单的差异");
  });

  it("wires a structured object payload through with status and duration", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "think-2",
      sequence: 5,
      threadId: "t1",
      kind: "agent_thinking",
      envelope: {
        sequence: 5,
        threadId: "t1",
        kind: "agent_thinking",
        payload: { status: "done", text: "分析完成", elapsedMs: 90_000 },
      },
    };
    const { el } = await mountItem(item);
    const block = el.shadowRoot!.querySelector("metre-thinking-block") as HTMLElement & {
      updateComplete: Promise<unknown>;
    };
    expect(block).not.toBeNull();
    await block.updateComplete;
    expect(block.shadowRoot!.querySelector(".status")?.textContent).toBe("已完成");
    expect(block.shadowRoot!.querySelector(".duration")?.textContent).toBe("1 分 30 秒");
  });
});

describe("metre-turn-item: tool_call renders <metre-tool-card>", () => {
  it("wires a string payload through as the card's title", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "tool-1",
      sequence: 6,
      threadId: "t1",
      kind: "tool_call",
      envelope: {
        sequence: 6,
        threadId: "t1",
        kind: "tool_call",
        payload: "读取 backlog.md",
      },
    };
    const { el } = await mountItem(item);
    expect(el.shadowRoot!.querySelector(".kind")?.textContent).toBe("工具调用");
    const card = el.shadowRoot!.querySelector("metre-tool-card") as HTMLElement & {
      updateComplete: Promise<unknown>;
    };
    expect(card).not.toBeNull();
    expect(el.shadowRoot!.querySelector("pre")).toBeNull();
    await card.updateComplete;
    expect(card.shadowRoot!.querySelector(".title")?.textContent).toBe("读取 backlog.md");
  });

  it("wires a structured object payload through with kind/title/status", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "tool-2",
      sequence: 7,
      threadId: "t1",
      kind: "tool_call",
      envelope: {
        sequence: 7,
        threadId: "t1",
        kind: "tool_call",
        payload: { toolName: "bash", status: "running", stdout: "hello" },
      },
    };
    const { el } = await mountItem(item);
    const card = el.shadowRoot!.querySelector("metre-tool-card") as HTMLElement & {
      updateComplete: Promise<unknown>;
    };
    expect(card).not.toBeNull();
    await card.updateComplete;
    expect(card.shadowRoot!.querySelector(".kind")?.textContent).toBe("命令");
    expect(card.shadowRoot!.querySelector(".title")?.textContent).toBe("bash");
    expect(card.shadowRoot!.querySelector(".status")?.textContent).toBe("运行中");
  });
});

describe("metre-turn-item: command_output.delta renders <metre-code-block>", () => {
  it("wires a string payload through as the code text with no language hint", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "cmd-1",
      sequence: 8,
      threadId: "t1",
      kind: "command_output.delta",
      envelope: {
        sequence: 8,
        threadId: "t1",
        kind: "command_output.delta",
        payload: "23 通过，0 失败",
      },
    };
    const { el } = await mountItem(item);
    expect(el.shadowRoot!.querySelector(".kind")?.textContent).toBe("命令输出");
    const block = el.shadowRoot!.querySelector("metre-code-block") as HTMLElement & {
      updateComplete: Promise<unknown>;
    };
    expect(block).not.toBeNull();
    expect(el.shadowRoot!.querySelector(".event > pre")).toBeNull();
    await block.updateComplete;
    expect(block.shadowRoot!.querySelector(".language-label")?.textContent).toBe("纯文本");
    expect(block.shadowRoot!.querySelector(".code-line")?.textContent).toBe("23 通过，0 失败");
  });

  it("wires a structured object payload through with code and language", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "cmd-2",
      sequence: 9,
      threadId: "t1",
      kind: "command_output.delta",
      envelope: {
        sequence: 9,
        threadId: "t1",
        kind: "command_output.delta",
        payload: { code: "pnpm test", language: "bash" },
      },
    };
    const { el } = await mountItem(item);
    const block = el.shadowRoot!.querySelector("metre-code-block") as HTMLElement & {
      updateComplete: Promise<unknown>;
    };
    expect(block).not.toBeNull();
    await block.updateComplete;
    expect(block.shadowRoot!.querySelector(".language-label")?.textContent).toBe("Shell");
    expect(block.shadowRoot!.querySelector(".code-line")?.textContent).toBe("pnpm test");
  });
});
