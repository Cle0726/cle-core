/**
 * K8-1 P7: project pending requests from a thread's descendants without copying state.
 *
 * Relationships are supplied by the caller as `{threadId, parentThreadId, title}` records.
 * Inject a thread-events `subscribe` and call `watchThread` for each thread when it is
 * registered. A normal run ending does not close the thread; deletion/archive uses
 * `closeThread` explicitly.
 *
 * This module is pure: it takes a duck-typed pending-request store (P4) and a lifecycle
 * subscriber by dependency injection, so it has no import-time coupling to those modules and
 * nothing here touches the filesystem, network, user data directory, or a real gateway.
 */

/** Recognized states of a P4 pending request. */
export const PENDING_REQUEST_STATES = ["pending", "resolved", "expired", "cancelled"] as const;

export type PendingRequestState = (typeof PENDING_REQUEST_STATES)[number];

/** Minimal shape of a P4 pending-request record consumed by the projection. */
export type PendingRequestLike = {
  readonly id: string;
  readonly threadId: string;
  readonly source: string;
  readonly state: PendingRequestState;
  readonly createdAt: number;
  readonly expiresAt: number | null;
  readonly payload: unknown;
  readonly resolvedAt: number | null;
  readonly resolution: unknown;
  readonly commandId?: string;
};

/** Options forwarded to the P4 store's resolve/cancel transitions. */
export type PendingRequestTransitionOptions = {
  at?: number;
  resolution?: unknown;
};

/** Duck-typed P4 request store interface required by the projection. */
export type PendingStoreLike = {
  listPending(threadId: string, at?: number): readonly PendingRequestLike[];
  get(id: string): PendingRequestLike | null | undefined;
  resolve(id: string, options?: PendingRequestTransitionOptions): PendingRequestLike;
  cancel(id: string, options?: PendingRequestTransitionOptions): PendingRequestLike;
  sweepExpired(at?: number): readonly PendingRequestLike[];
};

/** One caller-supplied thread relationship row. */
export type ThreadNodeLike = {
  readonly threadId: string;
  readonly parentThreadId: string;
  readonly title?: string;
};

/** Source of the current thread relationship rows. */
export type ThreadsSource = () => readonly ThreadNodeLike[];

/** Lifecycle event shape the projection reacts to (thread-events `lifecycle` kind). */
export type LifecycleEventLike = {
  readonly threadId: string;
  readonly kind: string;
  readonly payload?: { readonly state?: string } | null;
};

export type LifecycleListenerLike = (event: LifecycleEventLike) => void;

/** Duck-typed thread-events `subscribe`; returns the caller-owned unsubscribe. */
export type LifecycleSubscriberLike = (
  threadId: string,
  listener: LifecycleListenerLike,
) => () => void;

/** A pending request projected onto the child thread it belongs to. */
export type ChildRequestListItem = PendingRequestLike & {
  childThreadId: string;
  childTitle: string;
};

export type ChildRequestProjection = Readonly<{
  list(parentThreadId: string, at?: number): ChildRequestListItem[];
  resolve(
    parentThreadId: string,
    requestId: string,
    options?: PendingRequestTransitionOptions,
  ): PendingRequestLike;
  cancel(
    parentThreadId: string,
    requestId: string,
    options?: PendingRequestTransitionOptions,
  ): PendingRequestLike;
  closeThread(threadId: string, reason: string, at?: number): PendingRequestLike[];
  watchThread(threadId: string): () => void;
}>;

export type CreateChildRequestProjectionParams = {
  pendingStore?: PendingStoreLike;
  threads?: ThreadsSource;
  subscribeLifecycle?: LifecycleSubscriberLike;
};

const PENDING_STORE_METHODS = ["listPending", "get", "resolve", "cancel", "sweepExpired"] as const;

function nonEmpty(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string" || !value) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
}

/**
 * Create the parent-session projection over a thread's descendants.
 *
 * The projection never copies request state: every read/transition delegates to the injected
 * P4 store, and every thread relationship is resolved from the injected `threads` source at
 * call time. Descendant traversal is breadth-first with a seen-set, so cyclic or self-referencing
 * relationships terminate and the parent thread itself is never projected.
 */
export function createChildRequestProjection(
  params: CreateChildRequestProjectionParams = {},
): ChildRequestProjection {
  const { pendingStore, threads, subscribeLifecycle } = params;
  if (
    !pendingStore ||
    PENDING_STORE_METHODS.some((key) => typeof pendingStore[key] !== "function")
  ) {
    throw new TypeError("pendingStore must implement the P4 request store interface");
  }
  if (typeof threads !== "function") {
    throw new TypeError("threads must be a function");
  }
  if (typeof subscribeLifecycle !== "function") {
    throw new TypeError("subscribeLifecycle must be a function");
  }
  // Narrow once for the closures below; the runtime checks above are the sole guarantee.
  const store = pendingStore as PendingStoreLike;
  const threadsOf = threads as ThreadsSource;
  const subscribe = subscribeLifecycle as LifecycleSubscriberLike;

  function descendants(parentThreadId: string): ThreadNodeLike[] {
    nonEmpty(parentThreadId, "parentThreadId");
    const children = new Map<string, ThreadNodeLike[]>();
    for (const row of threadsOf()) {
      if (
        !row ||
        typeof row.threadId !== "string" ||
        !row.threadId ||
        typeof row.parentThreadId !== "string"
      ) {
        continue;
      }
      const entries = children.get(row.parentThreadId) ?? [];
      entries.push(row);
      children.set(row.parentThreadId, entries);
    }
    const seen = new Set<string>([parentThreadId]);
    const result: ThreadNodeLike[] = [];
    const queue: string[] = [parentThreadId];
    while (queue.length) {
      for (const row of children.get(queue.shift() as string) ?? []) {
        if (seen.has(row.threadId)) {
          continue;
        }
        seen.add(row.threadId);
        result.push(row);
        queue.push(row.threadId);
      }
    }
    return result;
  }

  function list(parentThreadId: string, at?: number): ChildRequestListItem[] {
    return descendants(parentThreadId)
      .flatMap((row) =>
        store.listPending(row.threadId, at).map((request) => ({
          ...request,
          childThreadId: row.threadId,
          childTitle: row.title || "子会话",
        })),
      )
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  function transition(
    parentThreadId: string,
    requestId: string,
    operation: "resolve" | "cancel",
    options: PendingRequestTransitionOptions = {},
  ): PendingRequestLike {
    nonEmpty(requestId, "requestId");
    const related = new Set(descendants(parentThreadId).map((row) => row.threadId));
    store.sweepExpired(options.at);
    const current = store.get(requestId);
    if (!current || !related.has(current.threadId)) {
      throw new RangeError("request is not a descendant of this thread");
    }
    // A duplicate delivery of the same action is safe; conflicting actions still fail.
    if (
      current.state === "resolved" &&
      operation === "resolve" &&
      JSON.stringify(current.resolution) === JSON.stringify(options.resolution ?? null)
    ) {
      return current;
    }
    return store[operation](requestId, options);
  }

  function cancelSubtree(threadId: string, at?: number): PendingRequestLike[] {
    nonEmpty(threadId, "threadId");
    return [threadId, ...descendants(threadId).map((row) => row.threadId)].flatMap((id) =>
      store.listPending(id, at).map((item) => store.cancel(item.id, { at })),
    );
  }

  function closeThread(threadId: string, reason: string, at?: number): PendingRequestLike[] {
    if (reason !== "deleted" && reason !== "archived") {
      throw new TypeError("reason must be deleted or archived");
    }
    return cancelSubtree(threadId, at);
  }

  function watchThread(threadId: string): () => void {
    nonEmpty(threadId, "threadId");
    // Subscriptions are per-thread; the returned unsubscribe is owned by the caller.
    return subscribe(threadId, (event) => {
      if (
        event.threadId === threadId &&
        event.kind === "lifecycle" &&
        event.payload?.state === "interrupted"
      ) {
        cancelSubtree(threadId);
      }
    });
  }

  return Object.freeze({
    list,
    resolve: (parent: string, id: string, options?: PendingRequestTransitionOptions) =>
      transition(parent, id, "resolve", options),
    cancel: (parent: string, id: string, options?: PendingRequestTransitionOptions) =>
      transition(parent, id, "cancel", options),
    closeThread,
    watchThread,
  });
}
