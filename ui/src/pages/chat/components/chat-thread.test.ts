/* @vitest-environment jsdom */
import { render } from "lit";
import { afterEach, expect, it, vi } from "vitest";
import { createMessageActionsBridge } from "../message-actions-bridge.ts";
import { createMessageActionsRuntime } from "../message-actions-runtime.ts";
import { renderChatThread, resetChatThreadPresentationState } from "./chat-thread.ts";

afterEach(() => {
  resetChatThreadPresentationState("reply-keys");
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it.each([
  { locked: false, long: true, pending: true, narrow: true, writing: false },
  { locked: true, long: true, pending: true, narrow: false, writing: false },
  { locked: false, long: false, pending: true, narrow: false, writing: false },
  { locked: false, long: true, pending: false, narrow: false, writing: false },
  { locked: false, long: false, pending: true, narrow: true, writing: true },
  { locked: true, long: false, pending: true, narrow: false, writing: true },
])(
  "narrows only a long or unfinished bottom-following mode return ($locked, $long, $pending, $writing)",
  ({ locked, long, pending, narrow, writing }) => {
    vi.stubGlobal("requestAnimationFrame", () => 1);
    const sessionKey = "agent:main:mode-return";
    const messages = Array.from({ length: 150 }, (_, index) => ({
      role: index % 2 ? "assistant" : "user",
      timestamp: index + 1,
      content: "message-" + index + (long && index === 149 ? "a".repeat(8000) : ""),
    }));
    if (writing) {
      messages.push({ role: "user", timestamp: 151, content: "next prompt" });
    }
    const state = { sessionKey, chatMessages: messages.slice(-100), chatFollowLocked: locked };
    const pane = Object.assign(document.createElement("openclaw-chat-pane"), { state });
    const root = document.documentElement;
    const platform = root.getAttribute("data-pinkie-platform");
    document.body.append(pane);
    root.dataset.pinkiePlatform = "windows";
    if (pending) {
      root.dataset.laolaoModePending = "chat";
    }
    const repaint = () =>
      render(
        renderChatThread({
          paneId: "reply-keys",
          sessionKey,
          assistantName: "Assistant",
          assistantAvatar: null,
          loading: false,
          messages: state.chatMessages,
          toolMessages: [],
          streamSegments: [],
          stream: null,
          streamStartedAt: null,
          queue: [],
          showThinking: false,
          showToolCalls: false,
          sessions: null,
          onDraftChange: vi.fn(),
          onSend: vi.fn(),
          onRequestUpdate: repaint,
        }),
        pane,
      );
    try {
      repaint();
      expect(pane.textContent).toContain("message-148");
      expect(pane.textContent).toContain("message-149");
      if (writing) {
        expect(pane.textContent).toContain("next prompt");
      }
      expect(pane.textContent?.includes("message-139")).toBe(!narrow);
      delete root.dataset.laolaoModePending;
      state.chatMessages = messages;
      repaint();
      expect(pane.textContent?.includes("message-139")).toBe(!narrow);
      pane.querySelector(".chat-thread")!.dispatchEvent(new Event("scroll"));
      expect(pane.textContent).toContain("message-139");
      expect(state.chatMessages).toHaveLength(writing ? 151 : 150);
    } finally {
      delete root.dataset.laolaoModePending;
      if (platform === null) {
        delete root.dataset.pinkiePlatform;
      } else {
        root.dataset.pinkiePlatform = platform;
      }
    }
  },
);

it("waits for the incoming theme only behind the opaque cover and then paints the latest stream", () => {
  const sessionKey = "agent:main:writing";
  const messages = Array.from({ length: 51 }, (_, i) => ({
    role: i % 2 ? "assistant" : "user",
    content: i === 50 ? "long reply please" : "previous " + i,
    timestamp: i + 1,
  }));
  const state = { sessionKey, chatMessages: messages, chatFollowLocked: false };
  const pane = Object.assign(document.createElement("openclaw-chat-pane"), { state });
  const cover = document.createElement("div");
  cover.className = "laolao-mode-transition--fx laolao-mode-transition--chat";
  cover.dataset.navigation = "router";
  document.body.append(pane, cover);
  const root = document.documentElement;
  const previous = root.getAttribute("data-pinkie-platform");
  root.dataset.pinkiePlatform = "windows";
  root.dataset.laolaoModePending = "chat";
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => frames.push(fn));
  const cancel = vi.fn(() => frames.shift());
  vi.stubGlobal("cancelAnimationFrame", cancel);
  let stream = "";
  const repaint = () =>
    render(
      renderChatThread({
        paneId: "reply-keys",
        assistantName: "Assistant",
        assistantAvatar: null,
        sessionKey,
        messages,
        stream,
        loading: false,
        streamStartedAt: 52,
        toolMessages: [],
        streamSegments: [],
        queue: [],
        showThinking: false,
        showToolCalls: false,
        sessions: null,
        onDraftChange: vi.fn(),
        onSend: vi.fn(),
        onRequestUpdate: repaint,
      }),
      pane,
    );
  try {
    repaint();
    expect(frames).toHaveLength(1);
    stream = "begin " + "text ".repeat(1000);
    repaint();
    expect(cancel).toHaveBeenCalledOnce();
    stream += "last part";
    repaint();
    expect(pane.textContent).toContain("long reply please");
    expect(pane.textContent).not.toContain("begin");
    expect(frames).toHaveLength(1);
    frames.shift()!(0);
    expect(pane.textContent).not.toContain("last part");
    delete root.dataset.laolaoModePending;
    frames.shift()!(16);
    // A mode-change repaint should not merge the full Markdown layout back
    // into the same frame as the theme switch.
    repaint();
    expect(pane.textContent).not.toContain("last part");
    frames.shift()!(32);
    expect(pane.textContent).toContain("last part");
    expect(frames).toHaveLength(0);
    root.dataset.laolaoModePending = "chat";
    cover.remove();
    stream += " uncovered";
    repaint();
    expect(pane.textContent).toContain("uncovered");
  } finally {
    delete root.dataset.laolaoModePending;
    if (previous === null) {
      delete root.dataset.pinkiePlatform;
    } else {
      root.dataset.pinkiePlatform = previous;
    }
  }
});

function openReplyMenu() {
  // Deliver the first input before the next paint, as with a held shortcut.
  vi.stubGlobal("requestAnimationFrame", () => 1);
  const onSetReply = vi.fn();
  const composer = document.createElement("textarea");
  const host = document.createElement("div");
  document.body.append(host, composer);
  render(
    renderChatThread({
      paneId: "reply-keys",
      sessionKey: "agent:main:reply-keys",
      assistantName: "Assistant",
      assistantAvatar: null,
      loading: false,
      messages: [],
      toolMessages: [],
      streamSegments: [],
      stream: null,
      streamStartedAt: null,
      queue: [],
      showThinking: false,
      showToolCalls: false,
      sessions: null,
      onDraftChange: vi.fn(),
      onSend: vi.fn(),
      onSetReply,
      onFocusComposer: () => composer.focus(),
    }),
    host,
  );
  const group = document.createElement("div");
  group.className = "chat-group";
  const bubble = document.createElement("div");
  bubble.className = "chat-bubble";
  bubble.dataset.messageText = "quote this";
  group.append(bubble);
  host.querySelector(".chat-thread-inner")!.append(group);
  bubble.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  const button = document.querySelector<HTMLButtonElement>(".chat-reply-context-menu button")!;
  expect(document.activeElement).toBe(button);
  return { button, composer, onSetReply };
}

it.each([false, true])("closes Reply without consuming Tab (shift: %s)", (shiftKey) => {
  const { button, composer, onSetReply } = openReplyMenu();
  const key = new KeyboardEvent("keydown", {
    key: "Tab",
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
  button.dispatchEvent(key);
  expect(key.defaultPrevented).toBe(false);
  expect(button.isConnected).toBe(false);
  expect(document.activeElement).toBe(composer);
  expect(onSetReply).not.toHaveBeenCalled();
});

it("dismisses Reply before first paint without leaking Escape to the composer", () => {
  const { button, composer, onSetReply } = openReplyMenu();
  const key = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  button.dispatchEvent(key);
  expect(key.defaultPrevented).toBe(true);
  expect(button.isConnected).toBe(false);
  expect(document.activeElement).toBe(composer);
  expect(onSetReply).not.toHaveBeenCalled();
});

it("closes on external focus without stealing that focus or a subsequent Escape", () => {
  const { button, onSetReply } = openReplyMenu();
  const outside = document.createElement("button");
  document.body.append(outside);
  outside.focus();
  expect(button.isConnected).toBe(false);
  const key = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  outside.dispatchEvent(key);
  expect(key.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(outside);
  expect(onSetReply).not.toHaveBeenCalled();
});

it("repaints side-by-side support and starter changes without changing the transcript", () => {
  const key = "agent:main:reply-keys";
  let supported = false;
  const start = vi.fn();
  const starter = { supported: () => supported, start };
  vi.stubGlobal("Pinkie", { sideBySide: starter });
  const pane = document.createElement("openclaw-chat-pane");
  document.body.append(pane);
  const actions = createMessageActionsRuntime({
    request: async () => ({}),
    sessionKey: () => key,
    busy: () => false,
    reload: async () => {},
    changed: () => {},
  });
  const props: Parameters<typeof renderChatThread>[0] = {
    paneId: "reply-keys",
    sessionKey: key,
    assistantName: "Assistant",
    assistantAvatar: null,
    loading: false,
    messages: [
      { role: "user", content: "Question", timestamp: 1, __openclaw: { id: "E-u1" } },
      { role: "assistant", content: "Reply", timestamp: 2, __openclaw: { id: "E-a1" } },
    ],
    toolMessages: [],
    streamSegments: [],
    stream: null,
    streamStartedAt: null,
    queue: [],
    showThinking: false,
    showToolCalls: false,
    sessions: null,
    onDraftChange: vi.fn(),
    onSend: vi.fn(),
    messageActions: actions,
    messageActionsVersion: 0,
  };
  const repaint = () => render(renderChatThread(props), pane);
  Object.assign(pane, { requestUpdate: repaint });
  const queue: FrameRequestCallback[] = [];
  const bridge = createMessageActionsBridge({
    document,
    requestAnimationFrame: (fn) => queue.push(fn),
  });
  const paint = () => {
    bridge.paint();
    queue.splice(0).forEach((callback) => callback(0));
  };
  const button = () => pane.querySelector<HTMLButtonElement>(".pinkie-msg-btn--sbs");
  repaint();
  expect(pane.querySelector(".pinkie-msg-row")).not.toBeNull();
  const bubble = pane.querySelector(".chat-group.assistant .chat-bubble");
  expect(bubble).not.toBeNull();
  expect(button()).toBeNull();

  supported = true;
  paint();
  expect(button()).not.toBeNull();
  button()!.click();
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ key, entryId: "E-u1" }));
  expect(pane.querySelector(".chat-group.assistant .chat-bubble")).toBe(bubble);

  // The owner may install a new callback in place; an old rendered closure is unsafe.
  const newStart = vi.fn();
  starter.start = newStart;
  paint();
  button()!.click();
  expect(newStart).toHaveBeenCalledWith(expect.objectContaining({ key, entryId: "E-u1" }));
  expect(start).toHaveBeenCalledTimes(1);

  // A support-only facade has no callable action and must not expose a dead key.
  vi.stubGlobal("Pinkie", { sideBySide: { supported: () => true } });
  paint();
  expect(button()).toBeNull();

  const replacement = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("Pinkie", { sideBySide: { supported: () => true, startComparison: replacement } });
  paint();
  expect(button()).not.toBeNull();
  button()!.click();
  expect(replacement).toHaveBeenCalledWith({ key, entryId: "E-u1" });

  supported = false;
  vi.stubGlobal("Pinkie", { sideBySide: starter });
  paint();
  expect(button()).toBeNull();
  expect(props.messageActionsVersion).toBe(0);
});

it("repaints a collapsed process card when its summary is clicked without changing messages", () => {
  const key = "agent:main:process-toggle";
  const pane = document.createElement("openclaw-chat-pane");
  document.body.append(pane);
  const props: Parameters<typeof renderChatThread>[0] = {
    paneId: "reply-keys",
    sessionKey: key,
    assistantName: "Assistant",
    assistantAvatar: null,
    loading: false,
    messages: [
      { role: "user", content: "edit file", timestamp: 1 },
      {
        role: "assistant",
        content: [{ type: "toolCall", id: "t1", name: "edit", arguments: { path: "a.ts" } }],
        stopReason: "toolUse",
        timestamp: 2,
      },
      {
        role: "toolResult",
        toolCallId: "t1",
        toolName: "edit",
        content: "ok",
        timestamp: 3,
      },
      { role: "assistant", content: "done", stopReason: "stop", timestamp: 4 },
    ],
    toolMessages: [],
    streamSegments: [],
    stream: null,
    streamStartedAt: null,
    queue: [],
    showThinking: false,
    showToolCalls: true,
    sessions: null,
    onDraftChange: vi.fn(),
    onSend: vi.fn(),
  };
  const repaint = () => render(renderChatThread(props), pane);
  Object.assign(pane, { requestUpdate: repaint });

  repaint();
  const details = pane.querySelector<HTMLDetailsElement>("details.pinkie-process");
  const summary = pane.querySelector<HTMLElement>(".pinkie-process__summary");
  expect(details).not.toBeNull();
  expect(summary).not.toBeNull();
  expect(details!.open).toBe(false);
  expect(pane.querySelector(".pinkie-process__rows")).toBeNull();

  summary!.click();
  expect(details!.open).toBe(true);
  expect(pane.querySelector(".pinkie-process__rows")).not.toBeNull();

  summary!.click();
  expect(details!.open).toBe(false);
  expect(pane.querySelector(".pinkie-process__rows")).toBeNull();
});
