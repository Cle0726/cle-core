/* @vitest-environment jsdom */

// K6 laolao-usage-cache.js migration: the 缓存命中 panel, the rebuild retry
// scheduler and the enginesSync registration of the K6-16 pure metrics.
import { render } from "lit";
import { describe, expect, it, vi } from "vitest";
import { usageCacheBridge } from "../chat/usage-cache-bridge.ts";
import "../chat/pinkie-engines.ts";
import {
  CACHE_REFRESH_FAST_ATTEMPTS,
  CACHE_REFRESH_FAST_MS,
  CACHE_REFRESH_SLOW_MS,
  cacheModelName,
  cacheNumbersLine,
  cacheRefreshDelay,
  createCacheRefreshScheduler,
  formatCacheRate,
  isUsageCachePending,
  renderCachePanel,
} from "./cache-panel.ts";

function mount(...args: Parameters<typeof renderCachePanel>) {
  const host = document.createElement("div");
  render(renderCachePanel(...args), host);
  return host;
}

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim();

describe("renderCachePanel", () => {
  it("draws one row per model with the injection copy and a hit bar", () => {
    const host = mount(
      [
        {
          provider: "openai",
          model: "gpt-5.5",
          totals: { input: 600, cacheRead: 300, cacheWrite: 100 },
        },
        { provider: "", model: "", totals: { input: 1000, cacheRead: 10, cacheWrite: 0 } },
      ],
      { metre: false },
    );
    expect(text(host.querySelector(".pk-cache__heading-title"))).toBe("缓存命中");
    expect(text(host.querySelector(".pk-cache__total"))).toBe("合计命中率 15.4%");
    expect(text(host.querySelector(".pk-cache > .pk-cache__note"))).toBe(
      "按有缓存记录的调用计算；极少数旧记录缺字段时，网关按 0 计入。",
    );
    const rows = host.querySelectorAll(".pk-cache__row");
    expect(rows).toHaveLength(2);
    expect(text(rows[0].querySelector(".pk-cache__model"))).toBe("openai / gpt-5.5");
    expect(text(rows[0].querySelector(".pk-cache__rate"))).toBe("30.0%");
    expect(text(rows[0].querySelector(".pk-cache__numbers"))).toBe(
      "总输入 1,000 · 缓存命中 300 · 缓存写入 100",
    );
    const bar = rows[0].querySelector(".pk-cache__bar");
    expect(bar?.getAttribute("role")).toBe("img");
    expect(bar?.getAttribute("aria-label")).toBe("缓存命中率 30.0%");
    expect(rows[0].querySelector<HTMLElement>(".pk-cache__fill")?.style.width).toBe("30%");
    expect(rows[0].querySelector(".pk-cache__note")).toBeNull();
    expect(text(rows[1].querySelector(".pk-cache__model"))).toBe("未知模型");
    expect(text(rows[1].querySelector(".pk-cache__note"))).toBe("这个模型几乎没命中缓存");
  });

  it("shows the empty state, hides the note in Metre and skips the bar without a rate", () => {
    const empty = mount([], { metre: false });
    expect(text(empty.querySelector(".pk-cache__empty"))).toBe("暂无缓存用量数据");
    expect(text(empty.querySelector(".pk-cache__total"))).toBe("合计命中率 —");
    const metre = mount([{ model: "m", totals: { input: 5 } }], { metre: true });
    expect(metre.querySelector(".pk-cache > .pk-cache__note")).toBeNull();
    expect(metre.querySelector(".pk-cache__bar")).toBeNull();
    expect(text(metre.querySelector(".pk-cache__numbers"))).toBe(
      "总输入 — · 缓存命中 — · 缓存写入 —",
    );
    expect(mount(null, { metre: false }).querySelector(".pk-cache__empty")).not.toBeNull();
  });

  it("formats like the injection", () => {
    expect(formatCacheRate(null)).toBe("—");
    expect(formatCacheRate(0.1234)).toBe("12.3%");
    expect(cacheModelName({ provider: "anthropic" })).toBe("anthropic");
    expect(cacheNumbersLine({ totalInput: 12345, cacheRead: 0, cacheWrite: null, rate: 0 })).toBe(
      "总输入 12,345 · 缓存命中 0 · 缓存写入 —",
    );
  });
});

describe("cache rebuild refresh", () => {
  it("treats refreshing, stale and partial as pending", () => {
    for (const status of ["refreshing", "stale", "partial"]) {
      expect(isUsageCachePending([null, { status }])).toBe(true);
    }
    expect(isUsageCachePending([{ status: "fresh" }, undefined])).toBe(false);
    expect(cacheRefreshDelay(0)).toBe(CACHE_REFRESH_FAST_MS);
    expect(cacheRefreshDelay(CACHE_REFRESH_FAST_ATTEMPTS)).toBe(CACHE_REFRESH_SLOW_MS);
  });

  function setup() {
    const state = { pending: true, active: true, loading: false };
    const timers: Array<{ fn: () => void; ms: number }> = [];
    const reload = vi.fn();
    const scheduler = createCacheRefreshScheduler({
      isPending: () => state.pending,
      isActive: () => state.active,
      isLoading: () => state.loading,
      reload,
      setTimeout: (fn, ms) => {
        const timer = { fn, ms };
        timers.push(timer);
        return timer as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeout: (handle) => {
        const index = timers.indexOf(handle as unknown as (typeof timers)[number]);
        if (index >= 0) {
          timers.splice(index, 1);
        }
      },
    });
    const fire = () => timers.shift()?.fn();
    return { state, timers, reload, scheduler, fire };
  }

  it("reloads every 5 s, then every 30 s after 12 tries, one timer at a time", () => {
    const t = setup();
    t.scheduler.check();
    t.scheduler.check();
    expect(t.timers).toHaveLength(1);
    for (let i = 0; i < CACHE_REFRESH_FAST_ATTEMPTS; i += 1) {
      expect(t.timers[0].ms).toBe(CACHE_REFRESH_FAST_MS);
      t.fire();
      t.scheduler.check();
    }
    expect(t.reload).toHaveBeenCalledTimes(CACHE_REFRESH_FAST_ATTEMPTS);
    expect(t.timers[0].ms).toBe(CACHE_REFRESH_SLOW_MS);
  });

  it("skips a reload while loading and stops and resets once fresh or unmounted", () => {
    const t = setup();
    t.scheduler.check();
    t.state.loading = true;
    t.fire();
    expect(t.reload).not.toHaveBeenCalled();
    t.state.loading = false;
    t.scheduler.check();
    t.fire();
    expect(t.scheduler.attempts()).toBe(1);
    t.scheduler.check();
    t.state.pending = false;
    t.scheduler.check();
    expect(t.timers).toHaveLength(0);
    expect(t.scheduler.attempts()).toBe(0);
    t.state.pending = true;
    t.state.active = false;
    t.scheduler.check();
    expect(t.timers).toHaveLength(0);
  });
});

describe("usage-cache bridge", () => {
  it("resolves to the native cache-rate metrics without the injection", () => {
    expect(usageCacheBridge.cacheMetrics({ input: 1, cacheRead: 3, cacheWrite: 0 }).rate).toBe(
      0.75,
    );
    expect(
      usageCacheBridge.aggregateCacheMetrics([
        { totals: { input: 1, cacheRead: 1, cacheWrite: 0 } },
        { totals: { input: 2, cacheRead: 0, cacheWrite: 0 } },
      ]).rate,
    ).toBeCloseTo(0.25);
  });
});
