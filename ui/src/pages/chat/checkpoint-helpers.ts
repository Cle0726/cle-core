// K6-16 checkpoint pure helpers. Migrated from super-pinkie
// `ui/injections/laolao-checkpoint.js`. No DOM, no globals, no timers.

export const CHECKPOINT_LABEL = "回到这一轮之前";
export const CHECKPOINT_BUSY = "先停下再回退";

export const CHECKPOINT_ACTION: Readonly<Record<string, string>> = Object.freeze({
  modify: "改回原样",
  delete: "删掉（这几轮新建的）",
  recreate: "重新放回（这几轮删掉的）",
});

export const CHECKPOINT_REASON: Readonly<Record<string, string>> = Object.freeze({
  "too-large": "太大没存",
  exec: "命令行改的，事先没认出来",
  missing: "备份不见了",
  "skipped-dir": "在跳过的目录里",
  outside: "在项目文件夹外面",
});

export type CheckpointPlan = {
  turn?: number;
  restore?: { path: string; action?: string }[];
  conflicts?: { path: string; action?: string }[];
  unrecoverable?: { path: string; reason?: string }[];
  auditIncomplete?: number[];
  text?: string;
  running?: boolean;
};

/** External history row shape: the native metadata key is `__openclaw`. */
export type CheckpointHistoryItem = Record<string, unknown> & {
  id?: unknown;
  messageId?: unknown;
  timestamp?: unknown;
  role?: unknown;
};

export function actionLabel(action: string | undefined): string {
  return (action && CHECKPOINT_ACTION[action]) || CHECKPOINT_ACTION.modify;
}

export function reasonLabel(reason: string | undefined): string {
  return (reason && CHECKPOINT_REASON[reason]) || "还原不了";
}

/** A run is active if any of the three native run flags is set. */
export function isCheckpointRunActive(
  state:
    | {
        chatRunId?: unknown;
        chatSending?: unknown;
        chatStream?: unknown;
      }
    | null
    | undefined,
): boolean {
  return Boolean(state?.chatRunId || state?.chatSending || state?.chatStream);
}

/** Subagent/persona sessions are read-only for checkpoint restore. */
export function isCheckpointReadonlyKey(key: string): boolean {
  return /:subagent:/i.test(key) || /:persona[:-]/i.test(key);
}

const nativeMeta = (
  item: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null => {
  const value = item?.["__openclaw"];
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;
};

export function entryIdOf(item: Record<string, unknown> | null | undefined): string {
  const id = nativeMeta(item)?.id;
  return typeof id === "string" ? id : "";
}

/**
 * Match a DOM `msg:…` id to one history entry. Exact `msg:<id>` matches win;
 * otherwise role+timestamp prefix + unique suffix, with a last-of-batch
 * idempotency-key fallback. Ambiguous matches return null (never guess).
 */
export function historyItemForDomId(
  messageId: string | null | undefined,
  history: readonly CheckpointHistoryItem[] | null | undefined,
): CheckpointHistoryItem | null {
  const domId = String(messageId || "");
  if (!domId.startsWith("msg:") || !Array.isArray(history)) {
    return null;
  }
  const candidates = history.filter((item) => {
    const direct = [item?.id, item?.messageId].filter(
      (value): value is string => typeof value === "string" && Boolean(value),
    );
    if (direct.length) {
      return direct.some((value) => domId === `msg:${value}`);
    }
    if (typeof item?.timestamp !== "number") {
      return false;
    }
    const prefix = `msg:${item.role || "unknown"}:${item.timestamp}:`;
    return domId.startsWith(prefix) && /^\d+$/.test(domId.slice(prefix.length));
  });
  if (candidates.length === 1) {
    return candidates[0];
  }
  const send = nativeMeta(candidates[0])?.idempotencyKey;
  if (
    candidates.length > 1 &&
    typeof send === "string" &&
    send &&
    candidates.every((item) => nativeMeta(item)?.idempotencyKey === send)
  ) {
    return candidates[candidates.length - 1];
  }
  return null;
}

export type NormalizedCheckpointPlan = {
  turn: number;
  restore: { path: string; action?: string }[];
  conflicts: { path: string; action?: string }[];
  unrecoverable: { path: string; reason?: string }[];
  auditIncomplete: number[];
  text: string;
};

/** Normalize a preview result so the confirm box never crashes on partial data. */
export function normalizeCheckpointPlan(
  plan: CheckpointPlan | null | undefined,
): NormalizedCheckpointPlan {
  return {
    turn: typeof plan?.turn === "number" ? plan.turn : 0,
    restore: Array.isArray(plan?.restore) ? plan.restore : [],
    conflicts: Array.isArray(plan?.conflicts) ? plan.conflicts : [],
    unrecoverable: Array.isArray(plan?.unrecoverable) ? plan.unrecoverable : [],
    auditIncomplete: Array.isArray(plan?.auditIncomplete)
      ? plan.auditIncomplete.filter((value): value is number => typeof value === "number")
      : [],
    text: typeof plan?.text === "string" ? plan.text : "",
  };
}

export function restoreSuccessMessage(turn: number, restored: number): string {
  return `已回到第 ${turn} 轮之前，还原了 ${restored} 个文件`;
}

/**
 * Which assistant entry carries the per-turn button: for every listed turn,
 * the last assistant history entry (send order) whose id the turn owns.
 * Mirrors the legacy injection, which kept the last matching assistant bubble
 * per turn and skipped tool shells (native role "tool" rows are skipped here).
 * Returns entryId -> turn.
 */
export function checkpointTargets(
  turns: readonly unknown[] | null | undefined,
  history: readonly unknown[] | null | undefined,
): Map<string, number> {
  const byEntry = new Map<string, number>();
  for (const raw of Array.isArray(turns) ? turns : []) {
    const row = raw as { turn?: unknown; assistantEntryIds?: unknown } | null;
    if (typeof row?.turn !== "number" || !Array.isArray(row.assistantEntryIds)) {
      continue;
    }
    for (const id of row.assistantEntryIds) {
      if (typeof id === "string" && id) {
        byEntry.set(id, row.turn);
      }
    }
  }
  const lastByTurn = new Map<number, string>();
  for (const raw of Array.isArray(history) ? history : []) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const item = raw as Record<string, unknown>;
    if (item.role !== "assistant") {
      continue;
    }
    const id = entryIdOf(item);
    const turn = id ? byEntry.get(id) : undefined;
    if (turn !== undefined) {
      lastByTurn.set(turn, id);
    }
  }
  const targets = new Map<string, number>();
  for (const [turn, id] of lastByTurn) {
    targets.set(id, turn);
  }
  return targets;
}
