/**
 * Unified pending-request state machine for K8-1 P4.
 *
 * Synthesizes pending approvals and user questions from all three sources
 * (`exec_approval`, `session_action_approval`, `user_question`) into one unified
 * request record with a deterministic state machine:
 * `pending -> resolved | expired | cancelled`. Every transition is appended to a
 * caller-supplied thread-event store as a `pending_request` event carrying the
 * full, current record (full-record overwrite). A late-joining UI client's very
 * first replay (no cursor -> snapshot) therefore already contains every
 * `pending_request` event ever appended for that thread, including requests that
 * became pending before the client subscribed. That is the direct fix for the
 * known gap "approvals that were already pending before opening the UI cannot be
 * retrieved".
 *
 * The thread-event store is taken by duck-typed dependency injection (an object
 * exposing `.append(threadId, kind, payload, opts)`) rather than importing the
 * thread-events module directly, so this file has no import-time coupling to that
 * module's internals and can be wired in later by whichever step does the actual
 * integration.
 *
 * Pure in-memory state; nothing here touches the filesystem, network, the user
 * data directory, or any real gateway.
 */

export const SOURCES = Object.freeze([
  "exec_approval",
  "session_action_approval",
  "user_question",
] as const);

export type PendingRequestSource = (typeof SOURCES)[number];

const TRANSITIONABLE_STATES = Object.freeze(["resolved", "expired", "cancelled"] as const);

export type TransitionablePendingRequestState = (typeof TRANSITIONABLE_STATES)[number];

export type PendingRequestState = "pending" | TransitionablePendingRequestState;

/** Options accepted by a duck-typed thread-event store's `append`. */
export type ThreadEventAppendOptions = {
  at?: number;
  commandId?: string;
};

/**
 * Minimal structural shape of an envelope returned by a thread-event store's
 * `append`. Mirrors the fields this module relies on; the store may return a
 * richer object.
 */
export type ThreadEventEnvelopeLike = {
  readonly id: string;
  readonly sequence: number;
  readonly threadId: string;
  readonly kind: string;
  readonly at: number;
  readonly payload: unknown;
  readonly commandId?: string;
};

/** Minimal structural contract for the injected thread-event store. */
export type ThreadEventStoreLike = {
  append(
    threadId: string,
    kind: string,
    payload: unknown,
    opts?: ThreadEventAppendOptions,
  ): ThreadEventEnvelopeLike;
};

/** One pending request as held by the store. Frozen. */
export type PendingRequestRecord = {
  readonly id: string;
  readonly threadId: string;
  readonly source: PendingRequestSource;
  readonly state: PendingRequestState;
  readonly createdAt: number;
  readonly expiresAt: number | null;
  readonly payload: unknown;
  readonly resolvedAt: number | null;
  readonly resolution: unknown;
  readonly commandId?: string;
};

export type CreatePendingRequestParams = {
  id?: string;
  threadId?: string;
  source?: string;
  at?: number;
  expiresAt?: number | null;
  payload?: unknown;
  commandId?: string;
};

export type RegisterPendingParams = CreatePendingRequestParams;

export type ResolvePendingRequestOptions = {
  resolution?: unknown;
  at?: number;
};

export type CancelPendingRequestOptions = {
  resolution?: unknown;
  at?: number;
};

export type PendingRequestStoreOptions = {
  threadEventStore?: ThreadEventStoreLike;
  now?: () => number;
};

export type PendingRequestStore = {
  registerPending(params?: RegisterPendingParams): PendingRequestRecord;
  resolve(id: string, opts?: ResolvePendingRequestOptions): PendingRequestRecord;
  cancel(id: string, opts?: CancelPendingRequestOptions): PendingRequestRecord;
  sweepExpired(at?: number): PendingRequestRecord[];
  listPending(threadId: string, at?: number): PendingRequestRecord[];
  get(id: string): PendingRequestRecord | null;
};

function assertNonEmptyString(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

function assertFiniteNumber(value: unknown, label: string): asserts value is number {
  if (!Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number`);
  }
}

function assertNullableFiniteNumber(value: unknown, label: string): void {
  if (value !== null && value !== undefined && !Number.isFinite(value)) {
    throw new TypeError(`${label} must be null or a finite number`);
  }
}

function isPendingRequestSource(value: unknown): value is PendingRequestSource {
  return typeof value === "string" && (SOURCES as readonly string[]).includes(value);
}

type MutablePendingRequestRecord = {
  id: string;
  threadId: string;
  source: PendingRequestSource;
  state: PendingRequestState;
  createdAt: number;
  expiresAt: number | null;
  payload: unknown;
  resolvedAt: number | null;
  resolution: unknown;
  commandId?: string;
};

/**
 * Build one pending-request record. Pure and frozen, mirroring the thread-event
 * envelope shape so the two compose cleanly.
 */
export function createPendingRequest({
  id,
  threadId,
  source,
  at,
  expiresAt,
  payload,
  commandId,
}: CreatePendingRequestParams = {}): PendingRequestRecord {
  assertNonEmptyString(id, "id");
  assertNonEmptyString(threadId, "threadId");
  if (!isPendingRequestSource(source)) {
    throw new TypeError(`source must be one of ${SOURCES.join(" / ")}, got ${String(source)}`);
  }
  const createdAt = at === undefined ? Date.now() : at;
  assertFiniteNumber(createdAt, "at");
  const normalizedExpiresAt = expiresAt === undefined ? null : expiresAt;
  assertNullableFiniteNumber(normalizedExpiresAt, "expiresAt");
  const record: MutablePendingRequestRecord = {
    id,
    threadId,
    source,
    state: "pending",
    createdAt,
    expiresAt: normalizedExpiresAt,
    payload: payload === undefined ? null : payload,
    resolvedAt: null,
    resolution: null,
  };
  if (commandId !== undefined) {
    assertNonEmptyString(commandId, "commandId");
    record.commandId = commandId;
  }
  return Object.freeze(record);
}

/**
 * Create a store that tracks pending requests across all threads and synthesizes
 * them into the unified state machine. `threadEventStore` is optional (tests
 * exercising the state machine alone can omit it); when present, every
 * registration and every transition emits a `pending_request` event via
 * `threadEventStore.append(threadId, 'pending_request', record)`.
 */
export function createPendingRequestStore({
  threadEventStore,
  now,
}: PendingRequestStoreOptions = {}): PendingRequestStore {
  const nowFn = typeof now === "function" ? now : () => Date.now();
  const byId = new Map<string, PendingRequestRecord>();
  const idsByThread = new Map<string, Set<string>>();

  function trackThread(threadId: string, id: string): void {
    let ids = idsByThread.get(threadId);
    if (!ids) {
      ids = new Set();
      idsByThread.set(threadId, ids);
    }
    ids.add(id);
  }

  function emit(record: PendingRequestRecord): void {
    if (threadEventStore) {
      threadEventStore.append(record.threadId, "pending_request", { ...record });
    }
  }

  /**
   * Register a new pending request, or ingest one that is already pending (e.g.
   * one that existed before this process/UI started watching it). `at` may be in
   * the past for ingestion of a pre-existing item; nothing here assumes "now".
   *
   * Idempotent: registering the same `id` again is a no-op that returns the
   * existing record unchanged (no duplicate event is emitted), as long as
   * `threadId` and `source` agree with the first registration -- a mismatch on
   * either is rejected loudly, since that would mean two different requests are
   * colliding on the same id.
   */
  function registerPending(params: RegisterPendingParams = {}): PendingRequestRecord {
    const { id, threadId, source, at, expiresAt, payload, commandId } = params;
    assertNonEmptyString(id, "id");
    const existing = byId.get(id);
    if (existing) {
      if (existing.threadId !== threadId || existing.source !== source) {
        throw new RangeError(
          `pending request ${id} already registered with threadId=${existing.threadId} source=${existing.source}, ` +
            `got threadId=${String(threadId)} source=${String(source)}`,
        );
      }
      return existing;
    }
    const record = createPendingRequest({
      id,
      threadId,
      source,
      at: at === undefined ? nowFn() : at,
      expiresAt,
      payload,
      commandId,
    });
    byId.set(id, record);
    trackThread(record.threadId, id);
    emit(record);
    return record;
  }

  function requirePending(id: string, verb: string): PendingRequestRecord {
    const record = byId.get(id);
    if (!record) {
      throw new RangeError(`pending request ${id} not found`);
    }
    if (record.state !== "pending") {
      throw new RangeError(`cannot ${verb} pending request ${id}: already ${record.state}`);
    }
    return record;
  }

  function transitionTo(
    id: string,
    nextState: TransitionablePendingRequestState,
    verb: string,
    extra: { resolution?: unknown },
    at: number | undefined,
  ): PendingRequestRecord {
    if (!TRANSITIONABLE_STATES.includes(nextState)) {
      throw new TypeError(
        `nextState must be one of ${TRANSITIONABLE_STATES.join(" / ")}, got ${String(nextState)}`,
      );
    }
    const current = requirePending(id, verb);
    const resolvedAt = at === undefined ? nowFn() : at;
    assertFiniteNumber(resolvedAt, "at");
    const updated: PendingRequestRecord = Object.freeze({
      ...current,
      state: nextState,
      resolvedAt,
      resolution: "resolution" in extra ? extra.resolution : current.resolution,
    });
    byId.set(id, updated);
    emit(updated);
    return updated;
  }

  function resolve(
    id: string,
    { resolution, at }: ResolvePendingRequestOptions = {},
  ): PendingRequestRecord {
    return transitionTo(
      id,
      "resolved",
      "resolve",
      { resolution: resolution === undefined ? null : resolution },
      at,
    );
  }

  function cancel(
    id: string,
    { resolution, at }: CancelPendingRequestOptions = {},
  ): PendingRequestRecord {
    return transitionTo(
      id,
      "cancelled",
      "cancel",
      resolution === undefined ? {} : { resolution },
      at,
    );
  }

  /**
   * Sweep every still-pending request whose `expiresAt` has passed `at` (default
   * now) into the `expired` state, emitting one `pending_request` event per
   * expiration. Returns the records that were just expired (empty array if none
   * were due).
   */
  function sweepExpired(at?: number): PendingRequestRecord[] {
    const asOf = at === undefined ? nowFn() : at;
    assertFiniteNumber(asOf, "at");
    const justExpired: PendingRequestRecord[] = [];
    for (const record of byId.values()) {
      if (record.state === "pending" && record.expiresAt !== null && record.expiresAt <= asOf) {
        justExpired.push(transitionTo(record.id, "expired", "expire", {}, asOf));
      }
    }
    return justExpired;
  }

  /**
   * Snapshot of every currently-pending request for a thread, oldest first. Runs
   * `sweepExpired(at)` first so an item whose deadline has already passed never
   * shows up as pending in the snapshot.
   */
  function listPending(threadId: string, at?: number): PendingRequestRecord[] {
    assertNonEmptyString(threadId, "threadId");
    const asOf = at === undefined ? nowFn() : at;
    sweepExpired(asOf);
    const ids = idsByThread.get(threadId);
    if (!ids) {
      return [];
    }
    return [...ids]
      .map((id) => byId.get(id))
      .filter(
        (record): record is PendingRequestRecord =>
          record !== undefined && record.state === "pending",
      )
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  function get(id: string): PendingRequestRecord | null {
    return byId.get(id) ?? null;
  }

  return Object.freeze({
    registerPending,
    resolve,
    cancel,
    sweepExpired,
    listPending,
    get,
  });
}
