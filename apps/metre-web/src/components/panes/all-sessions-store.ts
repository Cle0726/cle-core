// Pure projection: the independent "all sessions" board, separated out of
// the K8-4 score per METRE-BOARD-SPEC.md 四 ("全部会话" 卡的示例 ... 建议移出
// 总谱，留在侧栏胶囊") -- this board answers a different question (every
// session across every mode) from a different data source (the full
// `sessions.list`) than the score (one Metre parent's own voices), so it is
// kept as its own view model rather than folded into score-store.ts.
//
// Reuses the already-tested tree/filter primitives from
// `../../state/session-tree-store.ts` (PR-2 territory) instead of
// re-implementing parent/child grouping -- imported read-only, that file is
// not touched here. No DOM, no gateway access, no third-party brand names.
//
// METRE-BOARD-SPEC.md 三 3.3 / 六(2) flags "还有 N 个在跑" as a dead button:
// clicking it does nothing (no CSS consumes the class it sets, and the rows
// it claims to reveal are already sliced out of both the data layer and the
// list rendering). This module intentionally has no such affordance -- the
// `hiddenCount` below is informational only (for a "+N more" label with no
// click handler), never a toggle that implies more rows can be revealed.

import type { SessionRow } from "../../transport/rpc-types.js";
import {
  buildSessionTree,
  filterSessionTree,
  flattenSessionTree,
  type SessionFilter,
  type SessionTreeNode,
} from "../../state/session-tree-store.js";

/** Matches METRE-BOARD-SPEC.md 一's four-mark vocabulary, reused here for row status. */
export type AllSessionsMark = "done" | "run" | "fail" | "wait";

export interface AllSessionsRow {
  readonly key: string;
  readonly title: string;
  readonly depth: number;
  readonly mark: AllSessionsMark;
  readonly childCount: number;
}

export interface AllSessionsView {
  readonly rows: readonly AllSessionsRow[];
  readonly runningCount: number;
  readonly waitingCount: number;
  readonly hiddenCount: number;
}

const MAX_VISIBLE_ROWS = 12;

function titleOfSession(row: SessionRow): string {
  return row.label && row.label.length > 0 ? row.label : "新会话";
}

/**
 * A session row's mark. Unlike the score's `markOfVoice`, this has no
 * pending-question input (the all-sessions board does not read approval
 * records -- that stays `../approval/` territory) so `wait` here reflects
 * only what `SessionRow` itself can say.
 */
function markOfSession(row: SessionRow): AllSessionsMark {
  if (row.hasActiveRun === true) {
    return "run";
  }
  return "done";
}

function toRow(node: SessionTreeNode): AllSessionsRow {
  return {
    key: node.session.key,
    title: titleOfSession(node.session),
    depth: node.depth,
    mark: markOfSession(node.session),
    childCount: node.children.length,
  };
}

/**
 * Builds the all-sessions view: every session (any mode), tree-grouped by
 * parent/child, optionally filtered, capped at `MAX_VISIBLE_ROWS` with a
 * purely informational `hiddenCount` (see module header -- never wired to a
 * "show more" action, since the spec documents that affordance as dead).
 */
export function buildAllSessionsView(
  sessions: readonly SessionRow[],
  filter: SessionFilter = "all",
): AllSessionsView {
  // Normalize before filtering so the filter and the row mark see the same run state.
  const rowsWithRunState = sessions.map((row) =>
    !row?.hasActiveRun && Array.isArray(row?.activeRunIds) && row.activeRunIds.length > 0
      ? { ...row, hasActiveRun: true }
      : row,
  );
  const tree = filterSessionTree(buildSessionTree(rowsWithRunState), filter);
  const flat = flattenSessionTree(tree);
  const rows = flat.map(toRow);
  const visible = rows.slice(0, MAX_VISIBLE_ROWS);
  return {
    rows: visible,
    runningCount: rows.filter((row) => row.mark === "run").length,
    waitingCount: rows.filter((row) => row.mark === "wait").length,
    hiddenCount: Math.max(0, rows.length - visible.length),
  };
}
