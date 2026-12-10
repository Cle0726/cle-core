import { html, render } from "lit";
import { describe, expect, it, vi } from "vitest";
import type { MessageGroup, ToolCard } from "../../../lib/chat/chat-types.ts";
import type { TimelineItem } from "../chat-timeline.ts";
import { createProcessCardController } from "../process-card-controller.ts";
import {
  renderTimelineGroup,
  renderTimelineMessageGroup,
  renderTimelineStep,
} from "./chat-timeline-render.ts";
import type { ProcessStatusPill } from "./process-status-pill.ts";
import type { ProcessThinkingBox } from "./process-thinking-box.ts";

// These rendered step/status slots do not contain math; leave optional KaTeX
// asset loading to the markdown renderer's own tests.
vi.mock("../../../lib/rich-math/render-markdown-math.ts", () => ({
  renderMarkdownMath: () => {},
  hasPendingMath: () => false,
}));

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

describe("process snapshots in the real timeline view", () => {
  it("feeds only the owning card's native thinking and status slots", async () => {
    const session = "agent:main:second";
    const key = "pinkie:process:agent:main:second:run:r";
    const controller = createProcessCardController({
      getSessionKey: () => session,
      resolveCardKey: () => key,
      reducedMotion: () => true,
      storage: { getItem: () => null, setItem: () => {} },
    });
    const host = document.createElement("div");
    document.body.append(host);
    try {
      controller.start();
      const emit = (stream: string, data: Record<string, unknown>) =>
        controller.handleGatewayEvent("agent", { runId: "r", sessionKey: session, stream, data });
      emit("lifecycle", { phase: "start" });
      emit("thinking", { delta: "one real thought" });
      emit("tool", { phase: "start", name: "read" });
      const snapshot = controller.getSnapshot(key);
      expect(snapshot.statusState).toBe("working");
      const card = (id: string) =>
        ({
          kind: "group",
          key: id,
          role: "assistant",
          messages: [],
          timestamp: 1,
          isProcessCard: true,
          processLive: true,
          processRows: [],
          processRowCount: 1,
        }) as TimelineItem;
      render(
        [key, "unrelated"].map((id) =>
          renderTimelineGroup(
            card(id),
            session,
            () => null,
            () => snapshot,
          ),
        ),
        host,
      );
      const pills = [...host.querySelectorAll<ProcessStatusPill>("laolao-process-status")];
      const slots = [...host.querySelectorAll<ProcessThinkingBox>("laolao-process-thinking")];
      await Promise.all([...pills, ...slots].map((el) => el.updateComplete));
      expect(pills[0].view).toEqual({
        state: "working",
        phrase: snapshot.statusPhrase,
        time: snapshot.statusTime,
      });
      expect(pills[0].querySelector(".pinkie-status__phrase")?.textContent).toBe(
        snapshot.statusPhrase,
      );
      expect(slots[0].episodes[0].typing).toEqual(snapshot.typingViews[0]);
      expect(slots[0].textContent).toContain("one real thought");
      expect(pills[1].view).toBeNull();
      expect(host.querySelector('[data-pinkie-process="unrelated"] .pinkie-thinking')).toBeNull();
    } finally {
      controller.dispose();
      host.remove();
    }
  });
});
