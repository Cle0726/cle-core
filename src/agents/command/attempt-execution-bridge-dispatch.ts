/**
 * K8-1 P210 Part 2: the actual bridge-v1 turn dispatch -- combines session
 * start/reuse (`ensureBridgeSession`) with the event-to-promise terminal wait
 * (`awaitBridgeTurnResult`) and the `sendTurn` call itself into one awaitable
 * `EmbeddedAgentRunResult`, matching what `runAgentAttempt`'s legacy CLI/embedded
 * branches already return.
 *
 * Ordering is load-bearing: `awaitBridgeTurnResult` must subscribe to the thread's
 * event store *before* `sendTurn` is called, so a same-tick terminal event can never
 * be missed. Session start/reuse happens first since it is a precondition for
 * `sendTurn`, not a race with it.
 *
 * `sendTurn` rejecting (e.g. a session that failed to open, or the adapter itself
 * rejecting outright) means no terminal thread event will ever arrive for this
 * `turnId` -- `awaitBridgeTurnResult`'s subscription would otherwise wait forever.
 * This dispatcher aborts that wait (reusing the caller's `AbortSignal` machinery:
 * an internal controller is aborted, which triggers `awaitBridgeTurnResult`'s own
 * `bridge.stopSession()` best-effort cleanup) and resolves with a synthesized
 * `isError` result instead of leaving the caller hanging.
 *
 * Still a standalone, independently-testable module, not yet called from
 * `attempt-execution.ts`'s `runAgentAttempt` dispatch point -- splicing
 * `resolveAttemptExecutionRoute()` / `resolveBridgeProviderName()` into that shared,
 * 120+-test call site is the next, separate commit so it can be verified against the
 * full existing CLI/embedded test suite on its own.
 */
import { randomUUID } from "node:crypto";
import type {
  AgentsBridge,
  ExternalProviderName,
  SendExternalTurnParams,
} from "../../gateway/agents-bridge/index.js";
import type { ThreadEventStore } from "../../gateway/thread-events.js";
import type { EmbeddedAgentRunResult } from "../embedded-agent-runner/types.js";
import { ensureBridgeSession } from "./attempt-execution-bridge-session.js";
import { awaitBridgeTurnResult } from "./attempt-execution-bridge-turn.js";

export type RunBridgeV1AgentAttemptParams = {
  bridge: AgentsBridge;
  threadEventStore: ThreadEventStore;
  threadId: string;
  provider: ExternalProviderName;
  input: unknown;
  policy?: SendExternalTurnParams["policy"];
  model?: string | null;
  providerThreadId?: string;
  parentThreadId?: string;
  title?: string;
  abortSignal?: AbortSignal;
  /** Forwarded live text so bridge-v1 turns stream instead of batching at the end. */
  onChunk?: (chunk: { text: string; isReasoning: boolean }) => void;
  /** Overridable only for tests; production callers should omit this. */
  turnId?: string;
  now?: () => number;
};

function buildSendTurnFailureResult(
  error: unknown,
  startedAt: number,
  now: () => number,
): EmbeddedAgentRunResult {
  const message = error instanceof Error ? error.message : String(error);
  return {
    payloads: [{ text: message, isError: true }],
    meta: { durationMs: now() - startedAt },
  };
}

/**
 * Runs one bridge-v1 turn end-to-end: ensures the session is open, sends the turn, and
 * resolves once the matching terminal thread event arrives (or, if `sendTurn` itself
 * rejects, resolves immediately with a synthesized error result rather than waiting on
 * an event that will never come).
 */
export async function runBridgeV1AgentAttempt(
  params: RunBridgeV1AgentAttemptParams,
): Promise<EmbeddedAgentRunResult> {
  const now = params.now ?? Date.now;
  const startedAt = now();
  const turnId = params.turnId ?? randomUUID();

  await ensureBridgeSession({
    bridge: params.bridge,
    threadId: params.threadId,
    provider: params.provider,
    ...(params.policy !== undefined ? { policy: params.policy } : {}),
    ...(params.model !== undefined ? { model: params.model } : {}),
    ...(params.providerThreadId !== undefined ? { providerThreadId: params.providerThreadId } : {}),
    ...(params.parentThreadId !== undefined ? { parentThreadId: params.parentThreadId } : {}),
    ...(params.title !== undefined ? { title: params.title } : {}),
  });

  // Lets a sendTurn rejection cut the wait short without disturbing a caller-supplied
  // abortSignal's own semantics (external abort vs. internal "give up" are different
  // reasons, so they get separate controllers joined into one listener).
  const internalAbort = new AbortController();
  const onExternalAbort = () => internalAbort.abort();
  params.abortSignal?.addEventListener("abort", onExternalAbort, { once: true });
  if (params.abortSignal?.aborted) {
    internalAbort.abort();
  }

  const terminalPromise = awaitBridgeTurnResult({
    threadId: params.threadId,
    turnId,
    bridge: params.bridge,
    threadEventStore: params.threadEventStore,
    signal: internalAbort.signal,
    ...(params.onChunk ? { onChunk: params.onChunk } : {}),
    now,
  });

  try {
    await params.bridge.sendTurn({
      threadId: params.threadId,
      turnId,
      input: params.input,
      ...(params.policy !== undefined ? { policy: params.policy } : {}),
      ...(params.model !== undefined ? { model: params.model } : {}),
    });
  } catch (error) {
    internalAbort.abort();
    params.abortSignal?.removeEventListener("abort", onExternalAbort);
    return buildSendTurnFailureResult(error, startedAt, now);
  }

  const result = await terminalPromise;
  params.abortSignal?.removeEventListener("abort", onExternalAbort);
  return result;
}
