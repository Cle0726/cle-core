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
  const pane = document.createElement("openclaw-chat-pane") as unknown as MetreQueuePaneLike;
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

describe("native Metre queue steering entry point", () => {
  afterEach(() => {
    Reflect.deleteProperty(window, "__laolaoQueueSteer");
    Reflect.deleteProperty(window, "__laolaoToast");
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-laolao-mode");
  });

  function setupRunningPane(sessionKey = "agent:metre:main") {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const fixture = setupPane([{ id: "q1", text: "queued", sessionKey }], sessionKey);
    const steer = vi.fn(async (_id: string) => ({ status: "accepted", runId: "live-run" }));
    const abort = vi.fn();
    const retry = vi.fn();
    Object.assign(fixture.pane.state!, {
      chatRunId: "live-run",
      connected: true,
      steerQueuedChatMessage: steer,
      handleAbortChat: abort,
      retryQueuedChatMessage: retry,
    });
    return { ...fixture, steer, abort, retry };
  }

  it("clicks the native in-run steer once without the old injection or a new global", async () => {
    const { createNativeQueueSteer } = await import("../../pages/chat/queue-steer-native.ts");
    const run = setupRunningPane();
    const native = createNativeQueueSteer(run.pane);
    const ctrl = createMetreQueue();
    try {
      ctrl.attach();
      ctrl.render();
      run.host.querySelector<HTMLButtonElement>(".pk-mq__btn--toggle")?.click();
      run.host.querySelector<HTMLButtonElement>(".pk-mq__btn--steer")?.click();
      ctrl.act("steer", "q1");
      await vi.waitFor(() =>
        expect(run.pane.state?.chatQueue?.[0]).toMatchObject({ id: "q1", kind: "steered" }),
      );
      expect(run.steer).toHaveBeenCalledTimes(1);
      expect(run.steer).toHaveBeenCalledWith("q1");
      expect(run.abort).not.toHaveBeenCalled();
      expect(run.retry).not.toHaveBeenCalled();
      expect(Reflect.has(window, "__laolaoQueueSteer")).toBe(false);
    } finally {
      ctrl.dispose();
      native.dispose();
    }
  });

  it("preferentially calls a legacy owner and never falls back after a rejected legacy steer", async () => {
    const { createNativeQueueSteer } = await import("../../pages/chat/queue-steer-native.ts");
    const run = setupRunningPane();
    const native = createNativeQueueSteer(run.pane);
    const legacy = {
      steerQueued: vi.fn(async () => {
        throw new Error("ambiguous receipt");
      }),
    };
    Reflect.set(window, "__laolaoQueueSteer", legacy);
    const ctrl = createMetreQueue();
    try {
      ctrl.attach();
      ctrl.render();
      run.host.querySelector<HTMLButtonElement>(".pk-mq__btn--toggle")?.click();
      run.host.querySelector<HTMLButtonElement>(".pk-mq__btn--steer")?.click();
      await vi.waitFor(() => expect(legacy.steerQueued).toHaveBeenCalledTimes(1));
      expect(legacy.steerQueued).toHaveBeenCalledWith(run.pane, "q1", { automatic: false });
      expect(run.steer).not.toHaveBeenCalled();
      expect(run.pane.state?.chatQueue?.map((item) => item.id)).toEqual(["q1"]);
    } finally {
      ctrl.dispose();
      native.dispose();
    }
  });

  it("targets the active pane and does not reinterpret a stale row click after focus switches", async () => {
    const { createNativeQueueSteer } = await import("../../pages/chat/queue-steer-native.ts");
    const a = setupRunningPane("agent:metre:a");
    const b = setupRunningPane("agent:metre:b");
    Object.assign(a.pane, { active: true });
    Object.assign(b.pane, { active: false });
    const nativeA = createNativeQueueSteer(a.pane);
    const nativeB = createNativeQueueSteer(b.pane);
    const ctrl = createMetreQueue();
    try {
      ctrl.attach();
      ctrl.render();
      a.host.querySelector<HTMLButtonElement>(".pk-mq__btn--toggle")?.click();
      const stale = a.host.querySelector<HTMLButtonElement>(".pk-mq__btn--steer")!;
      Object.assign(a.pane, { active: false });
      Object.assign(b.pane, { active: true });
      stale.click();
      expect(a.steer).not.toHaveBeenCalled();
      expect(b.steer).not.toHaveBeenCalled();
      ctrl.render();
      expect(a.host.querySelector(".pk-mq")).toBeNull();
      if (!b.host.querySelector(".pk-mq__btn--steer")) {
        b.host.querySelector<HTMLButtonElement>(".pk-mq__btn--toggle")?.click();
      }
      b.host.querySelector<HTMLButtonElement>(".pk-mq__btn--steer")?.click();
      await vi.waitFor(() => expect(b.steer).toHaveBeenCalledOnce());
      expect(a.steer).not.toHaveBeenCalled();
      nativeB.dispose();
      ctrl.act("steer", "q1");
      expect(b.steer).toHaveBeenCalledOnce();
    } finally {
      ctrl.dispose();
      nativeA.dispose();
      nativeB.dispose();
    }
  });

  it("reports a missing steer owner without sending or losing the queue card", async () => {
    const run = setupRunningPane();
    const notify = vi.fn();
    Reflect.set(window, "__laolaoToast", notify);
    const ctrl = createMetreQueue();
    try {
      ctrl.attach();
      ctrl.render();
      run.host.querySelector<HTMLButtonElement>(".pk-mq__btn--toggle")?.click();
      run.host.querySelector<HTMLButtonElement>(".pk-mq__btn--steer")?.click();
      expect(notify).toHaveBeenCalledWith("暂时无法插话，这条消息仍在队列里。");
      expect(run.steer).not.toHaveBeenCalled();
      expect(run.pane.state?.chatQueue?.map((item) => item.id)).toEqual(["q1"]);
    } finally {
      ctrl.dispose();
    }
  });

  it("does not target a reused row ID after a same-pane session switch", async () => {
    const { createNativeQueueSteer } = await import("../../pages/chat/queue-steer-native.ts");
    const run = setupRunningPane("agent:metre:a");
    const native = createNativeQueueSteer(run.pane);
    const ctrl = createMetreQueue();
    try {
      ctrl.attach();
      ctrl.render();
      run.host.querySelector<HTMLButtonElement>(".pk-mq__btn--toggle")?.click();
      const stale = run.host.querySelector<HTMLButtonElement>(".pk-mq__btn--steer")!;
      run.pane.state!.sessionKey = "agent:metre:b";
      run.pane.state!.chatQueue = [{ id: "q1", text: "other", sessionKey: "agent:metre:b" }];
      stale.click();
      expect(run.steer).not.toHaveBeenCalled();
      ctrl.render();
      run.host.querySelector<HTMLButtonElement>(".pk-mq__btn--toggle")?.click();
      run.host.querySelector<HTMLButtonElement>(".pk-mq__btn--steer")?.click();
      await vi.waitFor(() => expect(run.steer).toHaveBeenCalledOnce());
    } finally {
      ctrl.dispose();
      native.dispose();
    }
  });

  it("keeps the original queue card once when the native steer transport fails", async () => {
    const { createNativeQueueSteer } = await import("../../pages/chat/queue-steer-native.ts");
    const run = setupRunningPane();
    run.steer.mockRejectedValue(new Error("ambiguous"));
    const native = createNativeQueueSteer(run.pane);
    const ctrl = createMetreQueue();
    try {
      ctrl.attach();
      ctrl.render();
      run.host.querySelector<HTMLButtonElement>(".pk-mq__btn--toggle")?.click();
      run.host.querySelector<HTMLButtonElement>(".pk-mq__btn--steer")?.click();
      await vi.waitFor(() =>
        expect(run.pane.state?.chatQueue?.[0]).toMatchObject({
          id: "q1",
          sendState: "unconfirmed",
          text: "queued",
        }),
      );
      expect(run.pane.state?.chatQueue).toHaveLength(1);
      expect(run.steer).toHaveBeenCalledOnce();
      expect(run.retry).not.toHaveBeenCalled();
      expect(run.abort).not.toHaveBeenCalled();
    } finally {
      ctrl.dispose();
      native.dispose();
    }
  });
});
