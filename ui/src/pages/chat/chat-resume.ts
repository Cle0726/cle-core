/**
 * K6 chat-resume: foreground / reconnect recovery for the Control UI chat pane.
 *
 * HARD RULE (also covered by chat-resume.test.ts):
 * Recovery only re-fetches the current session history. It must NEVER
 * synthesize a click on any stop button (`[aria-label*="停止"]`,
 * `[aria-label*="Stop"]`, `.chat-composer__stop`, `.chat-send-btn--stop`, …)
 * and must NEVER abort an in-flight run. When the app is backgrounded the
 * model usually keeps running on the gateway; a synthetic stop would turn a
 * healthy generation into an aborted one. There is no stop/abort code path in
 * this module at all.
 *
 * This module adds no CSS, no `light-dark()` usage, and no new `window.__*`
 * globals. The only global it reads is the legacy resume registry
 * (`__pinkieActiveChatRuns`) used purely as a coexistence guard: while the
 * legacy `laolao-resume.js` injection is active, this controller yields so the
 * two recovery paths never double-fetch the same session.
 */

export const MIN_RESUME_GAP_MS = 1500;
export const DEFAULT_SILENT_RUN_THRESHOLD_MS = 30_000;

export type ChatResumeReason = "visibility" | "pageshow" | "online" | "reconnect";

export interface ChatResumeOptions {
  /** True when this pane is the active pane (split layouts have several). */
  isActive: () => boolean;
  /** Current pane session key; an empty value disables recovery. */
  getSessionKey: () => string;
  /** Live gateway connection state. */
  isConnected: () => boolean;
  /** Re-fetch the current session history. Must never stop or abort a run. */
  reloadCurrentSession: (sessionKey: string) => void | Promise<unknown>;
  /** Optional: whether the pane currently has a run in flight. */
  isRunActive?: () => boolean;
  /** Optional: last stream activity timestamp for the silent-run heuristic. */
  getLastActivityAt?: () => number | null;
  /** Optional coexistence guard override (tests). */
  isLegacyResumeActive?: () => boolean;
  /** Optional visibility source override (tests). */
  visibilityState?: () => DocumentVisibilityState;
  /** Optional clock override (tests). */
  now?: () => number;
  minResumeGapMs?: number;
  silentRunThresholdMs?: number;
  document?: Document;
  window?: Window;
}

export interface ChatResumeController {
  start: () => void;
  dispose: () => void;
  onConnectionChange: (connected: boolean) => void;
}

/** A controller that can also be invoked directly as its cleanup function. */
export type ChatResumeHandle = ChatResumeController & (() => void);

type ResumeInFlight = { key: string; token: number };

function defaultLegacyResumeActive(): boolean {
  return (
    typeof globalThis !== "undefined" &&
    Boolean((globalThis as { __pinkieActiveChatRuns?: unknown }).__pinkieActiveChatRuns)
  );
}

function defaultVisibilityState(): DocumentVisibilityState {
  return typeof document !== "undefined" ? document.visibilityState : "visible";
}

export function createChatResumeController(options: ChatResumeOptions): ChatResumeController {
  const doc = options.document ?? (typeof document !== "undefined" ? document : undefined);
  const win = options.window ?? (typeof window !== "undefined" ? window : undefined);
  const now = options.now ?? (() => Date.now());
  const visibilityState = options.visibilityState ?? defaultVisibilityState;
  const isLegacyResumeActive = options.isLegacyResumeActive ?? defaultLegacyResumeActive;
  const minResumeGapMs = options.minResumeGapMs ?? MIN_RESUME_GAP_MS;
  const silentRunThresholdMs = options.silentRunThresholdMs ?? DEFAULT_SILENT_RUN_THRESHOLD_MS;

  let started = false;
  let disposed = false;
  let connected: boolean | null = null;
  let hasConnectedOnce = false;
  let disconnected = false;
  let wasOffline = false;
  let hiddenSince: number | null = null;
  let lastResumeAt = Number.NEGATIVE_INFINITY;
  let inFlight: ResumeInFlight | null = null;
  let requestToken = 0;

  const shouldResumeNow = (): boolean => {
    if (hiddenSince !== null || disconnected || wasOffline) {
      return true;
    }
    if (options.isRunActive?.() !== true) {
      return false;
    }
    const lastActivityAt = options.getLastActivityAt?.();
    return typeof lastActivityAt === "number" && now() - lastActivityAt >= silentRunThresholdMs;
  };

  const attemptResume = (_reason: ChatResumeReason): void => {
    if (disposed || started === false || isLegacyResumeActive()) {
      return;
    }
    if (!options.isActive()) {
      return;
    }
    const sessionKey = options.getSessionKey().trim();
    if (!sessionKey) {
      return;
    }
    // Zero requests while the document is hidden: the next foreground event
    // performs the single catch-up fetch.
    if (visibilityState() === "hidden") {
      return;
    }
    if (!options.isConnected()) {
      return;
    }
    if (!shouldResumeNow()) {
      return;
    }
    // Deduplicate per session: one in-flight recovery per session key.
    if (inFlight?.key === sessionKey) {
      return;
    }
    const at = now();
    if (at - lastResumeAt < minResumeGapMs) {
      return;
    }
    hiddenSince = null;
    disconnected = false;
    wasOffline = false;
    lastResumeAt = at;
    const token = ++requestToken;
    inFlight = { key: sessionKey, token };
    try {
      const result = options.reloadCurrentSession(sessionKey);
      if (result && typeof (result as PromiseLike<unknown>).then === "function") {
        void Promise.resolve(result)
          .catch(() => undefined)
          .finally(() => {
            if (inFlight?.token === token) {
              inFlight = null;
            }
          });
      } else if (inFlight?.token === token) {
        inFlight = null;
      }
    } catch {
      if (inFlight?.token === token) {
        inFlight = null;
      }
    }
  };

  const handleVisibilityChange = (): void => {
    if (disposed) {
      return;
    }
    if (visibilityState() === "hidden") {
      if (hiddenSince === null) {
        hiddenSince = now();
      }
      return;
    }
    attemptResume("visibility");
  };

  const handlePageShow = (event: Event): void => {
    // Only bfcache restores: a normal pageshow must not trigger a reload.
    if ((event as PageTransitionEvent).persisted !== true) {
      return;
    }
    // A persisted pageshow means the page was frozen/hidden by definition.
    if (hiddenSince === null) {
      hiddenSince = now();
    }
    attemptResume("pageshow");
  };

  const handleOnline = (): void => {
    wasOffline = true;
    attemptResume("online");
  };

  const handleOffline = (): void => {
    wasOffline = true;
  };

  const start = (): void => {
    if (started || disposed) {
      return;
    }
    started = true;
    if (visibilityState() === "hidden") {
      hiddenSince = now();
    }
    doc?.addEventListener("visibilitychange", handleVisibilityChange);
    win?.addEventListener("pageshow", handlePageShow);
    win?.addEventListener("online", handleOnline);
    win?.addEventListener("offline", handleOffline);
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    doc?.removeEventListener("visibilitychange", handleVisibilityChange);
    win?.removeEventListener("pageshow", handlePageShow);
    win?.removeEventListener("online", handleOnline);
    win?.removeEventListener("offline", handleOffline);
    inFlight = null;
  };

  const onConnectionChange = (next: boolean): void => {
    if (disposed) {
      return;
    }
    const previous = connected;
    connected = next;
    if (next) {
      // Only a reconnect after this controller already observed a live
      // connection is a recovery trigger; the initial connect is not.
      if (previous === false && hasConnectedOnce) {
        disconnected = true;
        attemptResume("reconnect");
      }
      hasConnectedOnce = true;
      return;
    }
    if (previous === true) {
      // connected: true -> false. Remember the outage until a recovery runs.
      disconnected = true;
    }
  };

  return { start, dispose, onConnectionChange };
}

/**
 * Start the resume controller and return a callable cleanup handle. Calling
 * the handle (or `handle.dispose()`) removes every listener.
 */
export function startChatResume(options: ChatResumeOptions): ChatResumeHandle {
  const controller = createChatResumeController(options);
  controller.start();
  const cleanup = (): void => controller.dispose();
  return Object.assign(cleanup, {
    start: controller.start,
    dispose: controller.dispose,
    onConnectionChange: controller.onConnectionChange,
  });
}
