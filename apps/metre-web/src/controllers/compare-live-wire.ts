// DOM wiring for the side-by-side answer-compare feature (Mac W10-wire Part 1): binds the
// zero-DOM `CompareLiveController` to the four `CustomEvent`s `<metre-compare>` and the
// composer bubble (`compare-resolved`, `metre-compare-start`, `metre-compare-abort`,
// `metre-compare-reset`) and to the gateway's streamed `chat` events, and projects the
// controller's snapshot onto the handful of fields the host shell actually renders.
//
// Zero decision logic of its own -- every branch belongs to `CompareLiveController` or
// `../state/compare-state.ts`; this file only translates DOM events and gateway events into
// controller calls, and the controller's snapshot into plain fields, matching the thin-adapter
// boundary `main.ts`'s `bindLiveShellActions` already draws for the primary chat surface.
//
// Wiring: `main.ts` and `metre-app.ts` both consume this adapter -- it drives the live
// side-by-side compare dock, the start/abort/reset buttons, and the composer send lock
// while a compare run is in flight.

import {
  CompareLiveController,
  type CompareChatEventPayload,
  type CompareLiveRpcPort,
  type CompareLiveSnapshot,
  type CompareResolvedDetail,
  type StartCompareOptions,
} from "./compare-live-controller.js";
import type { CompareResolvedEventDetail } from "../components/compare/metre-compare.js";
import type { CompareModel } from "../state/compare-state.js";
import { extractChatHistoryMessageText } from "../transport/chat-history-client.js";

/** The handful of fields the host shell actually renders from a `CompareLiveSnapshot` --
 * everything else (runIds, sessionKey, attachmentsAllowed) stays an implementation detail
 * `getController()` can still reach when a caller genuinely needs it. */
export interface CompareLiveModelFields {
  readonly compareModel: CompareModel | null;
  readonly compareActive: boolean;
  readonly compareSendLocked: boolean;
}

/** Projects a `CompareLiveSnapshot` onto the fields a host shell's render pass reads. */
export function projectCompareLiveModel(snapshot: CompareLiveSnapshot): CompareLiveModelFields {
  return {
    compareModel: snapshot.model,
    compareActive: snapshot.active,
    compareSendLocked: snapshot.normalSendLocked,
  };
}

/** Minimal structural DOM target this module needs -- satisfied by any real `EventTarget`
 * (an element, `document`, `window`) or a test double. */
export interface CompareLiveWireTarget {
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

export interface BindCompareLiveOptions {
  readonly target: CompareLiveWireTarget;
  readonly rpc: CompareLiveRpcPort;
  readonly onChange: () => void;
  readonly onResolved?: (detail: CompareResolvedDetail) => void;
  readonly createId?: () => string;
}

export interface CompareLiveWireHandle {
  getModelFields(): CompareLiveModelFields;
  getController(): CompareLiveController;
  ingestGatewayEvent(event: { readonly event: string; readonly payload?: unknown }): void;
  dispose(): void;
}

/** Narrows an unknown gateway event payload down to `CompareChatEventPayload` by checking only
 * the one field that distinguishes a chat-stream payload from anything else routed through the
 * same gateway `chat` event name -- `state`'s closed set of four tokens. Every other field on
 * `CompareChatEventPayload` is optional, so nothing further needs checking. */
export function isCompareChatEventPayload(payload: unknown): payload is CompareChatEventPayload {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return false;
  }
  const state = (payload as { state?: unknown }).state;
  return state === "delta" || state === "final" || state === "aborted" || state === "error";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** A gateway chat snapshot carries assistant display blocks, not raw tool/reasoning metadata. */
function readAssistantReply(value: unknown): string | undefined {
  const message = asRecord(value);
  if (message?.role !== "assistant" || !Array.isArray(message.content)) {
    return undefined;
  }
  const content = message.content.filter((block) => asRecord(block)?.type === "text");
  return extractChatHistoryMessageText({ content }) || undefined;
}

function projectCompareChatEvent(payload: CompareChatEventPayload): CompareChatEventPayload | null {
  const event = payload as CompareChatEventPayload & {
    readonly message?: unknown;
    readonly deltaText?: unknown;
    readonly replace?: unknown;
  };
  if (
    [event.sessionKey, event.runId, event.idempotencyKey].some(
      (id) => id !== undefined && typeof id !== "string",
    )
  ) {
    return null;
  }
  const snapshot =
    event.state === "delta" || event.state === "final" ? readAssistantReply(event.message) : undefined;
  const deltaText =
    event.state === "delta" && typeof event.deltaText === "string" ? event.deltaText : undefined;
  return {
    sessionKey: event.sessionKey,
    runId: event.runId,
    idempotencyKey: event.idempotencyKey,
    state: event.state,
    errorMessage: typeof event.errorMessage === "string" ? event.errorMessage : undefined,
    // The producer's cumulative snapshot wins over its delta, avoiding double append.
    // Keep the older explicit flat snapshot/fragment contract for existing callers.
    text:
      (typeof event.text === "string" ? event.text : undefined) ??
      snapshot ??
      (event.replace === true ? deltaText : undefined),
    delta: deltaText ?? (typeof event.delta === "string" ? event.delta : undefined),
  };
}

/** Binds `CompareLiveController` to the DOM events `<metre-compare>` and the composer bubble,
 * and to the gateway's streamed `chat` events via `ingestGatewayEvent`. Every DOM handler
 * swallows its own errors (matching `bindLiveShellActions`'s contract) -- a rejected
 * `startCompare` (a W10 guard violation) must never crash event dispatch; there is no
 * error-surfacing UI slot for this slice. */
export function bindCompareLive(options: BindCompareLiveOptions): CompareLiveWireHandle {
  const controller = new CompareLiveController({
    rpc: options.rpc,
    onResolved: options.onResolved,
    createId: options.createId,
  });

  let disposed = false;
  const unsubscribe = controller.subscribe(() => {
    if (!disposed) {
      options.onChange();
    }
  });

  const handleResolved = (event: Event): void => {
    const resolution = (event as CustomEvent<CompareResolvedEventDetail>).detail?.resolution;
    if (!resolution) {
      return;
    }
    try {
      controller.resolve(resolution);
    } catch {
      // Safe fallback: no error-surfacing UI slot for a resolve attempted out of turn.
    }
  };

  const handleStart = (event: Event): void => {
    const detail = (event as CustomEvent<StartCompareOptions>).detail;
    if (
      typeof detail !== "object" ||
      detail === null ||
      typeof detail.sessionKey !== "string" ||
      typeof detail.prompt !== "string" ||
      !detail.sideA ||
      !detail.sideB
    ) {
      return;
    }
    try {
      controller.startCompare(detail);
    } catch {
      // Safe fallback: no error-surfacing UI slot for a W10 guard violation on this slice.
    }
  };

  const handleAbort = (event: Event): void => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (detail === null || detail === undefined) {
      controller.abortAll();
      return;
    }
    if (typeof detail !== "object" || Array.isArray(detail)) {
      return;
    }
    if ("sideId" in detail) {
      if (detail.sideId === "a" || detail.sideId === "b") {
        controller.abortSide(detail.sideId);
      }
    } else if (Object.keys(detail).length === 0) {
      controller.abortAll();
    }
  };

  const handleReset = (): void => {
    try {
      controller.reset();
    } catch {
      // Safe fallback: no error-surfacing UI slot for a reset attempted while still streaming.
    }
  };

  options.target.addEventListener("compare-resolved", handleResolved);
  options.target.addEventListener("metre-compare-start", handleStart);
  options.target.addEventListener("metre-compare-abort", handleAbort);
  options.target.addEventListener("metre-compare-reset", handleReset);

  return {
    getModelFields(): CompareLiveModelFields {
      return projectCompareLiveModel(controller.getSnapshot());
    },
    getController(): CompareLiveController {
      return controller;
    },
    ingestGatewayEvent(event: { readonly event: string; readonly payload?: unknown }): void {
      if (disposed || event.event !== "chat" || !isCompareChatEventPayload(event.payload)) {
        return;
      }
      const payload = projectCompareChatEvent(event.payload);
      if (payload) {
        controller.ingestChatEvent(payload);
      }
    },
    dispose(): void {
      disposed = true;
      options.target.removeEventListener("compare-resolved", handleResolved);
      options.target.removeEventListener("metre-compare-start", handleStart);
      options.target.removeEventListener("metre-compare-abort", handleAbort);
      options.target.removeEventListener("metre-compare-reset", handleReset);
      unsubscribe();
      controller.dispose();
    },
  };
}
