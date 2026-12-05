// Pure Pinkie "crew" sub-session status strip helper (K6-26, laolao-crew.js).
//
// Ported 1:1 from the injection's summarize() function: given a family of
// sibling sub-sessions (one per spawned child session, in any mode), decide
// which ones to show (capped, worst-first), how many are busy, and the
// chat-mode / Metre-mode status label. No DOM, no window globals, no
// gateway calls -- the caller supplies the family array and renders the
// result with its own real component.

export type CrewStatus = "running" | "waiting" | "done" | "error";

export interface CrewRow {
  key: string;
  status: CrewStatus;
  mode?: string;
  title?: string;
}

export interface CrewSummary {
  rows: CrewRow[];
  busy: number;
  total: number;
  hidden: number;
  label: string;
  waiting: number;
}

const STATUS_LABELS: Record<CrewStatus, string> = {
  running: "正在忙",
  waiting: "等你回复",
  done: "做完了",
  error: "出错了",
};

/** Shown-row cap: more than this would crowd the strip (ported constant). */
const MAX_SHOWN = 5;

const SORT_ORDER: Record<CrewStatus, number> = { waiting: 0, running: 1, error: 2, done: 3 };

/**
 * Summarizes a family of sibling sub-sessions into what the crew strip
 * should render: the rows to show (worst-first, capped at 5), counts, and
 * a status label in either chat-mode ("碧琪") or Metre-mode ("声部") wording.
 */
export function summarizeCrew(
  family: readonly CrewRow[] | null | undefined,
  metre = false,
): CrewSummary {
  const rows = (Array.isArray(family) ? family : []).filter((row): row is CrewRow =>
    Boolean(row && row.key && row.status in STATUS_LABELS),
  );
  const busyRows = rows.filter((row) => row.status === "running" || row.status === "waiting");
  const shown = rows
    .toSorted((a, b) => SORT_ORDER[a.status] - SORT_ORDER[b.status])
    .slice(0, MAX_SHOWN);
  const backCount = rows.length - busyRows.length;

  const label = !rows.length
    ? ""
    : metre
      ? busyRows.length
        ? backCount
          ? `${rows.length} 个声部 · ${backCount} 个已交回`
          : `${rows.length} 个声部在奏`
        : `${rows.length} 个声部都交回了`
      : busyRows.length
        ? backCount
          ? `碧琪分头在忙 · ${backCount}/${rows.length} 回来了`
          : `碧琪分成 ${rows.length} 路在忙`
        : `${rows.length} 路都回来啦`;

  return {
    rows: shown,
    busy: busyRows.length,
    total: rows.length,
    hidden: rows.length - shown.length,
    label,
    waiting: busyRows.filter((row) => row.status === "waiting").length,
  };
}
