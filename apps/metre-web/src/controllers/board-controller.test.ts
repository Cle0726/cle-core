import { beforeEach, describe, expect, it, vi } from "vitest";
import { MetreBoardClient } from "../transport/metre-board-client.js";
import { createMetreBoardPort } from "./live-shell-facade.js";
import type { ReactiveController, ReactiveControllerHost } from "lit";

import {
  BoardController,
  sortVoicesByUrgency,
  type BoardControllerSchedulerPort,
  type MetreBoardPort,
  type MetreBoardResult,
  type MetreBoardSnapshotView,
  type MetreBoardVoiceView,
} from "./board-controller.js";

function makeUsage() {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 };
}

function makeVoice(overrides: Partial<MetreBoardVoiceView> = {}): MetreBoardVoiceView {
  return {
    threadId: "t-1",
    parentThreadId: null,
    title: "voice",
    model: null,
    external: false,
    provider: null,
    mark: "done",
    status: null,
    doing: false,
    startedAt: null,
    endedAt: null,
    requestAt: null,
    usage: makeUsage(),
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<MetreBoardSnapshotView> = {}): MetreBoardSnapshotView {
  return {
    generatedAt: 1,
    voices: [],
    plan: [],
    pending: [],
    changes: [],
    measures: [],
    errors: [],
    usage: makeUsage(),
    rawCount: 0,
    lastSequence: 0,
    ...overrides,
  };
}

function okResult(data: MetreBoardSnapshotView, fetchedAt = 1): MetreBoardResult<MetreBoardSnapshotView> {
  return { ok: true, data, fetchedAt };
}

function failResult(
  reason: "unsupported" | "locked" | "invalid_payload" | "error",
  messageZh = "失败",
): MetreBoardResult<MetreBoardSnapshotView> {
  return { ok: false, reason, messageZh };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function defer<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

interface FakeHost extends ReactiveControllerHost {
  addController: ReturnType<typeof vi.fn<(controller: ReactiveController) => void>>;
  removeController: ReturnType<typeof vi.fn<(controller: ReactiveController) => void>>;
  requestUpdate: ReturnType<typeof vi.fn<() => void>>;
  readonly updateComplete: Promise<boolean>;
}

function makeFakeHost(): FakeHost {
  return {
    addController: vi.fn<(controller: ReactiveController) => void>(),
    removeController: vi.fn<(controller: ReactiveController) => void>(),
    requestUpdate: vi.fn<() => void>(),
    updateComplete: Promise.resolve(true),
  };
}

interface FakeScheduler extends BoardControllerSchedulerPort {
  setIntervalMock: ReturnType<typeof vi.fn>;
  clearIntervalMock: ReturnType<typeof vi.fn>;
  fire(): void;
}

function makeFakeScheduler(): FakeScheduler {
  let callback: (() => void) | null = null;
  const setIntervalMock = vi.fn((fn: () => void) => {
    callback = fn;
    return "timer-handle";
  });
  const clearIntervalMock = vi.fn();
  return {
    setInterval: setIntervalMock,
    clearInterval: clearIntervalMock,
    setIntervalMock,
    clearIntervalMock,
    fire(): void {
      callback?.();
    },
  };
}

function makeFakeBoard(): MetreBoardPort & { fetchSnapshotMock: ReturnType<typeof vi.fn> } {
  const fetchSnapshotMock = vi.fn<MetreBoardPort["fetchSnapshot"]>();
  const fetchPendingCount = vi.fn<MetreBoardPort["fetchPendingCount"]>(async () => ({
    ok: true,
    data: 0,
    fetchedAt: 0,
  }));
  const fetchExternalVoices = vi.fn<MetreBoardPort["fetchExternalVoices"]>(async () => ({
    ok: true,
    data: [],
    fetchedAt: 0,
  }));
  return {
    fetchSnapshot: fetchSnapshotMock,
    fetchPendingCount,
    fetchExternalVoices,
    fetchSnapshotMock,
  };
}

describe("BoardController lifecycle", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("starts in loading state before any fetch resolves", () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    board.fetchSnapshotMock.mockReturnValue(defer<MetreBoardResult<MetreBoardSnapshotView>>().promise);
    const controller = new BoardController(host, { board });
    expect(controller.getState().status).toBe("loading");
    expect(host.addController).toHaveBeenCalledWith(controller);
  });

  it("hostConnected issues an immediate fetch and schedules interval refresh", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    const scheduler = makeFakeScheduler();
    board.fetchSnapshotMock.mockResolvedValue(okResult(makeSnapshot()));
    const controller = new BoardController(host, { board, scheduler, refreshIntervalMs: 5_000 });

    controller.hostConnected();
    await Promise.resolve();
    await Promise.resolve();

    expect(board.fetchSnapshotMock).toHaveBeenCalledTimes(1);
    expect(scheduler.setIntervalMock).toHaveBeenCalledWith(expect.any(Function), 5_000);
    expect(controller.getState().status).toBe("ready");
  });

  it("resumes polling on reconnect and ignores a reply from the prior mount", async () => {
    const board = makeFakeBoard();
    const scheduler = makeFakeScheduler();
    const old = defer<MetreBoardResult<MetreBoardSnapshotView>>();
    const current = makeSnapshot();
    board.fetchSnapshotMock.mockReturnValueOnce(old.promise).mockResolvedValue(okResult(current));
    const controller = new BoardController(makeFakeHost(), { board, scheduler });

    controller.hostConnected();
    controller.hostDisconnected();
    controller.hostConnected();
    await Promise.resolve();
    expect(controller.getState().snapshot).toBe(current);
    old.resolve(failResult("locked"));
    await old.promise;
    expect(controller.getState().status).toBe("ready");
    scheduler.fire();
    expect(board.fetchSnapshotMock).toHaveBeenCalledTimes(3);
    controller.hostDisconnected();
  });

  it("hostDisconnected clears the refresh timer", () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    const scheduler = makeFakeScheduler();
    board.fetchSnapshotMock.mockReturnValue(defer<MetreBoardResult<MetreBoardSnapshotView>>().promise);
    const controller = new BoardController(host, { board, scheduler });

    controller.hostConnected();
    controller.hostDisconnected();

    expect(scheduler.clearIntervalMock).toHaveBeenCalledWith("timer-handle");
  });

  it("the interval timer re-triggers fetchSnapshot on each tick", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    const scheduler = makeFakeScheduler();
    board.fetchSnapshotMock.mockResolvedValue(okResult(makeSnapshot()));
    const controller = new BoardController(host, { board, scheduler });

    controller.hostConnected();
    await Promise.resolve();
    await Promise.resolve();
    board.fetchSnapshotMock.mockClear();

    scheduler.fire();
    await Promise.resolve();
    await Promise.resolve();

    expect(board.fetchSnapshotMock).toHaveBeenCalledTimes(1);
  });

  it("an in-flight fetch that resolves after hostDisconnected is discarded without updating state", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    const deferred = defer<MetreBoardResult<MetreBoardSnapshotView>>();
    board.fetchSnapshotMock.mockReturnValue(deferred.promise);
    const controller = new BoardController(host, { board });

    controller.hostConnected();
    controller.hostDisconnected();
    deferred.resolve(okResult(makeSnapshot()));
    await Promise.resolve();
    await Promise.resolve();

    expect(controller.getState().status).toBe("loading");
  });
});

describe("BoardController status mapping", () => {
  it("maps an ok result to ready, with the snapshot and fetchedAt retained", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    const snapshot = makeSnapshot({ rawCount: 3 });
    board.fetchSnapshotMock.mockResolvedValue(okResult(snapshot, 42));
    const controller = new BoardController(host, { board });

    await controller.refreshNow();

    expect(controller.getState()).toMatchObject({
      status: "ready",
      messageZh: null,
      snapshot,
      lastUpdatedAt: 42,
    });
  });

  it("maps a locked failure to locked, clearing any previously retained snapshot (no sensitive leftover)", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    board.fetchSnapshotMock.mockResolvedValueOnce(okResult(makeSnapshot({ rawCount: 9 })));
    const controller = new BoardController(host, { board });
    await controller.refreshNow();
    expect(controller.getState().status).toBe("ready");

    board.fetchSnapshotMock.mockResolvedValueOnce(failResult("locked"));
    await controller.refreshNow();

    expect(controller.getState()).toMatchObject({
      status: "locked",
      snapshot: null,
      lastUpdatedAt: null,
    });
    expect(controller.getState().messageZh).toContain("解锁");
  });

  it("maps an unsupported failure to unsupported with a graceful-degrade message, clearing any snapshot", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    board.fetchSnapshotMock.mockResolvedValueOnce(okResult(makeSnapshot()));
    const controller = new BoardController(host, { board });
    await controller.refreshNow();

    board.fetchSnapshotMock.mockResolvedValueOnce(failResult("unsupported"));
    await controller.refreshNow();

    expect(controller.getState().status).toBe("unsupported");
    expect(controller.getState().snapshot).toBeNull();
  });

  it("maps an error/invalid_payload failure to error when there is no previous snapshot to fall back on", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    board.fetchSnapshotMock.mockResolvedValueOnce(failResult("error", "暂时无法读取"));
    const controller = new BoardController(host, { board });

    await controller.refreshNow();

    expect(controller.getState()).toMatchObject({
      status: "error",
      messageZh: "暂时无法读取",
      snapshot: null,
    });
  });

  it("maps an error/invalid_payload failure to stale while retaining the last good snapshot (disconnect keeps old board)", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    const snapshot = makeSnapshot({ rawCount: 5 });
    board.fetchSnapshotMock.mockResolvedValueOnce(okResult(snapshot));
    const controller = new BoardController(host, { board });
    await controller.refreshNow();

    board.fetchSnapshotMock.mockResolvedValueOnce(failResult("invalid_payload", "格式异常"));
    await controller.refreshNow();

    expect(controller.getState()).toMatchObject({ status: "stale", snapshot });
    expect(controller.getState().messageZh).toContain("断线");
  });

  it("a later ready result recovers out of stale back to ready", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    board.fetchSnapshotMock.mockResolvedValueOnce(okResult(makeSnapshot({ rawCount: 1 })));
    const controller = new BoardController(host, { board });
    await controller.refreshNow();

    board.fetchSnapshotMock.mockResolvedValueOnce(failResult("error"));
    await controller.refreshNow();
    expect(controller.getState().status).toBe("stale");

    const fresh = makeSnapshot({ rawCount: 2 });
    board.fetchSnapshotMock.mockResolvedValueOnce(okResult(fresh, 99));
    await controller.refreshNow();

    expect(controller.getState()).toMatchObject({ status: "ready", snapshot: fresh, lastUpdatedAt: 99 });
  });
});

describe("BoardController anti-reorder (requestSeq)", () => {
  it("discards a stale response that resolves after a newer request has already landed", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    const first = defer<MetreBoardResult<MetreBoardSnapshotView>>();
    const second = defer<MetreBoardResult<MetreBoardSnapshotView>>();
    board.fetchSnapshotMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const controller = new BoardController(host, { board });

    const p1 = controller.refreshNow();
    const p2 = controller.refreshNow();

    const secondSnapshot = makeSnapshot({ rawCount: 2 });
    second.resolve(okResult(secondSnapshot, 2));
    await p2;
    expect(controller.getState().snapshot).toEqual(secondSnapshot);

    const firstSnapshot = makeSnapshot({ rawCount: 1 });
    first.resolve(okResult(firstSnapshot, 1));
    await p1;

    // The late-arriving first response must not overwrite the newer second one.
    expect(controller.getState().snapshot).toEqual(secondSnapshot);
    expect(controller.getState().lastUpdatedAt).toBe(2);
  });
});

describe("BoardController host-driven refresh triggers", () => {
  it("reads approvals once more after events during a deduplicated snapshot", async () => {
    const first = defer<unknown>();
    const request = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue({
      ...makeSnapshot(),
      pending: [{ id: "a", threadId: "t", source: "approval" }],
    });
    const board = createMetreBoardPort(new MetreBoardClient({ rpc: { request } }));
    const controller = new BoardController(makeFakeHost(), { board });
    const initial = controller.refreshNow();
    controller.notifyThreadEvent();
    controller.notifyThreadEvent();
    expect(request).toHaveBeenCalledTimes(1);
    first.resolve(makeSnapshot());
    await initial;
    await vi.waitFor(() => expect(controller.getTotalPendingCount()).toBe(1));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("drops a queued event refresh on disconnect", async () => {
    const board = makeFakeBoard();
    const first = defer<MetreBoardResult<MetreBoardSnapshotView>>();
    board.fetchSnapshotMock.mockReturnValue(first.promise);
    const controller = new BoardController(makeFakeHost(), { board });
    const initial = controller.refreshNow();
    controller.notifyThreadEvent();
    controller.hostDisconnected();
    first.resolve(okResult(makeSnapshot()));
    await initial;
    expect(board.fetchSnapshotMock).toHaveBeenCalledTimes(1);
    expect(controller.getState().snapshot).toBeNull();
  });

  it("notifyThreadEvent triggers a fresh fetchSnapshot call", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    board.fetchSnapshotMock.mockResolvedValue(okResult(makeSnapshot()));
    const controller = new BoardController(host, { board });
    await controller.refreshNow();
    board.fetchSnapshotMock.mockClear();

    controller.notifyThreadEvent();
    await Promise.resolve();
    await Promise.resolve();

    expect(board.fetchSnapshotMock).toHaveBeenCalledTimes(1);
  });

  it("refreshNow passes the injected scope through to fetchSnapshot", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    board.fetchSnapshotMock.mockResolvedValue(okResult(makeSnapshot()));
    const scope = { parentThreadId: "root-1" };
    const controller = new BoardController(host, { board, scope });

    await controller.refreshNow();

    expect(board.fetchSnapshotMock).toHaveBeenCalledWith(scope);
  });
});

describe("BoardController filters and sorting", () => {
  it("sortVoicesByUrgency orders wait > run > fail > done, preserving original order within a tier", () => {
    const wait = makeVoice({ threadId: "wait-1", mark: "wait" });
    const run = makeVoice({ threadId: "run-1", mark: "run" });
    const fail = makeVoice({ threadId: "fail-1", mark: "fail" });
    const done1 = makeVoice({ threadId: "done-1", mark: "done" });
    const done2 = makeVoice({ threadId: "done-2", mark: "done" });

    const sorted = sortVoicesByUrgency([done1, fail, done2, run, wait]);

    expect(sorted.map((v) => v.threadId)).toEqual(["wait-1", "run-1", "fail-1", "done-1", "done-2"]);
  });

  it("getFilteredVoices with no filters returns all voices sorted by urgency", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    const run = makeVoice({ threadId: "t-run", mark: "run" });
    const done = makeVoice({ threadId: "t-done", mark: "done" });
    board.fetchSnapshotMock.mockResolvedValue(okResult(makeSnapshot({ voices: [done, run] })));
    const controller = new BoardController(host, { board });
    await controller.refreshNow();

    expect(controller.getFilteredVoices().map((v) => v.threadId)).toEqual(["t-run", "t-done"]);
  });

  it("getFilteredVoices returns an empty array before any snapshot has arrived", () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    board.fetchSnapshotMock.mockReturnValue(defer<MetreBoardResult<MetreBoardSnapshotView>>().promise);
    const controller = new BoardController(host, { board });

    expect(controller.getFilteredVoices()).toEqual([]);
  });

  it("setExternalOnly filters to external voices only", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    const external = makeVoice({ threadId: "ext-1", external: true });
    const internal = makeVoice({ threadId: "int-1", external: false });
    board.fetchSnapshotMock.mockResolvedValue(okResult(makeSnapshot({ voices: [internal, external] })));
    const controller = new BoardController(host, { board });
    await controller.refreshNow();

    controller.setExternalOnly(true);

    expect(controller.getFilteredVoices().map((v) => v.threadId)).toEqual(["ext-1"]);
    expect(host.requestUpdate).toHaveBeenCalled();
  });

  it("setOnlyPending filters to voices whose threadId appears in the pending list", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    const waiting = makeVoice({ threadId: "t-wait", mark: "wait" });
    const quiet = makeVoice({ threadId: "t-quiet", mark: "done" });
    const snapshot = makeSnapshot({
      voices: [quiet, waiting],
      pending: [{ id: "p-1", threadId: "t-wait", source: "user_question", summary: "等你确认", createdAt: 1 }],
    });
    board.fetchSnapshotMock.mockResolvedValue(okResult(snapshot));
    const controller = new BoardController(host, { board });
    await controller.refreshNow();

    controller.setOnlyPending(true);

    expect(controller.getFilteredVoices().map((v) => v.threadId)).toEqual(["t-wait"]);
  });

  it("onlyPending and externalOnly combine (both must match)", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    const externalWaiting = makeVoice({ threadId: "ext-wait", mark: "wait", external: true });
    const internalWaiting = makeVoice({ threadId: "int-wait", mark: "wait", external: false });
    const snapshot = makeSnapshot({
      voices: [internalWaiting, externalWaiting],
      pending: [
        { id: "p-1", threadId: "ext-wait", source: "approval", summary: "待审批", createdAt: 1 },
        { id: "p-2", threadId: "int-wait", source: "approval", summary: "待审批", createdAt: 1 },
      ],
    });
    board.fetchSnapshotMock.mockResolvedValue(okResult(snapshot));
    const controller = new BoardController(host, { board });
    await controller.refreshNow();

    controller.setOnlyPending(true);
    controller.setExternalOnly(true);

    expect(controller.getFilteredVoices().map((v) => v.threadId)).toEqual(["ext-wait"]);
  });

  it("getTotalPendingCount returns the pending list length regardless of filters", async () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    const snapshot = makeSnapshot({
      pending: [
        { id: "p-1", threadId: "t-1", source: "approval", summary: "a", createdAt: 1 },
        { id: "p-2", threadId: "t-2", source: "user_question", summary: "b", createdAt: 2 },
      ],
    });
    board.fetchSnapshotMock.mockResolvedValue(okResult(snapshot));
    const controller = new BoardController(host, { board });
    await controller.refreshNow();

    expect(controller.getTotalPendingCount()).toBe(2);
  });

  it("getTotalPendingCount is 0 before any snapshot has arrived", () => {
    const host = makeFakeHost();
    const board = makeFakeBoard();
    board.fetchSnapshotMock.mockReturnValue(defer<MetreBoardResult<MetreBoardSnapshotView>>().promise);
    const controller = new BoardController(host, { board });

    expect(controller.getTotalPendingCount()).toBe(0);
  });
});

it("retains the lock notice through failed polls until a valid snapshot arrives", async () => {
  const board = makeFakeBoard();
  const controller = new BoardController(makeFakeHost(), { board });
  board.fetchSnapshotMock.mockResolvedValueOnce(failResult("locked"));
  await controller.refreshNow();
  const locked = controller.getState();
  for (const reason of ["error", "invalid_payload"] as const) {
    board.fetchSnapshotMock.mockResolvedValueOnce(failResult(reason));
    await controller.refreshNow();
    expect(controller.getState()).toEqual(locked);
  }
  board.fetchSnapshotMock.mockResolvedValueOnce(okResult(makeSnapshot(), 42));
  await controller.refreshNow();
  expect(controller.getState()).toMatchObject({ status: "ready", lastUpdatedAt: 42 });
});
