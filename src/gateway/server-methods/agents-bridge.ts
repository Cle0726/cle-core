// K8-3 PR-0b: agents.bridge.* gateway RPCs expose the already-implemented K8-2e
// AgentsBridge (src/gateway/agents-bridge/index.ts) over the network. Until this file,
// `createAgentsBridge()` was fully implemented and unit-tested but never reachable by any
// gateway client -- production external-provider orchestration still went through the
// `pinkie.engines.*` plugin surface. This is a read/operate RPC bridge only: it forwards
// validated params to the bridge instance and shapes its results/errors; it never reaches
// into provider adapter internals.
//
// Handler shapes mirror ./thread-events.ts: each method reads a plain params record,
// validates required inputs, and answers through respond(ok, payload, error) using
// errorShape(ErrorCodes.INVALID_REQUEST, ...). Domain validation errors raised by the
// K8-2e bridge (TypeError / RangeError) are converted to INVALID_REQUEST so a bad request
// never surfaces as an internal gateway failure.
import { ErrorCodes, errorShape } from "../../../packages/gateway-protocol/src/index.js";
import { getDefaultAgentsBridge } from "../agents-bridge-runtime.js";
import type { AgentsBridge } from "../agents-bridge/index.js";
import { getDefaultThreadEventsSubsystem } from "../thread-events-subsystem.js";
import { isBoardDispatchPaused } from "./metre-board.js";
import type { GatewayRequestHandlers, RespondFn } from "./types.js";

function paramRecord(params: unknown): Record<string, unknown> {
  return params && typeof params === "object" ? (params as Record<string, unknown>) : {};
}

function readString(params: Record<string, unknown>, key: string): string | undefined {
  const value = params[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function readNumber(params: Record<string, unknown>, key: string): number | undefined {
  const value = params[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readStringOrNumber(
  params: Record<string, unknown>,
  key: string,
): string | number | undefined {
  const value = params[key];
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Domain errors from the K8-2e bridge are all caller-fixable, so they map to INVALID_REQUEST. */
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

export function createAgentsBridgeHandlers(bridge?: AgentsBridge): GatewayRequestHandlers {
  const resolveBridge = () => bridge ?? getDefaultAgentsBridge();
  return {
    "agents.bridge.start": async ({ params, respond }) => {
      const input = paramRecord(params);
      const threadId = requireThreadId(input, respond);
      if (!threadId) {
        return;
      }
      const provider = readString(input, "provider");
      if (!provider) {
        respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, "provider is required"));
        return;
      }
      const model = readString(input, "model");
      const providerThreadId = readString(input, "providerThreadId");
      const parentThreadId = readString(input, "parentThreadId");
      const title = readString(input, "title");
      // K8-4: a paused board (metre.board.pause / stopAll) accepts no new voices.
      if (isBoardDispatchPaused(getDefaultThreadEventsSubsystem(), parentThreadId)) {
        respond(
          false,
          undefined,
          errorShape(
            ErrorCodes.INVALID_REQUEST,
            "metre board is paused: new work is not dispatched",
          ),
        );
        return;
      }
      try {
        const session = await resolveBridge().startSession({
          threadId,
          provider,
          ...(input.policy !== undefined ? { policy: input.policy as never } : {}),
          ...(model !== undefined ? { model } : {}),
          ...(providerThreadId !== undefined ? { providerThreadId } : {}),
          ...(parentThreadId !== undefined ? { parentThreadId } : {}),
          ...(title !== undefined ? { title } : {}),
        });
        respond(true, { session });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },

    "agents.bridge.sendTurn": async ({ params, respond }) => {
      const input = paramRecord(params);
      const threadId = requireThreadId(input, respond);
      if (!threadId) {
        return;
      }
      const turnId = readString(input, "turnId");
      if (!turnId) {
        respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, "turnId is required"));
        return;
      }
      if (!("input" in input) || input.input === undefined) {
        respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, "input is required"));
        return;
      }
      const model = readString(input, "model");
      try {
        const result = await resolveBridge().sendTurn({
          threadId,
          turnId,
          input: input.input,
          ...(input.policy !== undefined ? { policy: input.policy as never } : {}),
          ...(model !== undefined ? { model } : {}),
        });
        respond(true, { result });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },

    "agents.bridge.stop": async ({ params, respond }) => {
      const input = paramRecord(params);
      const threadId = requireThreadId(input, respond);
      if (!threadId) {
        return;
      }
      const reason = readString(input, "reason");
      const at = readNumber(input, "at");
      try {
        const session = await resolveBridge().stopSession(threadId, {
          ...(reason !== undefined ? { reason } : {}),
          ...(at !== undefined ? { at } : {}),
        });
        respond(true, { session });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },

    "agents.bridge.respondApproval": async ({ params, respond }) => {
      const input = paramRecord(params);
      const threadId = requireThreadId(input, respond);
      if (!threadId) {
        return;
      }
      const requestId = readStringOrNumber(input, "requestId");
      if (requestId === undefined) {
        respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, "requestId is required"));
        return;
      }
      const decision = readString(input, "decision");
      const optionId = readString(input, "optionId");
      const at = readNumber(input, "at");
      try {
        const resolution = await resolveBridge().respondApproval({
          threadId,
          requestId,
          ...(decision !== undefined ? { decision } : {}),
          ...(optionId !== undefined ? { optionId } : {}),
          ...(input.input !== undefined ? { input: input.input } : {}),
          ...(input.result !== undefined ? { result: input.result } : {}),
          ...(at !== undefined ? { at } : {}),
        });
        respond(true, { resolution });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },

    "agents.bridge.getSession": ({ params, respond }) => {
      const input = paramRecord(params);
      const threadId = requireThreadId(input, respond);
      if (!threadId) {
        return;
      }
      try {
        respond(true, { session: resolveBridge().getSession(threadId) });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },

    "agents.bridge.listSessions": ({ respond }) => {
      try {
        respond(true, { sessions: resolveBridge().listSessions() });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },
  };
}

export const agentsBridgeHandlers: GatewayRequestHandlers = createAgentsBridgeHandlers();
