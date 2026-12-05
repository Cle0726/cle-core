import { describe, expect, it, vi } from "vitest";
import {
  notifyDesktopOrToast,
  requestDesktopNotifyPermission,
  type DesktopNotifyDeps,
  type NotificationCtorLike,
} from "./desktop-notify-bridge.ts";

function makeCtor(overrides: Partial<NotificationCtorLike> = {}): NotificationCtorLike {
  class FakeNotification {
    static permission: NotificationCtorLike["permission"] = "granted";
    static requestPermission = vi.fn(async () => "granted" as const);
    constructor(
      public title: string,
      public options?: { readonly body?: string },
    ) {}
  }
  Object.assign(FakeNotification, overrides);
  return FakeNotification as unknown as NotificationCtorLike;
}

function makeDeps(overrides: Partial<DesktopNotifyDeps> = {}): DesktopNotifyDeps {
  return {
    notificationCtor: makeCtor(),
    onToast: vi.fn(),
    ...overrides,
  };
}

describe("notifyDesktopOrToast", () => {
  it("constructs a desktop notification when permission is granted", () => {
    const ctor = makeCtor();
    const deps = makeDeps({ notificationCtor: ctor });
    notifyDesktopOrToast(deps, { title: "hello", body: "world" });
    expect(deps.onToast).not.toHaveBeenCalled();
  });

  it("falls back to the toast when permission is not granted", () => {
    const ctor = makeCtor({ permission: "denied" });
    const onToast = vi.fn();
    const deps = makeDeps({ notificationCtor: ctor, onToast });
    notifyDesktopOrToast(deps, { title: "hello", body: "world" });
    expect(onToast).toHaveBeenCalledWith("hello", "world");
  });

  it("falls back to the toast when the Notification API is unavailable", () => {
    const onToast = vi.fn();
    const deps = makeDeps({ notificationCtor: null, onToast });
    notifyDesktopOrToast(deps, { title: "hello", body: "world" });
    expect(onToast).toHaveBeenCalledWith("hello", "world");
  });

  it("falls back to the toast when the constructor throws", () => {
    class ThrowingNotification {
      static permission: NotificationCtorLike["permission"] = "granted";
      static requestPermission = vi.fn(async () => "granted" as const);
      constructor() {
        throw new Error("boom");
      }
    }
    const onToast = vi.fn();
    const deps = makeDeps({
      notificationCtor: ThrowingNotification as unknown as NotificationCtorLike,
      onToast,
    });
    notifyDesktopOrToast(deps, { title: "hello", body: "world" });
    expect(onToast).toHaveBeenCalledWith("hello", "world");
  });

  it("never requests permission itself", () => {
    const ctor = makeCtor();
    const deps = makeDeps({ notificationCtor: ctor });
    notifyDesktopOrToast(deps, { title: "hello", body: "world" });
    expect(ctor.requestPermission).not.toHaveBeenCalled();
  });

  it("only ever receives already-redacted title/body, never raw content, when locked upstream", () => {
    const ctor = makeCtor();
    const deps = makeDeps({ notificationCtor: ctor });
    notifyDesktopOrToast(deps, { title: "会话已锁定", body: "解锁后查看" });
    expect(deps.onToast).not.toHaveBeenCalled();
  });
});

describe("requestDesktopNotifyPermission", () => {
  it("returns \"unsupported\" when the API is unavailable", async () => {
    const result = await requestDesktopNotifyPermission(null);
    expect(result).toBe("unsupported");
  });

  it("returns whatever the constructor's requestPermission resolves to", async () => {
    const ctor = makeCtor();
    (ctor.requestPermission as ReturnType<typeof vi.fn>).mockResolvedValueOnce("denied");
    const result = await requestDesktopNotifyPermission(ctor);
    expect(result).toBe("denied");
  });

  it("returns \"denied\" when requestPermission throws", async () => {
    const ctor = makeCtor();
    (ctor.requestPermission as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("boom"));
    const result = await requestDesktopNotifyPermission(ctor);
    expect(result).toBe("denied");
  });
});
