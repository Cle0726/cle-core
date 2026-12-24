/* @vitest-environment jsdom */
// K6: behaviour of the migrated `laolao-queue-steer.js` controller.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  QueueSteerController,
  followUpToggleCopy,
  queueRowLabel,
  type ChatPane,
  type ChatPaneState,
  type ChatQueueItem,
} from "./queue-steer.ts";

const SESSION = "agent:main:main";

function makePane(state: Partial<ChatPaneState> & Record<string, unknown> = {}): ChatPane {
  const pane = document.createElement("div") as unknown as ChatPane;
  pane.state = { sessionKey: SESSION, chatQueue: [], ...state } as ChatPaneState;
  document.body.append(pane);
  return pane;
}

function queued(id: string, text = "hi", extra: Partial<ChatQueueItem> = {}): ChatQueueItem {
  return { id, text, sessionKey: SESSION, kind: "queued", sendAttempts: 0, ...extra };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("queue-steer copy", () => {
  it("keeps the legacy row labels", () => {
    expect(queueRowLabel({ kind: "steered" })).toBe("确认追加中");
    expect(queueRowLabel({ kind: "queued", sendState: "unconfirmed" })).toBe("送达待确认");
    expect(queueRowLabel({ kind: "queued", sendState: "failed" })).toBe("发送失败");
    expect(queueRowLabel({ kind: "queued" })).toBe("结束后发送");
  });

  it("keeps the legacy toggle copy", () => {
    expect(followUpToggleCopy("steer")).toEqual({
      label: "立即追加",
      ariaLabel: "当前：立即追加（点击切换为结束后发）",
      title: "当前发送方式：立即追加。输入后按 Enter 或点发送；点此切换为结束后发。",
      pressed: false,
    });
    expect(followUpToggleCopy("queue")).toEqual({
      label: "结束后发",
      ariaLabel: "当前：结束后发（点击切换为立即追加）",
      title: "当前发送方式：本轮结束后发。点此切换为立即追加。",
      pressed: true,
    });
  });
});

describe("follow-up mode", () => {
  it("defaults to steer, toggles while busy and notifies", () => {
    const notify = vi.fn();
    const controller = new QueueSteerController({ notify, renderDomControls: false });
    const pane = makePane({ chatRunId: "run-1" });
    expect(controller.resolveFollowUpMode(pane)).toBe("steer");
    expect(controller.toggleFollowUpMode(pane)).toBe("queue");
    expect(controller.resolveFollowUpMode(pane)).toBe("queue");
    expect(notify).toHaveBeenLastCalledWith("已切换为本轮结束后发送。");
    expect(controller.toggleFollowUpMode(pane)).toBe("steer");
    expect(notify).toHaveBeenLastCalledWith("已切换为立即追加到当前任务。");
  });

  it("drops a queue choice once the run ends or the session changes", () => {
    const controller = new QueueSteerController({ renderDomControls: false });
    const pane = makePane({ chatRunId: "run-1" });
    controller.setFollowUpMode(pane, "queue");
    pane.state!.chatRunId = undefined;
    expect(controller.resolveFollowUpMode(pane)).toBe("steer");
    pane.state!.chatRunId = "run-2";
    expect(controller.resolveFollowUpMode(pane)).toBe("steer");

    controller.setFollowUpMode(pane, "queue");
    pane.state!.sessionKey = "agent:main:other";
    expect(controller.resolveFollowUpMode(pane)).toBe("steer");
  });

  it("only offers queue mode to the legacy session families", () => {
    const controller = new QueueSteerController({ renderDomControls: false });
    const metre = makePane({ chatRunId: "run-1", sessionKey: "agent:metre:main" });
    expect(controller.isIncludedModePane(metre)).toBe(false);
    expect(controller.setFollowUpMode(metre, "queue")).toBe("steer");
    for (const family of ["main", "project", "thinking", "learning", "unrestricted"]) {
      expect(controller.isIncludedModePane(makePane({ sessionKey: `agent:${family}:x` }))).toBe(
        true,
      );
    }
  });

  it("never touches the DOM when renderDomControls is false", () => {
    const controller = new QueueSteerController({ renderDomControls: false });
    const pane = makePane({ chatRunId: "run-1" });
    pane.innerHTML = `<div class="agent-chat__composer-actions"><button class="chat-send-btn"></button></div>
      <div class="chat-queue__item"></div>`;
    pane.state!.chatQueue = [queued("q1")];
    controller.setFollowUpMode(pane, "queue");
    controller.syncQueueControls();
    expect(pane.querySelector(".laolao-followup-mode-btn")).toBeNull();
    expect(pane.querySelector(".chat-send-btn--queue")).toBeNull();
    expect(pane.dataset.pinkieFollowupMode).toBeUndefined();
    expect((pane.querySelector(".chat-queue__item") as HTMLElement).dataset.pinkieQueueLabel).toBe(
      undefined,
    );
  });

  it("still draws the legacy DOM controls by default", () => {
    const controller = new QueueSteerController();
    const pane = makePane({ chatRunId: "run-1" });
    pane.innerHTML = `<div class="agent-chat__composer-actions"><button class="chat-send-btn"></button></div>`;
    controller.setFollowUpMode(pane, "queue");
    const toggle = pane.querySelector<HTMLButtonElement>(".laolao-followup-mode-btn");
    expect(toggle?.dataset.pinkieFollowupLabel).toBe("结束后发");
    expect(pane.querySelector(".chat-send-btn--queue")).not.toBeNull();
    expect(pane.dataset.pinkieFollowupMode).toBe("queue");
  });
});

describe("steerQueued", () => {
  it("delegates to the native steer action and marks an accepted steer", async () => {
    const steer = vi.fn(async () => ({ status: "accepted", runId: "run-1" }));
    const pane = makePane({
      chatRunId: "run-1",
      chatQueue: [queued("q1")],
      steerQueuedChatMessage: steer,
    });
    const controller = new QueueSteerController({ renderDomControls: false });
    const outcome = await controller.steerQueued(pane, "q1");
    expect(steer).toHaveBeenCalledWith("q1");
    expect(outcome.state).toBe("steered");
    expect(pane.state!.chatQueue![0]).toMatchObject({
      kind: "steered",
      pendingRunId: "run-1",
      sendState: "unconfirmed",
    });
  });

  it("shares one in-flight steer per item", async () => {
    let release: (value: unknown) => void = () => {};
    const steer = vi.fn(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const pane = makePane({
      chatRunId: "run-1",
      chatQueue: [queued("q1")],
      steerQueuedChatMessage: steer,
    });
    const controller = new QueueSteerController({ renderDomControls: false });
    const first = controller.steerQueued(pane, "q1");
    const second = controller.steerQueued(pane, "q1");
    expect(second).toBe(first);
    await Promise.resolve();
    release({ status: "ok" });
    await first;
    expect(steer).toHaveBeenCalledTimes(1);
  });

  it("keeps the original once, unconfirmed, on an ambiguous result", async () => {
    const pane = makePane({
      chatRunId: "run-1",
      chatQueue: [queued("q1")],
      steerQueuedChatMessage: vi.fn(async () => undefined),
    });
    const controller = new QueueSteerController({ renderDomControls: false });
    const outcome = await controller.steerQueued(pane, "q1");
    expect(outcome.state).toBe("unconfirmed");
    expect(pane.state!.chatQueue).toHaveLength(1);
    expect(pane.state!.chatQueue![0]).toMatchObject({
      sendState: "unconfirmed",
      sendError: "送达未确认，请核对聊天记录后再重试。",
    });
  });

  it("restores a card the native terminal handling removed before the receipt", async () => {
    const pane = makePane({ chatRunId: "run-1", chatQueue: [queued("q1")] });
    (pane.state as Record<string, unknown>).steerQueuedChatMessage = vi.fn(async () => {
      pane.state!.chatQueue = [];
      throw new Error("timeout");
    });
    const notify = vi.fn();
    const controller = new QueueSteerController({ notify, renderDomControls: false });
    const outcome = await controller.steerQueued(pane, "q1", { automatic: true });
    expect(outcome.state).toBe("unconfirmed");
    expect(pane.state!.chatQueue).toEqual([
      expect.objectContaining({ id: "q1", kind: "queued", sendState: "unconfirmed" }),
    ]);
    expect(notify).toHaveBeenCalledWith("追加的送达状态还未确认，原文已保留，请勿重复发送。");
  });

  it("leaves the item queued for after the run when no run is tracked", async () => {
    const steer = vi.fn();
    const pane = makePane({ chatQueue: [queued("q1")], steerQueuedChatMessage: steer });
    const notify = vi.fn();
    const controller = new QueueSteerController({ notify, renderDomControls: false });
    const outcome = await controller.steerQueued(pane, "q1", { automatic: true });
    expect(outcome.state).toBe("queued");
    expect(steer).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("这轮结束后发送。");
  });
});

describe("scheduleDefaultSteer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("steers the native queue item the busy send just created", async () => {
    const steer = vi.fn(async () => ({ status: "ok" }));
    const pane = makePane({
      chatRunId: "run-1",
      chatQueue: [queued("old", "same text")],
      steerQueuedChatMessage: steer,
    });
    const controller = new QueueSteerController({ renderDomControls: false });
    controller.scheduleDefaultSteer(pane, "  same text ");
    // The native send queues the item after the hook ran.
    pane.state!.chatQueue = [...pane.state!.chatQueue!, queued("new", "same text")];
    await vi.advanceTimersByTimeAsync(0);
    expect(steer).toHaveBeenCalledTimes(1);
    expect(steer).toHaveBeenCalledWith("new");
  });

  it("does not auto-steer a queued item into a replacement run during the observation window", async () => {
    const steer = vi.fn(async () => ({ status: "accepted", runId: "run-2" }));
    const pane = makePane({ chatRunId: "run-1", steerQueuedChatMessage: steer });
    const controller = new QueueSteerController({ renderDomControls: false });
    controller.scheduleDefaultSteer(pane, "same text");
    pane.state!.chatRunId = "run-2";
    pane.state!.chatQueue = [queued("new", "same text")];
    await vi.runAllTimersAsync();
    expect(steer).not.toHaveBeenCalled();
    expect(pane.state!.chatQueue).toEqual([queued("new", "same text")]);
  });

  it("does nothing while idle and gives up after the observation window", async () => {
    const steer = vi.fn();
    const idle = makePane({ chatQueue: [], steerQueuedChatMessage: steer });
    const controller = new QueueSteerController({ renderDomControls: false });
    controller.scheduleDefaultSteer(idle, "hello");
    await vi.advanceTimersByTimeAsync(1000);
    expect(steer).not.toHaveBeenCalled();

    const busy = makePane({ chatRunId: "run-1", chatQueue: [], steerQueuedChatMessage: steer });
    controller.scheduleDefaultSteer(busy, "hello");
    await vi.advanceTimersByTimeAsync(1000);
    busy.state!.chatQueue = [queued("late", "hello")];
    await vi.advanceTimersByTimeAsync(1000);
    expect(steer).not.toHaveBeenCalled();
  });
});

describe("session-scoped receipts and queue rows", () => {
  it("does not share receipt throttles or notify for the prior session record", async () => {
    let finishFirst: (ids: string[]) => void = () => {};
    const prune = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<string[]>((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(["q1", "q1", "foreign-id"]);
    const notify = vi.fn();
    const pane = makePane({
      currentSessionId: "record-a",
      chatQueue: [queued("q1", "a", { kind: "steered" })],
    });
    const controller = new QueueSteerController({
      notify,
      onQueueRecovery: { pruneDelivered: prune },
    });
    const first = controller.pruneDelivered(pane);
    await Promise.resolve();
    pane.state!.currentSessionId = "record-b";
    const second = controller.pruneDelivered(pane);
    await expect(second).resolves.toEqual(["q1"]);
    finishFirst(["q1"]);
    await expect(first).resolves.toEqual([]);
    expect(prune).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledExactlyOnceWith("已追加到当前任务。");
  });

  it("ignores a foreign queue row with a duplicate ID when updating the current card", async () => {
    const foreign = queued("q1", "foreign", { sessionKey: "agent:main:other" });
    const pane = makePane({
      chatRunId: "run-1",
      chatQueue: [queued("q1", "local")],
      steerQueuedChatMessage: vi.fn(async () => {
        pane.state!.chatQueue!.unshift(foreign);
        return { status: "accepted" };
      }),
    });
    const controller = new QueueSteerController();
    await expect(controller.steerQueued(pane, "q1")).resolves.toEqual({ state: "steered" });
    expect(pane.state!.chatQueue![0]).toBe(foreign);
    expect(pane.state!.chatQueue![1]).toMatchObject({ kind: "steered", text: "local" });
  });

  it("does not observe a same-text row created after a same-key record replacement", async () => {
    vi.useFakeTimers();
    const steer = vi.fn(async () => ({ status: "accepted" }));
    const pane = makePane({
      currentSessionId: "record-a",
      chatRunId: "run-1",
      steerQueuedChatMessage: steer,
    });
    const controller = new QueueSteerController();
    controller.scheduleDefaultSteer(pane, "same text");
    pane.state!.currentSessionId = "record-b";
    pane.state!.chatQueue = [queued("q1", "same text")];
    await vi.runAllTimersAsync();
    expect(steer).not.toHaveBeenCalled();
  });
});
