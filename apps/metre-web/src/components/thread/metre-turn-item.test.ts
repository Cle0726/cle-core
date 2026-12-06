/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import "./metre-turn-item.ts";
import { describeEventKind } from "./metre-turn-item.ts";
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

describe("metre-turn-item: event", () => {
  it("shows the mapped kind label and a printable JSON payload", async () => {
    const item: ThreadTurnItem = {
      type: "event",
      id: "ev-1",
      sequence: 1,
      threadId: "t1",
      kind: "tool_call",
      envelope: {
        sequence: 1,
        threadId: "t1",
        kind: "tool_call",
        payload: { name: "ls", args: ["-la"] },
      },
    };
    const { el } = await mountItem(item);
    expect(el.shadowRoot!.querySelector(".kind")?.textContent).toBe("工具调用");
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
});
