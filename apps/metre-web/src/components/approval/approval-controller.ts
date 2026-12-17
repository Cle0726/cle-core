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

import { addAllowlistEntry, entriesOf } from "../permissions/allowlist-store.js";
import type { ExecApprovalsGateway } from "../permissions/perm-policy.js";
import type { PendingRequestRecord } from "../../transport/rpc-types.ts";
import { isPendingRequestRecord } from "../../transport/thread-rpc-client.js";
import { buildApprovalQueue, type ApprovalQueue } from "./approval-queue-store.ts";

export interface ApprovalRequestPort {
  request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export interface ApprovalActionResult {
  readonly ok: boolean;
  readonly error?: string;
}

function asPendingArray(value: unknown): PendingRequestRecord[] {
  return Array.isArray(value) ? value.filter(isPendingRequestRecord) : [];
}

export class ApprovalController {
  constructor(
    private readonly port: ApprovalRequestPort,
    private readonly threadId: string,
    private readonly allowlistGateway?: ExecApprovalsGateway,
  ) {}

  /** Whether this controller was wired with an allowlist gateway, i.e. can honor "始终允许". */
  get canAllowAlways(): boolean {
    return Boolean(this.allowlistGateway);
  }

  /** Fetches own + descendant pending requests and returns the merged, ordered queue. */
  async refresh(): Promise<ApprovalQueue> {
    const payload = (await this.port.request("thread.pending.list", {
      threadId: this.threadId,
      includeDescendants: true,
    })) as { threadId?: unknown; pending?: unknown; descendants?: unknown } | undefined;
    // Older gateways omit the outer thread ID. Never project a foreign response.
    if (payload?.threadId !== undefined && payload.threadId !== this.threadId) {
      return buildApprovalQueue([]);
    }
    const own = asPendingArray(payload?.pending).filter((row) => row.threadId === this.threadId);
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

  /**
   * "始终允许": writes `pattern` into the exec-approvals allowlist (baseHash-guarded,
   * reusing `addAllowlistEntry`) and, ONLY once that write has succeeded (or the pattern
   * was already present), resolves the pending request exactly like a normal `resolve()`.
   * A failed allowlist write returns a failure result and never calls `resolve()` -- the
   * command is never released on a write we cannot confirm.
   */
  async resolveAlways(
    requestId: string,
    pattern: string,
    resolution: unknown,
    options: { readonly descendant?: boolean } = {},
  ): Promise<ApprovalActionResult> {
    if (!this.allowlistGateway) {
      return { ok: false, error: "当前环境不支持始终允许" };
    }
    const trimmed = pattern.trim();
    if (!trimmed) {
      return { ok: false, error: "无法识别要放行的命令" };
    }
    try {
      const snapshot = await this.allowlistGateway.get();
      const matchingEntries = entriesOf(snapshot.file).filter((entry) => entry.pattern.trim() === trimmed);
      const alreadyListed = matchingEntries.some((entry) => !entry.argPattern);
      if (!alreadyListed && matchingEntries.length > 0) {
        return { ok: false, error: "已有的允许规则限制了参数，无法直接设为始终允许。请使用允许一次。" };
      }
      if (!alreadyListed) {
        const outcome = await addAllowlistEntry(this.allowlistGateway, trimmed);
        if (!outcome.added) {
          return { ok: false, error: outcome.note || "写入允许清单失败" };
        }
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    return this.resolve(requestId, resolution, options);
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
