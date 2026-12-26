import { render } from "lit";
import { expect, it, vi } from "vitest";
import { stats } from "../../../lib/dom-watch/dom-watch.ts";
import { startMessageActionsBridge } from "../message-actions-bridge.ts";
import { createMessageActionsRuntime } from "../message-actions-runtime.ts";
import { renderChatThread, resetChatThreadPresentationState } from "./chat-thread.ts";

it("detects a late comparison owner and capability changes through the existing bridge lifecycle", async () => {
  const key = "agent:main:sbs-late-browser";
  const paneId = "sbs-late-browser";
  const pane = document.createElement("openclaw-chat-pane");
  const start = vi.fn();
  const nextStart = vi.fn();
  let supported = true;
  const owner = { supported: () => supported, start };
  const namespace: { sideBySide?: typeof owner } = {};
  vi.stubGlobal("Pinkie", namespace);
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
  const repaint = vi.fn(() => render(renderChatThread(props), pane));
  Object.assign(pane, { requestUpdate: repaint });
  document.body.append(pane);
  const before = stats();
  const bridge = startMessageActionsBridge();
  expect(bridge).not.toBeNull();
  const afterInstall = stats();
  expect(afterInstall.createdObservers - before.createdObservers).toBe(1);
  expect(afterInstall.timerCount - before.timerCount).toBe(1);
  const button = () => pane.querySelector<HTMLButtonElement>(".pinkie-msg-btn--sbs");
  const twoFrames = () =>
    new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  try {
    repaint();
    await twoFrames();
    const assistant = pane.querySelector(".chat-group.assistant .chat-bubble");
    expect(assistant).not.toBeNull();
    expect(button()).toBeNull();

    // The retained script may publish its owner without calling the actions
    // bridge or changing the transcript. The existing lifecycle must notice.
    namespace.sideBySide = owner;
    await expect.poll(button, { timeout: 3500 }).not.toBeNull();
    expect(button()!.getAttribute("aria-label")).toBe("并排再答");
    button()!.click();
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ pane, key, entryId: "E-u1" }));
    expect(pane.querySelector(".chat-group.assistant .chat-bubble")).toBe(assistant);

    // A silent supported() change must hide the existing row's button.
    supported = false;
    await expect.poll(button, { timeout: 3500 }).toBeNull();
    expect(pane.querySelector(".chat-group.assistant .chat-bubble")).toBe(assistant);

    // Restore support, then replace just the starter on the same owner.
    supported = true;
    await expect.poll(button, { timeout: 3500 }).not.toBeNull();
    const count = repaint.mock.calls.length;
    owner.start = nextStart;
    await expect.poll(() => repaint.mock.calls.length, { timeout: 3500 }).toBe(count + 1);
    button()!.click();
    expect(nextStart).toHaveBeenCalledWith(expect.objectContaining({ pane, key, entryId: "E-u1" }));
    expect(start).toHaveBeenCalledTimes(1);

    // A benign DOM mutation along with the existing poll cannot force a
    // repaint when all capability dependencies are unchanged.
    const stableCount = repaint.mock.calls.length;
    const unrelated = document.createElement("div");
    document.body.append(unrelated);
    unrelated.remove();
    await new Promise((resolve) => {
      setTimeout(resolve, 1700);
    });
    expect(repaint).toHaveBeenCalledTimes(stableCount);
    expect(stats()).toEqual(afterInstall);
    expect(pane.querySelector(".chat-group.assistant .chat-bubble")).toBe(assistant);
  } finally {
    resetChatThreadPresentationState(paneId);
    pane.remove();
    vi.unstubAllGlobals();
  }
}, 15000);
