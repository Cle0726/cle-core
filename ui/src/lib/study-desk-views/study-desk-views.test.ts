import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const tick = (ms: number) =>
  new Promise<void>((done) => {
    setTimeout(done, ms);
  });
import {
  DRILL_CHOICE_MODES,
  DRILL_FIXTURES,
  editDistance,
  gradeClozeAnswer,
  gradeOrderAnswer,
  gradeSpellAnswer,
  isChoiceCorrect,
  localDrillRpc,
  mountDrillView,
  resolveDrillDestination,
} from "./drill.ts";
import {
  beijingDay,
  collectMonthDayTags,
  createHandbookController,
  formatRefToken,
  monthLeadingPadCount,
  pointRef,
  stripFocusTitlePrefix,
} from "./handbook.ts";
import { installLessonView } from "./lesson-wire.ts";
import {
  buildLessonTranscript,
  createLessonController,
  isLessonReadyForPractice,
} from "./lesson.ts";
import {
  NOTE_TYPES,
  buildAnkiCsv,
  buildNoteListParams,
  collectSectionNoteIds,
  mountNotesView,
  resolveNoteSubjectIcon,
} from "./notes.ts";
import {
  comboLine,
  createRewardController,
  eventLineForSummary,
  formatClock,
  localLineForSummary,
  readSoundPrefs,
  titleForSummary,
} from "./reward.ts";
import {
  computeExamStarSlots,
  computeVocabMemoryLevel,
  createVocabSelectionSpec,
  formatNextReviewLabel,
  looksLikeVocab,
  mountVocabView,
  normalizeDeskVocabSelection,
  readVocabLayout,
  saveVocabLayout,
} from "./vocab.ts";

describe("K6-23b study-desk-views", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("validates vocab heuristics, review labels, star slots, and selection spec", () => {
    expect(looksLikeVocab("ambulance 救护车")).toBe(true);
    expect(looksLikeVocab("look forward to 期待\navoid doing 避免")).toBe(true);
    expect(looksLikeVocab("avoid 后面一般接动名词 doing。")).toBe(false);
    expect(looksLikeVocab("This is a full sentence with a period.")).toBe(false);

    expect(normalizeDeskVocabSelection("impact on对……有影响")).toBe("impact on 对……有影响");
    expect(formatNextReviewLabel(Date.now() - 1000)).toBe("今天复习");
    expect(formatNextReviewLabel(Date.now() + 86_400_000)).toBe("明天复习");
    expect(formatNextReviewLabel(Date.now() + 3 * 86_400_000)).toBe("3 天后复习");

    expect(computeVocabMemoryLevel(2, 1)).toBe(3);
    expect(computeVocabMemoryLevel(4, 1)).toBe(5);
    expect(computeExamStarSlots(8, 4, 2, 8)).toEqual([
      "gold",
      "gold",
      "gold",
      "gold",
      "half",
      "half",
      "",
      "",
    ]);

    const mem = new Map<string, string>();
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
    };
    expect(readVocabLayout(storage)).toBe("cards");
    saveVocabLayout("table", storage);
    expect(readVocabLayout(storage)).toBe("table");

    const saved: string[] = [];
    const spec = createVocabSelectionSpec({
      isLearning: () => true,
      saveSelectedWords: (text) => {
        saved.push(text);
      },
    });
    expect(spec.when({ text: "ambulance 救护车", assistant: true })).toBe(true);
    expect(spec.when({ text: "avoid 后接 doing。", assistant: true })).toBe(false);
    spec.run({ text: "be used to习惯于", desk: true });
    expect(saved).toEqual(["be used to 习惯于"]);
  });

  it("mounts vocab view and renders word cards + table cleanly", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const localState: Record<string, unknown> = {};
    const handle = mountVocabView(root, {
      desk: {
        icon: (name) => {
          const span = document.createElement("span");
          span.dataset.icon = name;
          return span;
        },
        local: () => localState,
      },
      request: (async (method: string) => {
        if (method === "pinkie.learning.vocab.list") {
          return {
            words: [
              {
                id: "w1",
                word: "ambulance",
                status: "ready",
                phonetic: "/ˈæmbjələns/",
                meaning: "救护车",
                homophone: "俺不能死",
                exams: [{ id: "pretco-b", tier: "核心" }],
              },
            ],
            counts: { total: 1, due: 1, resting: 0, pending: 0, failed: 0 },
            exams: [{ id: "pretco-b", name: "英语 B 级", short: "B级", approxSize: 2500 }],
            settings: { exams: ["pretco-b"], primary: "pretco-b" },
          };
        }
        return {};
      }) as unknown as Parameters<typeof mountVocabView>[1]["request"],
      go: vi.fn(),
    });
    await tick(10);
    expect(root.querySelector(".v-word")?.textContent).toBe("ambulance");
    expect(root.querySelector(".v-review")?.textContent).toContain("背 1 个");
    handle.unmount();
    expect(localState.vocabUi).toBeDefined();
  });

  it("dismisses only the lesson finish confirmation on Escape, including after a repaint", async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const host = document.createElement("div");
    document.body.append(host);
    const localState = { today: { focus: { kind: "lesson" } } };
    let lesson = { lessonId: "l1", status: "paused", segment: 1 };
    const methods: string[] = [];
    const go = vi.fn();
    const controller = createLessonController({
      icon: () => document.createElement("i"),
      local: () => localState,
      pane: () => ({ id: "p1", host }),
      sessionKey: () => "agent:learning:test",
      request: async <T>(method: string) => {
        methods.push(method);
        return structuredClone(lesson) as T;
      },
      chat: { active: () => true },
      go,
      refresh: vi.fn(),
      switchStageMode: vi.fn(),
      askBiqi: vi.fn(),
      startSet: vi.fn(),
    });
    const anchor = () =>
      Array.from(host.querySelectorAll<HTMLButtonElement>(".lesson-bar-actions button")).at(-1);
    const pop = () => host.querySelector<HTMLElement>(".lesson-finish-confirm");
    const bubbled = vi.fn();
    const deskKey = vi.fn();
    const listen = vi.spyOn(window, "addEventListener");
    const confirmSignal = () =>
      listen.mock.calls.findLast(([event]) => event === "keydown")?.[2] as
        | AddEventListenerOptions
        | undefined;
    host.addEventListener("keydown", bubbled);
    document.addEventListener("keydown", deskKey, true);
    try {
      controller.sync();
      await vi.waitFor(() => expect(anchor()?.textContent).toBe("下课"));
      anchor()?.click();
      await vi.waitFor(() => expect(pop()?.contains(document.activeElement)).toBe(true));
      const firstKeys = confirmSignal()?.signal;
      expect(firstKeys?.aborted).toBe(false);
      const before = host.querySelector(".lesson-bar");
      lesson = { ...lesson, segment: 2 };
      controller.sync();
      await vi.waitFor(() => expect(host.querySelector(".lesson-bar")).not.toBe(before));
      expect(pop()?.contains(document.activeElement)).toBe(true);
      expect(firstKeys?.aborted).toBe(true);
      const reopenedKeys = confirmSignal()?.signal;
      expect(reopenedKeys?.aborted).toBe(false);
      const other = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
      document.activeElement?.dispatchEvent(other);
      expect(bubbled).toHaveBeenCalledOnce();
      expect(pop()).not.toBeNull();
      const composing = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        isComposing: true,
      });
      document.activeElement?.dispatchEvent(composing);
      expect(composing.defaultPrevented).toBe(false);
      expect(pop()).not.toBeNull();
      expect(bubbled).toHaveBeenCalledTimes(2);
      const escape = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      document.activeElement?.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(true);
      expect(bubbled).toHaveBeenCalledTimes(2);
      expect(deskKey).toHaveBeenCalledTimes(2);
      expect(reopenedKeys?.aborted).toBe(true);
      expect(pop()).toBeNull();
      expect(document.activeElement).toBe(anchor());
      const closedEscape = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      anchor()?.dispatchEvent(closedEscape);
      expect(closedEscape.defaultPrevented).toBe(false);
      expect(deskKey).toHaveBeenCalledTimes(3);
      controller.sync();
      await vi.waitFor(() => expect(methods).toHaveLength(3));
      expect(pop()).toBeNull();
      expect(host.querySelector(".lesson-bar")?.getAttribute("data-status")).toBe("paused");
      expect(methods.every((method) => method.endsWith("lesson.current"))).toBe(true);
      expect(go).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", deskKey, true);
      controller.dispose();
    }
  });

  it("builds lesson transcripts and mounts prepared/mock lessons without MutationObserver", async () => {
    const transcript = buildLessonTranscript(
      [
        { role: "system", content: "ignored", timestamp: 1_700_000_002_000 },
        { role: "user", content: "你好", timestamp: 1_700_000_001_000 },
        {
          role: "assistant",
          content: [{ type: "text", text: "说明\n```learning_activity\n{}\n```" }],
          timestamp: 1_700_000_005_000,
        },
      ],
      1_700_000_003_000,
    );
    expect(transcript).toEqual([
      { role: "assistant", text: "说明\n[题卡：课堂练习]", at: 1_700_000_005_000 },
    ]);
    expect(
      isLessonReadyForPractice({
        lessonId: "l1",
        status: "active",
        segment: 3,
        checks: { answered: 3 },
        outline: {
          segments: [
            { title: "a", goal: "a" },
            { title: "b", goal: "b" },
            { title: "c", goal: "c" },
          ],
        },
      }),
    ).toBe(true);

    const host = document.createElement("div");
    host.id = "pinkie-study-desk";
    document.body.append(host);
    const localState: Record<string, unknown> = {};
    const controller = createLessonController({
      icon: () => document.createElement("i"),
      local: () => localState,
      pane: () => ({ id: "p1", host }),
      sessionKey: () => "agent:learning:test",
      request: async () => {
        throw new Error("unknown method");
      },
      go: vi.fn(),
      refresh: vi.fn(),
      switchStageMode: vi.fn(),
      askBiqi: vi.fn(),
      startSet: vi.fn(),
    });

    await controller.open({ k: "ee4", i: 0 });
    const stage = document.createElement("div");
    host.append(stage);
    controller.mount(stage);
    await tick(20);
    expect(
      (localState.lessonUi as { prepared?: { lessonId?: string } }).prepared?.lessonId,
    ).toMatch(/^demo-/);
    controller.dispose();
  });

  it("handles handbook date/ref helpers, armed point ref chip, and month calendar", async () => {
    expect(beijingDay(Date.UTC(2026, 4, 10, 17, 0, 0))).toBe("2026-05-11");
    expect(pointRef({ payload: { k: "ee4", i: 2 } })).toBe("point:ee4.2");
    expect(stripFocusTitlePrefix("继续上课 · 换路定律")).toBe("换路定律");
    expect(formatRefToken("请讲讲这题", "point:ee4.2")).toBe(
      "请讲讲这题\n\n[[DESK_REF_V1 point:ee4.2]]",
    );
    expect(monthLeadingPadCount(0)).toBe(6);
    expect(monthLeadingPadCount(1)).toBe(0);
    expect(
      collectMonthDayTags({
        day: 1,
        weekday: 1,
        exams: ["英语B级"],
        festivals: ["劳动节"],
        off: true,
      }),
    ).toEqual(["英语B级", "劳动节", "休"]);

    const kit = {
      button: (label: string, onClick: () => unknown) => {
        const b = document.createElement("button");
        b.textContent = label;
        b.addEventListener("click", () => void onClick());
        return b;
      },
      stamp: (label: string) => {
        const s = document.createElement("span");
        s.textContent = label;
        return s;
      },
      note: (text: string) => {
        const p = document.createElement("p");
        p.textContent = text;
        return p;
      },
      refChip: (spec: { title: string }, opts?: { onOpen?: () => void }) => {
        const b = document.createElement("button");
        b.textContent = spec.title;
        b.addEventListener("click", () => opts?.onOpen?.());
        return b;
      },
      stars: (kinds: string[]) => {
        const d = document.createElement("span");
        d.dataset.stars = String(kinds.length);
        return d;
      },
    };

    const hb = createHandbookController({ kit });
    const host = document.createElement("div");
    host.innerHTML =
      '<div class="h-left"><div class="desk-date-row"></div><div class="bubble"></div><form class="ask"><input /></form></div>';
    document.body.append(host);
    hb.mountToday(
      host,
      { focus: { title: "学 · 换路定律", payload: { k: "ee4", i: 0 } } },
      {
        local: () => ({}),
        go: vi.fn(),
        request: async <T>() => ({}) as T,
      },
    );
    const chip = host.querySelector<HTMLButtonElement>(".pk-ask-ref");
    const form = host.querySelector<HTMLFormElement>("form.ask");
    expect(chip).not.toBeNull();
    chip?.click();
    expect(hb.withRefs("怎么求初始条件？", form)).toContain("[[DESK_REF_V1 point:ee4.0]]");
    expect(hb.withRefs("下一句", form)).toBe("下一句");
    hb.dispose();
  });

  it("handles notes helpers, Anki CSV export, and notebook inbox mount", async () => {
    expect(NOTE_TYPES).toContain("易错");
    expect(resolveNoteSubjectIcon("C 语言程序设计")).toBe("code");
    expect(resolveNoteSubjectIcon("旧版整理稿", true)).toBe("file-text");
    expect(buildNoteListParams({ view: "inbox" }, "tcp")).toEqual({
      limit: 500,
      query: "tcp",
      inbox: true,
    });
    expect(
      collectSectionNoteIds(
        [{ title: "S1", points: [{ text: "p", sourceIds: ["n1", "n2", "n3"] }] }],
        [
          { id: "n1", status: "active" },
          { id: "n2", status: "moved" },
          { id: "n3", status: "active" },
        ],
      ),
    ).toEqual(["n1", "n3"]);

    const csv = buildAnkiCsv([
      { id: "1", cue: 'What is "C"?', content: "Lang", example: "int a;", tags: ["c", "core"] },
      { id: "2", status: "moved", content: "ignored" },
    ]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('""C""');
    expect(csv).not.toContain("ignored");

    const root = document.createElement("div");
    document.body.append(root);
    const handle = mountNotesView(root, {
      desk: {
        icon: () => document.createElement("i"),
        local: () => ({}),
      },
      request: (async (method: string) => {
        if (method === "pinkie.learning.notes.toc") {
          return { inbox: 1, today: { count: 2 }, resting: 0, mistakes: 0, moved: 0, exams: [] };
        }
        if (method === "pinkie.learning.notes.list") {
          return {
            notes: [
              {
                id: "n1",
                content: "do-while 至少执行一次",
                suggestion: { exam: "other", subject: "C 语言", noteType: "规则" },
              },
            ],
            triage: { state: "idle" },
          };
        }
        return {};
      }) as unknown as Parameters<typeof mountNotesView>[1]["request"],
    });
    await tick(10);
    expect(root.querySelector(".n-irow")?.getAttribute("data-note-id")).toBe("n1");
    handle.unmount();
  });

  it("handles reward layer copy, streak seal, star jar, and drill grading/mount", async () => {
    expect(formatClock(125_000)).toBe("2:05");
    expect(comboLine(3)).toBe("连对 3 个！");
    expect(comboLine(10)).toContain("10 连对");
    expect(titleForSummary({ quiet: true })).toBe("这一页背完了");
    expect(
      eventLineForSummary({
        firstFinishToday: true,
        streak: { current: 1 },
        jar: { filledNow: true, unit: "sets" },
      }),
    ).toBe("今天的两组背完了 · 今天从第 1 天盖起");
    expect(localLineForSummary({ accuracy: 1 })).toBe("一道没错，记得很牢");
    expect(readSoundPrefs({ getItem: () => '{"on":false,"volume":"mid"}' })).toEqual({
      on: false,
      volume: "mid",
    });

    const reward = createRewardController({ getMotion: () => ({ reduced: true, gsap: null }) });
    const jarHost = document.createElement("div");
    const jar = reward.starJar(jarHost, { today: 1, goal: 2, unit: "sets" });
    expect(jar.today).toBe(1);
    await jar.add(1);
    expect(jar.today).toBe(2);
    expect(jarHost.querySelector("figcaption b")?.textContent).toBe("完成");

    expect(DRILL_CHOICE_MODES.has("word2meaning")).toBe(true);
    expect(editDistance("ambulance", "ambulanse")).toBe(1);
    expect(isChoiceCorrect(DRILL_FIXTURES.choice, 1)).toBe(true);
    expect(gradeSpellAnswer("ambulanse", "ambulance", true).verdict).toBe("partial");
    expect(gradeClozeAnswer(["doing"], ["doing"], true).correct).toBe(true);
    expect(gradeOrderAnswer(["a", "b"], ["a", "b"], true).correct).toBe(true);
    expect(resolveDrillDestination({ source: "vocab" })).toBe("vocab");
    expect(
      (localDrillRpc("answer", { correct: true, firstTry: true }) as { stars: number }).stars,
    ).toBe(1);

    const drillRoot = document.createElement("div");
    document.body.append(drillRoot);
    const drill = mountDrillView(drillRoot, {
      reward,
      motion: { reduced: true, gsap: null },
      initialRoute: { items: [structuredClone(DRILL_FIXTURES.choice)] },
      request: async () => {
        throw new Error("unknown method");
      },
    });
    await tick(15);
    expect(drillRoot.querySelector(".pk-drill-stem")?.textContent).toContain("do-while");
    drill.unmount();
    reward.dispose();
  });

  it("keeps study-desk-views.css clean of forbidden legacy patterns", () => {
    const candidates = [
      path.resolve(process.cwd(), "ui/src/styles/study-desk-views.css"),
      path.resolve(process.cwd(), "src/styles/study-desk-views.css"),
    ];
    const cssPath = candidates.find((p) => existsSync(p)) ?? candidates[0];
    const css = readFileSync(cssPath, "utf8");
    expect(css.length).toBeGreaterThan(20_000);
    expect(css).not.toContain("light-dark(");
    expect(css).not.toContain("!important");
  });
});

describe("N15 lesson wiring", () => {
  const hosts: HTMLElement[] = [];
  afterEach(() => {
    for (const h of hosts.splice(0)) {
      h.remove();
    }
  });

  const makeDesk = () => {
    const stageModes = new Map<
      string,
      { title: string; mount: (h: HTMLElement, c: never) => unknown }
    >();
    const desk = {
      registerStageMode: (id: string, spec: never) => void stageModes.set(id, spec),
      back: vi.fn(),
      backView: vi.fn(),
      backName: vi.fn(),
      refresh: vi.fn(),
      switchStageMode: vi.fn(),
      askBiqi: vi.fn(),
      claimHeavy: vi.fn(),
    };
    return { desk: desk as never, stageModes };
  };
  const ctxFor = (state: Record<string, unknown>) =>
    ({
      request: async () => {
        throw new Error("unknown method");
      },
      sessionKey: () => "agent:learning:test",
      go: vi.fn(),
      pane: { state },
      icon: () => document.createElement("i"),
    }) as never;

  it("registers the learn stage mode and caches one controller per pane", () => {
    const { desk, stageModes } = makeDesk();
    const wire = installLessonView(desk);
    try {
      expect(stageModes.get("learn")?.title).toBe("讲");
      const state = {};
      expect(wire.forContext(ctxFor(state))).toBe(wire.forContext(ctxFor(state)));
      expect(wire.forContext(ctxFor({}))).not.toBe(wire.forContext(ctxFor(state)));
      const before = Object.keys(window).filter((k) => k.startsWith("__"));
      wire.dispose();
      expect(Object.keys(window).filter((k) => k.startsWith("__"))).toEqual(before);
    } finally {
      wire.dispose();
    }
  });

  it("mounts a mock lesson through the learn stage mode and cleans up", async () => {
    const { desk, stageModes } = makeDesk();
    const wire = installLessonView(desk);
    const host = document.createElement("div");
    host.id = "pinkie-study-desk";
    document.body.append(host);
    hosts.push(host);
    const stage = document.createElement("div");
    host.append(stage);
    try {
      const handle = stageModes.get("learn")?.mount(stage, ctxFor({})) as {
        unmount?: () => void;
      };
      await tick(20);
      expect(typeof handle.unmount).toBe("function");
      expect(stage.querySelector(".lesson-paper .lesson-empty")).not.toBeNull();
      expect(stage.textContent).toContain("先选一个想学的考点");
      handle.unmount?.();
      wire.dispose();
      expect(stage.querySelectorAll(".lesson-dialog").length).toBe(0);
      host.remove();
      expect(document.querySelector("#pinkie-study-desk")).toBeNull();
    } finally {
      wire.dispose();
    }
  });

  it("stops reacting to host events after dispose", () => {
    const { desk } = makeDesk();
    const wire = installLessonView(desk);
    try {
      const c = wire.forContext(ctxFor({}));
      const sync = vi.spyOn(c, "sync");
      window.dispatchEvent(new Event("pinkie:learning-state"));
      expect(sync).toHaveBeenCalledTimes(1);
      wire.dispose();
      window.dispatchEvent(new Event("pinkie:learning-state"));
      expect(sync).toHaveBeenCalledTimes(1);
    } finally {
      wire.dispose();
    }
  });

  it("does not reuse a disposed controller after pagehide / dispose event", () => {
    const { desk } = makeDesk();
    const wire = installLessonView(desk);
    try {
      const state = {};
      const first = wire.forContext(ctxFor(state));
      const ev = new Event("pagehide") as PageTransitionEvent;
      Object.defineProperty(ev, "persisted", { value: true });
      window.dispatchEvent(ev);
      expect(wire.forContext(ctxFor(state))).toBe(first);
      const gone = new Event("pagehide") as PageTransitionEvent;
      Object.defineProperty(gone, "persisted", { value: false });
      window.dispatchEvent(gone);
      expect(wire.forContext(ctxFor(state))).not.toBe(first);
    } finally {
      wire.dispose();
    }
  });
});
