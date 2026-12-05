/**
 * Pure decision logic for the Metre developer-password lock dialog,
 * migrated from the legacy laolao-metre-lock.js injection's countdown
 * formatter and the two pieces of state it keeps re-deriving: what the
 * unlock dialog should show (disabled inputs / error text / whether a
 * cooldown countdown needs a refresh tick) and how to classify the
 * gateway's response to an unlock attempt.
 *
 * Zero DOM, zero globals, zero timers: no `document`/`window` access, no
 * gateway RPC, no `setInterval`/`setTimeout`. The dialog/backdrop/curtain
 * elements, the RPC calls (`pinkie.guard.metreStatus` /
 * `pinkie.guard.metreLock` / `pinkie.guard.metreUnlock`), the 1s countdown
 * timer, and all `pinkie:*`/`laolao:*` event wiring stay in the injection
 * -- see this module's index.ts barrel for the legacy global name -> new
 * API mapping used in the migration report.
 *
 * Note: the injection's `zh()` error-sanitizer helper is intentionally
 * NOT migrated here. Its own comment records that the exact same rule is
 * duplicated in `laolao-metre-perm.js` and `laolao-metre-allow.js` with
 * "改规则三处一起改" (change all three together) -- moving only the
 * metre-lock copy now would desync it from the other two, which are not
 * part of this migration. That consolidation is left for when (if) those
 * two injections are migrated.
 */

/** Formats a millisecond duration as a Chinese "N 小时 N 分 N 秒" countdown string, dropping leading zero units. Non-positive or invalid input floors to "1 秒". */
export function formatWait(ms: number): string {
  const totalSec = Math.max(1, Math.ceil(Number(ms || 0) / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) {
    return `${hours} 小时 ${minutes} 分 ${seconds} 秒`;
  }
  if (minutes > 0) {
    return `${minutes} 分 ${seconds} 秒`;
  }
  return `${seconds} 秒`;
}

/** The subset of the dialog's own state that {@link dialogState} needs to decide what it should show right now. */
export interface DialogStateInput {
  /** `false` when the running build has no developer password set at all (`status.configured === false`). */
  configured: boolean;
  /** Epoch ms the cooldown lifts at, or `0`/past for "not locked out". */
  lockedUntil: number;
  /** Whether an unlock RPC is currently in flight. */
  busy: boolean;
  /** Caller-supplied clock reading, so this stays pure/testable instead of calling `Date.now()` itself. */
  now: number;
  /** The error text currently shown, so a stale cooldown message can be cleared once the cooldown ends. */
  errorText: string;
}

export interface DialogState {
  /** Whether the password input and submit button should be disabled. */
  disabled: boolean;
  /** The error/status text the dialog should show (empty string clears it). */
  errorText: string;
  /** True while a cooldown window is still counting down -- the injection should keep its 1s refresh timer running exactly while this is true. */
  cooldownActive: boolean;
}

const COOLDOWN_PREFIX = "输错次数过多，请等";

/** Decides the unlock dialog's disabled/error/cooldown state for the current instant, given its current inputs. Pure function of its input, no side effects -- the caller owns the countdown timer and only needs to know whether one should be running. */
export function dialogState(input: DialogStateInput): DialogState {
  const { configured, lockedUntil, busy, now, errorText } = input;
  if (!configured) {
    return {
      disabled: true,
      errorText: "当前正式版还没有设置开发者密码，暂时无法解锁。",
      cooldownActive: false,
    };
  }
  const remainingMs = lockedUntil > now ? lockedUntil - now : 0;
  if (remainingMs > 0) {
    return {
      disabled: true,
      errorText: `${COOLDOWN_PREFIX} ${formatWait(remainingMs)} 后再试。`,
      cooldownActive: true,
    };
  }
  const nextErrorText = errorText.startsWith(COOLDOWN_PREFIX) ? "" : errorText;
  return { disabled: busy, errorText: nextErrorText, cooldownActive: false };
}

/** The shape of `pinkie.guard.metreUnlock`'s response that {@link classifyUnlockResponse} reads. */
export interface UnlockResponse {
  ok?: boolean;
  locked?: boolean;
  lockedUntil?: number;
  code?: string;
  error?: string;
  remainingAttempts?: number;
}

export type UnlockOutcome =
  | { kind: "unlocked" }
  | { kind: "cooldown"; lockedUntil: number }
  | { kind: "not-configured"; errorText: string }
  | { kind: "wrong-password"; errorText: string };

const WRONG_PASSWORD_FALLBACK = "开发者密码不正确。";

/** Classifies an unlock RPC's response into what the dialog should do next. `now` is the caller's clock reading (same reason as {@link DialogStateInput.now}). */
export function classifyUnlockResponse(
  res: UnlockResponse | null | undefined,
  now: number,
): UnlockOutcome {
  if (res?.ok === true) {
    return { kind: "unlocked" };
  }
  const lockedUntil = Number(res?.lockedUntil || 0);
  if (res?.code === "COOLDOWN" || lockedUntil > now) {
    return { kind: "cooldown", lockedUntil };
  }
  if (res?.code === "NOT_CONFIGURED") {
    return {
      kind: "not-configured",
      errorText: res?.error || "当前正式版还没有设置开发者密码。",
    };
  }
  const left = Number(res?.remainingAttempts);
  const suffix =
    Number.isFinite(left) && left > 0 ? `（连续错 5 次需等待 10 分钟，还剩 ${left} 次）` : "";
  return {
    kind: "wrong-password",
    errorText: `${res?.error || WRONG_PASSWORD_FALLBACK}${suffix}`,
  };
}
