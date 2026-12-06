/**
 * K8-1 P210 (continued): maps the provider/runtime ids already resolved inside
 * `attempt-execution.ts`'s `runAgentAttempt` onto the `agents-bridge` adapter namespace
 * (`ExternalProviderName` = `"claude" | "codex" | "antigravity"`).
 *
 * These two id spaces don't overlap by construction: `attempt-execution.ts` resolves
 * CLI execution providers like `"claude-cli"` / `"codex-cli"` / `"google-gemini-cli"` /
 * `"qwen-cli"` (see `isCliProvider()`/`cliExecutionProvider`), and native harness runtimes
 * like `"openclaw"` / `"codex"` / arbitrary plugin harness ids (see
 * `resolveAvailableAgentHarnessPolicy()`'s `AgentHarnessPolicy.runtime`). No existing
 * function translates either id space into `agents-bridge`'s three adapters, so this is a
 * new, independent, pure helper -- not a rename of something that already existed.
 *
 * Deliberately returns `undefined` (meaning: no bridge adapter, stay on the `legacy`
 * `attempt-execution.ts` dispatch) for everything it doesn't explicitly recognize. That
 * is the safe default for a provider id space this wide: a provider this helper has never
 * seen must never silently start routing through the bridge.
 *
 * Antigravity note (resolves the open question from this PR's own history): there is no
 * CLI runtime or harness-runtime value named `"antigravity"` anywhere in this provider-id
 * space. ACP/antigravity sessions are started through `sessions_spawn(runtime="acp")` /
 * `acp-spawn.ts`, a dispatch path that never calls `runAgentAttempt` at all. So this helper
 * has no antigravity case to handle at this call site by construction, not because the
 * mapping is still missing -- `resolveBridgeProviderName` only ever returns `"claude"` or
 * `"codex"`, never `"antigravity"`, and that is intentional, not partial.
 */
import type { ExternalProviderName } from "../../gateway/agents-bridge/index.js";

const CLI_PROVIDER_BRIDGE_MAP: Readonly<Record<string, ExternalProviderName>> = Object.freeze({
  "claude-cli": "claude",
  "codex-cli": "codex",
});

/**
 * Resolves the `agents-bridge` adapter (if any) that should execute a turn, from the
 * provider/runtime ids `runAgentAttempt` has already resolved.
 *
 * - CLI execution providers: only `claude-cli` and `codex-cli` have a bridge adapter today;
 *   every other CLI runtime (`google-gemini-cli`, `qwen-cli`, future ones) returns
 *   `undefined` and keeps running through the legacy `runCliAgent` path.
 * - Non-CLI harness runtimes: only the native Codex app-server harness (`runtime ===
 *   "codex"`, no CLI involved) maps to the bridge's `"codex"` adapter. `"openclaw"`,
 *   `"auto"`, and any plugin harness id return `undefined`.
 */
export function resolveBridgeProviderName(params: {
  isCliExecutionProvider: boolean;
  cliExecutionProvider: string;
  harnessRuntime: string;
}): ExternalProviderName | undefined {
  if (params.isCliExecutionProvider) {
    const normalized = params.cliExecutionProvider.trim().toLowerCase();
    return CLI_PROVIDER_BRIDGE_MAP[normalized];
  }
  return params.harnessRuntime === "codex" ? "codex" : undefined;
}
