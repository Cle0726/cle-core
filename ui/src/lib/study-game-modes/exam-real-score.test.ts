// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createExamMode } from "./exam.ts";
import type { StudyGameHost } from "./types.ts";

it("rejects a blank real score, accepts an explicit zero and hides the completed form", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  let done = false;
  const call = vi.fn(async (method: string, params?: { score: number }) => {
    if (method === "boss.state") {
      return { daysLeft: 0, phase: done ? "done" : "final" };
    }
    if (method === "boss.realScore") {
      done = true;
      return { score: params?.score, passed: false };
    }
    return { papers: [] };
  });
  const game = { call, toast: vi.fn(), art: () => "" } as unknown as StudyGameHost;
  const page = await createExamMode({ game }).mountExam(host);
  try {
    const input = host.querySelector<HTMLInputElement>(".pke-real input")!;
    const button = host.querySelector<HTMLButtonElement>(".pke-real button")!;
    button.click();
    expect(done).toBe(false);
    expect(document.activeElement).toBe(input);
    input.value = "0";
    button.click();
    expect(call).toHaveBeenCalledWith("boss.realScore", { exam: "pretco-b", score: 0 });
    await vi.waitFor(() => expect(host.querySelector(".pke-real input")).toBeNull());
    expect(host.querySelector(".pke-real")?.textContent).toContain("已记录");
  } finally {
    page.unmount?.();
    host.remove();
  }
});
