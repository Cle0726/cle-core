/* @vitest-environment jsdom */
// K6: native wiring of `laolao-queue-steer.js` (no document listeners, no globals).
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createNativeQueueSteer,
  INTERRUPT_FAILED_NOTICE,
  INTERRUPT_TIMEOUT_NOTICE,
  isLegacyQueueSteerInstalled,
  lazyQueueRecoveryBridge,
  notifyQueueSteer,
} from "./queue-steer-native.ts";

type QueueItem = { id: string; text: string; sendAttempts: number; sendState?: string };

function makePane(state: Record<string, unknown>) {
  const pane = document.createElement("div") as unknown as HTMLElement & {
    state: Record<string, unknown>;
    requestUpdate: () => void;
  };
  pane.state = { sessionKey: "agent:main:main", chatQueue: [], ...state };
  pane.requestUpdate = vi.fn();
  return pane;
}

/**
 * A busy pane whose abort / send-by-id / composer send are recorded in order.
 * `settleAfterMs` is when the aborted run turns terminal (null: never).
 */
function makeRunningPane(options: { queue?: QueueItem[]; settleAfterMs?: number | null } = {}) {
  const calls: string[] = [];
  const pane = makePane({ chatRunId: "run-1", chatQueue: options.queue ?? [] });
  const state = pane.state as Record<string, unknown> & { chatQueue: QueueItem[] };
  const settleAfterMs = options.settleAfterMs === undefined ? 100 : options.settleAfterMs;
  const abort = vi.fn(async (_opts?: { preserveDraft?: boolean }) => {
    calls.push("abort");
    if (settleAfterMs != null) {
      setTimeout(() => {
        calls.push("terminal");
        state.chatRunId = null;
      }, settleAfterMs);
    }
  });
  const retry = vi.fn(async (id: string) => {
    calls.push(`send:${id}`);
    state.chatQueue = state.chatQueue.filter((item) => item.id !== id);
    state.chatRunId = `run-${id}`;
  });
  state.handleAbortChat = abort;
  state.retryQueuedChatMessage = retry;
  /** Stands in for handleSendChat while busy: queues the message (or nothing for an empty draft). */
  const composerSend = (id: string | null, text = id ?? "") =>
    vi.fn(async () => {
      if (!id) {
        return;
      }
      calls.push(`queue:${id}`);
      state.chatQueue = [...state.chatQueue, { id, text, sendAttempts: 0 }];
    });
  return { pane, state, calls, abort, retry, composerSend };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("queue-steer native wiring", () => {
  it("detects the legacy injection", () => {
    expect(isLegacyQueueSteerInstalled({})).toBe(false);
    expect(isLegacyQueueSteerInstalled({ __laolaoQueueSteer: { steerQueued() {} } })).toBe(true);
  });

  it("exposes the toggle view for included sessions and toggles it", () => {
    const notify = vi.fn();
    const pane = makePane({ chatRunId: "run-1" });
    const native = createNativeQueueSteer(pane, { scope: { __laolaoToast: notify } });
    expect(native.view()?.mode).toBe("steer");
    expect(native.view()?.hiddenQueueIds).toEqual([]);
    native.view()?.onToggle();
    expect(native.view()?.mode).toBe("queue");
    expect(pane.requestUpdate).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("已切换为本轮结束后发送。");
  });

  it("stands down for non-included sessions and while the legacy injection runs", async () => {
    const metre = createNativeQueueSteer(makePane({ sessionKey: "agent:metre:main" }), {
      scope: {},
    });
    expect(metre.view()).toBeNull();
    expect(metre.steer("q1")).toBe(false);

    const running = makeRunningPane();
    const legacy = createNativeQueueSteer(running.pane, { scope: { __laolaoQueueSteer: {} } });
    expect(legacy.view()).toBeNull();
    expect(legacy.steer("q1")).toBe(false);
    const send = running.composerSend("a");
    await legacy.interceptSend(send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(running.abort).not.toHaveBeenCalled();
  });

  it("立即追加 while running: interrupts the run, then sends that message next, once", async () => {
    vi.useFakeTimers();
    const run = makeRunningPane({ queue: [{ id: "old", text: "older", sendAttempts: 0 }] });
    const steer = vi.fn();
    run.state.steerQueuedChatMessage = steer;
    const native = createNativeQueueSteer(run.pane, { scope: {} });

    const done = native.interceptSend(run.composerSend("a", "follow up"));
    await vi.advanceTimersByTimeAsync(0);
    // Interrupting: the message is first in line and not drawn as a "结束后发送" row.
    expect(run.abort).toHaveBeenCalledWith({ preserveDraft: true });
    expect(run.state.chatQueue.map((item) => item.id)).toEqual(["a", "old"]);
    expect(native.view()?.hiddenQueueIds).toEqual(["a"]);
    expect(run.retry).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(200);
    await done;
    expect(run.calls).toEqual(["queue:a", "abort", "terminal", "send:a"]);
    expect(run.retry).toHaveBeenCalledExactlyOnceWith("a");
    // Never appended into the running turn, where it would wait for the next step.
    expect(steer).not.toHaveBeenCalled();
    expect(run.state.chatQueue.map((item) => item.id)).toEqual(["old"]);
    expect(native.view()?.hiddenQueueIds).toEqual([]);
  });

  it("never auto-appends to a different run that starts during composer submission", async () => {
    vi.useFakeTimers();
    const run = makeRunningPane();
    const steer = vi.fn(async () => ({ status: "accepted", runId: "run-2" }));
    run.state.steerQueuedChatMessage = steer;
    const native = createNativeQueueSteer(run.pane, { scope: {} });

    const done = native.interceptSend(async () => {
      run.state.chatRunId = "run-2";
      await run.composerSend("a")();
    });
    await vi.advanceTimersByTimeAsync(200);
    await done;

    expect(steer).not.toHaveBeenCalled();
    expect(run.abort).not.toHaveBeenCalled();
    expect(run.retry).not.toHaveBeenCalled();
    expect(run.state.chatRunId).toBe("run-2");
    expect(run.state.chatQueue.map((item) => item.id)).toEqual(["a"]);
  });

  it("立即追加 while running: sends the original row with its reserved send ID and attachments", async () => {
    vi.useFakeTimers();
    const run = makeRunningPane({ queue: [{ id: "old", text: "older", sendAttempts: 0 }] });
    const item = {
      id: "a",
      text: "follow up",
      sessionKey: "agent:main:main",
      sendAttempts: 0,
      sendRunId: "reserved-a",
      attachments: [{ id: "attachment-a", name: "example.txt" }],
    };
    let sent: unknown;
    run.retry.mockImplementation(async (id: string) => {
      sent = run.state.chatQueue.find((entry) => entry.id === id);
    });
    const native = createNativeQueueSteer(run.pane, { scope: {} });

    const done = native.interceptSend(async () => {
      run.state.chatQueue = [...run.state.chatQueue, item];
    });
    await vi.advanceTimersByTimeAsync(200);
    await done;
    expect(run.retry).toHaveBeenCalledExactlyOnceWith("a");
    expect(sent).toBe(item);
  });

  it("does not send twice when the terminal-event queue flush already took the message", async () => {
    vi.useFakeTimers();
    const run = makeRunningPane({ settleAfterMs: null });
    run.abort.mockImplementation(async () => {
      setTimeout(() => {
        // flushChatQueue on the aborted terminal event sends the queue front.
        run.state.chatQueue = run.state.chatQueue.map((item) =>
          item.id === "a" ? { ...item, sendState: "sending" } : item,
        );
        run.state.chatRunId = null;
        run.state.chatSending = true;
      }, 50);
    });
    const native = createNativeQueueSteer(run.pane, { scope: {} });
    const done = native.interceptSend(run.composerSend("a"));
    await vi.advanceTimersByTimeAsync(200);
    await done;
    expect(run.abort).toHaveBeenCalledTimes(1);
    expect(run.retry).not.toHaveBeenCalled();
  });

  it("rapid double send plus a queue-row click interrupts and sends only once", async () => {
    vi.useFakeTimers();
    const run = makeRunningPane();
    const native = createNativeQueueSteer(run.pane, { scope: {} });
    // The first send clears the draft, so the second press submits nothing new.
    const first = native.interceptSend(run.composerSend("a"));
    const second = native.interceptSend(run.composerSend(null));
    await vi.advanceTimersByTimeAsync(0);
    expect(native.steer("a")).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    await Promise.all([first, second]);
    expect(run.abort).toHaveBeenCalledTimes(1);
    expect(run.retry).toHaveBeenCalledExactlyOnceWith("a");
  });

  it("sends distinct new rows once each when two asynchronous composer callbacks overlap", async () => {
    vi.useFakeTimers();
    const run = makeRunningPane();
    const submit = () => {
      let finish: () => void = () => {};
      const done = native.interceptSend(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      );
      return { done, finish: () => finish() };
    };
    const native = createNativeQueueSteer(run.pane, { scope: {} });
    const first = submit();
    const second = submit();
    run.state.chatQueue = [
      { id: "a", text: "first", sendAttempts: 0 },
      { id: "b", text: "second", sendAttempts: 0 },
    ];
    first.finish();
    second.finish();
    await vi.advanceTimersByTimeAsync(500);
    await Promise.all([first.done, second.done]);
    expect(run.retry.mock.calls).toEqual([["a"], ["b"]]);
    expect(run.state.chatQueue).toEqual([]);
  });

  it("does not reclaim a failed row from an overlapping empty submission", async () => {
    vi.useFakeTimers();
    const run = makeRunningPane();
    run.retry.mockImplementation(async (id: string) => {
      run.state.chatQueue = run.state.chatQueue.map((item) =>
        item.id === id ? { ...item, sendState: "failed" } : item,
      );
      run.state.chatRunId = "run-1";
    });
    const native = createNativeQueueSteer(run.pane, { scope: {} });
    let finishEmpty: () => void = () => {};
    const first = native.interceptSend(run.composerSend("a"));
    // Its queue snapshot predates row "a"; it must not take "a" for its own.
    const empty = native.interceptSend(
      () =>
        new Promise<void>((resolve) => {
          finishEmpty = resolve;
        }),
    );
    await vi.advanceTimersByTimeAsync(200);
    await first;
    finishEmpty();
    await vi.advanceTimersByTimeAsync(200);
    await empty;
    expect(run.abort).toHaveBeenCalledTimes(1);
    expect(run.retry).toHaveBeenCalledExactlyOnceWith("a");
  });

  it("leaves both rows queued when overlapping submissions began on different runs", async () => {
    const run = makeRunningPane();
    let finishOld: () => void = () => {};
    let finishNew: () => void = () => {};
    const steer = vi.fn(async (_id: string) => ({ status: "accepted", runId: "run-2" }));
    run.state.steerQueuedChatMessage = steer;
    const native = createNativeQueueSteer(run.pane, { scope: {} });
    const first = native.interceptSend(
      () =>
        new Promise<void>((resolve) => {
          finishOld = resolve;
        }),
    );
    run.state.chatRunId = "run-2";
    const second = native.interceptSend(
      () =>
        new Promise<void>((resolve) => {
          finishNew = resolve;
        }),
    );
    // Both queue diff baselines were empty, so the newer callback cannot
    // prove which of these rows originated on its own run.
    run.state.chatQueue = [
      { id: "old", text: "old run follow up", sendAttempts: 0 },
      { id: "new", text: "new run follow up", sendAttempts: 0 },
    ];
    finishNew();
    await second;
    finishOld();
    await first;
    expect(steer).not.toHaveBeenCalled();
    expect(run.abort).not.toHaveBeenCalled();
    expect(run.retry).not.toHaveBeenCalled();
    expect(run.state.chatRunId).toBe("run-2");
    expect(run.state.chatQueue.map((item) => item.id)).toEqual(["old", "new"]);
  });

  it("结束后发 keeps queue semantics: no abort", async () => {
    vi.useFakeTimers();
    const run = makeRunningPane();
    const native = createNativeQueueSteer(run.pane, { scope: {} });
    native.view()?.onToggle();
    expect(native.view()?.mode).toBe("queue");
    const send = run.composerSend("later");
    await native.interceptSend(send);
    await vi.advanceTimersByTimeAsync(1000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(run.abort).not.toHaveBeenCalled();
    expect(run.retry).not.toHaveBeenCalled();
    expect(run.state.chatQueue.map((item) => item.id)).toEqual(["later"]);
  });

  it("an idle send just sends", async () => {
    const pane = makePane({});
    const abort = vi.fn(async () => {});
    pane.state.handleAbortChat = abort;
    const native = createNativeQueueSteer(pane, { scope: {} });
    const send = vi.fn(async () => {});
    await native.interceptSend(send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(abort).not.toHaveBeenCalled();
  });

  it("falls back to the queue with a toast when the run does not stop in time", async () => {
    vi.useFakeTimers();
    const toast = vi.fn();
    const run = makeRunningPane({ settleAfterMs: null });
    const native = createNativeQueueSteer(run.pane, {
      scope: { __laolaoToast: toast },
      settleTimeoutMs: 300,
    });
    const done = native.interceptSend(run.composerSend("a"));
    await vi.advanceTimersByTimeAsync(500);
    await done;
    expect(run.retry).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(INTERRUPT_TIMEOUT_NOTICE);
    expect(run.state.chatQueue.map((item) => item.id)).toEqual(["a"]);
    expect(native.view()?.hiddenQueueIds).toEqual([]);
  });

  it("does not interrupt or retry when disconnected", async () => {
    const run = makeRunningPane();
    run.state.connected = false;
    const steer = vi.fn();
    run.state.steerQueuedChatMessage = steer;
    const native = createNativeQueueSteer(run.pane, { scope: {} });
    await native.interceptSend(run.composerSend("a"));
    expect(steer).not.toHaveBeenCalled();
    expect(run.abort).not.toHaveBeenCalled();
    expect(run.retry).not.toHaveBeenCalled();
    expect(run.state.chatQueue).toEqual([{ id: "a", text: "a", sendAttempts: 0 }]);
  });

  it("the queue row button interrupts and sends that item, once", async () => {
    vi.useFakeTimers();
    const run = makeRunningPane({
      queue: [
        { id: "q0", text: "first", sendAttempts: 0 },
        { id: "q1", text: "x", sendAttempts: 0 },
      ],
    });
    const native = createNativeQueueSteer(run.pane, { scope: {} });
    expect(native.steer("q1")).toBe(true);
    expect(native.steer("q1")).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(run.state.chatQueue.map((item) => item.id)).toEqual(["q1", "q0"]);
    await vi.advanceTimersByTimeAsync(200);
    expect(run.calls).toEqual(["abort", "terminal", "send:q1"]);
    expect(run.state.chatQueue.map((item) => item.id)).toEqual(["q0"]);

    // Idle (or unknown item): the native action handles it.
    const idle = createNativeQueueSteer(makePane({ chatQueue: [{ id: "z", text: "z" }] }), {
      scope: {},
    });
    expect(idle.steer("z")).toBe(false);
    expect(native.steer("missing")).toBe(false);
  });

  it("a timed-out or failed interrupt releases the row: the same row can interrupt again", async () => {
    vi.useFakeTimers();
    const notify = vi.fn();
    const run = makeRunningPane({
      queue: [{ id: "q1", text: "queued", sendAttempts: 0 }],
      settleAfterMs: null,
    });
    const native = createNativeQueueSteer(run.pane, {
      scope: { __laolaoToast: notify },
      settleTimeoutMs: 200,
    });

    // Timeout: the run never stops, the item falls back to the queue.
    expect(native.steer("q1")).toBe(true);
    await vi.advanceTimersByTimeAsync(400);
    expect(notify).toHaveBeenCalledWith(INTERRUPT_TIMEOUT_NOTICE);
    expect(native.view()?.hiddenQueueIds).toEqual([]);
    expect(native.steer("q1")).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(run.abort).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(400);

    // Abort throws: the row is still usable afterwards.
    run.abort.mockRejectedValueOnce(new Error("gateway down"));
    expect(native.steer("q1")).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(run.abort).toHaveBeenCalledTimes(3);
    expect(native.steer("q1")).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(run.abort).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(400);
    expect(run.retry).not.toHaveBeenCalled();
  });

  it("abort or retry throwing: a toast, no rejection, the row shows again", async () => {
    vi.useFakeTimers();
    const notify = vi.fn();

    // Abort throws (queue-row path): no rejection escapes, the message stays queued.
    const stopFails = makeRunningPane({ queue: [{ id: "q1", text: "queued", sendAttempts: 0 }] });
    stopFails.abort.mockRejectedValueOnce(new Error("gateway down"));
    const first = createNativeQueueSteer(stopFails.pane, { scope: { __laolaoToast: notify } });
    expect(first.steer("q1")).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(notify).toHaveBeenCalledWith(INTERRUPT_FAILED_NOTICE);
    expect(first.view()?.hiddenQueueIds).toEqual([]);
    expect(stopFails.state.chatQueue.map((item) => item.id)).toEqual(["q1"]);
    expect(stopFails.retry).not.toHaveBeenCalled();

    // Send-next throws (still the explicit classic queue-row path).
    notify.mockClear();
    const sendFails = makeRunningPane({ queue: [{ id: "a", text: "a", sendAttempts: 0 }] });
    sendFails.retry.mockRejectedValueOnce(new Error("send failed"));
    const second = createNativeQueueSteer(sendFails.pane, { scope: { __laolaoToast: notify } });
    expect(second.steer("a")).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(sendFails.retry).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(INTERRUPT_FAILED_NOTICE);
    expect(second.view()?.hiddenQueueIds).toEqual([]);
    expect(sendFails.state.chatQueue.map((item) => item.id)).toEqual(["a"]);
  });

  it("dispose() stops an in-flight interrupt: nothing is sent after pane cleanup", async () => {
    vi.useFakeTimers();
    const notify = vi.fn();
    const run = makeRunningPane({
      queue: [{ id: "q1", text: "queued", sendAttempts: 0 }],
      settleAfterMs: 100,
    });
    const native = createNativeQueueSteer(run.pane, { scope: { __laolaoToast: notify } });
    expect(native.steer("q1")).toBe(true);
    await vi.advanceTimersByTimeAsync(50);
    expect(run.abort).toHaveBeenCalledTimes(1);

    native.dispose();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(run.calls).toEqual(["abort", "terminal"]);
    expect(run.retry).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(native.view()).toBeNull();
    expect(native.steer("q1")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("resolves the recovery bridge at call time", async () => {
    const scope: Record<string, unknown> = {};
    const bridge = lazyQueueRecoveryBridge(scope);
    expect(bridge.isDelivered?.({ id: "a" }, [])).toBe(false);
    expect(await bridge.pruneDelivered?.(document.createElement("div"))).toEqual([]);
    const prune = vi.fn(async () => ["a"]);
    scope["__laolaoQueueRecovery"] = { isDelivered: () => true, pruneDelivered: prune };
    expect(bridge.isDelivered?.({ id: "a" }, [])).toBe(true);
    expect(await bridge.pruneDelivered?.(document.createElement("div"))).toEqual(["a"]);
  });

  it("notifies through __laolaoToast, else the laolao:toast event", () => {
    const toast = vi.fn();
    notifyQueueSteer("a", { __laolaoToast: toast });
    expect(toast).toHaveBeenCalledWith("a");

    const target = new EventTarget();
    const heard = vi.fn();
    target.addEventListener("laolao:toast", (event) =>
      heard((event as CustomEvent<{ message: string }>).detail.message),
    );
    notifyQueueSteer("b", target);
    expect(heard).toHaveBeenCalledWith("b");
  });
});

describe("queue-steer scope and diagnostics", () => {
  it("reports legacy ownership and never calls the recovery/actions seam while it owns the page", () => {
    const prune = vi.fn(async () => ["q1"]);
    const run = makeRunningPane({ queue: [{ id: "q1", text: "pending", sendAttempts: 0 }] });
    const native = createNativeQueueSteer(run.pane, {
      scope: { __laolaoQueueSteer: {}, __laolaoQueueRecovery: { pruneDelivered: prune } },
    });
    expect(native.diagnostics()).toEqual({ ownership: "legacy", pendingInterrupts: 0 });
    native.tick();
    expect(native.steer("q1")).toBe(false);
    expect(prune).not.toHaveBeenCalled();
    expect(run.abort).not.toHaveBeenCalled();
    native.dispose();
    expect(native.diagnostics().ownership).toBe("disposed");
  });

  it("does not claim a new session's card after an asynchronous composer submission", async () => {
    const run = makeRunningPane();
    const native = createNativeQueueSteer(run.pane, { scope: {} });
    await native.interceptSend(async () => {
      run.state.sessionKey = "agent:project:other";
      run.state.chatQueue = [{ id: "q1", text: "new session", sendAttempts: 0 }];
    });
    expect(run.abort).not.toHaveBeenCalled();
    expect(run.retry).not.toHaveBeenCalled();
  });

  it("releases the old scope without hiding or retrying a reused ID after record replacement", async () => {
    vi.useFakeTimers();
    const toast = vi.fn();
    const run = makeRunningPane({
      queue: [{ id: "q1", text: "old record", sendAttempts: 0 }],
    });
    run.state.currentSessionId = "record-a";
    const native = createNativeQueueSteer(run.pane, { scope: { __laolaoToast: toast } });
    expect(native.steer("q1")).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(native.diagnostics().pendingInterrupts).toBe(1);
    expect(native.view()?.hiddenQueueIds).toEqual(["q1"]);

    run.state.currentSessionId = "record-b";
    run.state.chatQueue = [{ id: "q1", text: "new record", sendAttempts: 0 }];
    expect(native.view()?.hiddenQueueIds).toEqual([]);
    expect(native.diagnostics().pendingInterrupts).toBe(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(run.retry).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("never hides or sends a replacement row that reuses an ID in the same session", async () => {
    vi.useFakeTimers();
    const notify = vi.fn();
    const run = makeRunningPane({ queue: [{ id: "q1", text: "original", sendAttempts: 0 }] });
    const native = createNativeQueueSteer(run.pane, { scope: { __laolaoToast: notify } });
    expect(native.steer("q1")).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(native.view()?.hiddenQueueIds).toEqual(["q1"]);
    run.state.chatQueue = [{ id: "q1", text: "replacement", sendAttempts: 0 }];
    expect(native.view()?.hiddenQueueIds).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(run.retry).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(native.diagnostics().pendingInterrupts).toBe(0);
  });

  it.each(["submitting", "unconfirmed", "held", "delivery-unknown"])(
    "never aborts or resends a card with %s delivery status",
    async (sendState) => {
      const run = makeRunningPane({
        queue: [{ id: "q1", text: "pending", sendAttempts: 1, sendState }],
      });
      const native = createNativeQueueSteer(run.pane, { scope: {} });
      expect(native.steer("q1")).toBe(true);
      await Promise.resolve();
      expect(native.diagnostics().pendingInterrupts).toBe(0);
      expect(run.abort).not.toHaveBeenCalled();
      expect(run.retry).not.toHaveBeenCalled();
    },
  );
});
