/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, assert, describe, expect, it } from "vitest";
import "./metre-turn-item.ts";
import {
  describeEventKind,
  extractReadableMessage,
  normalizeCodeBlockPayload,
  normalizeThinkingPayload,
  normalizeToolCardPayload,
} from "./metre-turn-item.ts";
import type { MetreTurnItem } from "./metre-turn-item.ts";
import type { MetreTimeline } from "./metre-timeline.ts";
import { projectTurnItems, type ThreadTurnItem } from "../../state/thread-store.ts";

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

  it("renders a string assistant_message payload cleanly as prose without JSON-stringifying it", async () => {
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
    expect(el.shadowRoot!.querySelector(".message-body")?.textContent).toBe("plain text reply");
    expect(el.shadowRoot!.querySelector("pre")).toBeNull();
  });

  it.each([
    { content: { type: "text", text: "合成回复" } },
    {
      content: [
        { type: "text", text: "合成" },
        { type: "image", text: "不可见" },
        { type: "text", text: "回复" },
      ],
    },
  ])("renders ACP text content as a reply without raw JSON", async ({ content }) => {
    const { el } = await mountItem({
      type: "event",
      id: "acp-reply",
      sequence: 12,
      threadId: "t1",
      kind: "assistant_message",
      envelope: { sequence: 12, threadId: "t1", kind: "assistant_message", payload: { content } },
    });
    expect(el.shadowRoot!.querySelector(".message-body")?.textContent).toBe("合成回复");
    expect(el.shadowRoot!.querySelectorAll("pre")).toHaveLength(0);
  });

  it("extracts readable prose from structured user and assistant payloads without leaking raw JSON or internal model names", async () => {
    expect(extractReadableMessage("agent_patch", { text: "ignored" })).toBeNull();

    const userItem: ThreadTurnItem = {
      type: "event",
      id: "ev-u1",
      sequence: 10,
      threadId: "t1",
      kind: "agent_item",
      envelope: {
        sequence: 10,
        threadId: "t1",
        kind: "agent_item",
        payload: { role: "user", text: "帮我检查构建配置" },
      },
    };
    const { el: userEl } = await mountItem(userItem);
    expect(userEl.shadowRoot!.querySelector(".kind")?.textContent).toBe("你");
    expect(userEl.shadowRoot!.querySelector(".kind")?.classList.contains("sr-only")).toBe(true);
    expect(userEl.shadowRoot!.querySelector(".message-body--user")?.textContent).toBe("帮我检查构建配置");
    expect(userEl.shadowRoot!.querySelector("pre")).toBeNull();

    const replyItem: ThreadTurnItem = {
      type: "event",
      id: "ev-a1",
      sequence: 11,
      threadId: "t1",
      kind: "assistant_message",
      envelope: {
        sequence: 11,
        threadId: "t1",
        kind: "assistant_message",
        payload: { text: "已检查完成，配置正常。", model: "internal-model-id" },
      },
    };
    const { el: replyEl } = await mountItem(replyItem);
    expect(replyEl.shadowRoot!.querySelector(".kind")?.textContent).toBe("回复");
    expect(replyEl.shadowRoot!.querySelector(".kind")?.classList.contains("sr-only")).toBe(true);
    expect(replyEl.shadowRoot!.querySelector(".message-body")?.textContent).toBe("已检查完成，配置正常。");
    expect(replyEl.shadowRoot!.textContent).not.toContain("internal-model-id");
    expect(replyEl.shadowRoot!.querySelector("pre")).toBeNull();
  });

  it("keeps the kind label visibly shown (no sr-only) for a non-conversational kind", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "ev-4",
      sequence: 4,
      threadId: "t1",
      kind: "agent_patch",
      envelope: {
        sequence: 4,
        threadId: "t1",
        kind: "agent_patch",
        payload: { name: "ls" },
      },
    };
    const { el } = await mountItem(item);
    expect(el.shadowRoot!.querySelector(".kind")?.classList.contains("sr-only")).toBe(false);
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

  it.each([
    { thinking: "正在分析合成输入" },
    { data: { thinking: "正在分析合成输入" } },
  ])("renders legacy thinking text in the thinking block without raw JSON", async (payload) => {
    const { el } = await mountItem({
      type: "event",
      id: "legacy-thinking",
      sequence: 13,
      threadId: "t1",
      kind: "agent_thinking",
      envelope: { sequence: 13, threadId: "t1", kind: "agent_thinking", payload },
    });
    const block = el.shadowRoot!.querySelector("metre-thinking-block") as HTMLElement & {
      updateComplete: Promise<unknown>;
    };
    expect(block).not.toBeNull();
    await block.updateComplete;
    expect(block.shadowRoot!.textContent).toContain("正在分析合成输入");
    expect(el.shadowRoot!.querySelectorAll("pre")).toHaveLength(0);
    expect(block.shadowRoot!.querySelectorAll("pre")).toHaveLength(0);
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

it("keeps a manual thinking toggle through replay, but never transfers it to a different thread", async () => {
  await import("./metre-timeline.ts");
  const timeline = document.createElement("metre-timeline") as MetreTimeline;
  document.body.append(timeline);

  async function showThinking(threadId: string, text: string) {
    timeline.sessionKey = threadId;
    timeline.items = projectTurnItems([
      {
        sequence: 7,
        threadId,
        kind: "agent_thinking",
        payload: { runId: threadId, stream: "thinking", data: { text, delta: text } },
      },
    ]);
    expect(timeline.items[0]?.id).toBe("ev-7");
    await timeline.updateComplete;
    const row = timeline.shadowRoot!.querySelector<MetreTurnItem>("metre-turn-item")!;
    await row.updateComplete;
    const block = row.shadowRoot!.querySelector("metre-thinking-block")!;
    await block.updateComplete;
    const header = block.shadowRoot!.querySelector<HTMLButtonElement>(".header")!;
    return { block, header };
  }

  const before = await showThinking("agent:main:alpha", "first stream");
  expect(before.header.getAttribute("aria-expanded")).toBe("true");
  before.header.click();
  await before.block.updateComplete;
  expect(before.header.getAttribute("aria-expanded")).toBe("false");

  const replay = await showThinking("agent:main:alpha", "first stream continued");
  expect(replay.block === before.block).toBe(true);
  expect(replay.header.getAttribute("aria-expanded")).toBe("false");

  const next = await showThinking("agent:main:beta", "second stream");
  expect(next.header.getAttribute("aria-expanded")).toBe("true");
  expect(next.block.shadowRoot!.querySelector(".body p")?.textContent).toBe("second stream");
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

describe("metre-turn-item W2: rich rendering for T3-EVENTS §7.2 kinds", () => {
  it("unwraps nested gateway agent data payloads for assistant_message, agent_thinking, tool_call, and command_output.delta", async () => {
    const assistant: ThreadTurnItem = {
      type: "event",
      id: "gw-a1",
      sequence: 20,
      threadId: "t1",
      kind: "assistant_message",
      envelope: {
        sequence: 20,
        threadId: "t1",
        kind: "assistant_message",
        payload: { runId: "r1", stream: "assistant", data: { text: "流式正文", delta: "正文" } },
      },
    };
    const { el: aEl } = await mountItem(assistant);
    expect(aEl.shadowRoot!.querySelector(".message-body")?.textContent).toBe("流式正文");
    expect(aEl.shadowRoot!.querySelector("pre")).toBeNull();

    const cmd: ThreadTurnItem = {
      type: "event",
      id: "gw-c1",
      sequence: 21,
      threadId: "t1",
      kind: "command_output.delta",
      envelope: {
        sequence: 21,
        threadId: "t1",
        kind: "command_output.delta",
        payload: { runId: "r1", stream: "command_output", data: { output: "ok 100%", language: "bash" } },
      },
    };
    const { el: cEl } = await mountItem(cmd);
    expect(cEl.shadowRoot!.querySelector("metre-code-block")).not.toBeNull();
    expect(cEl.shadowRoot!.querySelector(".event > pre")).toBeNull();
  });

  it("renders agent_patch with filenames, status tags, and +/- counts instead of raw JSON", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "patch-1",
      sequence: 22,
      threadId: "t1",
      kind: "agent_patch",
      envelope: {
        sequence: 22,
        threadId: "t1",
        kind: "agent_patch",
        payload: {
          summary: "修复时间线渲染",
          files: [
            { path: "src/state/thread-store.ts", status: "modified", insertions: 18, deletions: 2 },
            { path: "src/components/thread/turn-item-formatters.ts", status: "added", insertions: 120, deletions: 0 },
          ],
        },
      },
    };
    const { el } = await mountItem(item);
    expect(el.shadowRoot!.querySelector(".kind")?.textContent).toBe("改文件");
    const card = el.shadowRoot!.querySelector('[data-testid="turn-patch-card"]');
    expect(card).not.toBeNull();
    expect(el.shadowRoot!.querySelector("pre")).toBeNull();
    expect(card!.textContent).toContain("src/state/thread-store.ts");
    expect(card!.textContent).toContain("+18");
    expect(card!.textContent).toContain("-2");
    expect(card!.textContent).toContain("新增");
  });

  it("renders agent_error through error-zh-mapper with Chinese copy and redacted secrets/paths", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "err-1",
      sequence: 23,
      threadId: "t1",
      kind: "agent_error",
      envelope: {
        sequence: 23,
        threadId: "t1",
        kind: "agent_error",
        payload: {
          code: 504,
          message: "request timed out token=sk-verysecretvalue99999",
          stack: "Error: timeout\n    at fetch (/Users/dev/app.ts:4:1)",
        },
      },
    };
    const { el } = await mountItem(item);
    const card = el.shadowRoot!.querySelector('[data-testid="turn-error-card"]');
    expect(card?.getAttribute("role")).toBe("alert");
    expect(card?.textContent).toContain("网络请求超时");
    expect(card?.textContent).not.toContain("sk-verysecretvalue99999");
    expect(card?.textContent).not.toContain("/Users/dev/app.ts");
    expect(el.shadowRoot!.querySelector("pre")).toBeNull();
  });

  it("renders agent_lifecycle, lifecycle, and turn_failed as Chinese status strips", async () => {
    const endItem: ThreadTurnItem = {
      type: "event",
      id: "lc-1",
      sequence: 24,
      threadId: "t1",
      kind: "agent_lifecycle",
      envelope: {
        sequence: 24,
        threadId: "t1",
        kind: "agent_lifecycle",
        payload: { phase: "end", startedAt: 1000, endedAt: 4000 },
      },
    };
    const { el: endEl } = await mountItem(endItem);
    const strip = endEl.shadowRoot!.querySelector('[data-testid="turn-lifecycle-strip"]');
    expect(strip?.getAttribute("role")).toBe("status");
    expect(strip?.textContent).toContain("本轮已完成");
    expect(strip?.textContent).toContain("用时 3 秒");
    expect(endEl.shadowRoot!.querySelector("pre")).toBeNull();

    const failItem: ThreadTurnItem = {
      type: "event",
      id: "tf-1",
      sequence: 25,
      threadId: "t1",
      kind: "turn_failed",
      envelope: {
        sequence: 25,
        threadId: "t1",
        kind: "turn_failed",
        payload: { status: "failed", failure: { code: 429, message: "rate limit" } },
      },
    };
    const { el: failEl } = await mountItem(failItem);
    const failStrip = failEl.shadowRoot!.querySelector('[data-testid="turn-lifecycle-strip"]');
    expect(failStrip?.getAttribute("data-tone")).toBe("fail");
    expect(failStrip?.textContent).toContain("执行失败");
    expect(failStrip?.textContent).toContain("请求过于频繁");
    expect(failEl.shadowRoot!.querySelector("pre")).toBeNull();
  });

  it("renders plan.updated as a step checklist with completion progress", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "plan-1",
      sequence: 26,
      threadId: "t1",
      kind: "plan.updated",
      envelope: {
        sequence: 26,
        threadId: "t1",
        kind: "plan.updated",
        payload: {
          title: "实施清单",
          steps: [
            { text: "合并助手增量", status: "completed" },
            { text: "渲染子会话条目", status: "in_progress" },
          ],
        },
      },
    };
    const { el } = await mountItem(item);
    const card = el.shadowRoot!.querySelector('[data-testid="turn-plan-card"]');
    expect(card).not.toBeNull();
    expect(card!.textContent).toContain("实施清单");
    expect(card!.textContent).toContain("1/2");
    expect(card!.textContent).toContain("合并助手增量");
    expect(card!.textContent).toContain("渲染子会话条目");
    expect(el.shadowRoot!.querySelector("pre")).toBeNull();
  });

  it.each([".subagent-jump", ".subagent-stop"])(
    "keeps %s focus only for updates to the same parent and child",
    async (selector) => {
      const card = (threadId: string, childThreadId: string, sequence: number) =>
        projectTurnItems([{
          threadId,
          sequence,
          kind: "subagent.updated",
          payload: { childThreadId, status: "running" },
        }])[0]!;
      const { el } = await mountItem(card("parent", "first", 1));
      const button = () => el.shadowRoot!.querySelector<HTMLButtonElement>(selector)!;
      const original = button();
      original.focus();
      el.item = card("parent", "first", 2);
      await el.updateComplete;
      expect(el.shadowRoot!.activeElement).toBe(original);

      el.item = card("parent", "second", 3);
      await el.updateComplete;
      expect(original.isConnected).toBe(false);
      expect(el.shadowRoot!.activeElement).not.toBe(button());

      const second = button();
      second.focus();
      el.item = card("other", "second", 3);
      await el.updateComplete;
      expect(second.isConnected).toBe(false);
      expect(el.shadowRoot!.activeElement).not.toBe(button());
    },
  );

  it("renders subagent.updated start/report cards and emits metre-session-jump when clicked", async () => {
    const jumpedKeys: string[] = [];
    const onJump = (event: Event) => {
      jumpedKeys.push((event as CustomEvent<{ key: string }>).detail.key);
    };
    document.body.addEventListener("metre-session-jump", onJump);

    try {
      const reportItem: ThreadTurnItem = {
        type: "event",
        id: "sub-1",
        sequence: 27,
        threadId: "t1",
        kind: "subagent.updated",
        envelope: {
          sequence: 27,
          threadId: "t1",
          kind: "subagent.updated",
          payload: {
            childThreadId: "agent:metre:main:subagent:worker-1",
            title: "单测子任务",
            status: "completed",
            summary: "全部单测已通过",
          },
        },
      };
      const { el } = await mountItem(reportItem);
      const card = el.shadowRoot!.querySelector('[data-testid="turn-subagent-card"]');
      expect(card?.getAttribute("data-phase")).toBe("completed");
      expect(card?.textContent).toContain("子会话回报");
      expect(card?.textContent).toContain("单测子任务");
      expect(card?.textContent).toContain("全部单测已通过");
      expect(el.shadowRoot!.querySelector("pre")).toBeNull();

      const btn = el.shadowRoot!.querySelector<HTMLButtonElement>(".subagent-jump");
      expect(btn).not.toBeNull();
      btn!.click();
      expect(jumpedKeys).toEqual(["agent:metre:main:subagent:worker-1"]);
    } finally {
      document.body.removeEventListener("metre-session-jump", onJump);
    }
  });

  it("does not render a stop button when only fallback ids (sessionKey/threadId) are present", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "sub-fb",
      sequence: 31,
      threadId: "t1",
      kind: "subagent.updated",
      envelope: {
        sequence: 31,
        threadId: "t1",
        kind: "subagent.updated",
        payload: { sessionKey: "agent:metre:main", threadId: "t1", title: "x", status: "running" },
      },
    };
    const { el } = await mountItem(item);
    expect(el.shadowRoot!.querySelector('[data-testid="turn-subagent-stop"]')).toBeNull();
  });

  it("does not show a stop button when childThreadId is a tool-use id (toolu_)", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "sub-toolu",
      sequence: 32,
      threadId: "t1",
      kind: "subagent.updated",
      envelope: {
        sequence: 32,
        threadId: "t1",
        kind: "subagent.updated",
        payload: { childThreadId: "toolu_01", title: "x", status: "running" },
      },
    };
    const { el } = await mountItem(item);
    expect(el.shadowRoot!.querySelector('[data-testid="turn-subagent-stop"]')).toBeNull();
  });

  it("disables stop while the request is in flight and shows why it did not stop", async () => {
    const settles: ((notice: string | null) => void)[] = [];
    const onStop = (event: Event) => {
      const settle = (event as CustomEvent<{ settle?: (notice: string | null) => void }>).detail.settle;
      if (settle) {
        settles.push(settle);
      }
    };
    document.body.addEventListener("metre-subagent-stop", onStop);
    try {
      const { el } = await mountItem({
        type: "event",
        id: "sub-busy",
        sequence: 33,
        threadId: "t1",
        kind: "subagent.updated",
        envelope: {
          sequence: 33,
          threadId: "t1",
          kind: "subagent.updated",
          payload: { childThreadId: "agent:metre:main:subagent:w3", title: "x", status: "running" },
        },
      });
      const btn = () => el.shadowRoot!.querySelector<HTMLButtonElement>('[data-testid="turn-subagent-stop"]')!;
      const notice = () => el.shadowRoot!.querySelector('[data-testid="turn-subagent-stop-notice"]');
      btn().click();
      await el.updateComplete;
      expect(btn().disabled).toBe(true);
      btn().click();
      expect(settles).toHaveLength(1);

      const firstStop = settles[0];
      assert.isDefined(firstStop);
      firstStop("子任务没有停下来");
      await el.updateComplete;
      expect(btn().disabled).toBe(false);
      expect(notice()?.textContent?.trim()).toBe("子任务没有停下来");

      btn().click();
      await el.updateComplete;
      expect(notice()).toBeNull();
      expect(settles).toHaveLength(2);
      const retry = settles[1];
      assert.isDefined(retry);
      retry(null);
      await el.updateComplete;
      expect(btn().disabled).toBe(false);
      expect(notice()).toBeNull();
    } finally {
      document.body.removeEventListener("metre-subagent-stop", onStop);
    }
  });

  it("shows a stop button on running subagent cards and emits metre-subagent-stop", async () => {
    const stopped: string[] = [];
    const onStop = (event: Event) => {
      stopped.push((event as CustomEvent<{ childThreadId: string }>).detail.childThreadId);
    };
    document.body.addEventListener("metre-subagent-stop", onStop);
    try {
      const mk = (status: string): ThreadTurnItem => ({
        type: "event",
        id: "sub-s",
        sequence: 30,
        threadId: "t1",
        kind: "subagent.updated",
        envelope: {
          sequence: 30,
          threadId: "t1",
          kind: "subagent.updated",
          payload: { childThreadId: "agent:metre:main:subagent:w2", title: "跑测试", status },
        },
      });
      const running = await mountItem(mk("running"));
      const btn = running.el.shadowRoot!.querySelector<HTMLButtonElement>('[data-testid="turn-subagent-stop"]');
      expect(btn).not.toBeNull();
      btn!.click();
      expect(stopped).toEqual(["agent:metre:main:subagent:w2"]);
      const done = await mountItem(mk("completed"));
      expect(done.el.shadowRoot!.querySelector('[data-testid="turn-subagent-stop"]')).toBeNull();
    } finally {
      document.body.removeEventListener("metre-subagent-stop", onStop);
    }
  });

  it("renders approval_request and background_work/continuation_cancelled cleanly without raw JSON", async () => {
    const approval: ThreadTurnItem = {
      type: "event",
      id: "apr-1",
      sequence: 28,
      threadId: "t1",
      kind: "approval_request",
      envelope: {
        sequence: 28,
        threadId: "t1",
        kind: "approval_request",
        payload: { status: "pending", command: "git status" },
      },
    };
    const { el: aEl } = await mountItem(approval);
    expect(aEl.shadowRoot!.textContent).toContain("等待审批");
    expect(aEl.shadowRoot!.textContent).toContain("git status");
    expect(aEl.shadowRoot!.querySelector("pre")).toBeNull();

    const bgCancel: ThreadTurnItem = {
      type: "event",
      id: "bg-1",
      sequence: 29,
      threadId: "t1",
      kind: "continuation_cancelled",
      envelope: {
        sequence: 29,
        threadId: "t1",
        kind: "continuation_cancelled",
        payload: { jobId: "job-77" },
      },
    };
    const { el: bEl } = await mountItem(bgCancel);
    expect(bEl.shadowRoot!.textContent).toContain("后台任务已取消");
    expect(bEl.shadowRoot!.textContent).toContain("job-77");
    expect(bEl.shadowRoot!.querySelector("pre")).toBeNull();
  });
});

it.each([["alpha", 8], ["beta", 7]] as const)("scopes expanded output across row reuse by %s/%i", async (threadId, sequence) => {
  const row = document.createElement("metre-turn-item") as MetreTurnItem;
  document.body.append(row);
  async function show(thread: string, seq: number, text: string) {
    row.item = projectTurnItems([{
      sequence: seq, threadId: thread, kind: "command_output.delta", payload: text.repeat(50),
    }])[0]!;
    await row.updateComplete;
    const block = row.shadowRoot!.querySelector("metre-code-block")!;
    await block.updateComplete;
    return block;
  }
  try {
    const first = await show("alpha", 7, "output\n");
    first.shadowRoot!.querySelector<HTMLButtonElement>(".fold-button")!.click();
    await first.updateComplete;
    const updated = await show("alpha", 7, "more\n");
    expect(updated.shadowRoot!.querySelector(".fold-button")).toBeNull();
    const next = await show(threadId, sequence, "more\n");
    expect(next.shadowRoot!.querySelector(".fold-button")).not.toBeNull();
  } finally {
    row.remove();
  }
});

it.each([["t1", "ev-2"], ["t2", "ev-1"]])("does not transfer pin focus to %s/%s", async (nextThread, nextId) => {
  const message = (threadId: string, id: string): ThreadTurnItem => ({
    type: "event", id, threadId, sequence: 1, kind: "assistant_message",
    envelope: { threadId, sequence: 1, kind: "assistant_message", payload: { text: "消息" } },
  });
  const { el } = await mountItem(message("t1", "ev-1"));
  el.pinId = "ev-1";
  await el.updateComplete;
  const root = el.shadowRoot!;
  const pin = root.querySelector<HTMLButtonElement>("button.pin")!;
  pin.focus();
  el.pinned = true;
  await el.updateComplete;
  expect(root.activeElement).toBe(pin);
  el.item = message(nextThread, nextId);
  el.pinId = nextId;
  await el.updateComplete;
  expect(root.querySelector("button.pin")).not.toBeNull();
  expect(pin.isConnected).toBe(false);
});
