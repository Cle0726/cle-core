/**
 * K8-1 P210: event-to-promise adapter for one agents-bridge turn.
 *
 * `AgentsBridge.sendTurn()` is event-driven -- its resolve value carries no documented
 * contract (the one real caller, `src/gateway/server-methods/agents-bridge.ts`, just
 * forwards it as an opaque `{ result }`). The actual completion signal is
 * `threadEventStore`'s `turn_completed` / `turn_failed` events for this thread+turn,
 * projected in `src/gateway/agents-bridge/index.ts` from the provider's `turn.terminal`.
 *
 * This adapter does not touch `attempt-execution.ts`'s `runAgentAttempt` call site --
 * per the repo's one-commit-per-piece rule it is a standalone, independently testable
 * piece first. Splicing `resolveAttemptExecutionRoute()`'s `"bridge-v1"` branch into the
 * real dispatch point is a separate commit (P210 Part 2).
 */
import type { AgentsBridge } from "../../gateway/agents-bridge/index.js";
import type { ThreadEventEnvelope, ThreadEventStore } from "../../gateway/thread-events.js";
import type { EmbeddedAgentRunResult } from "../embedded-agent-runner/types.js";

export type AwaitBridgeTurnResultParams = {
  threadId: string;
  turnId: string;
  bridge: AgentsBridge;
  threadEventStore: ThreadEventStore;
  /** Aborting cancels the turn via `bridge.stopSession()`; the promise still only
   * settles from a terminal thread event, never from the abort itself. */
  signal?: AbortSignal;
  /**
   * Fired synchronously for every incremental assistant-message chunk, before it is
   * accumulated into the eventual terminal result -- lets a caller (P210 Part 2's
   * `attempt-execution.ts` splice) forward live text to `onAgentEvent` so bridge-v1
   * sessions keep streaming instead of only emitting one batch at the end.
   */
  onChunk?: (chunk: { text: string; isReasoning: boolean }) => void;
  now?: () => number;
};

type AssistantMessageFields = {
  text?: unknown;
  delta?: unknown;
  thinking?: unknown;
  content?: unknown;
  role?: unknown;
};

/**
 * Normalizes one provider's `assistant_message` payload into plain text plus whether it
 * belongs to the reasoning lane. Claude emits `text` (block) / `delta` (stream) /
 * `thinking` (reasoning); Codex emits `delta` keyed by `itemId` for both lanes, with
 * reasoning chunks carrying `thinking` instead; Antigravity emits `content` tagged by
 * `role` (`"reasoning"` vs `"assistant"`). Checked in that priority order because a
 * `thinking` field is reasoning regardless of which other fields are also present.
 */
export function normalizeAssistantMessageChunk(
  fields: AssistantMessageFields,
): { text: string; isReasoning: boolean } | null {
  if (typeof fields.thinking === "string" && fields.thinking.length > 0) {
    return { text: fields.thinking, isReasoning: true };
  }
  if (typeof fields.text === "string" && fields.text.length > 0) {
    return { text: fields.text, isReasoning: false };
  }
  if (typeof fields.delta === "string" && fields.delta.length > 0) {
    return { text: fields.delta, isReasoning: false };
  }
  if (typeof fields.content === "string" && fields.content.length > 0) {
    return { text: fields.content, isReasoning: fields.role === "reasoning" };
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/**
 * Awaits one bridge-v1 turn's terminal event and resolves an `EmbeddedAgentRunResult`
 * shaped the way the legacy synchronous `runAgentAttempt` path returns one, so this stays
 * a drop-in return value for call sites built against that contract. Never rejects --
 * a provider failure surfaces as an `isError` payload plus `meta`, matching how the rest
 * of this result type represents terminal errors.
 *
 * Does not call `bridge.sendTurn()` itself: a caller that already started (or is
 * resuming) the turn only needs the terminal wait, so this purely subscribes and reacts.
 */
export function awaitBridgeTurnResult({
  threadId,
  turnId,
  threadEventStore,
  bridge,
  signal,
  onChunk,
  now = Date.now,
}: AwaitBridgeTurnResultParams): Promise<EmbeddedAgentRunResult> {
  const startedAt = now();
  return new Promise<EmbeddedAgentRunResult>((resolve) => {
    let visibleText = "";
    let reasoningText = "";
    let settled = false;

    const buildPayloads = (isError: boolean): NonNullable<EmbeddedAgentRunResult["payloads"]> => {
      const payloads: NonNullable<EmbeddedAgentRunResult["payloads"]> = [];
      if (reasoningText.length > 0) {
        payloads.push({ text: reasoningText, isReasoning: true });
      }
      // A failure signal must never be silently dropped: even when a turn produced
      // only reasoning text (so `payloads` is already non-empty), `isError` still
      // forces a visible payload through. Previously this only fired when
      // `payloads` was still empty, so a turn that reasoned but failed before
      // producing any visible text lost its `isError` marker entirely.
      if (isError || visibleText.length > 0 || payloads.length === 0) {
        payloads.push({ text: visibleText, ...(isError ? { isError: true } : {}) });
      }
      return payloads;
    };

    const finish = (build: () => EmbeddedAgentRunResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      unsubscribe();
      signal?.removeEventListener("abort", onAbort);
      resolve(build());
    };

    const unsubscribe = threadEventStore.subscribe(threadId, (envelope: ThreadEventEnvelope) => {
      const payload = asRecord(envelope.payload);
      if (payload.turnId !== undefined && payload.turnId !== turnId) {
        return;
      }
      if (envelope.kind === "assistant_message") {
        const chunk = normalizeAssistantMessageChunk(payload);
        if (chunk) {
          if (chunk.isReasoning) {
            reasoningText += chunk.text;
          } else {
            visibleText += chunk.text;
          }
          onChunk?.(chunk);
        }
        return;
      }
      if (envelope.kind === "turn_completed") {
        finish(() => ({
          payloads: buildPayloads(false),
          meta: { durationMs: now() - startedAt },
        }));
        return;
      }
      if (envelope.kind === "turn_failed") {
        const status = typeof payload.status === "string" ? payload.status : "failed";
        const aborted = status === "interrupted";
        finish(() => ({
          payloads: buildPayloads(true),
          meta: { durationMs: now() - startedAt, ...(aborted ? { aborted: true } : {}) },
        }));
      }
    });

    const onAbort = (): void => {
      void bridge.stopSession(threadId, { reason: "aborted" }).catch(() => {
        // Best-effort: the terminal event (if the provider still emits one) is what
        // settles this promise -- stopSession failing must never leave the caller hanging.
      });
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
    }
  });
}
