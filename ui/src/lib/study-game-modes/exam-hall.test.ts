// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createExamHall, type ExamHallDeps, type ExamHallMetaSnapshot } from "./exam-hall.ts";

function buildHallDeps(
  rootEl: HTMLElement,
  call = vi.fn(),
  storeMap = new Map<string, ExamHallMetaSnapshot>(),
): {
  deps: ExamHallDeps;
  getTimerHooks: () => { autoSave: () => void; tick: () => void } | null;
  advanceNow: (ms: number) => void;
} {
  let nowMs = 1_700_000_000_000;
  let timerHooks: { autoSave: () => void; tick: () => void } | null = null;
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
  const btn = (label: string, cls?: string, onClick?: (event: MouseEvent) => void) => {
    const b = el("button", cls, label);
    b.type = "button";
    if (onClick) {
      b.addEventListener("click", onClick);
    }
    return b;
  };
  const deps: ExamHallDeps = {
    doc: document,
    win: window,
    now: () => nowMs,
    G: () => ({ call }),
    desk: () => ({ motion: { reduced: true } }),
    root: () => rootEl,
    el,
    btn,
    PART_ZH: { vocab: "词汇与结构" },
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
    tts: { stop: vi.fn(), play: vi.fn().mockResolvedValue(true) },
    store: {
      get: (key) => storeMap.get(key) ?? null,
      set: (key, value) => {
        storeMap.set(key, value as ExamHallMetaSnapshot);
      },
      del: (key) => {
        storeMap.delete(key);
      },
    },
    mmss: (ms) => {
      const s = Math.max(0, Math.round(ms / 1000));
      return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    },
    clock: () => "12:00:00",
    startTimers: (hooks) => {
      timerHooks = hooks;
      return () => {
        timerHooks = null;
      };
    },
  };
  return {
    deps,
    getTimerHooks: () => timerHooks,
    advanceNow: (ms) => {
      nowMs += ms;
    },
  };
}

describe("K6 study-game-modes exam-hall", () => {
  let rootEl: HTMLDivElement;

  beforeEach(() => {
    rootEl = document.createElement("div");
    rootEl.id = "pinkie-study-desk";
    document.body.append(rootEl);
  });

  afterEach(() => {
    rootEl.remove();
  });

  it("records MCQ answers, saves local draft, auto-pauses on sleep jump, and submits cleanly", async () => {
    const storeMap = new Map<string, ExamHallMetaSnapshot>();
    const call = vi.fn().mockImplementation(async (method: string) => {
      if (method === "exam.save") {
        return { savedAt: 1_700_000_050_000 };
      }
      if (method === "exam.submit") {
        return { attemptId: "att-hall-1" };
      }
      return {};
    });
    const { deps, getTimerHooks, advanceNow } = buildHallDeps(rootEl, call, storeMap);
    const openHall = createExamHall(deps);
    const onDone = vi.fn();

    const handle = openHall({
      onDone,
      start: {
        attemptId: "att-hall-1",
        title: "2024.06 仿真卷",
        remainingMs: 30 * 60_000,
        paper: {
          kind: "sim",
          sections: [
            {
              id: "vocab",
              title: "Part II Vocabulary",
              timeMin: 20,
              items: [
                {
                  id: "q1",
                  part: "A",
                  kind: "mcq",
                  no: 1,
                  points: 2,
                  prompt: "Pick A or B",
                  options: ["Option A", "Option B"],
                },
              ],
            },
          ],
        },
      },
    });

    expect(rootEl.dataset.exam).toBe("on");
    // Answer q1 with option 1 ("Option B")
    const opts = rootEl.querySelectorAll<HTMLButtonElement>(".pke-opt");
    opts[1]?.click();
    expect(storeMap.get("pinkie.exam.draft.att-hall-1")?.answers).toEqual({ q1: 1 });
    expect(rootEl.querySelector(".pke-card__stat")?.textContent).toContain("已答 1 / 1");

    // Sleep jump (>15s) automatically pauses without consuming countdown
    advanceNow(25_000);
    getTimerHooks()?.tick();
    expect(rootEl.querySelector(".pke-pause-ov")).not.toBeNull();
    // Resume via Escape
    handle?.escape();
    expect(rootEl.querySelector(".pke-pause-ov")).toBeNull();

    // Open submit confirmation and submit
    rootEl.querySelector<HTMLButtonElement>(".pke-submit")?.click();
    const confirmBtn = rootEl.querySelector<HTMLButtonElement>(".pke-modal .pkg-btn");
    confirmBtn?.click();

    await vi.waitFor(() => {
      expect(onDone).toHaveBeenCalledWith("att-hall-1", false);
    });
    expect(storeMap.has("pinkie.exam.draft.att-hall-1")).toBe(false);
    expect(rootEl.querySelector(".pke-hall")).toBeNull();
  });

  it("shows time-up modal on entry when remainingMs is 0 and allows extending by 15 minutes", () => {
    const call = vi.fn().mockResolvedValue({ savedAt: 1_700_000_010_000 });
    const { deps } = buildHallDeps(rootEl, call);
    const openHall = createExamHall(deps);

    const handle = openHall({
      start: {
        attemptId: "att-timeup",
        remainingMs: 0,
        paper: {
          kind: "sim",
          sections: [
            {
              id: "vocab",
              title: "Part II",
              items: [{ id: "q1", part: "A", kind: "fill", no: 1, points: 1, prompt: "Fill" }],
            },
          ],
        },
      },
    });

    expect(rootEl.querySelector(".pke-timeup")).not.toBeNull();
    const extBtn = [...rootEl.querySelectorAll<HTMLButtonElement>(".pke-timeup button")].find(
      (b) => b.textContent === "加时 15 分钟",
    );
    extBtn?.click();
    expect(rootEl.querySelector(".pke-timeup")).toBeNull();
    expect(rootEl.querySelector(".pke-timer b")?.textContent).toBe("15:00");

    handle?.close({ silent: true });
  });
});
