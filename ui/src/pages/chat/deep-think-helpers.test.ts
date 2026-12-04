// Control UI tests cover deep-think pure helpers behavior.
import { describe, expect, it } from "vitest";
import {
  buildDeepThinkRoleRows,
  computeDeepThinkStatusView,
  computeDeepThinkWorkView,
  DEEP_THINK_ACTIVE_REVIEW_PHASES,
  DEEP_THINK_MODE_AGENTS,
  DEEP_THINK_PHASE_LABELS,
  DEEP_THINK_TIERS,
  DEEP_THINK_WORK_LEVELS,
  DEEP_THINK_WORK_PHASE_LABELS,
  deepThinkClock,
  deepThinkModeFromSessionKey,
  deepThinkStorageKey,
  deepThinkWorkHeadline,
  deepThinkWorkPhaseLabel,
  deepThinkWorkRows,
  deepThinkWorkSessionKey,
  findDeepThinkTier,
  normalizeDeepThinkTier,
  resolveTierAsset,
  sessionDeepThinkTier,
  sessionDeepThinkStatusView,
} from "./deep-think-helpers.ts";

describe("DEEP_THINK_PHASE_LABELS", () => {
  it("keeps the eight phase labels verbatim", () => {
    expect(DEEP_THINK_PHASE_LABELS).toEqual({
      planning: "正在规划",
      dispatching: "正在分配",
      working: "协作处理中",
      coordinating: "正在整理结果",
      waiting: "等待下一批",
      summarizing: "全部完成，正在汇总",
      done: "本轮协作已完成",
      stopped: "本轮协作已停止",
    });
  });

  it("is frozen", () => {
    expect(Object.isFrozen(DEEP_THINK_PHASE_LABELS)).toBe(true);
  });
});

describe("DEEP_THINK_TIERS", () => {
  it("defines the four tiers in order with exact copy", () => {
    expect(DEEP_THINK_TIERS.map((tier) => tier.id)).toEqual(["base", "boost", "full", "marathon"]);
    expect(DEEP_THINK_TIERS.map((tier) => tier.label)).toEqual([
      "基础档",
      "加强档",
      "全开档",
      "长跑档",
    ]);
    expect(DEEP_THINK_TIERS.map((tier) => tier.numeral)).toEqual(["Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ"]);
    expect(DEEP_THINK_TIERS.map((tier) => tier.artPath)).toEqual([
      "/laolao-deep-think-base.png",
      "/laolao-deep-think-boost.png",
      "/laolao-deep-think-full.png",
      "/laolao-deep-think-marathon.png",
    ]);
    expect(DEEP_THINK_TIERS.map((tier) => tier.motionPath)).toEqual([
      "/laolao-deep-think-base.webm",
      "/laolao-deep-think-boost.webm",
      "/laolao-deep-think-full.webm",
      "/laolao-deep-think-marathon.webm",
    ]);
  });

  it("keeps the short copy and descriptions", () => {
    expect(DEEP_THINK_TIERS.map((tier) => tier.short)).toEqual([
      "按活儿种类走对的做法",
      "说做完，就要有真凭据",
      "多做几版，挑出最好的",
      "写好计划，一直做到完",
    ]);
    expect(DEEP_THINK_TIERS[1]?.desc).toBe(
      "每种活都要拿到它该有的证据才算完成：网页要打开看过、PPT 要看过交出去的文件、数据要重算过；拿不到就照实说",
    );
    expect(DEEP_THINK_TIERS[3]?.desc).toBe(
      "先写计划和验收清单，按里程碑一个个做、一个个验，中断了也能接着跑，最后再整体打磨一轮",
    );
  });

  it("is frozen", () => {
    expect(Object.isFrozen(DEEP_THINK_TIERS)).toBe(true);
  });
});

describe("resolveTierAsset", () => {
  it("returns the raw path when no resolver is supplied", () => {
    expect(resolveTierAsset("/laolao-deep-think-base.png")).toBe("/laolao-deep-think-base.png");
    expect(resolveTierAsset("/laolao-deep-think-base.png", null)).toBe(
      "/laolao-deep-think-base.png",
    );
  });

  it("routes through a host resolver", () => {
    const resolver = (path: string) => `/assets${path}`;
    expect(resolveTierAsset("/laolao-deep-think-base.png", resolver)).toBe(
      "/assets/laolao-deep-think-base.png",
    );
  });
});

describe("findDeepThinkTier / normalizeDeepThinkTier", () => {
  it("finds known tiers and rejects everything else", () => {
    expect(findDeepThinkTier("boost")?.label).toBe("加强档");
    expect(findDeepThinkTier("marathon")?.numeral).toBe("Ⅳ");
    expect(findDeepThinkTier("turbo")).toBeUndefined();
    expect(findDeepThinkTier("")).toBeUndefined();
    expect(findDeepThinkTier(null)).toBeUndefined();
    expect(findDeepThinkTier(undefined)).toBeUndefined();
  });

  it("normalizes a stored value to a tier id or empty string", () => {
    expect(normalizeDeepThinkTier("base")).toBe("base");
    expect(normalizeDeepThinkTier("full")).toBe("full");
    expect(normalizeDeepThinkTier("ultra")).toBe("");
    expect(normalizeDeepThinkTier("")).toBe("");
    expect(normalizeDeepThinkTier(null)).toBe("");
    expect(normalizeDeepThinkTier(undefined)).toBe("");
  });
});

describe("deepThinkStorageKey", () => {
  it("uses the session key or the default fallback", () => {
    expect(deepThinkStorageKey("agent:main:main")).toBe("laolao:deep-think-tier:agent:main:main");
    expect(deepThinkStorageKey("")).toBe("laolao:deep-think-tier:default");
    expect(deepThinkStorageKey(null)).toBe("laolao:deep-think-tier:default");
    expect(deepThinkStorageKey(undefined)).toBe("laolao:deep-think-tier:default");
  });
});

describe("buildDeepThinkRoleRows", () => {
  const workflow = {
    kindLabel: "网页",
    label: "深度研究",
    stages: [
      { label: "检索", used: true },
      { label: "核对", used: false },
    ],
  };

  it("projects kind, route, stages and roles in order", () => {
    expect(
      buildDeepThinkRoleRows(
        [
          { role: "writer", label: "写手", completed: 1, required: 2, pending: 1 },
          { label: "审稿", completed: 5, required: 3 },
        ],
        0,
        workflow,
      ),
    ).toEqual({
      rows: [
        { key: "workflow-kind", label: "活儿种类", value: "网页" },
        { key: "workflow-route", label: "本次流程", value: "深度研究" },
        { key: "workflow-stages", label: "已用 / 待用", value: "检索 / 核对" },
        { key: "writer", label: "写手", value: "1/2 · 1 进行中" },
        { key: "审稿", label: "审稿", value: "3/3" },
      ],
      retryNotice: null,
    });
  });

  it("omits the route row when it repeats the kind label", () => {
    expect(
      buildDeepThinkRoleRows([{ role: "x", completed: 0, required: 1 }], 0, {
        kindLabel: "PPT",
        label: "PPT",
        stages: [{ label: "排版", used: true }],
      }).rows,
    ).toEqual([
      { key: "workflow-kind", label: "活儿种类", value: "PPT" },
      { key: "workflow-stages", label: "已用 / 待用", value: "排版 / 无" },
      { key: "x", label: "x", value: "0/1" },
    ]);
  });

  it("falls back to 无 for empty used or pending stages", () => {
    const rows = buildDeepThinkRoleRows([], 0, { label: "深度研究", stages: [] }).rows;
    expect(rows).toEqual([
      { key: "workflow-route", label: "本次流程", value: "深度研究" },
      { key: "workflow-stages", label: "已用 / 待用", value: "无 / 无" },
    ]);
  });

  it("treats a missing stage array as empty", () => {
    const rows = buildDeepThinkRoleRows([], 0, { label: "深度研究" }).rows;
    expect(rows).toEqual([
      { key: "workflow-route", label: "本次流程", value: "深度研究" },
      { key: "workflow-stages", label: "已用 / 待用", value: "无 / 无" },
    ]);
  });

  it("only shows the stage row when a workflow label exists", () => {
    expect(buildDeepThinkRoleRows([], 0, { kindLabel: "网页" }).rows).toEqual([
      { key: "workflow-kind", label: "活儿种类", value: "网页" },
    ]);
    expect(buildDeepThinkRoleRows([], 0, null).rows).toEqual([]);
    expect(buildDeepThinkRoleRows([], 0, undefined).rows).toEqual([]);
  });

  it("truncates completed at required and clamps non-numeric counts to zero", () => {
    expect(
      buildDeepThinkRoleRows(
        [
          { role: "over", completed: 5, required: 3 },
          { role: "bad", completed: "x", required: "2" },
          { role: "neg", completed: -1, required: 2 },
        ],
        0,
        null,
      ).rows,
    ).toEqual([
      { key: "over", label: "over", value: "3/3" },
      { key: "bad", label: "bad", value: "0/2" },
      { key: "neg", label: "neg", value: "-1/2" },
    ]);
  });

  it("names roles without role or label 协作 and keeps the pending suffix", () => {
    expect(
      buildDeepThinkRoleRows([{ completed: 0, required: 4, pending: 2 }], 0, null).rows,
    ).toEqual([{ key: "协作", label: "协作", value: "0/4 · 2 进行中" }]);
  });

  it("reuses a row for duplicate role keys (last wins, no duplicate rows)", () => {
    expect(
      buildDeepThinkRoleRows(
        [
          { role: "a", label: "A", completed: 1, required: 2 },
          { role: "a", label: "B", completed: 0, required: 1 },
        ],
        0,
        null,
      ).rows,
    ).toEqual([{ key: "a", label: "B", value: "0/1" }]);
  });

  it("ignores non-array roles", () => {
    expect(buildDeepThinkRoleRows(null, 0, null).rows).toEqual([]);
    expect(buildDeepThinkRoleRows("nope", 0, null).rows).toEqual([]);
  });

  it("adds the retry notice only when failed children are truthy", () => {
    expect(buildDeepThinkRoleRows([], 2, null).retryNotice).toBe("2 项已自动补位重试");
    expect(buildDeepThinkRoleRows([], 3, null).retryNotice).toBe("3 项已自动补位重试");
    expect(buildDeepThinkRoleRows([], 0, null).retryNotice).toBeNull();
    expect(buildDeepThinkRoleRows([], undefined, null).retryNotice).toBeNull();
    expect(buildDeepThinkRoleRows([], null, null).retryNotice).toBeNull();
  });
});

describe("computeDeepThinkStatusView", () => {
  const now = 1_700_000_000_000;

  it("marks a just-finished run ended recently inside the 12s window", () => {
    expect(
      computeDeepThinkStatusView({ complete: true, endedAt: now - 11_999 }, now).endedRecently,
    ).toBe(true);
    expect(
      computeDeepThinkStatusView({ complete: true, endedAt: now - 12_000 }, now).endedRecently,
    ).toBe(false);
    expect(
      computeDeepThinkStatusView({ complete: true, endedAt: now - 30_000 }, now).endedRecently,
    ).toBe(false);
  });

  it("does not mark incomplete or missing-ended runs as recently ended", () => {
    expect(computeDeepThinkStatusView({ complete: false, endedAt: now }, now).endedRecently).toBe(
      false,
    );
    expect(computeDeepThinkStatusView({ complete: true }, now).endedRecently).toBe(false);
    expect(computeDeepThinkStatusView({}, now).endedRecently).toBe(false);
  });

  it("is visible while active or during the finished banner window", () => {
    expect(computeDeepThinkStatusView({ active: true }, now).visible).toBe(true);
    expect(
      computeDeepThinkStatusView({ active: false, complete: true, endedAt: now - 1_000 }, now)
        .visible,
    ).toBe(true);
    expect(
      computeDeepThinkStatusView({ active: false, complete: true, endedAt: now - 12_000 }, now)
        .visible,
    ).toBe(false);
    expect(computeDeepThinkStatusView({ active: false }, now).visible).toBe(false);
    expect(computeDeepThinkStatusView(null, now).visible).toBe(false);
    expect(computeDeepThinkStatusView(undefined, now).visible).toBe(false);
  });

  it("is active only while running and not complete", () => {
    expect(computeDeepThinkStatusView({ active: true, complete: false }, now).isActive).toBe(true);
    expect(computeDeepThinkStatusView({ active: true, complete: true }, now).isActive).toBe(false);
    expect(computeDeepThinkStatusView({ active: false }, now).isActive).toBe(false);
  });

  it("defaults the phase to working and labels unknown phases 协作处理中", () => {
    expect(computeDeepThinkStatusView({}, now).phase).toBe("working");
    expect(computeDeepThinkStatusView({}, now).phaseLabel).toBe("协作处理中");
    expect(computeDeepThinkStatusView({ phase: "planning" }, now).phaseLabel).toBe("正在规划");
    expect(computeDeepThinkStatusView({ phase: "summarizing" }, now).phaseLabel).toBe(
      "全部完成，正在汇总",
    );
    expect(computeDeepThinkStatusView({ phase: "mystery" }, now).phaseLabel).toBe("协作处理中");
    expect(computeDeepThinkStatusView({ phase: "toString" }, now).phase).toBe("toString");
  });

  it("clamps required and completed counts", () => {
    expect(computeDeepThinkStatusView({ required: -3, completed: 2 }, now).required).toBe(0);
    expect(computeDeepThinkStatusView({ required: "4", completed: "2" }, now)).toMatchObject({
      required: 4,
      completed: 2,
    });
    expect(computeDeepThinkStatusView({ required: 3, completed: 5 }, now).completed).toBe(3);
    expect(computeDeepThinkStatusView({ required: 3, completed: -2 }, now).completed).toBe(0);
    expect(computeDeepThinkStatusView({ required: 3, completed: "x" }, now).completed).toBe(0);
    expect(computeDeepThinkStatusView({ completed: 9 }, now).completed).toBe(9);
  });

  it("sums pending and reserved into underway, clamped at zero", () => {
    expect(computeDeepThinkStatusView({ pending: 2, reserved: 3 }, now).underway).toBe(5);
    expect(computeDeepThinkStatusView({ pending: -2, reserved: 1 }, now).underway).toBe(0);
    expect(computeDeepThinkStatusView({ pending: "2", reserved: "1" }, now).underway).toBe(3);
  });

  it("rounds progress to three decimals and zeroes it without required", () => {
    expect(computeDeepThinkStatusView({ required: 3, completed: 1 }, now).progress).toBe(0.333);
    expect(computeDeepThinkStatusView({ required: 3, completed: 2 }, now).progress).toBe(0.667);
    expect(computeDeepThinkStatusView({ required: 3, completed: 3 }, now).progress).toBe(1);
    expect(computeDeepThinkStatusView({ completed: 2 }, now).progress).toBe(0);
  });

  it("labels the count from required/completed/underway or spawned", () => {
    expect(
      computeDeepThinkStatusView({ required: 3, completed: 1, pending: 2 }, now).countLabel,
    ).toBe("1/3 · 2 项进行中");
    expect(computeDeepThinkStatusView({ required: 3, completed: 1 }, now).countLabel).toBe("1/3");
    expect(computeDeepThinkStatusView({ spawned: 4 }, now).countLabel).toBe("4 项协作");
    expect(computeDeepThinkStatusView({}, now).countLabel).toBe("0 项协作");
  });

  it("prefixes the workflow label and keeps the count when required is set", () => {
    expect(
      computeDeepThinkStatusView(
        { required: 2, completed: 1, pending: 1, workflow: { label: "深度研究" } },
        now,
      ).countLabel,
    ).toBe("深度研究 · 1/2 · 1 项进行中");
    expect(computeDeepThinkStatusView({ workflow: { label: "深度研究" } }, now).countLabel).toBe(
      "深度研究",
    );
    expect(
      computeDeepThinkStatusView({ spawned: 3, workflow: { label: "深度研究" } }, now).countLabel,
    ).toBe("深度研究");
  });
});

describe("work panel constants", () => {
  it("keeps the review phase labels and the mode-dependent answering label", () => {
    expect(DEEP_THINK_WORK_PHASE_LABELS.armed).toBe("正在准备推演");
    expect(DEEP_THINK_WORK_PHASE_LABELS.reviewing).toBe("正在批评与核对");
    expect(DEEP_THINK_WORK_PHASE_LABELS.skipped).toBe("这次没核对");
    expect(deepThinkWorkPhaseLabel("answering", "metre")).toBe("正在回答");
    expect(deepThinkWorkPhaseLabel("answering", "chat")).toBe("碧琪在回答");
    expect(deepThinkWorkPhaseLabel("fixing", "chat")).toBe("按批评修改中");
    expect(deepThinkWorkPhaseLabel("nope", "chat")).toBe("");
    expect(deepThinkWorkPhaseLabel(undefined, "chat")).toBe("");
  });

  it("maps work levels and active review phases", () => {
    expect(DEEP_THINK_WORK_LEVELS.medium).toBe("Medium");
    expect(DEEP_THINK_WORK_LEVELS.xhigh).toBe("XHigh");
    expect(DEEP_THINK_WORK_LEVELS.marathon).toBe("长跑档");
    expect([...DEEP_THINK_ACTIVE_REVIEW_PHASES].toSorted()).toEqual([
      "answering",
      "armed",
      "fixing",
      "reviewing",
    ]);
  });
});

describe("deepThinkModeFromSessionKey / deepThinkWorkSessionKey", () => {
  it("derives the mode from the session key prefix", () => {
    expect(deepThinkModeFromSessionKey("agent:main:main")).toBe("chat");
    expect(deepThinkModeFromSessionKey("agent:project:p1")).toBe("project");
    expect(deepThinkModeFromSessionKey("agent:thinking:t1")).toBe("thinking");
    expect(deepThinkModeFromSessionKey("agent:learning:l1")).toBe("learning");
    expect(deepThinkModeFromSessionKey("agent:unrestricted:u1")).toBe("unrestricted");
    expect(deepThinkModeFromSessionKey("agent:metre:m1")).toBe("metre");
    expect(deepThinkModeFromSessionKey("agent:other:x")).toBe("chat");
    expect(deepThinkModeFromSessionKey("")).toBe("chat");
  });

  it("only keeps the session key when its agent matches the current mode", () => {
    expect(DEEP_THINK_MODE_AGENTS.chat).toBe("main");
    expect(deepThinkWorkSessionKey("agent:main:main", "chat")).toBe("agent:main:main");
    expect(deepThinkWorkSessionKey("agent:metre:m1", "metre")).toBe("agent:metre:m1");
    expect(deepThinkWorkSessionKey("agent:main:main", "project")).toBe("");
    // The subagent filter lives in refreshStatus, not in the session-key match.
    expect(deepThinkWorkSessionKey("agent:main:subagent:x", "chat")).toBe("agent:main:subagent:x");
    expect(deepThinkWorkSessionKey("", "chat")).toBe("");
    expect(deepThinkWorkSessionKey(null, "chat")).toBe("");
  });
});

describe("deepThinkClock", () => {
  it("formats m:ss rounded to whole seconds and clamped at zero", () => {
    expect(deepThinkClock(0)).toBe("0:00");
    expect(deepThinkClock(999)).toBe("0:01");
    expect(deepThinkClock(1_000)).toBe("0:01");
    expect(deepThinkClock(59_400)).toBe("0:59");
    expect(deepThinkClock(59_600)).toBe("1:00");
    expect(deepThinkClock(89_400)).toBe("1:29");
    expect(deepThinkClock(600_000)).toBe("10:00");
    expect(deepThinkClock(-5_000)).toBe("0:00");
  });
});

describe("deepThinkWorkRows", () => {
  it("flattens reasoning jobs, tier children and background commands", () => {
    const rows = deepThinkWorkRows({
      reasoning: {
        jobs: [
          { id: "j1", state: "running", label: "写手", model: "openai/gpt-5", summary: "s" },
          { id: "j2", state: "done" },
        ],
      },
      tier: {
        children: [
          { id: "c1", state: "running", roleLabel: "审稿", model: "m" },
          { id: "c2", state: "done", summary: "完成" },
        ],
      },
      background: [
        { id: "b1", state: "running", command: "pnpm test" },
        { id: "b2", state: "done", command: "pnpm build", woke: true },
      ],
    });
    expect(rows.map((row) => row.key)).toEqual([
      "job:j1",
      "job:j2",
      "child:c1",
      "child:c2",
      "bg:b1",
      "bg:b2",
    ]);
    expect(rows[1]).toMatchObject({ kind: "job", title: "协作" });
    expect(rows[2]).toMatchObject({ kind: "child", title: "审稿", summary: "进行中…" });
    expect(rows[3]).toMatchObject({ kind: "child", title: "协作", summary: "完成" });
    expect(rows[4]).toMatchObject({ kind: "bg", title: "后台命令", summary: "pnpm test" });
    expect(rows[5]).toMatchObject({ state: "done", summary: "pnpm build · 已叫醒碧琪" });
  });

  it("uses the metre wording for a woken background command", () => {
    const rows = deepThinkWorkRows(
      { background: [{ id: "b", state: "done", command: "run", woke: true }] },
      "metre",
    );
    expect(rows[0]?.summary).toBe("run · 已接着做");
  });

  it("returns an empty list for missing status", () => {
    expect(deepThinkWorkRows(null)).toEqual([]);
    expect(deepThinkWorkRows(undefined)).toEqual([]);
    expect(deepThinkWorkRows({})).toEqual([]);
  });
});

describe("deepThinkWorkHeadline", () => {
  it("leads with the level and review phase, plus the fixing round", () => {
    expect(deepThinkWorkHeadline({ reasoning: { phase: "reviewing", level: "high" } }, [])).toBe(
      "High · 正在批评与核对",
    );
    expect(
      deepThinkWorkHeadline({ reasoning: { phase: "fixing", level: "max", round: 2 } }, []),
    ).toBe("Max · 按批评修改中 · 第 2 轮");
    expect(deepThinkWorkHeadline({ reasoning: { phase: "fixing" } }, [])).toBe("按批评修改中");
  });

  it("falls back to the tier phase then the background count", () => {
    expect(deepThinkWorkHeadline({ tier: { active: true, phase: "planning" } }, [])).toBe(
      "正在规划",
    );
    expect(deepThinkWorkHeadline({ tier: { active: true, phase: "unknown" } }, [])).toBe(
      "协作处理中",
    );
    const rows = deepThinkWorkRows({
      background: [
        { id: "a", state: "running", command: "x" },
        { id: "b", state: "running", command: "y" },
        { id: "c", state: "done", command: "z" },
      ],
    });
    expect(deepThinkWorkHeadline({}, rows)).toBe("后台命令 · 2 个在跑");
    expect(deepThinkWorkHeadline({}, [])).toBe("后台工作已完成");
  });
});

describe("computeDeepThinkWorkView", () => {
  const now = 1_700_000_000_000;

  it("is active when a row is running and reports counts, clock and icon", () => {
    const view = computeDeepThinkWorkView(
      {
        background: [{ id: "b", state: "running", command: "run", startedAt: now - 65_000 }],
      },
      now,
    );
    expect(view.active).toBe(true);
    expect(view.visible).toBe(true);
    expect(view.iconState).toBe("running");
    expect(view.totalCount).toBe(1);
    expect(view.doneCount).toBe(0);
    expect(view.countLabel).toBe("0/1");
    expect(view.startedAt).toBe(now - 65_000);
    expect(view.timeLabel).toBe("1:05");
    expect(view.headline).toBe("后台命令 · 1 个在跑");
  });

  it("is active during an active review phase", () => {
    const view = computeDeepThinkWorkView({ reasoning: { phase: "reviewing" } }, now);
    expect(view.active).toBe(true);
    expect(view.visible).toBe(true);
    expect(view.headline).toBe("正在批评与核对");
  });

  it("is active for an incomplete active tier", () => {
    const view = computeDeepThinkWorkView(
      { tier: { active: true, complete: false, phase: "working" } },
      now,
    );
    expect(view.active).toBe(true);
    expect(view.visible).toBe(true);
    expect(view.headline).toBe("协作处理中");
  });

  it("keeps a finished run visible for 20s and then hides it", () => {
    const status = {
      reasoning: { phase: "passed", updatedAt: now - 19_999 },
      tier: {
        children: [{ id: "c", state: "done", startedAt: now - 10_000, endedAt: now - 1_000 }],
      },
    };
    const recent = computeDeepThinkWorkView(status, now);
    expect(recent.active).toBe(false);
    expect(recent.recent).toBe(true);
    expect(recent.visible).toBe(true);
    expect(recent.iconState).toBe("done");

    const stale = computeDeepThinkWorkView(
      {
        reasoning: { phase: "passed", updatedAt: now - 20_000 },
        tier: { children: [{ id: "c", state: "done", endedAt: now - 20_000 }] },
      },
      now,
    );
    expect(stale.recent).toBe(false);
    expect(stale.visible).toBe(false);
  });

  it("stays visible while expanded even after the recent window", () => {
    const view = computeDeepThinkWorkView(
      { tier: { children: [{ id: "c", state: "done", endedAt: now - 60_000 }] } },
      now,
      { expanded: true },
    );
    expect(view.recent).toBe(false);
    expect(view.visible).toBe(true);
  });

  it("hides when there are no rows and nothing is active", () => {
    const view = computeDeepThinkWorkView({}, now);
    expect(view.rows).toEqual([]);
    expect(view.visible).toBe(false);
    expect(view.countLabel).toBe("");
    expect(view.timeLabel).toBe("");
    expect(view.startedAt).toBeNull();
  });

  it("reports a failed icon when failures exist without a done row", () => {
    const failed = computeDeepThinkWorkView(
      {
        tier: {
          children: [
            { id: "a", state: "failed", endedAt: now - 1_000 },
            { id: "b", state: "done", endedAt: now - 1_000 },
          ],
        },
      },
      now,
    );
    expect(failed.iconState).toBe("done");
    expect(failed.doneCount).toBe(2);

    const onlyFailed = computeDeepThinkWorkView(
      {
        reasoning: { phase: "unresolved", updatedAt: now - 1_000 },
        tier: { children: [{ id: "a", state: "failed", endedAt: now - 1_000 }] },
      },
      now,
    );
    expect(onlyFailed.iconState).toBe("failed");
  });

  it("keeps the last active time when the panel goes idle", () => {
    const first = computeDeepThinkWorkView({ reasoning: { phase: "reviewing" } }, now);
    expect(first.lastActiveAt).toBe(now);
    const later = computeDeepThinkWorkView(
      { reasoning: { phase: "passed", updatedAt: now - 5_000 } },
      now + 10_000,
      { lastActiveAt: first.lastActiveAt },
    );
    expect(later.active).toBe(false);
    expect(later.lastActiveAt).toBe(now);
    expect(later.recent).toBe(true);
  });
});

describe("sessionDeepThinkTier / sessionDeepThinkStatusView", () => {
  it("maps a session's thinkingLevel onto the tier vocabulary; off/unknown is empty", () => {
    expect(sessionDeepThinkTier({ thinkingLevel: "low" })).toBe("base");
    expect(sessionDeepThinkTier({ thinkingLevel: "medium" })).toBe("boost");
    expect(sessionDeepThinkTier({ thinkingLevel: "high" })).toBe("full");
    expect(sessionDeepThinkTier({ thinkingLevel: "ultra" })).toBe("marathon");
    expect(sessionDeepThinkTier({ thinkingLevel: "max" })).toBe("marathon");
    expect(sessionDeepThinkTier({ thinkingLevel: "adaptive" })).toBe("boost");
    expect(sessionDeepThinkTier({ thinkingLevel: "off" })).toBe("");
    expect(sessionDeepThinkTier({})).toBe("");
    expect(sessionDeepThinkTier(null)).toBe("");
  });

  it("projects a live session row into the status view without a deep-think RPC", () => {
    const running = sessionDeepThinkStatusView(
      { thinkingLevel: "high", status: "running", hasActiveRun: true },
      1_000,
    );
    expect(running.isActive).toBe(true);
    expect(running.phase).toBe("working");
    expect(running.phaseLabel).toBe("协作处理中");
    expect(running.countLabel).toContain("全开档");
    expect(running.progress).toBe(0);

    // A settled session is not active and has no banner.
    const settled = sessionDeepThinkStatusView({ thinkingLevel: "high", status: "done" }, 1_000);
    expect(settled.isActive).toBe(false);
    expect(settled.visible).toBe(false);
  });

  it("uses the count label for 'N 项协作' when no tier is set", () => {
    const view = sessionDeepThinkStatusView({ status: "running", hasActiveRun: true }, 1_000);
    expect(view.isActive).toBe(true);
    expect(view.countLabel).not.toContain("档");
  });

  it("treats a session with activeRunIds as running even without status/hasActiveRun", () => {
    // run-lifecycle.ts reads activeRunIds as a live-run signal on its own, so
    // a row that has run ids but no `status: "running"` / `hasActiveRun: true`
    // must still project an active deep-think view.
    const view = sessionDeepThinkStatusView(
      { thinkingLevel: "high", status: "done", activeRunIds: ["run-1"] },
      1_000,
    );
    expect(view.isActive).toBe(true);
    expect(view.visible).toBe(true);
    expect(view.phase).toBe("working");
    expect(view.countLabel).toContain("全开档");

    // An empty id list is not a live run.
    const empty = sessionDeepThinkStatusView(
      { thinkingLevel: "high", status: "done", activeRunIds: [] },
      1_000,
    );
    expect(empty.isActive).toBe(false);
    expect(empty.visible).toBe(false);
  });
});
