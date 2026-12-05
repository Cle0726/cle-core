// DI bridge from the notification queue to the OS-level Notification API.
//
// K8-3 lock-screen notification center (apps/metre-web/src/components/
// notifications/ only). No third-party brand names. All global access
// (`Notification`, `window`) is injected via NotifyBridgeDeps so this
// module stays testable without a real browser Notification API and so
// jsdom tests never touch a real global; the only direct `Notification.`/
// `window.` references in this slice live in the default deps factory
// below and in tests.
//
// Every notification shown through here is first routed through
// notification-redactor.ts's redactForDisplay() -- this module never
// receives or reads the original NotificationItem content directly, so a
// lock-screen content leak here is structurally impossible, not just
// policy.

import type { RedactedNotificationView } from "./notification-redactor.js";

export interface NotifyBridgeDeps {
  /** Returns "granted" | "denied" | "default", or null when the API is unavailable (e.g. jsdom, headless). */
  readonly getPermission: () => NotificationPermission | null;
  readonly requestPermission: () => Promise<NotificationPermission>;
  /** Constructs and shows one OS notification; returns a disposer that closes it. */
  readonly show: (title: string, body: string) => (() => void) | null;
}

/** True when the OS notification API is present and already granted. */
export function canShowDesktopNotification(deps: NotifyBridgeDeps): boolean {
  return deps.getPermission() === "granted";
}

/**
 * Shows one redacted view through the OS notification API. No-ops (and
 * returns null) when permission is not granted or the item is already
 * read -- a read item re-showing on every queue recompute would be noise,
 * not a notification. Never passes `locked`/raw content through: callers
 * must have already produced `view` via redactForDisplay().
 */
export function showDesktopNotification(
  deps: NotifyBridgeDeps,
  view: RedactedNotificationView,
): (() => void) | null {
  if (view.read || !canShowDesktopNotification(deps)) {
    return null;
  }
  return deps.show(view.title, view.body);
}

/**
 * Default deps wired to the real browser Notification API. Only used at
 * the composition root (metre-notification-center.ts); tests always pass
 * a fake NotifyBridgeDeps instead.
 */
export function createBrowserNotifyBridgeDeps(win: typeof window): NotifyBridgeDeps {
  return {
    getPermission: () => {
      if (win.Notification === undefined) {
        return null;
      }
      return win.Notification.permission;
    },
    requestPermission: async () => {
      if (win.Notification === undefined) {
        return "denied";
      }
      return win.Notification.requestPermission();
    },
    show: (title, body) => {
      if (win.Notification === undefined) {
        return null;
      }
      const instance = new win.Notification(title, { body });
      return () => instance.close();
    },
  };
}
