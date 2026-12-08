/* @vitest-environment jsdom */
// K6: native render of the `laolao-queue-steer.js` composer controls.
import { render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatQueueItem } from "../../../lib/chat/chat-types.ts";
import {
  renderChatQueue,
  renderChatRunControls,
  renderFollowUpToggle,
  type ChatRunControlsProps,
} from "./chat-composer.ts";

function mount(template: unknown): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  render(template, container);
  return container;
}

afterEach(() => {
  document.body.replaceChildren();
});

const runControls = (overrides: Partial<ChatRunControlsProps> = {}): ChatRunControlsProps => ({
  canAbort: true,
  connected: true,
  draft: "follow up",
  hasMessages: true,
  isBusy: true,
  sending: false,
  onAbort: () => {},
  onExport: () => {},
  onNewSession: () => {},
  onSend: () => {},
  onStoreDraft: () => {},
  showSecondary: false,
  ...overrides,
});

describe("follow-up toggle", () => {
  it("renders nothing without a view", () => {
    const host = mount(renderFollowUpToggle(null));
    expect(host.querySelector(".laolao-followup-mode-btn")).toBeNull();
  });

  it("renders the legacy steer-mode button and toggles on click", () => {
    const onToggle = vi.fn();
    const host = mount(renderFollowUpToggle({ mode: "steer", onToggle }));
    const button = host.querySelector<HTMLButtonElement>(".laolao-followup-mode-btn");
    expect(button?.type).toBe("button");
    expect(button?.dataset.pinkieFollowupMode).toBe("steer");
    expect(button?.dataset.pinkieFollowupLabel).toBe("立即追加");
    expect(button?.getAttribute("aria-pressed")).toBe("false");
    expect(button?.getAttribute("aria-label")).toBe("当前：立即追加（点击切换为结束后发）");
    expect(button?.title).toBe(
      "当前发送方式：立即追加。输入后按 Enter 或点发送；点此切换为结束后发。",
    );
    // Visible label comes from the data attribute, exactly like the legacy button.
    expect(button?.textContent).toBe("");

    const outer = vi.fn();
    host.addEventListener("click", outer);
    button?.click();
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });

  it("renders the queue-mode state", () => {
    const host = mount(renderFollowUpToggle({ mode: "queue", onToggle: () => {} }));
    const button = host.querySelector<HTMLButtonElement>(".laolao-followup-mode-btn");
    expect(button?.dataset.pinkieFollowupLabel).toBe("结束后发");
    expect(button?.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("send button follow-up state", () => {
  it("marks only the queue send button in queue mode", () => {
    const host = mount(renderChatRunControls(runControls({ followUpMode: "queue" })));
    const buttons = Array.from(host.querySelectorAll(".chat-send-btn"));
    const send = buttons.find((btn) => !btn.classList.contains("chat-send-btn--stop"));
    const stop = host.querySelector(".chat-send-btn--stop");
    expect(send?.classList.contains("chat-send-btn--queue")).toBe(true);
    expect(stop?.classList.contains("chat-send-btn--queue")).toBe(false);
  });

  it("leaves the send button alone in steer mode or without a mode", () => {
    for (const followUpMode of ["steer", undefined] as const) {
      const host = mount(renderChatRunControls(runControls({ followUpMode })));
      expect(host.querySelector(".chat-send-btn--queue")).toBeNull();
    }
  });
});

describe("queue row labels", () => {
  const queue: ChatQueueItem[] = [
    { id: "a", text: "one", createdAt: 1 } as ChatQueueItem,
    { id: "b", text: "two", createdAt: 2, kind: "steered", pendingRunId: "run-1" } as ChatQueueItem,
  ];

  it("carries the item id and the legacy label when enabled", () => {
    const host = mount(renderChatQueue({ queue, onQueueRemove: () => {}, rowLabels: true }));
    const rows = Array.from(host.querySelectorAll<HTMLElement>(".chat-queue__item"));
    expect(rows.map((row) => row.dataset.chatQueueItem)).toEqual(["a", "b"]);
    expect(rows.map((row) => row.dataset.pinkieQueueId)).toEqual(["a", "b"]);
    expect(rows.map((row) => row.dataset.pinkieQueueLabel)).toEqual(["结束后发送", "确认追加中"]);
  });

  it("adds no legacy label when disabled", () => {
    const host = mount(renderChatQueue({ queue, onQueueRemove: () => {} }));
    const row = host.querySelector<HTMLElement>(".chat-queue__item");
    expect(row?.dataset.chatQueueItem).toBe("a");
    expect(row?.hasAttribute("data-pinkie-queue-label")).toBe(false);
    expect(row?.hasAttribute("data-pinkie-queue-id")).toBe(false);
  });

  it("does not draw items being interrupted-then-sent", () => {
    const host = mount(
      renderChatQueue({ queue, onQueueRemove: () => {}, rowLabels: true, hiddenIds: ["a"] }),
    );
    const rows = Array.from(host.querySelectorAll<HTMLElement>(".chat-queue__item"));
    expect(rows.map((row) => row.dataset.chatQueueItem)).toEqual(["b"]);

    const none = mount(
      renderChatQueue({ queue, onQueueRemove: () => {}, rowLabels: true, hiddenIds: ["a", "b"] }),
    );
    expect(none.querySelector(".chat-queue")).toBeNull();
  });
});
