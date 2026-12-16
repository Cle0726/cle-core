/**
 * Pure text/number-formatting helpers and the stale-view transform for the
 * Metre control-board data layer, migrated from the legacy
 * laolao-metre-board-data.js injection: `esc()`, `clock()`, `clockSec()`,
 * `span()`, `tokens()`, `stripPendingCount()`, and `staleView()` -- the
 * disconnect transform that marks every "in progress" field as
 * "disconnected before ..." instead of looking like it is still running.
 *
 * Zero DOM, zero globals, zero RPC: no `window`/`document` access, no
 * gateway requests (`pinkie.metre.board`/`pinkie.metre.memory`), no
 * rendering of the nine board panels, no watchdog timers, no
 * pause/stop/resume button wiring, no message-box forms. All of that stays
 * in the injection.
 */

/** Escapes `&`, `<`, `>`, and `"` so a value is safe to drop into `innerHTML`. A falsy value becomes `""`. */
export function escapeHtml(value: unknown): string {
  const map: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
  return String(value ?? "").replace(/[&<>"]/g, (ch) => map[ch]);
}

function formatClock(at: number | string | Date | null | undefined, withSeconds: boolean): string {
  if (!at) {
    return "—";
  }
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) {
    return "—";
  }
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return withSeconds ? `${time}:${String(d.getSeconds()).padStart(2, "0")}` : time;
}

/** Local `HH:MM`, or `"—"` for a falsy or invalid timestamp. */
export function clockTime(at: number | string | Date | null | undefined): string {
  return formatClock(at, false);
}

/** Local `HH:MM:SS`, with the same missing-time placeholder as `clockTime()`. */
export function clockTimeWithSeconds(at: number | string | Date | null | undefined): string {
  return formatClock(at, true);
}

/**
 * A duration in milliseconds as `"N 秒"` (under a minute), `"M:SS"` (under
 * an hour), or `"H 小时 M 分"` (an hour or more). Returns `"—"` when `ms`
 * is not a positive number.
 */
export function formatDuration(ms: number): string {
  if (!(ms > 0)) {
    return "—";
  }
  const s = Math.round(ms / 1000);
  if (s < 60) {
    return `${s} 秒`;
  }
  const m = Math.floor(s / 60);
  return m < 60
    ? `${m}:${String(s % 60).padStart(2, "0")}`
    : `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
}

/**
 * A token count abbreviated to `"0"`, a bare integer under 1,000, a
 * one-decimal `"k"` under 10,000, a rounded integer `"k"` under 1,000,000,
 * or a one-decimal `"M"` above that. Returns `"0"` when `n` is not a
 * positive number.
 */
export function formatTokens(n: number): string {
  if (!(n > 0)) {
    return "0";
  }
  if (n >= 1e6) {
    return (n / 1e6).toFixed(1) + "M";
  }
  if (n >= 1e4) {
    return Math.round(n / 1e3) + "k";
  }
  if (n >= 1e3) {
    return (n / 1e3).toFixed(1) + "k";
  }
  return String(n);
}

/** Strips a trailing full-width `（N）` pending-count suffix from a status word, e.g. for the "此刻" line which must not repeat the count already shown on the card's own title. */
export function stripPendingCount(text: string | null | undefined): string {
  return String(text || "").replace(/（\d+）$/, "");
}

/** The minimal shape of one plan step this module reads/writes. */
export interface PlanItem {
  status?: string;
  [key: string]: unknown;
}

/** The minimal shape of one child-session row this module reads/writes. */
export interface BoardSession {
  status?: string;
  statusText?: string;
  state?: string;
  doing?: string;
  spans?: { kind?: string; [key: string]: unknown }[];
  [key: string]: unknown;
}

/** The minimal shape of the board view this module transforms. */
export interface BoardView {
  overview?: { parentRunning?: boolean; [key: string]: unknown };
  plan?: { items?: PlanItem[]; [key: string]: unknown };
  sessions?: BoardSession[];
  [key: string]: unknown;
}

/**
 * The disconnected-looking version of a board view: `overview.parentRunning`
 * is forced off, any plan step marked `"active"` becomes `"stale-active"`,
 * and any session marked `"running"` becomes `status: "unknown"` /
 * `statusText: "断线前在奏"` / `state: "wait"` with its `"run"` spans
 * turned into `"wait"` spans -- so nothing still looks like it is
 * currently happening while the connection is down.
 */
export function staleView(view: BoardView): BoardView {
  return {
    ...view,
    overview: { ...view.overview, parentRunning: false },
    plan: view.plan
      ? {
          ...view.plan,
          items: (view.plan.items || []).map((item) =>
            item.status === "active" ? Object.assign({}, item, { status: "stale-active" }) : item,
          ),
        }
      : view.plan,
    sessions: (view.sessions || []).map((s) =>
      s.status === "running"
        ? Object.assign({}, s, {
            status: "unknown",
            statusText: "断线前在奏",
            state: "wait",
            doing: "",
            spans: (s.spans || []).map((sp) =>
              sp.kind === "run" ? Object.assign({}, sp, { kind: "wait" }) : sp,
            ),
          })
        : s,
    ),
  };
}
