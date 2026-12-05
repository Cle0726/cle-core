// Lock-screen hard redaction guard for notification display.
//
// K8-3 lock-screen notification center (apps/metre-web/src/components/
// notifications/ only). No DOM access, no gateway access, no third-party
// brand names. This is the single choke point between a NotificationItem
// and anything rendered or handed to the OS while the Metre lock gate is
// engaged (`metre-lock-gate.ts`, per K8-3-FRONTEND-DESIGN.md §4 row
// "锁定与解锁": “锁定期间预览卡与通知不泄露会话正文”). Every call site --
// desktop-notify-bridge.ts and metre-notification-center.ts -- MUST route
// through redactForDisplay() rather than reading `title`/`body` directly;
// nothing here depends on the caller remembering to check `sensitive` or
// `locked` itself, so a careless call site cannot leak content.
//
// Redaction is fail-safe by construction: `sensitive` defaults closed in
// notification-store.ts callers (any item without an explicit boolean
// false is treated as sensitive -- see isExplicitlyNonSensitive below), so
// a malformed or future notification kind is redacted rather than shown in
// the clear.

import type { NotificationItem } from "./notification-store.js";

export interface RedactedNotificationView {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly createdAt: number;
  readonly read: boolean;
  /** True when the original content was withheld because the screen is locked. */
  readonly redacted: boolean;
}

const LOCKED_TITLE = "有新通知";
const LOCKED_BODY = "解锁后查看详情";

/**
 * Only an exact boolean `false` counts as "confirmed non-sensitive". Any
 * other value -- including a missing field on a malformed object, or a
 * truthy-but-wrong-typed value -- is treated as sensitive. This mirrors
 * settings-store.ts's strict-boolean pattern for its own fail-closed gate
 * (newMetreWebEnabled) and keeps this guard from being bypassable by a
 * malformed NotificationItem.
 */
function isExplicitlyNonSensitive(item: NotificationItem): boolean {
  return item.sensitive === false;
}

/**
 * Produces the view model safe to render or hand to the OS notification
 * API for one item. When `locked` is true and the item is not confirmed
 * non-sensitive, `title`/`body` are replaced with brand-free locked-state
 * copy and `redacted` is true; the original content never reaches the
 * return value in that case.
 */
export function redactForDisplay(
  item: NotificationItem,
  locked: boolean,
): RedactedNotificationView {
  const mustRedact = locked && !isExplicitlyNonSensitive(item);
  return {
    id: item.id,
    title: mustRedact ? LOCKED_TITLE : item.title,
    body: mustRedact ? LOCKED_BODY : item.body,
    createdAt: item.createdAt,
    read: item.read,
    redacted: mustRedact,
  };
}

/** Maps a whole list through redactForDisplay, preserving order. */
export function redactAllForDisplay(
  items: readonly NotificationItem[],
  locked: boolean,
): readonly RedactedNotificationView[] {
  return items.map((item) => redactForDisplay(item, locked));
}
