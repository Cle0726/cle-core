// K8-4: gateway RPCs over the pure metre-board projection (reads) plus the K2 control
// writes `metre.board.pause / stopAll / resume` (operator.write; see core-descriptors).
//
// The handlers never invent sample data: every figure comes from the injected thread
// events subsystem (thread registry, event envelopes and pending records). Validation
// mirrors ./thread-events.ts so a malformed request is always an INVALID_REQUEST reply
// rather than an uncaught exception.

import { ErrorCodes, errorShape } from "../../../packages/gateway-protocol/src/index.js";
import { getDefaultAgentsBridge } from "../agents-bridge-runtime.js";
import type { AgentsBridge } from "../agents-bridge/index.js";
import {
  METRE_BOARD_CONTROL_KIND,
  hasBoardControlEvents,
  reduceBoardControl,
  type BoardControlAction,
  type BoardControlState,
} from "../metre-board-control.js";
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

/** Context of the calling request, forwarded so a built-in abort runs as the same client. */
export type MetreBoardAbortContext = Record<string, unknown>;

export type MetreBoardControlDeps = {
  /** External-engine bridge (voices stop via `stopSession`, never `chat.abort`). */
  bridge?: AgentsBridge | (() => AgentsBridge);
  /** Abort one built-in (gateway chat) session. Resolve false / throw when it could not be stopped. */
  abortSession?: (threadId: string, request: MetreBoardAbortContext) => Promise<boolean>;
};

const ACTIVE_LIFECYCLE_STATES = new Set(["queued", "running", "waiting"]);

async function defaultAbortSession(
  threadId: string,
  request: MetreBoardAbortContext,
): Promise<boolean> {
  const { chatHandlers } = await import("./chat.js");
  let ok = false;
  await chatHandlers["chat.abort"]({
    ...request,
    params: { sessionKey: threadId },
    respond: (accepted: boolean) => {
      ok = accepted;
    },
  } as never);
  return ok;
}

function controlStateOf(current: ThreadEventsSubsystem, parentThreadId: string): BoardControlState {
  return reduceBoardControl(current.events.replayAfter(parentThreadId)?.events ?? []);
}

/** Dispatch of new work is paused when the thread or any registered ancestor is paused. */
export function isBoardDispatchPaused(
  current: ThreadEventsSubsystem,
  threadId: string | undefined,
): boolean {
  if (!threadId) {
    return false;
  }
  const registrations = current.listThreads();
  const seen = new Set<string>();
  let cursor: string | undefined = threadId;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    if (controlStateOf(current, cursor).paused) {
      return true;
    }
    cursor = registrations.find((entry) => entry.threadId === cursor)?.parentThreadId;
  }
  return false;
}

export function createMetreBoardHandlers(
  subsystemOrGetter?: ThreadEventsSubsystem | (() => ThreadEventsSubsystem),
  deps: MetreBoardControlDeps = {},
): GatewayRequestHandlers {
  const resolveSubsystem = () =>
    typeof subsystemOrGetter === "function"
      ? subsystemOrGetter()
      : (subsystemOrGetter ?? getDefaultThreadEventsSubsystem());

  const resolveBridge = () =>
    typeof deps.bridge === "function" ? deps.bridge() : (deps.bridge ?? getDefaultAgentsBridge());
  const abortSession = deps.abortSession ?? defaultAbortSession;

  /** Validate the parent thread of a control request; replies and returns null when invalid. */
  function readControlTarget(
    current: ThreadEventsSubsystem,
    params: unknown,
    respond: RespondFn,
  ): string | null {
    const raw = paramRecord(params).parentThreadId;
    if (typeof raw !== "string" || raw.trim() === "") {
      reject(respond, "parentThreadId is required");
      return null;
    }
    const parentThreadId = raw.trim();
    if (!current.listThreads().some((entry) => entry.threadId === parentThreadId)) {
      reject(respond, `unknown thread ${parentThreadId}`);
      return null;
    }
    return parentThreadId;
  }

  function appendControl(
    current: ThreadEventsSubsystem,
    parentThreadId: string,
    action: BoardControlAction,
    extra: Record<string, unknown> = {},
  ) {
    return current.events.append(parentThreadId, METRE_BOARD_CONTROL_KIND, { action, ...extra });
  }

  return {
    "metre.board.pause": ({ params, respond }) => {
      try {
        const current = resolveSubsystem();
        const parentThreadId = readControlTarget(current, params, respond);
        if (parentThreadId === null) {
          return;
        }
        const before = controlStateOf(current, parentThreadId);
        if (before.paused) {
          respond(true, { changed: false, control: before });
          return;
        }
        appendControl(current, parentThreadId, "pause");
        respond(true, { changed: true, control: controlStateOf(current, parentThreadId) });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },

    "metre.board.resume": ({ params, respond }) => {
      try {
        const current = resolveSubsystem();
        const parentThreadId = readControlTarget(current, params, respond);
        if (parentThreadId === null) {
          return;
        }
        const before = controlStateOf(current, parentThreadId);
        if (!before.paused && before.lastStop === null) {
          respond(true, { changed: false, control: before });
          return;
        }
        appendControl(current, parentThreadId, "resume");
        respond(true, { changed: true, control: controlStateOf(current, parentThreadId) });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },

    "metre.board.stopAll": async ({ params, respond, ...request }) => {
      try {
        const current = resolveSubsystem();
        const parentThreadId = readControlTarget(current, params, respond);
        if (parentThreadId === null) {
          return;
        }
        const before = controlStateOf(current, parentThreadId);
        const { threadIds } = resolveThreadIds(current, { parentThreadId });
        const bridge = resolveBridge();
        const externalOpen = new Set(
          bridge
            .listSessions()
            .filter((session) => session.status !== "closed")
            .map((session) => session.threadId),
        );
        const builtin = threadIds.filter(
          (id) =>
            !externalOpen.has(id) &&
            ACTIVE_LIFECYCLE_STATES.has(current.lifecycle.getState(id).state),
        );
        const external = threadIds.filter((id) => externalOpen.has(id));
        const targets = [...builtin, ...external];

        // Idempotent: already stopped and nothing is running again -> no new event, no calls.
        if (targets.length === 0 && before.paused && before.lastStop !== null) {
          respond(true, { changed: false, stopped: [], failed: [], control: before });
          return;
        }

        const stopped: string[] = [];
        const failed: string[] = [];
        for (const id of external) {
          try {
            await bridge.stopSession(id, { reason: "metre_board_stop_all" });
            stopped.push(id);
          } catch {
            failed.push(id);
          }
        }
        for (const id of builtin) {
          try {
            if (await abortSession(id, request as MetreBoardAbortContext)) {
              stopped.push(id);
            } else {
              failed.push(id);
            }
          } catch {
            failed.push(id);
          }
        }
        appendControl(current, parentThreadId, "stopAll", {
          stoppedThreadIds: stopped,
          failedThreadIds: failed,
        });
        respond(true, {
          changed: true,
          stopped,
          failed,
          control: controlStateOf(current, parentThreadId),
        });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },

    "metre.subagent.stop": async ({ params, respond, ...request }) => {
      try {
        const current = resolveSubsystem();
        const raw = paramRecord(params).childThreadId;
        if (typeof raw !== "string" || raw.trim() === "") {
          reject(respond, "childThreadId is required");
          return;
        }
        const childThreadId = raw.trim();
        const threads = current.listThreads();
        const target = threads.find((entry) => entry.threadId === childThreadId);
        if (!target) {
          reject(respond, `unknown thread ${childThreadId}`);
          return;
        }
        // Only a real child thread may be stopped: it must have a parent that is not itself,
        // and must not be the parent of any other thread (i.e. a parent/root session).
        const isParentOfOthers = threads.some((entry) => entry.parentThreadId === childThreadId);
        if (!target.parentThreadId || target.parentThreadId === childThreadId || isParentOfOthers) {
          reject(respond, `thread ${childThreadId} is not a child thread; refusing to stop`);
          return;
        }
        const bridge = resolveBridge();
        const parentHasOpenBridgeSession = bridge
          .listSessions()
          .some(
            (session) => session.threadId === target.parentThreadId && session.status !== "closed",
          );
        const isExternal = bridge
          .listSessions()
          .some((session) => session.threadId === childThreadId && session.status !== "closed");
        if (
          !isExternal &&
          parentHasOpenBridgeSession &&
          !ACTIVE_LIFECYCLE_STATES.has(current.lifecycle.getState(childThreadId).state)
        ) {
          // External engine without an independent child thread: never fall back to the parent.
          respond(true, {
            changed: false,
            stopped: false,
            unsupported: true,
            reason: "external engine has no independent child thread",
            childThreadId,
          });
          return;
        }
        if (
          !isExternal &&
          !ACTIVE_LIFECYCLE_STATES.has(current.lifecycle.getState(childThreadId).state)
        ) {
          respond(true, { changed: false, stopped: false, childThreadId });
          return;
        }
        let stopped = false;
        try {
          if (isExternal) {
            await bridge.stopSession(childThreadId, { reason: "metre_subagent_stop" });
            stopped = true;
          } else {
            stopped = await abortSession(childThreadId, request as MetreBoardAbortContext);
          }
        } catch {
          stopped = false;
        }
        respond(true, { changed: stopped, stopped, childThreadId });
      } catch (error) {
        if (!isDomainError(error)) {
          throw error;
        }
        respond(false, undefined, toInvalidRequest(error));
      }
    },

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
        const projected = projectMetreBoardFromEvents({
          events: data.events,
          threads: data.threads,
          pendingRecords: data.pendingRecords,
          ...(now !== undefined ? { now } : {}),
        });
        // `control` is only present once a pause / stopAll / resume has been recorded.
        respond(
          true,
          hasBoardControlEvents(data.events)
            ? { ...projected, control: reduceBoardControl(data.events) }
            : projected,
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
