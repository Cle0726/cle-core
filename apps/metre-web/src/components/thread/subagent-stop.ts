import { sanitizeDiagnosticSummary } from "../error-boundary/error-zh-mapper.js";

// Outcome of a metre.subagent.stop request, as the line shown under the subagent card.
// null means the child was stopped and nothing needs to be said.

export type SubagentStopSettle = (notice: string | null) => void;

export interface SubagentStopDetail {
  readonly childThreadId: string;
  /** Called once the request finished; the card clears its busy state and shows `notice`. */
  readonly settle?: SubagentStopSettle;
}

export const SUBAGENT_STOP_TEXT = Object.freeze({
  unsupported: "这个引擎不能单独停子任务",
  notStopped: "子任务没有停下来",
  failed: "停止失败",
});

export function describeSubagentStopReply(reply: unknown): string | null {
  const record = reply && typeof reply === "object" ? (reply as Record<string, unknown>) : {};
  if (record.stopped === true) {
    return null;
  }
  if (record.unsupported === true) {
    return SUBAGENT_STOP_TEXT.unsupported;
  }
  return SUBAGENT_STOP_TEXT.notStopped;
}

export function describeSubagentStopError(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return message.trim() ? `${SUBAGENT_STOP_TEXT.failed}：${sanitizeDiagnosticSummary({ message })}` : SUBAGENT_STOP_TEXT.failed;
}
