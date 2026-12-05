/**
 * K8F-2: Metre "permissions, plan, usage" row — pure planning/formatting
 * functions.
 *
 * Ported from super-pinkie's laolao-metre-perm.js (Metre's fifth batch —
 * see build\quick-run\对比-主流-Metre-1124.md 第五批). The injection wired
 * nine sub-features (P1/P2/P4 approvals, N1 notify, I4 plan mode, R1/R3 detail
 * + plan progress, U2/U3 quota + spend, A2 auto-resume) through gateway RPCs,
 * a composer chip, and native approval-dialog DOM rewrites. This module
 * ports only the pure decision/formatting logic shared across those features
 * — the "放手程度" (how much leash) level mapping (P2), text clipping and
 * Chinese-alias lookups used to re-skin the native approval dialog (P1/P4),
 * time/token/money formatting (R1/U2/U3), plan-progress counting (I4/R3),
 * and quota ranking/tone (U2). It does not touch the DOM, call a gateway, own
 * a timer, or send a notification; a controller (wired separately, same
 * split as `checkpoint-helpers.ts` + `checkpoint-controller.ts`) is expected
 * to call these functions with live RPC results and use the results to paint
 * the composer chip, approval-card overlay, and popovers.
 *
 * Not yet connected to a live chat-pane host; see K6-next.md — 已接/纯函数未接
 * for this block is "完全没有": no existing cle-core module reads
 * `exec.approvals.get/set`, re-skins the native exec-approval dialog for a
 * mode, or tracks Metre plan-mode/quota/auto-resume state. The native
 * `openclaw-exec-approval` component this re-skins already exists (see
 * `ui/src/components/exec-approval.ts`); wiring the Metre-specific overlay
 * onto it is left to a follow-up controller.
 */

/* ---------- P2: 放手程度 (how much leash) levels ---------- */

export interface ApprovalLevel {
  id: "auto" | "ask" | "off";
  name: string;
  hint: string;
  security: "full" | "allowlist" | "deny";
  ask: "off" | "on-miss";
}

export const APPROVAL_LEVELS: readonly ApprovalLevel[] = Object.freeze([
  {
    id: "auto",
    name: "自动",
    hint: "命令直接跑（默认，和 Metre 一直以来一样）",
    security: "full",
    ask: "off",
  },
  {
    id: "ask",
    name: "问我",
    hint: "不在允许清单里的命令，先弹出来问你",
    security: "allowlist",
    ask: "on-miss",
  },
  {
    id: "off",
    name: "不跑命令",
    hint: "可以看、可以写方案，不跑任何命令",
    security: "deny",
    ask: "off",
  },
]);

export interface ApprovalsFileShape {
  agentsMetreSecurity?: string;
  agentsMetreAsk?: string;
  defaultSecurity?: string;
  defaultAsk?: string;
  /** Convenience for tests / direct resolution — overrides the above when set. */
  security?: string;
  ask?: string;
}

/**
 * Maps an `exec.approvals.get` snapshot's effective security/ask pair
 * (agents.metre, falling back to defaults) to one of the three named
 * levels, or `"custom"` when it matches none — mirrors the injection's
 * `levelOf`.
 */
export function approvalLevelOf(shape: ApprovalsFileShape): ApprovalLevel["id"] | "custom" {
  const security = shape.security ?? shape.agentsMetreSecurity ?? shape.defaultSecurity ?? "full";
  const ask = shape.ask ?? shape.agentsMetreAsk ?? shape.defaultAsk ?? "off";
  const match = APPROVAL_LEVELS.find((l) => l.security === security && l.ask === ask);
  return match ? match.id : "custom";
}

/* ---------- Text clipping (used by approval-card + popover rendering) ---------- */

/** Clips to `max` codepoints (not UTF-16 code units, so surrogate-pair
 *  characters count as one), collapsing whitespace first — mirrors the
 *  injection's `clip`. */
export function clip(text: string, max: number): string {
  const units = [
    ...String(text ?? "")
      .replace(/\s+/g, " ")
      .trim(),
  ];
  return units.length > max ? units.slice(0, max).join("") + "…" : units.join("");
}

/* ---------- Time / token / money formatting ---------- */

function two(n: number): string {
  return String(n).padStart(2, "0");
}

/** Mirrors the injection's `when`: a bare HH:MM for today, "M 月 D 日 HH:MM"
 *  for any other day. `now` is injected so the function stays pure and
 *  testable. */
export function formatWhen(ms: number, now: Date = new Date()): string {
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) {
    return "";
  }
  const time = two(d.getHours()) + ":" + two(d.getMinutes());
  return d.toDateString() === now.toDateString()
    ? time
    : d.getMonth() + 1 + " 月 " + d.getDate() + " 日 " + time;
}

/** Mirrors the injection's `tokens`: k/M-suffixed, one decimal place. */
export function formatTokens(n: number): string {
  if (!Number.isFinite(n)) {
    return "—";
  }
  if (n >= 1e6) {
    return (n / 1e6).toFixed(1) + "M";
  }
  if (n >= 1e3) {
    return (n / 1e3).toFixed(1) + "k";
  }
  return String(Math.round(n));
}

/** Mirrors the injection's `money`: 3 decimals under $0.10, else 2. */
export function formatMoney(n: number): string {
  if (!Number.isFinite(n)) {
    return "—";
  }
  return "$" + n.toFixed(n < 0.1 ? 3 : 2);
}

/* ---------- P1/P4: native approval-dialog Chinese aliasing ---------- */

const META_ZH: Record<string, Record<string, string>> = Object.freeze({
  key: { CWD: "工作目录", cwd: "工作目录", 已解析: "实际程序" },
  安全: { full: "不限", allowlist: "只跑允许清单里的", deny: "不跑命令" },
  询问策略: { off: "不问", "on-miss": "不在清单里就问", always: "每次都问" },
  代理: { metre: "Metre" },
});

/** Looks up the Chinese alias for a native approval-card detail row's key or
 *  value, given the row's own (already-rendered) key text. Returns "" when
 *  there is no alias — the caller then leaves the original text alone,
 *  mirroring the injection's `alias(e, a)` no-op-on-empty behavior. */
export function metaFieldAlias(rowKeyText: string, cellText: string): string {
  return META_ZH[rowKeyText]?.[cellText] ?? "";
}

const UNIT_ZH: Record<string, string> = Object.freeze({ s: "秒", m: "分钟", h: "小时" });

/** Parses the native approval dialog's expiry subtitle ("30s", "expires in
 *  5m", "expired") into its Chinese equivalent, or "" when the text isn't
 *  one of the recognized shapes — mirrors the injection's `subZh`. */
export function parseExpirySubtitle(text: string): string {
  const match = text.match(/^(?:expires in )?(\d+)([smh])(?: 后过期)?$/);
  if (match) {
    return `${match[1]} ${UNIT_ZH[match[2]]}后过期`;
  }
  return /^(?:expired|已过期)$/.test(text) ? "已过期" : "";
}

/* ---------- I4/R3: plan progress ---------- */

export interface PlanItem {
  status?: string;
  text?: string;
}

export interface PlanSummary {
  items?: PlanItem[];
}

export interface PlanCounts {
  total: number;
  done: number;
  now: string;
}

/** Mirrors the injection's `planCounts`: total/done item counts plus the
 *  in-progress item's text (empty when none is in progress). */
export function planCounts(plan: PlanSummary | null | undefined): PlanCounts {
  const items = Array.isArray(plan?.items) ? (plan!.items as PlanItem[]) : [];
  return {
    total: items.length,
    done: items.filter((i) => i.status === "completed").length,
    now: items.find((i) => i.status === "in_progress")?.text ?? "",
  };
}

/* ---------- U2: quota ranking + status tone ---------- */

export interface QuotaWindow {
  provider: string;
  label: string;
  remaining: number;
  resetAt: string | null;
}

/** Picks whichever of two candidate quota windows has less remaining
 *  percent — mirrors the injection's `usage.status` reduction that keeps
 *  the tightest window across all providers/windows. */
export function rankQuotaWindow(a: QuotaWindow | null, b: QuotaWindow | null): QuotaWindow | null {
  if (!a) {
    return b;
  }
  if (!b) {
    return a;
  }
  return b.remaining < a.remaining ? b : a;
}

/** Mirrors the injection's danger/warn thresholds (≤10% / ≤25%) used for
 *  both the composer chip dot and the quota line's tone. */
export function quotaStatusTone(remaining: number | null | undefined): "danger" | "warn" | "" {
  if (remaining == null) {
    return "";
  }
  if (remaining <= 10) {
    return "danger";
  }
  if (remaining <= 25) {
    return "warn";
  }
  return "";
}
