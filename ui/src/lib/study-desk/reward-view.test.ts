import { afterEach, describe, expect, it, vi } from "vitest";
import { createRewardViewSpec, readRewardSummary } from "./reward-view.ts";
import { createStudyDeskController } from "./study-desk.ts";
import type { StudyDeskViewContext } from "./types.ts";

const LEGACY_KEY = ["__pinkie", "DeskReward"].join("");

const tick = (ms: number) =>
  new Promise<void>((done) => {
    setTimeout(done, ms);
  });

function makeCtx(summary: Record<string, unknown> | undefined, go = vi.fn()): StudyDeskViewContext {
  return {
    request: (async () => ({})) as StudyDeskViewContext["request"],
    sessionKey: "agent:learning:main",
    go,
    pane: { state: summary ? { rewardSummary: summary } : {} },
    motion: { reduced: true },
  };
}

describe("N16 reward view wiring", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) {
      try {
        cleanups.pop()?.();
      } catch {
        // best-effort cleanup
      }
    }
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("reads the summary from pane state and tolerates a missing one", () => {
    expect(readRewardSummary(makeCtx({ stars: 3 }))).toEqual({ stars: 3 });
    expect(readRewardSummary(makeCtx(undefined))).toEqual({});
  });

  it("mounts the completion screen and unmounts cleanly", async () => {
    const spec = createRewardViewSpec({ target: {}, getStickerSrc: (n) => `/s/${n}.webp` });
    cleanups.push(() => spec.dispose());
    expect(spec.inert).toBe(false);
    const host = document.createElement("div");
    document.body.append(host);
    const go = vi.fn();
    const handle = spec.mount(host, makeCtx({ stars: 3, accuracy: 0.9, ms: 65_000 }, go));
    const screen = host.querySelector<HTMLElement>(".pk-done");
    expect(screen?.dataset.state).toBe("ok");
    expect(host.querySelector(".pk-done-title")?.textContent).toBe("这一页背完啦");
    await tick(20);
    expect(host.querySelector(".pk-done-stats b")?.textContent).toBe("+3");
    host.querySelector<HTMLButtonElement>(".pk-link")?.click();
    expect(go).toHaveBeenCalledWith("notes");
    handle?.unmount?.();
    expect(host.querySelector(".pk-done")).toBeNull();
    spec.dispose();
    expect(spec.controller()).toBeNull();
  });

  it("shows the failed state with a retry button", () => {
    const spec = createRewardViewSpec({ target: {} });
    cleanups.push(() => spec.dispose());
    const host = document.createElement("div");
    document.body.append(host);
    spec.mount(host, makeCtx({ failed: true }));
    expect(host.querySelector<HTMLElement>(".pk-done")?.dataset.state).toBe("failed");
    expect(host.querySelectorAll(".pk-done-actions button").length).toBeGreaterThan(0);
  });

  it("renders the reward screen through the real host from restored pane state", async () => {
    const key = "agent:learning:main";
    const pagesKey = `pinkie-desk-pages:${key}`;
    const root = document.documentElement;
    const prevMode = root.dataset.laolaoMode;
    const prevPages = localStorage.getItem(pagesKey);
    cleanups.push(() => {
      if (prevMode === undefined) {
        delete root.dataset.laolaoMode;
      } else {
        root.dataset.laolaoMode = prevMode;
      }
      if (prevPages === null) {
        localStorage.removeItem(pagesKey);
      } else {
        localStorage.setItem(pagesKey, prevPages);
      }
    });
    root.dataset.laolaoMode = "learning";
    localStorage.setItem(
      pagesKey,
      JSON.stringify({
        panes: [{ view: "reward", rewardSummary: { stars: 5, accuracy: 0.9, ms: 188_000 } }],
      }),
    );
    const before = Object.keys(globalThis).filter((k) => k.startsWith("__"));
    const desk = createStudyDeskController({
      gwRequest: (async () => ({})) as never,
      getSessionKey: () => key,
      motion: { reduced: true },
    });
    cleanups.push(() => desk.destroy());
    desk.reconcile();
    expect(desk.isMounted()).toBe(true);
    // The host opens on the chat card; leaving it shows the restored page.
    desk.toggleChat(false);
    const screen = document.querySelector<HTMLElement>("#pinkie-study-desk .pk-done");
    expect(screen?.dataset.state).toBe("ok");
    await tick(30);
    expect(screen?.querySelector(".pk-done-stats b")?.textContent).toBe("+5");
    expect(Object.keys(globalThis).filter((k) => k.startsWith("__"))).toEqual(before);
    desk.destroy();
    expect(document.querySelector(".pk-done")).toBeNull();
  });

  it("stays inert and adds no window globals when the legacy guard is present", () => {
    const target: Record<string, unknown> = { __pinkieDeskReward: {} };
    const before = Object.keys(globalThis).filter((k) => k.startsWith("__"));
    const spec = createRewardViewSpec({ target });
    expect(spec.inert).toBe(true);
    const host = document.createElement("div");
    spec.mount(host, makeCtx({ stars: 1 }));
    expect(host.childElementCount).toBe(0);
    expect(spec.controller()).toBeNull();
    expect(Object.keys(globalThis).filter((k) => k.startsWith("__"))).toEqual(before);
    expect(Object.keys(target)).toEqual(["__pinkieDeskReward"]);
  });

  it("re-checks the legacy guard at mount time (legacy loaded after construction)", () => {
    const target: Record<string, unknown> = {};
    const spec = createRewardViewSpec({ target });
    expect(spec.inert).toBe(false);
    Object.defineProperty(target, LEGACY_KEY, { value: {}, enumerable: true });
    expect(spec.inert).toBe(true);
    const host = document.createElement("div");
    spec.mount(host, makeCtx({ stars: 1 }));
    expect(host.childElementCount).toBe(0);
    expect(spec.controller()).toBeNull();
  });
});
