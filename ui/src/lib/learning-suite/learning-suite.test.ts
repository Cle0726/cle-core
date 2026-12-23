import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEVICES,
  applyDevicePatchBatched,
  createDeviceState,
  deviceContext,
  deviceResult,
  normalizeDevice,
  saveDeviceState,
  zenerResult,
  type DeviceLabState,
  type DeviceRecord,
} from "./devices-engine.ts";
import {
  LEARNING_EXPLORE_CONCEPTS,
  computeTimingWave,
  evalLogicTree,
  fillSequenceTemplate,
  formatExploreUnit,
} from "./explore.ts";
import {
  buildInlineJournalKey,
  extractInlineRefsFromMessages,
  formatInlineOptionText,
  isValidInlineRef,
  looksLikeCodeSnippet,
  mergeInlineState,
} from "./inline.ts";
import {
  computeLibraryChapterRange,
  createLearningLibraryController,
  encodeLibraryBytesBase64,
  formatLibraryAuthorLabel,
  formatLibraryBookTypeLabel,
} from "./library.ts";
import {
  LEARNING_PRACTICE_LABS,
  countEnglishWords,
  createLearningPracticeDialog,
  formatMockExamCountdown,
  plotPracticeSamplesSvg,
} from "./practice.ts";
import {
  createLearningReminderController,
  formatReminderDayLabel,
  sortReminderExams,
} from "./reminder.ts";
import {
  buildLearningExplainPrompt,
  buildLearningNextQuestionPrompt,
  extractLearningActivityItems,
  formatLearningAnswerLabel,
  isInternalLearningControlMessage,
  resolveLearningItemPhase,
} from "./stage.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const cssPath = path.resolve(here, "../../styles/learning-suite.css");

afterEach(() => {
  document.body.innerHTML = "";
  delete document.documentElement.dataset.laolaoMode;
  delete document.documentElement.dataset.pinkieStudyDesk;
});

describe("K6-23c learning-suite", () => {
  it("models Zener, 74LS138, 74LS151, 74LS161A, and illustrated guides faithfully", () => {
    expect(Object.keys(DEVICES)).toEqual(["zener", "decoder138", "mux151", "counter161"]);

    const z = zenerResult({ Vin: 12, R: 330, RL: 1000, Vz: 5.1, Izmin: 1, Pmax: 0.5, PRmax: 0.5 });
    expect(z.regulated).toBe(true);
    expect(z.region).toBe("稳压区");
    expect(z.Vo).toBeCloseTo(5.1, 4);

    const dec = deviceResult("decoder138", { A: 1, B: 0, C: 1, G1: 1, G2A: 0, G2B: 0 }, 0, [5]);
    expect(dec).toMatchObject({ enabled: true, selected: 5, F: 1 });

    const mux = deviceResult("mux151", { A: 1, B: 0, C: 0, G: 0, D1: 1 });
    expect(mux).toMatchObject({ enabled: true, selected: 1, Y: 1, W: 0 });

    const norm = normalizeDevice({
      kind: "device_lab",
      topic: "计数器测试",
      visual: { device: "counter161", initial: 14 },
    });
    const initState = createDeviceState(norm) as DeviceLabState;
    const rec: DeviceRecord = {
      id: "c1",
      kind: "device_lab",
      definition:
        norm.kind === "device_lab"
          ? norm.definition
          : (() => {
              throw new Error("bad");
            })(),
      state: initState,
    };
    const afterTick = saveDeviceState(rec, {
      events: [
        { id: "e1", type: "tick" },
        { id: "e2", type: "tick" },
      ],
    }) as DeviceLabState;
    expect(afterTick.q).toBe(0); // 14 -> 15 -> 0 wrap
    expect(deviceContext({ ...rec, state: afterTick })).toHaveProperty("recent");

    const batched = applyDevicePatchBatched(rec, {
      events: Array.from({ length: 105 }, (_, i) => ({ id: `ev-${i}`, type: "tick" })),
    }) as DeviceLabState;
    expect(batched.q).toBe((14 + 105) % 16);
  });

  it("renders exam countdown reminders without MutationObserver and formats labels", async () => {
    expect(formatReminderDayLabel({ name: "高数", daysLeft: null })).toBe("待定");
    expect(formatReminderDayLabel({ name: "高数", daysLeft: 0 })).toBe("今天");
    expect(formatReminderDayLabel({ name: "高数", daysLeft: -2 })).toBe("已过 2 天");
    expect(formatReminderDayLabel({ name: "高数", daysLeft: 12 })).toBe("12 天");
    expect(
      sortReminderExams([
        { name: "上次月考", daysLeft: -17 },
        { name: "场次待定", daysLeft: null },
        { name: "昨天模考", daysLeft: -1 },
        { name: "下周数学", daysLeft: 7 },
        { name: "今日英语", daysLeft: 0 },
        { name: "专升本", daysLeft: 90 },
        { name: "未定日期", daysLeft: undefined },
      ]).map((e) => e.name),
    ).toEqual(["今日英语", "下周数学", "专升本", "昨天模考", "上次月考", "场次待定", "未定日期"]);

    document.documentElement.dataset.laolaoMode = "learning";
    const bar = document.createElement("div");
    bar.className = "dashboard-header";
    document.body.append(bar);

    const reminder = createLearningReminderController({
      getSessionKey: () => "agent:learning:main",
      findHeaderHost: () => bar,
      request: vi.fn(async () => ({
        exams: [
          { name: "上次月考", daysLeft: -17, date: "2026-12-01" },
          { name: "场次待定", daysLeft: null },
          { name: "下周数学", daysLeft: 7, date: "2026-12-25" },
          { name: "今日英语", daysLeft: 0, date: "2026-12-18" },
        ],
      })),
    });

    reminder.reconcile();
    await vi.waitFor(() => expect(bar.textContent).toContain("今日英语"));
    expect(reminder.getExams().map((e) => e.name)).toEqual([
      "今日英语",
      "下周数学",
      "上次月考",
      "场次待定",
    ]);
    expect(bar.querySelector('[data-nearest="true"]')?.textContent).toBe("今日英语今天");
    expect(document.getElementById("pinkie-learning-reminder")?.getAttribute("aria-label")).toBe(
      "考试倒计时：今日英语 今天，下周数学 7 天，上次月考 已过 17 天，场次待定 待定",
    );
    reminder.destroy();
    expect(document.getElementById("pinkie-learning-reminder")).toBeNull();
  });

  it("manages learning library shelf, companion reader, quote highlighting, and helpers", async () => {
    expect(formatLibraryBookTypeLabel("pdf")).toBe("PDF 教材");
    expect(formatLibraryAuthorLabel("张三, https://example.com")).toBe("张三");
    expect(
      computeLibraryChapterRange(
        { type: "pdf", locations: 100, outline: [{ location: 1 }, { location: 12 }] },
        5,
      ),
    ).toEqual({ start: 1, end: 11 });
    expect(encodeLibraryBytesBase64(new Uint8Array([72, 105]))).toBe("SGk=");

    document.documentElement.dataset.laolaoMode = "learning";
    const split = document.createElement("div");
    split.className = "chat-split-container";
    document.body.append(split);

    const gwRequest = vi.fn(async (method: string) => {
      if (method === "pinkie.learning.library.list") {
        return { books: [{ id: "b1", title: "电路分析", type: "article", locations: 3 }] };
      }
      if (method === "pinkie.learning.library.book") {
        return {
          book: { id: "b1", title: "电路分析", type: "article", locations: 3 },
          locations: [{ location: 1, label: "第 1 节" }],
        };
      }
      if (method === "pinkie.learning.library.range") {
        return { pages: [{ html: "<p>戴维南定理适用于线性含源二端网络。</p>" }] };
      }
      if (method === "pinkie.learning.library.progress") {
        return { book: { id: "b1", title: "电路分析", type: "article", locations: 3 } };
      }
      return {};
    });

    const lib = createLearningLibraryController({
      gwRequest: gwRequest as unknown as NonNullable<
        NonNullable<Parameters<typeof createLearningLibraryController>[0]>["gwRequest"]
      >,
      getSessionKey: () => "agent:learning:main",
    });

    await lib.shelf();
    expect(document.querySelector(".pinkie-library")?.textContent).toContain("电路分析");

    await lib.open("b1", { location: 1, quote: "戴维南定理" });
    expect(document.querySelector(".pinkie-reader mark")?.textContent).toBe("戴维南定理");

    lib.destroy();
    expect(document.querySelector(".pinkie-reader")).toBeNull();
  });

  it("computes explore concepts, logic trees, timing waves, practice helpers, inline & stage protocols", async () => {
    expect(formatExploreUnit(0.0047, "A")).toBe("4.7 mA");
    expect(LEARNING_EXPLORE_CONCEPTS.ohm.compute({ U: 12, R: 1000 }).I).toBeCloseTo(0.012, 6);
    expect(
      LEARNING_EXPLORE_CONCEPTS.subnet.compute({ ip: "192.168.10.34", prefix: 26 }).hosts,
    ).toBe(62);
    expect(
      evalLogicTree(
        {
          op: "or",
          args: [
            {
              op: "and",
              args: [
                { op: "var", name: "A" },
                { op: "var", name: "B" },
              ],
            },
            { op: "not", args: [{ op: "var", name: "C" }] },
          ],
        },
        { A: 1, B: 0, C: 0 },
      ),
    ).toBe(1);
    expect(
      computeTimingWave(
        { device: "jk", clocks: 3 },
        { q0: 0, inputs: { J: [1, 1, 0], K: [0, 1, 1] } },
      ),
    ).toEqual([0, 1, 0, 0]);
    expect(fillSequenceTemplate("SYN, seq={x}, ack={y+1}", { x: 100, y: 200 })).toBe(
      "SYN, seq=100, ack=201",
    );

    expect(LEARNING_PRACTICE_LABS.length).toBe(3);
    expect(countEnglishWords("Don't stop learning, C.le. user-friendly!")).toBe(6);
    expect(formatMockExamCountdown(65_000, 0)).toEqual({ seconds: 65, label: "剩余 1:05" });
    const plotted = plotPracticeSamplesSvg([
      { x: 0, y: 0 },
      { x: 1, y: 5 },
    ]);
    expect(plotted.svg.querySelector("path")?.getAttribute("d")).toMatch(/^M/);

    const dlg = createLearningPracticeDialog({
      rpc: vi.fn(async () => ({ items: [] })) as unknown as NonNullable<
        Parameters<typeof createLearningPracticeDialog>[0]
      >["rpc"],
      mountInline: vi.fn(),
    });
    await dlg.open("agent:learning:main");
    expect(dlg.isOpen()).toBe(true);
    dlg.close();

    // Inline helpers
    expect(
      isValidInlineRef({ v: 1, kind: "quiz", id: "q1", sessionKey: "agent:learning:main" }),
    ).toBe(true);
    expect(
      mergeInlineState({ values: { a: 1 }, events: ["e1"] }, { values: { b: 2 }, events: ["e2"] }),
    ).toEqual({ values: { a: 1, b: 2 }, events: ["e1", "e2"] });
    const opts = [
      { id: "1", label: "选项一" },
      { id: "2", label: "B. 已带标签" },
    ];
    expect(formatInlineOptionText(opts, opts[0])).toBe("A. 选项一");
    expect(formatInlineOptionText(opts, opts[1])).toBe("B. 已带标签");
    expect(looksLikeCodeSnippet("int main() { return 0; }")).toBe(true);
    expect(
      extractInlineRefsFromMessages({
        messages: [
          {
            role: "toolResult",
            toolName: "learning_activity",
            content: JSON.stringify({
              inline: { v: 1, kind: "quiz", id: "q9", sessionKey: "agent:learning:main" },
            }),
          },
        ],
      }).map((r) => r.id),
    ).toEqual(["q9"]);
    expect(
      buildInlineJournalKey({ sessionKey: "agent:learning:main", kind: "device_lab", id: "d1" }),
    ).toContain("pinkie.inline.pending.v1:");

    // Stage helpers
    expect(isInternalLearningControlMessage("[[CLEKK_LEARNING_ANSWER_V1]]\nfoo")).toBe(true);
    expect(
      extractLearningActivityItems({ id: "a", items: [{ id: "i1" }, { id: "i2" }] }).length,
    ).toBe(2);
    expect(resolveLearningItemPhase({ id: "i1", submission: { answer: "A" } })).toBe("evaluating");
    expect(
      formatLearningAnswerLabel({ id: "i1", options: [{ id: "A", label: "正确" }] }, ["A"]),
    ).toBe("A. 正确");
    expect(
      buildLearningExplainPrompt("act-1", {
        id: "i1",
        submission: { answer: "A", correctness: true, hintUsed: false },
      }),
    ).toContain("server_check: correct");
    expect(buildLearningNextQuestionPrompt({ id: "i1", attemptId: "att-9" })).toContain(
      "retry_of: att-9",
    );
  });

  it("enforces K6 CSS invariants on learning-suite.css", () => {
    const css = readFileSync(cssPath, "utf8");
    expect(css.length).toBeGreaterThan(5000);
    expect(css).not.toContain("light-dark(");
    expect(css).not.toContain("!important");
    expect(css).toContain('[data-theme-mode="dark"]');
    const opens = (css.match(/\{/g) ?? []).length;
    const closes = (css.match(/\}/g) ?? []).length;
    expect(opens).toBe(closes);
  });
});
