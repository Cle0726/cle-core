import { describe, expect, it, vi } from "vitest";
import {
  selectReconnectTargetThreadIds,
  ThreadReconnectCatchup,
} from "./reconnect-catchup.js";
import type { SessionRow } from "./rpc-types.js";

describe("selectReconnectTargetThreadIds", () => {
  it("prioritizes selectedKey, secondary pane, running sidebar sessions, then most recently updated sidebar sessions up to the cap", () => {
    const sidebarSessions: SessionRow[] = [
      { key: "s-old", updatedAt: 100 },
      { key: "s-running", hasActiveRun: true, updatedAt: 50 },
      { key: "s-newest", updatedAt: 500 },
      { key: "s-mid", updatedAt: 300 },
      { key: "s-selected", updatedAt: 10 },
      { key: "s-secondary", updatedAt: 20 },
    ];

    const targets = selectReconnectTargetThreadIds({
      selectedKey: "s-selected",
      secondaryPaneThreadIds: ["s-secondary", "s-selected"],
      sidebarSessions,
      maxSidebarWatched: 2,
    });

    expect(targets).toEqual(["s-selected", "s-secondary", "s-running", "s-newest"]);
  });

  it("handles null selectedKey and empty lists safely", () => {
    expect(selectReconnectTargetThreadIds({ selectedKey: null, sidebarSessions: [] })).toEqual([]);
  });
});

describe("ThreadReconnectCatchup", () => {
  it("does not restore an approval cleared during reconnect prefetch", async () => {
    const catchup = new ThreadReconnectCatchup({
      rpc: {
        request: async (_method, { threadId }) => ({
          threadId,
          pending: [{
            id: "old", threadId, source: "exec_approval", state: "pending",
            createdAt: 1000, payload: { command: "pnpm test" },
          }],
        }),
      },
      replayThread: async () => {},
    });

    const stale = catchup.refreshPendingForThread("s1");
    const unrelated = catchup.refreshPendingForThread("s2");
    catchup.setPendingQueue("s1", null);
    await stale;
    expect(catchup.getCachedApprovalQueue("s1")).toBeNull();
    expect((await unrelated)?.primary?.id).toBe("old");
    expect((await catchup.refreshPendingForThread("s1"))?.primary?.id).toBe("old");
  });

  it("concurrently reconciles replay, thread.pending.list, and thread.background.list across watched sessions", async () => {
    const calls: Array<{ method: string; threadId: string }> = [];
    const replayed: string[] = [];

    const catchup = new ThreadReconnectCatchup({
      rpc: {
        request: vi.fn(async (method: string, params: Readonly<Record<string, unknown>>) => {
          const threadId = String(params.threadId ?? "");
          calls.push({ method, threadId });
          if (method === "thread.pending.list") {
            expect(params.includeDescendants).toBe(true);
            if (threadId === "session-B") {
              return {
                threadId,
                pending: [
                  {
                    id: "req-b1",
                    threadId: "session-B",
                    source: "exec_approval",
                    state: "pending",
                    createdAt: 1000,
                    payload: { command: "pnpm test" },
                  },
                ],
                descendants: [],
              };
            }
            return { threadId, pending: [], descendants: [] };
          }
          if (method === "thread.background.list") {
            if (threadId === "session-B") {
              return {
                threadId,
                jobs: [{ jobId: "bg-b1", detail: "后台编译", startedAt: 2000 }],
              };
            }
            return { threadId, jobs: [] };
          }
          throw new Error(`unexpected ${method}`);
        }),
      },
      replayThread: async (threadId) => {
        replayed.push(threadId);
      },
    });

    const summary = await catchup.catchUp({
      selectedKey: "session-A",
      secondaryPaneThreadIds: ["session-pane"],
      sidebarSessions: [{ key: "session-A" }, { key: "session-B", updatedAt: 500 }],
    });

    expect(summary.targetThreadIds).toEqual(["session-A", "session-pane", "session-B"]);
    expect(summary.replayedThreadIds.toSorted()).toEqual(["session-A", "session-B", "session-pane"]);
    expect(summary.pendingLoadedThreadIds.toSorted()).toEqual(["session-A", "session-B", "session-pane"]);
    expect(summary.backgroundLoadedThreadIds.toSorted()).toEqual(["session-A", "session-B", "session-pane"]);

    // Session B's approval and background job are cached BEFORE switching to session B.
    const queueB = catchup.getCachedApprovalQueue("session-B");
    expect(queueB?.primary?.id).toBe("req-b1");
    expect(catchup.getCachedApprovalQueue("session-A")).toBeNull();
    expect(catchup.getBackgroundJobs("session-B")).toEqual([
      { jobId: "bg-b1", detail: "后台编译", startedAt: 2000 },
    ]);
    expect(catchup.getTotalBackgroundJobCount()).toBe(1);
    expect(calls.some((c) => c.method === "thread.background.list" && c.threadId === "session-B")).toBe(true);
    expect(replayed).toContain("session-B");
  });

  it("isolates individual RPC failures without blocking sibling sessions", async () => {
    const catchup = new ThreadReconnectCatchup({
      rpc: {
        request: vi.fn(async (method: string, params: Readonly<Record<string, unknown>>) => {
          const threadId = String(params.threadId ?? "");
          if (threadId === "session-A" && method === "thread.background.list") {
            throw new Error("background rpc unavailable");
          }
          if (method === "thread.pending.list") {
            return { threadId, pending: [], descendants: [] };
          }
          return {
            threadId,
            jobs: [{ jobId: "bg-ok", detail: "正常任务", startedAt: 1 }],
          };
        }),
      },
      replayThread: async () => {},
    });

    const summary = await catchup.catchUp({
      selectedKey: "session-A",
      sidebarSessions: [{ key: "session-B" }],
    });

    expect(summary.backgroundLoadedThreadIds).toEqual(["session-B"]);
    expect(catchup.getBackgroundJobs("session-B")).toHaveLength(1);
  });

  it("skips pending queries and clears cached approvals while Metre lock is engaged", async () => {
    let locked = false;
    const request = vi.fn(async (method: string, params: Readonly<Record<string, unknown>>) => {
      const threadId = String(params.threadId ?? "");
      if (method === "thread.pending.list") {
        return {
          threadId,
          pending: [
            { id: "r1", threadId, source: "exec_approval", state: "pending", createdAt: 1 },
          ],
        };
      }
      return { threadId, jobs: [{ jobId: "bg-1", detail: "工作", startedAt: 1 }] };
    });

    const catchup = new ThreadReconnectCatchup({
      rpc: { request },
      replayThread: async () => {},
      isLocked: () => locked,
    });

    await catchup.catchUp({ selectedKey: "s1", sidebarSessions: [] });
    expect(catchup.getCachedApprovalQueue("s1")?.primary?.id).toBe("r1");

    locked = true;
    request.mockClear();
    await catchup.catchUp({ selectedKey: "s1", sidebarSessions: [] });
    expect(request.mock.calls.some((call) => call[0] === "thread.pending.list")).toBe(false);
    expect(catchup.getCachedApprovalQueue("s1")).toBeNull();
    expect(catchup.getBackgroundJobs("s1")).toEqual([]);
    expect(catchup.getTotalBackgroundJobCount()).toBe(0);
  });

  it("updates cached background jobs live on background_work, continuation_wake, and continuation_cancelled", () => {
    const catchup = new ThreadReconnectCatchup({
      rpc: { request: vi.fn(async () => ({})) },
      replayThread: async () => {},
    });

    expect(
      catchup.applyLiveThreadEvent({
        sequence: 1,
        threadId: "s1",
        kind: "background_work",
        at: 100,
        payload: { jobId: "j1", status: "running", summary: "测试运行中" },
      }),
    ).toBe(true);
    expect(catchup.getBackgroundJobs("s1")).toEqual([
      { jobId: "j1", detail: "测试运行中", startedAt: 100 },
    ]);

    expect(
      catchup.applyLiveThreadEvent({
        sequence: 2,
        threadId: "s1",
        kind: "continuation_wake",
        at: 200,
        payload: { jobId: "j1" },
      }),
    ).toBe(true);
    expect(catchup.getBackgroundJobs("s1")).toEqual([]);
  });

  it("preserves live job changes that arrive while an older background list is loading", async () => {
    let deliver!: (value: unknown) => void;
    const response = new Promise<unknown>((resolve) => { deliver = resolve; });
    const catchup = new ThreadReconnectCatchup({
      rpc: { request: vi.fn(() => response) },
      replayThread: async () => {},
    });

    const loading = catchup.refreshBackgroundForThread("s1");
    catchup.applyLiveThreadEvent({
      sequence: 1, threadId: "s1", kind: "continuation_wake", at: 200,
      payload: { jobId: "finished" },
    });
    catchup.applyLiveThreadEvent({
      sequence: 2, threadId: "s1", kind: "background_work", at: 250,
      payload: { jobId: "new", status: "running", summary: "正在执行" },
    });
    catchup.applyLiveThreadEvent({
      sequence: 1, threadId: "s2", kind: "background_work", at: 300,
      payload: { jobId: "other", status: "running" },
    });
    deliver({ threadId: "s1", jobs: [
      { jobId: "finished", startedAt: 10 },
      { jobId: "still-running", startedAt: 20 },
    ] });

    expect(await loading).toEqual([
      { jobId: "still-running", startedAt: 20 },
      { jobId: "new", detail: "正在执行", startedAt: 250 },
    ]);
    expect(catchup.getBackgroundJobs("s1")).toEqual(await loading);
    expect(catchup.getBackgroundJobs("s2")).toEqual([{ jobId: "other", startedAt: 300 }]);
  });

  it("keeps the newer request's live events when an older request finishes late", async () => {
    const deliveries: Array<(value: unknown) => void> = [];
    const catchup = new ThreadReconnectCatchup({
      rpc: { request: vi.fn(() => new Promise<unknown>((resolve) => { deliveries.push(resolve); })) },
      replayThread: async () => {},
    });
    const older = catchup.refreshBackgroundForThread("s1");
    const newer = catchup.refreshBackgroundForThread("s1");
    deliveries[0]!({ threadId: "s1", jobs: [{ jobId: "old", startedAt: 1 }] });
    expect(await older).toBeNull();
    catchup.applyLiveThreadEvent({
      sequence: 1, threadId: "s1", kind: "background_work", at: 3,
      payload: { jobId: "new", status: "running" },
    });
    deliveries[1]!({ threadId: "s1", jobs: [] });
    expect(await newer).toEqual([{ jobId: "new", startedAt: 3 }]);
    expect(catchup.getBackgroundJobs("s1")).toEqual([{ jobId: "new", startedAt: 3 }]);
  });
});

it("does not cache another thread's pending requests or background jobs after reconnect", async () => {
  const catchup = new ThreadReconnectCatchup({
    rpc: {
      request: async () => ({
        threadId: "other",
        pending: [{ id: "r", threadId: "other", source: "exec_approval", state: "pending", createdAt: 1 }],
        jobs: [{ jobId: "job", startedAt: 1 }],
      }),
    },
    replayThread: async () => {},
  });
  const pending = await catchup.refreshPendingForThread("target");
  const jobs = await catchup.refreshBackgroundForThread("target");
  expect({ pending, jobs }).toEqual({ pending: null, jobs: null });
});

describe("live background job updates", () => {
  function startJob() {
    const catchup = new ThreadReconnectCatchup({
      rpc: { request: vi.fn(async () => ({})) },
      replayThread: async () => {},
    });
    catchup.applyLiveThreadEvent({
      sequence: 1, threadId: "s1", kind: "background_work", at: 100,
      payload: { jobId: "j1", summary: "编译" },
    });
    return catchup;
  }

  it("keeps the original start and detail on a status-only progress update", () => {
    const catchup = startJob();
    catchup.applyLiveThreadEvent({
      sequence: 2, threadId: "s1", kind: "background_work", at: 200,
      payload: { jobId: "j1", status: "running" },
    });
    expect(catchup.getBackgroundJobs("s1")).toEqual([{ jobId: "j1", detail: "编译", startedAt: 100 }]);
  });

  it("resolves a nested job ID ahead of a generic event ID and removes the finished job", () => {
    const catchup = startJob();
    catchup.applyLiveThreadEvent({
      sequence: 2, threadId: "s1", kind: "background_work", at: 200,
      payload: { id: "event", data: { jobId: "j1", status: " DONE " } },
    });
    expect(catchup.getBackgroundJobs("s1")).toEqual([]);
  });
});
