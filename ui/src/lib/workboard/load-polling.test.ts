// Control UI tests cover workboard load, refresh and polling flows against a fake gateway client.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  configureWorkboardPolling,
  getWorkboardState,
  loadWorkboard,
  refreshWorkboard,
  stopWorkboardPolling,
} from "./index.ts";

type Client = Parameters<typeof loadWorkboard>[0]["client"];

function rawCard(id: string, over: Record<string, unknown> = {}) {
  return { id, title: `T-${id}`, status: "todo", position: 0, ...over };
}

function fakeClient(
  handlers: Record<string, (params: unknown) => unknown> = {},
  cards: unknown[] = [rawCard("c1")],
) {
  const request = vi.fn(async (method: string, params?: unknown) => {
    const handler = handlers[method];
    if (handler) {
      return handler(params);
    }
    if (method === "workboard.cards.list") {
      return { cards };
    }
    if (method === "tasks.list") {
      return { tasks: [] };
    }
    return {};
  });
  return { client: { request } as unknown as Client, request };
}

describe("loadWorkboard", () => {
  it("returns false without a client", async () => {
    const host = {};
    expect(await loadWorkboard({ host, client: null })).toBe(false);
    expect(getWorkboardState(host).loaded).toBe(false);
  });

  it("loads cards and marks state ready", async () => {
    const host = {};
    const state = getWorkboardState(host);
    const { client, request } = fakeClient();
    const requestUpdate = vi.fn();
    expect(await loadWorkboard({ host, client, requestUpdate })).toBe(true);
    expect(request.mock.calls.map((call) => call[0])).toContain("workboard.cards.list");
    expect(state.cards.map((c) => c.id)).toEqual(["c1"]);
    expect(state.loaded).toBe(true);
    expect(state.loading).toBe(false);
    expect(state.mutationReadiness).toBe("ready");
    expect(requestUpdate).toHaveBeenCalled();
  });

  it("skips a repeat load unless forced", async () => {
    const host = {};
    const { client, request } = fakeClient();
    await loadWorkboard({ host, client });
    const calls = request.mock.calls.length;
    expect(await loadWorkboard({ host, client })).toBe(false);
    expect(request.mock.calls.length).toBe(calls);
    expect(await loadWorkboard({ host, client, force: true })).toBe(true);
    expect(request.mock.calls.length).toBeGreaterThan(calls);
  });

  it("refreshes diagnostics first and tolerates its failure", async () => {
    const host = {};
    const state = getWorkboardState(host);
    const { client, request } = fakeClient({
      "workboard.cards.diagnostics.refresh": () => {
        throw new Error("diag down");
      },
    });
    expect(await loadWorkboard({ host, client, refreshDiagnostics: true })).toBe(true);
    expect(request.mock.calls[0]?.[0]).toBe("workboard.cards.diagnostics.refresh");
    expect(state.lastRefreshError).toBe("diag down");
    expect(state.cards).toHaveLength(1);
  });

  it("surfaces a list failure as state.error", async () => {
    const host = {};
    const state = getWorkboardState(host);
    const { client } = fakeClient({
      "workboard.cards.list": () => {
        throw new Error("list failed");
      },
    });
    expect(await loadWorkboard({ host, client })).toBe(false);
    expect(state.error).toBe("list failed");
    expect(state.loaded).toBe(false);
    expect(state.loading).toBe(false);
  });

  it("keeps state.error untouched when preserveError is set", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.error = "old";
    const { client } = fakeClient({
      "workboard.cards.list": () => {
        throw new Error("poll failed");
      },
    });
    await loadWorkboard({ host, client, preserveError: true, force: true });
    expect(state.error).toBe("old");
    expect(state.lastRefreshError).toBe("poll failed");
  });

  it("drops invalid cards and falls back to all statuses", async () => {
    const host = {};
    const state = getWorkboardState(host);
    const { client } = fakeClient({}, [rawCard("ok"), { id: "", title: "x" }, "junk"]);
    await loadWorkboard({ host, client });
    expect(state.cards.map((c) => c.id)).toEqual(["ok"]);
    expect(state.statuses.length).toBeGreaterThan(0);
  });

  it("does not load while a write is in flight", async () => {
    const host = {};
    getWorkboardState(host).busyCardIds.add("c1");
    const { client, request } = fakeClient();
    expect(await loadWorkboard({ host, client, force: true })).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it("marks a stale edit draft when loading during an edit", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.editingCardId = "c1";
    const { client } = fakeClient();
    await loadWorkboard({ host, client });
    expect(state.mutationReadiness).toBe("stale_edit_draft");
  });

  it("does not start a second load while one is in flight", async () => {
    const host = {};
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { client, request } = fakeClient({
      "workboard.cards.list": async () => {
        await gate;
        return { cards: [rawCard("c1")] };
      },
    });
    const first = loadWorkboard({ host, client });
    const second = loadWorkboard({ host, client });
    release();
    expect(await first).toBe(true);
    // loadAttempted is already set, so a non-forced caller bails out immediately.
    expect(await second).toBe(false);
    const listCalls = request.mock.calls.filter((call) => call[0] === "workboard.cards.list");
    expect(listCalls).toHaveLength(1);
  });
});

describe("refreshWorkboard", () => {
  it("reports a missing client for manual refreshes", async () => {
    const host = {};
    const state = getWorkboardState(host);
    await refreshWorkboard({ host, client: null, source: "manual" as never });
    expect(state.lastRefreshError).toBe("Gateway client unavailable");
  });

  it("records the refresh time and source on success", async () => {
    const host = {};
    const state = getWorkboardState(host);
    const { client } = fakeClient();
    await refreshWorkboard({ host, client, source: "manual" as never });
    expect(state.lastRefreshSource).toBe("manual");
    expect(state.lastRefreshAt).toBeGreaterThan(0);
    expect(state.lastRefreshError).toBeNull();
  });

  it("mirrors a load error into lastRefreshError for non-poll sources", async () => {
    const host = {};
    const state = getWorkboardState(host);
    const { client } = fakeClient({
      "workboard.cards.list": () => {
        throw new Error("nope");
      },
    });
    await refreshWorkboard({ host, client, source: "manual" as never });
    expect(state.lastRefreshError).toBe("nope");
  });

  it("skips stale poll generations and active writes", async () => {
    const host = {};
    const state = getWorkboardState(host);
    const { client, request } = fakeClient();
    await refreshWorkboard({ host, client, source: "poll", pollGeneration: -1 });
    expect(request).not.toHaveBeenCalled();
    state.busyCardIds.add("c1");
    await refreshWorkboard({ host, client, source: "manual" as never });
    expect(request).not.toHaveBeenCalled();
  });
});

describe("workboard polling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function listCalls(request: ReturnType<typeof fakeClient>["request"]) {
    return request.mock.calls.filter((call) => call[0] === "workboard.cards.list").length;
  }

  it("does nothing when disabled or interval is zero", async () => {
    const host = {};
    const { client, request } = fakeClient();
    configureWorkboardPolling({ host, client, enabled: true });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(request).not.toHaveBeenCalled();
    getWorkboardState(host).autoRefreshIntervalMs = 5000 as never;
    configureWorkboardPolling({ host, client, enabled: false });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(request).not.toHaveBeenCalled();
  });

  it("polls on the configured interval until stopped", async () => {
    const host = {};
    getWorkboardState(host).autoRefreshIntervalMs = 5000 as never;
    const { client, request } = fakeClient();
    configureWorkboardPolling({ host, client, enabled: true });
    await vi.advanceTimersByTimeAsync(4900);
    expect(listCalls(request)).toBe(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(listCalls(request)).toBe(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(listCalls(request)).toBe(2);
    stopWorkboardPolling(host);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(listCalls(request)).toBe(2);
  });

  it("defers polls while the draft is open", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.autoRefreshIntervalMs = 5000 as never;
    state.draftOpen = true;
    const { client, request } = fakeClient();
    configureWorkboardPolling({ host, client, enabled: true });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(listCalls(request)).toBe(0);
    state.draftOpen = false;
    await vi.advanceTimersByTimeAsync(5000);
    expect(listCalls(request)).toBe(1);
    stopWorkboardPolling(host);
  });

  it("defers polls while a card is dragged", async () => {
    const host = {};
    const state = getWorkboardState(host);
    state.autoRefreshIntervalMs = 5000 as never;
    state.draggedCardId = "c1";
    const { client, request } = fakeClient();
    configureWorkboardPolling({ host, client, enabled: true });
    await vi.advanceTimersByTimeAsync(11_000);
    expect(listCalls(request)).toBe(0);
    state.draggedCardId = null;
    await vi.advanceTimersByTimeAsync(5000);
    expect(listCalls(request)).toBe(1);
    stopWorkboardPolling(host);
  });

  it("skips polls while the document is hidden", async () => {
    const host = {};
    getWorkboardState(host).autoRefreshIntervalMs = 5000 as never;
    const { client, request } = fakeClient();
    vi.stubGlobal("document", { visibilityState: "hidden" });
    try {
      configureWorkboardPolling({ host, client, enabled: true });
      await vi.advanceTimersByTimeAsync(12_000);
      expect(listCalls(request)).toBe(0);
    } finally {
      stopWorkboardPolling(host);
      vi.unstubAllGlobals();
    }
  });

  it("stopWorkboardPolling clears an in-progress poll flag", () => {
    const host = {};
    const state = getWorkboardState(host);
    state.pollRefreshInProgress = true;
    state.loading = true;
    stopWorkboardPolling(host);
    expect(state.pollRefreshInProgress).toBe(false);
    expect(state.loading).toBe(false);
    expect(state.loadAttempted).toBe(false);
  });
});
