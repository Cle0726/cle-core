/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installMetreBackstage,
  registerMetreBackstageSource,
  startMetreBackstage,
  type MetreBackstageSnapshot,
  type MetreBackstageSource,
  type MetreBackstageTarget,
} from "./metre-backstage-boot.ts";

const target = () => window as unknown as MetreBackstageTarget;
const band = () => document.querySelector<HTMLButtonElement>(".pk-metre-backstage");
const bands = () => [...document.querySelectorAll(".pk-metre-backstage")];
const text = () => band()?.querySelector("span")?.textContent;
const pop = () => document.querySelector<HTMLElement>(".pk-bs__pop");
const rows = () => [...(pop()?.querySelectorAll(".pk-bs__seg") ?? [])].map((r) => r.textContent);
const host = () => document.querySelector(".agent-chat__composer-controls");
const setMode = (mode: string) => {
  document.documentElement.setAttribute("data-laolao-mode", mode);
  window.dispatchEvent(new Event("laolao:modechange"));
};
const win = () => window as unknown as Record<string, unknown>;

type Snap = { -readonly [K in keyof MetreBackstageSnapshot]: MetreBackstageSnapshot[K] };
function fakeSource(overrides: Partial<Snap> = {}) {
  const snap: Snap = {
    key: "agent:metre:main",
    conn: { online: true, attempt: 0 },
    status: { active: false },
    page: { busy: false, writing: false },
    queue: 0,
    ...overrides,
  };
  let active = true;
  const source = {
    snap,
    setActive(next: boolean) {
      active = next;
    },
    snapshot: vi.fn(() => (active ? { ...snap } : null)),
    refreshStatus: vi.fn(() => undefined),
    engines: vi.fn(async (): Promise<unknown> => null),
    resync: vi.fn(async () => {}),
  };
  return source;
}
const start = (sources: MetreBackstageSource[], now: () => number) =>
  startMetreBackstage(target(), { now, sources: () => sources });

describe("metre-backstage-boot", () => {
  let t = 1_000_000;
  const now = () => t;
  beforeEach(() => {
    vi.useFakeTimers();
    t = 1_000_000;
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.body.innerHTML =
      '<div class="chat-main"><div class="agent-chat__composer-controls"></div></div>';
    // jsdom has no layout: give elements one client rect so the band counts as visible.
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(
      () => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList,
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("data-laolao-mode");
    delete win().PinkieMetreBackstage;
    delete win()["__pinkieMetreBoardData"];
  });

  it("is the legacy button with a colour dot in the composer controls and shows gateway state", () => {
    const src = fakeSource();
    const boot = start([src], now);
    try {
      const el = band();
      expect(el?.tagName).toBe("BUTTON");
      expect(el?.type).toBe("button");
      expect(el?.getAttribute("aria-haspopup")).toBe("dialog");
      expect(el?.getAttribute("aria-expanded")).toBe("false");
      expect(el?.parentElement).toBe(host());
      expect(el?.querySelector(":scope > i")).not.toBeNull();
      expect(el?.dataset.tone).toBe("ok");
      expect(text()).toBe("");
      src.snap.conn = { online: false, attempt: 0 };
      boot?.paint();
      expect(text()).toBe("网关 断了");
      expect(band()?.dataset.tone).toBe("fail");
      expect(band()?.getAttribute("aria-label")).toBe("后台状态：网关 断了");
    } finally {
      boot?.dispose();
    }
  });

  it("opens the details above the whole draft box, not over the typed text", () => {
    document.body.innerHTML =
      '<div class="chat-main"><div class="agent-chat__input"><div class="agent-chat__composer-controls"></div></div></div>';
    const box = document.querySelector<HTMLElement>(".agent-chat__input")!;
    vi.spyOn(box, "getBoundingClientRect").mockReturnValue(new DOMRect(200, 600, 700, 90));
    const boot = start([fakeSource()], now);
    try {
      vi.spyOn(band()!, "getBoundingClientRect").mockReturnValue(new DOMRect(860, 660, 28, 28));
      band()?.click();
      const pop = document.querySelector<HTMLElement>(".pk-bs__pop")!;
      expect(pop.style.bottom).toBe(`${window.innerHeight - 600 + 6}px`);
    } finally {
      boot?.dispose();
    }
  });

  it("opens the details dialog with the four cells and closes on outside pointerdown / Escape", () => {
    const boot = start([fakeSource({ queue: 1 })], now);
    try {
      band()?.click();
      expect(boot?.open).toBe(true);
      expect(pop()?.getAttribute("role")).toBe("dialog");
      expect(band()?.getAttribute("aria-expanded")).toBe("true");
      expect(rows()).toEqual(["网关 连着", "本轮 后台空闲 · 页面停着", "排队 1", "引擎 还不知道"]);
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      expect(pop()).toBeNull();
      expect(band()?.getAttribute("aria-expanded")).toBe("false");
      band()?.click();
      expect(pop()).not.toBeNull();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(pop()).toBeNull();
      expect(document.activeElement).toBe(band());
    } finally {
      boot?.dispose();
    }
  });

  it("closes the dialog when the band is no longer laid out", () => {
    const boot = start([fakeSource()], now);
    try {
      band()?.click();
      expect(pop()).not.toBeNull();
      vi.mocked(HTMLElement.prototype.getClientRects).mockImplementation(
        () => [] as unknown as DOMRectList,
      );
      boot?.paint();
      expect(pop()).toBeNull();
      expect(band()?.getAttribute("aria-expanded")).toBe("false");
    } finally {
      boot?.dispose();
    }
  });

  it("flags an unsynced run after 3s and its 同步 button resyncs through the source", async () => {
    const src = fakeSource({ status: { active: true } });
    let finish: () => void = () => {};
    src.resync.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const boot = start([src], now);
    try {
      expect(text()).toBe("");
      t += 3500;
      boot?.paint();
      expect(text()).toBe("不同步 · 同步");
      expect(band()?.dataset.tone).toBe("fail");
      band()?.click();
      const sync = () => pop()?.querySelector<HTMLButtonElement>(".pk-bs__sync");
      expect(sync()?.textContent).toBe("同步");
      sync()?.click();
      expect(src.resync).toHaveBeenCalledTimes(1);
      expect(sync()?.disabled).toBe(true);
      expect(sync()?.textContent).toBe("同步中");
      sync()?.click();
      expect(src.resync).toHaveBeenCalledTimes(1);
      // the resync cleared the page's stale state and the backend agrees
      src.snap.status = { active: false };
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(text()).toBe("");
      expect(sync()).toBeFalsy();
    } finally {
      boot?.dispose();
    }
  });

  it("keeps the focused sync button usable across ticks and board updates", () => {
    const src = fakeSource({ status: { active: true } });
    const boot = start([src], now);
    try {
      t += 3500;
      boot?.paint();
      band()?.click();
      const sync = pop()!.querySelector<HTMLButtonElement>(".pk-bs__sync")!;
      sync.focus();
      vi.advanceTimersByTime(1000);
      expect(document.activeElement).toBe(sync);

      src.snap.queue = 3;
      window.dispatchEvent(
        new CustomEvent("pinkie:metre-board-state", {
          detail: { snapshot: { voices: [{ external: true, title: "Solo", doing: true }] } },
        }),
      );
      expect(rows()[2]).toBe("排队 3");
      expect(rows().at(-1)).toBe("Solo 在跑");
      expect(document.activeElement).toBe(sync);
      window.dispatchEvent(new CustomEvent("pinkie:metre-board-state", { detail: null }));
      expect(rows()).toHaveLength(4);
      expect(document.activeElement).toBe(sync);
      expect(src.resync).not.toHaveBeenCalled();
      sync.click();
      expect(src.resync).toHaveBeenCalledTimes(1);
    } finally {
      boot?.dispose();
    }
  });

  it("does not reclaim focus after leaving sync, realigning or closing the dialog", () => {
    const src = fakeSource({ status: { active: true } });
    const boot = start([src], now);
    const sync = () => pop()?.querySelector<HTMLButtonElement>(".pk-bs__sync");
    try {
      t += 3500;
      boot?.paint();
      band()?.click();
      sync()!.focus();
      band()!.focus();
      boot?.paint();
      expect(document.activeElement).toBe(band());

      sync()!.focus();
      src.snap.status = { active: false };
      boot?.paint();
      expect(sync()).toBeNull();
      src.snap.status = { active: true };
      boot?.paint();
      t += 3500;
      boot?.paint();
      expect(sync()).toBeTruthy();
      expect(document.activeElement).not.toBe(sync());

      sync()!.focus();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      vi.advanceTimersByTime(1000);
      expect(pop()).toBeNull();
      expect(document.activeElement).toBe(band());
      expect(src.resync).not.toHaveBeenCalled();
    } finally {
      boot?.dispose();
    }
  });

  it("says the run realigned for 2s once the page catches up", () => {
    const src = fakeSource({ status: { active: true } });
    const boot = start([src], now);
    try {
      t += 3500;
      boot?.paint();
      band()?.click();
      src.snap.page = { busy: true, writing: false };
      boot?.paint();
      expect(rows()[1]).toBe("本轮 已和后台对齐");
      t += 2500;
      boot?.paint();
      expect(rows()[1]).toBe("本轮 后台在跑 · 页面在等回复");
    } finally {
      boot?.dispose();
    }
  });

  it("shows queue depth from the active pane", () => {
    const src = fakeSource({ queue: 2 });
    const boot = start([src], now);
    try {
      expect(text()).toBe("排队 2");
      expect(band()?.dataset.tone).toBe("wait");
      src.snap.queue = 0;
      boot?.paint();
      expect(text()).toBe("");
    } finally {
      boot?.dispose();
    }
  });

  it("asks engine availability every 15s and shows it in the dialog", async () => {
    const src = fakeSource();
    src.engines.mockResolvedValue({ enabled: true, running: false });
    const boot = start([src], now);
    try {
      expect(src.engines).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(0);
      band()?.click();
      expect(rows()[3]).toBe("引擎 开 · 服务没在跑");
      t += 5000;
      boot?.paint();
      expect(src.engines).toHaveBeenCalledTimes(1);
      t += 11_000;
      boot?.paint();
      expect(src.engines).toHaveBeenCalledTimes(2);
    } finally {
      boot?.dispose();
    }
  });

  it("lists external-engine voices from the native board state", () => {
    const boot = start([fakeSource()], now);
    try {
      window.dispatchEvent(
        new CustomEvent("pinkie:metre-board-state", {
          detail: {
            status: "ready",
            snapshot: {
              voices: [
                { threadId: "a", title: "Codex", external: true, status: null, doing: false },
                { threadId: "b", title: "Claude", external: true, status: "running", doing: true },
                { threadId: "c", title: "internal", external: false, status: "failed" },
              ],
            },
          },
        }),
      );
      expect(text()).toBe("引擎 1 等你");
      band()?.click();
      expect(rows().slice(3)).toEqual(["引擎 2 · 1 等你 · 1 在跑", "Codex 等你", "Claude 在跑"]);
    } finally {
      boot?.dispose();
    }
  });

  it("shows external voices from the retained legacy board and refreshes their current display state", () => {
    win()["__pinkieMetreBoardData"] = {
      data: {
        sessions: [
          { key: "x", engineName: "Codex", title: "ignored", external: true, state: "done" },
          { key: "y", title: "Claude", external: true, state: "fail" },
          { key: "z", title: "hidden", external: false, state: "run" },
        ],
      },
    };
    const boot = start([fakeSource()], now);
    try {
      band()?.click();
      expect(rows().slice(-2)).toEqual(["Codex 交回", "Claude 失败"]);
      win()["__pinkieMetreBoardData"] = { data: null };
      boot?.paint();
      expect(rows()).not.toContain("Codex 交回");
      expect(rows()).not.toContain("Claude 失败");
    } finally {
      boot?.dispose();
    }
  });

  it("refreshes the legacy board data immediately and coalesces engine nudges with native state", () => {
    const src = fakeSource();
    win()["__pinkieMetreBoardData"] = { data: { sessions: [] } };
    const boot = start([src], now);
    try {
      expect(src.engines).toHaveBeenCalledTimes(1);
      band()?.click();
      t += 3001;
      win()["__pinkieMetreBoardData"] = {
        data: { sessions: [{ key: "x", engineName: "Codex", external: true, state: "wait" }] },
      };
      window.dispatchEvent(new Event("pinkie:metre-board-data"));
      expect(rows()).toContain("Codex 等你");
      expect(src.engines).toHaveBeenCalledTimes(2);
      window.dispatchEvent(new CustomEvent("pinkie:metre-board-state", { detail: null }));
      expect(rows()).toContain("Codex 等你");
      expect(src.engines).toHaveBeenCalledTimes(2);
      t += 2999;
      window.dispatchEvent(new Event("pinkie:metre-board-data"));
      expect(src.engines).toHaveBeenCalledTimes(2);
      t += 2;
      win()["__pinkieMetreBoardData"] = { data: null };
      window.dispatchEvent(new Event("pinkie:metre-board-data"));
      expect(rows()).not.toContain("Codex 等你");
      expect(src.engines).toHaveBeenCalledTimes(3);
    } finally {
      boot?.dispose();
    }
    window.dispatchEvent(new Event("pinkie:metre-board-data"));
    expect(src.engines).toHaveBeenCalledTimes(3);
  });

  it("repaints after a later legacy selection listener clears the old voice", async () => {
    win()["__pinkieMetreBoardData"] = {
      data: { sessions: [{ key: "old", title: "Old", external: true, state: "wait" }] },
    };
    const boot = start([fakeSource()], now);
    const clear = () => {
      win()["__pinkieMetreBoardData"] = { data: null };
    };
    window.addEventListener("pinkie:session-selected", clear);
    try {
      expect(text()).toBe("引擎 1 等你");
      window.dispatchEvent(new Event("pinkie:session-selected"));
      await Promise.resolve();
      expect(text()).not.toContain("等你");
    } finally {
      window.removeEventListener("pinkie:session-selected", clear);
      boot?.dispose();
    }
  });

  it("asks run-status again when the backend has not answered, at most every 3s", () => {
    const src = fakeSource({ status: null });
    const boot = start([src], now);
    try {
      expect(src.refreshStatus).toHaveBeenCalledTimes(1);
      t += 1000;
      boot?.paint();
      expect(src.refreshStatus).toHaveBeenCalledTimes(1);
      t += 2500;
      boot?.paint();
      expect(src.refreshStatus).toHaveBeenCalledTimes(2);
      src.snap.conn = { online: false, attempt: 0 };
      t += 5000;
      boot?.paint();
      expect(src.refreshStatus).toHaveBeenCalledTimes(2);
    } finally {
      boot?.dispose();
    }
  });

  it("follows the active pane and skips inactive ones", () => {
    const a = fakeSource({ queue: 1 });
    const b = fakeSource({ queue: 3 });
    const boot = start([a, b], now);
    try {
      expect(text()).toBe("排队 1");
      a.setActive(false);
      boot?.paint();
      expect(text()).toBe("排队 3");
    } finally {
      boot?.dispose();
    }
  });

  it("removes the band outside metre mode and stops its mismatch recheck", () => {
    const src = fakeSource({ status: { active: true } });
    const boot = start([src], now);
    try {
      expect(band()).not.toBeNull();
      expect(vi.getTimerCount()).toBe(1);
      band()?.click();
      setMode("pinkie");
      expect(band()).toBeNull();
      expect(pop()).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
      src.snap.status = { active: false };
      setMode("metre");
      expect(band()).not.toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      boot?.dispose();
    }
    expect(band()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is inert when the legacy window.PinkieMetreBackstage is present, and only reads it", () => {
    win().PinkieMetreBackstage = Object.freeze({});
    expect(start([fakeSource()], now)).toBeNull();
    expect(band()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is inert when a legacy .pk-metre-backstage band is already in the DOM", () => {
    const legacy = Object.assign(document.createElement("button"), {
      className: "pk-metre-backstage",
    });
    host()?.append(legacy);
    expect(start([fakeSource()], now)).toBeNull();
    expect(bands()).toEqual([legacy]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stands down for good when the legacy global is published after start", () => {
    const boot = start([fakeSource()], now);
    try {
      band()?.click();
      const legacy = Object.freeze({});
      win().PinkieMetreBackstage = legacy;
      window.dispatchEvent(new Event("pinkie:run-view"));
      expect(band()).toBeNull();
      expect(pop()).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
      expect(win().PinkieMetreBackstage).toBe(legacy);
      setMode("metre");
      expect(band()).toBeNull();
    } finally {
      boot?.dispose();
    }
  });

  it("stands down when a legacy band appears while it is outside metre mode", () => {
    document.documentElement.setAttribute("data-laolao-mode", "pinkie");
    const boot = start([fakeSource()], now);
    try {
      const legacy = Object.assign(document.createElement("button"), {
        className: "pk-metre-backstage",
      });
      host()?.append(legacy);
      setMode("metre");
      vi.advanceTimersByTime(3000);
      expect(bands()).toEqual([legacy]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      boot?.dispose();
    }
  });

  it("publishes the frozen legacy API and removes only its own global on disposal", () => {
    const before = Object.keys(window).filter((k) => /metre|backstage/i.test(k));
    const src = fakeSource();
    const boot = start([src], now);
    try {
      const api = win().PinkieMetreBackstage as {
        describe: typeof import("./metre-backstage/index.ts").describe;
        summary: typeof import("./metre-backstage/index.ts").summary;
        voiceState: typeof import("./metre-backstage/index.ts").voiceState;
        render: () => void;
      };
      expect(api).toBeTruthy();
      expect(Object.isFrozen(api)).toBe(true);
      expect(Object.keys(api)).toEqual(["describe", "summary", "voiceState", "render"]);
      expect(Object.keys(window).filter((k) => /metre|backstage/i.test(k))).toEqual([
        ...before,
        "PinkieMetreBackstage",
      ]);
      const input = {
        conn: src.snap.conn,
        status: src.snap.status,
        page: src.snap.page,
        queue: 2,
        engines: null,
        voices: [],
        since: 0,
        now: t,
      };
      expect(api.summary({ conn: input.conn, ...api.describe(input) })).toEqual({
        tone: "wait",
        text: "排队 2",
      });
      expect(api.voiceState({ status: "aborted" })).toBe("fail");
      src.snap.queue = 4;
      api.render();
      expect(text()).toBe("排队 4");
      expect(start([src], now)).toBeNull();
      expect(bands()).toHaveLength(1);
    } finally {
      boot?.dispose();
    }
    expect(Object.hasOwn(window, "PinkieMetreBackstage")).toBe(false);
  });

  it("does not poll idle or active-but-aligned runs, and follows run-view events", async () => {
    const interval = vi.spyOn(window, "setInterval");
    const src = fakeSource();
    const boot = start([src], now);
    try {
      await vi.advanceTimersByTimeAsync(0); // settle engine availability
      expect(vi.getTimerCount()).toBe(0);
      src.snapshot.mockClear();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(src.snapshot).not.toHaveBeenCalled();
      expect(interval).not.toHaveBeenCalled();
      src.snap.status = { active: true };
      src.snap.page = { busy: true, writing: true };
      src.snap.queue = 3;
      window.dispatchEvent(new Event("pinkie:run-view"));
      expect(text()).toBe("排队 3");
      expect(vi.getTimerCount()).toBe(0);
      src.snapshot.mockClear();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(src.snapshot).not.toHaveBeenCalled();
    } finally {
      boot?.dispose();
    }
  });

  it.each([true, false])(
    "rechecks only a mismatch (backend active %s), then stops after the alignment notice expires",
    async (active) => {
      vi.setSystemTime(t);
      const src = fakeSource({
        status: { active },
        page: { busy: !active, writing: false },
      });
      const boot = start([src], Date.now);
      try {
        await vi.advanceTimersByTimeAsync(0);
        band()?.click();
        expect(vi.getTimerCount()).toBe(1);
        await vi.advanceTimersByTimeAsync(2999);
        expect(pop()?.querySelector(".pk-bs__sync")).toBeNull();
        await vi.advanceTimersByTimeAsync(20);
        expect(text()).toBe("不同步 · 同步");
        expect(pop()?.querySelector(".pk-bs__sync")).not.toBeNull();
        src.snap.page = { busy: active, writing: false };
        // No additional run-view notification, the mismatch recheck notices.
        await vi.advanceTimersByTimeAsync(500);
        expect(rows()[1]).toBe("本轮 已和后台对齐");
        expect(vi.getTimerCount()).toBe(1);
        await vi.advanceTimersByTimeAsync(2010);
        expect(rows()[1]).not.toContain("对齐");
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        boot?.dispose();
      }
    },
  );

  it("cancels its one-shot recheck on disconnect, host removal, and dispose", () => {
    const src = fakeSource({ status: { active: true } });
    const boot = start([src], now);
    try {
      expect(vi.getTimerCount()).toBe(1);
      src.snap.conn = { online: false };
      window.dispatchEvent(new Event("pinkie:sidebar-gateway-lost"));
      expect(vi.getTimerCount()).toBe(0);
      src.snap.conn = { online: true };
      window.dispatchEvent(new Event("pinkie:sidebar-gateway-ready"));
      expect(vi.getTimerCount()).toBe(1);
      host()?.remove();
      window.dispatchEvent(new Event("pinkie:run-view"));
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      boot?.dispose();
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it("installMetreBackstage uses the pane registry and repaints when a pane registers", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const off = installMetreBackstage(target());
    const src = fakeSource({ queue: 4 });
    let unregister: () => void = () => {};
    try {
      expect(text()).toBe("");
      unregister = registerMetreBackstageSource(src);
      expect(text()).toBe("排队 4");
      unregister();
      expect(text()).toBe("");
    } finally {
      unregister();
      off();
    }
    expect(band()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("installMetreBackstage waits for DOMContentLoaded, and a disposer cancels it", () => {
    const readyState = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    const off = installMetreBackstage(target());
    expect(band()).toBeNull();
    readyState.mockReturnValue("interactive");
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(band()).not.toBeNull();
    off();
    expect(band()).toBeNull();
    readyState.mockReturnValue("loading");
    const cancelled = installMetreBackstage(target());
    cancelled();
    readyState.mockReturnValue("interactive");
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(band()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
