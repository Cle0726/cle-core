import { describe, expect, it, vi } from "vitest";
import { projectMetreBoardFromEvents } from "../../../../src/gateway/metre-board-projection.js";
import { createAgentsBridgeHandlers } from "../../../../src/gateway/server-methods/agents-bridge.js";
vi.mock("../../../../src/gateway/agents-bridge-runtime.js", () => ({ getDefaultAgentsBridge: vi.fn() }));
vi.mock("../../../../src/gateway/thread-events-subsystem.js", () => ({ getDefaultThreadEventsSubsystem: vi.fn() }));
vi.mock("../../../../src/gateway/server-methods/metre-board.js", () => ({ isBoardDispatchPaused: vi.fn() }));
import {
  BOARD_BLANK_SEND_ERROR,
  BOARD_LOCKED_ERROR,
  BOARD_OFFLINE_ERROR,
  BoardActionsController,
  type BoardActionsRpc,
  type BoardControlResult,
} from "./board-actions-controller";

function makeControlResult(overrides: Partial<BoardControlResult["control"]> = {}): BoardControlResult {
  return {
    changed: true,
    control: {
      paused: false,
      pausedAt: null,
      lastStop: null,
      ...overrides,
    },
  };
}

function makeRpc(impl?: (method: string, params?: unknown) => Promise<unknown>): {
  rpc: BoardActionsRpc;
  calls: Array<{ method: string; params: unknown }>;
} {
  const calls: Array<{ method: string; params: unknown }> = [];
  const rpc: BoardActionsRpc = {
    request: async (method: string, params?: unknown) => {
      calls.push({ method, params });
      if (impl) {
        return (await impl(method, params)) as never;
      }
      return undefined as never;
    },
  };
  return { rpc, calls };
}

describe("BoardActionsController header actions", () => {
  it("pause() calls metre.board.pause with parentThreadId and updates paused state", async () => {
    const { rpc, calls } = makeRpc(async () => makeControlResult({ paused: true, pausedAt: 42 }));
    const controller = new BoardActionsController(rpc, "thread-1");

    await controller.pause();

    expect(calls).toEqual([{ method: "metre.board.pause", params: { parentThreadId: "thread-1" } }]);
    const snapshot = controller.getSnapshot();
    expect(snapshot.paused).toBe(true);
    expect(snapshot.pausedAt).toBe(42);
    expect(snapshot.busyAction).toBeNull();
    expect(snapshot.inlineError).toBeNull();
  });

  it("stopAll() calls metre.board.stopAll and records lastStop", async () => {
    const lastStop = { at: 100, stoppedThreadIds: ["a", "b"], failedThreadIds: [] };
    const { rpc, calls } = makeRpc(async () => makeControlResult({ paused: true, lastStop }));
    const controller = new BoardActionsController(rpc, "thread-1");

    await controller.stopAll();

    expect(calls).toEqual([{ method: "metre.board.stopAll", params: { parentThreadId: "thread-1" } }]);
    const snapshot = controller.getSnapshot();
    expect(snapshot.paused).toBe(true);
    expect(snapshot.lastStop).toEqual(lastStop);
  });

  it("resume() calls metre.board.resume and clears paused state", async () => {
    const { rpc, calls } = makeRpc(async () => makeControlResult({ paused: false }));
    const controller = new BoardActionsController(rpc, "thread-1");

    await controller.resume();

    expect(calls).toEqual([{ method: "metre.board.resume", params: { parentThreadId: "thread-1" } }]);
    expect(controller.getSnapshot().paused).toBe(false);
  });

  it("accepts a projected snapshot without control and clears stale pause state", async () => {
    const snapshot = projectMetreBoardFromEvents({ events: [], now: 100 });
    const { rpc } = makeRpc(async (method) =>
      method === "metre.board.snapshot" ? snapshot : makeControlResult({ paused: true, pausedAt: 42 }),
    );
    const controller = new BoardActionsController(rpc, "thread-1");
    await controller.refresh();
    expect(controller.getSnapshot().inlineError).toBeNull();
    await controller.pause();
    expect(controller.getSnapshot().paused).toBe(true);
    await controller.refresh();
    expect(controller.getSnapshot()).toMatchObject({
      paused: false, pausedAt: null, lastStop: null, inlineError: null, busyAction: null,
    });
  });

  it("does not treat a malformed snapshot or a missing write result as an idle board", async () => {
    const { rpc } = makeRpc(async () => ({}));
    const controller = new BoardActionsController(rpc, "thread-1");
    await controller.refresh();
    expect(controller.getSnapshot().inlineError).toBeTruthy();
    await controller.pause();
    expect(controller.getSnapshot().inlineError).toBeTruthy();
  });

  it("refresh() calls metre.board.snapshot", async () => {
    const { rpc, calls } = makeRpc(async () => makeControlResult());
    const controller = new BoardActionsController(rpc, "thread-1");

    await controller.refresh();

    expect(calls).toEqual([{ method: "metre.board.snapshot", params: { parentThreadId: "thread-1" } }]);
  });

  it("surfaces changed: false results idempotently without throwing", async () => {
    const { rpc } = makeRpc(async () => makeControlResult({ paused: true }));
    const controller = new BoardActionsController(rpc, "thread-1");

    await controller.pause();
    const first = controller.getSnapshot();
    await controller.pause();
    const second = controller.getSnapshot();

    expect(first.paused).toBe(true);
    expect(second.paused).toBe(true);
    expect(second.inlineError).toBeNull();
  });
});

describe("BoardActionsController voice routing", () => {
  it("stopVoice routes built-in voices to chat.abort with sessionKey", async () => {
    const { rpc, calls } = makeRpc(async () => undefined);
    const controller = new BoardActionsController(rpc, "thread-1");

    await controller.stopVoice({ threadId: "voice-a", external: false });

    expect(calls).toEqual([{ method: "chat.abort", params: { sessionKey: "voice-a" } }]);
  });

  it("stopVoice routes external voices to agents.bridge.stop and never chat.abort", async () => {
    const { rpc, calls } = makeRpc(async () => undefined);
    const controller = new BoardActionsController(rpc, "thread-1");

    await controller.stopVoice({ threadId: "voice-b", external: true });

    expect(calls).toEqual([{ method: "agents.bridge.stop", params: { threadId: "voice-b" } }]);
    expect(calls.some((c) => c.method === "chat.abort")).toBe(false);
  });

  it("sendToVoice routes built-in voices to chat.send with sessionKey/message/idempotencyKey", async () => {
    const { rpc, calls } = makeRpc(async () => undefined);
    const controller = new BoardActionsController(rpc, "thread-1");

    await controller.sendToVoice({ threadId: "voice-a", external: false }, "hello");

    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe("chat.send");
    const params = calls[0]!.params as { sessionKey: string; message: string; idempotencyKey: string };
    expect(params.sessionKey).toBe("voice-a");
    expect(params.message).toBe("hello");
    expect(typeof params.idempotencyKey).toBe("string");
    expect(params.idempotencyKey.length).toBeGreaterThan(0);
  });

  it("sends external voice messages through the real bridge RPC contract", async () => {
    const sendTurn = vi.fn(async (_params: { threadId: string; turnId: string; input: unknown }) => ({ accepted: true }));
    const handler = createAgentsBridgeHandlers({ sendTurn } as never)["agents.bridge.sendTurn"]!;
    const { rpc } = makeRpc(async (method, params) => {
      expect(method).toBe("agents.bridge.sendTurn");
      let failure: unknown;
      await handler({ params, respond: (ok: boolean, _payload: unknown, error: unknown) => {
        if (!ok) { failure = error; }
      } } as never);
      if (failure) { throw failure; }
    });
    const controller = new BoardActionsController(rpc, "thread-1");

    await controller.sendToVoice({ threadId: "voice-b", external: true }, "hi there");
    await controller.sendToVoice({ threadId: "voice-b", external: true }, "second");

    expect(controller.getSnapshot().inlineError).toBeNull();
    expect(sendTurn).toHaveBeenCalledTimes(2);
    expect(sendTurn).toHaveBeenNthCalledWith(1, { threadId: "voice-b", input: "hi there", turnId: expect.any(String) });
    expect(sendTurn).toHaveBeenNthCalledWith(2, { threadId: "voice-b", input: "second", turnId: expect.any(String) });
    const firstId = sendTurn.mock.calls[0]![0].turnId;
    const secondId = sendTurn.mock.calls[1]![0].turnId;
    expect(firstId).toBeTruthy();
    expect(firstId).not.toBe(secondId);
  });

  it("sendToVoice rejects empty text with 0 RPC calls", async () => {
    const { rpc, calls } = makeRpc(async () => undefined);
    const controller = new BoardActionsController(rpc, "thread-1");

    await controller.sendToVoice({ threadId: "voice-a", external: false }, "");

    expect(calls).toHaveLength(0);
    expect(controller.getSnapshot().inlineError).toBe(BOARD_BLANK_SEND_ERROR);
  });

  it("sendToVoice rejects whitespace-only text with 0 RPC calls", async () => {
    const { rpc, calls } = makeRpc(async () => undefined);
    const controller = new BoardActionsController(rpc, "thread-1");

    await controller.sendToVoice({ threadId: "voice-a", external: false }, "   \n\t ");

    expect(calls).toHaveLength(0);
    expect(controller.getSnapshot().inlineError).toBe(BOARD_BLANK_SEND_ERROR);
  });
});

describe("BoardActionsController guards", () => {
  it("blocks all actions when disconnected, with 0 RPC calls", async () => {
    const { rpc, calls } = makeRpc(async () => makeControlResult());
    const controller = new BoardActionsController(rpc, "thread-1");
    controller.setConnected(false);

    await controller.pause();
    await controller.stopAll();
    await controller.resume();
    await controller.refresh();
    await controller.stopVoice({ threadId: "voice-a", external: false });
    await controller.sendToVoice({ threadId: "voice-a", external: false }, "hi");

    expect(calls).toHaveLength(0);
    expect(controller.getSnapshot().inlineError).toBe(BOARD_OFFLINE_ERROR);
  });

  it("blocks all actions when locked, with 0 RPC calls", async () => {
    const { rpc, calls } = makeRpc(async () => makeControlResult());
    const controller = new BoardActionsController(rpc, "thread-1");
    controller.setLocked(true);

    await controller.pause();
    await controller.stopVoice({ threadId: "voice-a", external: true });

    expect(calls).toHaveLength(0);
    expect(controller.getSnapshot().inlineError).toBe(BOARD_LOCKED_ERROR);
  });

  it("clearError() resets inlineError to null", async () => {
    const { rpc } = makeRpc(async () => makeControlResult());
    const controller = new BoardActionsController(rpc, "thread-1");
    controller.setConnected(false);
    await controller.pause();
    expect(controller.getSnapshot().inlineError).toBe(BOARD_OFFLINE_ERROR);

    controller.clearError();

    expect(controller.getSnapshot().inlineError).toBeNull();
  });

  it("re-enabling connected/locked allows subsequent RPC calls again", async () => {
    const { rpc, calls } = makeRpc(async () => makeControlResult({ paused: true }));
    const controller = new BoardActionsController(rpc, "thread-1");
    controller.setConnected(false);

    await controller.pause();
    expect(calls).toHaveLength(0);

    controller.setConnected(true);
    await controller.pause();

    expect(calls).toHaveLength(1);
    expect(controller.getSnapshot().paused).toBe(true);
  });
});

describe("BoardActionsController error surfacing", () => {
  it("surfaces RPC rejection message in inlineError and clears busyAction", async () => {
    const { rpc } = makeRpc(async () => {
      throw new Error("网关超时");
    });
    const controller = new BoardActionsController(rpc, "thread-1");

    await controller.pause();

    const snapshot = controller.getSnapshot();
    expect(snapshot.inlineError).toBe("网关超时");
    expect(snapshot.busyAction).toBeNull();
  });

  it("surfaces voice RPC failures without swallowing them", async () => {
    const { rpc } = makeRpc(async () => {
      throw new Error("连接已断开");
    });
    const controller = new BoardActionsController(rpc, "thread-1");

    await controller.sendToVoice({ threadId: "voice-a", external: true }, "hello");

    expect(controller.getSnapshot().inlineError).toBe("连接已断开");
  });

  it("notifies subscribers on each state change", async () => {
    const { rpc } = makeRpc(async () => makeControlResult({ paused: true }));
    const controller = new BoardActionsController(rpc, "thread-1");
    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);

    await controller.pause();

    expect(listener).toHaveBeenCalled();
    unsubscribe();
  });
});

it.each([true, false])("deduplicates only identical in-flight voice sends (external=%s)", async (external) => {
  const { rpc, calls } = makeRpc();
  const controller = new BoardActionsController(rpc, "parent");
  const target = { threadId: "voice", external };
  const pending = controller.sendToVoice(target, "hello");
  const duplicate = controller.sendToVoice({ ...target }, "hello");
  const other = controller.sendToVoice({ ...target, threadId: "other" }, "hello");
  const edited = controller.sendToVoice(target, "edited");
  const stop = controller.stopVoice(target);
  expect(calls).toHaveLength(4);
  await Promise.all([pending, duplicate, other, edited, stop]);

  await controller.sendToVoice(target, "hello");
  expect(calls).toHaveLength(5);
});
