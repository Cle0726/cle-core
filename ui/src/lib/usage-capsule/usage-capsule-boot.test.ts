/* @vitest-environment jsdom */

// K6 usage-stats boot: DOM side of the top-bar cumulative usage capsule.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installUsageStats, startUsageStats, type UsageStatsRoot } from "./usage-capsule-boot.ts";

const INIT_FLAG = "__cleKkUsageStatsInitialized";
const USAGE_GLOBAL = "__laolaoUsage";
const SIDEBAR_GLOBAL = "__laolaoSidebar";

const STATS = { scope: "lifetime", input: 1200, output: 3400, cacheRead: 800, cacheWrite: 0 };

type Handle = {
  stop: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
};

let boot: ReturnType<typeof installUsageStats> = null;

function makeHandle(): Handle {
  return { stop: vi.fn(), dispose: vi.fn(), disconnect: vi.fn() };
}

function released(handle: Handle): boolean {
  return (
    handle.stop.mock.calls.length +
      handle.dispose.mock.calls.length +
      handle.disconnect.mock.calls.length >
    0
  );
}

function makeRoot(withSidebar = true) {
  const polls: Array<{ fn: () => void; ms: number; handle: Handle }> = [];
  const observers: Array<{
    cb: MutationCallback;
    handle: Handle & { watch: ReturnType<typeof vi.fn> };
  }> = [];
  const events = new EventTarget();
  const fetchMock = vi.fn(async (path: string) => {
    const body = path === "/laolao-stats.json" ? STATS : null;
    return {
      ok: body !== null,
      status: body ? 200 : 404,
      json: async () => body,
      text: async () => JSON.stringify(body),
    };
  });
  const sidebar = {
    gwRequest: vi.fn(async (method: string) =>
      method === "pinkie.usage.get" ? { input: 1500, output: 3400 } : null,
    ),
  };
  vi.stubGlobal("fetch", fetchMock);
  const root: Record<string, unknown> = {
    document,
    fetch: fetchMock,
    setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
    clearTimeout: (id?: ReturnType<typeof setTimeout>) => clearTimeout(id),
    setInterval: (fn: () => void, ms?: number) => setInterval(fn, ms),
    clearInterval: (id?: ReturnType<typeof setInterval>) => clearInterval(id),
    addEventListener: vi.fn(events.addEventListener.bind(events)),
    removeEventListener: vi.fn(events.removeEventListener.bind(events)),
    dispatchEvent: events.dispatchEvent.bind(events),
    Pinkie: {
      domWatch: {
        poll: vi.fn((fn: () => void, ms: number) => {
          const handle = makeHandle();
          polls.push({ fn, ms, handle });
          return handle;
        }),
        createObserver: vi.fn((cb: MutationCallback) => {
          const handle = { ...makeHandle(), watch: vi.fn() };
          observers.push({ cb, handle });
          return handle;
        }),
      },
    },
  };
  if (withSidebar) {
    root[SIDEBAR_GLOBAL] = sidebar;
  }
  return { root, polls, observers, events, fetchMock, sidebar };
}

function addHeader(): HTMLElement {
  const header = document.createElement("div");
  header.className = "chat-pane__header";
  document.body.append(header);
  return header;
}

async function flush(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  boot?.dispose();
  boot = null;
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "visibilityState");
  document.body.innerHTML = "";
});

describe("installUsageStats", () => {
  it("returns null when root.document is missing", () => {
    expect(installUsageStats({} as UsageStatsRoot)).toBeNull();
    expect(startUsageStats).toBeTypeOf("function");
  });

  it("stays inert when legacy already initialized and drops duplicate capsules", () => {
    const { root } = makeRoot();
    root[INIT_FLAG] = true;
    const header = addHeader();
    header.innerHTML = `<div class="laolao-usage" id="first"></div><div class="laolao-usage"></div>`;
    document.body.insertAdjacentHTML("beforeend", `<div class="laolao-usage"></div>`);
    boot = installUsageStats(root as unknown as UsageStatsRoot);
    expect(boot).toBeNull();
    const left = document.querySelectorAll(".laolao-usage");
    expect(left).toHaveLength(1);
    expect(left[0]?.id).toBe("first");
    expect(root[USAGE_GLOBAL]).toBeUndefined();
  });

  it("flags init synchronously, publishes the usage global and refuses to double-install", () => {
    const { root } = makeRoot();
    addHeader();
    boot = installUsageStats(root as unknown as UsageStatsRoot);
    expect(boot).not.toBeNull();
    expect(root[INIT_FLAG]).toBe(true);
    const api = root[USAGE_GLOBAL] as Record<string, unknown>;
    expect(api.refresh).toBeTypeOf("function");
    expect(api.render).toBeTypeOf("function");
    for (const key of ["view", "chips", "link"]) {
      expect(api).toHaveProperty(key);
    }
    expect(installUsageStats(root as unknown as UsageStatsRoot)).toBeNull();
    expect(root[USAGE_GLOBAL]).toBe(api);
  });

  it("retries every 500ms until the sidebar appears, then mounts and fills chips", async () => {
    const { root, fetchMock, sidebar } = makeRoot(false);
    const header = addHeader();
    boot = installUsageStats(root as unknown as UsageStatsRoot);
    await flush(500);
    expect(header.querySelector(".laolao-usage")).toBeNull();
    root[SIDEBAR_GLOBAL] = sidebar;
    await flush(500);
    expect(header.querySelector(".laolao-usage")).not.toBeNull();
    expect(sidebar.gwRequest).toHaveBeenCalledWith(
      "pinkie.usage.get",
      expect.anything(),
      expect.anything(),
    );
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toContain("/laolao-stats.json");
    const values = [...header.querySelectorAll(".laolao-usage__value")].map((el) => el.textContent);
    expect(values).toEqual(expect.arrayContaining(["1.5K", "3.4K"]));
  });

  it("registers domWatch polls and an observer, and remounts after a header re-render", async () => {
    const { root, polls, observers } = makeRoot();
    addHeader();
    boot = installUsageStats(root as unknown as UsageStatsRoot);
    await flush(500);
    expect(polls.map((p) => p.ms)).toEqual(expect.arrayContaining([15000, 1000]));
    expect(observers.length).toBeGreaterThan(0);
    document.querySelector(".chat-pane__header")?.remove();
    const fresh = addHeader();
    for (const { cb } of observers) {
      cb([], {} as MutationObserver);
    }
    for (const { fn } of polls) {
      fn();
    }
    await flush();
    expect(fresh.querySelector(".laolao-usage")).not.toBeNull();
    expect(document.querySelectorAll(".laolao-usage")).toHaveLength(1);
  });

  it("moves to a newly preferred dashboard header while the chat header remains live", async () => {
    const { root, observers } = makeRoot();
    const header = addHeader();
    boot = installUsageStats(root as unknown as UsageStatsRoot);
    await flush(500);
    const wrap = header.querySelector(".laolao-usage");
    expect(wrap).not.toBeNull();
    const preferred = document.createElement("div");
    preferred.className = "dashboard-header";
    document.body.append(preferred);
    for (const { cb } of observers) {
      cb(
        [
          {
            type: "childList",
            target: document.body,
            addedNodes: [preferred],
            removedNodes: [],
          } as unknown as MutationRecord,
        ],
        {} as MutationObserver,
      );
    }
    await flush(50);
    expect(header.isConnected).toBe(true);
    expect(header.querySelector(".laolao-usage")).toBeNull();
    expect(preferred.querySelector(".laolao-usage")).toBe(wrap);
    expect(wrap?.querySelector(".laolao-usage__value")?.textContent).toBe("1.5K");
    expect(document.querySelectorAll(".laolao-usage")).toHaveLength(1);
  });

  it("only schedules a render frame for class flips on .chat-send-btn or #jobs .job", async () => {
    const { root, observers } = makeRoot();
    const frames: FrameRequestCallback[] = [];
    const raf = vi.fn((cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    });
    root.requestAnimationFrame = raf;
    root.cancelAnimationFrame = vi.fn();
    addHeader();
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div class="unrelated"></div><button class="chat-send-btn"></button><div id="jobs"><div class="job"></div></div>`,
    );
    boot = installUsageStats(root as unknown as UsageStatsRoot);
    await flush(500);
    expect(observers.length).toBeGreaterThan(0);
    const classFlip = (selector: string) =>
      ({
        type: "attributes",
        attributeName: "class",
        target: document.querySelector(selector),
        addedNodes: [],
        removedNodes: [],
      }) as unknown as MutationRecord;
    const notify = (selector: string) => {
      for (const { cb } of observers) {
        cb([classFlip(selector)], {} as MutationObserver);
      }
    };
    const runFrames = () => {
      for (const cb of frames.splice(0)) {
        cb(0);
      }
    };

    const before = raf.mock.calls.length;
    notify(".unrelated");
    notify("html");
    await flush(20);
    expect(raf.mock.calls.length).toBe(before);

    notify(".chat-send-btn");
    expect(raf.mock.calls.length).toBe(before + 1);
    runFrames();

    notify("#jobs .job");
    expect(raf.mock.calls.length).toBe(before + 2);
    runFrames();
  });

  it("refreshes on visibilitychange and on debounced laolao:sessions-changed", async () => {
    const { root, events, fetchMock } = makeRoot();
    addHeader();
    boot = installUsageStats(root as unknown as UsageStatsRoot);
    await flush(500);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    const beforeVisible = fetchMock.mock.calls.length;
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(beforeVisible);
    const beforeSessions = fetchMock.mock.calls.length;
    events.dispatchEvent(new Event("laolao:sessions-changed"));
    events.dispatchEvent(new Event("laolao:sessions-changed"));
    await flush(499);
    expect(fetchMock.mock.calls.length).toBe(beforeSessions);
    await flush(1);
    expect(fetchMock.mock.calls.length).toBe(beforeSessions + 1);
  });

  it("dispose() tears down listeners, timers, domWatch handles, DOM and globals", async () => {
    const { root, polls, observers, events, fetchMock } = makeRoot();
    addHeader();
    const removeDocListener = vi.spyOn(document, "removeEventListener");
    boot = installUsageStats(root as unknown as UsageStatsRoot);
    await flush(500);
    boot?.dispose();
    boot = null;
    expect(document.querySelector(".laolao-usage")).toBeNull();
    expect(USAGE_GLOBAL in root).toBe(false);
    expect(INIT_FLAG in root).toBe(false);
    expect(root.removeEventListener).toHaveBeenCalled();
    expect(removeDocListener).toHaveBeenCalled();
    expect(polls.every((p) => released(p.handle))).toBe(true);
    expect(observers.every((o) => released(o.handle))).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    const before = fetchMock.mock.calls.length;
    events.dispatchEvent(new Event("laolao:sessions-changed"));
    await flush(20000);
    expect(fetchMock.mock.calls.length).toBe(before);
  });
});

describe("usage-capsule.css", () => {
  it("defines the capsule and runtime chip without important overrides", () => {
    const css = readFileSync(join(import.meta.dirname, "../../styles/usage-capsule.css"), "utf8");
    expect(css).toContain(".laolao-usage");
    expect(css).toContain(".laolao-usage__chip--runtime");
    expect(css).not.toMatch(/!\s*important/i);
  });
});
