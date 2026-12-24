/**
 * K6-15 native run-notify runtime controller.
 *
 * Drives the already-merged pure rules in `./run-notify-helpers.ts` with live
 * gateway events, mirroring the `chat-resume.ts` / `process-card-controller.ts`
 * controller pattern. This module owns the per-run bookkeeping (which sessions
 * are running, which runs were already announced, run start times) and emits
 * render-ready snapshots for the hosting component to paint.
 *
 * Scope, deliberately identical to K6-12c: ZERO DOM mutations, ZERO CSS, ZERO
 * `window.__*` globals, ZERO system-notification calls. Painting the sidebar
 * `data-pinkie-run` attribute, the document title prefix, the native attention
 * call and the system notification belongs to the hosting layer (app-sidebar /
 * chat-pane), which is a separate, visually-verifiable follow-up.
 *
 * Behavior contract is migrated from super-pinkie `ui/injections/laolao-run-notify.js`:
 * - only the five main session agents count, subagents never notify;
 * - `lifecycle end` waits 2.5s for the chat `final` (which carries the reply
 *   text) before falling back to a "done" reminder;
 * - one reminder per `${sessionKey}|${runId}`;
 * - `pinkie:run-recovered` replays the same rules for runs that ended while
 *   the gateway was offline, using the carried-over `startedAt`.
 */

import {
  RUN_NOTIFY_BODY,
  decideRunNotify,
  isRunNotifySessionKey,
  notifyTextOf,
  stripTitlePrefix,
  takeNotifyPrefs,
  type NotifyPrefs,
  type RunNotifyBodyKind,
  type RunNotifyDecision,
  type RunNotifyOutcome,
  type RunNotifyPrefs,
} from "./run-notify-helpers.ts";

/** How long `lifecycle end` waits for the chat `final` that carries the text. */
export const RUN_NOTIFY_END_GRACE_MS = 2500;
/** Marks older than this are pruned so a long-lived page cannot leak memory. */
export const RUN_NOTIFY_TOLD_LIMIT = 200;

export type RunNotifyMark = "running" | "unread" | "attention";

export type RunNotifyTimerHandle = unknown;

export type RunNotifyDeps = {
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => RunNotifyTimerHandle;
  clearTimeout?: (handle: RunNotifyTimerHandle) => void;
};

export type RunNotifyGatewayPayload = {
  sessionKey?: unknown;
  runId?: unknown;
  stream?: unknown;
  state?: unknown;
  data?: Record<string, unknown> | null;
  message?: unknown;
};

export type RunNotifyRecoveryDetail = {
  sessionKey?: unknown;
  runId?: unknown;
  outcome?: unknown;
  text?: unknown;
  startedAt?: unknown;
};

export type RunNotifySnapshot = {
  /** sessionKey -> sidebar mark. Only sessions with a mark appear. */
  marks: Readonly<Record<string, RunNotifyMark>>;
  /** Container title prefix (`"✓ "`, `"! "`, `"? "`) or "" when clear. */
  titlePrefix: string;
  /** Session whose run just triggered a one-shot attention pulse. */
  attention: { sessionKey: string; outcome: RunNotifyOutcome } | null;
  /** System notification the host may deliver, already de-duplicated. */
  notification: { sessionKey: string; title: string; body: string } | null;
};

export type RunNotifySnapshotListener = (snapshot: RunNotifySnapshot) => void;

export type RunNotifyControllerApi = {
  /** Feed one gateway event (`pinkie:gateway-event` detail). */
  handleGatewayEvent: (eventName: string, payload: RunNotifyGatewayPayload | null) => void;
  /** Feed one `pinkie:run-recovered` detail. */
  handleRunRecovered: (detail: RunNotifyRecoveryDetail | null) => void;
  /** The user came back / opened a session: clear its non-running mark. */
  viewed: (sessionKey: string) => void;
  /** Replace the list/title/system switches. */
  setPrefs: (next: Partial<RunNotifyPrefs>) => void;
  /** Replace the notify switches (pinkie.prefs.notify). */
  setNotifyPrefs: (value: unknown) => void;
  /** Current marks, title prefix and last one-shot effects. */
  getSnapshot: () => RunNotifySnapshot;
  /** Start time of the session's current run, or 0 when it is not running. */
  getRunStartedAt: (sessionKey: string) => number;
  /** Re-run the "already told" pruning; returns how many entries were dropped. */
  pruneTold: () => number;
  dispose: () => void;
};

export type RunNotifyControllerOptions = RunNotifyDeps & {
  isVisible?: () => boolean;
  /** Session the user is currently looking at (route `?session=`). */
  getCurrentSession?: () => string;
  /** Session name for the notification title; falls back to a neutral name. */
  getSessionName?: (sessionKey: string) => string;
  prefs?: Partial<RunNotifyPrefs>;
  notifyPrefs?: Partial<NotifyPrefs>;
  onChange?: RunNotifySnapshotListener;
  /** One-shot effect: deliver exactly one system notification per finished run. */
  onNotify?: (notification: { sessionKey: string; title: string; body: string }) => void;
  /** One-shot effect: ask the host to nudge the window once per finished run. */
  onAttention?: (attention: { sessionKey: string; outcome: RunNotifyOutcome }) => void;
};

const EMPTY_TITLE_PREFIX = "";

function cleanString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function createRunNotifyController(
  options: RunNotifyControllerOptions = {},
): RunNotifyControllerApi {
  const now = options.now ?? (() => Date.now());
  const setTimeoutFn =
    options.setTimeout ??
    ((fn: () => void, ms: number) =>
      globalThis.setTimeout(fn, ms) as unknown as RunNotifyTimerHandle);
  const clearTimeoutFn =
    options.clearTimeout ??
    ((handle: RunNotifyTimerHandle) => {
      globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>);
    });
  const isVisible = options.isVisible ?? (() => true);
  const getCurrentSession = options.getCurrentSession ?? (() => "");
  const getSessionName = options.getSessionName ?? (() => "碧琪");
  const onChange = options.onChange;
  const onNotify = options.onNotify;
  const onAttention = options.onAttention;

  let prefs: RunNotifyPrefs = { list: true, title: true, system: true, ...options.prefs };
  let notifyPrefs: NotifyPrefs = { done: true, waiting: true, ...options.notifyPrefs };
  let titlePrefix = EMPTY_TITLE_PREFIX;
  let attention: RunNotifySnapshot["attention"] = null;
  let notification: RunNotifySnapshot["notification"] = null;
  let disposed = false;

  const runs = new Map<string, { runId: string; startedAt: number }>();
  const marks = new Map<string, RunNotifyMark>();
  const told = new Set<string>();
  const pendingEnd = new Map<string, RunNotifyTimerHandle>();

  const snapshot = (): RunNotifySnapshot => ({
    marks: prefs.list ? Object.fromEntries(marks) : {},
    titlePrefix,
    attention: attention ? { ...attention } : null,
    notification: notification ? { ...notification } : null,
  });

  const emit = (): void => {
    if (!disposed) {
      onChange?.(snapshot());
    }
  };

  const setMark = (key: string, mark: RunNotifyMark | null): void => {
    if (mark) {
      marks.set(key, mark);
    } else {
      marks.delete(key);
    }
  };

  const clearTitle = (): void => {
    titlePrefix = EMPTY_TITLE_PREFIX;
  };

  function viewing(key: string): boolean {
    return isVisible() && key === getCurrentSession();
  }

  function settle(
    key: string,
    runId: string,
    outcome: RunNotifyOutcome,
    text: unknown,
    carriedStart = 0,
  ): void {
    const run = runs.get(key);
    // A delayed final/error/recovery may belong to the previous run in this
    // session. It must not clear the current mark or the current end timer.
    if (outcome !== "ask" && staleTerminal(key, runId)) {
      return;
    }
    const id = runId || run?.runId || "";
    const token = `${key}|${id}`;
    const already = told.has(token);
    const startedAt = run?.startedAt || Number(carriedStart) || 0;
    const durationMs = startedAt ? Math.max(0, now() - startedAt) : 0;
    if (outcome !== "ask") {
      clearPendingEnd(key);
      runs.delete(key);
    }
    if (already) {
      if (outcome !== "ask" && marks.get(key) === "running") {
        setMark(key, viewing(key) ? null : "unread");
      }
      emit();
      return;
    }
    const plan = decideRunNotify({
      outcome,
      isVisible: isVisible(),
      isCurrent: key === getCurrentSession(),
      durationMs,
      prefs,
      notify: notifyPrefs,
    });
    if (viewing(key)) {
      if (outcome !== "ask") {
        if (id) {
          told.add(token);
          pruneTold();
        }
        setMark(key, null);
      }
      emit();
      return;
    }
    told.add(token);
    if (told.size > RUN_NOTIFY_TOLD_LIMIT) {
      const oldest = told.values().next().value;
      if (oldest !== undefined) {
        told.delete(oldest);
      }
    }
    setMark(key, plan.list as RunNotifyMark | null);
    if (plan.title) {
      titlePrefix = plan.title;
    }
    attention = plan.attention ? { sessionKey: key, outcome } : null;
    notification = plan.system
      ? {
          sessionKey: key,
          title: getSessionName(key),
          body: RUN_NOTIFY_BODY[outcome](cleanString(text)),
        }
      : null;
    // One-shot side effects fire at settle time, never on subsequent snapshots.
    if (attention && onAttention) {
      onAttention(attention);
    }
    if (notification && onNotify) {
      onNotify(notification);
    }
    emit();
  }

  function start(key: string, runId: string): void {
    const run = runs.get(key);
    if (!run || (runId && run.runId && run.runId !== runId && !told.has(`${key}|${run.runId}`))) {
      // Cancel any grace timer belonging to the previous run before replacing it.
      clearPendingEnd(key);
      runs.set(key, { runId: runId || "", startedAt: now() });
    } else if (runId && !run.runId) {
      run.runId = runId;
    }
    setMark(key, prefs.list ? "running" : null);
    emit();
  }

  function staleTerminal(key: string, runId: string): boolean {
    const currentId = runs.get(key)?.runId;
    return Boolean(runId && currentId && currentId !== runId);
  }

  function clearPendingEnd(key: string): void {
    const handle = pendingEnd.get(key);
    if (handle === undefined) {
      return;
    }
    clearTimeoutFn(handle);
    pendingEnd.delete(key);
  }

  function handleLifecycle(key: string, runId: string, data: Record<string, unknown>): void {
    const phase = cleanString(data.phase);
    if (phase === "start") {
      start(key, runId);
      return;
    }
    if (phase === "error") {
      settle(key, runId, "error", "");
      return;
    }
    if (phase === "end" && !staleTerminal(key, runId)) {
      // The chat `final` carries the reply text and normally arrives right
      // after; wait for it, then fall back to a "done" reminder.
      clearPendingEnd(key);
      const aborted = data.aborted === true || /abort|error/i.test(cleanString(data.stopReason));
      const handle = setTimeoutFn(() => {
        // A canceled callback can already be queued. Never let it consume a
        // newer timer for the same session.
        if (pendingEnd.get(key) !== handle) {
          return;
        }
        pendingEnd.delete(key);
        if (runs.has(key)) {
          settle(key, runId, aborted ? "error" : "done", "");
        }
      }, RUN_NOTIFY_END_GRACE_MS);
      pendingEnd.set(key, handle);
    }
  }

  function handleGatewayEvent(eventName: string, payload: RunNotifyGatewayPayload | null): void {
    if (disposed || !payload) {
      return;
    }
    const key = cleanString(payload.sessionKey);
    if (!isRunNotifySessionKey(key)) {
      return;
    }
    const data = payload.data && typeof payload.data === "object" ? payload.data : {};
    const runId = cleanString(payload.runId);
    const stream = cleanString(payload.stream);
    if (eventName === "agent" || eventName === "session.tool") {
      if (stream === "lifecycle") {
        handleLifecycle(key, runId, data);
        return;
      }
      if (!runs.has(key) && ["thinking", "assistant", "tool"].includes(stream)) {
        start(key, runId);
      }
      const toolName = cleanString(data.name) || cleanString(data.toolName);
      if (stream === "tool" && data.phase === "start" && toolName === "ask_user") {
        const args =
          data.args && typeof data.args === "object" ? (data.args as Record<string, unknown>) : {};
        settle(key, runId, "ask", cleanString(args.question) || cleanString(args.prompt));
      }
      return;
    }
    if (/^(?:exec|plugin)\.approval\.requested$/.test(eventName)) {
      settle(key, runId, "ask", "碧琪想跑一条命令，等你点头");
      return;
    }
    if (
      eventName === "chat" &&
      ["final", "error", "aborted"].includes(cleanString(payload.state))
    ) {
      if (payload.state === "final") {
        settle(key, runId, "done", notifyTextOf(payload.message));
      } else {
        settle(key, runId, "error", "");
      }
    }
  }

  function handleRunRecovered(detail: RunNotifyRecoveryDetail | null): void {
    if (disposed || !detail) {
      return;
    }
    const key = cleanString(detail.sessionKey);
    if (!isRunNotifySessionKey(key)) {
      return;
    }
    const outcome: RunNotifyOutcome = detail.outcome === "error" ? "error" : "done";
    settle(key, cleanString(detail.runId), outcome, detail.text, Number(detail.startedAt) || 0);
  }

  function viewed(sessionKey: string): void {
    if (disposed) {
      return;
    }
    if (isVisible()) {
      clearTitle();
    }
    if (sessionKey && marks.get(sessionKey) !== "running") {
      setMark(sessionKey, null);
    }
    emit();
  }

  function setPrefs(next: Partial<RunNotifyPrefs>): void {
    prefs = { ...prefs, ...next };
    if (!prefs.title) {
      clearTitle();
    }
    emit();
  }

  function setNotifyPrefs(value: unknown): void {
    notifyPrefs = takeNotifyPrefs(value, notifyPrefs);
    emit();
  }

  function pruneTold(): number {
    const overflow = told.size - RUN_NOTIFY_TOLD_LIMIT;
    if (overflow <= 0) {
      return 0;
    }
    let dropped = 0;
    for (const token of told) {
      if (dropped >= overflow) {
        break;
      }
      told.delete(token);
      dropped += 1;
    }
    return dropped;
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    for (const handle of pendingEnd.values()) {
      clearTimeoutFn(handle);
    }
    pendingEnd.clear();
    if (onChange) {
      onChange({ marks: {}, titlePrefix: EMPTY_TITLE_PREFIX, attention: null, notification: null });
    }
  }

  return {
    handleGatewayEvent,
    handleRunRecovered,
    viewed,
    setPrefs,
    setNotifyPrefs,
    getSnapshot: snapshot,
    getRunStartedAt: (sessionKey: string) => runs.get(sessionKey)?.startedAt ?? 0,
    pruneTold,
    dispose,
  };
}

export { stripTitlePrefix, RUN_NOTIFY_BODY, type RunNotifyBodyKind, type RunNotifyDecision };
