/**
 * K6: native wiring of super-pinkie `ui/injections/laolao-queue-steer.js`.
 *
 * The legacy injection listened on `document` (capture) for Enter / send /
 * queue-row "Steer" clicks, polled the DOM every second and patched the
 * composer by hand. Natively the chat pane calls in directly instead:
 *
 * - `beforeSend(text)` from the composer's `onSend` (Enter and the send button
 *   both end there) — while a run is busy and the follow-up mode is "立即追加",
 *   the native queue item that send creates is steered into the run;
 * - `steer(id)` from the queue row's Steer button;
 * - `view()` per render — the composer draws the "立即追加 / 结束后发送" toggle,
 *   the send button's queue state and the row labels from it;
 * - `tick()` on a timer — prunes delivered steers only, never sends.
 *
 * All delivery logic (dedupe, ambiguous-receipt handling, the missing-card
 * race) stays in `QueueSteerController`; nothing here calls chat.send. While
 * the legacy injection is still on the page (`window.__laolaoQueueSteer`) this
 * module stands down completely so nothing is decorated or steered twice. It
 * installs no globals and no DOM observers.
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

/** What the composer needs to draw the follow-up toggle and row labels. */
export interface QueueSteerView {
  mode: FollowUpMode;
  onToggle: () => void;
}

export interface NativeQueueSteer {
  /** Null when the native layer stands down (legacy present / session not offered). */
  view(): QueueSteerView | null;
  /** Call right before the native send with the text being sent. */
  beforeSend(text: string): void;
  /** Queue-row Steer button. Returns false when the caller should use the native action. */
  steer(id: string): boolean;
  /** Periodic receipt check (prune only). */
  tick(): void;
  readonly controller: QueueSteerController;
}

export function createNativeQueueSteer(
  pane: HTMLElement,
  options: { scope?: object; controller?: QueueSteerController } = {},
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
  const active = () => !isLegacyQueueSteerInstalled(scope) && controller.isIncludedModePane(target);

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
      };
    },
    beforeSend(text) {
      if (!active() || controller.resolveFollowUpMode(target) === "queue") {
        return;
      }
      controller.scheduleDefaultSteer(target, text);
    },
    steer(id) {
      if (!active()) {
        return false;
      }
      void controller.steerQueued(target, id, { automatic: false });
      return true;
    },
    tick() {
      if (!isLegacyQueueSteerInstalled(scope)) {
        void controller.pruneDelivered(target);
      }
    },
  };
}
