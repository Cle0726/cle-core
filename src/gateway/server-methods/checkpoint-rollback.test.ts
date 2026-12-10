/**
 * Contract tests for sessions.checkpoint.rollback-plan.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { validateSessionsCheckpointRollbackPlanParams } from "../../../packages/gateway-protocol/src/index.js";
import { buildTurnItemRollbackKey } from "../checkpoint-rollback.js";
import { listCoreGatewayMethodNames } from "../methods/core-descriptors.js";
import { coreGatewayHandlers } from "../server-methods.js";

const deps = vi.hoisted(() => ({
  loadSessionEntry: vi.fn(),
  listSessionCompactionCheckpoints: vi.fn(),
  resolveRequestedSessionAgentId: vi.fn(),
}));
vi.mock("../session-utils.js", () => ({
  loadSessionEntry: deps.loadSessionEntry,
}));
vi.mock("../session-compaction-checkpoints.js", () => ({
  listSessionCompactionCheckpoints: deps.listSessionCompactionCheckpoints,
}));
vi.mock("../session-create-service.js", () => ({
  resolveRequestedSessionAgentId: deps.resolveRequestedSessionAgentId,
}));

import { checkpointRollbackHandlers } from "./checkpoint-rollback.js";

const METHOD = "sessions.checkpoint.rollback-plan";
const items = [
  { turnId: "t1", itemId: "i1", createdAt: 1 },
  { turnId: "t1", itemId: "i2", createdAt: 2 },
  { turnId: "t2", itemId: "i3", createdAt: 3 },
];

async function invoke(params: unknown) {
  const respond = vi.fn();
  await checkpointRollbackHandlers[METHOD]({
    params,
    respond,
    context: { getRuntimeConfig: () => ({}) },
  } as never);
  return respond;
}

beforeEach(() => {
  deps.resolveRequestedSessionAgentId.mockReset().mockReturnValue({ ok: true, agentId: "main" });
  deps.loadSessionEntry.mockReset().mockReturnValue({ entry: {}, canonicalKey: "main" });
  deps.listSessionCompactionCheckpoints.mockReset().mockReturnValue([{ checkpointId: "c1" }]);
});

describe("sessions.checkpoint.rollback-plan contract", () => {
  it("is a registered core method", () => {
    expect(listCoreGatewayMethodNames()).toContain(METHOD);
    expect(Object.keys(coreGatewayHandlers)).toContain(METHOD);
  });

  it("validates params", () => {
    const ok = { key: "main", rollbackKey: "rb1:c1:t1:i1", items };
    expect(validateSessionsCheckpointRollbackPlanParams(ok)).toBe(true);
    expect(validateSessionsCheckpointRollbackPlanParams({ ...ok, extra: 1 })).toBe(false);
    expect(validateSessionsCheckpointRollbackPlanParams({ key: "main", items })).toBe(false);
    expect(
      validateSessionsCheckpointRollbackPlanParams({
        ...ok,
        items: [{ turnId: "t" }],
      }),
    ).toBe(false);
  });

  it("returns keep/drop split for a valid key", async () => {
    const rollbackKey = buildTurnItemRollbackKey({
      checkpointId: "c1",
      turnId: "t1",
      itemId: "i2",
    });
    const respond = await invoke({ key: "main", rollbackKey, items });
    expect(respond).toHaveBeenCalledWith(
      true,
      {
        key: "main",
        ok: true,
        checkpointId: "c1",
        keep: items.slice(0, 2),
        drop: items.slice(2),
      },
      undefined,
    );
  });

  it.each([
    ["garbage", "invalid-key"],
    [
      buildTurnItemRollbackKey({
        checkpointId: "zz",
        turnId: "t1",
        itemId: "i1",
      }),
      "missing-checkpoint",
    ],
    [
      buildTurnItemRollbackKey({
        checkpointId: "c1",
        turnId: "t9",
        itemId: "i9",
      }),
      "key-mismatch",
    ],
  ])("reports domain failure %s as ok:false/%s", async (rollbackKey, reason) => {
    const respond = await invoke({ key: "main", rollbackKey, items });
    expect(respond.mock.calls[0][0]).toBe(true);
    expect(respond.mock.calls[0][1]).toMatchObject({ ok: false, reason });
  });

  it("surfaces agent resolution errors", async () => {
    deps.resolveRequestedSessionAgentId.mockReturnValue({
      ok: false,
      error: { code: "INVALID_REQUEST" },
    });
    const respond = await invoke({
      key: "main",
      rollbackKey: "rb1:c1:t1:i1",
      items,
    });
    expect(respond.mock.calls[0][0]).toBe(false);
  });
});
