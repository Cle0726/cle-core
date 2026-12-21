// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createExamMode } from "./exam.ts";
import type { StudyGameHost } from "./types.ts";

const key = "pinkie.exam.draft.attempt";
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  document.body.replaceChildren();
});

async function setup(remainingMs = 60000, answers: Record<string, number> = {}) {
  vi.useFakeTimers();
  const host = document.createElement("div");
  host.id = "pinkie-study-desk";
  document.body.append(host);
  const paper = {
    paperId: "p",
    title: "真题",
    open: true,
    openAttemptId: "attempt",
    openRemainingMs: remainingMs,
  };
  const faults = { save: false, submit: false, hold: Promise.resolve() };
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === "exam.papers") {
      return { real: [paper], papers: [] };
    }
    if (method === "exam.start") {
      return {
        attemptId: "attempt",
        remainingMs,
        durationMs: 7200000,
        endsAt: Date.now() + remainingMs,
        answers,
        savedAt: 200,
        meta: { flags: [], audioTime: 2 },
        paper: {
          sections: [
            {
              id: "vocab",
              title: "Part II",
              items: [{ id: "q", part: "A", kind: "fill", points: 1, prompt: "Fill" }],
            },
          ],
        },
      };
    }
    if (method === "exam.save") {
      await faults.hold;
      if (faults.save) {
        throw new Error("offline");
      }
      return { savedAt: Date.now() };
    }
    if (method === "exam.submit") {
      if (faults.submit) {
        throw new Error("offline");
      }
      return { attemptId: params?.attemptId };
    }
    if (method === "exam.result") {
      return { status: "grading" };
    }
    return {};
  });
  const game = { call, toast: vi.fn(), art: () => "" } as unknown as StudyGameHost;
  const page = await createExamMode({ game }).mountExam(host);
  const click = (label: string, scope: ParentNode = host) => {
    const button = Array.from(scope.querySelectorAll("button")).find(
      (b) => b.textContent === label,
    );
    expect(button, label).toBeDefined();
    button!.click();
  };
  const calls = (method: string) =>
    call.mock.calls.filter(([name]) => name === method).map(([, params]) => params);
  click("接着考", host.querySelector(".pke-resume")!);
  await vi.advanceTimersByTimeAsync(0);
  return { host, click, calls, faults, page };
}

it("resumes at zero, extends, pauses on sleep, waits for save and confirms abandon", async () => {
  const { host, click, calls, faults, page } = await setup(0);
  expect(host.querySelector(".pke-timeup")).not.toBeNull();
  click("加时 15 分钟");
  await vi.advanceTimersByTimeAsync(0);
  vi.setSystemTime(Date.now() + 10800000);
  await vi.advanceTimersByTimeAsync(1000);
  expect(host.querySelector(".pke-pause-ov")).not.toBeNull();
  expect(host.querySelector(".pke-timer b")?.textContent).toBe("15:00");
  expect(calls("exam.save").at(-1)).toMatchObject({ paused: true, remainingMs: 900000 });
  const wait = Promise.withResolvers<void>();
  faults.hold = wait.promise;
  click("离开考场");
  await vi.advanceTimersByTimeAsync(0);
  expect(calls("exam.papers")).toHaveLength(1);
  wait.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(calls("exam.papers")).toHaveLength(2);
  click("放弃");
  click("确认放弃");
  await vi.advanceTimersByTimeAsync(0);
  expect(calls("exam.abandon")).toEqual([{ attemptId: "attempt" }]);
  expect(localStorage.getItem(key)).toBeNull();
  expect(calls("exam.submit")).toHaveLength(0);
  page.unmount?.();
});

it.each([true, false])("restores the latest whole snapshot, local newer = %s", async (local) => {
  localStorage.setItem(
    key,
    JSON.stringify({
      at: local ? 300 : 100,
      answers: local ? {} : { q: 0 },
      flags: ["q"],
      audioTime: 15,
    }),
  );
  const { click, calls, page } = await setup(60000, local ? { q: 0 } : {});
  click("暂停");
  await vi.advanceTimersByTimeAsync(0);
  expect(calls("exam.save")[0]?.answers).toEqual({});
  expect(calls("exam.save")[0]?.meta).toMatchObject({
    flags: local ? ["q"] : [],
    audioTime: local ? 15 : 2,
  });
  page.unmount?.();
});

it.each(["暂离", "交卷"])(
  "retains the draft when saving fails during %s and allows retry",
  async (action) => {
    const { host, click, calls, faults, page } = await setup();
    faults.save = true;
    click(action);
    host.querySelector<HTMLButtonElement>(".pke-modal .pkg-btn")!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls("exam.save")).toHaveLength(1);
    expect(calls("exam.submit")).toHaveLength(0);
    expect(calls("exam.papers")).toHaveLength(1);
    expect(localStorage.getItem(key)).not.toBeNull();
    expect(host.querySelector(".pke-hall")).not.toBeNull();
    faults.save = false;
    if (action === "交卷") {
      click(action);
    }
    host.querySelector<HTMLButtonElement>(".pke-modal .pkg-btn")!.click();
    await vi.advanceTimersByTimeAsync(0);
    if (action === "交卷") {
      expect(calls("exam.submit")).toHaveLength(1);
      expect(localStorage.getItem(key)).toBeNull();
    } else {
      expect(calls("exam.papers")).toHaveLength(2);
    }
    page.unmount?.();
  },
);

it("keeps the time-up choice and draft after an explicit submission fails", async () => {
  const { host, click, calls, faults, page } = await setup(1000);
  await vi.advanceTimersByTimeAsync(1000);
  expect(calls("exam.submit")).toHaveLength(0);
  faults.submit = true;
  click("立即交卷");
  await vi.advanceTimersByTimeAsync(0);
  expect(calls("exam.submit")).toHaveLength(1);
  expect(calls("exam.result")).toHaveLength(0);
  expect(localStorage.getItem(key)).not.toBeNull();
  expect(host.querySelector(".pke-timeup")).not.toBeNull();
  page.unmount?.();
});
