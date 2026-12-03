// Control UI tests cover the pure run-status descriptor (K6-10).
// Migrated from super-pinkie tests/run-status-ui.test.cjs, the describe()
// cases in tests/tool-kind-words.test.cjs and tests/metre-skin-cat.test.cjs.
import { describe, expect, it } from "vitest";
import {
  describeRunStatus,
  duration,
  KEEP,
  layoutFor,
  median,
  METRE_PHRASE,
  METRE_TOOL_WORD,
  metreToolPhrase,
  metreToolWord,
  OFFLINE_MAX_MS,
  packOffline,
  PHRASE,
  QUIET_CHECK_MS,
  recordDuration,
  remedyOf,
  REMEDY,
  roleOf,
  ROLE_TEXT,
  roughly,
  RUN_KINDS,
  SHOW_DONE_MS,
  SHOW_INTERRUPTED_MS,
  SHOW_STOPPED_MS,
  SKIPPABLE,
  SLOW_FACTOR,
  stepsOf,
  TOOL_PHRASE,
  unpackOffline,
  USUAL_KINDS,
  type RunStatusInput,
} from "./run-status-describe.ts";

const T0 = 1_800_000_000_000;
const base = (over: RunStatusInput = {}): RunStatusInput => ({
  now: T0 + 30_000,
  conn: { online: true, attempt: 0 },
  live: { active: true, state: "thinking", startedAt: T0 },
  status: null,
  plan: null,
  durations: {},
  phaseSince: T0,
  ...over,
});

const FORBIDDEN =
  /\b(?:base|boost|full|marathon|tier|review|supersede)\b|门禁|续跑|合同|裁决|R\d|#\d/i;
const hanLength = (text: unknown) => [...String(text).replace(/\s/g, "")].length;

describe("word tables", () => {
  it("keeps every phrase verbatim", () => {
    expect(PHRASE).toEqual({
      thinking: "碧琪在动小脑瓜…",
      working: "碧琪在抛气球干活…",
      writing: "碧琪在比划着回你…",
      asking: "碧琪在等你点头…",
      done: "完成啦！",
      stopped: "这一轮停下来了",
      interrupted: "这一轮中断了",
    });
    expect(TOOL_PHRASE).toEqual({
      create: "碧琪在创建文件…",
      write: "碧琪在写入文件…",
      delete: "碧琪在删除文件…",
      move: "碧琪在移动文件…",
      install: "碧琪在安装依赖…",
      build: "碧琪在构建…",
      git: "碧琪在跑 git…",
      download: "碧琪在下载…",
      view: "碧琪在看图片…",
      shot: "碧琪在截图…",
      dispatch: "碧琪在派发子会话…",
      wait: "在等子会话做完",
      review: "在验收子会话交回来的活",
      manage: "碧琪在整理会话…",
      models: "碧琪在看可用模型…",
      memory: "在翻项目记忆…",
    });
    expect(METRE_PHRASE).toEqual({
      thinking: "思考中",
      working: "在处理",
      writing: "正在回复",
      asking: "等你确认",
      done: "完成",
      stopped: "已停下",
      interrupted: "这一轮中断了",
    });
  });

  it("keeps the Metre tool-word table in order", () => {
    expect(METRE_TOOL_WORD.map(([, word]) => word)).toEqual([
      "正在读取",
      "正在搜索",
      "在请网页 GPT 帮忙",
      "正在修改",
      "正在执行命令",
      "正在操作电脑",
      "在给子会话发消息",
      "在更新计划",
    ]);
    expect(metreToolWord("read")).toBe("正在读取");
    expect(metreToolWord("workbench_read")).toBe("正在读取");
    expect(metreToolWord("browser")).toBe("正在搜索");
    expect(metreToolWord("web_gpt")).toBe("在请网页 GPT 帮忙");
    expect(metreToolWord("apply_patch")).toBe("正在修改");
    expect(metreToolWord("run_tests")).toBe("正在执行命令");
    expect(metreToolWord("computer_flow")).toBe("正在操作电脑");
    expect(metreToolWord("pinkie_session_message")).toBe("在给子会话发消息");
    expect(metreToolWord("plan_update")).toBe("在更新计划");
    expect(metreToolWord("unknown_tool")).toBe("");
    expect(metreToolWord(undefined)).toBe("");
  });

  it("keeps the kind sets and thresholds", () => {
    expect([...RUN_KINDS].toSorted()).toEqual(["review", "wait"]);
    expect([...USUAL_KINDS].toSorted()).toEqual([
      "alt",
      "bg",
      "fix",
      "recheck",
      "remedy",
      "review",
      "trial",
    ]);
    expect([...SKIPPABLE].toSorted()).toEqual([
      "alt",
      "fix",
      "recheck",
      "remedy",
      "review",
      "trial",
    ]);
    expect(KEEP).toBe(20);
    expect(SLOW_FACTOR).toBe(3);
    expect(SHOW_DONE_MS).toBe(4000);
    expect(SHOW_STOPPED_MS).toBe(6000);
    expect(SHOW_INTERRUPTED_MS).toBe(5 * 60_000);
    expect(QUIET_CHECK_MS).toBe(30_000);
    expect(OFFLINE_MAX_MS).toBe(15 * 60_000);
    expect(ROLE_TEXT.map(([, kind]) => kind)).toEqual(["alt", "review", "recheck", "trial"]);
    expect(REMEDY).toHaveLength(19);
  });

  it("looks up roles and remedies by the backend gap text", () => {
    expect(roleOf(["独立起草 0/1"])).toEqual({
      kind: "alt",
      label: "另做一版对照",
      sticker: "working",
    });
    expect(roleOf(["看图审稿 0/1"])).toEqual({
      kind: "review",
      label: "审稿员在打开成品核对",
      sticker: "thinking",
    });
    expect(roleOf(["独立复算 0/1"])?.kind).toBe("recheck");
    expect(roleOf(["用户视角试用 0/1"])?.kind).toBe("trial");
    expect(roleOf([])).toBeNull();
    expect(roleOf(null)).toBeNull();
    expect(remedyOf(["还没看过手机宽度的截图"])).toBe("手机宽度截图");
    expect(remedyOf(["测试没跑"])).toBe("改完跑一遍测试");
    expect(remedyOf(["看图审稿 0/1"])).toBe("漏掉的一步");
    expect(remedyOf([])).toBe("");
    expect(remedyOf(null)).toBe("");
  });

  it("builds the step sentence from plan items", () => {
    const items = [
      { text: "读需求", status: "completed" },
      { text: "写页面", status: "completed" },
      { text: "截图核对手机宽度", status: "in_progress" },
      { text: "写结论", status: "pending" },
    ];
    expect(
      stepsOf(
        items,
        (item) => item.text,
        (item) => item.status === "completed",
      ),
    ).toEqual({ text: "在做第 3 步，共 4 步：截图核对手机宽度", label: "截图核对手机宽度" });
    expect(
      stepsOf(
        [{ text: "唯一一步", status: "in_progress" }],
        (item) => item.text,
        (item) => item.status === "completed",
      ),
    ).toBeNull();
    expect(
      stepsOf(
        [
          { text: "a", status: "completed" },
          { text: "b", status: "completed" },
        ],
        (item) => item.text,
        (item) => item.status === "completed",
      ),
    ).toBeNull();
    expect(
      stepsOf(
        null,
        () => "",
        () => true,
      ),
    ).toBeNull();
  });

  it("formats durations the same way", () => {
    expect(duration(1)).toBe("1 秒");
    expect(duration(59_000)).toBe("59 秒");
    expect(duration(60_000)).toBe("1 分钟");
    expect(duration(75_000)).toBe("1 分 15 秒");
    expect(duration(3_600_000)).toBe("1 小时");
    expect(duration(3_660_000)).toBe("1 小时 1 分");
    expect(roughly(59_000)).toBe("59 秒");
    expect(roughly(90_000)).toBe("2 分钟");
    expect(roughly(60_000)).toBe("1 分钟");
  });

  it("computes metre tool phrases with the injected table", () => {
    expect(metreToolPhrase("wait")).toBe("在等子会话");
    expect(metreToolPhrase("review")).toBe("在验收");
    expect(metreToolPhrase("memory", { memory: "正在翻项目记忆" })).toBe("正在翻项目记忆");
    expect(metreToolPhrase("memory")).toBe("");
    expect(metreToolPhrase(undefined)).toBe("");
  });
});

describe("describeRunStatus - phases", () => {
  it("reads plan steps, background commands, roles and make-up steps plainly", () => {
    const cases: Array<[string, RunStatusInput, RegExp]> = [
      [
        "plan steps",
        base({
          live: { active: true, state: "working", startedAt: T0 },
          plan: {
            items: [
              { id: "a", text: "读需求", status: "completed" },
              { id: "b", text: "写页面", status: "completed" },
              { id: "c", text: "截图核对手机宽度", status: "in_progress" },
              { id: "d", text: "写结论", status: "pending" },
              { id: "e", text: "打包", status: "pending" },
              { id: "f", text: "交付", status: "pending" },
            ],
          },
        }),
        /^在做第 3 步，共 6 步：截图核对手机宽度$/,
      ],
      [
        "background command",
        base({
          now: T0 + 5 * 60_000,
          live: { active: true, state: "working", startedAt: T0, bg: { startedAt: T0 + 60_000 } },
        }),
        /^等后台命令（已跑 4 分钟）$/,
      ],
      [
        "independent copy",
        base({
          status: {
            active: true,
            phase: "working",
            missing: ["独立起草 0/1"],
            continuations: { tier: 0 },
            review: { phase: "idle" },
          },
        }),
        /^另做一版对照$/,
      ],
      [
        "reviewer",
        base({
          status: {
            active: true,
            phase: "working",
            missing: ["看图审稿 0/1"],
            continuations: { tier: 0 },
            review: { phase: "idle" },
          },
        }),
        /^审稿员在打开成品核对$/,
      ],
      [
        "delivery review",
        base({
          status: {
            active: true,
            phase: "running",
            missing: [],
            continuations: { tier: 0 },
            review: { phase: "reviewing" },
          },
        }),
        /^审稿员在打开成品核对$/,
      ],
      [
        "make-up step",
        base({
          status: {
            active: true,
            phase: "coordinating",
            missing: ["还没看过手机宽度的截图"],
            continuations: { tier: 1 },
            review: { phase: "idle" },
          },
        }),
        /^补做：手机宽度截图$/,
      ],
    ];
    for (const [name, input, expected] of cases) {
      const view = describeRunStatus(input);
      expect(view.text, name).toMatch(expected);
      expect(hanLength(view.text), `${name}: "${view.text}"`).toBeLessThanOrEqual(22);
      expect(view.text + " " + view.meta, name).not.toMatch(FORBIDDEN);
      expect(["thinking", "working", "writing", "asking", "done", "oops"]).toContain(view.sticker);
      expect(view.actions).toContainEqual({ id: "stop", label: "停下" });
    }
  });

  it("shows the fixing and workflow-stage states", () => {
    const fixing = describeRunStatus(
      base({
        status: {
          active: true,
          phase: "running",
          missing: [],
          continuations: { tier: 0 },
          review: { phase: "fixing" },
        },
      }),
    );
    expect(fixing.kind).toBe("fix");
    expect(fixing.text).toBe("照审稿意见在修改");

    const stage = describeRunStatus(
      base({
        status: {
          active: true,
          phase: "running",
          missing: [],
          continuations: { tier: 0 },
          review: { phase: "idle" },
          workflow: {
            stages: [
              { label: "拆解", used: true },
              { label: "验收", used: false },
              { label: "汇报", used: false },
            ],
          },
        },
      }),
    );
    expect(stage.kind).toBe("steps");
    expect(stage.text).toBe("在做第 2 步，共 3 步：验收");
  });

  it("keeps a plain thinking / working / writing run hidden: the process card says it", () => {
    for (const state of ["thinking", "working", "writing"]) {
      const view = describeRunStatus(base({ live: { active: true, state, startedAt: T0 } }));
      expect(view.visible, state).toBe(false);
      expect(view.text).toBe(PHRASE[state as "thinking" | "working" | "writing"]);
    }
  });

  it("words a working run by its tool kind but stays hidden", () => {
    const install = describeRunStatus(
      base({ live: { active: true, state: "working", tool: "install", startedAt: T0 } }),
    );
    expect(install.visible).toBe(false);
    expect(install.text).toBe("碧琪在安装依赖…");

    const wait = describeRunStatus(
      base({ live: { active: true, state: "thinking", tool: "wait", startedAt: T0 } }),
    );
    expect(wait.visible).toBe(true);
    expect(wait.text).toBe("在等子会话做完");
    expect(wait.kind).toBe("wait");

    const review = describeRunStatus(
      base({ live: { active: true, state: "working", tool: "review", startedAt: T0 } }),
    );
    expect(review.visible).toBe(true);
    expect(review.text).toBe("在验收子会话交回来的活");
    expect(review.kind).toBe("review");
  });

  it("shows elapsed time and the usual duration, never placeholders", () => {
    const plain = describeRunStatus(base({ now: T0 + 75_000 }));
    expect(plain.meta).toMatch(/已用 1 分 15 秒/);
    expect(plain.meta).not.toMatch(/平时/);

    const unknown = describeRunStatus(
      base({ live: { active: true, state: "thinking", startedAt: 0 } }),
    );
    expect(unknown.meta).not.toMatch(/已用/);

    let durations = recordDuration({}, "review", 60_000);
    durations = recordDuration(durations, "review", 120_000);
    durations = recordDuration(durations, "review", 180_000);
    const review = describeRunStatus(
      base({
        durations,
        phaseSince: T0,
        now: T0 + 30_000,
        status: {
          active: true,
          phase: "running",
          missing: [],
          continuations: { tier: 0 },
          review: { phase: "reviewing" },
        },
      }),
    );
    expect(review.meta).toMatch(/平时约 2 分钟/);
  });
});

describe("describeRunStatus - waiting, disconnects and endings", () => {
  it("waiting for the user: accent tone with the question itself and a button", () => {
    const view = describeRunStatus(
      base({
        live: {
          active: true,
          state: "asking",
          startedAt: T0,
          ask: { text: "要把旧版本也删掉吗？" },
        },
      }),
    );
    expect(view.tone).toBe("ask");
    expect(view.sticker).toBe("asking");
    expect(view.text).toBe("要把旧版本也删掉吗？");
    expect(view.actions).toContainEqual({ id: "answer", label: "去确认" });
    // Empty question falls back to the phrase.
    expect(
      describeRunStatus(
        base({ live: { active: true, state: "asking", startedAt: T0, ask: { text: "  " } } }),
      ).text,
    ).toBe(PHRASE.asking);
  });

  it("disconnect shows the retry count and a reconnect never reads as finished", () => {
    const offline = describeRunStatus(base({ conn: { online: false, attempt: 2 } }));
    expect(offline.text).toBe("连接断了，正在重连（第 2 次）");
    expect(offline.tone).toBe("warn");

    const unsure = describeRunStatus(
      base({
        conn: { online: false, attempt: 1 },
        live: { active: false, startedAt: T0 },
        ended: { outcome: "done", at: T0 + 20_000 },
      }),
    );
    expect(unsure.text).not.toBe("完成啦！");

    const idle = describeRunStatus(
      base({
        now: T0 + 10 * 60_000,
        conn: { online: false, attempt: 1 },
        live: { active: false, startedAt: 0 },
        ended: { outcome: "done", at: T0 },
      }),
    );
    expect(idle.visible).toBe(false);

    const resumed = describeRunStatus(
      base({
        conn: { online: true, attempt: 0 },
        live: { active: false, startedAt: T0 },
        status: {
          active: true,
          phase: "running",
          missing: [],
          continuations: { tier: 0 },
          review: { phase: "idle" },
        },
      }),
    );
    expect(resumed.kind).not.toBe("done");
    expect(resumed.text).not.toBe("完成啦！");

    // Metre keeps its idle bar while offline.
    const metreOffline = describeRunStatus(
      base({
        conn: { online: false, attempt: 0 },
        live: { active: false, startedAt: 0 },
        metre: true,
      }),
    );
    expect(metreOffline.visible).toBe(true);
    expect(metreOffline.kind).toBe("offline-idle");
    expect(metreOffline.sticker).toBe("stopped");
  });

  it("a finished run leaves quietly; a stopped run says so briefly, then the bar leaves", () => {
    const done = describeRunStatus(
      base({ live: { active: false, startedAt: 0 }, ended: { outcome: "done", at: T0 + 29_000 } }),
    );
    expect(done.visible).toBe(false);

    const stopped = describeRunStatus(
      base({
        live: { active: false, startedAt: 0 },
        ended: { outcome: "stopped", at: T0 + 29_000 },
      }),
    );
    expect(stopped.text).toBe("这一轮停下来了");
    expect(stopped.sticker).toBe("oops");
    expect(stopped.tone).toBe("stop");

    const gone = describeRunStatus(
      base({
        now: T0 + 120_000,
        live: { active: false, startedAt: 0 },
        ended: { outcome: "done", at: T0 },
      }),
    );
    expect(gone.visible).toBe(false);
  });

  it("keeps the done / stopped windows at their boundaries", () => {
    // Done is visible for Metre (the cat blooms), hidden for the classic bar.
    const metreDone = describeRunStatus(
      base({
        now: T0 + SHOW_DONE_MS,
        live: { active: false, startedAt: 0 },
        ended: { outcome: "done", at: T0, ms: 60_000 },
        metre: true,
      }),
    );
    expect(metreDone.visible).toBe(true);
    expect(metreDone.kind).toBe("done");
    expect(metreDone.text).toBe(METRE_PHRASE.done);
    expect(metreDone.meta).toBe("用了 1 分钟");
    const metreDoneLate = describeRunStatus(
      base({
        now: T0 + SHOW_DONE_MS + 1,
        live: { active: false, startedAt: 0 },
        ended: { outcome: "done", at: T0 },
        metre: true,
      }),
    );
    expect(metreDoneLate.kind).toBe("idle");

    const stoppedAtEdge = describeRunStatus(
      base({
        now: T0 + SHOW_STOPPED_MS,
        live: { active: false, startedAt: 0 },
        ended: { outcome: "stopped", at: T0 },
      }),
    );
    expect(stoppedAtEdge.kind).toBe("stopped");
    const stoppedLate = describeRunStatus(
      base({
        now: T0 + SHOW_STOPPED_MS + 1,
        live: { active: false, startedAt: 0 },
        ended: { outcome: "stopped", at: T0 },
      }),
    );
    expect(stoppedLate.visible).toBe(false);

    const errored = describeRunStatus(
      base({
        now: T0 + 1000,
        live: { active: false, startedAt: 0 },
        ended: { outcome: "error", at: T0 },
        metre: true,
      }),
    );
    expect(errored.kind).toBe("stopped");
    expect(errored.sticker).toBe("error");
    const erroredClassic = describeRunStatus(
      base({
        now: T0 + 1000,
        live: { active: false, startedAt: 0 },
        ended: { outcome: "error", at: T0 },
      }),
    );
    expect(erroredClassic.sticker).toBe("oops");

    const unknownOutcome = describeRunStatus(
      base({ live: { active: false, startedAt: 0 }, ended: { outcome: "weird", at: T0 } }),
    );
    expect(unknownOutcome.visible).toBe(false);
  });

  it("an interrupted run names the step it stopped at and offers no stop button", () => {
    const plan = {
      items: [
        { id: "a", text: "拆解需求", status: "completed" },
        { id: "b", text: "派发子会话", status: "completed" },
        { id: "c", text: "逐块验收", status: "in_progress" },
        { id: "d", text: "汇总汇报", status: "pending" },
      ],
    };
    for (const metre of [true, false]) {
      const view = describeRunStatus(
        base({
          now: T0 + 60_000,
          live: {},
          metre,
          plan,
          ended: { outcome: "interrupted", at: T0, ms: 0 },
        }),
      );
      expect(view.visible).toBe(true);
      expect(view.kind).toBe("interrupted");
      expect(view.text).toBe("这一轮中断了，停在第 3 步，共 4 步：逐块验收");
      expect(view.text).not.toMatch(/在做/);
      expect(view.actions).toHaveLength(0);
      expect(view.meta).toBe("后端已经不在跑了，发一句「继续」可以接着做");
      expect(view.sticker).toBe(metre ? "error" : "oops");
    }
    // Without a plan, just the plain sentence.
    const bare = describeRunStatus(
      base({ now: T0 + 60_000, live: {}, ended: { outcome: "interrupted", at: T0 } }),
    );
    expect(bare.text).toBe(PHRASE.interrupted);

    // Still there at exactly five minutes; gone one millisecond later.
    const edge = describeRunStatus(
      base({
        now: T0 + SHOW_INTERRUPTED_MS,
        live: {},
        metre: true,
        plan,
        ended: { outcome: "interrupted", at: T0, ms: 0 },
      }),
    );
    expect(edge.kind).toBe("interrupted");
    const later = describeRunStatus(
      base({
        now: T0 + SHOW_INTERRUPTED_MS + 1,
        live: {},
        metre: true,
        plan,
        ended: { outcome: "interrupted", at: T0, ms: 0 },
      }),
    );
    expect(later.kind).not.toBe("interrupted");
    expect(later.kind).toBe("idle");
  });

  it("shows the reconnect bar while a run is active even offline", () => {
    const view = describeRunStatus(
      base({ conn: { online: false, attempt: 0 }, live: { active: true, startedAt: T0 } }),
    );
    expect(view.visible).toBe(true);
    expect(view.kind).toBe("offline");
    expect(view.text).toBe("连接断了，正在重连（第 1 次）");
    expect(view.meta).toBe("已用 30 秒");
  });
});

describe("describeRunStatus - slow runs", () => {
  const reviewStatus = {
    active: true,
    phase: "running",
    missing: [],
    continuations: { tier: 0 },
    review: { phase: "reviewing" },
  } as const;

  it("three times longer than usual: say so and offer both ways out", () => {
    let durations = {};
    for (const ms of [60_000, 60_000, 60_000]) {
      durations = recordDuration(durations, "review", ms);
    }
    const view = describeRunStatus(
      base({ durations, phaseSince: T0, now: T0 + 4 * 60_000, status: reviewStatus }),
    );
    expect(view.text).toBe("比平时久，还在跑");
    expect(view.slow).toBe(true);
    expect(view.tone).toBe("slow");
    expect(view.meta).toBe("审稿员在打开成品核对 · 这一步 4 分钟");
    expect(view.actions.map((action) => action.label)).toEqual(["停下", "不等审稿，先交"]);
  });

  it("is not slow at exactly the threshold, only beyond it", () => {
    let durations = {};
    for (const ms of [60_000, 60_000, 60_000]) {
      durations = recordDuration(durations, "review", ms);
    }
    const edge = describeRunStatus(
      base({ durations, phaseSince: T0, now: T0 + 180_000, status: reviewStatus }),
    );
    expect(edge.slow).toBe(false);
    expect(edge.text).toBe("审稿员在打开成品核对");
    const beyond = describeRunStatus(
      base({ durations, phaseSince: T0, now: T0 + 180_001, status: reviewStatus }),
    );
    expect(beyond.slow).toBe(true);
  });

  it("ignores short histories, a mismatched phase kind, and offline time", () => {
    let short = {};
    for (const ms of [60_000, 60_000]) {
      short = recordDuration(short, "review", ms);
    }
    expect(
      describeRunStatus(
        base({ durations: short, phaseSince: T0, now: T0 + 5 * 60_000, status: reviewStatus }),
      ).slow,
    ).toBe(false);

    let durations = {};
    for (const ms of [60_000, 60_000, 60_000]) {
      durations = recordDuration(durations, "review", ms);
    }
    expect(
      describeRunStatus(
        base({
          durations,
          phaseSince: T0,
          phaseKind: "alt",
          now: T0 + 5 * 60_000,
          status: reviewStatus,
        }),
      ).slow,
    ).toBe(false);
    expect(
      describeRunStatus(
        base({
          durations,
          phaseSince: 0,
          now: T0 + 5 * 60_000,
          status: reviewStatus,
        }),
      ).slow,
    ).toBe(false);
  });

  it("offers only the stop button for a slow, non-skippable kind", () => {
    let durations = {};
    for (const ms of [60_000, 60_000, 60_000]) {
      durations = recordDuration(durations, "bg", ms);
    }
    const view = describeRunStatus(
      base({
        durations,
        phaseSince: T0,
        now: T0 + 4 * 60_000,
        live: { active: true, state: "working", startedAt: T0, bg: { startedAt: T0 } },
      }),
    );
    expect(view.kind).toBe("bg");
    expect(view.slow).toBe(true);
    expect(view.text).toBe("比平时久，还在跑");
    expect(view.meta).toBe("等后台命令（已跑 4 分钟） · 这一步 4 分钟");
    expect(view.actions).toEqual([{ id: "stop", label: "停下" }]);
  });
});

describe("describeRunStatus - Metre mode", () => {
  const say = (live: RunStatusInput["live"], more: RunStatusInput = {}) =>
    describeRunStatus({
      now: T0,
      conn: { online: true },
      metre: true,
      live: { active: true, startedAt: T0, ...live },
      ...more,
    });

  it("uses plain wording with no Pinkie voice", () => {
    const views = [
      say({ state: "thinking" }),
      say({ state: "writing" }),
      say({ state: "working", tool: "create" }),
      say({ state: "working", toolName: "read" }),
      say({ state: "working", toolName: "exec" }),
      say({ state: "working", tool: "memory" }),
    ];
    for (const view of views) {
      expect(view.visible).toBe(true);
      expect(view.text).not.toMatch(/碧琪|啦|！/);
    }
    expect(say({ state: "working", toolName: "read" }).text).toBe("正在读取");
    expect(say({ state: "thinking" }).text).toBe("思考中");
    expect(say({ state: "writing" }).text).toBe("正在回复");
    expect(say({ state: "working", toolName: "exec" }).text).toBe("正在执行命令");
  });

  it("words classified tool kinds through the injected ING table", () => {
    // Without the injected table a Metre working run falls back to 在处理.
    expect(say({ state: "working", tool: "create" }).text).toBe("在处理");
    expect(
      describeRunStatus(
        {
          now: T0,
          conn: { online: true },
          metre: true,
          live: { active: true, startedAt: T0, state: "working", tool: "memory" },
        },
        { memory: "正在翻项目记忆" },
      ).text,
    ).toBe("正在翻项目记忆");
    expect(
      describeRunStatus(
        {
          now: T0,
          conn: { online: true },
          metre: true,
          live: { active: true, startedAt: T0, state: "working", tool: "create" },
        },
        { create: "正在创建" },
      ).text,
    ).toBe("正在创建");
    expect(say({ state: "working", tool: "wait" }).text).toBe("在等子会话");
    expect(say({ state: "working", tool: "review" }).text).toBe("在验收");
  });

  it("keeps the bar around while idle; the classic mode stays hidden", () => {
    expect(describeRunStatus({ now: T0, metre: true, live: {} }).visible).toBe(true);
    expect(describeRunStatus({ now: T0, metre: true, live: {} }).kind).toBe("idle");
    expect(describeRunStatus({ now: T0, metre: true, live: {} }).tone).toBe("idle");
    expect(describeRunStatus({ now: T0, metre: true, live: {} }).sticker).toBe("idle");
    expect(describeRunStatus({ now: T0, live: {} }).visible).toBe(false);
    expect(
      describeRunStatus({ now: T0, live: { active: true, startedAt: T0, state: "thinking" } })
        .visible,
    ).toBe(false);
    expect(
      describeRunStatus({ now: T0, live: { active: true, startedAt: T0, state: "thinking" } }).text,
    ).toMatch(/碧琪/);
  });

  it("shows an unknown Metre tool by its state word", () => {
    expect(say({ state: "working", toolName: "mystery" }).text).toBe("在处理");
  });
});

describe("durations", () => {
  it("only the last 20 runs feed the median", () => {
    let d: Record<string, readonly number[]> = {};
    for (let i = 1; i <= 25; i += 1) {
      d = recordDuration(d, "alt", i * 1000);
    }
    expect(d.alt).toHaveLength(20);
    expect(d.alt.slice(0, 2)).toEqual([6000, 7000]);
    expect(median(d.alt)).toBe(15500);
    expect(median([])).toBe(0);
  });

  it("ignores non-positive and non-finite samples", () => {
    let d: Record<string, readonly number[]> = {};
    d = recordDuration(d, "alt", 0);
    d = recordDuration(d, "alt", -5);
    d = recordDuration(d, "", 1000);
    d = recordDuration(d, null, 1000);
    expect(d).toEqual({});
    expect(median([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 10, 20])).toBe(15);
    expect(median(null)).toBe(0);
  });

  it("rounds recorded values and does not mutate the input", () => {
    const first = recordDuration({}, "alt", 1500.6);
    expect(first.alt).toEqual([1501]);
    const second = recordDuration(first, "alt", 2000);
    expect(first.alt).toEqual([1501]);
    expect(second.alt).toEqual([1501, 2000]);
  });

  it("folds narrow windows into a dot", () => {
    expect(layoutFor(519)).toBe("dot");
    expect(layoutFor(480)).toBe("dot");
    expect(layoutFor(520)).toBe("bar");
    expect(layoutFor(1280)).toBe("bar");
    // Source parity: Number(undefined) is NaN, and NaN < 520 is false, so it is a bar.
    expect(layoutFor(undefined)).toBe("bar");
    expect(layoutFor(null)).toBe("dot");
  });
});

describe("offline snapshots", () => {
  it("round-trips a snapshot within the window", () => {
    const raw = packOffline(
      { key: "agent:project:dashboard:x", runId: "run-1", startedAt: T0 },
      T0 + 5_000,
    );
    const back = unpackOffline(raw, T0 + 60_000);
    expect(back).toEqual({ key: "agent:project:dashboard:x", runId: "run-1", startedAt: T0 });
  });

  it("ignores stale, broken or foreign snapshots", () => {
    const raw = packOffline(
      { key: "agent:project:dashboard:x", runId: "run-1", startedAt: T0 },
      T0 + 5_000,
    );
    expect(unpackOffline(raw, T0 + 5_000 + 16 * 60_000)).toBeNull();
    expect(unpackOffline(raw, T0 + 5_000 + OFFLINE_MAX_MS)).toBeNull();
    expect(unpackOffline("{oops", T0)).toBeNull();
    expect(unpackOffline(JSON.stringify({ key: "not a session", at: T0 }), T0)).toBeNull();
    expect(unpackOffline(null, T0)).toBeNull();
    expect(unpackOffline(JSON.stringify({ key: "agent:metre:main", at: T0 }), T0)).toEqual({
      key: "agent:metre:main",
      runId: "",
      startedAt: 0,
    });
  });

  it("packs defaults as empty strings and zero", () => {
    const packed = JSON.parse(packOffline({}, 123));
    expect(packed).toEqual({ key: "", runId: "", startedAt: 0, at: 123 });
  });
});
