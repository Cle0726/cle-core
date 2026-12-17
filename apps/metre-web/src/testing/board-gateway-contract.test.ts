// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { AgentsBridge } from "../../../../src/gateway/agents-bridge/index.js";
import { createMetreBoardHandlers } from "../../../../src/gateway/server-methods/metre-board.js";
import { createThreadEventsSubsystem } from "../../../../src/gateway/thread-events-subsystem.js";
import "../components/ensemble/metre-board-controls.js";
import {
  BoardActionsController,
  type BoardActionsRpc,
} from "../controllers/board-actions-controller.js";

vi.mock("../../../../src/gateway/agents-bridge-runtime.js", () => ({
  getDefaultAgentsBridge: () => {
    throw new Error("unexpected live bridge");
  },
}));

afterEach(() => document.body.replaceChildren());

function setup() {
  const threads = createThreadEventsSubsystem();
  threads.registerThread({ threadId: "root" });
  threads.registerThread({ threadId: "local", parentThreadId: "root" });
  threads.registerThread({ threadId: "external", parentThreadId: "root" });
  threads.registerThread({ threadId: "outside" });
  threads.lifecycle.markRunning("local");
  threads.lifecycle.markRunning("outside");
  const stopSession = vi.fn(async () => undefined);
  const abortSession = vi.fn(async (_id: string) => true);
  const handlers = createMetreBoardHandlers(threads, {
    abortSession,
    bridge: {
      listSessions: () => [{ threadId: "external", status: "ready" }],
      stopSession,
    } as unknown as AgentsBridge,
  });
  const calls: string[] = [];
  const rpc: BoardActionsRpc = {
    async request<T>(method: string, params?: unknown): Promise<T> {
      calls.push(method);
      const handler = handlers[method];
      if (!handler) {
        throw new Error(method);
      }
      let reply: { ok: boolean; payload: unknown } | undefined;
      await handler({
        params,
        respond(ok: boolean, payload: unknown) {
          reply = { ok, payload };
        },
      } as never);
      if (!reply?.ok) {
        throw new Error(`gateway rejected ${method}`);
      }
      return reply.payload as T;
    },
  };
  async function mount() {
    const el = document.createElement("metre-board-controls");
    const controller = new BoardActionsController(rpc, "root");
    el.controller = controller;
    document.body.append(el);
    await el.updateComplete;
    const button = (id: string) =>
      el.renderRoot.querySelector<HTMLButtonElement>(`[data-contract-btn="board-${id}"]`)!;
    return {
      controller,
      async click(id: string, method: string, paused: boolean) {
        button(id).click();
        expect(calls.splice(0)).toEqual([`metre.board.${method}`]);
        await vi.waitFor(() => expect(controller.getSnapshot().busyAction).toBeNull());
        await el.updateComplete;
        expect(controller.getSnapshot().inlineError).toBeNull();
        expect(button("pause").getAttribute("aria-pressed")).toBe(String(paused));
      },
    };
  }
  const actions = () =>
    threads.events
      .replayAfter("root")
      .events.filter((event) => event.kind === "metre.board.control")
      .map((event) => (event.payload as { action: string }).action);
  return { mount, actions, stopSession, abortSession };
}

it("round-trips pause and resume through the event log and a fresh board's refresh button", async () => {
  const { mount, actions } = setup();
  const first = await mount();
  await first.click("pause", "pause", true);
  expect(actions()).toEqual(["pause"]);
  const second = await mount();
  await second.click("refresh", "snapshot", true);
  await second.click("resume", "resume", false);
  await first.click("refresh", "snapshot", false);
  expect(actions()).toEqual(["pause", "resume"]);
});

it("stops only active voices under the board and restores the stop summary on refresh", async () => {
  const { mount, actions, stopSession, abortSession } = setup();
  const board = await mount();
  await board.click("stop-all", "stopAll", true);
  expect(stopSession).toHaveBeenCalledExactlyOnceWith("external", {
    reason: "metre_board_stop_all",
  });
  expect(abortSession.mock.calls.map(([id]) => id)).toEqual(["local"]);
  expect(actions()).toEqual(["stopAll"]);
  const reopened = await mount();
  await reopened.click("refresh", "snapshot", true);
  const summary = reopened.controller.getSnapshot().lastStop;
  expect(summary?.stoppedThreadIds.toSorted()).toEqual(["external", "local"]);
  expect(summary?.failedThreadIds).toEqual([]);
});
