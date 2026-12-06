/**
 * K8-1 P210 Part 2: starts or resumes a bridge-v1 session for one thread.
 *
 * `AgentsBridge.startSession()` throws if called twice for the same thread with an
 * already-open session for a *different* provider, and is otherwise a cheap no-op
 * reuse (it returns the existing snapshot). But nothing upstream of this helper should
 * have to know that nuance or carry the in-memory bridge's lifetime across a process
 * restart -- `bridge.getSession(threadId)` only ever reflects the *current* process's
 * in-memory state, so a restarted process always sees `null` for a thread that in fact
 * has a live provider-side session.
 *
 * This helper is deliberately narrow: it only decides whether to call `startSession`,
 * never `sendTurn`. Sending the turn and awaiting its terminal result is
 * `attempt-execution-bridge-turn.ts`'s job (subscribe-before-send, to never miss a
 * same-tick terminal event); splicing all three steps into `runAgentAttempt` is the
 * next, separate commit.
 */
import type {
  AgentsBridge,
  ExternalProviderName,
  ExternalSessionSnapshot,
  StartExternalSessionParams,
} from "../../gateway/agents-bridge/index.js";

export type EnsureBridgeSessionParams = {
  bridge: AgentsBridge;
  threadId: string;
  provider: ExternalProviderName;
  policy?: StartExternalSessionParams["policy"];
  model?: string | null;
  providerThreadId?: string;
  parentThreadId?: string;
  title?: string;
};

export type EnsureBridgeSessionResult = {
  snapshot: ExternalSessionSnapshot;
  /** True when this call actually invoked `startSession`; false when an already-open
   * session for this thread (same provider) was reused as-is. */
  started: boolean;
};

/**
 * Ensures a bridge-v1 session is open for `params.threadId`, starting one only when
 * none is already open in this process.
 *
 * - `bridge.getSession(threadId)` reporting an `\"open\"` session is authoritative and
 *   short-circuits straight to reuse -- no `startSession` call, no provider round trip.
 * - Otherwise calls `startSession`, which itself tolerates being called again for an
 *   already-open-same-provider thread (returns the existing snapshot rather than
 *   erroring); it only throws when the existing open session belongs to a *different*
 *   provider, which this helper lets propagate -- a thread's provider must never
 *   silently switch underneath an in-flight session.
 */
export async function ensureBridgeSession(
  params: EnsureBridgeSessionParams,
): Promise<EnsureBridgeSessionResult> {
  const existing = params.bridge.getSession(params.threadId);
  if (existing && existing.status === "open") {
    return { snapshot: existing, started: false };
  }
  const snapshot = await params.bridge.startSession({
    threadId: params.threadId,
    provider: params.provider,
    ...(params.policy !== undefined ? { policy: params.policy } : {}),
    ...(params.model !== undefined ? { model: params.model } : {}),
    ...(params.providerThreadId !== undefined ? { providerThreadId: params.providerThreadId } : {}),
    ...(params.parentThreadId !== undefined ? { parentThreadId: params.parentThreadId } : {}),
    ...(params.title !== undefined ? { title: params.title } : {}),
  });
  return { snapshot, started: true };
}
