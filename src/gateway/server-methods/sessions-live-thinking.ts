/** Carries a thinking level patched while the session is busy into the running attempt. */
import {
  isEmbeddedAgentRunActive,
  resolveActiveEmbeddedRunHandleSessionId,
  setActiveEmbeddedRunThinkingLevel,
} from "../../agents/embedded-agent-runner/runs.js";
import { normalizeThinkLevel } from "../../auto-reply/thinking.js";

/**
 * When the new level starts: "next-step" is the running turn's next model
 * request, "next-turn" is the next message. Undefined when nothing is running.
 */
export function applyPatchedThinkingToActiveRun(params: {
  sessionKey: string;
  sessionId?: string;
  level?: string;
  /** The session's model after the patch; a different running model keeps its level. */
  selection?: { provider: string; model: string };
  modelPatched: boolean;
  hasRun: boolean;
}): "next-step" | "next-turn" | undefined {
  const sessionId =
    resolveActiveEmbeddedRunHandleSessionId(params.sessionKey) ?? params.sessionId;
  if (!params.hasRun && !(sessionId && isEmbeddedAgentRunActive(sessionId))) {
    return undefined;
  }
  const level = normalizeThinkLevel(params.level);
  // A new model waits for the next turn, and the level picked with it belongs to it.
  if (params.modelPatched || !level || !sessionId) {
    return "next-turn";
  }
  return setActiveEmbeddedRunThinkingLevel(sessionId, level, params.selection)
    ? "next-step"
    : "next-turn";
}
