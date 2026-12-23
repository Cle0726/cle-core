import { afterEach, describe, expect, it, vi } from "vitest";
import { createDeskKit, createStudyDeskController } from "./index.ts";
import type { StudyDeskRequestFn } from "./index.ts";

const QUESTIONS = [
  { id: "q1", q: "1 + 1 = ?", o: ["1", "2"], k: "math", kind: "single" },
  { id: "q2", q: "2 + 2 = ?", o: ["3", "4"], k: "math", kind: "single" },
  { id: "q3", q: "3 + 3 = ?", o: ["6", "7"], k: "math", kind: "single" },
];

function mountDesk(mountInline?: (card: unknown, host: HTMLElement) => void) {
  document.documentElement.dataset.laolaoMode = "learning";
  document.documentElement.setAttribute("data-pinkie-desk-preview", "1");
  const gwRequest = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === "pinkie.learning.desk.set") {
      return { setId: "set-1", title: "加法热身", questions: QUESTIONS };
    }
    if (method === "pinkie.learning.desk.answer") {
      return { correct: true, answer: params?.answer };
    }
    return {};
  });
  const kit = createDeskKit();
  const desk = createStudyDeskController({
    mountInline,
    gwRequest: gwRequest as unknown as StudyDeskRequestFn,
    getSessionKey: () => "agent:learning:main",
    deskKit: () => kit,
    randomId: () => "11111111-1111-4111-8111-111111111111",
  });
  desk.reconcile();
  return { desk, gwRequest };
}

const stageHost = () =>
  document.querySelector<HTMLElement>('#pinkie-study-desk section.view[data-view="stage"]');
const modeIds = () =>
  [...(stageHost()?.querySelectorAll<HTMLButtonElement>(".s-top .modes button") ?? [])].map(
    (b) => b.dataset.mode,
  );
const flush = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

afterEach(() => {
  // isolate:false — the controller persists the workspace to localStorage; don't leak it to other files.
  localStorage.clear();
  document.body.innerHTML = "";
  delete document.documentElement.dataset.pinkieStudyDesk;
  delete document.documentElement.dataset.laolaoMode;
  delete document.documentElement.dataset.themeMode;
  document.documentElement.removeAttribute("data-pinkie-night");
  document.documentElement.removeAttribute("data-pinkie-desk-preview");
  document.documentElement.removeAttribute("data-pinkie-desk-entry");
});

describe("N10 study-desk stage header (legacy stageHeader)", () => {
  it("renders the top bar with back, crumb, clock and built-in modes on the empty stage", () => {
    const { desk } = mountDesk();
    desk.go("stage");
    const top = stageHost()?.querySelector<HTMLElement>(":scope > header.s-top");
    expect(top).not.toBeNull();
    expect(top?.querySelector("button.back")?.getAttribute("aria-label")).toBeTruthy();
    expect(top?.querySelector(".crumb")?.textContent).toBe("舞台 · 学习舞台");
    expect(top?.querySelector(".s-number")).toBeNull();
    expect(top?.querySelector(".segs")).toBeNull();
    expect(top?.querySelector(".clock")?.textContent).toBe("00:00");
    expect(modeIds()).toEqual(["practice", "flashcard", "experiment", "mock"]);
    expect(top?.querySelector('.modes [data-mode="practice"]')?.classList.contains("on")).toBe(
      true,
    );
    // The header sits before the empty-state body, like the legacy layout.
    expect(stageHost()?.firstElementChild).toBe(top);

    const toggle = top?.querySelector<HTMLButtonElement>("button.s-mode-toggle");
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    toggle?.click();
    expect(top?.classList.contains("s-modes-open")).toBe(true);
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    desk.destroy();
  });

  it("lists registered stage modes first, dedupes ids, and switches into them", async () => {
    const { desk } = mountDesk();
    const mounted = vi.fn((host: HTMLElement) => {
      host.append(Object.assign(document.createElement("div"), { className: "learn-body" }));
    });
    desk.registerStageMode("learn", { title: "讲", mount: mounted });
    desk.registerStageMode("flashcard", { title: "卡片", mount: () => {} });
    desk.go("stage");
    expect(modeIds()).toEqual(["learn", "flashcard", "practice", "experiment", "mock"]);
    const learn = stageHost()?.querySelector<HTMLButtonElement>('.modes [data-mode="learn"]');
    expect(learn?.textContent).toBe("讲");

    learn?.click();
    await flush();
    expect(mounted).toHaveBeenCalledTimes(1);
    const host = stageHost();
    expect(host?.querySelector(":scope > header.s-top")).not.toBeNull();
    expect(host?.querySelector(".learn-body")).not.toBeNull();
    expect(host?.querySelector('.modes [data-mode="learn"]')?.classList.contains("on")).toBe(true);
    expect(host?.querySelector('.modes [data-mode="practice"]')?.classList.contains("on")).toBe(
      false,
    );
    desk.destroy();
  });

  it("shows question number and progress segments once a set is running", async () => {
    const { desk, gwRequest } = mountDesk();
    await desk.startSet();
    await flush();
    expect(gwRequest).toHaveBeenCalledWith(
      "pinkie.learning.desk.set",
      expect.anything(),
      expect.anything(),
    );
    const top = stageHost()?.querySelector<HTMLElement>(":scope > header.s-top");
    expect(top?.querySelector(".crumb")?.textContent).toBe("舞台 · 加法热身");
    expect(top?.querySelector(".s-number")?.textContent).toBe("第 1 题");
    const segs = [...(top?.querySelectorAll(".segs i") ?? [])];
    expect(segs).toHaveLength(3);
    expect(segs[0]?.className).toBe("cur");
    expect(segs[1]?.getAttribute("aria-label")).toBe("第 2 题");
    expect(top?.querySelector(".streak")?.classList.contains("on")).toBe(false);
    expect(top?.querySelector(".clock")?.textContent).toMatch(/^\d{2}:\d{2}$/);
    // Question body still renders below the header.
    expect(stageHost()?.querySelector(".q-text")?.textContent).toBe("1 + 1 = ?");
    desk.destroy();
  });

  it("groups the question, options, submit and hint in layout order", async () => {
    const { desk } = mountDesk();
    await desk.startSet();
    await flush();
    const column = stageHost()?.querySelector(":scope > .qcol");
    expect(column).toBeTruthy();
    expect([...column!.children].map((node) => node.className)).toEqual([
      "q-meta",
      "q-text",
      "opts",
      "conf",
      "confirm confirm-answer",
      "link",
      "say",
    ]);
    expect(column?.querySelectorAll(".opts > li")).toHaveLength(2);
    desk.destroy();
  });

  it("keeps the latest experiment when the previous request resolves late", async () => {
    const mount = vi.fn();
    const { desk, gwRequest } = mountDesk(mount);
    try {
      const first = Promise.withResolvers<{ inline: string }>();
      gwRequest.mockImplementation(async (method, params) => {
        if (method !== "pinkie.learning.practice.open") return {};
        return params?.kind === "memory_lab" ? { inline: "memory" } : first.promise;
      });
      await desk.switchStageMode("experiment");
      stageHost()!.querySelectorAll<HTMLButtonElement>(".inline-tabs button")[1].click();
      await flush();
      first.resolve({ inline: "old" });
      await flush();
      expect(mount).toHaveBeenCalledExactlyOnceWith(
        "memory",
        stageHost()!.querySelector(".desk-inline-slot"),
      );
    } finally {
      desk.destroy();
    }
  });

  it("does not grade a flashcard twice while waiting for the review", async () => {
    const { desk, gwRequest } = mountDesk();
    try {
      gwRequest.mockResolvedValueOnce({
        notes: [{ id: "n", recallId: "r", recallQuestion: "问题", recallAnswer: "答案" }],
      });
      await desk.switchStageMode("flashcard");
      await flush();
      stageHost()!.querySelector<HTMLButtonElement>(".flashcard")!.click();
      const grade = stageHost()!.querySelector<HTMLButtonElement>(".flash-grades button")!;
      grade.click();
      grade.click();
      await flush();
      expect(gwRequest.mock.calls.filter(([m]) => m.endsWith("recall.review"))).toHaveLength(1);
      expect(stageHost()?.textContent).toContain("这一轮复习完成");
    } finally {
      desk.destroy();
    }
  });

  it("grades once per item, ignores held Enter, and ends the set", async () => {
    const { desk, gwRequest } = mountDesk();
    try {
      await desk.startSet();
      for (const [index, question] of QUESTIONS.entries()) {
        const host = stageHost()!;
        expect(host.querySelector(".q-text")?.textContent).toBe(question.q);
        expect(host.querySelector(".side .fig img")).toBeTruthy();
        expect(host.querySelectorAll(".side .ln")).toHaveLength(2);
        host.querySelector<HTMLButtonElement>(".opt")!.click();
        host.querySelector<HTMLButtonElement>(".conf button")!.click();
        const submit = host.querySelector<HTMLButtonElement>(".confirm-answer")!;
        submit.click();
        submit.click();
        await flush();
        submit.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, repeat: true }),
        );
        expect(stageHost()).toBe(host);
        expect(host.querySelectorAll(".opt.answered")).toHaveLength(2);
        expect(gwRequest.mock.calls.filter(([method]) => method.endsWith(".answer"))).toHaveLength(
          index + 1,
        );
        expect(gwRequest).toHaveBeenCalledWith(
          "pinkie.learning.desk.answer",
          expect.objectContaining({ confidence: 40, questionId: question.id }),
          expect.anything(),
        );
        submit.click();
      }
      expect(stageHost()?.querySelector(".summary.on")?.textContent).toContain("答对 3 题");
    } finally {
      desk.destroy();
    }
  });

  it("keeps the clock running after focus moves to the desk chat and back", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"],
    });
    try {
      // Fake performance.now() starts at 0, which the stage reads as "not timing" (activeAt = 0).
      vi.advanceTimersByTime(1);
      const { desk } = mountDesk();
      const started = desk.startSet();
      await vi.advanceTimersByTimeAsync(0);
      await started;
      const clock = () => stageHost()?.querySelector(".s-top .clock")?.textContent;
      await vi.advanceTimersByTimeAsync(2000);
      expect(clock()).toBe("00:02");

      desk.toggleChat(true);
      await vi.advanceTimersByTimeAsync(5000);
      expect(clock()).toBe("00:02");

      const stagePage = desk.pages().find((p) => p.view === "stage");
      expect(stagePage).toBeTruthy();
      desk.focusPane(stagePage?.id ?? "");
      await vi.advanceTimersByTimeAsync(3000);
      expect(clock()).toBe("00:05");
      desk.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("marks the progress cell and streak in place after answering", async () => {
    const { desk } = mountDesk();
    await desk.startSet();
    await flush();
    if (!desk.local) {
      throw new Error("Expected the mounted desk to expose its local state");
    }
    const stage = (desk.local() as unknown as { stage?: { streak: number } }).stage;
    expect(stage).toBeTruthy();
    if (stage) {
      stage.streak = 1;
    }
    const host = stageHost();
    host?.querySelector<HTMLButtonElement>(".opts button")?.click();
    host?.querySelector<HTMLButtonElement>("button.confirm-answer")?.click();
    await flush();

    const seg = host?.querySelector(".s-top .segs i");
    expect(seg?.className).toBe("ok");
    expect(seg?.getAttribute("aria-label")).toBe("第 1 题答对");
    expect(seg?.querySelector("svg")).not.toBeNull();
    const streak = host?.querySelector(".s-top .streak");
    expect(streak?.classList.contains("on")).toBe(true);
    expect(streak?.textContent).toBe("连对 2");
    desk.destroy();
  });
});

it("keeps the submitted option selected until grading finishes", async () => {
  const { desk, gwRequest } = mountDesk();
  try {
    await desk.startSet();
    await flush();
    const host = stageHost()!;
    const [first, second] = host.querySelectorAll<HTMLButtonElement>(".opts button");
    gwRequest.mockResolvedValueOnce({ correct: false, answer: second.dataset.option });
    first.click();
    host.querySelector<HTMLButtonElement>(".confirm-answer")!.click();
    expect(second.disabled).toBe(true);
    second.click();
    await flush();
    expect(first.classList.contains("sel")).toBe(true);
    expect(first.classList.contains("no")).toBe(true);
    expect(second.classList.contains("rev")).toBe(true);
    expect(second.classList.contains("sel")).toBe(false);
  } finally {
    desk.destroy();
  }
});

it("allows a new choice and retry after grading fails", async () => {
  const { desk, gwRequest } = mountDesk();
  try {
    await desk.startSet();
    await flush();
    const host = stageHost()!;
    const [first, second] = host.querySelectorAll<HTMLButtonElement>(".opts button");
    const submit = host.querySelector<HTMLButtonElement>(".confirm-answer")!;
    gwRequest.mockRejectedValueOnce(new Error("grading failed"));
    first.click();
    submit.click();
    await flush();
    expect(host.querySelector(".say")?.textContent).toContain("grading failed");
    second.click();
    submit.click();
    await flush();
    expect(second.classList.contains("ok")).toBe(true);
  } finally {
    desk.destroy();
  }
});
