// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createExamReview, type ExamReviewDeps } from "./exam-review.ts";

function buildDeps(rootEl: HTMLElement, call = vi.fn()): ExamReviewDeps {
  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };
  const btn = (label: string, cls?: string, onClick?: () => void) => {
    const b = el("button", cls, label);
    b.type = "button";
    if (onClick) {
      b.addEventListener("click", onClick);
    }
    return b;
  };
  return {
    doc: document,
    G: () => ({ call }),
    desk: () => ({ motion: { reduced: true }, backName: () => "回今日", go: vi.fn() }),
    root: () => rootEl,
    el,
    btn,
    PART_ZH: { vocab: "词汇与结构", writing: "写作" },
    ROMAN: ["I", "II", "III", "IV", "V"],
    LETTERS: "ABCDEFGHIJ",
    fmtScore: (n) => String(Math.round(n * 10) / 10),
    latin: (node) => node,
    parseTermList: () => [],
    parseTermExamples: () => [],
    groupTermRows: (list) =>
      list.map((entry, idx) => ({ no: entry.no, slots: [{ it: entry, idx, no: entry.no }] })),
    createWritingForm: () => ({ node: el("div", "pke-wr"), hasForm: false }),
    makeRecordBar: () => el("div", "pke-record"),
    tts: { stop: vi.fn() },
    renderLectureNode: (text, mode) => {
      const d = el("div", "pkp-lecture", `${mode ?? "full"}:${text}`);
      return d;
    },
  };
}

describe("K6 study-game-modes exam-review", () => {
  let rootEl: HTMLDivElement;

  beforeEach(() => {
    rootEl = document.createElement("div");
    rootEl.id = "pinkie-study-desk";
    document.body.append(rootEl);
  });

  afterEach(() => {
    rootEl.remove();
  });

  it("opens full-paper review, switches wrong-only filter, loads on-demand explanation, and closes on Escape", async () => {
    const call = vi.fn().mockResolvedValue({ text: "详细考点解析" });
    const deps = buildDeps(rootEl, call);
    const api = createExamReview(deps);
    const onReport = vi.fn();

    const handle = api.openReview({
      onReport,
      review: {
        attemptId: "att-1",
        title: "2024.06 真题",
        score: 74,
        result: {
          score: 74,
          sections: [{ id: "vocab", score: 10, max: 15 }],
        },
        sections: [
          {
            id: "vocab",
            title: "Part II Vocabulary",
            items: [
              {
                id: "q1",
                part: "A",
                kind: "mcq",
                no: 1,
                prompt: "Choose the right word.",
                options: ["alpha", "beta"],
                answer: 0,
                given: 0,
                correct: true,
                key: "A",
                why: "Correct match",
              },
              {
                id: "q2",
                part: "A",
                kind: "mcq",
                no: 2,
                prompt: "Missed question.",
                options: ["cat", "dog"],
                answer: 1,
                given: 0,
                correct: false,
                key: "B",
                givenText: "A",
                why: "Should be B",
              },
            ],
          },
        ],
      },
    });

    expect(rootEl.dataset.exam).toBe("on");
    expect(rootEl.querySelectorAll(".pke-item.is-review-item").length).toBe(2);

    // Filter to wrong-only -> only q2 stays visible
    const filterBtns = rootEl.querySelectorAll<HTMLButtonElement>(".pke-rev-fbtn");
    filterBtns[1]?.click();
    expect(rootEl.querySelectorAll(".pke-item.is-review-item").length).toBe(1);
    expect(rootEl.querySelector(".pke-item")?.getAttribute("data-item")).toBe("q2");

    // Request on-demand explanation
    const explainBtn = rootEl.querySelector<HTMLButtonElement>(".pke-rev-act button");
    explainBtn?.click();
    await vi.waitFor(() => {
      expect(rootEl.querySelector(".pkp-lecture")?.textContent).toBe("full:详细考点解析");
    });
    expect(call).toHaveBeenCalledWith("exam.explain", { attemptId: "att-1", itemId: "q2" }, 260000);

    // Escape closes overlay and calls onReport
    rootEl
      .querySelector(".pke-hall")
      ?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    expect(onReport).toHaveBeenCalledTimes(1);
    expect(rootEl.querySelector(".pke-hall")).toBeNull();
    expect(rootEl.dataset.exam).toBeUndefined();
    handle?.close();
  });

  it("renders score report with quick-launch review buttons and jump-to-miss triggers", () => {
    const deps = buildDeps(rootEl);
    const api = createExamReview(deps);
    const onReview = vi.fn();

    const box = api.report(
      rootEl,
      {
        title: "2024.06 真题",
        score: 72,
        summary: { right: 40, wrong: 8, blank: 2 },
        sections: [{ id: "vocab", score: 12, max: 15 }],
        explained: [
          { id: "q2", no: 2, section: "vocab", stem: "Missed stem", yours: "A", standard: "B" },
        ],
        notes: {
          writing_1: { score: 12, reason: "结构清晰", standard: "Sample essay", source: "local" },
        },
        review: { text: "稳过线以上，继续保持。" },
      },
      { onReview },
    );

    expect(box.textContent).toContain("稳过线以上");
    expect(box.querySelector(".pke-note b")?.textContent).toBe("作文");
    box.querySelector<HTMLButtonElement>(".pke-miss__go")?.click();
    expect(onReview).toHaveBeenCalledWith({ filter: "all", jumpId: "q2" });
  });
});
