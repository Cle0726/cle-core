// Pure projection: session row -> a single display status badge.
// No DOM, no gateway access, no third-party brand names.

import type { SessionRow } from "../../transport/rpc-types.js";

export type SessionStatusBadge = "running" | "pending" | "error" | "unread" | "idle";

export interface SessionBadgeInput {
  readonly unread?: boolean;
  readonly hasActiveRun?: boolean;
  readonly label?: string;
  readonly hasPendingRequest?: boolean;
}

/**
 * Priority order (highest first): error > pending (waiting on the user) >
 * running > unread > idle. A session that is both running and has a pending
 * request (e.g. an approval raised mid-run) is classified "pending" so the
 * user's attention is drawn to it first.
 */
export function classifySessionBadge(input: SessionBadgeInput): SessionStatusBadge {
  const label = input.label ?? "";
  if (label.includes("出错")) {
    return "error";
  }
  if (input.hasPendingRequest === true || label.includes("等待") || label.includes("等你")) {
    return "pending";
  }
  if (input.hasActiveRun === true) {
    return "running";
  }
  if (typeof input.unread === "boolean" ? input.unread : label.includes("未读")) {
    return "unread";
  }
  return "idle";
}

export function classifySessionRowBadge(
  row: SessionRow,
  pendingSessionKeys: ReadonlySet<string> = new Set(),
): SessionStatusBadge {
  return classifySessionBadge({
    hasActiveRun: row.hasActiveRun === true || (row.activeRunIds?.length ?? 0) > 0,
    label: row.label,
    unread: row.unread,
    hasPendingRequest: pendingSessionKeys.has(row.key),
  });
}
