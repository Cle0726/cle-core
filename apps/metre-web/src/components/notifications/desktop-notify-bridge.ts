import type { NotificationKind } from "./notification-store.js";

// Pure DI bridge to the browser desktop Notification API (same DI rule as
// transport/gateway-client.ts: this module never touches `window.` or the
// global `Notification` directly). Falls back to an in-page toast callback
// whenever desktop notification permission is unavailable, denied, the API
// doesn't exist, or construction throws -- callers never need to branch on
// support themselves.

export type DesktopNotifyPermission = "default" | "granted" | "denied";

export interface NotificationCtorLike {
  readonly permission: DesktopNotifyPermission;
  requestPermission(): Promise<DesktopNotifyPermission>;
  new (title: string, options?: { readonly body?: string }): unknown;
}

export interface DesktopNotifyDeps {
  readonly notificationCtor: NotificationCtorLike | null;
  readonly onToast: (title: string, body: string) => void;
}

export interface DesktopNotifyPayload {
  readonly title: string;
  readonly body: string;
}

/**
 * Shows a desktop notification when permission is already granted;
 * otherwise falls back to the in-page toast. Never requests permission
 * itself -- that must stay a deliberate user gesture elsewhere -- and
 * never throws: a `Notification` constructor failure degrades to the
 * toast path too.
 */
export function notifyDesktopOrToast(deps: DesktopNotifyDeps, payload: DesktopNotifyPayload): void {
  if (!deps.notificationCtor || deps.notificationCtor.permission !== "granted") {
    deps.onToast(payload.title, payload.body);
    return;
  }
  try {
    const instance = new deps.notificationCtor(payload.title, { body: payload.body });
    void instance;
  } catch {
    deps.onToast(payload.title, payload.body);
  }
}

export async function requestDesktopNotifyPermission(
  notificationCtor: NotificationCtorLike | null,
): Promise<DesktopNotifyPermission | "unsupported"> {
  if (!notificationCtor) {
    return "unsupported";
  }
  try {
    return await notificationCtor.requestPermission();
  } catch {
    return "denied";
  }
}

const BACKGROUND_TITLES: Record<NotificationKind, string> = {
  task_complete: "任务已完成",
  approval_prompt: "有新的待审批请求",
  disconnect_anomaly: "连接已断开",
};

// OS history can outlive the unlocked page. Never accept a thread ID, title
// or summary here. The in-page center already holds the event on every path.
export function notifyBackground(
  kind: NotificationKind,
  hidden: boolean,
  getCtor: () => NotificationCtorLike | null | undefined,
): void {
  if (!hidden) {
    return;
  }
  try {
    notifyDesktopOrToast(
      { notificationCtor: getCtor() ?? null, onToast: () => {} },
      { title: BACKGROUND_TITLES[kind], body: "打开 Metre 查看" },
    );
  } catch {
    // Browser policy can block access to the API or its permission getter.
  }
}
