// K8-3 PR-3: approval controller — bridges the pure approval-queue projection to
// live gateway RPCs (`thread.pending.list` / `.resolve` / `.cancel`).
//
// Design contract:
//  - Explicit DI: takes a minimal `request(method, params)` port so it is testable
//    without a real GatewayClient or socket.
//  - Owns polling/refresh orchestration via `refresh()`; callers (the Lit component)
//    decide when to call it (on thread-event arrival, on mount, after a resolve/cancel).
//  - `resolve`/`cancel` optimistically mark the affected item "pending-action" in the
//    returned queue is NOT done here (that is UI-state, owned by the component); this
//    controller only performs the RPC round-trip and reports success/failure per item,
//    leaving re-render timing to the caller.
//  - Never throws from resolve/cancel: failures are returned as a result object so a
//    single failed queue item cannot crash the approval modal.

import type { PendingRequestRecord } from "../../transport/rpc-types.ts";
import { buildApprovalQueue, type ApprovalQueue } from "./approval-queue-store.ts";

export interface ApprovalRequestPort {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export interface ApprovalActionResult {
  readonly ok: boolean;
  readonly error?: string;
}

function asPendingArray(value: unknown): PendingRequestRecord[] {
  return Array.isArray(value) ? (value as PendingRequestRecord[]) : [];
}

export class ApprovalController {
  constructor(
    private readonly port: ApprovalRequestPort,
    private readonly threadId: string,
  ) {}

  /** Fetches own + descendant pending requests and returns the merged, ordered queue. */
  async refresh(): Promise<ApprovalQueue> {
    const payload = (await this.port.request("thread.pending.list", {
      threadId: this.threadId,
      includeDescendants: true,
    })) as { pending?: unknown; descendants?: unknown } | undefined;
    const own = asPendingArray(payload?.pending);
    const descendants = asPendingArray(payload?.descendants);
    return buildApprovalQueue(own, descendants);
  }

  /**
   * Resolves one pending request. `descendant` must be true when `requestId` belongs
   * to a child thread surfaced via `includeDescendants` (its own `threadId` differs
   * from the thread this controller was constructed for).
   */
  async resolve(
    requestId: string,
    resolution: unknown,
    options: { readonly descendant?: boolean } = {},
  ): Promise<ApprovalActionResult> {
    try {
      await this.port.request("thread.pending.resolve", {
        threadId: this.threadId,
        requestId,
        resolution,
        descendant: options.descendant ?? false,
      });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Cancels one pending request, persisting `reason` into `record.resolution.reason`. */
  async cancel(
    requestId: string,
    reason: string | undefined,
    options: { readonly descendant?: boolean } = {},
  ): Promise<ApprovalActionResult> {
    try {
      await this.port.request("thread.pending.cancel", {
        threadId: this.threadId,
        requestId,
        ...(reason && reason.trim() ? { reason: reason.trim() } : {}),
        descendant: options.descendant ?? false,
      });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
}
