// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createExamMode } from "./exam.ts";
import type { StudyGameHost } from "./types.ts";

it.each(["failed", "pending", "edited", "missing-ack"])(
  "keeps the draft when a save is %s at manual submit",
  async (mode) => {
    vi.useFakeTimers();
    const root = document.body.appendChild(document.createElement("div"));
    root.id = "pinkie-study-desk";
    const drafts = new Map<string, string>();
    const call = vi.fn().mockResolvedValue({ savedAt: Date.now() });
    const exam = createExamMode({
      game: { call } as unknown as StudyGameHost,
      storage: {
        getItem: (k) => drafts.get(k) ?? null,
        setItem: (k, v) => drafts.set(k, v),
        removeItem: (k) => drafts.delete(k),
      },
    });
    const hall = exam.openHall({
      start: {
        attemptId: "sample",
        endsAt: Date.now() + 60000,
        paper: {
          kind: "mock",
          sections: [
            {
              id: "one",
              title: "One",
              timeMin: 1,
              items: [{ id: "q", part: "A", kind: "choice", points: 1, options: ["Yes", "No"] }],
            },
          ],
        },
      },
    });
    const submit = () => {
      root.querySelector<HTMLButtonElement>(".pke-submit")!.click();
      root.querySelector<HTMLButtonElement>(".pke-modal .pkg-btn")!.click();
    };
    try {
      root.querySelector<HTMLButtonElement>(".pke-opt")!.click();
      let release!: () => void;
      if (mode === "pending") {
        call.mockImplementationOnce(
          () =>
            new Promise<void>((resolve) => {
              release = resolve;
            }),
        );
        await vi.advanceTimersByTimeAsync(15000);
      } else if (mode === "failed") {
        call.mockRejectedValueOnce(new Error("offline"));
      } else if (mode === "missing-ack") {
        call.mockResolvedValueOnce({});
      }
      submit();
      if (mode === "edited") {
        root.querySelectorAll<HTMLButtonElement>(".pke-opt")[1].click();
      }
      await vi.advanceTimersByTimeAsync(0);
      expect(call.mock.calls.map(([method]) => method)).toEqual(["exam.save"]);
      expect(drafts.get("pinkie.exam.draft.sample")).toContain(
        mode === "edited" ? '"q":1' : '"q":0',
      );
      const pending = JSON.parse(drafts.get("pinkie.exam.draft.sample")!).pending;
      expect(pending).toEqual({ q: mode === "edited" ? 1 : 0 });
      if (mode === "pending") {
        release();
        await vi.advanceTimersByTimeAsync(0);
      }
      submit();
      await vi.advanceTimersByTimeAsync(0);
      expect(call.mock.calls.map(([method]) => method)).toEqual([
        "exam.save",
        "exam.save",
        "exam.submit",
      ]);
      expect(drafts.has("pinkie.exam.draft.sample")).toBe(false);
    } finally {
      hall?.close();
      root.remove();
      vi.useRealTimers();
    }
  },
);
