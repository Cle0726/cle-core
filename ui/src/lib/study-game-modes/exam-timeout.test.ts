// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createExamMode } from "./exam.ts";
import type { StudyGameHost } from "./types.ts";

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  localStorage.clear();
});

function start(seconds = 1) {
  vi.useFakeTimers();
  const root = document.body.appendChild(document.createElement("div"));
  root.id = "pinkie-study-desk";
  const call = vi.fn(async (method: string): Promise<unknown> => {
    if (method === "exam.save") {
      return { savedAt: Date.now() };
    }
    if (method === "exam.submit") {
      return { attemptId: "a", status: "grading" };
    }
    return { status: "open" };
  });
  const onDone = vi.fn();
  const exam = createExamMode({ game: { call } as unknown as StudyGameHost });
  exam.openHall({
    start: {
      attemptId: "a",
      endsAt: Date.now() + seconds * 1000,
      paper: {
        sections: [
          {
            id: "one",
            title: "One",
            timeMin: 1,
            items: [{ id: "q", part: "A", kind: "choice", points: 1, options: ["A", "B"] }],
          },
        ],
      },
    },
    onDone,
  });
  const click = (selector: string) => root.querySelector<HTMLButtonElement>(selector)!.click();
  click(".pke-opt");
  const retry = async () => {
    click(".pke-submit");
    click(".pke-modal .pkg-btn");
    await vi.advanceTimersByTimeAsync(0);
  };
  const draft = () => localStorage.getItem("pinkie.exam.draft.a");
  return { root, call, onDone, retry, draft };
}

it.each(["save", "submit", "wrong-receipt"])(
  "keeps the draft and allows retry when time expires with a failed %s",
  async (fault) => {
    const { root, call, onDone, retry, draft } = start();
    if (fault !== "save") {
      call.mockResolvedValueOnce({ savedAt: Date.now() });
    }
    if (fault === "wrong-receipt") {
      call.mockResolvedValueOnce({ attemptId: "other", status: "grading" });
    } else {
      call.mockRejectedValueOnce(new Error("offline"));
    }
    await vi.advanceTimersByTimeAsync(1000);
    if (fault === "save") {
      expect(call.mock.calls.map(([method]) => method)).toEqual(["exam.save"]);
    }
    expect(onDone).not.toHaveBeenCalled();
    expect(draft()).toContain('"q":0');
    expect(localStorage.getItem("pinkie.exam.last")).toBeNull();
    expect(root.querySelector(".pke-save")?.getAttribute("data-err")).toBe("1");
    expect(root.querySelector<HTMLElement>(".pke-body")?.inert).toBe(true);
    await retry();
    expect(onDone).toHaveBeenCalledOnce();
    expect(draft()).toBeNull();
  },
);

it("rechecks an ambiguous timeout receipt before saving or submitting again", async () => {
  const { call, onDone, retry, draft } = start();
  call
    .mockResolvedValueOnce({ savedAt: Date.now() })
    .mockRejectedValueOnce(new Error("lost submit reply"))
    .mockRejectedValueOnce(new Error("still offline"))
    .mockResolvedValueOnce({ status: "done", attemptId: "a" });
  await vi.advanceTimersByTimeAsync(1000);
  expect(onDone).not.toHaveBeenCalled();
  expect(draft()).not.toBeNull();
  await retry();
  expect(call.mock.calls.map(([method]) => method)).toEqual([
    "exam.save",
    "exam.submit",
    "exam.result",
    "exam.result",
  ]);
  expect(onDone).toHaveBeenCalledOnce();
  expect(draft()).toBeNull();
});

it("serializes the final save behind a pending autosave at the deadline", async () => {
  const { root, call, onDone } = start(16);
  let release!: () => void;
  call.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ savedAt: Date.now() });
      }),
  );
  await vi.advanceTimersByTimeAsync(15000);
  root.querySelectorAll<HTMLButtonElement>(".pke-opt")[1].click();
  await vi.advanceTimersByTimeAsync(1000);
  expect(call).toHaveBeenCalledTimes(1);
  release();
  await vi.advanceTimersByTimeAsync(1000);
  expect(call).toHaveBeenNthCalledWith(2, "exam.save", { attemptId: "a", answers: { q: 1 } });
  expect(call).toHaveBeenNthCalledWith(3, "exam.submit", { attemptId: "a" });
  expect(onDone).toHaveBeenCalledWith("a", true);
});

it("accepts grading from the attempt-scoped read when the submit reply is lost", async () => {
  const { call, onDone, draft } = start();
  call
    .mockResolvedValueOnce({ savedAt: Date.now() })
    .mockRejectedValueOnce(new Error("reply lost"))
    .mockResolvedValueOnce({ status: "grading" });
  await vi.advanceTimersByTimeAsync(1000);
  expect(call).toHaveBeenLastCalledWith("exam.result", { attemptId: "a" });
  expect(onDone).toHaveBeenCalledWith("a", true);
  expect(draft()).toBeNull();
});

it("checks a manual submit when the reply is lost across the deadline", async () => {
  const { call, onDone, retry, draft } = start();
  let reject!: (error: Error) => void;
  call
    .mockResolvedValueOnce({ savedAt: Date.now() })
    .mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    )
    .mockResolvedValueOnce({ status: "done", attemptId: "a" });
  await retry();
  await vi.advanceTimersByTimeAsync(1000);
  reject(new Error("reply lost"));
  await vi.advanceTimersByTimeAsync(1000);
  expect(call.mock.calls.map(([method]) => method)).toEqual([
    "exam.save",
    "exam.submit",
    "exam.result",
  ]);
  expect(onDone).toHaveBeenCalledOnce();
  expect(draft()).toBeNull();
});
