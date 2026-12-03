// Unified thread-events gateway RPCs (K8-1d): replay, pending list/resolve/cancel and
// background-work listing over one in-memory subsystem instance.
//
// Handler shapes mirror ./artifacts.ts / ./attach.ts: each method reads a plain params
// record, validates inputs, and answers through respond(ok, payload, error) using
// errorShape(ErrorCodes.INVALID_REQUEST, ...). Domain validation errors raised by the
// K8-1 underlying stores (TypeError / RangeError) are converted to INVALID_REQUEST so a
// bad request never surfaces as an internal gateway failure.
import { ErrorCodes, errorShape } from "../../../packages/gateway-protocol/src/index.js";
import {
  getDefaultThreadEventsSubsystem,
  type ThreadEventsSubsystem,
} from "../thread-events-subsystem.js";
import type { GatewayRequestHandlers, RespondFn } from "./types.js";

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

export function createThreadEventsHandlers(
  subsystem?: ThreadEventsSubsystem,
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
      try {
        const result = current.events.replayAfter(threadId, afterSequence);
        respond(true, {
          threadId,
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

    "thread.pending.resolve": ({ params, respond }) => {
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
      if (!descendant) {
        const existing = current.pending.get(requestId);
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

    "thread.pending.cancel": ({ params, respond }) => {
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
      if (!descendant) {
        const existing = current.pending.get(requestId);
        if (existing && existing.threadId !== threadId) {
          respond(
            false,
            undefined,
            errorShape(ErrorCodes.INVALID_REQUEST, "requestId does not belong to threadId"),
          );
          return;
        }
      }
      try {
        const record = descendant
          ? current.childRequests.cancel(threadId, requestId, {
              ...(reason !== undefined ? { resolution: { reason } } : {}),
              ...(at !== undefined ? { at } : {}),
            })
          : current.pending.cancel(requestId, {
              ...(at !== undefined ? { at } : {}),
            });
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
