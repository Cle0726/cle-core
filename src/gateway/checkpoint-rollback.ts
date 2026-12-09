// Checkpoint rollback planning: turn item rollback keys + pure rollback plan.
// Pure logic only; exposed read-only via sessions.checkpoint.rollback-plan. Callers apply the plan.
import type { SessionCompactionCheckpoint } from "../config/sessions.js";

const ROLLBACK_KEY_PREFIX = "rb1";
const ROLLBACK_KEY_SEPARATOR = ":";

export type TurnItemRollbackKey = {
  checkpointId: string;
  turnId: string;
  itemId: string;
};

export type RollbackTurnItem = {
  turnId: string;
  itemId: string;
  createdAt: number;
};

export type CheckpointRollbackPlan =
  | {
      ok: true;
      checkpointId: string;
      keep: RollbackTurnItem[];
      drop: RollbackTurnItem[];
    }
  | { ok: false; reason: "missing-checkpoint" | "invalid-key" | "key-mismatch" };

function encodePart(value: string): string {
  return encodeURIComponent(value);
}

export function buildTurnItemRollbackKey(key: TurnItemRollbackKey): string {
  return [
    ROLLBACK_KEY_PREFIX,
    encodePart(key.checkpointId),
    encodePart(key.turnId),
    encodePart(key.itemId),
  ].join(ROLLBACK_KEY_SEPARATOR);
}

export function parseTurnItemRollbackKey(raw: unknown): TurnItemRollbackKey | null {
  if (typeof raw !== "string") {
    return null;
  }
  const parts = raw.split(ROLLBACK_KEY_SEPARATOR);
  if (parts.length !== 4 || parts[0] !== ROLLBACK_KEY_PREFIX) {
    return null;
  }
  try {
    const [checkpointId, turnId, itemId] = parts.slice(1).map((p) => decodeURIComponent(p));
    if (!checkpointId || !turnId || !itemId) {
      return null;
    }
    return { checkpointId, turnId, itemId };
  } catch {
    return null;
  }
}

/**
 * Items created at or before the rollback target's createdAt stay (items sharing the
 * target's timestamp are kept); strictly later items are dropped.
 * The target is the item named by the rollback key, which must belong to the checkpoint.
 * Callers MUST pass only the items within that checkpoint's range; items outside it
 * are not filtered here and would be classified purely by timestamp.
 */
export function planCheckpointRollback(params: {
  checkpoints: readonly SessionCompactionCheckpoint[];
  rollbackKey: string;
  items: readonly RollbackTurnItem[];
}): CheckpointRollbackPlan {
  const parsed = parseTurnItemRollbackKey(params.rollbackKey);
  if (!parsed) {
    return { ok: false, reason: "invalid-key" };
  }
  const checkpoint = params.checkpoints.find((c) => c.checkpointId === parsed.checkpointId);
  if (!checkpoint) {
    return { ok: false, reason: "missing-checkpoint" };
  }
  const target = params.items.find(
    (item) => item.turnId === parsed.turnId && item.itemId === parsed.itemId,
  );
  if (!target) {
    return { ok: false, reason: "key-mismatch" };
  }
  const sorted = [...params.items].toSorted((a, b) => a.createdAt - b.createdAt);
  return {
    ok: true,
    checkpointId: checkpoint.checkpointId,
    keep: sorted.filter((item) => item.createdAt <= target.createdAt),
    drop: sorted.filter((item) => item.createdAt > target.createdAt),
  };
}
