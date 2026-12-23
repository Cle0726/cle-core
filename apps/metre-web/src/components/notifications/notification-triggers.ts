// Pure, DOM-free decision functions behind the three notification-worthy
// triggers notification-store.ts documents (task completion, approval
// prompts, disconnect anomalies). Extracted out of main.ts's bootstrap()
// closure (K8-3 W12) so this logic is directly unit-testable without a real
// gateway/WebSocket, same rationale as bindLiveShellActions in main.ts.

import { projectedVoiceMark } from "../ensemble/board-projection.js";
import type { GatewayConnectionState } from "../../transport/gateway-client.js";
import type { ThreadEventEnvelope } from "../../transport/rpc-types.js";
import type { MetreBoardMarkView, MetreBoardVoiceView } from "../../controllers/board-controller.js";

/**
 * Disconnect-anomaly trigger: fires only on a connected -> reconnecting/
 * disconnected transition, not on every retry tick while already offline,
 * and never while still connecting for the first time (there is no prior
 * "connected" to have dropped from).
 */
export function isDisconnectAnomalyTransition(
  previous: GatewayConnectionState,
  next: GatewayConnectionState,
): boolean {
  return previous === "connected" && (next === "reconnecting" || next === "disconnected");
}

/** Queue refreshes need every transition, but only open requests warrant a prompt. */
export function isApprovalPromptThreadEvent(
  envelope: Pick<ThreadEventEnvelope, "kind" | "payload">,
): boolean {
  const kind = envelope.kind.toLowerCase();
  if (kind === "pending_request" || kind.startsWith("pending_request.")) {
    // The gateway reuses pending_request and puts the transition in payload.state.
    const { payload } = envelope;
    const state =
      payload && typeof payload === "object" && "state" in payload
        ? payload.state
        : kind.slice("pending_request.".length);
    return state !== "resolved" && state !== "expired" && state !== "cancelled";
  }
  return kind.includes("approval") || kind.includes("user_question");
}

export interface TaskCompletionSignal {
  readonly threadId: string;
  readonly title: string;
}

/**
 * Track the same effective mark as the ensemble board. A completed run
 * may keep its historical "run" mark until a later snapshot, so both the
 * transition and the next baseline must use the projected value.
 */
export function detectTaskCompletions(
  voices: readonly MetreBoardVoiceView[],
  lastMarkByThreadId: Map<string, MetreBoardMarkView>,
): readonly TaskCompletionSignal[] {
  const signals: TaskCompletionSignal[] = [];
  for (const voice of voices) {
    const previousMark = lastMarkByThreadId.get(voice.threadId);
    const mark = projectedVoiceMark(voice);
    if (previousMark === "run" && mark === "done") {
      signals.push({ threadId: voice.threadId, title: voice.title });
    }
    lastMarkByThreadId.set(voice.threadId, mark);
  }
  return signals;
}


/** Keep the event's useful title; fall back only when it has no readable label. */
export function notificationEventTitle(kind: "task_complete" | "approval_prompt", label: string | null | undefined): string {
  return label?.trim() || (kind === "task_complete" ? "任务完成" : "待你审批");
}
