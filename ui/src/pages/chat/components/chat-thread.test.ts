/* @vitest-environment jsdom */
import { render } from "lit";
import { afterEach, expect, it, vi } from "vitest";
import { renderChatThread, resetChatThreadPresentationState } from "./chat-thread.ts";

afterEach(() => {
  resetChatThreadPresentationState("reply-keys");
  document.body.replaceChildren();
  vi.unstubAllGlobals();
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
