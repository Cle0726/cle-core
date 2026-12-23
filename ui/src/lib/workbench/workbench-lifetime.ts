// Observers, timers and listeners are owned by one shell, not by the window.
import * as nativeWatch from "../dom-watch/dom-watch.ts";

type Watch = Pick<typeof nativeWatch, "createObserver" | "poll">;
export function createWorkbenchLifetime() {
  const watch = (window as unknown as { Pinkie?: { domWatch?: Partial<Watch> } }).Pinkie?.domWatch;
  const cleanups = new Set<() => void>();
  const timers = new Set<number>();
  const frames = new Set<number>();
  let disposed = false;
  const own = (fn: () => void) => {
    if (disposed) {
      fn();
    } else {
      cleanups.add(fn);
    }
  };
  const scope = new AbortController();
  function on(
    target: EventTarget | undefined,
    type: string,
    cb: EventListener,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (!target || disposed) {
      return;
    }
    const config = typeof options === "boolean" ? { capture: options } : { ...options };
    config.signal = config.signal ? AbortSignal.any([config.signal, scope.signal]) : scope.signal;
    target.addEventListener(type, cb, config);
  }
  return {
    own,
    on,
    get disposed() {
      return disposed;
    },
    observe(fn: MutationCallback) {
      const observer = watch?.createObserver?.(fn) ?? nativeWatch.createObserver(fn);
      own(() => observer.disconnect());
      return observer;
    },
    resize(fn: ResizeObserverCallback) {
      if (typeof ResizeObserver === "undefined") {
        return { observe() {}, unobserve() {} };
      }
      const observer = new ResizeObserver(fn);
      own(() => observer.disconnect());
      return observer;
    },
    poll(fn: () => void, ms: number) {
      const timer = watch?.poll?.(fn, ms) ?? nativeWatch.poll(fn, ms);
      own(() => timer.stop());
    },
    delay(ms: number): Promise<void> {
      return new Promise((resolve) => {
        if (disposed) {
          resolve();
          return;
        }
        const finish = () => {
          window.clearTimeout(id);
          cleanups.delete(finish);
          resolve();
        };
        const id = window.setTimeout(finish, ms);
        own(finish);
      });
    },
    setTimeout(fn: () => void, ms: number) {
      if (disposed) {
        return 0;
      }
      const id = window.setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
      return id;
    },
    clearTimeout(id?: number) {
      if (id !== undefined) {
        window.clearTimeout(id);
        timers.delete(id);
      }
    },
    requestAnimationFrame(fn: FrameRequestCallback) {
      if (disposed) {
        return 0;
      }
      const id = window.requestAnimationFrame((time) => {
        frames.delete(id);
        fn(time);
      });
      frames.add(id);
      return id;
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      scope.abort();
      for (const id of timers) {
        window.clearTimeout(id);
      }
      for (const id of frames) {
        window.cancelAnimationFrame(id);
      }
      for (const fn of cleanups) {
        fn();
      }
      timers.clear();
      frames.clear();
      cleanups.clear();
    },
  };
}
