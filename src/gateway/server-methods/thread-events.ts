// Unified thread-events gateway RPCs (K8-1d): replay, pending list/resolve/cancel and
// background-work listing over one in-memory subsystem instance.
//
// Handler shapes mirror ./artifacts.ts / ./attach.ts: each method reads a plain params
// record, validates inputs, and answers through respond(ok, payload, error) using
// errorShape(ErrorCodes.INVALID_REQUEST, ...). Domain validation errors raised by the
// K8-1 underlying stores (TypeError / RangeError) are converted to INVALID_REQUEST so a
// bad request never surfaces as an internal gateway failure.
//
// cxw6b: `thread.pending.resolve` / `thread.pending.cancel` used to only flip the unified
// pending-request state machine, so a card could disappear from the UI while the command
// or external-engine turn it represented kept waiting on its own backend
// (ExecApprovalManager for native exec/plugin approvals, AgentsBridge.respondApproval for
// external-engine sessions). `routePendingBackendApproval` below resolves which real
// backend a given pending record belongs to and calls it before the local state machine
// is allowed to settle, so a disappearing card always corresponds to a real release or
// denial. `user_question` has no separate backend: its answer closes the loop entirely
// through this same in-process pending store, so it is deliberately left unrouted.
import { ErrorCodes, errorShape } from "../../../packages/gateway-protocol/src/index.js";
import { getDefaultAgentsBridge } from "../agents-bridge-runtime.js";
import type { AgentsBridge } from "../agents-bridge/index.js";
import type { PendingRequestRecord } from "../pending-requests.js";
import {
  getDefaultThreadEventsSubsystem,
  type ThreadEventsSubsystem,
} from "../thread-events-subsystem.js";
import type { GatewayRequestContext, GatewayRequestHandlers, RespondFn } from "./types.js";

function paramRecord(params: unknown): Record<string, unknown> {
  return params && typeof params === "object" ? (params as Record<string, unknown>) : {};
}

function readString(params: Record<string, unknown>, key: string): string | undefined {
  const value = params[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function readBoolean(params: Record<string, unknown>, key: string): boolean {
  return params[key] === true;
}

function readNumber(params: Record<string, unknown>, key: string): number | undefined {
  const value = params[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Domain errors from the K8-1 stores are all caller-fixable, so they map to INVALID_REQUEST. */
function toInvalidRequest(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return errorShape(ErrorCodes.INVALID_REQUEST, message);
}

function isDomainError(error: unknown): boolean {
  return error instanceof TypeError || error instanceof RangeError;
}

function requireThreadId(params: Record<string, unknown>, respond: RespondFn): string | null {
  const threadId = readString(params, "threadId");
  if (!threadId) {
    respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, "threadId is required"));
    return null;
  }
  return threadId;
}

// --- Real-backend routing for thread.pending.resolve / thread.pending.cancel ---------------

export type ThreadEventsBackendBridgeOptions = {
  /**
   * Resolves the AgentsBridge instance used to route external-engine (claude / codex /
   * antigravity) approvals. Defaults to the process-wide singleton; tests inject a fake.
   */
  resolveAgentsBridge?: () => Pick<AgentsBridge, "respondApproval">;
};

type PendingBackendRoute =
  | { kind: "none" }
  | { kind: "exec"; decision: "allow-once" | "deny" }
  | { kind: "plugin"; decision: "allow-once" | "deny" }
  | { kind: "bridge"; provider: string; requestId: string | number; decision: "allow" | "deny" }
  // The request's own policy forbids the decision this unified action would force
  // (e.g. its allowedDecisions excludes "allow-once" because the effective approval
  // policy requires explicit allow-list entry instead) -- surfaced as an error rather
  // than silently forced through, mirroring exec.approval.resolve's own guard.
  | { kind: "forbidden"; message: string };

function readPayloadRecord(payload: unknown): Record<string, unknown> | null {
  return payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
}

function readAllowedDecisions(payload: Record<string, unknown> | null): readonly string[] | null {
  const value = payload?.allowedDecisions;
  return Array.isArray(value) && value.every((entry) => typeof entry === "string") ? value : null;
}

/**
 * Decides which real approval backend a unified pending record must be routed to.
 *
 * An agents-bridge (external-engine) record is the only one that ever carries
 * `payload.provider` (set by AgentsBridge's own event projection) -- native exec/plugin
 * approval payloads mirror ExecApprovalRequestPayload / PluginApprovalRequestPayload and
 * never contain that field -- so `provider` is a safe, exclusive discriminator checked
 * first. Among the remaining native records, `source: "exec_approval"` always means the
 * built-in command-approval manager; `source: "session_action_approval"` without a
 * provider always means the native plugin-approval manager (an agents-bridge record can
 * also carry `exec_approval` as its source, which is why the provider check must run
 * before this fallback, not after it).
 */
function resolvePendingBackendRoute(
  record: Pick<PendingRequestRecord, "source" | "payload">,
  action: "resolve" | "cancel",
): PendingBackendRoute {
  if (record.source === "user_question") {
    return { kind: "none" };
  }
  const payload = readPayloadRecord(record.payload);
  const provider = payload && typeof payload.provider === "string" ? payload.provider : null;
  if (provider) {
    const requestId = payload?.requestId;
    if (typeof requestId !== "string" && typeof requestId !== "number") {
      return { kind: "none" };
    }
    // No allowedDecisions concept exists on the agents-bridge request payload (see
    // AgentsBridge's own projectEvent): external-engine policy enforcement, if any,
    // lives in the adapter the bridge forwards to, not here.
    return {
      kind: "bridge",
      provider,
      requestId,
      decision: action === "resolve" ? "allow" : "deny",
    };
  }
  const kind = record.source === "session_action_approval" ? "plugin" : "exec";
  const decision = action === "resolve" ? "allow-once" : "deny";
  const allowedDecisions = readAllowedDecisions(payload);
  // Only a resolve (not a cancel/deny) can be blocked by policy: an explicit refusal is
  // always acceptable regardless of which decisions the request's own policy permits.
  if (action === "resolve" && allowedDecisions && !allowedDecisions.includes(decision)) {
    return {
      kind: "forbidden",
      message:
        "allow-once is unavailable because the effective policy requires approval every time",
    };
  }
  return { kind, decision };
}

/** Re-broadcasts a native backend's own resolved event so legacy approval-list clients see it. */
function broadcastBackendResolved(params: {
  eventName: "exec.approval.resolved" | "plugin.approval.resolved";
  requestId: string;
  decision: string;
  resolvedBy: string | null;
  context: GatewayRequestContext;
  manager: { getSnapshot: (id: string) => { request: unknown } | null } | undefined;
}): void {
  const snapshot = params.manager?.getSnapshot(params.requestId);
  // A manager that already dropped the record (resolved-entry grace window elapsed,
  // or it was never registered there) still gets the unified pending_request update
  // from the caller; skipping the legacy broadcast here just means older
  // approval-list UIs rely on their own next poll instead of a push.
  if (!snapshot) {
    return;
  }
  const resolvedEvent = {
    id: params.requestId,
    decision: params.decision,
    resolvedBy: params.resolvedBy,
    ts: Date.now(),
    request: snapshot.request,
  };
  params.context.broadcast(params.eventName, resolvedEvent, { dropIfSlow: true });
}

/**
 * Calls the real backend a pending record was routed to. Never throws: the unified pending
 * record (already transitioned, or about to be, by the caller) is the UI's source of
 * truth, so a backend that has already settled this id independently (a race with a
 * direct exec.approval.resolve call, expiry, or a stale retry) must not turn an otherwise
 * successful unified resolve/cancel into a gateway error -- it is logged instead.
 *
 * Also re-broadcasts the backend's own resolved event (`exec.approval.resolved` /
 * `plugin.approval.resolved`) so legacy approval-list clients watching those events stay in
 * sync, mirroring (a simplified, unfiltered form of) what `handleApprovalResolve` in
 * approval-shared.ts does for a direct exec.approval.resolve / plugin.approval.resolve call.
 * The agents-bridge route needs no analogous broadcast: external-engine approvals have no
 * separate legacy event stream, so the unified pending_request update is their only and
 * sufficient notification channel.
 */
type RoutePendingBackendApprovalResult = { ok: true } | { ok: false; message: string };

async function routePendingBackendApproval(params: {
  route: PendingBackendRoute;
  threadId: string;
  requestId: string;
  actor?: string;
  context: GatewayRequestContext;
  bridgeOptions?: ThreadEventsBackendBridgeOptions;
}): Promise<RoutePendingBackendApprovalResult> {
  const { route, threadId, requestId, actor, context, bridgeOptions } = params;
  if (route.kind === "none") {
    return { ok: true };
  }
  if (route.kind === "forbidden") {
    return { ok: false, message: route.message };
  }
  const resolvedBy = actor ?? "thread.pending";
  try {
    if (route.kind === "exec") {
      if (context.execApprovalManager?.resolve(requestId, route.decision, resolvedBy)) {
        broadcastBackendResolved({
          eventName: "exec.approval.resolved",
          requestId,
          decision: route.decision,
          resolvedBy,
          context,
          manager: context.execApprovalManager,
        });
      }
      return { ok: true };
    }
    if (route.kind === "plugin") {
      if (context.pluginApprovalManager?.resolve(requestId, route.decision, resolvedBy)) {
        broadcastBackendResolved({
          eventName: "plugin.approval.resolved",
          requestId,
          decision: route.decision,
          resolvedBy,
          context,
          manager: context.pluginApprovalManager,
        });
      }
      return { ok: true };
    }
    const bridge = bridgeOptions?.resolveAgentsBridge?.() ?? getDefaultAgentsBridge();
    await bridge.respondApproval({
      threadId,
      requestId: route.requestId,
      decision: route.decision,
    });
    return { ok: true };
  } catch (error) {
    context.logGateway?.error?.(
      `thread.pending: backend approval routing failed for ${requestId}: ${String(error)}`,
    );
    // A backend-call failure (as opposed to a policy refusal) still lets the unified
    // pending state machine settle -- the record already reflects the operator's
    // decision, and the backend side is best-effort exactly as handleApprovalResolve's
    // own forwardResolved hooks are. Only an explicit policy "forbidden" blocks it.
    return { ok: true };
  }
}

export function createThreadEventsHandlers(
  subsystem?: ThreadEventsSubsystem,
  bridgeOptions?: ThreadEventsBackendBridgeOptions,
): GatewayRequestHandlers {
  const resolveSubsystem = () => subsystem ?? getDefaultThreadEventsSubsystem();
  return {
    "thread.events.replay": ({ params, respond }) => {
      const current = resolveSubsystem();
      const input = paramRecord(params);
      const threadId = requireThreadId(input, respond);
      if (!threadId) {
        return;
      }
      const afterSequence = readNumber(input, "afterSequence");
      const requestedStreamId = readString(input, "streamId");
      try {
        const result = current.events.replayAfter(
          threadId,
          requestedStreamId && requestedStreamId !== current.events.streamId
            ? undefined
            : afterSequence,
        );
        respond(true, {
          threadId,
          streamId: current.events.streamId,
          mode: result.mode,
          events: result.events,
          lastSequence: current.events.stats(threadId).lastSequence,
          synchronized: true,
        });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },

    "thread.pending.list": ({ params, respond }) => {
      const current = resolveSubsystem();
      const input = paramRecord(params);
      const threadId = requireThreadId(input, respond);
      if (!threadId) {
        return;
      }
      const includeDescendants = readBoolean(input, "includeDescendants");
      const at = readNumber(input, "at");
      try {
        const pending = current.pending.listPending(threadId, at);
        const payload: Record<string, unknown> = { threadId, pending };
        if (includeDescendants) {
          payload.descendants = current.childRequests.list(threadId, at);
        }
        respond(true, payload);
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },

    "thread.pending.resolve": async ({ params, respond, context }) => {
      const current = resolveSubsystem();
      const input = paramRecord(params);
      const threadId = requireThreadId(input, respond);
      if (!threadId) {
        return;
      }
      const requestId = readString(input, "requestId");
      if (!requestId) {
        respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, "requestId is required"));
        return;
      }
      const resolution = input.resolution;
      const actor = readString(input, "actor");
      const at = readNumber(input, "at");
      const descendant = readBoolean(input, "descendant");
      const before = current.pending.get(requestId);
      if (!descendant) {
        const existing = before;
        if (existing && existing.threadId !== threadId) {
          respond(
            false,
            undefined,
            errorShape(ErrorCodes.INVALID_REQUEST, "requestId does not belong to threadId"),
          );
          return;
        }
      }
      const options = {
        ...(resolution !== undefined ? { resolution } : {}),
        ...(at !== undefined ? { at } : {}),
      };
      try {
        if (before && before.state === "pending") {
          const backendResult = await routePendingBackendApproval({
            route: resolvePendingBackendRoute(before, "resolve"),
            threadId: before.threadId,
            requestId,
            actor,
            context,
            bridgeOptions,
          });
          if (!backendResult.ok) {
            respond(
              false,
              undefined,
              errorShape(ErrorCodes.INVALID_REQUEST, backendResult.message),
            );
            return;
          }
        }
        const record = descendant
          ? current.childRequests.resolve(threadId, requestId, options)
          : current.pending.resolve(requestId, options);
        respond(true, { threadId, request: record, ...(actor !== undefined ? { actor } : {}) });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },

    "thread.pending.cancel": async ({ params, respond, context }) => {
      const current = resolveSubsystem();
      const input = paramRecord(params);
      const threadId = requireThreadId(input, respond);
      if (!threadId) {
        return;
      }
      const requestId = readString(input, "requestId");
      if (!requestId) {
        respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, "requestId is required"));
        return;
      }
      const reason = readString(input, "reason");
      const at = readNumber(input, "at");
      const descendant = readBoolean(input, "descendant");
      const before = current.pending.get(requestId);
      if (!descendant) {
        const existing = before;
        if (existing && existing.threadId !== threadId) {
          respond(
            false,
            undefined,
            errorShape(ErrorCodes.INVALID_REQUEST, "requestId does not belong to threadId"),
          );
          return;
        }
      }
      const options = {
        ...(reason !== undefined ? { resolution: { reason } } : {}),
        ...(at !== undefined ? { at } : {}),
      };
      try {
        if (before && before.state === "pending") {
          // cancel always maps to an explicit deny, which resolvePendingBackendRoute never
          // forbids -- still checking .ok keeps this call site identical in shape to the
          // resolve handler so a future policy addition here cannot be missed.
          const backendResult = await routePendingBackendApproval({
            route: resolvePendingBackendRoute(before, "cancel"),
            threadId: before.threadId,
            requestId,
            context,
            bridgeOptions,
          });
          if (!backendResult.ok) {
            respond(
              false,
              undefined,
              errorShape(ErrorCodes.INVALID_REQUEST, backendResult.message),
            );
            return;
          }
        }
        const record = descendant
          ? current.childRequests.cancel(threadId, requestId, options)
          : current.pending.cancel(requestId, options);
        respond(true, { threadId, request: record });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },

    "thread.background.list": ({ params, respond }) => {
      const current = resolveSubsystem();
      const input = paramRecord(params);
      const threadId = requireThreadId(input, respond);
      if (!threadId) {
        return;
      }
      try {
        respond(true, { threadId, jobs: current.continuation.getPendingWork(threadId) });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },
  };
}

export const threadEventsHandlers: GatewayRequestHandlers = createThreadEventsHandlers();
