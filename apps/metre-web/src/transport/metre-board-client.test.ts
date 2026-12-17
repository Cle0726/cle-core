import { describe, expect, it, vi } from "vitest";
import {
  INITIAL_METRE_BOARD_VIEW_STATE,
  MetreBoardClient,
  MetreBoardRpcError,
  metreBoardViewDisconnected,
  metreBoardViewError,
  metreBoardViewLoading,
  metreBoardViewReady,
  parseExternalVoicesResult,
  parseMetreBoardSnapshot,
  parsePendingCountResult,
  type MetreBoardRpc,
  type MetreBoardSnapshot,
} from "./metre-board-client.js";

function makeVoicePayload(
  overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    threadId: "t-1",
    parentThreadId: null,
    title: "主线",
    model: "m-1",
    external: false,
    provider: null,
    mark: "run",
    status: "运行中",
    doing: true,
    startedAt: 10,
    endedAt: null,
    requestAt: 5,
    lastActiveAt: 6,
    doingText: null,
    failReason: null,
    usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3, points: 4 },
    ...overrides,
  };
}

function makeSnapshotPayload(
  overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    generatedAt: 123,
    voices: [makeVoicePayload()],
    plan: [{ id: "p-1", text: "步骤一", state: "active" }],
    pending: [
      { id: "pd-1", threadId: "t-1", source: "user_question", summary: "问题", createdAt: 1 },
    ],
    changes: [{ threadId: "t-1", path: "a.ts", added: 1, removed: 0, at: 2 }],
    measures: [{ id: "ms-1", sequence: 1, threadId: "t-1", kind: "commit", label: "提交", at: 3 }],
    errors: [{ threadId: "t-1", reason: "超时", at: 4, kind: "timeout" }],
    usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3, points: 4 },
    rawCount: 7,
    lastSequence: 42,
    ...overrides,
  };
}

function makeClient(request: MetreBoardRpc["request"]): {
  client: MetreBoardClient;
  request: ReturnType<typeof vi.fn>;
} {
  const spy = vi.fn(request);
  const client = new MetreBoardClient({ rpc: { request: spy } });
  return { client, request: spy };
}

describe("parseMetreBoardSnapshot", () => {
  it("parses a well-formed snapshot", () => {
    const snapshot = parseMetreBoardSnapshot(makeSnapshotPayload());
    expect(snapshot).not.toBeNull();
    expect(snapshot?.generatedAt).toBe(123);
    expect(snapshot?.voices).toHaveLength(1);
    expect(snapshot?.voices[0]).toMatchObject({ threadId: "t-1", mark: "run" });
    expect(snapshot?.plan).toEqual([{ id: "p-1", text: "步骤一", state: "active" }]);
    expect(snapshot?.rawCount).toBe(7);
    expect(snapshot?.lastSequence).toBe(42);
  });

  it("rejects a non-object payload", () => {
    expect(parseMetreBoardSnapshot(null)).toBeNull();
    expect(parseMetreBoardSnapshot("nope")).toBeNull();
    expect(parseMetreBoardSnapshot(42)).toBeNull();
  });

  it("rejects a payload missing required numeric fields", () => {
    expect(parseMetreBoardSnapshot(makeSnapshotPayload({ generatedAt: undefined }))).toBeNull();
    expect(parseMetreBoardSnapshot(makeSnapshotPayload({ rawCount: "7" }))).toBeNull();
    expect(parseMetreBoardSnapshot(makeSnapshotPayload({ lastSequence: Number.NaN }))).toBeNull();
  });

  it("drops a malformed voice/plan/pending/change/measure/error entry instead of crashing", () => {
    const snapshot = parseMetreBoardSnapshot(
      makeSnapshotPayload({
        voices: [makeVoicePayload(), { threadId: "t-2", mark: "not-a-real-mark" }, "garbage", null],
        plan: [
          { id: "p-1", text: "x", state: "active" },
          { id: "p-2", state: "not-a-real-state" },
        ],
        pending: [
          { id: "pd-1", threadId: "t-1", source: "approval", summary: "s", createdAt: 1 },
          { id: "pd-2" },
        ],
        changes: [{ threadId: "t-1", path: "", added: 1, removed: 0, at: 1 }],
        measures: [{ id: "ms-1" }],
        errors: [{ threadId: "t-1", reason: "x" }],
      }),
    );
    expect(snapshot?.voices).toHaveLength(1);
    expect(snapshot?.plan).toHaveLength(1);
    expect(snapshot?.pending).toHaveLength(1);
    expect(snapshot?.changes).toHaveLength(0);
    expect(snapshot?.measures).toHaveLength(0);
    expect(snapshot?.errors).toHaveLength(0);
  });

  it("ignores unexpected extra fields on a valid payload (forward compatibility)", () => {
    const snapshot = parseMetreBoardSnapshot({
      ...makeSnapshotPayload(),
      unexpectedFutureField: { nested: "value" },
    });
    expect(snapshot).not.toBeNull();
    expect(snapshot).not.toHaveProperty("unexpectedFutureField");
  });

  it("defaults a missing usage summary to zeros rather than throwing", () => {
    const snapshot = parseMetreBoardSnapshot(makeSnapshotPayload({ usage: undefined }));
    expect(snapshot?.usage).toEqual({ inputTokens: 0, outputTokens: 0, totalTokens: 0, points: 0 });
  });
});

describe("parsePendingCountResult / parseExternalVoicesResult", () => {
  it("parses a well-formed pending count", () => {
    expect(parsePendingCountResult({ count: 3 })).toBe(3);
  });

  it("rejects a non-numeric or missing count", () => {
    expect(parsePendingCountResult({ count: "3" })).toBeNull();
    expect(parsePendingCountResult({})).toBeNull();
    expect(parsePendingCountResult(null)).toBeNull();
  });

  it("parses a well-formed external-voices list", () => {
    const voices = parseExternalVoicesResult({ voices: [makeVoicePayload({ external: true })] });
    expect(voices).toHaveLength(1);
    expect(voices?.[0]).toMatchObject({ threadId: "t-1", external: true });
  });

  it("rejects a payload whose voices field is not an array", () => {
    expect(parseExternalVoicesResult({ voices: "nope" })).toBeNull();
    expect(parseExternalVoicesResult({})).toBeNull();
  });
});

describe("MetreBoardClient read methods", () => {
  it("getSnapshot() calls metre.board.snapshot with no params when scope/options are omitted", async () => {
    const { client, request } = makeClient(async () => makeSnapshotPayload());
    const snapshot = await client.getSnapshot();
    expect(snapshot.lastSequence).toBe(42);
    expect(request).toHaveBeenCalledWith("metre.board.snapshot", {});
  });

  it("getSnapshot() forwards threadIds, parentThreadId and now", async () => {
    const { client, request } = makeClient(async () => makeSnapshotPayload());
    await client.getSnapshot({ threadIds: ["t-1", "t-2"] }, { now: 999 });
    expect(request).toHaveBeenCalledWith("metre.board.snapshot", {
      threadIds: ["t-1", "t-2"],
      now: 999,
    });
  });

  it("getSnapshot() forwards parentThreadId scope", async () => {
    const { client, request } = makeClient(async () => makeSnapshotPayload());
    await client.getSnapshot({ parentThreadId: "parent-1" });
    expect(request).toHaveBeenCalledWith("metre.board.snapshot", { parentThreadId: "parent-1" });
  });

  it("getPendingCount() calls metre.board.pendingCount and returns the parsed count", async () => {
    const { client, request } = makeClient(async () => ({ count: 5 }));
    const count = await client.getPendingCount({ threadIds: ["t-1"] });
    expect(count).toBe(5);
    expect(request).toHaveBeenCalledWith("metre.board.pendingCount", { threadIds: ["t-1"] });
  });

  it("getExternalVoices() calls metre.board.externalVoices and returns the parsed list", async () => {
    const { client, request } = makeClient(async () => ({
      voices: [makeVoicePayload({ external: true })],
    }));
    const voices = await client.getExternalVoices();
    expect(voices).toHaveLength(1);
    expect(request).toHaveBeenCalledWith("metre.board.externalVoices", {});
  });
});

describe("MetreBoardClient four-way error classification", () => {
  it("classifies an unknown-method gateway error as not_supported", async () => {
    const { client } = makeClient(async () => {
      throw new Error("unknown method: metre.board.snapshot");
    });
    await expect(client.getSnapshot()).rejects.toMatchObject({
      kind: "not_supported",
    });
  });

  it("classifies a Metre-lock gateway refusal as locked, preserving the Chinese message", async () => {
    const { client } = makeClient(async () => {
      throw new Error("正式版中 Metre 需要先输入开发者密码解锁。");
    });
    const error: unknown = await client.getSnapshot().catch((err: unknown) => err);
    expect(error).toBeInstanceOf(MetreBoardRpcError);
    expect((error as MetreBoardRpcError).kind).toBe("locked");
    expect((error as MetreBoardRpcError).message).toContain("开发者密码解锁");
  });

  it("classifies a transport-disconnected error as disconnected", async () => {
    const { client } = makeClient(async () => {
      throw new Error("gateway not connected");
    });
    await expect(client.getPendingCount()).rejects.toMatchObject({ kind: "disconnected" });
  });

  it("classifies a request timeout as disconnected", async () => {
    const { client } = makeClient(async () => {
      throw new Error("request timeout: metre.board.externalVoices");
    });
    await expect(client.getExternalVoices()).rejects.toMatchObject({ kind: "disconnected" });
  });

  it("classifies an unparseable snapshot payload as invalid_payload", async () => {
    const { client } = makeClient(async () => ({ generatedAt: "not-a-number" }));
    await expect(client.getSnapshot()).rejects.toMatchObject({ kind: "invalid_payload" });
  });

  it("classifies an unparseable pendingCount payload as invalid_payload", async () => {
    const { client } = makeClient(async () => ({ count: "five" }));
    await expect(client.getPendingCount()).rejects.toMatchObject({ kind: "invalid_payload" });
  });

  it("classifies an unrecognized plain error as invalid_payload", async () => {
    const { client } = makeClient(async () => {
      throw new Error("boom");
    });
    await expect(client.getExternalVoices()).rejects.toMatchObject({ kind: "invalid_payload" });
  });

  it("rejects a non-Error thrown value without crashing, as invalid_payload", async () => {
    const { client } = makeClient(async () => {
      // eslint-disable-next-line @typescript-eslint/no-throw-literal
      throw "string failure";
    });
    await expect(client.getSnapshot()).rejects.toMatchObject({ kind: "invalid_payload" });
  });
});

describe("MetreBoardClient malicious/illegal payload rejection", () => {
  it("rejects a snapshot payload with the wrong primitive types for every field", async () => {
    const { client } = makeClient(async () => ({
      generatedAt: "evil",
      voices: "not-an-array",
      plan: 42,
      pending: null,
      changes: {},
      measures: true,
      errors: undefined,
      usage: "nope",
      rawCount: [],
      lastSequence: {},
    }));
    await expect(client.getSnapshot()).rejects.toBeInstanceOf(MetreBoardRpcError);
  });

  it("never lets a malformed voice entry's mark field widen MetreBoardVoiceMark", () => {
    const voices = parseExternalVoicesResult({
      voices: [makeVoicePayload({ mark: "<script>alert(1)</script>" })],
    });
    expect(voices).toEqual([]);
  });

  it("does not throw on deeply nested prototype-pollution-shaped payloads", async () => {
    const hostile = JSON.parse(
      '{"generatedAt":1,"rawCount":0,"lastSequence":0,"__proto__":{"polluted":true},"voices":[],"plan":[],"pending":[],"changes":[],"measures":[],"errors":[]}',
    ) as Record<string, unknown>;
    const { client } = makeClient(async () => hostile);
    const snapshot = await client.getSnapshot();
    expect(snapshot.rawCount).toBe(0);
    expect((Object.prototype as unknown as { polluted?: boolean }).polluted).toBeUndefined();
  });
});

describe("MetreBoardClient concurrent request dedupe", () => {
  it("collapses two concurrent getSnapshot() calls with identical scope into a single transport request", async () => {
    let resolvePayload: ((value: Record<string, unknown>) => void) | undefined;
    const request = vi.fn(
      () =>
        new Promise<Record<string, unknown>>((resolve) => {
          resolvePayload = resolve;
        }),
    );
    const client = new MetreBoardClient({ rpc: { request } });
    const first = client.getSnapshot({ threadIds: ["t-1"] });
    const second = client.getSnapshot({ threadIds: ["t-1"] });
    expect(request).toHaveBeenCalledTimes(1);
    resolvePayload?.(makeSnapshotPayload());
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(b);
  });

  it("does not dedupe calls with different scope parameters", async () => {
    const { client, request } = makeClient(async () => makeSnapshotPayload());
    await Promise.all([
      client.getSnapshot({ threadIds: ["t-1"] }),
      client.getSnapshot({ threadIds: ["t-2"] }),
    ]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("does not dedupe across the three distinct methods", async () => {
    const { client, request } = makeClient(async (method) =>
      method === "metre.board.pendingCount" ? { count: 1 } : makeSnapshotPayload(),
    );
    await Promise.all([client.getSnapshot(), client.getPendingCount()]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("retries cleanly after a failed request instead of staying wedged on the dead promise", async () => {
    const request = vi
      .fn<MetreBoardRpc["request"]>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(makeSnapshotPayload());
    const client = new MetreBoardClient({ rpc: { request } });
    await expect(client.getSnapshot()).rejects.toBeInstanceOf(MetreBoardRpcError);
    const snapshot = await client.getSnapshot();
    expect(snapshot.lastSequence).toBe(42);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("allows a fresh request for the same scope once the prior one has settled", async () => {
    const { client, request } = makeClient(async () => ({ count: 1 }));
    await client.getPendingCount({ threadIds: ["t-1"] });
    await client.getPendingCount({ threadIds: ["t-1"] });
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe("metre board view state machine", () => {
  const snapshotA = parseMetreBoardSnapshot(makeSnapshotPayload()) as MetreBoardSnapshot;
  const snapshotB = parseMetreBoardSnapshot(
    makeSnapshotPayload({ lastSequence: 99 }),
  ) as MetreBoardSnapshot;

  it("starts in loading with no snapshot and no error", () => {
    expect(INITIAL_METRE_BOARD_VIEW_STATE).toEqual({
      status: "loading",
      snapshot: null,
      error: null,
    });
  });

  it("moves to ready and stores the new snapshot, clearing any prior error", () => {
    const errored = metreBoardViewError(
      INITIAL_METRE_BOARD_VIEW_STATE,
      new MetreBoardRpcError("invalid_payload", "boom"),
    );
    const ready = metreBoardViewReady(errored, snapshotA);
    expect(ready).toEqual({ status: "ready", snapshot: snapshotA, error: null });
  });

  it("loading keeps the previous snapshot visible while a refresh is in flight", () => {
    const ready = metreBoardViewReady(INITIAL_METRE_BOARD_VIEW_STATE, snapshotA);
    const loadingAgain = metreBoardViewLoading(ready);
    expect(loadingAgain).toEqual({ status: "loading", snapshot: snapshotA, error: null });
  });

  it("a transport disconnect marks a previously ready snapshot stale without discarding it", () => {
    const ready = metreBoardViewReady(INITIAL_METRE_BOARD_VIEW_STATE, snapshotA);
    const stale = metreBoardViewDisconnected(ready);
    expect(stale).toEqual({ status: "stale", snapshot: snapshotA, error: null });
  });

  it("a fetch error keeps the last good snapshot alongside the error for the panel to render", () => {
    const ready = metreBoardViewReady(INITIAL_METRE_BOARD_VIEW_STATE, snapshotA);
    const error = new MetreBoardRpcError("disconnected", "网关未连接，暂不可读取总谱数据。");
    const errored = metreBoardViewError(ready, error);
    expect(errored).toEqual({ status: "error", snapshot: snapshotA, error });
  });

  it("a later successful fetch overwrites a stale/old snapshot with the newer one", () => {
    const ready = metreBoardViewReady(INITIAL_METRE_BOARD_VIEW_STATE, snapshotA);
    const stale = metreBoardViewDisconnected(ready);
    const freshAgain = metreBoardViewReady(stale, snapshotB);
    expect(freshAgain).toEqual({ status: "ready", snapshot: snapshotB, error: null });
  });
});

describe("parseMetreBoardSnapshot B1 字段", () => {
  const base = { generatedAt: 1, rawCount: 0, lastSequence: 0 };

  it("缺少新字段时给出安全默认值，不抛错", () => {
    const parsed = parseMetreBoardSnapshot(base);
    expect(parsed).toMatchObject({
      infraErrors: [],
      startedAt: null,
      phase: "before",
      counts: { total: 0, running: 0, done: 0, failed: 0, waiting: 0, returned: 0 },
    });
  });

  it("解析 infraErrors / counts / phase / 声部新字段，并拒绝非法 phase", () => {
    const parsed = parseMetreBoardSnapshot({
      ...base,
      startedAt: 9,
      phase: "wait",
      counts: { total: 2, running: 1, done: 0, failed: 1, waiting: 0, returned: 0 },
      infraErrors: [{ threadId: "t", reason: "断线", at: 3, kind: "gateway.disconnect" }],
      voices: [
        { threadId: "t", mark: "fail", lastActiveAt: 7, doingText: "w", failReason: "boom" },
      ],
    });
    expect(parsed?.phase).toBe("wait");
    expect(parsed?.startedAt).toBe(9);
    expect(parsed?.counts.failed).toBe(1);
    expect(parsed?.infraErrors).toHaveLength(1);
    expect(parsed?.voices[0]).toMatchObject({ lastActiveAt: 7, doingText: "w", failReason: "boom" });
    expect(parseMetreBoardSnapshot({ ...base, phase: "bogus" })?.phase).toBe("before");
  });
});

it("rejects impossible pending counts instead of reporting them to the board", async () => {
  const { client } = makeClient(async () => ({ count: -1 }));
  await expect(client.getPendingCount()).rejects.toMatchObject({ kind: "invalid_payload" });
  expect(parsePendingCountResult({ count: 1.5 })).toBeNull();
  expect(parsePendingCountResult({ count: 0 })).toBe(0);
});

it("requires non-negative safe integers for snapshot totals and cursors", () => {
  for (const value of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(parseMetreBoardSnapshot(makeSnapshotPayload({ rawCount: value }))).toBeNull();
    expect(parseMetreBoardSnapshot(makeSnapshotPayload({ lastSequence: value }))).toBeNull();
  }
});

it("keeps valid voice counts when another counter is invalid", () => {
  const counts = { total: 2, running: 1, failed: -2, waiting: 0.5 };
  expect(parseMetreBoardSnapshot(makeSnapshotPayload({ counts }))?.counts).toMatchObject({
    total: 2, running: 1, failed: 0, waiting: 0,
  });
});

it("keeps the new connection's shared request when the old one settles", async () => {
  const replies: Array<(value: { count: number }) => void> = [];
  const { client, request } = makeClient(() =>
    new Promise<{ count: number }>((resolve) => { replies.push(resolve); }),
  );
  const old = client.getPendingCount();
  client.invalidate();
  const current = client.getPendingCount();
  expect(request).toHaveBeenCalledTimes(2);
  replies[0]!({ count: 1 });
  await old;
  const repeated = client.getPendingCount();
  expect(request).toHaveBeenCalledTimes(2);
  replies[1]!({ count: 2 });
  expect(await Promise.all([current, repeated])).toEqual([2, 2]);
});
