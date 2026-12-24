/**
 * K6: native wiring of super-pinkie `ui/injections/laolao-queue-steer.js`.
 *
 * The legacy injection listened on `document` (capture) for Enter / send /
 * queue-row "Steer" clicks, polled the DOM every second and patched the
 * composer by hand. Natively the chat pane calls in directly instead:
 *
 * - `interceptSend(send)` wraps the composer's `onSend` (Enter and the send
 *   button both end there). While a run is busy and the follow-up mode is
 *   "立即追加", the normal send enqueues the message, then that exact new item
 *   is delegated to the existing native steer action on the same tracked run.
 *   It never aborts the run or retries as a new send. "结束后发" keeps queue
 *   semantics;
 * - `steer(id)` from the explicit classic queue row's "立即追加这条消息" button
 *   preserves its existing interrupt-then-send behavior for that queued item;
 * - `view()` per render — the composer draws the "立即追加 / 结束后发" toggle,
 *   the send button's queue state and the row labels from it;
 * - `tick()` on a timer — prunes delivered steers only, never sends.
 *
 * Explicit interrupt-then-send reuses the native queue: the chosen message
 * is moved to the queue front, the run is aborted, and once the run is
 * terminal that one item is sent by id (`retryQueuedChatMessage`). If
 * the terminal-event queue flush reaches it first, it is not sent again. If
 * the run does not settle in time, the item simply stays queued (sent after
 * the run) and a toast says so. Interrupts run one at a time; nothing here
 * calls chat.send itself. While the legacy injection is still on the page
 * (`window.__laolaoQueueSteer`) this module stands down completely. It
 * installs no globals and no DOM observers. Pane cleanup calls `dispose()`:
 * in-flight settle polling stops and nothing is sent after it.
 */

import {
  QueueSteerController,
  matchesQueueItemSession,
  nativeQueueItemInFlight,
  type ChatPane as QueueSteerPane,
  type ChatQueueItem,
  type FollowUpMode,
  type QueueRecoveryBridge,
} from "../../lib/composer-extensions/queue-steer.ts";

type Scope = Record<string, unknown>;

type MetreSteer = (id: string) => Promise<unknown> | undefined;
const nativeMetreSteers = new WeakMap<HTMLElement, MetreSteer>();
const pendingMetreSteers = new WeakMap<
  QueueSteerPane,
  {
    state: NonNullable<QueueSteerPane["state"]>;
    sessionKey: string | undefined;
    sessionId: string | undefined;
    byId: Map<string, Promise<void>>;
  }
>();

/**
 * The compact Metre queue uses in-run steering, not the interrupt-then-send
 * behavior offered by the classic composer. Prefer the existing Product API
 * when callable; otherwise use the pane's registered native controller.
 * An ambiguous rejection never retries through the other owner.
 */
export function steerQueuedFromMetre(
  pane: HTMLElement,
  id: string,
  scope: object = globalThis,
): Promise<void> {
  const target = pane as QueueSteerPane & { active?: boolean };
  const state = target.state;
  if (!state || target.active === false) {
    return Promise.resolve();
  }
  const sessionKey = state.sessionKey;
  const sessionId = state.currentSessionId;
  const rows = (state.chatQueue ?? []).filter((item) => item.id === id);
  if (rows.length !== 1 || !matchesQueueItemSession(rows[0], sessionKey)) {
    return Promise.resolve();
  }
  const isCurrent = () =>
    target.active !== false &&
    target.state === state &&
    state.sessionKey === sessionKey &&
    state.currentSessionId === sessionId;
  let pending = pendingMetreSteers.get(target);
  if (
    !pending ||
    pending.state !== state ||
    pending.sessionKey !== sessionKey ||
    pending.sessionId !== sessionId
  ) {
    pending = { state, sessionKey, sessionId, byId: new Map() };
    pendingMetreSteers.set(target, pending);
  }
  const { byId } = pending;
  const existing = byId.get(id);
  if (existing) {
    return existing;
  }
  let complete!: () => void;
  const task = new Promise<void>((resolve) => {
    complete = resolve;
  });
  byId.set(id, task);
  // Reserve the ID before invoking either owner, including a synchronously
  // re-entrant callback. Legacy callers keep their synchronous dispatch.
  void (async () => {
    try {
      if (!isCurrent() || !state.chatQueue?.includes(rows[0])) {
        return;
      }
      const legacy = (scope as Scope)["__laolaoQueueSteer"] as
        | {
            steerQueued?: (
              pane: HTMLElement,
              id: string,
              options: { automatic: boolean },
            ) => unknown;
          }
        | undefined;
      if (typeof legacy?.steerQueued === "function") {
        await legacy.steerQueued(pane, id, { automatic: false });
      } else {
        const native = nativeMetreSteers.get(pane);
        if (native) {
          await native(id);
        } else {
          notifyQueueSteer("暂时无法插话，这条消息仍在队列里。", scope);
        }
      }
    } catch {
      if (isCurrent()) {
        // A rejected owner may already have submitted the request. Do not
        // retry through the other owner or claim delivery was confirmed.
        try {
          notifyQueueSteer("暂时没能确认追加结果，请核对消息后再试。", scope);
        } catch {
          // A host toast failure must not turn an ambiguous send into a retry.
        }
      }
    } finally {
      byId.delete(id);
      complete();
    }
  })();
  return task;
}

/** True while the legacy `laolao-queue-steer.js` injection is installed. */
export function isLegacyQueueSteerInstalled(scope: object = globalThis): boolean {
  const legacy = (scope as Scope)["__laolaoQueueSteer"];
  return typeof legacy === "object" && legacy !== null;
}

/**
 * Delivery-receipt bridge, resolved at call time: whichever of legacy
 * `laolao-resume.js` or native `chat-resume.ts` owns `__laolaoQueueRecovery`
 * answers, exactly as the legacy injection read it. Read-only.
 */
export function lazyQueueRecoveryBridge(scope: object = globalThis): QueueRecoveryBridge {
  const current = (): QueueRecoveryBridge | undefined => {
    const value = (scope as Scope)["__laolaoQueueRecovery"];
    return typeof value === "object" && value !== null ? (value as QueueRecoveryBridge) : undefined;
  };
  return {
    isDelivered: (item, messages) => {
      const fn = current()?.isDelivered;
      return typeof fn === "function" ? fn(item, messages) : false;
    },
    recover: async (pane, reason) => {
      const fn = current()?.recover;
      return typeof fn === "function" ? await fn(pane, reason) : null;
    },
    pruneDelivered: async (pane) => {
      const fn = current()?.pruneDelivered;
      return typeof fn === "function" ? await fn(pane) : [];
    },
  };
}

/** Same toast route as the legacy injection (`__laolaoToast`, else `laolao:toast`). */
export function notifyQueueSteer(message: string, scope: object = globalThis): void {
  const toast = (scope as Scope)["__laolaoToast"];
  if (typeof toast === "function") {
    (toast as (message: string) => void)(message);
    return;
  }
  const target = scope as Partial<EventTarget>;
  if (typeof target.dispatchEvent === "function" && typeof CustomEvent === "function") {
    target.dispatchEvent(new CustomEvent("laolao:toast", { detail: { message } }));
  }
}

/** How long an interrupt waits for the aborted run to settle before giving up. */
export const INTERRUPT_SETTLE_TIMEOUT_MS = 10_000;
const INTERRUPT_POLL_MS = 50;
/** Toast when the run did not stop in time and the message falls back to the queue. */
export const INTERRUPT_TIMEOUT_NOTICE = "当前这一轮没能马上停下，这条消息改为本轮结束后发送。";
/** Toast when stopping the run or sending next failed; the message stays queued. */
export const INTERRUPT_FAILED_NOTICE = "立即追加没能完成，这条消息还在队列里。";

/** The queue-item fields interrupt-then-send reads. */
interface InterruptQueueItem extends ChatQueueItem {
  localCommandName?: string;
}

/** The slice of chat pane state interrupt-then-send reads and drives. */
interface InterruptPaneState {
  sessionKey?: string;
  currentSessionId?: string;
  chatRunId?: string | null;
  chatSending?: boolean;
  chatStream?: unknown;
  chatQueue?: InterruptQueueItem[];
  handleAbortChat?: (options?: { preserveDraft?: boolean }) => Promise<void>;
  retryQueuedChatMessage?: (id: string) => Promise<void>;
  requestUpdate?: () => void;
}

/** What the composer needs to draw the follow-up toggle and row labels. */
export interface QueueSteerView {
  mode: FollowUpMode;
  onToggle: () => void;
  /** Queue items being interrupted-then-sent: not drawn as "结束后发送" rows. */
  hiddenQueueIds: readonly string[];
}

export interface QueueSteerDiagnostics {
  ownership: "native" | "legacy" | "unsupported" | "disposed";
  pendingInterrupts: number;
}

export interface NativeQueueSteer {
  /** Read-only diagnostic seam for bundle parity; does not retry or send. */
  diagnostics(): QueueSteerDiagnostics;
  /** Null when the native layer stands down (legacy present / session not offered). */
  view(): QueueSteerView | null;
  /**
   * Wraps the composer send. Busy + "立即追加": runs `send` (which queues the
   * message natively), then steers that item into the same tracked run.
   * Otherwise it just runs `send`, preserving the queued item if there is no
   * same-run steering action or the run changed while sending.
   */
  interceptSend(send: () => unknown): Promise<void>;
  /** Queue-row button. Returns false when the caller should use the native action. */
  steer(id: string): boolean;
  /** Periodic receipt check (prune only). */
  tick(): void;
  /** Pane cleanup: stops in-flight settle polling; nothing is sent afterwards. */
  dispose(): void;
  readonly controller: QueueSteerController;
}

interface InterruptScope {
  state: InterruptPaneState | null;
  sessionKey: string | undefined;
  sessionId: string | undefined;
  hidden: Map<string, InterruptQueueItem>;
  claimed: Set<string>;
  /** Automatic steers never hide, reorder or interrupt a queued row. */
  automaticClaims: Set<string>;
  /** Keep completed claims until all overlapping composer submissions settle. */
  automaticSeen: Set<string>;
  automaticSubmissions: number;
  automaticRunId?: string | null;
  automaticRunConflict: boolean;
  chain: Promise<void>;
}

export function createNativeQueueSteer(
  pane: HTMLElement,
  options: { scope?: object; controller?: QueueSteerController; settleTimeoutMs?: number } = {},
): NativeQueueSteer {
  const scope = options.scope ?? globalThis;
  const target = pane as QueueSteerPane;
  const controller =
    options.controller ??
    new QueueSteerController({
      notify: (message) => notifyQueueSteer(message, scope),
      onQueueRecovery: lazyQueueRecoveryBridge(scope),
      renderDomControls: false,
    });
  const settleTimeoutMs = options.settleTimeoutMs ?? INTERRUPT_SETTLE_TIMEOUT_MS;
  let disposed = false;
  const active = () =>
    !disposed && !isLegacyQueueSteerInstalled(scope) && controller.isIncludedModePane(target);

  const paneState = () => (target as unknown as { state?: InterruptPaneState }).state ?? null;
  let observed: InterruptScope | undefined;
  const readScope = (): InterruptScope => {
    const state = paneState();
    const sessionKey = state?.sessionKey;
    const sessionId = state?.currentSessionId;
    if (
      !observed ||
      observed.state !== state ||
      observed.sessionKey !== sessionKey ||
      observed.sessionId !== sessionId
    ) {
      observed = {
        state,
        sessionKey,
        sessionId,
        hidden: new Map(),
        claimed: new Set(),
        automaticClaims: new Set(),
        automaticSeen: new Set(),
        automaticSubmissions: 0,
        automaticRunConflict: false,
        chain: Promise.resolve(),
      };
    }
    return observed;
  };
  const isCurrent = (intent: InterruptScope) => readScope() === intent && active();
  const queue = (intent: InterruptScope) =>
    (intent.state?.chatQueue ?? []).filter((entry) =>
      matchesQueueItemSession(entry, intent.sessionKey),
    );
  const findItem = (intent: InterruptScope, id: string) =>
    queue(intent).find((entry) => entry.id === id);
  const hasConflictingId = (intent: InterruptScope, item: InterruptQueueItem) =>
    intent.state?.chatQueue?.some((entry) => entry !== item && entry.id === item.id);
  const busy = (state: InterruptPaneState | null) =>
    Boolean(state?.chatRunId || state?.chatSending || state?.chatStream);
  const repaint = (intent: InterruptScope) => {
    intent.state?.requestUpdate?.();
    target.requestUpdate?.();
  };

  const serialize = (intent: InterruptScope, task: () => Promise<void>): Promise<void> => {
    const run = intent.chain.then(task, task);
    intent.chain = run.catch(() => undefined);
    return run;
  };

  /** The aborted run is over, or the terminal flush already took the item. */
  const settled = (intent: InterruptScope, original: InterruptQueueItem) => {
    const item = findItem(intent, original.id);
    return !busy(intent.state) || item !== original || nativeQueueItemInFlight(item);
  };
  /** Pending settle waits, so dispose() can stop their polling. */
  const waits = new Set<() => void>();
  const waitSettled = (intent: InterruptScope, original: InterruptQueueItem) =>
    new Promise<boolean>((resolve) => {
      let waited = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (value: boolean) => {
        clearTimeout(timer);
        waits.delete(stop);
        resolve(value);
      };
      const stop = () => finish(false);
      const check = () => {
        if (!isCurrent(intent)) {
          finish(false);
        } else if (settled(intent, original)) {
          finish(true);
        } else if (waited >= settleTimeoutMs) {
          finish(false);
        } else {
          waited += INTERRUPT_POLL_MS;
          timer = setTimeout(check, INTERRUPT_POLL_MS);
        }
      };
      waits.add(stop);
      check();
    });

  const moveToFront = (state: InterruptPaneState, item: InterruptQueueItem) => {
    const list = state.chatQueue;
    const index = list?.indexOf(item) ?? -1;
    if (list && index > 0) {
      state.chatQueue = [item, ...list.filter((_, i) => i !== index)];
    }
  };

  /**
   * Only the state object, selected session key and record that created the
   * intent may advance it. A switch while queueing or waiting for abort must
   * not hide, move, retry or announce the next session's card.
   */
  const interruptThenSend = async (
    intent: InterruptScope,
    original: InterruptQueueItem,
  ): Promise<void> => {
    const { id } = original;
    try {
      if (!isCurrent(intent)) {
        return;
      }
      const { state } = intent;
      const item = findItem(intent, id);
      if (
        !state ||
        item !== original ||
        hasConflictingId(intent, item) ||
        nativeQueueItemInFlight(item) ||
        !busy(state)
      ) {
        return;
      }
      moveToFront(state, item);
      intent.hidden.set(id, item);
      repaint(intent);
      if (!isCurrent(intent)) {
        return;
      }
      await state.handleAbortChat?.({ preserveDraft: true });
      if (!(await waitSettled(intent, original))) {
        if (isCurrent(intent)) {
          notifyQueueSteer(INTERRUPT_TIMEOUT_NOTICE, scope);
        }
        return;
      }
      if (!isCurrent(intent)) {
        return;
      }
      const next = findItem(intent, id);
      if (
        next === original &&
        !hasConflictingId(intent, next) &&
        !nativeQueueItemInFlight(next) &&
        !busy(state)
      ) {
        await state.retryQueuedChatMessage?.(id);
      }
    } catch {
      if (isCurrent(intent)) {
        notifyQueueSteer(INTERRUPT_FAILED_NOTICE, scope);
      }
    } finally {
      intent.claimed.delete(id);
      if (intent.hidden.delete(id) && isCurrent(intent)) {
        repaint(intent);
      }
    }
  };

  const claim = (
    intent: InterruptScope,
    original: InterruptQueueItem,
  ): Promise<void> | undefined => {
    const { id } = original;
    if (intent.claimed.has(id)) {
      return undefined;
    }
    intent.claimed.add(id);
    return serialize(intent, () => interruptThenSend(intent, original));
  };

  // This manual Metre action intentionally bypasses the classic follow-up
  // inclusion check. It retains the same native queue/recovery controller.
  const nativeMetreSteer: MetreSteer = (id) => {
    if (disposed || nativeMetreSteers.get(target) !== nativeMetreSteer) {
      return undefined;
    }
    const intent = readScope();
    const item = findItem(intent, id);
    if (!item || item.localCommandName || hasConflictingId(intent, item)) {
      return undefined;
    }
    return controller.steerQueued(target, id, { automatic: false });
  };
  nativeMetreSteers.set(target, nativeMetreSteer);

  return {
    controller,
    diagnostics() {
      const intent = readScope();
      const ownership = disposed
        ? "disposed"
        : isLegacyQueueSteerInstalled(scope)
          ? "legacy"
          : controller.isIncludedModePane(target)
            ? "native"
            : "unsupported";
      return { ownership, pendingInterrupts: ownership === "native" ? intent.claimed.size : 0 };
    },
    view() {
      if (!active()) {
        return null;
      }
      const intent = readScope();
      return {
        mode: controller.resolveFollowUpMode(target),
        onToggle: () => {
          if (!isCurrent(intent)) {
            return;
          }
          controller.toggleFollowUpMode(target);
          target.requestUpdate?.();
        },
        hiddenQueueIds: [...intent.hidden]
          .filter(([id, item]) => findItem(intent, id) === item)
          .map(([id]) => id),
      };
    },
    async interceptSend(send) {
      const intent = readScope();
      if (!active() || !busy(intent.state) || controller.resolveFollowUpMode(target) === "queue") {
        await send();
        return;
      }
      const runId = intent.state?.chatRunId;
      const before = new Set(queue(intent).map((entry) => entry.id));
      if (intent.automaticSubmissions === 0) {
        intent.automaticRunId = runId;
        intent.automaticRunConflict = false;
      } else if (runId !== intent.automaticRunId) {
        // Queue diffs from overlapping submissions under different run IDs
        // cannot prove a row belongs to either run. Leave them queued.
        intent.automaticRunConflict = true;
      }
      intent.automaticSubmissions += 1;
      try {
        await send();
        if (!isCurrent(intent)) {
          return;
        }
        const added = queue(intent).find(
          (entry) =>
            !before.has(entry.id) &&
            !entry.localCommandName &&
            !intent.claimed.has(entry.id) &&
            !intent.automaticSeen.has(entry.id) &&
            !nativeQueueItemInFlight(entry),
        );
        if (!added || hasConflictingId(intent, added)) {
          return;
        }
        // Remember completed claims for the whole overlap window. A second
        // callback whose initial queue snapshot predated this row must not
        // reclaim it, even if the first steer has already failed/settled.
        intent.automaticSeen.add(added.id);
        // A queue insertion can await a model switch. Never interrupt or steer
        // into a replacement run that started during that wait, and never fall
        // back to an ID-only send when there is no same-run steer action.
        if (
          !runId ||
          intent.automaticRunConflict ||
          intent.state?.chatRunId !== runId ||
          target.state?.connected === false ||
          !controller.nativeQueueMethod(target, "steerQueuedChatMessage")
        ) {
          notifyQueueSteer("这轮结束后发送。", scope);
          return;
        }
        // Reserve before dispatch so an explicit classic-row click cannot
        // abort/retry this item while its native receipt is still unresolved.
        intent.automaticClaims.add(added.id);
        try {
          await controller.steerQueued(target, added.id, { automatic: true });
        } finally {
          intent.automaticClaims.delete(added.id);
        }
      } finally {
        intent.automaticSubmissions -= 1;
        if (intent.automaticSubmissions === 0) {
          intent.automaticSeen.clear();
          intent.automaticRunId = undefined;
          intent.automaticRunConflict = false;
        }
      }
    },
    steer(id) {
      if (!active()) {
        return false;
      }
      const intent = readScope();
      const item = findItem(intent, id);
      if (!item) {
        // Do not fall through to an ID-only legacy caller with another session's row.
        return Boolean(intent.state?.chatQueue?.some((entry) => entry.id === id));
      }
      if (intent.automaticClaims.has(id) || nativeQueueItemInFlight(item)) {
        return true;
      }
      if (item.localCommandName || !busy(intent.state)) {
        return false;
      }
      void claim(intent, item);
      return true;
    },
    tick() {
      if (!disposed && !isLegacyQueueSteerInstalled(scope)) {
        readScope();
        void controller.pruneDelivered(target);
      }
    },
    dispose() {
      disposed = true;
      if (nativeMetreSteers.get(target) === nativeMetreSteer) {
        nativeMetreSteers.delete(target);
      }
      // Each stop() removes itself; deleting the visited entry is safe for a Set.
      for (const stop of waits) {
        stop();
      }
      observed?.hidden.clear();
      observed?.claimed.clear();
      observed?.automaticClaims.clear();
      observed?.automaticSeen.clear();
    },
  };
}
