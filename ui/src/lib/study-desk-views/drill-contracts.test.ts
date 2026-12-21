// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { DRILL_FIXTURES, mountDrillView, type DrillRoute } from "./drill.ts";
import { createRewardController } from "./reward.ts";

const cleanup: Array<() => void> = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()?.();
  localStorage.removeItem("pinkie-drill-progress-v1");
});
async function play(route: DrillRoute, mode = "normal") {
  const root = document.body.appendChild(document.createElement("section"));
  const motion = { reduced: true, gsap: null };
  const reward = createRewardController({ getMotion: () => motion });
  const done = vi.spyOn(reward, "completeScreen");
  const go = vi.fn();
  const local: Record<string, unknown> = {};
  const request = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    switch (method.split(".").at(-1)) {
      case "session":
        if (mode === "due" || mode === "offline")
          throw Error(mode === "due" ? "没有到期卡片" : "连接失败");
        return {
          sessionId: "s1",
          items:
            mode === "empty"
              ? []
              : [
                  {
                    itemId: "q1",
                    mode: "choice",
                    prompt: "impact ___ business",
                    options: ["in", "on", "at", "of"],
                    answer: 1,
                    reveal: { question: "impact ___ business", answer: "on", extra: "介词用 on" },
                  },
                ],
        };
      case "answer":
        return { rating: "remembered", stars: 1, requeue: false };
      case "finish":
        if (mode === "failed") throw Error("offline");
        return { stars: 1, accuracy: 1 };
      case "explain":
        return { source: "model", text: "impact on" };
      default:
        return {};
    }
  });
  const view = mountDrillView(root, {
    reward,
    motion,
    local: () => local,
    go,
    initialRoute: route,
    request: request as unknown as Parameters<typeof mountDrillView>[1]["request"],
  });
  cleanup.push(() => {
    view.unmount();
    reward.dispose();
    root.remove();
  });
  const find = (selector: string) => root.querySelector<HTMLElement>(selector)!;
  const button = (label: string) =>
    Array.from(root.querySelectorAll("button")).find((b) => b.textContent === label);
  await vi.waitFor(() => expect(find(".pk-choice,.pk-drill-empty .pk-btn")).toBeTruthy());
  async function answer(index = 1) {
    root.querySelectorAll<HTMLButtonElement>(".pk-choice")[index].click();
    find(".pk-drill-check").click();
    await vi.waitFor(() => expect(find(".pk-sheet .pk-btn")).toBeTruthy());
  }
  async function finish() {
    await answer();
    find(".pk-sheet .pk-btn").click();
    await vi.waitFor(() => expect(find(".pk-done")).toBeTruthy());
    return done.mock.calls[0][1]!;
  }
  return { root, find, button, view, go, local, request, answer, finish, done };
}
it("returns from empty hunts without retrying", async () => {
  const { find, go } = await play({ source: "hunt", returnTo: "gamehunt" }, "empty");
  expect(find(".pk-drill-exit").getAttribute("aria-label")).toBe("退出讨伐");
  expect(find(".pk-drill-empty").textContent).toContain("没有要讨伐的错题怪");
  const back = find(".pk-drill-empty .pk-btn");
  expect(back.textContent).toBe("回讨伐");
  expect(back.dataset.kind).toBe("go");
  back.click();
  expect(go).toHaveBeenCalledWith("gamehunt");
});
it.each([
  ["hunt", "gamehunt", "退出讨伐", "接着打", "回讨伐"],
  ["mixed", "gamemap", "退出这一关", "接着做", "回地图"],
])("uses the %s exit and remembers the origin", async (source, returnTo, exit, stay, back) => {
  const { find, button, go, local } = await play({ source, returnTo });
  const leave = find(".pk-drill-exit");
  expect(leave.getAttribute("aria-label")).toBe(exit);
  leave.click();
  expect(button(stay)?.getAttribute("aria-label")).toBe(stay);
  const quit = button("先放着，" + back)!;
  expect(quit.getAttribute("aria-label")).toBe(quit.textContent);
  const dialog = find("dialog") as HTMLDialogElement;
  dialog.close = (value) => {
    dialog.returnValue = value ?? "";
    dialog.dispatchEvent(new Event("close"));
  };
  quit.click();
  expect(go).toHaveBeenCalledWith(returnTo);
  expect(local.drillSaved).toMatchObject({ returnTo, sessionId: "s1" });
});
it.each([
  ["due", "notes", "回笔记本"],
  ["offline", "today", "回营地"],
])("shows retry only for a real session failure (%s)", async (mode, returnTo, label) => {
  const { find, button, go } = await play({ source: "notes", returnTo }, mode);
  const back = find(".pk-drill-empty .pk-btn");
  expect(back.textContent).toBe(label);
  expect(Boolean(button("再试一次"))).toBe(mode === "offline");
  back.click();
  expect(go).toHaveBeenCalledWith(returnTo);
});
it("keeps native keyboard activation on settlement buttons and returns to the hunt", async () => {
  const { finish, button, go, view } = await play({ source: "hunt", returnTo: "gamehunt" });
  expect((await finish()).backLabel).toBe("回讨伐");
  const back = button("回讨伐")!;
  expect(back.closest(".pk-done")).toBeTruthy();
  for (const key of ["Enter", " "]) {
    const event = new KeyboardEvent("keydown", { key, cancelable: true });
    back.dispatchEvent(event);
    view.keydown(event);
    expect(event.defaultPrevented).toBe(false);
  }
  expect(go).not.toHaveBeenCalled();
  back.click();
  expect(go).toHaveBeenCalledWith("gamehunt");
});
it("keeps the real stars and never fills the jar on a failed settlement", async () => {
  const { finish, find } = await play({ source: "notes" }, "failed");
  const summary = await finish();
  expect(summary).toMatchObject({ failed: true, stars: 1, firstFinishToday: false });
  expect(summary.jar).toBeUndefined();
  expect(find(".pk-done-failed").textContent).toContain("结算没记上");
  expect(find('.pk-done-stats [data-tone="star"] b').textContent).toBe("+1");
  expect(find(".pk-done-jar")).toBeNull();
});
it("sends the chosen option only on an explicit explanation request", async () => {
  const { answer, request, button, find } = await play({ source: "notes" });
  await answer(0);
  const calls = () => request.mock.calls.filter(([m]) => m.endsWith(".explain"));
  expect(calls()).toHaveLength(0);
  button("讲给我听")!.click();
  await vi.waitFor(() =>
    expect(find(".pk-sheet-copy .pkp-lecture").textContent).toContain("impact"),
  );
  expect(calls()).toHaveLength(1);
  expect(calls()[0][1]).toMatchObject({ itemId: "q1", sessionId: "s1", yours: "in" });
});
it("renders the question type above the stem and uses vector stars", async () => {
  const { find } = await play({ source: "notes" });
  const [type, stem] = find(".pk-drill-q").children;
  expect(type.classList.contains("pk-drill-kicker")).toBe(true);
  expect(type.textContent).toContain("单选");
  expect(stem.classList.contains("pk-drill-stem")).toBe(true);
  expect(stem.textContent).toBe("impact ___ business");
  expect(find(".pk-drill-options")).toBeTruthy();
  expect(find(".pk-drill-stars svg")).toBeTruthy();
  expect(find(".pk-drill-stars").textContent).not.toMatch(/[⭐🌟✨]/);
});

it("counts completed sets instead of stars for the demo jar", async () => {
  vi.useFakeTimers();
  try {
    const { done } = await play({
      demo: true,
      items: [
        structuredClone(DRILL_FIXTURES.choice),
        { ...structuredClone(DRILL_FIXTURES.choice), itemId: "q2" },
      ],
    });
    await vi.advanceTimersByTimeAsync(16000);
    expect(done.mock.calls[0][1]?.jar).toMatchObject({ today: 2, goal: 2, unit: "sets" });
  } finally {
    vi.useRealTimers();
  }
});
it("keeps drill and reward code free of device probes and animation frame loops", () => {
  for (const file of ["drill.ts", "reward.ts"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    expect(source).not.toMatch(
      /deviceMemory|hardwareConcurrency|matchMedia\(\s*['"](prefers-reduced|\(prefers-reduced)|requestAnimationFrame|#58cc02|owl|feather bold/i,
    );
  }
});
