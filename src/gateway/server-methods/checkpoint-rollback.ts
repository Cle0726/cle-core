// sessions.checkpoint.rollback-plan: read-only RPC that classifies turn items into
// keep/drop for a checkpoint rollback. No persistence; callers apply the plan.
import { normalizeOptionalString } from "@openclaw/normalization-core/string-coerce";
import {
  ErrorCodes,
  errorShape,
  validateSessionsCheckpointRollbackPlanParams,
} from "../../../packages/gateway-protocol/src/index.js";
import { planCheckpointRollback } from "../checkpoint-rollback.js";
import { listSessionCompactionCheckpoints } from "../session-compaction-checkpoints.js";
import { resolveRequestedSessionAgentId } from "../session-create-service.js";
import { loadSessionEntry } from "../session-utils.js";
import type { GatewayRequestHandlers } from "./types.js";
import { assertValidParams } from "./validation.js";

export const checkpointRollbackHandlers: GatewayRequestHandlers = {
  "sessions.checkpoint.rollback-plan": ({ params, respond, context }) => {
    if (
      !assertValidParams(
        params,
        validateSessionsCheckpointRollbackPlanParams,
        "sessions.checkpoint.rollback-plan",
        respond,
      )
    ) {
      return;
    }
    const key = normalizeOptionalString(params.key) ?? "";
    if (!key) {
      respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, "key required"));
      return;
    }
    const cfg = context.getRuntimeConfig();
    const requestedAgent = resolveRequestedSessionAgentId(cfg, key, params.agentId);
    if (!requestedAgent.ok) {
      respond(false, undefined, requestedAgent.error);
      return;
    }
    const { entry, canonicalKey } = loadSessionEntry(key, { agentId: requestedAgent.agentId });
    const plan = planCheckpointRollback({
      checkpoints: listSessionCompactionCheckpoints(entry),
      rollbackKey: params.rollbackKey,
      items: params.items,
    });
    // Planning failures are domain outcomes, not transport errors.
    respond(true, { key: canonicalKey, ...plan }, undefined);
  },
};
