// queued-message.promote-to-steer: moves one queued followup message out of the
// session followup queue and injects it into the active run as a steer.
// Backend only; composer wiring lives in the web client.
import {
  ErrorCodes,
  errorShape,
  formatValidationErrors,
  validateQueuedMessagePromoteToSteerParams,
} from "../../../packages/gateway-protocol/src/index.js";
import {
  formatEmbeddedAgentQueueFailureSummary,
  queueEmbeddedAgentMessageWithOutcomeAsync,
  resolveActiveEmbeddedRunSessionId,
} from "../../agents/embedded-agent-runner/runs.js";
import { getExistingFollowupQueue } from "../../auto-reply/reply/queue/state.js";
import { completeFollowupRunLifecycle } from "../../auto-reply/reply/queue/types.js";
import type { GatewayRequestHandlers } from "./types.js";

export type PromoteToSteerUnavailableReason =
  | "no_queue"
  | "not_queued"
  | "no_active_run"
  | "steer_rejected";

export const queuedMessageHandlers: GatewayRequestHandlers = {
  "queued-message.promote-to-steer": async ({ params, respond }) => {
    if (!validateQueuedMessagePromoteToSteerParams(params)) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          `invalid queued-message.promote-to-steer params: ${formatValidationErrors(validateQueuedMessagePromoteToSteerParams.errors)}`,
        ),
      );
      return;
    }
    const { sessionKey, messageId, text } = params;
    if (!messageId && !text) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          "invalid queued-message.promote-to-steer params: messageId or text is required",
        ),
      );
      return;
    }
    const unavailable = (reason: PromoteToSteerUnavailableReason, error?: string) =>
      respond(true, {
        ok: false,
        promoted: false,
        unavailableReason: reason,
        ...(error ? { error } : {}),
      });

    const queue = getExistingFollowupQueue(sessionKey);
    if (!queue) {
      unavailable("no_queue");
      return;
    }
    const index = queue.items.findIndex((item) =>
      messageId ? item.messageId === messageId : item.prompt === text,
    );
    if (index === -1) {
      unavailable("not_queued");
      return;
    }
    const sessionId = resolveActiveEmbeddedRunSessionId(sessionKey);
    if (!sessionId) {
      // Nothing to steer into: leave the item queued so it drains normally.
      unavailable("no_active_run");
      return;
    }
    const item = queue.items[index];
    // Remove first so the drain loop cannot also run it as a followup turn.
    queue.items.splice(index, 1);
    const outcome = await queueEmbeddedAgentMessageWithOutcomeAsync(sessionId, item.prompt, {
      steeringMode: "all",
      debounceMs: 0,
    }).catch((err: unknown) => ({
      queued: false as const,
      error: err instanceof Error ? err.message : String(err),
    }));
    if (!outcome.queued) {
      // Restore at the original position so the message is not lost.
      queue.items.splice(Math.min(index, queue.items.length), 0, item);
      const summary =
        "error" in outcome ? outcome.error : formatEmbeddedAgentQueueFailureSummary(outcome);
      unavailable("steer_rejected", summary);
      return;
    }
    completeFollowupRunLifecycle(item);
    respond(true, { ok: true, promoted: true, sessionId, remaining: queue.items.length });
  },
};
