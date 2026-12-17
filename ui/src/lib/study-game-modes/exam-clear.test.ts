// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createExamMode } from "./exam.ts";
import type { StudyGameHost } from "./types.ts";

it("sends a cleared answer as a deletion without overwriting other devices' answers", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  root.id = "pinkie-study-desk";
  const drafts = new Map<string, string>();
  const call = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ savedAt: 9 });
  const exam = createExamMode({
    game: { call } as unknown as StudyGameHost,
    now: () => 4,
    storage: {
      getItem: (key) => drafts.get(key) ?? null,
      setItem: (key, value) => drafts.set(key, value),
      removeItem: (key) => drafts.delete(key),
    },
  });
  const open = (savedAt: number, answers: Record<string, string>) =>
    exam.openHall({
      start: {
        attemptId: "sample",
        savedAt,
        answers,
        endsAt: 60000,
        paper: {
          sections: [
            {
              id: "writing",
              title: "Writing",
              timeMin: 1,
              items: [{ id: "essay", part: "A", kind: "writing", points: 1 }],
            },
          ],
        },
      },
    });
  const input = () => root.querySelector<HTMLTextAreaElement>(".pke-write")!;
  const edit = (text: string) => {
    input().value = text;
    input().dispatchEvent(new Event("input"));
  };
  let hall = open(1, { essay: "old", other: "first" });
  try {
    edit("");
    hall?.close();
    expect(call).toHaveBeenCalledWith("exam.save", {
      attemptId: "sample",
      answers: { essay: null },
    });
    await Promise.resolve();
    // Another device saved a different key while offline. Its newer timestamp isn't an ack.
    hall = open(8, { essay: "old", other: "second" });
    expect(input().value).toBe("");
    hall?.close();
    expect(call.mock.lastCall?.[1].answers).toEqual({ essay: null });
    await Promise.resolve();
    const key = "pinkie.exam.draft.sample";
    expect(JSON.parse(drafts.get(key)!).pending).toEqual({});
    hall = open(9, { essay: "new" });
    expect(input().value).toBe("new");
    hall?.close();
    await Promise.resolve();

    // Legacy full snapshots have no per-key edits. Never revive an older local answer.
    drafts.set(key, JSON.stringify({ answers: { essay: "stale" }, at: 5 }));
    hall = open(10, {});
    expect(input().value).toBe("");
  } finally {
    hall?.close();
    root.remove();
  }
});
