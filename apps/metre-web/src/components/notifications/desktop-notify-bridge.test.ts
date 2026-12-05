import { describe, expect, it, vi } from "vitest";
import { canShowDesktopNotification, showDesktopNotification, type NotifyBridgeDeps } from "./desktop-notify-bridge.ts";
import type { RedactedNotificationView } from "./notification-redactor.ts";

function makeDeps(overrides: Partial<NotifyBridgeDeps> = {}): NotifyBridgeDeps {
  return {
    getPermission: () => "granted",
    requestPermission: async () => "granted",
    show: vi.fn(() => () => {}),
    ...overrides,
  };
}

function makeView(overrides: Partial<RedactedNotificationView> = {}): RedactedNotificationView {
  return {
    id: "n1",
    title: "title",
    body: "body",
    createdAt: 1000,
    read: false,
    redacted: false,
    ...overrides,
  };
}

describe("canShowDesktopNotification", () => {
  it("is true when permission is granted", () => {
    expect(canShowDesktopNotification(makeDeps({ getPermission: () => "granted" }))).toBe(true);
  });

  it("is false when permission is denied", () => {
    expect(canShowDesktopNotification(makeDeps({ getPermission: () => "denied" }))).toBe(false);
  });

  it("is false when permission is default (not yet asked)", () => {
    expect(canShowDesktopNotification(makeDeps({ getPermission: () => "default" }))).toBe(false);
  });

  it("is false when the API is unavailable", () => {
    expect(canShowDesktopNotification(makeDeps({ getPermission: () => null }))).toBe(false);
  });
});

describe("showDesktopNotification", () => {
  it("calls deps.show with the view's title and body when permitted and unread", () => {
    const show = vi.fn(() => () => {});
    const deps = makeDeps({ show });
    const view = makeView({ title: "hello", body: "world" });
    showDesktopNotification(deps, view);
    expect(show).toHaveBeenCalledWith("hello", "world");
  });

  it("only ever receives the already-redacted title/body, never raw content", () => {
    const show = vi.fn(() => () => {});
    const deps = makeDeps({ show });
    const redactedView = makeView({ title: "有新通知", body: "解锁后查看详情", redacted: true });
    showDesktopNotification(deps, redactedView);
    expect(show).toHaveBeenCalledWith("有新通知", "解锁后查看详情");
  });

  it("no-ops and returns null when permission is not granted", () => {
    const show = vi.fn(() => () => {});
    const deps = makeDeps({ show, getPermission: () => "denied" });
    const result = showDesktopNotification(deps, makeView());
    expect(result).toBeNull();
    expect(show).not.toHaveBeenCalled();
  });

  it("no-ops and returns null when the item is already read", () => {
    const show = vi.fn(() => () => {});
    const deps = makeDeps({ show });
    const result = showDesktopNotification(deps, makeView({ read: true }));
    expect(result).toBeNull();
    expect(show).not.toHaveBeenCalled();
  });

  it("returns the disposer returned by deps.show", () => {
    const dispose = vi.fn();
    const deps = makeDeps({ show: () => dispose });
    const result = showDesktopNotification(deps, makeView());
    expect(result).toBe(dispose);
  });
});
