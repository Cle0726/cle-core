import { afterEach, describe, expect, it, vi } from "vitest";
import * as handbookViews from "../study-desk-views/handbook.ts";
import { createDeskKit } from "./desk-kit.ts";
import * as drillViews from "./drill-view.ts";
import { createRewardViewSpec, installStudyDeskReward, readRewardSummary } from "./reward-view.ts";
import { createStudyDeskController } from "./study-desk.ts";
import type { StudyDeskViewContext } from "./types.ts";

const LEGACY_KEY = ["__pinkie", "DeskReward"].join("");
const RETRY = '.pk-done-actions button[aria-label="再试一次"]';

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
    document.documentElement.removeAttribute("data-pinkie-desk-preview");
    document.documentElement.removeAttribute("data-pinkie-desk-entry");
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

  it("drops the retry button when there is nothing to re-submit", () => {
    const onRetry = vi.fn(() => true);
    const cases: Array<[Parameters<typeof createRewardViewSpec>[0], Record<string, unknown>]> = [
      [{ target: {} }, { failed: true, sessionId: "s1" }],
      [{ target: {}, onRetry }, { failed: true }],
    ];
    for (const [deps, summary] of cases) {
      const spec = createRewardViewSpec(deps);
      cleanups.push(() => spec.dispose());
      const host = document.createElement("div");
      document.body.append(host);
      spec.mount(host, makeCtx(summary));
      expect(host.querySelector<HTMLElement>(".pk-done")?.dataset.state).toBe("failed");
      expect(host.querySelector(RETRY)).toBeNull();
      expect(host.querySelector(".pk-done-actions .pk-link")).not.toBeNull();
    }
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("retries a failed set through deps.onRetry and closes the failed screen", async () => {
    const onRetry = vi.fn(async () => true);
    const spec = createRewardViewSpec({ target: {}, onRetry });
    cleanups.push(() => spec.dispose());
    const host = document.createElement("div");
    document.body.append(host);
    const ctx = makeCtx({ failed: true, sessionId: "s1" });
    spec.mount(host, ctx);
    const retry = host.querySelector<HTMLButtonElement>(RETRY);
    expect(retry).not.toBeNull();
    retry?.click();
    await vi.waitFor(() => expect(host.querySelector(".pk-done")).toBeNull());
    expect(onRetry).toHaveBeenCalledWith(ctx, "s1");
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
    root.setAttribute("data-pinkie-desk-preview", "1");
    localStorage.setItem(
      pagesKey,
      JSON.stringify({
        panes: [
          {
            view: "reward",
            rewardSummary: {
              stars: 5,
              accuracy: 0.9,
              ms: 188_000,
              jar: { today: 2, goal: 2, unit: "sets", filledNow: true },
            },
          },
        ],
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
    installStudyDeskReward(desk);
    expect(desk.isMounted()).toBe(true);
    // The host opens on the chat card; leaving it shows the restored page.
    desk.toggleChat(false);
    const screen = document.querySelector<HTMLElement>("#pinkie-study-desk .pk-done");
    expect(screen?.dataset.state).toBe("ok");
    expect(screen!.querySelector(".pk-done-event, .pk-done-line")).toBeNull();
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

  function seedHost(panes: unknown) {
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
    root.setAttribute("data-pinkie-desk-preview", "1");
    localStorage.setItem(pagesKey, JSON.stringify({ panes }));
    return { key, pagesKey };
  }

  function openHost(key: string, gwRequest: (...args: unknown[]) => Promise<unknown>) {
    const desk = createStudyDeskController({
      gwRequest: gwRequest as never,
      getSessionKey: () => key,
      motion: { reduced: true },
    });
    cleanups.push(() => desk.destroy());
    installStudyDeskReward(desk);
    desk.reconcile();
    desk.toggleChat(false);
    return desk;
  }

  const savedReward = (pagesKey: string) =>
    (
      JSON.parse(localStorage.getItem(pagesKey) ?? "{}") as {
        panes?: Array<{ view?: string; rewardSummary?: Record<string, unknown> }>;
      }
    ).panes?.find((p) => p.view === "reward")?.rewardSummary;

  it("registers once per live host and disposes the shared reward controller with it", () => {
    const desk = createStudyDeskController();
    cleanups.push(() => desk.destroy());
    const register = vi.spyOn(desk, "registerView");
    installStudyDeskReward(desk);
    installStudyDeskReward(desk);
    expect(register).toHaveBeenCalledExactlyOnceWith("reward", expect.any(Object));
    const spec = register.mock.calls[0]![1];
    const dispose = vi.spyOn(spec, "dispose");
    desk.destroy();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    "destroys native drill, registered reward, and handbook once (replace drill: %s)",
    async (replaceDrill) => {
      const { key } = seedHost([{ view: "today" }]);
      const makeDrill = vi.spyOn(drillViews, "createDrillViewSpec");
      const makeHandbook = vi.spyOn(handbookViews, "createHandbookController");
      const kit = createDeskKit();
      const desk = createStudyDeskController({
        gwRequest: (async () => ({})) as never,
        getSessionKey: () => key,
        deskKit: () => kit,
        motion: { reduced: true },
      });
      cleanups.push(() => desk.destroy());
      expect(makeDrill).toHaveBeenCalledTimes(1);
      const disposeDrill = vi.spyOn(makeDrill.mock.results[0]!.value, "dispose");
      const disposeReplacement = vi.fn();
      if (replaceDrill) {
        desk.registerView("drill", {
          title: "Replacement",
          mount: () => {},
          dispose: disposeReplacement,
        });
      }
      const register = vi.spyOn(desk, "registerView");
      installStudyDeskReward(desk);
      expect(register).toHaveBeenCalledExactlyOnceWith("reward", expect.any(Object));
      const disposeReward = vi.spyOn(register.mock.calls[0]![1], "dispose");

      desk.reconcile();
      desk.toggleChat(false);
      await vi.waitFor(() => expect(makeHandbook).toHaveBeenCalledTimes(1));
      const disposeHandbook = vi.spyOn(makeHandbook.mock.results[0]!.value, "dispose");
      for (let i = 0; i < 2; i++) {
        desk.destroy();
        expect(disposeDrill).toHaveBeenCalledTimes(1);
        expect(disposeReplacement).toHaveBeenCalledTimes(replaceDrill ? 1 : 0);
        expect(disposeReward).toHaveBeenCalledTimes(1);
        expect(disposeHandbook).toHaveBeenCalledTimes(1);
      }
    },
  );

  it("keeps rewardSummary across restore, save and restore, and stores go(reward, summary)", async () => {
    const summary = { stars: 4, accuracy: 0.8, ms: 90_000 };
    const { key, pagesKey } = seedHost([{ view: "reward", rewardSummary: summary }]);
    const first = openHost(key, async () => ({}));
    expect(savedReward(pagesKey)).toEqual(summary);
    first.destroy();

    const second = openHost(key, async () => ({}));
    await tick(30);
    expect(document.querySelector("#pinkie-study-desk .pk-done-stats b")?.textContent).toBe("+4");
    second.go("reward", { stars: 2, accuracy: 1, ms: 30_000 });
    expect(savedReward(pagesKey)).toEqual({ stars: 2, accuracy: 1, ms: 30_000 });
  });

  it("host retry re-submits the set with drill.finish and replays the real result", async () => {
    const { key } = seedHost([
      { view: "reward", rewardSummary: { failed: true, sessionId: "s1" } },
    ]);
    const gw = vi.fn(async (method: unknown) =>
      method === "pinkie.learning.drill.finish" ? { stars: 3, accuracy: 0.9, ms: 60_000 } : {},
    );
    openHost(key, gw);
    const retry = document.querySelector<HTMLButtonElement>(`#pinkie-study-desk ${RETRY}`);
    expect(retry).not.toBeNull();
    retry?.click();
    await vi.waitFor(() =>
      expect(
        document.querySelector<HTMLElement>("#pinkie-study-desk .pk-done")?.dataset.state,
      ).toBe("ok"),
    );
    const finish = gw.mock.calls.find(([method]) => method === "pinkie.learning.drill.finish");
    // The host request wrapper adds sessionKey itself.
    expect(finish?.[1]).toMatchObject({ sessionId: "s1" });
  });
});
