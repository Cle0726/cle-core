import { describe, expect, it } from "vitest";
import {
  createChildRequestProjection,
  type ChildRequestProjection,
  type LifecycleEventLike,
  type LifecycleListenerLike,
  type PendingRequestLike,
  type PendingRequestTransitionOptions,
  type PendingStoreLike,
  type ThreadNodeLike,
} from "./child-requests.js";

type PendingSource = "exec_approval" | "session_action_approval" | "user_question";

type PendingState = "pending" | "resolved" | "expired" | "cancelled";

type FakeEvent = {
  threadId: string;
  kind: string;
  payload: unknown;
};

/**
 * In-memory thread-events store. Semantics mirror thread-events.mjs for the surface the
 * projection and its tests use: append + per-thread subscribe + replayAfter (snapshot mode).
 */
class FakeEventStore {
  private readonly events: FakeEvent[] = [];
  private readonly subscribers = new Map<string, Set<LifecycleListenerLike>>();

  append(threadId: string, kind: string, payload: unknown): FakeEvent {
    const event: FakeEvent = { threadId, kind, payload };
    this.events.push(event);
    const subs = this.subscribers.get(threadId);
    if (subs) {
      for (const listener of subs) {
        listener(event as unknown as LifecycleEventLike);
      }
    }
    return event;
  }

  appendLifecycle(threadId: string, details: { state: string; detail?: unknown }): FakeEvent {
    return this.append(threadId, "lifecycle", details);
  }

  subscribe(threadId: string, listener: LifecycleListenerLike): () => void {
    let subs = this.subscribers.get(threadId);
    if (!subs) {
      subs = new Set();
      this.subscribers.set(threadId, subs);
    }
    subs.add(listener);
    return () => {
      subs?.delete(listener);
      if (subs && subs.size === 0) {
        this.subscribers.delete(threadId);
      }
    };
  }

  replayAfter(threadId: string): { mode: "snapshot"; synchronized: true; events: FakeEvent[] } {
    return {
      mode: "snapshot",
      synchronized: true,
      events: this.events.filter((event) => event.threadId === threadId),
    };
  }
}

type RegisterPendingParams = {
  id: string;
  threadId: string;
  source: PendingSource;
  at?: number;
  expiresAt?: number | null;
  payload?: unknown;
  commandId?: string;
};

/**
 * In-memory pending-request store. Mirrors pending-requests.mjs: deterministic
 * pending -> resolved | expired | cancelled state machine, full-record pending_request events,
 * idempotent registration, and sweep-on-read semantics for listPending/sweepExpired.
 */
class FakePendingStore implements PendingStoreLike {
  private readonly byId = new Map<string, PendingRequestLike>();
  private readonly idsByThread = new Map<string, Set<string>>();

  constructor(
    private readonly eventStore: FakeEventStore,
    private readonly now: () => number,
  ) {}

  private emit(record: PendingRequestLike): void {
    this.eventStore.append(record.threadId, "pending_request", { ...record });
  }

  private trackThread(threadId: string, id: string): void {
    let ids = this.idsByThread.get(threadId);
    if (!ids) {
      ids = new Set();
      this.idsByThread.set(threadId, ids);
    }
    ids.add(id);
  }

  registerPending(params: RegisterPendingParams): PendingRequestLike {
    const { id, threadId, source } = params;
    if (typeof id !== "string" || id.length === 0)
      throw new TypeError("id must be a non-empty string");
    const existing = this.byId.get(id);
    if (existing) {
      if (existing.threadId !== threadId || existing.source !== source) {
        throw new RangeError(`pending request ${id} already registered`);
      }
      return existing;
    }
    const record: PendingRequestLike = Object.freeze({
      id,
      threadId,
      source,
      state: "pending",
      createdAt: params.at === undefined ? this.now() : params.at,
      expiresAt: params.expiresAt === undefined ? null : params.expiresAt,
      payload: params.payload === undefined ? null : params.payload,
      resolvedAt: null,
      resolution: null,
      ...(params.commandId === undefined ? {} : { commandId: params.commandId }),
    });
    this.byId.set(id, record);
    this.trackThread(record.threadId, id);
    this.emit(record);
    return record;
  }

  private requirePending(id: string, verb: string): PendingRequestLike {
    const record = this.byId.get(id);
    if (!record) throw new RangeError(`pending request ${id} not found`);
    if (record.state !== "pending") {
      throw new RangeError(`cannot ${verb} pending request ${id}: already ${record.state}`);
    }
    return record;
  }

  private transitionTo(
    id: string,
    nextState: PendingState,
    verb: string,
    resolution: unknown,
    at: number | undefined,
  ): PendingRequestLike {
    const current = this.requirePending(id, verb);
    const updated: PendingRequestLike = Object.freeze({
      ...current,
      state: nextState,
      resolvedAt: at === undefined ? this.now() : at,
      resolution,
    });
    this.byId.set(id, updated);
    this.emit(updated);
    return updated;
  }

  resolve(id: string, options: PendingRequestTransitionOptions = {}): PendingRequestLike {
    return this.transitionTo(
      id,
      "resolved",
      "resolve",
      options.resolution === undefined ? null : options.resolution,
      options.at,
    );
  }

  cancel(id: string, options: PendingRequestTransitionOptions = {}): PendingRequestLike {
    return this.transitionTo(id, "cancelled", "cancel", undefined, options.at);
  }

  sweepExpired(at?: number): PendingRequestLike[] {
    const asOf = at === undefined ? this.now() : at;
    const justExpired: PendingRequestLike[] = [];
    for (const record of [...this.byId.values()]) {
      if (record.state === "pending" && record.expiresAt !== null && record.expiresAt <= asOf) {
        justExpired.push(this.transitionTo(record.id, "expired", "expire", undefined, asOf));
      }
    }
    return justExpired;
  }

  listPending(threadId: string, at?: number): PendingRequestLike[] {
    const asOf = at === undefined ? this.now() : at;
    this.sweepExpired(asOf);
    const ids = this.idsByThread.get(threadId);
    if (!ids) return [];
    return [...ids]
      .map((id) => this.byId.get(id))
      .filter(
        (record): record is PendingRequestLike =>
          record !== undefined && record.state === "pending",
      )
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  get(id: string): PendingRequestLike | null {
    return this.byId.get(id) ?? null;
  }
}

const LIFECYCLE_TRANSITIONS: Record<string, readonly string[]> = {
  idle: ["queued", "running"],
  queued: ["running", "interrupted", "aborted"],
  running: ["waiting", "completed", "failed", "aborted", "interrupted"],
  waiting: ["running", "interrupted", "aborted"],
  interrupted: ["queued", "running", "idle"],
  completed: ["idle", "queued"],
  failed: ["idle", "queued"],
  aborted: ["idle", "queued"],
};

/** Minimal lifecycle tracker mirroring thread-lifecycle.mjs for the transitions the tests use. */
class FakeLifecycle {
  private readonly states = new Map<string, string>();

  constructor(private readonly eventStore: FakeEventStore) {}

  private transition(threadId: string, next: string, emit: boolean): void {
    const current = this.states.get(threadId) ?? "idle";
    if (!(LIFECYCLE_TRANSITIONS[current] ?? []).includes(next)) {
      throw new TypeError(`invalid run-lifecycle transition: ${current} -> ${next}`);
    }
    this.states.set(threadId, next);
    if (emit) {
      this.eventStore.appendLifecycle(threadId, { state: next });
    }
  }

  markQueued(threadId: string): void {
    this.transition(threadId, "queued", true);
  }

  markInterrupted(threadId: string): void {
    this.transition(threadId, "interrupted", true);
  }

  markRunning(threadId: string): void {
    this.transition(threadId, "running", false);
  }

  markEnded(threadId: string, status: "completed" | "failed" | "aborted"): void {
    this.transition(threadId, status, false);
  }
}

function fixture(): {
  events: FakeEventStore;
  pending: FakePendingStore;
  rows: ThreadNodeLike[];
  add: (
    id: string,
    threadId: string,
    source?: PendingSource,
    extra?: Partial<Omit<RegisterPendingParams, "id" | "threadId" | "source">>,
  ) => PendingRequestLike;
  projection: ChildRequestProjection;
} {
  const events = new FakeEventStore();
  const pending = new FakePendingStore(events, () => 100);
  const rows: ThreadNodeLike[] = [
    { threadId: "child", parentThreadId: "parent", title: "整理" },
    { threadId: "grandchild", parentThreadId: "child", title: "检查" },
    { threadId: "other", parentThreadId: "stranger", title: "无关" },
  ];
  const add = (
    id: string,
    threadId: string,
    source: PendingSource = "exec_approval",
    extra: Partial<Omit<RegisterPendingParams, "id" | "threadId" | "source">> = {},
  ) => pending.registerPending({ id, threadId, source, ...extra });
  return {
    events,
    pending,
    rows,
    add,
    projection: createChildRequestProjection({
      pendingStore: pending,
      threads: () => rows,
      subscribeLifecycle: (threadId, listener) => events.subscribe(threadId, listener),
    }),
  };
}

describe("child-requests projection", () => {
  it("lists multi-level descendant requests by source/title, excluding the parent and unrelated threads", () => {
    const { add, projection } = fixture();
    add("old", "grandchild", "user_question", { at: 10 });
    add("new", "child", "session_action_approval", { at: 20 });
    add("own", "parent");
    add("outside", "other");
    expect(projection.list("parent").map((x) => [x.id, x.childThreadId, x.childTitle])).toEqual([
      ["old", "grandchild", "检查"],
      ["new", "child", "整理"],
    ]);
  });

  it("keeps repeated identical resolves idempotent and rejects conflicts and out-of-tree requests", () => {
    const { add, projection, events } = fixture();
    add("q", "grandchild", "user_question");
    add("x", "other");
    expect(() => projection.resolve("parent", "x", { resolution: "yes" })).toThrow(RangeError);
    const result = projection.resolve("parent", "q", { resolution: "yes" });
    expect(projection.resolve("parent", "q", { resolution: "yes" })).toBe(result);
    expect(() => projection.resolve("parent", "q", { resolution: "no" })).toThrow(RangeError);
    expect(
      events.replayAfter("grandchild").events.filter((e) => e.kind === "pending_request").length,
    ).toBe(2);
    expect(events.replayAfter("parent").events.length).toBe(0);
    expect(projection.list("parent")).toEqual([]);
  });

  it("rejects resolution of expired requests; parent can cancel descendants", () => {
    const { add, projection, pending } = fixture();
    add("late", "child", "exec_approval", { expiresAt: 90 });
    add("stop", "child", "user_question");
    add("still", "grandchild");
    expect(() => projection.resolve("parent", "late", { resolution: "yes" })).toThrow(RangeError);
    expect(pending.get("late")?.state).toBe("expired");
    projection.cancel("parent", "stop");
    expect(pending.get("stop")?.state).toBe("cancelled");
    expect(projection.list("parent").map((x) => x.id)).toEqual(["still"]);
    projection.cancel("parent", "still");
    expect(pending.get("still")?.state).toBe("cancelled");
  });

  it("does not loop on cyclic relationships and never projects the parent onto itself", () => {
    const { rows, add, projection } = fixture();
    rows.push({ threadId: "parent", parentThreadId: "grandchild" });
    add("parent-request", "parent");
    add("child-request", "child");
    expect(projection.list("parent").map((x) => x.id)).toEqual(["child-request"]);
  });

  it("preserves ask_user when a normal run ends; interruption cancels the subtree", () => {
    const { add, projection, pending, events } = fixture();
    const lifecycle = new FakeLifecycle(events);
    const unsubscribe = projection.watchThread("child");
    lifecycle.markRunning("child");
    add("question", "child", "user_question", { payload: { tool: "ask_user" } });
    add("nested", "grandchild", "user_question");
    add("outside", "other");
    lifecycle.markEnded("child", "completed");
    expect(pending.get("question")?.state).toBe("pending");
    expect(projection.list("parent").map((x) => x.id)).toEqual(["question", "nested"]);
    lifecycle.markQueued("child");
    lifecycle.markInterrupted("child");
    expect(pending.get("question")?.state).toBe("cancelled");
    expect(pending.get("nested")?.state).toBe("cancelled");
    expect(pending.get("outside")?.state).toBe("pending");
    expect(() => projection.resolve("parent", "question", { resolution: "yes" })).toThrow(
      RangeError,
    );
    unsubscribe();
  });

  for (const reason of ["deleted", "archived"] as const) {
    it(`explicit ${reason} closes the thread and its descendants`, () => {
      const { add, projection, pending } = fixture();
      add("question", "child", "user_question");
      add("nested", "grandchild");
      add("outside", "other");
      expect(() => projection.closeThread("child", "ended")).toThrow(TypeError);
      expect(pending.get("question")?.state).toBe("pending");
      expect(projection.closeThread("child", reason).map((x) => x.id)).toEqual([
        "question",
        "nested",
      ]);
      expect(pending.get("outside")?.state).toBe("pending");
      expect(() => projection.resolve("parent", "nested", { resolution: "yes" })).toThrow(
        RangeError,
      );
      expect(projection.closeThread("child", reason)).toEqual([]);
    });
  }

  it("validates constructor dependencies and arguments", () => {
    expect(() => createChildRequestProjection({})).toThrow(TypeError);
    const { pending, events } = fixture();
    expect(() =>
      createChildRequestProjection({
        pendingStore: pending,
        threads: () => [],
        subscribeLifecycle: (threadId, listener) => events.subscribe(threadId, listener),
      }),
    ).not.toThrow();
    const projection = createChildRequestProjection({
      pendingStore: pending,
      threads: () => [],
      subscribeLifecycle: (threadId, listener) => events.subscribe(threadId, listener),
    });
    expect(() => projection.list("")).toThrow(TypeError);
    expect(() => projection.watchThread("")).toThrow(TypeError);
  });
});
