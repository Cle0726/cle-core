// Pure live-mode overlay/gate decisions extracted from metre-app.ts (W0,
// K8-3 dispatch 12-07): which exclusive modal/panel overlay is open, and
// the approval-modal/lock-gate render gates that require both a pending
// item/locked status AND an active controller so buttons can never degrade
// to silent no-ops.
//
// Zero DOM, zero gateway access -- pure functions over the host's own state
// and controller presence, directly unit-testable without mounting
// `MetreApp`.

import type { ApprovalController } from "../approval/approval-controller.js";
import type { ApprovalQueue } from "../approval/approval-queue-store.js";
import type { MetreLockController, MetreLockStatus } from "../approval/metre-lock-controller.js";

/** Mutually-exclusive live-mode modal/panel overlays owned by `MetreApp`. */
export type ActiveLiveOverlay =
  | "palette"
  | "shortcuts-help"
  | "settings"
  | "export"
  | "memory"
  | "notifications"
  | null;

/** Toggles one exclusive live overlay: re-selecting the open one closes it;
 * selecting another switches straight to it without stacking two dialogs. */
export function toggleLiveOverlay(
  current: ActiveLiveOverlay,
  target: Exclude<ActiveLiveOverlay, null>,
): ActiveLiveOverlay {
  return current === target ? null : target;
}

/** Viewport position of the notification dropdown: just under the bell,
 * with its right edge aligned to the bell when the tray fits. */
export interface NotificationDropdownAnchor {
  readonly top: number;
  readonly right: number;
}

/** Gap between the bell's bottom edge and the dropdown. */
export const NOTIFICATION_DROPDOWN_GAP = 6;

// Match the current .notification-dropdown content width (metre-app.ts)
// and the notification center host's 1px border on both inline edges.
const NOTIFICATION_DROPDOWN_CONTENT_WIDTH = 360;
const NOTIFICATION_DROPDOWN_EDGE_GAP = 12;
const NOTIFICATION_DROPDOWN_BORDERS = 2;

/** Used when the bell cannot be measured (e.g. not rendered yet). */
export const NOTIFICATION_DROPDOWN_FALLBACK: NotificationDropdownAnchor = Object.freeze({
  top: 52,
  right: 12,
});

/** Anchors the dropdown under the bell, shifting right only when its left
 * edge would be too close to the viewport edge. */
export function notificationDropdownAnchor(
  bell: { readonly bottom: number; readonly right: number } | null,
  viewportWidth: number,
): NotificationDropdownAnchor {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return NOTIFICATION_DROPDOWN_FALLBACK;
  }

  const contentWidth = Math.min(
    NOTIFICATION_DROPDOWN_CONTENT_WIDTH,
    Math.max(0, viewportWidth - 2 * NOTIFICATION_DROPDOWN_EDGE_GAP),
  );
  const available = Math.max(0, viewportWidth - contentWidth - NOTIFICATION_DROPDOWN_BORDERS);
  const leftGap = Math.min(NOTIFICATION_DROPDOWN_EDGE_GAP, Math.floor(available / 2));
  const maxRight = Math.floor(available - leftGap);

  if (!bell || !Number.isFinite(bell.bottom) || !Number.isFinite(bell.right)) {
    return NOTIFICATION_DROPDOWN_FALLBACK.right <= maxRight
      ? NOTIFICATION_DROPDOWN_FALLBACK
      : { ...NOTIFICATION_DROPDOWN_FALLBACK, right: maxRight };
  }
  return {
    top: Math.max(0, Math.round(bell.bottom + NOTIFICATION_DROPDOWN_GAP)),
    right: Math.min(Math.max(0, Math.round(viewportWidth - bell.right)), maxRight),
  };
}

/** Closes either any open live overlay (when `target` is omitted) or only the
 * matching overlay (leaving a different open overlay undisturbed). */
export function closeLiveOverlay(
  current: ActiveLiveOverlay,
  target?: Exclude<ActiveLiveOverlay, null>,
): ActiveLiveOverlay {
  if (!target || current === target) {
    return null;
  }
  return current;
}

/** Live approval modal gate: requires both a primary pending item AND an active
 * `ApprovalController` so buttons can never degrade to silent no-ops. */
export function canRenderLiveApprovalModal(
  queue: ApprovalQueue | null | undefined,
  controller: ApprovalController | null | undefined,
): boolean {
  return Boolean(queue?.primary && controller);
}

/** Live lock gate guard: requires both `status.locked === true` AND an active
 * `MetreLockController` so an un-unlockable dead-end curtain can never trap input. */
export function canRenderLiveLockGate(
  status: MetreLockStatus | null | undefined,
  controller: MetreLockController | null | undefined,
): boolean {
  return Boolean(status?.locked && controller);
}
