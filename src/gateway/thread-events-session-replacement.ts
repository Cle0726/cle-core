import {
  getDefaultThreadEventsSubsystem,
  type ThreadEventsSubsystem,
} from "./thread-events-subsystem.js";
import type { SessionReplacedReason, ThreadEventEnvelope } from "./thread-events.js";

// In-process marker: object spread preserves it for the runtime observer,
// but JSON broadcast frames never expose it to clients.
export const SESSION_REPLACEMENT_RECORDED = Symbol("sessionReplacementRecorded");

export function mapSessionEndReasonToReplacedReason(reason: string): SessionReplacedReason | null {
  if (reason === "compaction") {
    return "compaction";
  }
  if (reason === "daily") {
    return "midnight_rollover";
  }
  if (reason === "new" || reason === "reset") {
    return "new_session";
  }
  return null;
}

export function recordSessionReplacedEvent(params: {
  threadId?: string;
  reason: SessionReplacedReason;
  previousSessionKey?: string;
  newSessionKey?: string;
  subsystem?: ThreadEventsSubsystem;
}): ThreadEventEnvelope | null {
  const threadId = typeof params.threadId === "string" ? params.threadId.trim() : "";
  if (!threadId) {
    return null;
  }
  const previousSessionKey =
    typeof params.previousSessionKey === "string" && params.previousSessionKey.trim().length > 0
      ? params.previousSessionKey.trim()
      : threadId;
  const newSessionKey =
    typeof params.newSessionKey === "string" && params.newSessionKey.trim().length > 0
      ? params.newSessionKey.trim()
      : previousSessionKey;
  try {
    const subsystem = params.subsystem ?? getDefaultThreadEventsSubsystem();
    return subsystem.events.appendSessionReplaced(threadId, {
      reason: params.reason,
      previousSessionKey,
      newSessionKey,
    });
  } catch {
    return null;
  }
}
