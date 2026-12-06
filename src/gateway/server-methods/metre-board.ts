// K8-4: read-only gateway RPCs over the pure metre-board projection.
//
// The handlers never invent sample data: every figure comes from the injected thread
// events subsystem (thread registry, event envelopes and pending records). Validation
// mirrors ./thread-events.ts so a malformed request is always an INVALID_REQUEST reply
// rather than an uncaught exception.

import { ErrorCodes, errorShape } from "../../../packages/gateway-protocol/src/index.js";
import {
  countPendingQuestionsFromEvents,
  projectExternalVoicesFromEvents,
  projectMetreBoardFromEvents,
  type BoardPendingInput,
  type BoardThreadMeta,
} from "../metre-board-projection.js";
import {
  getDefaultThreadEventsSubsystem,
  type ThreadEventsSubsystem,
} from "../thread-events-subsystem.js";
import type { ThreadEventEnvelope } from "../thread-events.js";
import type { GatewayRequestHandlers, RespondFn } from "./types.js";

type BoardScope = {
  readonly threadIds?: readonly string[];
  readonly parentThreadId?: string;
};

type ScopeResult = { ok: true; scope: BoardScope } | { ok: false };

type BoardData = {
  events: ThreadEventEnvelope[];
  threads: BoardThreadMeta[];
  pendingRecords: BoardPendingInput[];
};

function paramRecord(params: unknown): Record<string, unknown> {
  return params && typeof params === "object" ? (params as Record<string, unknown>) : {};
}

function reject(respond: RespondFn, message: string): void {
  respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, message));
}

function readThreadIds(
  input: Record<string, unknown>,
  respond: RespondFn,
): readonly string[] | undefined | null {
  if (!Object.hasOwn(input, "threadIds") || input.threadIds === undefined) {
    return undefined;
  }
  const raw = input.threadIds;
  if (!Array.isArray(raw)) {
    reject(respond, "threadIds must be an array of non-empty strings");
    return null;
  }
  const threadIds: string[] = [];
  for (const value of raw) {
    if (typeof value !== "string" || value.trim() === "") {
      reject(respond, "threadIds must be an array of non-empty strings");
      return null;
    }
    const threadId = value.trim();
    if (!threadIds.includes(threadId)) {
      threadIds.push(threadId);
    }
  }
  return threadIds;
}

function readParentThreadId(
  input: Record<string, unknown>,
  respond: RespondFn,
): string | undefined | null {
  if (!Object.hasOwn(input, "parentThreadId") || input.parentThreadId === undefined) {
    return undefined;
  }
  const raw = input.parentThreadId;
  if (typeof raw !== "string" || raw.trim() === "") {
    reject(respond, "parentThreadId must be a non-empty string");
    return null;
  }
  return raw.trim();
}

function readNow(input: Record<string, unknown>, respond: RespondFn): number | undefined | null {
  if (!Object.hasOwn(input, "now") || input.now === undefined) {
    return undefined;
  }
  const value = input.now;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    reject(respond, "now must be a finite number");
    return null;
  }
  return value;
}

function readScope(input: Record<string, unknown>, respond: RespondFn): ScopeResult {
  const threadIds = readThreadIds(input, respond);
  if (threadIds === null) {
    return { ok: false };
  }
  const parentThreadId = readParentThreadId(input, respond);
  if (parentThreadId === null) {
    return { ok: false };
  }
  return {
    ok: true,
    scope: {
      ...(threadIds !== undefined ? { threadIds } : {}),
      ...(parentThreadId !== undefined ? { parentThreadId } : {}),
    },
  };
}

/**
 * An explicit `threadIds` list wins over `parentThreadId`; otherwise the parent scope
 * contains the parent itself plus every registered descendant (children, grandchildren, ...).
 */
function resolveThreadIds(current: ThreadEventsSubsystem, scope: BoardScope) {
  const registrations = current.listThreads();
  if (scope.threadIds !== undefined) {
    const requested = [...scope.threadIds];
    const known = registrations.filter((entry) => requested.includes(entry.threadId));
    return {
      threadIds: requested,
      known,
    };
  }

  if (scope.parentThreadId !== undefined) {
    const ids = new Set<string>([scope.parentThreadId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const entry of registrations) {
        if (entry.parentThreadId && ids.has(entry.parentThreadId) && !ids.has(entry.threadId)) {
          ids.add(entry.threadId);
          grew = true;
        }
      }
    }
    return {
      threadIds: [...ids],
      known: registrations.filter((entry) => ids.has(entry.threadId)),
    };
  }

  return {
    threadIds: registrations.map((entry) => entry.threadId),
    known: registrations,
  };
}

/** Prefer the `pending.list({ threadId })` contract; fall back to the store's listPending shape. */
function listPendingRecords(current: ThreadEventsSubsystem, threadId: string): readonly unknown[] {
  const store = current.pending as unknown as {
    list?: (query: { threadId: string }) => unknown;
    listPending?: (threadId: string) => unknown;
  };
  const result =
    typeof store.list === "function"
      ? store.list({ threadId })
      : typeof store.listPending === "function"
        ? store.listPending(threadId)
        : [];
  return Array.isArray(result) ? result : [];
}

function collectBoardData(current: ThreadEventsSubsystem, scope: BoardScope): BoardData {
  const { threadIds, known } = resolveThreadIds(current, scope);
  const threads: BoardThreadMeta[] = known.map((entry) =>
    entry.title !== undefined
      ? {
          threadId: entry.threadId,
          title: entry.title,
          parentThreadId: entry.parentThreadId ?? null,
        }
      : {
          threadId: entry.threadId,
          parentThreadId: entry.parentThreadId ?? null,
        },
  );

  const events: ThreadEventEnvelope[] = [];
  const pendingRecords: BoardPendingInput[] = [];
  for (const threadId of threadIds) {
    const replay = current.events.replayAfter(threadId);
    if (Array.isArray(replay?.events)) {
      events.push(...replay.events);
    }
    pendingRecords.push(...(listPendingRecords(current, threadId) as readonly BoardPendingInput[]));
  }
  return { events, threads, pendingRecords };
}

/** Domain store errors are caller-fixable, matching the thread-events gateway style. */
function isDomainError(error: unknown): boolean {
  return error instanceof TypeError || error instanceof RangeError;
}

function toInvalidRequest(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return errorShape(ErrorCodes.INVALID_REQUEST, message);
}

export function createMetreBoardHandlers(
  subsystemOrGetter?: ThreadEventsSubsystem | (() => ThreadEventsSubsystem),
): GatewayRequestHandlers {
  const resolveSubsystem = () =>
    typeof subsystemOrGetter === "function"
      ? subsystemOrGetter()
      : (subsystemOrGetter ?? getDefaultThreadEventsSubsystem());

  return {
    "metre.board.snapshot": ({ params, respond }) => {
      const parsedScope = readScope(paramRecord(params), respond);
      if (!parsedScope.ok) {
        return;
      }
      const now = readNow(paramRecord(params), respond);
      if (now === null) {
        return;
      }
      try {
        const current = resolveSubsystem();
        const data = collectBoardData(current, parsedScope.scope);
        respond(
          true,
          projectMetreBoardFromEvents({
            events: data.events,
            threads: data.threads,
            pendingRecords: data.pendingRecords,
            ...(now !== undefined ? { now } : {}),
          }),
        );
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },

    "metre.board.pendingCount": ({ params, respond }) => {
      const parsedScope = readScope(paramRecord(params), respond);
      if (!parsedScope.ok) {
        return;
      }
      try {
        const current = resolveSubsystem();
        const data = collectBoardData(current, parsedScope.scope);
        respond(true, {
          count: countPendingQuestionsFromEvents(data.events, data.pendingRecords),
        });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },

    "metre.board.externalVoices": ({ params, respond }) => {
      const parsedScope = readScope(paramRecord(params), respond);
      if (!parsedScope.ok) {
        return;
      }
      try {
        const current = resolveSubsystem();
        const data = collectBoardData(current, parsedScope.scope);
        respond(true, {
          voices: projectExternalVoicesFromEvents(data.events, data.threads),
        });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },
  };
}

export const metreBoardHandlers: GatewayRequestHandlers = createMetreBoardHandlers();
