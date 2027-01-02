/* @vitest-environment jsdom */
import { render } from "lit";
import { afterEach, expect, it, vi } from "vitest";
import * as messagesView from "./chat-message.ts";
import { renderChatThread, resetChatThreadPresentationState } from "./chat-thread.ts";
import * as timeline from "./chat-timeline-render.ts";

afterEach(() => {
  resetChatThreadPresentationState("isolation");
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("isolates stable history and tool snapshots from deltas without hiding new output", () => {
  vi.stubGlobal("requestAnimationFrame", () => 1);
  const paint = vi.spyOn(timeline, "renderTimelineMessageGroup");
  const reply = vi.spyOn(messagesView, "renderStreamGroup");
  const sessionKey = "agent:main:isolation";
  const messages = [
    { role: "user", content: "older", timestamp: 1 },
    { role: "assistant", content: "prior answer", timestamp: 2 },
    { role: "user", content: "next", timestamp: 3 },
  ];
  const tool = (text: string) => ({
    role: "assistant",
    toolCallId: "one",
    runId: "r",
    timestamp: 5,
    content: [
      { type: "toolcall", id: "one", name: "exec", arguments: { command: "node step" } },
      { type: "toolresult", callId: "one", name: "exec", text },
    ],
  });
  const toolMessages = [tool("pending")];
  const pane = Object.assign(document.createElement("openclaw-chat-pane"), {
    state: { sessionKey, chatMessages: messages, chatRunId: "r", chatToolMessages: toolMessages },
  });
  document.body.append(pane);
  const props: Parameters<typeof renderChatThread>[0] = {
    paneId: "isolation",
    sessionKey,
    assistantName: "Assistant",
    assistantAvatar: null,
    loading: false,
    messages,
    toolMessages,
    streamSegments: [{ text: "intro", ts: 4, toolCallId: "one" }],
    stream: "first text",
    streamStartedAt: 6,
    showToolCalls: true,
    showThinking: false,
    queue: [],
    sessions: null,
    isPaneBusy: true,
    onDraftChange: vi.fn(),
    onSend: vi.fn(),
  };
  const roles = () => paint.mock.calls.map(([group]) => group.role);
  render(renderChatThread(props), pane);
  expect(roles()).toContain("tool");
  expect(pane.textContent).toContain("prior answer");
  paint.mockClear();
  const next = { ...props, stream: "first text continued" };
  render(renderChatThread(next), pane);
  expect(pane.textContent).toContain("continued");
  expect(roles()).toEqual([]);
  expect(reply).toHaveBeenCalled();
  reply.mockClear();
  const done = { ...next, toolMessages: [tool("finished")] };
  render(renderChatThread(done), pane);
  expect(roles()).toEqual(["tool"]);
  expect(reply).not.toHaveBeenCalled();
  paint.mockClear();
  render(renderChatThread({ ...done, userName: "Updated" }), pane);
  expect(roles()).toContain("user");
});

it("does not schedule a history measurement between a frozen paragraph and the next delta on Windows", () => {
  const platform = document.documentElement.dataset;
  const previous = platform.pinkiePlatform;
  const frame = vi.fn(() => 1);
  vi.stubGlobal("requestAnimationFrame", frame);
  const pane = document.createElement("openclaw-chat-pane");
  document.body.append(pane);
  const props: Parameters<typeof renderChatThread>[0] = {
    paneId: "isolation",
    sessionKey: "agent:main:split",
    assistantName: "Assistant",
    assistantAvatar: null,
    loading: false,
    messages: Array.from({ length: 51 }, (_, i) => ({
      role: i % 2 ? "assistant" : "user",
      content: "previous " + i,
      timestamp: i + 1,
    })),
    toolMessages: [{ role: "tool", content: "result", timestamp: 53 }],
    streamSegments: [{ text: "intro", ts: 52, toolCallId: "one" }],
    stream: null,
    streamStartedAt: null,
    showToolCalls: true,
    showThinking: false,
    queue: [],
    sessions: null,
    onDraftChange: vi.fn(),
    onSend: vi.fn(),
  };
  try {
    platform.pinkiePlatform = "windows";
    render(renderChatThread(props), pane);
    expect(frame).not.toHaveBeenCalled();
    render(renderChatThread({ ...props, streamSegments: [], toolMessages: [] }), pane);
    expect(frame).toHaveBeenCalledOnce();
  } finally {
    if (previous == null) {
      delete platform.pinkiePlatform;
    } else {
      platform.pinkiePlatform = previous;
    }
  }
});
