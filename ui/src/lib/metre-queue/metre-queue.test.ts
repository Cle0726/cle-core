// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clipQueueText,
  createMetreQueue,
  itemsForSession,
  queueItemTag,
  queueItemText,
  type MetreQueueItem,
  type MetreQueuePaneLike,
} from "./metre-queue.ts";

function setupPane(queue: MetreQueueItem[], sessionKey = "agent:metre:main") {
  const pane = document.createElement("openclaw-chat-pane") as MetreQueuePaneLike;
  const host = document.createElement("div");
  host.className = "chat-queue";
  const combobox = document.createElement("div");
  combobox.className = "agent-chat__composer-combobox";
  const textarea = document.createElement("textarea");
  combobox.append(textarea);
  pane.append(host, combobox);
  document.body.append(pane);

  const removeQueuedMessage = vi.fn((id: string) => {
    if (pane.state?.chatQueue) {
      pane.state.chatQueue = pane.state.chatQueue.filter((q) => q.id !== id);
    }
  });
  const handleChatDraftChange = vi.fn((text: string) => {
    if (pane.state) {
      pane.state.chatMessage = text;
    }
  });
  const requestUpdate = vi.fn();
  pane.state = {
    sessionKey,
    chatQueue: queue,
    chatMessage: "",
    removeQueuedMessage,
    handleChatDraftChange,
    requestUpdate,
  };
  pane.requestUpdate = vi.fn();

  return { pane, host, textarea, removeQueuedMessage, handleChatDraftChange, requestUpdate };
}

describe("K6 metre-queue", () => {
  let prevMode: string | null;

  beforeEach(() => {
    prevMode = document.documentElement.getAttribute("data-laolao-mode");
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  });

  afterEach(() => {
    document.body.innerHTML = "";
    if (prevMode === null) {
      document.documentElement.removeAttribute("data-laolao-mode");
    } else {
      document.documentElement.setAttribute("data-laolao-mode", prevMode);
    }
  });

  it("formats text, clips by code points, resolves state tags, and filters by session", () => {
    expect(queueItemText({ id: "1", text: "  hello \n  world " })).toBe("hello world");
    expect(queueItemText({ id: "2", attachments: [{}] })).toBe("（附件）");
    expect(queueItemText({ id: "3" })).toBe("（空）");
    expect(clipQueueText("12345", 5)).toBe("12345");
    expect(clipQueueText("123456", 5)).toBe("12345…");
    expect(queueItemTag({ id: "1", kind: "steered" })).toBe("确认追加中");
    expect(queueItemTag({ id: "2", sendState: "unconfirmed" })).toBe("送达待确认");
    expect(queueItemTag({ id: "3", sendState: "failed" })).toBe("发送失败");

    const { pane } = setupPane([
      { id: "a", sessionKey: "agent:metre:main", text: "mine" },
      { id: "b", sessionKey: "agent:metre:other", text: "foreign" },
      { id: "c", text: "shared" },
    ]);
    expect(itemsForSession(pane).map((i) => i.id)).toEqual(["a", "c"]);
  });

  it("renders collapsed bar, expands, reorders, edits, steers, clears, and stays inert outside Metre", () => {
    const steerQueued = vi.fn();
    Reflect.set(window, "__laolaoQueueSteer", { steerQueued });

    const { pane, host, textarea, removeQueuedMessage, handleChatDraftChange } = setupPane([
      { id: "q1", sessionKey: "agent:metre:main", text: "first queued prompt" },
      {
        id: "q2",
        sessionKey: "agent:metre:main",
        text: "second queued prompt",
        sendState: "failed",
      },
    ]);

    const ctrl = createMetreQueue({
      doc: document,
      win: window,
      raf: (cb) => {
        cb(0);
        return 0;
      },
    });
    ctrl.attach();
    ctrl.render();

    expect(host.querySelector(".pk-mq__count")?.textContent).toBe("待发送 2");
    expect(host.querySelector(".pk-mq__peek")?.textContent).toBe("first queued prompt");
    expect(host.querySelector(".pk-mq__list")).toBeNull();

    // Expand via click delegation
    host.querySelector<HTMLButtonElement>(".pk-mq__btn--toggle")?.click();
    expect(host.querySelectorAll(".pk-mq__row")).toHaveLength(2);
    expect(host.querySelector(".pk-mq__tag")?.textContent).toBe("发送失败");

    // Move q2 up
    ctrl.act("up", "q2");
    expect(pane.state?.chatQueue?.map((q) => q.id)).toEqual(["q2", "q1"]);

    // Steer q1
    ctrl.act("steer", "q1");
    expect(steerQueued).toHaveBeenCalledWith(pane, "q1", { automatic: false });

    // Edit q2 moves it back to composer draft and focuses textarea
    const focusSpy = vi.spyOn(textarea, "focus");
    ctrl.act("edit", "q2");
    expect(removeQueuedMessage).toHaveBeenCalledWith("q2");
    expect(handleChatDraftChange).toHaveBeenCalledWith("second queued prompt");
    expect(focusSpy).toHaveBeenCalled();

    // Clear removes remaining item and removes .pk-mq box
    ctrl.act("clear");
    expect(host.querySelector(".pk-mq")).toBeNull();

    // Outside Metre mode render is a no-op
    pane.state!.chatQueue = [{ id: "q3", text: "outside metre" }];
    document.documentElement.setAttribute("data-laolao-mode", "chat");
    ctrl.render(true);
    expect(host.querySelector(".pk-mq")).toBeNull();

    ctrl.dispose();
    Reflect.deleteProperty(window, "__laolaoQueueSteer");
  });
});
