/**
 * K8-1 P210 Part 2 (gated rollout): decides whether a session attempt may
 * actually be dispatched through `runBridgeV1AgentAttempt()`.
 *
 * `resolveAttemptExecutionRoute()` already decides a brand-new session's
 * *intended* generation (bridge-v1 by default, once it has no legacy CLI
 * history) -- but intent alone must never flip production's default
 * behavior. This is the explicit opt-in gate the coordinator required
 * before splicing that intent into `attempt-execution.ts`'s real dispatch:
 * default OFF, so every existing `claude-cli`/`codex-cli` production
 * session and the full `attempt-execution.cli.test.ts` suite keep their
 * current legacy behavior unchanged unless this returns true.
 *
 * Pure and side-effect free (besides reading `env`), so it is unit-testable
 * without constructing a real bridge, session store, or config.
 */
import type { SessionEntry } from "../../config/sessions/types.js";

/** Opt-in env switch for the bridge-v1 rollout. Unset, or anything but "1", means off. */
const BRIDGE_V1_ROLLOUT_ENV_KEY = "PINKIE_AGENTS_BRIDGE_V1";

/**
 * Returns whether this attempt may route through bridge-v1.
 *
 * - A session already explicitly stamped `agentRuntimeGeneration: "bridge-v1"`
 *   always passes, regardless of the rollout switch's current state: once a
 *   session has committed to the bridge, flipping the switch back off must
 *   never strand its in-flight conversation on a legacy path that no longer
 *   recognizes its session state (mirrors `resolveAttemptExecutionRoute()`'s
 *   own "a stamp is never silently downgraded" rule).
 * - Otherwise, only the explicit opt-in env var lets a *new* session start
 *   on bridge-v1. Default is false.
 */
export function isBridgeV1RolloutEnabled(params: {
  sessionEntry: SessionEntry | undefined;
  env?: NodeJS.ProcessEnv;
}): boolean {
  if (params.sessionEntry?.agentRuntimeGeneration === "bridge-v1") {
    return true;
  }
  return (params.env ?? process.env)[BRIDGE_V1_ROLLOUT_ENV_KEY] === "1";
}
