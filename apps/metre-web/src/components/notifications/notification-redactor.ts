// Metre lock-screen hard guard: redacts notification title/summary whenever
// the session is locked. This is the sole enforcement point for
// K8-3-FRONTEND-DESIGN.md §3.2 L242 (锁定期间预览卡与通知不泄露会话正文):
// when `locked === true`, the original title and summary are replaced
// outright with a fixed, content-free placeholder -- never trimmed,
// truncated, or partially shown, because any substring of the original
// text (a snippet, a file path, a fragment of a message body) is still a
// leak. Callers must redact before ever persisting or rendering a
// notification while locked.

import type { MetreNotification } from "./notification-store.js";

const LOCKED_PLACEHOLDER = Object.freeze({
  title: "会话已锁定",
  summary: "解锁后查看",
});

export interface RedactOptions {
  readonly locked: boolean;
}

/**
 * Returns a notification safe to surface given the current lock state.
 * Unlocked, the notification passes through unchanged (same reference,
 * so callers doing identity checks don't see spurious churn).
 */
export function redactNotification(
  notification: MetreNotification,
  options: RedactOptions,
): MetreNotification {
  if (!options.locked) {
    return notification;
  }
  return {
    ...notification,
    title: LOCKED_PLACEHOLDER.title,
    summary: LOCKED_PLACEHOLDER.summary,
  };
}

export function redactNotifications(
  notifications: readonly MetreNotification[],
  options: RedactOptions,
): readonly MetreNotification[] {
  if (!options.locked) {
    return notifications;
  }
  return notifications.map((notification) => redactNotification(notification, options));
}
