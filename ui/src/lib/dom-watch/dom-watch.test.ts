import { describe, expect, it, vi } from "vitest";
import {
  createObserver,
  every,
  observe,
  poll,
  stats,
  watch,
  watchTree,
  type DomWatchEnv,
} from "./dom-watch.ts";

function createFakeMutationObserverCtor() {
  const instances: Array<{
    callback: MutationCallback;
    observe: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    takeRecords: ReturnType<typeof vi.fn>;
    trigger: (records: Partial<MutationRecord>[]) => void;
  }> = [];

  class FakeMutationObserver {
    callback: MutationCallback;
    observeFn = vi.fn();
    disconnectFn = vi.fn();
    takeRecordsFn = vi.fn(() => []);

    constructor(callback: MutationCallback) {
      this.callback = callback;
      instances.push({
        callback,
        observe: this.observeFn,
        disconnect: this.disconnectFn,
        takeRecords: this.takeRecordsFn,
        trigger: (records) =>
          callback(records as MutationRecord[], this as unknown as MutationObserver),
      });
    }

    observe(target: Node, options?: MutationObserverInit): void {
      this.observeFn(target, options);
    }

    disconnect(): void {
      this.disconnectFn();
    }

    takeRecords(): MutationRecord[] {
      return this.takeRecordsFn();
    }
  }

  return { FakeMutationObserver, instances };
}

describe("createObserver", () => {
  it("wraps the ctor, counts creations, and exposes a watch() helper that forces subtree:true", () => {
    const { FakeMutationObserver, instances } = createFakeMutationObserverCtor();
    const env: DomWatchEnv = {
      MutationObserverCtor: FakeMutationObserver as unknown as typeof MutationObserver,
    };
    const callback = vi.fn();

    const observer = createObserver(callback, env);
    const target = document.createElement("div");
    observer.watch(target, { childList: true });

    expect(instances).toHaveLength(1);
    expect(instances[0]?.observe).toHaveBeenCalledWith(target, { childList: true, subtree: true });

    const before = stats().createdObservers;
    createObserver(vi.fn(), env);
    expect(stats().createdObservers).toBe(before + 1);
  });

  it("passes a non-object options value (e.g. a boolean) straight through to observe()", () => {
    const { FakeMutationObserver, instances } = createFakeMutationObserverCtor();
    const env: DomWatchEnv = {
      MutationObserverCtor: FakeMutationObserver as unknown as typeof MutationObserver,
    };
    const observer = createObserver(vi.fn(), env);
    const target = document.createElement("div");

    // @ts-expect-error -- legacy callers could pass a non-object second arg.
    observer.watch(target, true);
    expect(instances[0]?.observe).toHaveBeenCalledWith(target, true);
  });
});

describe("observe", () => {
  it("creates an observer and calls observe() with the given target/options", () => {
    const { FakeMutationObserver, instances } = createFakeMutationObserverCtor();
    const env: DomWatchEnv = {
      MutationObserverCtor: FakeMutationObserver as unknown as typeof MutationObserver,
    };
    const target = document.createElement("div");

    observe(target, vi.fn(), { attributes: true }, env);
    expect(instances[0]?.observe).toHaveBeenCalledWith(target, { attributes: true });
  });
});

describe("watchTree", () => {
  it("watches the target immediately when provided, and exposes disconnect/reconnect/takeRecords", () => {
    const { FakeMutationObserver, instances } = createFakeMutationObserverCtor();
    const env: DomWatchEnv = {
      MutationObserverCtor: FakeMutationObserver as unknown as typeof MutationObserver,
    };
    const target = document.createElement("div");

    const handle = watchTree(target, vi.fn(), { childList: true }, env);
    expect(instances[0]?.observe).toHaveBeenCalledWith(target, { childList: true, subtree: true });

    const nextTarget = document.createElement("span");
    handle.reconnect(nextTarget);
    expect(instances[0]?.observe).toHaveBeenLastCalledWith(nextTarget, {
      childList: true,
      subtree: true,
    });

    handle.takeRecords();
    expect(instances[0]?.takeRecords).toHaveBeenCalledTimes(1);

    handle.disconnect();
    expect(instances[0]?.disconnect).toHaveBeenCalledTimes(1);
  });

  it.each([false, 0, "", null, undefined])(
    "reuses the original reconnect options for legacy falsey %s",
    (nextOptions) => {
      const { FakeMutationObserver, instances } = createFakeMutationObserverCtor();
      const env: DomWatchEnv = {
        MutationObserverCtor: FakeMutationObserver as unknown as typeof MutationObserver,
      };
      const target = document.createElement("span");
      const handle = watchTree(null, vi.fn(), { childList: true }, env);
      handle.reconnect(target, nextOptions as unknown as MutationObserverInit);
      expect(instances[0]?.observe).toHaveBeenLastCalledWith(target, {
        childList: true,
        subtree: true,
      });
    },
  );

  it("does not call observe() when no target is given, but reconnect() still works", () => {
    const { FakeMutationObserver, instances } = createFakeMutationObserverCtor();
    const env: DomWatchEnv = {
      MutationObserverCtor: FakeMutationObserver as unknown as typeof MutationObserver,
    };

    const handle = watchTree(null, vi.fn(), {}, env);
    expect(instances[0]?.observe).not.toHaveBeenCalled();

    const target = document.createElement("div");
    handle.reconnect(target, { attributes: true });
    expect(instances[0]?.observe).toHaveBeenCalledWith(target, { attributes: true, subtree: true });
  });
});

describe("watch", () => {
  function createWatchEnv(overrides: Partial<DomWatchEnv> = {}) {
    const { FakeMutationObserver, instances } = createFakeMutationObserverCtor();
    const raf = vi.fn((cb: () => void) => {
      cb();
      return 0;
    });
    const env: DomWatchEnv = {
      MutationObserverCtor: FakeMutationObserver as unknown as typeof MutationObserver,
      requestAnimationFrame: raf,
      isHidden: () => false,
      ...overrides,
    };
    return { env, instances, raf };
  }

  it("queries the selector and calls handler with matches once mutations are flushed", () => {
    const container = document.createElement("div");
    container.innerHTML = '<span class="target"></span>';
    document.body.append(container);
    try {
      const { env, instances } = createWatchEnv();
      const handler = vi.fn();
      watch(".target", handler, {}, env);

      instances[0]?.trigger([{} as Partial<MutationRecord>]);
      expect(handler).toHaveBeenCalledTimes(1);
      const [nodes] = handler.mock.calls[0] as [Element[], MutationRecord[]];
      expect(nodes).toHaveLength(1);
    } finally {
      container.remove();
    }
  });

  it("skips calling handler when the selector matches nothing, unless options.always is set", () => {
    const { env, instances } = createWatchEnv();
    const handler = vi.fn();
    watch(".missing", handler, {}, env);

    instances[0]?.trigger([{} as Partial<MutationRecord>]);
    expect(handler).not.toHaveBeenCalled();

    const { env: alwaysEnv, instances: alwaysInstances } = createWatchEnv();
    const alwaysHandler = vi.fn();
    watch(".missing", alwaysHandler, { always: true }, alwaysEnv);
    alwaysInstances[0]?.trigger([{} as Partial<MutationRecord>]);
    expect(alwaysHandler).toHaveBeenCalledTimes(1);
  });

  it("schedules an immediate flush when options.immediate is set, even with no mutations yet", () => {
    const { env, instances } = createWatchEnv();
    const handler = vi.fn();
    watch(null, handler, { immediate: true, always: true }, env);

    expect(instances[0]?.observe).toHaveBeenCalled();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]).toEqual([[], []]);
  });

  it("falls back to a microtask flush when hidden or requestAnimationFrame is unavailable", async () => {
    const { env, instances } = createWatchEnv({
      requestAnimationFrame: undefined,
      isHidden: () => true,
    });
    const handler = vi.fn();
    watch(null, handler, { always: true }, env);

    instances[0]?.trigger([{} as Partial<MutationRecord>]);
    expect(handler).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("disconnect() stops further flushes and clears pending records", () => {
    const { env, instances } = createWatchEnv();
    const handler = vi.fn();
    const handle = watch(null, handler, { always: true }, env);

    handle.disconnect();
    instances[0]?.trigger([{} as Partial<MutationRecord>]);
    expect(handler).not.toHaveBeenCalled();
  });

  it("shares one observer across multiple watch() callers and narrows options when attributes/characterData are opted out", () => {
    const { env, instances } = createWatchEnv();
    const h1 = vi.fn();
    const h2 = vi.fn();
    const sub1 = watch(null, h1, { always: true, attributes: false, characterData: false }, env);
    const sub2 = watch(null, h2, { always: true, attributes: false, characterData: false }, env);

    expect(instances).toHaveLength(1);
    expect(instances[0]?.observe).toHaveBeenLastCalledWith(document.documentElement, {
      childList: true,
      attributes: false,
      characterData: false,
      subtree: true,
    });

    instances[0]?.trigger([{ type: "childList" } as Partial<MutationRecord>]);
    expect(h1).toHaveBeenCalledTimes(1);
    expect(h2).toHaveBeenCalledTimes(1);

    sub1.disconnect();
    expect(instances[0]?.disconnect).not.toHaveBeenCalled();
    sub2.disconnect();
    expect(instances[0]?.disconnect).toHaveBeenCalledTimes(1);
  });

  it("calls requestAnimationFrame without a hub receiver and isolates handler exceptions", () => {
    function strictRaf(this: unknown, cb: () => void): number {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Illegal invocation");
      }
      cb();
      return 1;
    }
    const reported: unknown[] = [];
    const origReportError = globalThis.reportError;
    globalThis.reportError = (err: unknown) => {
      reported.push(err);
    };
    try {
      const { env, instances } = createWatchEnv({ requestAnimationFrame: strictRaf });
      const bad = vi.fn(() => {
        throw new Error("boom");
      });
      const good = vi.fn();
      const s1 = watch(null, bad, { always: true }, env);
      const s2 = watch(null, good, { always: true }, env);
      try {
        expect(() =>
          instances[0]?.trigger([{ type: "childList" } as Partial<MutationRecord>]),
        ).not.toThrow();
        expect(bad).toHaveBeenCalledTimes(1);
        expect(good).toHaveBeenCalledTimes(1);
        expect(reported).toHaveLength(1);
      } finally {
        s1.disconnect();
        s2.disconnect();
      }
    } finally {
      globalThis.reportError = origReportError;
    }
  });
});

describe("every / poll", () => {
  function createTimerEnv(overrides: Partial<DomWatchEnv> = {}): { env: DomWatchEnv } {
    return { env: { ...overrides } };
  }

  it("invokes the handler on each tick and stop() clears the interval", () => {
    vi.useFakeTimers();
    try {
      const handler = vi.fn();
      const entry = every(1_000, handler, {}, createTimerEnv().env);

      vi.advanceTimersByTime(3_000);
      expect(handler).toHaveBeenCalledTimes(3);

      entry.stop();
      vi.advanceTimersByTime(3_000);
      expect(handler).toHaveBeenCalledTimes(3);

      // A second stop() must be a harmless no-op.
      expect(() => entry.stop()).not.toThrow();
    } finally {
      vi.useRealTimers();
    }
  });

  it("skips ticks while hidden when pauseWhenHidden is set", () => {
    vi.useFakeTimers();
    try {
      let hidden = false;
      const handler = vi.fn();
      const entry = every(1_000, handler, { pauseWhenHidden: true }, { isHidden: () => hidden });

      vi.advanceTimersByTime(1_000);
      expect(handler).toHaveBeenCalledTimes(1);

      hidden = true;
      vi.advanceTimersByTime(2_000);
      expect(handler).toHaveBeenCalledTimes(1);

      entry.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("poll() is every() under a different name", () => {
    vi.useFakeTimers();
    try {
      const handler = vi.fn();
      const entry = poll(handler, 500);
      vi.advanceTimersByTime(500);
      expect(handler).toHaveBeenCalledTimes(1);
      entry.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reflects active timers in stats().timerCount", () => {
    vi.useFakeTimers();
    try {
      const before = stats().timerCount;
      const entry = every(1_000, vi.fn());
      expect(stats().timerCount).toBe(before + 1);
      entry.stop();
      expect(stats().timerCount).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });
});
