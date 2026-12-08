/**
 * Contract tests for queued-message.promote-to-steer.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { validateQueuedMessagePromoteToSteerParams } from "../../../packages/gateway-protocol/src/index.js";
import { FOLLOWUP_QUEUES } from "../../auto-reply/reply/queue/state.js";
import { listCoreGatewayMethodNames } from "../methods/core-descriptors.js";
import { coreGatewayHandlers } from "../server-methods.js";

const runner = vi.hoisted(() => ({
  resolveActiveEmbeddedRunSessionId: vi.fn(),
  queueEmbeddedAgentMessageWithOutcomeAsync: vi.fn(),
  formatEmbeddedAgentQueueFailureSummary: vi.fn(() => "rejected"),
}));
vi.mock("../../agents/embedded-agent-runner/runs.js", () => runner);

import { queuedMessageHandlers } from "./queued-message.js";

const METHOD = "queued-message.promote-to-steer";

function seedQueue(key: string, items: Array<{ prompt: string; messageId?: string }>) {
  FOLLOWUP_QUEUES.set(key, {
    items: items.map((i) => ({ ...i, enqueuedAt: 1 })),
  } as never);
}

async function invoke(params: unknown) {
  const respond = vi.fn();
  await queuedMessageHandlers[METHOD]({ params, respond } as never);
  return respond;
}

beforeEach(() => {
  FOLLOWUP_QUEUES.clear();
  runner.resolveActiveEmbeddedRunSessionId.mockReset();
  runner.queueEmbeddedAgentMessageWithOutcomeAsync.mockReset();
});

describe("queued-message.promote-to-steer contract", () => {
  it("is a registered core method with operator.write scope", () => {
    expect(listCoreGatewayMethodNames()).toContain(METHOD);
    expect(Object.keys(coreGatewayHandlers)).toContain(METHOD);
  });

  it("validates params", () => {
    expect(validateQueuedMessagePromoteToSteerParams({ sessionKey: "main", messageId: "m1" })).toBe(
      true,
    );
    expect(validateQueuedMessagePromoteToSteerParams({ sessionKey: "main", text: "hi" })).toBe(
      true,
    );
    expect(validateQueuedMessagePromoteToSteerParams({ messageId: "m1" })).toBe(false);
    expect(validateQueuedMessagePromoteToSteerParams({ sessionKey: "main", extra: 1 })).toBe(false);
  });

  it("rejects when neither messageId nor text is given", async () => {
    const respond = await invoke({ sessionKey: "main" });
    expect(respond.mock.calls[0][0]).toBe(false);
  });

  it("promotes by messageId and removes it from the queue", async () => {
    seedQueue("main", [
      { prompt: "a", messageId: "m1" },
      { prompt: "b", messageId: "m2" },
    ]);
    runner.resolveActiveEmbeddedRunSessionId.mockReturnValue("sid-1");
    runner.queueEmbeddedAgentMessageWithOutcomeAsync.mockResolvedValue({ queued: true });
    const respond = await invoke({ sessionKey: "main", messageId: "m2" });
    expect(runner.queueEmbeddedAgentMessageWithOutcomeAsync).toHaveBeenCalledWith("sid-1", "b", {
      steeringMode: "all",
      debounceMs: 0,
    });
    expect(respond).toHaveBeenCalledWith(true, {
      ok: true,
      promoted: true,
      sessionId: "sid-1",
      remaining: 1,
    });
    expect(FOLLOWUP_QUEUES.get("main")!.items.map((i) => i.prompt)).toEqual(["a"]);
  });

  it("promotes by exact text", async () => {
    seedQueue("main", [{ prompt: "hello" }]);
    runner.resolveActiveEmbeddedRunSessionId.mockReturnValue("sid-1");
    runner.queueEmbeddedAgentMessageWithOutcomeAsync.mockResolvedValue({ queued: true });
    const respond = await invoke({ sessionKey: "main", text: "hello" });
    expect(respond.mock.calls[0][1]).toMatchObject({ promoted: true, remaining: 0 });
  });

  it.each([
    ["no_queue", () => {}],
    ["not_queued", () => seedQueue("main", [{ prompt: "x", messageId: "other" }])],
  ])("reports %s without side effects", async (reason, setup) => {
    setup();
    const respond = await invoke({ sessionKey: "main", messageId: "m1" });
    expect(respond).toHaveBeenCalledWith(
      true,
      expect.objectContaining({ ok: false, unavailableReason: reason }),
    );
    expect(runner.queueEmbeddedAgentMessageWithOutcomeAsync).not.toHaveBeenCalled();
  });

  it("leaves the item queued when there is no active run", async () => {
    seedQueue("main", [{ prompt: "a", messageId: "m1" }]);
    runner.resolveActiveEmbeddedRunSessionId.mockReturnValue(undefined);
    const respond = await invoke({ sessionKey: "main", messageId: "m1" });
    expect(respond.mock.calls[0][1]).toMatchObject({ unavailableReason: "no_active_run" });
    expect(FOLLOWUP_QUEUES.get("main")!.items).toHaveLength(1);
  });

  it("restores the item at its original index when steering is rejected or throws", async () => {
    for (const impl of [
      () => Promise.resolve({ queued: false }),
      () => Promise.reject(new Error("boom")),
    ]) {
      seedQueue("main", [
        { prompt: "a", messageId: "m1" },
        { prompt: "b", messageId: "m2" },
        { prompt: "c", messageId: "m3" },
      ]);
      runner.resolveActiveEmbeddedRunSessionId.mockReturnValue("sid-1");
      runner.queueEmbeddedAgentMessageWithOutcomeAsync.mockImplementation(impl);
      const respond = await invoke({ sessionKey: "main", messageId: "m2" });
      expect(respond.mock.calls[0][1]).toMatchObject({
        ok: false,
        unavailableReason: "steer_rejected",
      });
      expect(FOLLOWUP_QUEUES.get("main")!.items.map((i) => i.prompt)).toEqual(["a", "b", "c"]);
    }
  });
});
