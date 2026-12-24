// Control UI tests cover the top-bar cumulative usage capsule.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createUsageCapsule,
  fmtCost,
  fmtTok,
  mergeStat,
  num,
  pick,
  summarize,
  type UsageCapsuleDeps,
  type UsageCapsuleHandle,
} from "./usage-capsule.ts";

describe("fmtTok", () => {
  it("renders an em dash for null, undefined, and NaN", () => {
    expect(fmtTok(null)).toBe("—");
    expect(fmtTok(undefined)).toBe("—");
    expect(fmtTok(Number.NaN)).toBe("—");
  });

  it("renders small integers as-is, rounded", () => {
    expect(fmtTok(0)).toBe("0");
    expect(fmtTok(42.6)).toBe("43");
    expect(fmtTok(999)).toBe("999");
  });

  it("switches to K at 1000 and drops a trailing .0", () => {
    expect(fmtTok(1000)).toBe("1K");
    expect(fmtTok(1500)).toBe("1.5K");
    expect(fmtTok(999999)).toBe("1000K");
  });

  it("switches to M at 1e6", () => {
    expect(fmtTok(1e6)).toBe("1M");
    expect(fmtTok(2.34e6)).toBe("2.3M");
  });

  it("switches to B at 1e9", () => {
    expect(fmtTok(1e9)).toBe("1B");
    expect(fmtTok(1.25e9)).toBe("1.3B");
  });
});

describe("fmtCost", () => {
  it("uses 4 decimals under a cent", () => {
    expect(fmtCost(0)).toBe("$0.0000");
    expect(fmtCost(0.0049)).toBe("$0.0049");
  });

  it("uses 2 decimals at or above a cent", () => {
    expect(fmtCost(0.01)).toBe("$0.01");
    expect(fmtCost(12.3)).toBe("$12.30");
  });
});

describe("num", () => {
  it("passes through finite numbers", () => {
    expect(num(5)).toBe(5);
    expect(num(0)).toBe(0);
    expect(num(-3.5)).toBe(-3.5);
  });

  it("coerces null, undefined, NaN, Infinity and non-numbers to 0", () => {
    expect(num(null)).toBe(0);
    expect(num(undefined)).toBe(0);
    expect(num(Number.NaN)).toBe(0);
    expect(num(Number.POSITIVE_INFINITY)).toBe(0);
    expect(num("5")).toBe(0);
    expect(num({})).toBe(0);
  });
});

describe("pick", () => {
  it("returns the first finite-number key in order", () => {
    expect(pick({ a: Number.NaN, b: 7, c: 9 }, ["a", "b", "c"])).toBe(7);
  });

  it("returns null when no key is a finite number", () => {
    expect(pick({ a: "x", b: null }, ["a", "b", "c"])).toBeNull();
  });

  it("returns null for an empty key list", () => {
    expect(pick({ a: 1 }, [])).toBeNull();
  });
});

describe("mergeStat", () => {
  it("adds extra onto a finite base", () => {
    expect(mergeStat(10, 5)).toBe(15);
  });

  it("treats a null extra as 0 when base is finite", () => {
    expect(mergeStat(10, null)).toBe(10);
  });

  it("falls back to extra alone when base is null", () => {
    expect(mergeStat(null, 5)).toBe(5);
  });

  it("returns null when both are null", () => {
    expect(mergeStat(null, null)).toBeNull();
  });
});

describe("summarize", () => {
  it("sums input/output across sessions and marks hasCache only when a cache key is present", () => {
    const result = summarize({
      sessions: [
        { input: 10, output: 20 },
        { inputTokens: 5, outputTokens: 7, cacheReadTokens: 3 },
      ],
    });
    expect(result).toEqual({ input: 15, output: 27, cacheRead: 3, hasCache: true });
  });

  it("accepts an items array and returns an all-zero, hasCache:false summary for an empty payload", () => {
    expect(summarize({ items: [] })).toEqual({
      input: 0,
      output: 0,
      cacheRead: 0,
      hasCache: false,
    });
    expect(summarize(null)).toEqual({ input: 0, output: 0, cacheRead: 0, hasCache: false });
  });
});

describe("createUsageCapsule", () => {
  function makeDeps(responses: Record<string, Record<string, unknown> | null>): {
    deps: UsageCapsuleDeps;
    doc: Document;
    header: HTMLDivElement;
    fetchCalls: string[];
    disconnectSpy: ReturnType<typeof vi.fn>;
    observeResizeSpy: ReturnType<typeof vi.fn>;
  } {
    const doc = document.implementation.createHTMLDocument("usage-capsule-test");
    const header = doc.createElement("div");
    header.className = "chat-pane__header";
    doc.body.appendChild(header);
    const fetchCalls: string[] = [];
    const disconnectSpy = vi.fn();
    const fetchImpl = vi.fn(async (path: string) => {
      fetchCalls.push(path);
      const body = responses[path];
      if (body == null) {
        return { ok: false, json: async () => ({}) } as unknown as Response;
      }
      return { ok: true, json: async () => body } as unknown as Response;
    });
    const observeResizeSpy = vi.fn(() => ({ disconnect: disconnectSpy }));
    const deps: UsageCapsuleDeps = { doc, fetch: fetchImpl, observeResize: observeResizeSpy };
    return { deps, doc, header, fetchCalls, disconnectSpy, observeResizeSpy };
  }

  let handle: UsageCapsuleHandle | null = null;

  beforeEach(() => {
    handle = null;
  });

  afterEach(() => {
    handle?.dispose();
  });

  it("mounts a .laolao-usage node with the chip set in order", () => {
    const { deps, header } = makeDeps({});
    handle = createUsageCapsule(deps);
    handle.mount(header);

    const wrap = header.querySelector(".laolao-usage");
    expect(wrap).not.toBeNull();
    const chips = wrap!.querySelectorAll(".laolao-usage__chip");
    expect(chips.length).toBe(5);
    expect(Array.from(chips).map((el) => (el as HTMLElement).dataset.usageKey)).toEqual([
      "input",
      "output",
      "cacheRead",
      "runtime",
      "cost",
    ]);
    expect(
      Array.from(chips).every((el) => !(el as HTMLElement).hasAttribute("data-fit-hidden")),
    ).toBe(true);
    const first = chips[0] as HTMLElement;
    expect(first.querySelector(".laolao-usage__label")).not.toBeNull();
    expect(first.querySelector(".laolao-usage__value")).not.toBeNull();
    expect(first.childNodes[1]?.nodeValue).toBe("\u00a0");
    expect(chips[3].className).toContain("laolao-usage__chip--runtime");
    expect(chips[4].className).toContain("laolao-usage__chip--cost");
  });

  it("wires the injected resize observer to the chat-pane__header ancestor on mount", () => {
    const { deps, header, observeResizeSpy } = makeDeps({});
    handle = createUsageCapsule(deps);
    handle.mount(header);

    expect(observeResizeSpy).toHaveBeenCalledTimes(1);
    expect(observeResizeSpy.mock.calls[0]?.[0]).toBe(header);
  });

  it("mount is a no-op once already mounted", () => {
    const { deps, header } = makeDeps({});
    handle = createUsageCapsule(deps);
    handle.mount(header);
    const other = deps.doc.createElement("div");
    handle.mount(other);

    expect(header.querySelectorAll(".laolao-usage").length).toBe(1);
    expect(other.querySelectorAll(".laolao-usage").length).toBe(0);
  });

  it("reattaches one live capsule to the new connected preferred header", async () => {
    const { deps, doc, header, disconnectSpy, observeResizeSpy } = makeDeps({
      "/laolao-stats.json": { scope: "lifetime", input: 1200, output: 3400 },
    });
    handle = createUsageCapsule(deps);
    handle.mount(header);
    await handle.refresh();
    const wrap = header.querySelector(".laolao-usage")!;
    const preferred = doc.createElement("div");
    preferred.className = "dashboard-header";
    doc.body.appendChild(preferred);

    handle.mount(preferred);
    expect(header.isConnected).toBe(true);
    expect(header.querySelector(".laolao-usage")).toBeNull();
    expect(preferred.querySelector(".laolao-usage")).toBe(wrap);
    expect(wrap.querySelector(".laolao-usage__value")?.textContent).toBe("1.2K");
    expect(doc.querySelectorAll(".laolao-usage")).toHaveLength(1);
    expect(observeResizeSpy.mock.calls.map(([element]) => element)).toEqual([header, preferred]);
    expect(disconnectSpy).toHaveBeenCalledTimes(1);

    handle.mount(preferred);
    expect(observeResizeSpy).toHaveBeenCalledTimes(2);
  });

  it.each([0, 7])("uses the legacy request count tooltip for %i requests", async (requests) => {
    const { deps, header } = makeDeps({
      "/laolao-stats.json": { scope: "lifetime", input: 10, requests, successRate: 80 },
    });
    handle = createUsageCapsule(deps);
    handle.mount(header);
    await handle.refresh();
    const title = header.querySelector<HTMLElement>(".laolao-usage")?.title;
    expect(handle.view?.requests).toBe(requests || null);
    if (requests) {
      expect(title).toContain("请求 7 次 · 成功率 80%");
    } else {
      expect(title).not.toContain("请求");
      expect(title).not.toContain("成功率");
    }
  });

  it("dispose detaches the capsule and disconnects the resize observer", () => {
    const { deps, header, disconnectSpy } = makeDeps({});
    handle = createUsageCapsule(deps);
    handle.mount(header);
    handle.dispose();

    expect(header.querySelector(".laolao-usage")).toBeNull();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });

  it("refresh() after dispose() is a no-op and issues no further requests", async () => {
    const { deps, header, fetchCalls } = makeDeps({});
    handle = createUsageCapsule(deps);
    handle.mount(header);
    handle.dispose();
    await handle.refresh();

    expect(fetchCalls).toEqual([]);
  });

  it.each([{ scope: "lifetime", input: 10 }, null])(
    "stops after disposal during the initial read (%j)",
    async (stats) => {
      const { deps, header, fetchCalls } = makeDeps({ "/laolao-stats.json": stats });
      handle = createUsageCapsule(deps);
      handle.mount(header);
      const read = handle.refresh();
      handle.dispose();
      await read;
      expect(fetchCalls).toEqual(["/laolao-stats.json"]);
      expect(handle.view).toBeNull();
      expect(handle.link.online).toBe(false);
    },
  );

  it("ignores the fallback result when disposed during the session read", async () => {
    const { deps, header } = makeDeps({});
    deps.sidebar = {
      gwRequest: vi.fn(async (method: string) => {
        if (method === "sessions.list") {
          handle!.dispose();
        }
        return { items: [] };
      }),
    };
    handle = createUsageCapsule(deps);
    handle.mount(header);
    await handle.refresh();
    expect(handle.chips).toBeNull();
    expect(handle.view).toBeNull();
    expect(handle.link.online).toBe(false);
  });

  it("requests /laolao-stats.json on a non-party page", async () => {
    const { deps, header, fetchCalls } = makeDeps({
      "/laolao-stats.json": { scope: "lifetime", input: 10, output: 20, cacheRead: 5, cost: 0.5 },
    });
    handle = createUsageCapsule(deps);
    handle.mount(header);
    await handle.refresh();

    expect(fetchCalls).toContain("/laolao-stats.json");
    expect(fetchCalls).not.toContain("/api/usage");
  });

  it("requests /api/usage instead when #party-usage is present", async () => {
    const { deps, doc, header, fetchCalls } = makeDeps({
      "/api/usage": { scope: "lifetime", input: 1, output: 2, cacheRead: 0, cost: 0.01 },
    });
    const partyMarker = doc.createElement("div");
    partyMarker.id = "party-usage";
    doc.body.appendChild(partyMarker);
    handle = createUsageCapsule(deps);
    handle.mount(header);
    await handle.refresh();

    expect(fetchCalls).toContain("/api/usage");
    expect(fetchCalls).not.toContain("/laolao-stats.json");
  });

  it("falls back to /laolao-quota.json when the stats payload has no lifetime/daily scope", async () => {
    const { deps, header, fetchCalls } = makeDeps({
      "/laolao-stats.json": null,
      "/laolao-quota.json": { value: "100万", note: "" },
    });
    handle = createUsageCapsule(deps);
    handle.mount(header);
    await handle.refresh();

    expect(fetchCalls).toContain("/laolao-quota.json");
  });

  it("calls gwRequest for sessions.list with no timeout argument, matching the source", async () => {
    const { deps, header } = makeDeps({
      "/laolao-stats.json": null,
      "/laolao-quota.json": { value: "100万", note: "" },
    });
    const gwRequest = vi.fn(
      async (_method: string, _params: Record<string, unknown>, _timeoutMs?: number) => ({
        items: [],
      }),
    );
    deps.sidebar = { gwRequest };
    handle = createUsageCapsule(deps);
    handle.mount(header);
    await handle.refresh();

    const sessionsCall = gwRequest.mock.calls.find((call) => call[0] === "sessions.list");
    expect(sessionsCall).toBeDefined();
    // The source passes only (method, params) here — no timeout.
    expect(sessionsCall).toHaveLength(2);
    expect(sessionsCall?.[1]).toEqual({ limit: 1000 });
  });

  it("renders fmtTok-formatted values and the em dash for a null cacheRead", async () => {
    const { deps, header } = makeDeps({
      "/laolao-stats.json": { scope: "lifetime", input: 1500, output: 2000000, cost: 1.2 },
    });
    handle = createUsageCapsule(deps);
    handle.mount(header);
    await handle.refresh();

    const wrap = header.querySelector(".laolao-usage")!;
    const valueOf = (key: string): string | null =>
      wrap.querySelector(`[data-usage-key="${key}"] .laolao-usage__value`)?.textContent ?? null;
    expect(valueOf("input")).toBe("1.5K");
    expect(valueOf("output")).toBe("2M");
    expect(valueOf("cacheRead")).toBe("—");
    expect(valueOf("cost")).toBe("$1.20");
  });

  it("toggles laolao-usage__chip--na on the cacheRead and cost chips when their value is null", async () => {
    const { deps, header } = makeDeps({
      "/laolao-stats.json": { scope: "lifetime", input: 1, output: 1 },
    });
    handle = createUsageCapsule(deps);
    handle.mount(header);
    await handle.refresh();

    const wrap = header.querySelector(".laolao-usage")!;
    const cacheReadChip = wrap.querySelector('[data-usage-key="cacheRead"]');
    const costChip = wrap.querySelector('[data-usage-key="cost"]');
    expect(cacheReadChip?.className).toContain("laolao-usage__chip--na");
    expect(costChip?.className).toContain("laolao-usage__chip--na");
  });

  it("toggles laolao-usage--live when a live job node is present in the document", async () => {
    const { deps, doc, header } = makeDeps({
      "/laolao-stats.json": { scope: "lifetime", input: 1, output: 1 },
    });
    const jobs = doc.createElement("div");
    jobs.id = "jobs";
    const job = doc.createElement("div");
    job.className = "job";
    jobs.appendChild(job);
    doc.body.appendChild(jobs);
    handle = createUsageCapsule(deps);
    handle.mount(header);
    await handle.refresh();

    const wrap = header.querySelector(".laolao-usage")!;
    expect(wrap.className).toContain("laolao-usage--live");
  });

  it("skips fit observation entirely when deps.observeResize is omitted", () => {
    const { doc, header } = makeDeps({});
    const deps: UsageCapsuleDeps = { doc, fetch: vi.fn() as unknown as UsageCapsuleDeps["fetch"] };
    handle = createUsageCapsule(deps);
    expect(() => handle!.mount(header)).not.toThrow();
    expect(() => handle!.dispose()).not.toThrow();
  });
});
