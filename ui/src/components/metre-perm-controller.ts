// Thin controller: wires the merged pure Metre lock/perm helpers into the
// native exec-approval host. No DOM, no timers, no RPC; callers own those.
import {
  classifyUnlockResponse,
  dialogState,
  formatWait,
  type DialogState,
  type DialogStateInput,
  type UnlockOutcome,
  type UnlockResponse,
} from "../lib/metre-lock/index.ts";
import {
  APPROVAL_LEVELS,
  approvalLevelOf,
  formatWhen,
  metaFieldAlias,
  parseExpirySubtitle,
  type ApprovalLevel,
  type ApprovalsFileShape,
} from "../lib/metre-perm/index.ts";

/** The legacy injections only re-skinned the zh-CN UI. */
export function isMetreZhLocale(locale: string): boolean {
  return locale === "zh-CN";
}

/**
 * Expiry subtitle for the approval dialog. `raw` is the text the native
 * component already built (e.g. "5m 后过期"); under zh-CN it is rewritten to
 * the legacy injection's wording ("5 分钟后过期"). Unrecognized text and other
 * locales are returned unchanged.
 */
export function localizeExpirySubtitle(raw: string, locale: string): string {
  if (!isMetreZhLocale(locale)) {
    return raw;
  }
  return parseExpirySubtitle(raw) || raw;
}

/** Detail-row label under zh-CN ("CWD" -> "工作目录"); unchanged otherwise. */
export function localizeMetaLabel(label: string, locale: string): string {
  if (!isMetreZhLocale(locale)) {
    return label;
  }
  return metaFieldAlias("key", label) || label;
}

/** Detail-row value under zh-CN, keyed by the row's rendered label text. */
export function localizeMetaValue(rowLabel: string, value: string, locale: string): string {
  if (!isMetreZhLocale(locale)) {
    return value;
  }
  return metaFieldAlias(rowLabel, value) || value;
}

/** Which of the three Metre approval levels the file currently matches. */
export function currentApprovalLevel(shape: ApprovalsFileShape): ApprovalLevel | null {
  const id = approvalLevelOf(shape);
  return APPROVAL_LEVELS.find((level) => level.id === id) ?? null;
}

/** Time label for approval rows (HH:MM today, "M 月 D 日 HH:MM" otherwise). */
export function approvalWhen(ms: number, now?: Date): string {
  return formatWhen(ms, now);
}

/** Unlock-dialog view derived from the lock state; the caller owns the tick timer. */
export function unlockDialogView(input: DialogStateInput): DialogState {
  return dialogState(input);
}

/** What to do after an unlock RPC response, plus the countdown text if cooling down. */
export function resolveUnlock(
  res: UnlockResponse | null | undefined,
  now: number,
): { outcome: UnlockOutcome; waitText: string } {
  const outcome = classifyUnlockResponse(res, now);
  return {
    outcome,
    waitText: outcome.kind === "cooldown" ? formatWait(outcome.lockedUntil - now) : "",
  };
}
