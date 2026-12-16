/**
 * K8-1d: unified thread-events subsystem.
 *
 * Composes the six K8-1 building blocks -- the thread-event log, the run-lifecycle
 * tracker, the pending-request store, the continuation-wake tracker, the child-request
 * projection, and the thread runtime -- into one coherent, in-memory object plus a
 * process-wide lazily created default instance.
 *
 * What this module adds on top of the individual pieces:
 *   - a thread parent/child registry (`registerThread` / `unregisterThread` /
 *     `listThreads`) that the child-request projection reads live through its `threads()`
 *     callback, so approvals raised on a child or grandchild bubble up to the parent with
 *     no state copying;
 *   - automatic lifecycle wiring: registering a thread attaches `watchThread`, and
 *     unregistering it closes the thread (cancelling any of its pending requests);
 *   - one unified broadcast hook (`subscribe` / `onEvent`) fired on *every* appended
 *     envelope, so a gateway can mirror the log onto its `"thread.event"` websocket event
 *     without reaching into any individual store.
 *
 * Everything here is pure in-memory state: no filesystem, network, user-data-directory
 * access, timers, or third-party npm dependencies.
 */
import {
  createChildRequestProjection,
  type ChildRequestProjection,
  type LifecycleEventLike,
  type LifecycleListenerLike,
  type PendingRequestLike,
} from "./child-requests.js";
import {
  createContinuationWakeTracker,
  type ContinuationWakeTracker,
} from "./continuation-wake.js";
import { createPendingRequestStore, type PendingRequestStore } from "./pending-requests.js";
import {
  createThreadEventStore,
  type ThreadEventEnvelope,
  type ThreadEventStore,
} from "./thread-events.js";
import { createThreadLifecycleTracker, type ThreadLifecycleTracker } from "./thread-lifecycle.js";
import {
  registerThreadRuntime,
  type RegisterThreadRuntimeOptions,
  type ThreadRuntimeApi,
  type ThreadRuntimeHandle,
} from "./thread-runtime.js";

export type ThreadEventListener = (envelope: ThreadEventEnvelope) => void;

export type ThreadRegistrationInput = {
  threadId: string;
  parentThreadId?: string;
  title?: string;
};

export type ThreadRegistration = {
  readonly threadId: string;
  readonly parentThreadId?: string;
  readonly title?: string;
};

export type ThreadCloseReason = "deleted" | "archived";

export type ThreadEventsSubsystemOptions = {
  /** Retention window item cap, forwarded to the thread-event store. */
  maxItems?: number;
  /** Retention window byte cap, forwarded to the thread-event store. */
  maxBytes?: number;
  /** Clock override for the pending-request store (tests). */
  now?: () => number;
  /** Fired synchronously after every appended envelope; a gateway mirrors this to `"thread.event"`. */
  onEvent?: ThreadEventListener;
};

/** Runtime options minus the pieces the subsystem already owns. */
export type ThreadEventsRuntimeOptions = Omit<
  RegisterThreadRuntimeOptions,
  "events" | "lifecycle" | "pending"
>;

export type ThreadEventsSubsystem = {
  /** Unified event log. All subsystem appends flow through this (broadcast-aware) store. */
  events: ThreadEventStore;
  lifecycle: ThreadLifecycleTracker;
  pending: PendingRequestStore;
  continuation: ContinuationWakeTracker;
  childRequests: ChildRequestProjection;
  registerThread: (input: ThreadRegistrationInput) => ThreadRegistration;
  unregisterThread: (threadId: string) => boolean;
  listThreads: () => ThreadRegistration[];
  /** Cancel every pending request on a thread and its descendants. */
  closeThread: (threadId: string, reason?: ThreadCloseReason, at?: number) => PendingRequestLike[];
  /** Subscribe to every appended envelope across all threads; returns an unsubscribe. */
  subscribe: (listener: ThreadEventListener) => () => void;
  /** Register the gateway runtime (pinkie.thread.* RPCs + agent hooks) bound to this subsystem. */
  createRuntime: (
    api: ThreadRuntimeApi,
    options: ThreadEventsRuntimeOptions,
  ) => ThreadRuntimeHandle;
};

function requireNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
  return value;
}

function toLifecycleEvent(envelope: ThreadEventEnvelope): LifecycleEventLike {
  const payload =
    envelope.payload && typeof envelope.payload === "object"
      ? (envelope.payload as { state?: unknown })
      : null;
  return {
    threadId: envelope.threadId,
    kind: envelope.kind,
    payload: typeof payload?.state === "string" ? { state: payload.state } : null,
  };
}

/**
 * Wrap a thread-event store so every append (generic, session-replaced, lifecycle) also
 * notifies the unified broadcast hook exactly once. Reads delegate straight through.
 */
function createBroadcastingEventStore(
  store: ThreadEventStore,
  notify: ThreadEventListener,
): ThreadEventStore {
  return Object.freeze({
    streamId: store.streamId,
    append: (threadId, kind, payload, opts) => {
      const envelope = store.append(threadId, kind, payload, opts);
      notify(envelope);
      return envelope;
    },
    appendSessionReplaced: (threadId, details, opts) => {
      const envelope = store.appendSessionReplaced(threadId, details, opts);
      notify(envelope);
      return envelope;
    },
    appendLifecycle: (threadId, details, opts) => {
      const envelope = store.appendLifecycle(threadId, details, opts);
      notify(envelope);
      return envelope;
    },
    subscribe: store.subscribe,
    replayAfter: store.replayAfter,
    stats: store.stats,
  });
}

export function createThreadEventsSubsystem(
  options: ThreadEventsSubsystemOptions = {},
): ThreadEventsSubsystem {
  const { maxItems, maxBytes, now, onEvent } = options;
  const listeners = new Set<ThreadEventListener>();

  function notify(envelope: ThreadEventEnvelope): void {
    // A misbehaving broadcast listener must never break an append; swallow its errors.
    if (onEvent) {
      try {
        onEvent(envelope);
      } catch {
        // ignore
      }
    }
    for (const listener of listeners) {
      try {
        listener(envelope);
      } catch {
        // ignore
      }
    }
  }

  const events = createBroadcastingEventStore(
    createThreadEventStore({ maxItems, maxBytes }),
    notify,
  );
  const lifecycle = createThreadLifecycleTracker(events);
  const pending = createPendingRequestStore({ threadEventStore: events, now });
  const continuation = createContinuationWakeTracker(events);

  const registry = new Map<string, ThreadRegistration>();
  const watchers = new Map<string, () => void>();

  function listThreads(): ThreadRegistration[] {
    return [...registry.values()].map((row) => ({ ...row }));
  }

  const childRequests = createChildRequestProjection({
    pendingStore: pending,
    threads: () =>
      listThreads()
        .filter(
          (row): row is ThreadRegistration & { parentThreadId: string } =>
            typeof row.parentThreadId === "string" && row.parentThreadId.length > 0,
        )
        .map((row) => ({
          threadId: row.threadId,
          parentThreadId: row.parentThreadId,
          ...(row.title !== undefined ? { title: row.title } : {}),
        })),
    subscribeLifecycle: (threadId: string, listener: LifecycleListenerLike) =>
      events.subscribe(threadId, (envelope) => listener(toLifecycleEvent(envelope))),
  });

  function registerThread(input: ThreadRegistrationInput): ThreadRegistration {
    const threadId = requireNonEmptyString(input?.threadId, "threadId");
    const parentThreadId =
      input.parentThreadId === undefined
        ? undefined
        : requireNonEmptyString(input.parentThreadId, "parentThreadId");
    const title = input.title === undefined ? undefined : String(input.title);
    const row: ThreadRegistration = Object.freeze({
      threadId,
      ...(parentThreadId !== undefined ? { parentThreadId } : {}),
      ...(title !== undefined ? { title } : {}),
    });
    registry.set(threadId, row);
    // Attach the lifecycle watcher once per thread; re-registering only refreshes the row.
    if (!watchers.has(threadId)) {
      watchers.set(threadId, childRequests.watchThread(threadId));
    }
    return { ...row };
  }

  function closeThread(
    threadId: string,
    reason: ThreadCloseReason = "deleted",
    at?: number,
  ): PendingRequestLike[] {
    return childRequests.closeThread(requireNonEmptyString(threadId, "threadId"), reason, at);
  }

  function unregisterThread(threadId: string): boolean {
    const id = requireNonEmptyString(threadId, "threadId");
    if (!registry.has(id)) {
      return false;
    }
    // Deleting a thread must not leave its pending approvals dangling for the parent.
    closeThread(id, "deleted");
    const unwatch = watchers.get(id);
    if (unwatch) {
      unwatch();
      watchers.delete(id);
    }
    registry.delete(id);
    return true;
  }

  function subscribe(listener: ThreadEventListener): () => void {
    if (typeof listener !== "function") {
      throw new TypeError("listener must be a function");
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function createRuntime(
    api: ThreadRuntimeApi,
    runtimeOptions: ThreadEventsRuntimeOptions,
  ): ThreadRuntimeHandle {
    return registerThreadRuntime(api, {
      ...runtimeOptions,
      events,
      lifecycle,
      // The two stores share the same record shape; the cast bridges the runtime's
      // duck-typed contract (commandId: unknown) with the concrete store's narrower types.
      pending: pending as unknown as RegisterThreadRuntimeOptions["pending"],
    });
  }

  return Object.freeze({
    events,
    lifecycle,
    pending,
    continuation,
    childRequests,
    registerThread,
    unregisterThread,
    listThreads,
    closeThread,
    subscribe,
    createRuntime,
  });
}

let defaultSubsystem: ThreadEventsSubsystem | null = null;

/** Process-wide lazily created subsystem, used by the gateway RPC handlers by default. */
export function getDefaultThreadEventsSubsystem(): ThreadEventsSubsystem {
  if (!defaultSubsystem) {
    defaultSubsystem = createThreadEventsSubsystem();
  }
  return defaultSubsystem;
}

/** Drops the cached default instance so tests start from a clean slate. */
export function resetDefaultThreadEventsSubsystemForTests(): void {
  defaultSubsystem = null;
}
