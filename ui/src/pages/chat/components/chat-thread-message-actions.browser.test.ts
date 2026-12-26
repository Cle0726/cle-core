import { render } from "lit";
import { expect, it, vi } from "vitest";
import { createMessageActionsBridge } from "../message-actions-bridge.ts";
import { createMessageActionsRuntime } from "../message-actions-runtime.ts";
import { renderChatThread, resetChatThreadPresentationState } from "./chat-thread.ts";

it("repaints the real assistant row when a side-by-side owner becomes available", async () => {
  const key = "agent:main:sbs-support-browser";
  const paneId = "sbs-support-browser";
  const pane = document.createElement("openclaw-chat-pane");
  document.body.append(pane);
  const start = vi.fn();
  let supported = false;
  const owner = { supported: () => supported, start };
  vi.stubGlobal("Pinkie", { sideBySide: owner });
  const props: Parameters<typeof renderChatThread>[0] = {
    paneId,
    sessionKey: key,
    assistantName: "Assistant",
    assistantAvatar: null,
    loading: false,
    messages: [
      { role: "user", timestamp: 1, content: "Question", __openclaw: { id: "E-u1" } },
      { role: "assistant", timestamp: 2, content: "Reply", __openclaw: { id: "E-a1" } },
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
    messageActionsVersion: 0,
    messageActions: createMessageActionsRuntime({
      request: async () => ({}),
      sessionKey: () => key,
      busy: () => false,
      reload: async () => {},
      changed: () => {},
    }),
  };
  const repaint = () => render(renderChatThread(props), pane);
  Object.assign(pane, { requestUpdate: repaint });
  const bridge = createMessageActionsBridge({
    document,
    requestAnimationFrame: (callback) => window.requestAnimationFrame(callback),
  });
  const button = () => pane.querySelector<HTMLButtonElement>(".pinkie-msg-btn--sbs");
  try {
    repaint();
    expect(pane.querySelector(".pinkie-msg-row")).not.toBeNull();
    const bubble = pane.querySelector(".chat-group.assistant .chat-bubble");
    expect(bubble).not.toBeNull();
    expect(button()).toBeNull();
    supported = true;
    bridge.paint();
    await expect.poll(button).not.toBeNull();
    expect(button()!.getAttribute("aria-label")).toBe("并排再答");
    button()!.click();
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ pane, key, entryId: "E-u1" }));
    expect(pane.querySelector(".chat-group.assistant .chat-bubble")).toBe(bubble);

    supported = false;
    bridge.paint();
    await expect.poll(button).toBeNull();
    expect(pane.querySelector(".chat-group.assistant .chat-bubble")).toBe(bubble);
  } finally {
    resetChatThreadPresentationState(paneId);
    pane.remove();
    vi.unstubAllGlobals();
  }
});
