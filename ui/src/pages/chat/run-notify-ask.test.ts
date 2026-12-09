// K6-15b run-notify permission ask: injection permissionPrompt / answerPermission
// rules and the 60-second long-run scheduler.
import { describe, expect, it, vi } from "vitest";
import {
  answerRunNotifyPermission,
  createRunNotifyAsk,
  RUN_NOTIFY_ASK,
  RUN_NOTIFY_ASKED_KEY,
  shouldAskRunNotifyPermission,
  type RunNotifyStorage,
} from "./run-notify-ask.ts";

function memoryStorage(initial: Record<string, string> = {}): RunNotifyStorage & {
  data: Record<string, string>;
} {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

const ENV = {
  notifyPrefs: { done: true, waiting: true },
  hasNativeNotifier: false,
  notification: { permission: "default" },
};

describe("shouldAskRunNotifyPermission", () => {
  it("asks on the web path while permission is still default and unasked", () => {
    expect(shouldAskRunNotifyPermission({ ...ENV, storage: memoryStorage() })).toBe(true);
    expect(RUN_NOTIFY_ASK).toEqual({
      text: "碧琪做完事，要不要敲敲你？",
      yes: "好呀",
      no: "不用了",
    });
  });

  it("stays quiet when both notify switches are off", () => {
    expect(
      shouldAskRunNotifyPermission({
        ...ENV,
        notifyPrefs: { done: false, waiting: false },
        storage: memoryStorage(),
      }),
    ).toBe(false);
    expect(
      shouldAskRunNotifyPermission({
        ...ENV,
        notifyPrefs: { done: false, waiting: true },
        storage: memoryStorage(),
      }),
    ).toBe(true);
  });

  it("native shell: asks only once the shell reported default and nothing was answered", () => {
    const native = { ...ENV, hasNativeNotifier: true, notification: null };
    expect(shouldAskRunNotifyPermission({ ...native, storage: memoryStorage() })).toBe(false);
    expect(
      shouldAskRunNotifyPermission({
        ...native,
        nativePermission: "default",
        storage: memoryStorage(),
      }),
    ).toBe(true);
    for (const nativePermission of ["granted", "denied", ""]) {
      expect(
        shouldAskRunNotifyPermission({ ...native, nativePermission, storage: memoryStorage() }),
      ).toBe(false);
    }
    const asked = memoryStorage();
    asked.setItem(RUN_NOTIFY_ASKED_KEY, "no");
    expect(
      shouldAskRunNotifyPermission({ ...native, nativePermission: "default", storage: asked }),
    ).toBe(false);
  });

  it("native shell answer goes to pinkieNotify, not the browser", () => {
    const native = { postMessage: vi.fn() };
    const requestPermission = vi.fn();
    const storage = memoryStorage();
    answerRunNotifyPermission(true, {
      native,
      notification: { permission: "default", requestPermission },
      storage,
    });
    expect(native.postMessage).toHaveBeenCalledWith({ action: "request-permission" });
    expect(requestPermission).not.toHaveBeenCalled();
    answerRunNotifyPermission(false, { native, notification: null, storage: memoryStorage() });
    expect(native.postMessage).toHaveBeenCalledTimes(1);
  });

  it("never asks with a native notifier, a decided permission or a remembered answer", () => {
    expect(
      shouldAskRunNotifyPermission({ ...ENV, hasNativeNotifier: true, storage: memoryStorage() }),
    ).toBe(false);
    for (const permission of ["granted", "denied"]) {
      expect(
        shouldAskRunNotifyPermission({
          ...ENV,
          notification: { permission },
          storage: memoryStorage(),
        }),
      ).toBe(false);
    }
    expect(
      shouldAskRunNotifyPermission({ ...ENV, notification: null, storage: memoryStorage() }),
    ).toBe(false);
    expect(
      shouldAskRunNotifyPermission({
        ...ENV,
        storage: memoryStorage({ [RUN_NOTIFY_ASKED_KEY]: "no" }),
      }),
    ).toBe(false);
  });

  it("still asks when storage cannot be read", () => {
    const broken: RunNotifyStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {},
    };
    expect(shouldAskRunNotifyPermission({ ...ENV, storage: broken })).toBe(true);
  });
});

describe("answerRunNotifyPermission", () => {
  it("remembers yes and asks the browser", () => {
    const storage = memoryStorage();
    const requestPermission = vi.fn();
    answerRunNotifyPermission(true, {
      storage,
      notification: { permission: "default", requestPermission },
    });
    expect(storage.data[RUN_NOTIFY_ASKED_KEY]).toBe("yes");
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });

  it("remembers no without asking the browser", () => {
    const storage = memoryStorage();
    const requestPermission = vi.fn();
    answerRunNotifyPermission(false, {
      storage,
      notification: { permission: "default", requestPermission },
    });
    expect(storage.data[RUN_NOTIFY_ASKED_KEY]).toBe("no");
    expect(requestPermission).not.toHaveBeenCalled();
  });
});

describe("createRunNotifyAsk", () => {
  function setup(overrides: { visible?: boolean; canAsk?: boolean } = {}) {
    let clock = 1_000_000;
    let visible = overrides.visible ?? true;
    let startedAt = 0;
    const timers: Array<{ fn: () => void; at: number }> = [];
    const onChange = vi.fn();
    const ask = createRunNotifyAsk({
      now: () => clock,
      setTimeout: (fn, ms) => {
        const timer = { fn, at: clock + ms };
        timers.push(timer);
        return timer;
      },
      clearTimeout: (handle) => {
        const index = timers.indexOf(handle as (typeof timers)[number]);
        if (index >= 0) {
          timers.splice(index, 1);
        }
      },
      isVisible: () => visible,
      getCurrentSession: () => "agent:project:dashboard:aaa",
      getRunStartedAt: () => startedAt,
      canAsk: () => overrides.canAsk ?? true,
      onChange,
    });
    return {
      ask,
      onChange,
      timers,
      start: () => {
        startedAt = clock;
      },
      end: () => {
        startedAt = 0;
      },
      advance: (ms: number) => {
        clock += ms;
        for (const timer of timers.filter((t) => t.at <= clock)) {
          timers.splice(timers.indexOf(timer), 1);
          timer.fn();
        }
      },
      setVisible: (next: boolean) => {
        visible = next;
      },
    };
  }

  it("opens once the current run has gone on for 60 seconds", () => {
    const t = setup();
    t.start();
    t.ask.check();
    expect(t.timers).toHaveLength(1);
    t.advance(59_000);
    expect(t.ask.isOpen()).toBe(false);
    t.advance(1_000);
    expect(t.ask.isOpen()).toBe(true);
    expect(t.onChange).toHaveBeenCalledWith(true);
  });

  it("waits for the page to be visible, then opens on the next check", () => {
    const t = setup({ visible: false });
    t.start();
    t.ask.check();
    t.advance(61_000);
    expect(t.ask.isOpen()).toBe(false);
    t.setVisible(true);
    t.ask.check();
    expect(t.ask.isOpen()).toBe(true);
  });

  it("does nothing without a run or when it may not ask", () => {
    const idle = setup();
    idle.ask.check();
    expect(idle.timers).toHaveLength(0);
    const refused = setup({ canAsk: false });
    refused.start();
    refused.advance(61_000);
    refused.ask.check();
    expect(refused.ask.isOpen()).toBe(false);
  });

  it("closes when the run ends while the user is looking, and on close()", () => {
    const t = setup();
    t.start();
    t.advance(60_000);
    t.ask.check();
    expect(t.ask.isOpen()).toBe(true);
    t.end();
    t.ask.check();
    expect(t.ask.isOpen()).toBe(false);
    t.start();
    t.advance(60_000);
    t.ask.check();
    t.ask.close();
    expect(t.onChange).toHaveBeenLastCalledWith(false);
  });

  it("drops its timer on dispose", () => {
    const t = setup();
    t.start();
    t.ask.check();
    t.ask.dispose();
    expect(t.timers).toHaveLength(0);
    t.advance(61_000);
    expect(t.onChange).not.toHaveBeenCalled();
  });
});
