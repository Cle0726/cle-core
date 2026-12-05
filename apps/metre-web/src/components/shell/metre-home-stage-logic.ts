/**
 * Pure, Lit-free helpers for the home-stage shell component
 * (`apps/metre-web/src/components/shell/metre-home-stage.ts`): the
 * empty-state pixel "M" mark, a black-cat status strip, and the bottom
 * concert-hall stage backdrop (K8-3 §5.3 scenario `mw-home-recap`).
 *
 * The status strip uses the same status vocabulary as the legacy pixel-cat
 * companion (`ui/src/lib/metre-cat`'s `stateFor()`) so a later PR can wire
 * the real decision straight into `catStatus` without relabeling anything.
 * `apps/metre-web` has no workspace dependency on the `ui` package yet, so
 * this module keeps its own copy of the label text instead of importing it.
 */

export interface HomeStageModel {
  readonly catStatus: string;
  readonly guideText: string;
}

export type CatStatus =
  | "idle"
  | "sleep"
  | "think"
  | "read"
  | "search"
  | "write"
  | "exec"
  | "image"
  | "dispatch"
  | "waiting"
  | "review"
  | "ask"
  | "done"
  | "error"
  | "stopped"
  | "create";

const LABELS: Readonly<Record<CatStatus, string>> = {
  idle: "闲着",
  sleep: "睡了",
  think: "想着",
  read: "在看",
  search: "在找",
  write: "在写",
  exec: "在跑",
  image: "在画",
  dispatch: "派活",
  waiting: "等你",
  review: "在审",
  ask: "问你",
  done: "做完了",
  error: "出错了",
  stopped: "停了",
  create: "新建",
};

/** Fallback label for a status outside the known vocabulary. */
const FALLBACK_LABEL = LABELS.idle;

/** The Chinese status-strip label for a cat status; an unknown status reads as idle. */
export function catStatusLabel(status: string): string {
  return (LABELS as Record<string, string>)[status] ?? FALLBACK_LABEL;
}

/** The bottom concert-hall stage must keep at least this much net height, in CSS pixels. */
export const STAGE_MIN_HEIGHT_PX = 180;

/** The month-recap bar above the stage must overlap it by exactly this many pixels: none. */
export const STAGE_RECAP_OVERLAP_PX = 0;
