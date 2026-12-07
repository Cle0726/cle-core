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
// Scope note: this file and its sibling test are the full extent of this slice. It is
// intentionally not wired into `metre-app.ts` or `main.ts` -- same boundary
// `compare-live-controller.ts` already drew for its own PR.

import {
  CompareLiveController,
  type CompareChatEventPayload,
  type CompareLiveRpcPort,
  type CompareLiveSnapshot,
  type CompareResolvedDetail,
  type StartCompareOptions,
} from "./compare-live-controller.js";
import type { CompareResolvedEventDetail } from "../components/compare/metre-compare.js";
import type { CompareModel, CompareSideId } from "../state/compare-state.js";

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
    const sideId = (event as CustomEvent<{ readonly sideId?: CompareSideId }>).detail?.sideId;
    if (sideId === "a" || sideId === "b") {
      controller.abortSide(sideId);
    } else {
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
      controller.ingestChatEvent(event.payload);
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
