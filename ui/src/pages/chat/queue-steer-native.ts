/**
 * K6: native wiring of super-pinkie `ui/injections/laolao-queue-steer.js`.
 *
 * The legacy injection listened on `document` (capture) for Enter / send /
 * queue-row "Steer" clicks, polled the DOM every second and patched the
 * composer by hand. Natively the chat pane calls in directly instead:
 *
 * - `interceptSend(send)` wraps the composer's `onSend` (Enter and the send
 *   button both end there). While a run is busy and the follow-up mode is
 *   "立即追加", the send interrupts the current run right away (the native stop
 *   path, `chat.abort`; output and tool results already on the timeline stay)
 *   and the message goes out as the next run — no waiting for the current
 *   step to finish (user ruling 12-07 20:44). "结束后发" keeps queue semantics;
 * - `steer(id)` from the queue row's "立即追加这条消息" button: the same
 *   interrupt-then-send for that queued item;
 * - `view()` per render — the composer draws the "立即追加 / 结束后发" toggle,
 *   the send button's queue state and the row labels from it;
 * - `tick()` on a timer — prunes delivered steers only, never sends.
 *
 * Interrupt-then-send reuses the native queue: the normal send enqueues the
 * message, it is moved to the queue front, the run is aborted, and once the
 * run is terminal that one item is sent by id (`retryQueuedChatMessage`). If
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
  type ChatPane as QueueSteerPane,
  type FollowUpMode,
  type QueueRecoveryBridge,
} from "../../lib/composer-extensions/queue-steer.ts";

type Scope = Record<string, unknown>;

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
interface InterruptQueueItem {
  id: string;
  localCommandName?: string;
  pendingRunId?: string;
  sendState?: string;
}

/** The slice of chat pane state interrupt-then-send reads and drives. */
interface InterruptPaneState {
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

export interface NativeQueueSteer {
  /** Null when the native layer stands down (legacy present / session not offered). */
  view(): QueueSteerView | null;
  /**
   * Wraps the composer send. Busy + "立即追加": runs `send` (which queues the
   * message natively), then interrupts the run and sends that message next.
   * Otherwise it just runs `send`.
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

function isInFlight(item: InterruptQueueItem): boolean {
  return (
    Boolean(item.pendingRunId) || item.sendState === "sending" || item.sendState === "waiting-model"
  );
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
  const queue = () => paneState()?.chatQueue ?? [];
  const findItem = (id: string) => queue().find((entry) => entry.id === id);
  const busy = () => {
    const state = paneState();
    return Boolean(state?.chatRunId || state?.chatSending || state?.chatStream);
  };
  const repaint = () => {
    paneState()?.requestUpdate?.();
    target.requestUpdate?.();
  };

  /** Items currently being interrupted-then-sent (hidden from the queue rows). */
  const hidden = new Set<string>();
  /** Items already taken by an interrupt: a second click never aborts again. */
  const claimed = new Set<string>();
  let chain: Promise<void> = Promise.resolve();
  const serialize = (task: () => Promise<void>): Promise<void> => {
    const run = chain.then(task, task);
    chain = run.catch(() => undefined);
    return run;
  };

  /** The aborted run is over, or the terminal flush already took the item. */
  const settled = (id: string) => {
    const item = findItem(id);
    return !busy() || !item || isInFlight(item);
  };
  /** Pending settle waits, so dispose() can stop their polling. */
  const waits = new Set<() => void>();
  const waitSettled = (id: string) =>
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
        if (disposed) {
          finish(false);
        } else if (settled(id)) {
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

  const moveToFront = (id: string) => {
    const state = paneState();
    const list = state?.chatQueue;
    const index = list ? list.findIndex((entry) => entry.id === id) : -1;
    if (state && list && index > 0) {
      state.chatQueue = [list[index], ...list.filter((_, i) => i !== index)];
    }
  };

  /**
   * Never rejects. Every exit (sent, timed out, failed, nothing to do,
   * disposed) releases the claim and shows the row again, so the row's
   * "立即追加" keeps working; a failed stop / send-next leaves the message
   * queued and says so.
   */
  const interruptThenSend = async (id: string): Promise<void> => {
    claimed.add(id);
    try {
      const state = paneState();
      const item = findItem(id);
      if (disposed || !state || !item || isInFlight(item) || !busy()) {
        return;
      }
      moveToFront(id);
      hidden.add(id);
      repaint();
      await state.handleAbortChat?.({ preserveDraft: true });
      if (!(await waitSettled(id))) {
        if (!disposed) {
          notifyQueueSteer(INTERRUPT_TIMEOUT_NOTICE, scope);
        }
        return;
      }
      const next = findItem(id);
      if (!disposed && next && !isInFlight(next) && !busy()) {
        await state.retryQueuedChatMessage?.(id);
      }
    } catch {
      if (!disposed) {
        notifyQueueSteer(INTERRUPT_FAILED_NOTICE, scope);
      }
    } finally {
      claimed.delete(id);
      if (hidden.delete(id) && !disposed) {
        repaint();
      }
    }
  };

  return {
    controller,
    view() {
      if (!active()) {
        return null;
      }
      return {
        mode: controller.resolveFollowUpMode(target),
        onToggle: () => {
          controller.toggleFollowUpMode(target);
          target.requestUpdate?.();
        },
        hiddenQueueIds: [...hidden],
      };
    },
    async interceptSend(send) {
      if (!active() || !busy() || controller.resolveFollowUpMode(target) === "queue") {
        await send();
        return;
      }
      const before = new Set(queue().map((entry) => entry.id));
      await send();
      const added = queue().find((entry) => !before.has(entry.id) && !entry.localCommandName);
      if (added) {
        await serialize(() => interruptThenSend(added.id));
      }
    },
    steer(id) {
      if (!active()) {
        return false;
      }
      if (claimed.has(id)) {
        return true;
      }
      const item = findItem(id);
      if (!item || item.localCommandName || !busy()) {
        return false;
      }
      claimed.add(id);
      void serialize(() => interruptThenSend(id));
      return true;
    },
    tick() {
      if (!disposed && !isLegacyQueueSteerInstalled(scope)) {
        void controller.pruneDelivered(target);
      }
    },
    dispose() {
      disposed = true;
      // Each stop() removes itself; deleting the visited entry is safe for a Set.
      for (const stop of waits) {
        stop();
      }
      hidden.clear();
      claimed.clear();
    },
  };
}
