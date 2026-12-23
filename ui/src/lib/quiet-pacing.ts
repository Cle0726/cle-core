/**
 * K6-17 quiet-pacing: pure poll-delay tier from super-pinkie
 * `ui/injections/laolao-quiet.js` (160 lines).
 *
 * In Metre mode the injection slows short polls (≤5s) to 5s after 5s of
 * inactivity, then to 30s after 60s, and restores the original cadence as soon
 * as the user interacts or a chat/agent event arrives. The delay tier is pure; native-only startup installs the timer and input
 * wrappers on the provided browser target. No DOM writes or CSS.
 */

export const IDLE_AFTER_MS = 5_000;
export const IDLE_FLOOR_MS = 5_000;
export const SHORT_POLL_MAX_MS = 5_000;
export const DEEP_AFTER_MS = 60_000;
export const DEEP_FLOOR_MS = 30_000;

/** Mirrors the injection's `delay > SHORT` check (NaN passes as 0). */
export function shouldPaceInterval(delayMs: number): boolean {
  return !(Number(delayMs) > SHORT_POLL_MAX_MS);
}

/** Exact tier selection in `tick()`: never shortens a module's own cadence. */
export function quietPollDelayFor(quiet: boolean, inactiveMs: number, ownMs: number): number {
  if (!quiet) {
    return ownMs;
  }
  if (inactiveMs > DEEP_AFTER_MS) {
    return Math.max(ownMs, DEEP_FLOOR_MS);
  }
  if (inactiveMs > IDLE_AFTER_MS) {
    return Math.max(ownMs, IDLE_FLOOR_MS);
  }
  return ownMs;
}

/** The browser's existing timer API, injected in tests to keep the clock isolated. */
type PacingTarget = Pick<
  Window,
  | "setInterval"
  | "clearInterval"
  | "setTimeout"
  | "clearTimeout"
  | "addEventListener"
  | "removeEventListener"
> & { WebSocket?: typeof WebSocket };

type PacedPoll = {
  id: number;
  fn: (...args: unknown[]) => void;
  ms: number;
  args: unknown[];
  timer: number;
  due: number;
};

/** Native counterpart of the legacy quiet short-timer wrapper. */
export function installQuietPacing(
  target: PacingTarget,
  isQuiet: () => boolean,
): { wake: (leavingMetre?: boolean) => void; dispose: () => void } {
  const nativeSetInterval = target.setInterval;
  const nativeClearInterval = target.clearInterval;
  const nativeSetTimeout = target.setTimeout;
  const nativeClearTimeout = target.clearTimeout;
  const polls = new Map<number, PacedPoll>();
  let nextId = 0x40000000;
  let lastActive = Date.now();
  const arm = (poll: PacedPoll, delay: number): void => {
    poll.due = Date.now() + delay;
    poll.timer = nativeSetTimeout.call(
      target,
      () => {
        if (!polls.has(poll.id)) {
          return;
        }
        arm(poll, quietPollDelayFor(isQuiet(), Date.now() - lastActive, poll.ms));
        poll.fn.apply(target, poll.args);
      },
      delay,
    );
  };
  const setInterval = (fn: TimerHandler, ms?: number, ...args: unknown[]): number => {
    const delay = Math.max(0, Number(ms) || 0);
    if (typeof fn !== "function" || !shouldPaceInterval(delay)) {
      return nativeSetInterval.call(target, fn, ms, ...args);
    }
    const poll: PacedPoll = {
      id: ++nextId,
      fn: fn as PacedPoll["fn"],
      ms: delay,
      args,
      timer: 0,
      due: 0,
    };
    polls.set(poll.id, poll);
    arm(poll, delay);
    return poll.id;
  };
  function clearPaced(native: typeof nativeClearTimeout) {
    return (id?: number): void => {
      const poll = id === undefined ? undefined : polls.get(id);
      if (!poll) {
        native.call(target, id);
        return;
      }
      polls.delete(poll.id);
      nativeClearTimeout.call(target, poll.timer);
    };
  }
  const clearInterval = clearPaced(nativeClearInterval);
  const clearTimeout = clearPaced(nativeClearTimeout);
  target.setInterval = setInterval;
  target.clearInterval = clearInterval;
  target.clearTimeout = clearTimeout;

  const wake = (leavingMetre = false): void => {
    const wasIdle = leavingMetre || (isQuiet() && Date.now() - lastActive > IDLE_AFTER_MS);
    lastActive = Date.now();
    if (!wasIdle) {
      return;
    }
    for (const poll of polls.values()) {
      if (poll.due - lastActive > poll.ms) {
        nativeClearTimeout.call(target, poll.timer);
        arm(poll, 0);
      }
    }
  };
  const activity = () => wake();
  const inputs = [
    "pointerdown",
    "pointermove",
    "keydown",
    "wheel",
    "touchstart",
    "focusin",
    "visibilitychange",
  ];
  for (const type of inputs) {
    target.addEventListener(type, activity, { capture: true, passive: true });
  }
  const gatewayActivity = (event: Event) => {
    const detail = (event as CustomEvent<{ event?: string }>).detail;
    if (detail?.event === "chat" || detail?.event === "agent") {
      wake();
    }
  };
  target.addEventListener("pinkie:gateway-event", gatewayActivity);
  // The native gateway may not publish the DOM event. Cheaply discard frames
  // without the activity discriminator before parsing; do not decode large
  // chat payloads a second time solely to wake the poll scheduler. The gateway's
  // canonical event envelope writes type and event before its payload.
  const isChatActivityFrame = (raw: unknown): boolean => {
    if (typeof raw !== "string") {
      return false;
    }
    const prefix = raw.slice(0, 4096);
    if (!/"event"\s*:\s*"(?:chat|agent)"/.test(prefix) || !/"type"\s*:\s*"event"/.test(prefix)) {
      return false;
    }
    if (raw.length > 1_048_576) {
      return /^\s*\{\s*"type"\s*:\s*"event"\s*,\s*"event"\s*:\s*"(?:chat|agent)"\s*,/.test(prefix);
    }
    try {
      const frame = JSON.parse(raw) as { type?: unknown; event?: unknown } | null;
      return frame?.type === "event" && (frame.event === "chat" || frame.event === "agent");
    } catch {
      return false;
    }
  };
  const NativeSocket = target.WebSocket;
  let disposed = false;
  const socketProxy =
    typeof NativeSocket === "function"
      ? new Proxy(NativeSocket, {
          construct(ctor, args, newTarget) {
            const socket = Reflect.construct(ctor, args, newTarget) as WebSocket;
            socket.addEventListener("message", (event: MessageEvent) => {
              if (!disposed && isChatActivityFrame(event.data)) {
                wake();
              }
            });
            return socket;
          },
        })
      : undefined;
  if (socketProxy) {
    target.WebSocket = socketProxy;
  }
  return {
    wake,
    dispose() {
      disposed = true;
      for (const poll of polls.values()) {
        nativeClearTimeout.call(target, poll.timer);
      }
      polls.clear();
      for (const type of inputs) {
        target.removeEventListener(type, activity, true);
      }
      target.removeEventListener("pinkie:gateway-event", gatewayActivity);
      if (target.setInterval === setInterval) {
        target.setInterval = nativeSetInterval;
      }
      if (target.clearInterval === clearInterval) {
        target.clearInterval = nativeClearInterval;
      }
      if (target.clearTimeout === clearTimeout) {
        target.clearTimeout = nativeClearTimeout;
      }
      if (socketProxy && NativeSocket && target.WebSocket === socketProxy) {
        target.WebSocket = NativeSocket;
      }
    },
  };
}
