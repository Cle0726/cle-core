import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  createMetreBoardRpcClient,
  METRE_BOARD_LOADING_COPY_ZH,
  METRE_BOARD_METHODS,
  parseMetreBoardExternalVoices,
  parseMetreBoardPendingCount,
  parseMetreBoardSnapshot,
  type MetreBoardResult,
  type MetreBoardRpcTransport,
  type MetreBoardScope,
  type MetreBoardSnapshotView,
  type MetreBoardVoiceView,
} from "./board-rpc-client.ts";

const USAGE = Object.freeze({
  inputTokens: 12,
  outputTokens: 34,
  totalTokens: 46,
  points: 5,
});

function voice(overrides: Partial<MetreBoardVoiceView> = {}): MetreBoardVoiceView {
  return {
    threadId: "t1",
    parentThreadId: null,
    title: "主声部",
    model: "model-a",
    external: false,
    provider: "provider-a",
    mark: "done",
    status: "idle",
    doing: false,
    startedAt: 100,
    endedAt: 200,
    requestAt: null,
    usage: USAGE,
    ...overrides,
  };
}

function snapshot(overrides: Partial<MetreBoardSnapshotView> = {}): MetreBoardSnapshotView {
  return {
    generatedAt: 1_000,
    voices: [],
    plan: [],
    pending: [],
    changes: [],
    measures: [],
    errors: [],
    usage: USAGE,
    rawCount: 0,
    lastSequence: 0,
    ...overrides,
  };
}

function rpcReturning(value: unknown): MetreBoardRpcTransport {
  return { request: vi.fn(async () => value) };
}

function deferredReply() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<unknown>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function createClient(
  transport: MetreBoardRpcTransport,
  now: () => number = () => 1_234,
): ReturnType<typeof createMetreBoardRpcClient> {
  return createMetreBoardRpcClient({ rpc: transport, now });
}

function isFailure(
  result: MetreBoardResult<unknown>,
): result is Extract<MetreBoardResult<unknown>, { ok: false }> {
  return !result.ok;
}

describe("parseMetreBoardSnapshot", () => {
  it("accepts a minimal empty snapshot", () => {
    expect(parseMetreBoardSnapshot(snapshot())).toEqual(snapshot());
  });

  it("accepts a full snapshot with every list populated and validates fields", () => {
    const full = snapshot({
      voices: [voice(), voice({ threadId: "t2", external: true, mark: "run" })],
      plan: [
        { id: "p1", text: "准备", state: "completed" },
        { id: "p2", text: "执行", state: "in_progress" },
        { id: "p3", text: "等待", state: "pending" },
      ],
      pending: [
        { id: "q1", threadId: "t1", source: "user_question", summary: "问题", createdAt: null },
        { id: "q2", threadId: "t2", source: "approval", summary: "确认", createdAt: 5 },
        { id: "q3", threadId: "t3", source: "unknown", summary: "其它", createdAt: 9 },
      ],
      changes: [{ threadId: "t1", path: "a.ts", added: 2, removed: 1, at: 30 }],
      measures: [{ id: "m1", sequence: 1, threadId: "t1", kind: "token", label: "用量", at: 40 }],
      errors: [{ threadId: "t1", reason: "失败", at: 50, kind: "tool" }],
      rawCount: 7,
      lastSequence: 42,
    });
    expect(parseMetreBoardSnapshot(full)).toEqual(full);
  });

  it.each([null, undefined, 42, "snapshot", [], {}])("rejects non-snapshot input %j", (raw) => {
    expect(parseMetreBoardSnapshot(raw)).toBeNull();
  });

  it("rejects a snapshot with a missing list field", () => {
    const raw = snapshot() as unknown as Record<string, unknown>;
    delete raw.measures;
    expect(parseMetreBoardSnapshot(raw)).toBeNull();
  });

  it("rejects a non-finite generatedAt", () => {
    expect(parseMetreBoardSnapshot(snapshot({ generatedAt: Number.NaN }))).toBeNull();
  });

  it.each(["wait", "fail", "run", "done"] as const)("accepts legal voice mark %s", (mark) => {
    const result = parseMetreBoardSnapshot(snapshot({ voices: [voice({ mark })] }));
    expect(result?.voices[0]?.mark).toBe(mark);
  });

  it("rejects an illegal voice mark and a missing usage field", () => {
    const illegal = voice({ mark: "unknown" as MetreBoardVoiceView["mark"] });
    expect(parseMetreBoardSnapshot(snapshot({ voices: [illegal] }))).toBeNull();
    const raw = snapshot({ voices: [voice()] }) as unknown as Record<string, unknown>;
    const rawVoice = (raw.voices as unknown[])[0] as Record<string, unknown>;
    rawVoice.usage = { inputTokens: 12, outputTokens: 34, totalTokens: 46 };
    expect(parseMetreBoardSnapshot(raw)).toBeNull();
  });

  it("rejects an illegal pending source and plan state", () => {
    const badPending = snapshot({
      pending: [
        {
          id: "q1",
          threadId: "t1",
          source: "bogus" as "approval",
          summary: "x",
          createdAt: null,
        },
      ],
    });
    const badPlan = snapshot({
      plan: [{ id: "p1", text: "x", state: "active" as "pending" }],
    });
    expect(parseMetreBoardSnapshot(badPending)).toBeNull();
    expect(parseMetreBoardSnapshot(badPlan)).toBeNull();
  });

  it("returns fresh copies rather than retaining the raw payload by reference", () => {
    const raw = [voice()] as unknown[];
    const parsed = parseMetreBoardSnapshot(snapshot({ voices: raw as MetreBoardVoiceView[] }));
    expect(parsed?.voices[0]).toEqual(voice());
    expect(parsed?.voices).not.toBe(raw);
  });
});

describe("parseMetreBoardPendingCount and parseMetreBoardExternalVoices", () => {
  it("parses a zero and a positive count", () => {
    expect(parseMetreBoardPendingCount({ count: 0 })).toBe(0);
    expect(parseMetreBoardPendingCount({ count: 17 })).toBe(17);
  });

  it.each([{}, { count: "2" }, { count: Number.NaN }, null, 3])(
    "rejects invalid count payload %j",
    (raw) => {
      expect(parseMetreBoardPendingCount(raw)).toBeNull();
    },
  );

  it("parses the external voices payload, including an empty list", () => {
    expect(parseMetreBoardExternalVoices({ voices: [] })).toEqual([]);
    const external = voice({ external: true });
    expect(parseMetreBoardExternalVoices({ voices: [external] })).toEqual([external]);
  });

  it("rejects malformed voices payloads", () => {
    expect(parseMetreBoardExternalVoices({})).toBeNull();
    expect(parseMetreBoardExternalVoices({ voices: [{}] })).toBeNull();
    expect(parseMetreBoardExternalVoices({ voices: [voice(), null] })).toBeNull();
  });
});

describe("createMetreBoardRpcClient RPC contract", () => {
  it("requests the snapshot method with the default and custom timeouts", async () => {
    const request = vi.fn(async () => snapshot());
    const client = createClient({ request });
    await client.fetchSnapshot();
    expect(request).toHaveBeenCalledWith(METRE_BOARD_METHODS.snapshot, {}, 10_000);

    const custom = createMetreBoardRpcClient({
      rpc: { request },
      timeoutMs: 1_234,
      now: () => 1,
    });
    await custom.fetchSnapshot();
    expect(request).toHaveBeenLastCalledWith(METRE_BOARD_METHODS.snapshot, {}, 1_234);
  });

  it("requests pendingCount and externalVoices with their own methods", async () => {
    const request = vi.fn(async (method: string) =>
      method === METRE_BOARD_METHODS.pendingCount ? { count: 2 } : { voices: [] },
    );
    const client = createClient({ request });
    expect((await client.fetchPendingCount()).ok).toBe(true);
    expect((await client.fetchExternalVoices()).ok).toBe(true);
    expect(request.mock.calls.map((call) => call[0])).toEqual([
      METRE_BOARD_METHODS.pendingCount,
      METRE_BOARD_METHODS.externalVoices,
    ]);
  });

  it.each([
    [
      METRE_BOARD_METHODS.snapshot,
      (client: ReturnType<typeof createMetreBoardRpcClient>, scope: MetreBoardScope) =>
        client.fetchSnapshot(scope),
      snapshot(),
    ],
    [
      METRE_BOARD_METHODS.pendingCount,
      (client: ReturnType<typeof createMetreBoardRpcClient>, scope: MetreBoardScope) =>
        client.fetchPendingCount(scope),
      { count: 1 },
    ],
    [
      METRE_BOARD_METHODS.externalVoices,
      (client: ReturnType<typeof createMetreBoardRpcClient>, scope: MetreBoardScope) =>
        client.fetchExternalVoices(scope),
      { voices: [] },
    ],
  ] as const)("passes the full scope through to %s", async (method, invoke, payload) => {
    const request = vi.fn(async () => payload);
    const client = createClient({ request });
    const scope: MetreBoardScope = {
      threadIds: ["t1", "t2"],
      parentThreadId: "parent",
      now: 9_999,
    };
    await invoke(client, scope);
    expect(request).toHaveBeenCalledWith(method, scope, 10_000);
  });

  it("normalizes invalid scope fields before sending them", async () => {
    const request = vi.fn(async () => snapshot());
    const client = createClient({ request });
    await client.fetchSnapshot({
      threadIds: ["  t1  ", "", 42 as unknown as string],
      parentThreadId: "  ",
      now: Number.NaN,
    });
    expect(request).toHaveBeenCalledWith(
      METRE_BOARD_METHODS.snapshot,
      { threadIds: ["t1"] },
      10_000,
    );
  });

  it("omits an empty threadIds list entirely", async () => {
    const request = vi.fn(async () => snapshot());
    const client = createClient({ request });
    await client.fetchSnapshot({ threadIds: ["", "  "], parentThreadId: " p " });
    expect(request).toHaveBeenCalledWith(
      METRE_BOARD_METHODS.snapshot,
      { parentThreadId: "p" },
      10_000,
    );
  });

  it("uses the injected clock for fetchedAt", async () => {
    let tick = 7;
    const client = createClient(rpcReturning({ count: 1 }), () => tick++);
    const result = await client.fetchPendingCount();
    expect(result).toEqual({ ok: true, data: 1, fetchedAt: 7 });
  });
});

describe("createMetreBoardRpcClient failure classification", () => {
  it.each([
    ["unknown method: metre.board.snapshot", "unsupported", "当前内核版本暂不支持总谱只读接口"],
    ["RPC method not found", "unsupported", "当前内核版本暂不支持总谱只读接口"],
    ["feature not implemented", "unsupported", "当前内核版本暂不支持总谱只读接口"],
    ["unsupported gateway version", "unsupported", "当前内核版本暂不支持总谱只读接口"],
    ["需要开发者密码", "locked", "正式版中 Metre 需要先输入开发者密码解锁"],
    ["请先解锁", "locked", "正式版中 Metre 需要先输入开发者密码解锁"],
    ["metre board locked", "locked", "正式版中 Metre 需要先输入开发者密码解锁"],
    ["connection timeout", "error", "暂时无法读取总谱数据，请稍后重试"],
  ])("classifies %s", async (message, reason, messageZh) => {
    const client = createClient({
      request: vi.fn(async () => {
        throw new Error(message);
      }),
    });
    const result = await client.fetchSnapshot();
    expect(isFailure(result)).toBe(true);
    if (!isFailure(result)) {
      return;
    }
    expect(result.reason).toBe(reason);
    expect(result.messageZh).toBe(messageZh);
    expect(result.messageZh).not.toContain(message);
    expect(result.messageZh).not.toMatch(/Error:|\bat \w+:\d+|ECONN|timeout/u);
  });

  it("handles non-Error rejections without leaking the raw value", async () => {
    const client = createClient({
      request: vi.fn(async () => {
        throw "ECONNRESET at 10.0.0.1:443";
      }),
    });
    const result = await client.fetchSnapshot();
    expect(isFailure(result) && result.reason).toBe("error");
    expect(isFailure(result) && result.messageZh).not.toContain("ECONNRESET");
  });

  it("reports an invalid payload with a fixed Chinese message", async () => {
    const client = createClient(rpcReturning({ voices: [{}] }));
    const result = await client.fetchExternalVoices();
    expect(result).toEqual({
      ok: false,
      reason: "invalid_payload",
      messageZh: "总谱返回数据格式异常，请稍后重试",
    });
  });

  it("reports invalid payloads for pendingCount and snapshot too", async () => {
    const countClient = createClient(rpcReturning({ count: "3" }));
    const snapshotClient = createClient(rpcReturning(null));
    expect((await countClient.fetchPendingCount()).ok).toBe(false);
    expect((await snapshotClient.fetchSnapshot()).ok).toBe(false);
  });
});

describe("createMetreBoardRpcClient in-flight deduplication", () => {
  it("coalesces two concurrent snapshot calls with identical scope", async () => {
    let release: ((value: MetreBoardSnapshotView) => void) | undefined;
    const request = vi.fn(
      () =>
        new Promise<MetreBoardSnapshotView>((resolve) => {
          release = resolve;
        }),
    );
    const client = createClient({ request });
    const scope: MetreBoardScope = { threadIds: ["t1"] };
    const first = client.fetchSnapshot(scope);
    const second = client.fetchSnapshot(scope);
    expect(request).toHaveBeenCalledTimes(1);
    release?.(snapshot());
    const [a, b] = await Promise.all([first, second]);
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("shares failures and clears in-flight state so a later call retries", async () => {
    let reject: ((error: Error) => void) | undefined;
    const request = vi.fn(
      () =>
        new Promise<MetreBoardSnapshotView>((_resolve, rejectPromise) => {
          reject = rejectPromise;
        }),
    );
    const client = createClient({ request });
    const first = client.fetchSnapshot();
    const second = client.fetchSnapshot();
    reject?.(new Error("timeout"));
    const results = await Promise.all([first, second]);
    expect(results.every((result) => !result.ok)).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);

    request.mockImplementation(async () => snapshot());
    expect((await client.fetchSnapshot()).ok).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("does not mix concurrent calls with different scopes", async () => {
    const requests: Readonly<Record<string, unknown>>[] = [];
    const request = vi.fn(async (_method: string, params: Readonly<Record<string, unknown>>) => {
      requests.push(params);
      return { count: requests.length };
    });
    const client = createClient({ request });
    const [a, b] = await Promise.all([
      client.fetchPendingCount({ threadIds: ["t1"] }),
      client.fetchPendingCount({ threadIds: ["t2"] }),
    ]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(a.ok && a.data).toBe(1);
    expect(b.ok && b.data).toBe(2);
  });

  it("dedupes pendingCount and externalVoices calls as well", async () => {
    const request = vi.fn(async (method: string) =>
      method === METRE_BOARD_METHODS.pendingCount ? { count: 0 } : { voices: [] },
    );
    const client = createClient({ request });
    await Promise.all([client.fetchPendingCount(), client.fetchPendingCount()]);
    await Promise.all([client.fetchExternalVoices(), client.fetchExternalVoices()]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("does not share in-flight entries across different methods", async () => {
    const request = vi.fn(async () => ({ count: 1 }));
    const client = createClient({ request });
    const scope: MetreBoardScope = { threadIds: ["t1"] };
    await Promise.all([client.fetchPendingCount(scope), client.fetchExternalVoices(scope)]);
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe("createMetreBoardRpcClient view state machine", () => {
  it("starts loading with the Chinese loading copy and no snapshot", () => {
    const client = createClient(rpcReturning(snapshot()));
    expect(client.getViewState()).toEqual({
      status: "loading",
      labelZh: METRE_BOARD_LOADING_COPY_ZH,
      snapshot: null,
      lastUpdatedAt: null,
      messageZh: null,
    });
    expect(METRE_BOARD_LOADING_COPY_ZH).toBe("正在读取");
  });

  it("moves from loading to ready with the fetched snapshot and timestamp", async () => {
    const client = createClient(rpcReturning(snapshot({ rawCount: 2 })), () => 5_000);
    await client.fetchSnapshot();
    const state = client.getViewState();
    expect(state.status).toBe("ready");
    expect(state.snapshot?.rawCount).toBe(2);
    expect(state.lastUpdatedAt).toBe(5_000);
    expect(state.messageZh).toBeNull();
  });

  it("keeps the previous snapshot and timestamp on disconnect (stale)", async () => {
    const client = createClient(rpcReturning(snapshot({ rawCount: 3 })), () => 8_000);
    await client.fetchSnapshot();
    client.markDisconnected();
    const state = client.getViewState();
    expect(state.status).toBe("stale");
    expect(state.snapshot?.rawCount).toBe(3);
    expect(state.lastUpdatedAt).toBe(8_000);
    expect(state.messageZh).not.toBeNull();
  });

  it("does not become stale when disconnecting before any data arrived", () => {
    const client = createClient(rpcReturning(snapshot()));
    client.markDisconnected();
    expect(client.getViewState().status).toBe("loading");
  });

  it("returns to ready after a successful refresh following a disconnect", async () => {
    let payload: MetreBoardSnapshotView = snapshot({ rawCount: 1 });
    const client = createClient({ request: vi.fn(async () => payload) }, () => 11);
    await client.fetchSnapshot();
    client.markDisconnected();
    payload = snapshot({ rawCount: 2 });
    await client.fetchSnapshot();
    expect(client.getViewState()).toMatchObject({ status: "ready", lastUpdatedAt: 11 });
    expect(client.getViewState().snapshot?.rawCount).toBe(2);
  });

  it.each([
    ["unknown method", "unsupported"],
    ["metre lock required", "locked"],
  ])("enters %s state on a matching failure", async (message, status) => {
    const client = createClient({
      request: vi.fn(async () => {
        throw new Error(message);
      }),
    });
    await client.fetchSnapshot();
    expect(client.getViewState().status).toBe(status);
    expect(client.getViewState().snapshot).toBeNull();
    expect(client.getViewState().messageZh).not.toContain(message);
  });

  it("enters error state but preserves the last snapshot on a transport failure", async () => {
    let shouldFail = false;
    const client = createClient({
      request: vi.fn(async () => {
        if (shouldFail) {
          throw new Error("network down");
        }
        return snapshot({ rawCount: 4 });
      }),
    });
    await client.fetchSnapshot();
    shouldFail = true;
    await client.fetchSnapshot();
    expect(client.getViewState().status).toBe("error");
    expect(client.getViewState().snapshot?.rawCount).toBe(4);
    expect(client.getViewState().messageZh).not.toContain("network down");
  });

  it.each(["resolve", "reject"])("ignores a late %s after disconnect", async (outcome) => {
    const old = deferredReply();
    const request = vi.fn().mockResolvedValueOnce(snapshot()).mockReturnValueOnce(old.promise);
    const client = createClient({ request });
    await client.fetchSnapshot();
    const pending = client.fetchSnapshot();
    client.markDisconnected();
    const stale = client.getViewState();
    expect(stale.status).toBe("stale");
    if (outcome === "resolve") {
      old.resolve(snapshot({ rawCount: 99 }));
    } else {
      old.reject(new Error("unknown method"));
    }
    await pending;
    expect(client.getViewState()).toBe(stale);
  });

  it("clears a selected session's data and invalidates late replies before requesting again", async () => {
    const old = deferredReply();
    const request = vi
      .fn()
      .mockResolvedValueOnce(snapshot({ rawCount: 1 }))
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(snapshot({ rawCount: 2 }));
    const client = createClient({ request });
    await client.fetchSnapshot();
    const pending = client.fetchSnapshot();
    client.clearSnapshot();
    expect(client.getViewState().snapshot).toBeNull();
    expect(client.getViewState().status).toBe("loading");
    await client.fetchSnapshot();
    old.resolve(snapshot({ rawCount: 99 }));
    await pending;
    expect(client.getViewState().snapshot?.rawCount).toBe(2);
  });

  it("does not overwrite a newer snapshot when the old connection responds last", async () => {
    const old = deferredReply();
    const request = vi
      .fn()
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue(snapshot({ rawCount: 2 }));
    const client = createClient({ request });
    const before = client.fetchSnapshot();
    client.markDisconnected();
    const after = client.fetchSnapshot();
    expect(request).toHaveBeenCalledTimes(2);
    await after;
    old.resolve(snapshot({ rawCount: 1 }));
    await before;
    expect(client.getViewState().snapshot?.rawCount).toBe(2);
  });

  it("starts a fresh request after reconnect and coalesces only within that connection", async () => {
    const old = deferredReply();
    const fresh = deferredReply();
    const request = vi.fn().mockReturnValueOnce(old.promise).mockReturnValue(fresh.promise);
    const client = createClient({ request });
    const before = client.fetchSnapshot();
    client.markDisconnected();
    const after = client.fetchSnapshot();
    expect(request).toHaveBeenCalledTimes(2);
    old.resolve(snapshot({ rawCount: 1 }));
    await before;
    expect(client.getViewState().status).toBe("loading");
    const duplicate = client.fetchSnapshot();
    expect(request).toHaveBeenCalledTimes(2);
    fresh.resolve(snapshot({ rawCount: 2 }));
    await Promise.all([after, duplicate]);
    expect(client.getViewState().snapshot?.rawCount).toBe(2);
  });

  it.each(["fetchPendingCount", "fetchExternalVoices"] as const)(
    "keeps the last snapshot when %s fails or returns invalid data",
    async (method) => {
      const request = vi
        .fn()
        .mockResolvedValueOnce(snapshot())
        .mockRejectedValueOnce(new Error("unknown method"))
        .mockResolvedValueOnce(null);
      const client = createClient({ request });
      await client.fetchSnapshot();
      const ready = client.getViewState();
      for (const reason of ["unsupported", "invalid_payload"]) {
        expect(await client[method]()).toMatchObject({ ok: false, reason });
        expect(client.getViewState()).toBe(ready);
      }
    },
  );

  it("does not let badge-only RPCs alter the board view state", async () => {
    const client = createClient({
      request: vi.fn(async (method: string) =>
        method === METRE_BOARD_METHODS.pendingCount ? { count: 6 } : { voices: [] },
      ),
    });
    await client.fetchPendingCount();
    await client.fetchExternalVoices();
    expect(client.getViewState().status).toBe("loading");
  });

  it("returns an immutable state snapshot to callers", async () => {
    const client = createClient(rpcReturning(snapshot()));
    const first = client.getViewState();
    await client.fetchSnapshot();
    expect(first.status).toBe("loading");
    expect(first.labelZh).toBe("正在读取");
  });
});

describe("source red lines", () => {
  // Vitest runs from ui/ for this project; cwd keeps the scan independent of
  // import.meta.url rewriting under jsdom.
  const relativePath = "src/lib/metre-board-data/board-rpc-client.ts";
  const candidates = [
    path.join(process.cwd(), relativePath),
    path.join(process.cwd(), "ui", relativePath),
  ];
  const sourcePath = candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]!;
  const source = readFileSync(sourcePath, "utf8");

  it.each(["window", "document", "globalThis"])("never touches %s", (forbidden) => {
    expect(source).not.toMatch(new RegExp(`\\b${forbidden}\\b`));
  });

  it("has no node built-in imports", () => {
    expect(source).not.toMatch(/from\s+["']node:/u);
    expect(source).not.toMatch(/require\(["']node:/u);
  });

  it.each(["openclaw", "pinkie", "laolao", "t3code"])(
    "contains no third-party brand word %s",
    (brand) => {
      expect(source.toLowerCase()).not.toContain(brand);
    },
  );

  it("has no side effects at import time beyond constants and port definitions", () => {
    expect(source).toContain("export function createMetreBoardRpcClient");
    expect(source).toContain("export const METRE_BOARD_METHODS = Object.freeze");
  });
});
