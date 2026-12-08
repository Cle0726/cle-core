/**
 * Checkpoint rollback key + plan tests.
 */
import { describe, expect, test } from "vitest";
import type { SessionCompactionCheckpoint } from "../config/sessions.js";
import {
  buildTurnItemRollbackKey,
  parseTurnItemRollbackKey,
  planCheckpointRollback,
  type RollbackTurnItem,
} from "./checkpoint-rollback.js";

function checkpoint(checkpointId: string): SessionCompactionCheckpoint {
  return {
    checkpointId,
    sessionKey: "agent:main:main",
    sessionId: "s1",
    createdAt: 1,
    reason: "manual",
    preCompaction: { sessionId: "s1", leafId: "a" },
    postCompaction: { sessionId: "s1", leafId: "b" },
  } as SessionCompactionCheckpoint;
}

const items: RollbackTurnItem[] = [
  { turnId: "t2", itemId: "i3", createdAt: 30 },
  { turnId: "t1", itemId: "i1", createdAt: 10 },
  { turnId: "t1", itemId: "i2", createdAt: 20 },
];

describe("turn item rollback key", () => {
  test("round-trips ids with special characters", () => {
    const key = { checkpointId: "cp:1/x", turnId: "t 1", itemId: "i#1" };
    expect(parseTurnItemRollbackKey(buildTurnItemRollbackKey(key))).toEqual(key);
  });

  test("rejects malformed keys", () => {
    expect(parseTurnItemRollbackKey(undefined)).toBeNull();
    expect(parseTurnItemRollbackKey("")).toBeNull();
    expect(parseTurnItemRollbackKey("rb2:a:b:c")).toBeNull();
    expect(parseTurnItemRollbackKey("rb1:a:b")).toBeNull();
    expect(parseTurnItemRollbackKey("rb1::b:c")).toBeNull();
    expect(parseTurnItemRollbackKey("rb1:%E0%A4%A:b:c")).toBeNull();
  });
});

describe("planCheckpointRollback", () => {
  const key = (turnId: string, itemId: string) =>
    buildTurnItemRollbackKey({ checkpointId: "cp1", turnId, itemId });

  test("keeps items up to the target and drops later ones", () => {
    const plan = planCheckpointRollback({
      checkpoints: [checkpoint("cp1")],
      rollbackKey: key("t1", "i2"),
      items,
    });
    expect(plan).toMatchObject({ ok: true, checkpointId: "cp1" });
    if (plan.ok) {
      expect(plan.keep.map((i) => i.itemId)).toEqual(["i1", "i2"]);
      expect(plan.drop.map((i) => i.itemId)).toEqual(["i3"]);
    }
  });

  test("keeps items sharing the target's createdAt", () => {
    const tied: RollbackTurnItem[] = [
      { turnId: "t1", itemId: "i1", createdAt: 10 },
      { turnId: "t1", itemId: "i2", createdAt: 20 },
      { turnId: "t1", itemId: "i3", createdAt: 20 },
      { turnId: "t2", itemId: "i4", createdAt: 30 },
    ];
    const plan = planCheckpointRollback({
      checkpoints: [checkpoint("cp1")],
      rollbackKey: key("t1", "i2"),
      items: tied,
    });
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.keep.map((i) => i.itemId)).toEqual(["i1", "i2", "i3"]);
      expect(plan.drop.map((i) => i.itemId)).toEqual(["i4"]);
    }
  });

  test("reports invalid key, missing checkpoint and unknown item", () => {
    const base = { checkpoints: [checkpoint("cp1")], items };
    expect(planCheckpointRollback({ ...base, rollbackKey: "nope" })).toEqual({
      ok: false,
      reason: "invalid-key",
    });
    expect(
      planCheckpointRollback({
        ...base,
        rollbackKey: buildTurnItemRollbackKey({ checkpointId: "zz", turnId: "t1", itemId: "i1" }),
      }),
    ).toEqual({ ok: false, reason: "missing-checkpoint" });
    expect(planCheckpointRollback({ ...base, rollbackKey: key("t9", "i9") })).toEqual({
      ok: false,
      reason: "key-mismatch",
    });
  });
});
