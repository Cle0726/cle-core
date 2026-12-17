// K8-3 PR-3: pure merge/sort projection combining a thread's own pending requests
// with its descendants' escalated requests into one ordered approval queue.
//
// Design contract:
//  - Only "pending" records are ever surfaced; any other state is dropped
//    defensively here rather than trusting the caller to have filtered already.
//  - Ordering is createdAt ascending, tie-broken by id so replay-driven rebuilds
//    stay stable even when two requests share a timestamp.
//  - The earliest request becomes the primary; everything else is queued.
//  - Descendant items are tagged isDescendant: true so the approval modal can
//    show the childTitle lifted badge without re-deriving it from the thread tree.

import type { PendingRequestRecord } from "../../transport/rpc-types.ts";

export interface ApprovalQueueItem extends PendingRequestRecord {
  readonly isDescendant: boolean;
}

export interface ApprovalQueue {
  readonly primary: ApprovalQueueItem | null;
  readonly queued: readonly ApprovalQueueItem[];
}

function tag(record: PendingRequestRecord, isDescendant: boolean): ApprovalQueueItem {
  return { ...record, isDescendant };
}

export function buildApprovalQueue(
  own: readonly PendingRequestRecord[],
  descendants: readonly PendingRequestRecord[] = [],
): ApprovalQueue {
  // A replay can overlap the local and descendant snapshots. Prefer the local copy.
  const seen = new Set<string>();
  const firstPending = (record: PendingRequestRecord): boolean => {
    if (record.state !== "pending") {
      return false;
    }
    const key = JSON.stringify([record.threadId, record.source, record.id]);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  };
  const merged = [
    ...own.filter(firstPending).map((record) => tag(record, false)),
    ...descendants.filter(firstPending).map((record) => tag(record, true)),
  ].toSorted((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const [primary = null, ...queued] = merged;
  return { primary, queued };
}
