import { html, render } from "lit";
import { describe, expect, it } from "vitest";
import type { MessageGroup, ToolCard } from "../../../lib/chat/chat-types.ts";
import type { TimelineItem } from "../chat-timeline.ts";
import { renderTimelineMessageGroup, renderTimelineStep } from "./chat-timeline-render.ts";

function mount(template: unknown): HTMLElement {
  const host = document.createElement("div");
  render(template, host);
  return host;
}

function stepGroup(role: string, message: unknown, extra: Record<string, unknown> = {}) {
  return {
    kind: "group",
    key: `step-${role}`,
    role,
    messages: [{ message, key: `step-${role}:0` }],
    timestamp: 1,
    isTimelineStep: true,
    ...extra,
  } as TimelineItem;
}

const stubRender = (entry: { key: string }) => html`<p data-row=${entry.key}></p>`;

describe("renderTimelineStep", () => {
  it("splits a tool step into one row per call plus its prose", () => {
    const message = {
      role: "assistant",
      content: [
        { type: "text", text: "Checking files" },
        { type: "tool_call", name: "exec", callId: "c1", arguments: { cmd: "ls" } },
        { type: "tool_call", name: "read", callId: "c2", arguments: { path: "a" } },
      ],
    };
    const calls: ToolCard[] = [
      { id: "t1", callId: "c1", name: "exec" },
      { id: "t2", callId: "c2", name: "read" },
    ];
    const host = mount(
      renderTimelineStep(stepGroup("tool", message), "tool", () => calls, stubRender),
    );
    expect(host.querySelectorAll(".chat-group--timeline-tools")).toHaveLength(1);
    expect(host.querySelectorAll(".chat-timeline-tool-row")).toHaveLength(2);
    expect(host.querySelectorAll(".chat-timeline-text-row")).toHaveLength(1);
    expect(
      [...host.querySelectorAll("[data-row]")].map((el) => el.getAttribute("data-row")),
    ).toEqual([
      "step-tool:0:timeline:text:0",
      "step-tool:0:timeline:tool:1",
      "step-tool:0:timeline:tool:2",
    ]);
  });

  it("returns null for groups the native renderer keeps", () => {
    const message = { role: "assistant", content: [{ type: "text", text: "hi" }] };
    expect(
      renderTimelineStep(
        stepGroup("assistant", message, { isTimelineStep: false }),
        "assistant",
        () => [],
        stubRender,
      ),
    ).toBeNull();
    expect(renderTimelineStep(stepGroup("user", message), "user", () => [], stubRender)).toBeNull();
  });
});

describe("renderTimelineMessageGroup", () => {
  it("draws an assistant step without avatar or footer", () => {
    const group = stepGroup("assistant", {
      role: "assistant",
      content: [{ type: "text", text: "Interim note" }],
      timestamp: 1,
    }) as unknown as MessageGroup;
    const host = mount(renderTimelineMessageGroup(group, { showReasoning: false }));
    expect(host.querySelector(".chat-group--timeline-step")).not.toBeNull();
    expect(host.querySelector(".chat-avatar")).toBeNull();
    expect(host.querySelector(".chat-group-footer")).toBeNull();
    expect(host.textContent).toContain("Interim note");
  });

  it("still hides a tool step when tool calls are hidden", () => {
    const group = stepGroup("tool", {
      role: "assistant",
      content: [{ type: "tool_call", name: "exec", callId: "c1" }],
    }) as unknown as MessageGroup;
    const host = mount(
      renderTimelineMessageGroup(group, { showReasoning: false, showToolCalls: false }),
    );
    expect(host.querySelector(".chat-group")).toBeNull();
  });
});
