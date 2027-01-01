/**
 * K6-15 plan: pure projection layer migrated from super-pinkie
 * `ui/injections/laolao-plan.js` (152 lines).
 *
 * The injection renders a per-pane "工作计划" card from the
 * `pinkie.plan.get` gateway method, marks each step with a status SVG,
 * collapses the card when all steps are done (unless the user opened it),
 * and refreshes on chat/tool gateway events. Only the pure projection,
 * signature and event predicate are migrated here; DOM/CSS stay with the
 * injection until the visual cutover.
 *
 * No DOM reads/writes, no CSS, no window globals.
 */

export const PLAN_DEFAULT_TITLE = "工作计划";
export const PLANS_DONE_SUFFIX = "项都完成了";
export const PLAN_STATUSES = ["completed", "in_progress", "pending"] as const;

export type PlanStatus = (typeof PLAN_STATUSES)[number];
/** What a row shows: a step still marked in progress after the work stopped is "paused". */
export type PlanRowStatus = PlanStatus | "paused";

export type PlanItem = {
  id?: string;
  text?: string;
  status?: string;
};

export type PlanData = {
  title?: string;
  items?: readonly PlanItem[] | null;
  explanation?: string;
  runId?: string;
  toolCallId?: string;
  updatedAt?: number;
};

export type PlanState = {
  folded: boolean;
  userFolded: boolean;
  painted: boolean;
  /** False once nothing is working through this list any more. */
  live?: boolean;
};

export type PlanCardView = {
  state: "done" | "running" | "paused";
  title: string;
  count: string;
  statuses: PlanRowStatus[];
  marks: string[];
  folded: boolean;
  done: number;
  total: number;
  note: string;
  noteHidden: boolean;
};

function normalizeStatus(status: string | undefined): PlanStatus {
  return PLAN_STATUSES.includes(status as PlanStatus) ? (status as PlanStatus) : "pending";
}

/**
 * Projects one plan payload into a render-ready card view. Returns null when
 * there are no items, matching the injection's `paint()` early exit.
 */
export function planCardView(plan: PlanData, viewState: PlanState): PlanCardView | null {
  const items = Array.isArray(plan.items) ? plan.items : [];
  const total = items.length;
  if (total === 0) {
    return null;
  }
  const done = items.filter((item) => item.status === "completed").length;
  const finished = done === total;
  const named = plan.title && plan.title !== PLAN_DEFAULT_TITLE ? plan.title : "";
  const title = finished
    ? `${named ? `${named} · ` : ""}${total} ${PLANS_DONE_SUFFIX}`
    : named || `这次要做的 ${total} 件事`;
  const folded = viewState.userFolded ? viewState.folded : finished;
  const live = viewState.live !== false;
  const statuses = items.map((item): PlanRowStatus => {
    const status = normalizeStatus(item.status);
    return status === "in_progress" && !live ? "paused" : status;
  });
  const progress = `${done} / ${total}`;
  return {
    state: finished ? "done" : live ? "running" : "paused",
    title,
    count: finished ? "" : live ? progress : `停在 ${progress}`,
    statuses,
    marks: statuses.map((status) => MARK_IDS[status]),
    folded,
    done,
    total,
    note: plan.explanation ?? "",
    noteHidden: !plan.explanation,
  };
}

const MARK_IDS: Record<PlanRowStatus, string> = {
  completed: "pk-plan__mark--completed",
  in_progress: "pk-plan__mark--in_progress",
  pending: "pk-plan__mark--pending",
  paused: "pk-plan__mark--paused",
};

/** Content signature used to avoid re-painting an unchanged plan card. */
export function planSignature(plan: PlanData): string {
  return JSON.stringify([plan.title ?? "", plan.items ?? [], plan.explanation ?? ""]);
}

type PlanGatewayEvent = {
  event?: string;
  state?: string;
  stream?: string;
  name?: string;
  toolName?: string;
  /** Gateway agent events carry the tool name here, not on the payload. */
  data?: { name?: unknown; toolName?: unknown } | null;
};

/** True for gateway events that should trigger a plan refresh. */
export function isPlanGatewayEvent(payload: PlanGatewayEvent): boolean {
  if (payload.event === "chat" && ["final", "error", "aborted"].includes(payload.state ?? "")) {
    return true;
  }
  if (payload.stream !== "tool") {
    return false;
  }
  const tool =
    payload.data?.name ?? payload.data?.toolName ?? payload.name ?? payload.toolName ?? "";
  return /plan_update/.test(String(tool));
}
