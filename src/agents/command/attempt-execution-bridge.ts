/**
 * K8-1 P210: decides which orchestration generation owns a session's
 * provider execution routing — the legacy `runCliAgent`/`runEmbeddedAgent`
 * path in `attempt-execution.ts`, or the new three-adapter
 * `agents-bridge-runtime.ts` singleton (Claude/Codex/Antigravity).
 *
 * Pure and side-effect free so the decision is unit-testable without
 * constructing a real SessionEntry, config, or bridge instance. The actual
 * splice into `runAgentAttempt` stays a thin call-site change in
 * `attempt-execution.ts`.
 */
import type { SessionEntry } from "../../config/sessions/types.js";

export type AttemptExecutionRoute = "bridge-v1" | "legacy";

/**
 * A session has legacy CLI history when it has ever bound a CLI session id
 * (current `cliSessionBindings`, the older `cliSessionIds` map, or the
 * original single-provider `claudeCliSessionId` field). Any of these means
 * the session has live provider-side state the legacy runtime owns, so it
 * must keep using the legacy path even without an explicit stamp.
 */
function hasLegacyCliSessionHistory(entry: SessionEntry | undefined): boolean {
  if (!entry) {
    return false;
  }
  if (entry.claudeCliSessionId) {
    return true;
  }
  if (entry.cliSessionIds && Object.keys(entry.cliSessionIds).length > 0) {
    return true;
  }
  if (entry.cliSessionBindings && Object.keys(entry.cliSessionBindings).length > 0) {
    return true;
  }
  return false;
}

/**
 * Resolves the orchestration route for one agent attempt.
 *
 * - An explicit `"bridge-v1"` stamp always wins: once a session is stamped,
 *   it never falls back to legacy even if it later picks up CLI history
 *   through some other path (stamps are never silently downgraded).
 * - No stamp but existing legacy CLI session history: stay on legacy so an
 *   in-flight CLI-backed conversation never jumps runtimes mid-session.
 * - No stamp and no legacy history: a genuinely new session, routed to the
 *   bridge.
 */
export function resolveAttemptExecutionRoute(
  sessionEntry: SessionEntry | undefined,
): AttemptExecutionRoute {
  if (sessionEntry?.agentRuntimeGeneration === "bridge-v1") {
    return "bridge-v1";
  }
  if (hasLegacyCliSessionHistory(sessionEntry)) {
    return "legacy";
  }
  return "bridge-v1";
}
