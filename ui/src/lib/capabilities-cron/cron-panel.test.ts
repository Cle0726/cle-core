import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSchedule,
  clock,
  createCronPanel,
  describeSchedule,
  pad,
  when,
  zoneName,
} from "./cron-panel.ts";
import type { CronPanelDeps, RequestFn } from "./cron-panel.ts";

const FAKE_NOW = new Date(2024, 2, 15, 12, 0, 0).getTime();

// jsdom 未实现 scrollIntoView，openSheet() 内部会调用它；在此补一个空实现，
// 避免测试运行时产生未处理的 rejection（不改动被测模块）。
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function scrollIntoViewStub() {};
}

describe("when", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FAKE_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("ms 为 0（假值）返回空字符串", () => {
    expect(when(0)).toBe("");
  });

  it("今天的时间点返回「今天 HH:MM」", () => {
    const ms = new Date(2024, 2, 15, 9, 30).getTime();
    expect(when(ms)).toBe("今天 09:30");
  });

  it("明天的时间点返回「明天 HH:MM」", () => {
    const ms = new Date(2024, 2, 16, 8, 0).getTime();
    expect(when(ms)).toBe("明天 08:00");
  });

  it("昨天的时间点返回「昨天 HH:MM」", () => {
    const ms = new Date(2024, 2, 14, 23, 0).getTime();
    expect(when(ms)).toBe("昨天 23:00");
  });

  it("相差多天返回「M月D日 HH:MM」", () => {
    const ms = new Date(2024, 2, 20, 7, 5).getTime();
    expect(when(ms)).toBe("3月20日 07:05");
  });

  it("过去更早的日期同样返回「M月D日 HH:MM」", () => {
    const ms = new Date(2024, 1, 28, 18, 45).getTime();
    expect(when(ms)).toBe("2月28日 18:45");
  });
});

describe("zoneName", () => {
  it("America/Los_Angeles 返回「洛杉矶时间」", () => {
    expect(zoneName("America/Los_Angeles")).toBe("洛杉矶时间");
  });

  it("Asia/Shanghai 返回「北京时间」", () => {
    expect(zoneName("Asia/Shanghai")).toBe("北京时间");
  });

  it("UTC 返回「UTC」", () => {
    expect(zoneName("UTC")).toBe("UTC");
  });

  it("Asia/Tokyo 返回「东京时间」", () => {
    expect(zoneName("Asia/Tokyo")).toBe("东京时间");
  });

  it("未知时区：按实现回退，原样返回传入的 tz 字符串", () => {
    expect(zoneName("Asia/Kolkata")).toBe("Asia/Kolkata");
    expect(zoneName("")).toBe("");
  });
});

describe("describeSchedule", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FAKE_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("every：30 分钟间隔，不足一小时按分钟显示", () => {
    const r = describeSchedule({ schedule: { kind: "every", everyMs: 30 * 60000 } });
    expect(r.big).toBe("30 分钟");
    expect(r.small).toBe("每隔");
    expect(r.mono).toBeUndefined();
  });

  it("every：120 分钟整除 60，按小时显示", () => {
    const r = describeSchedule({ schedule: { kind: "every", everyMs: 120 * 60000 } });
    expect(r.big).toBe("2 小时");
    expect(r.small).toBe("每隔");
  });

  it("at：未来的一次性时间，big 是时刻，small 是「明天 · 一次」", () => {
    const at = new Date(2024, 2, 16, 8, 0).toISOString();
    const r = describeSchedule({ schedule: { kind: "at", at } });
    expect(r.big).toBe("08:00");
    expect(r.small).toBe("明天 · 一次");
  });

  it("at：过去的一次性时间，small 是「昨天 · 一次」", () => {
    const at = new Date(2024, 2, 14, 23, 0).toISOString();
    const r = describeSchedule({ schedule: { kind: "at", at } });
    expect(r.big).toBe("23:00");
    expect(r.small).toBe("昨天 · 一次");
  });

  it("cron：每天固定时间，small 为「每天」", () => {
    const r = describeSchedule({ schedule: { kind: "cron", expr: "0 8 * * *" } });
    expect(r.big).toBe("08:00");
    expect(r.small).toBe("每天");
    expect(r.mono).toBeUndefined();
  });

  it("cron：每周多天，small 列出对应星期", () => {
    const r = describeSchedule({ schedule: { kind: "cron", expr: "30 9 * * 1,3" } });
    expect(r.big).toBe("09:30");
    expect(r.small).toBe("每周一、三");
  });

  it("cron：表达式不匹配正则，回退为自定义/mono", () => {
    const r = describeSchedule({ schedule: { kind: "cron", expr: "*/5 * * * *" } });
    expect(r.big).toBe("自定义");
    expect(r.small).toBe("*/5 * * * *");
    expect(r.mono).toBe(true);
  });

  it("job 没有 schedule 字段：按实现兜底为自定义，small 为空字符串", () => {
    const r = describeSchedule({});
    expect(r.big).toBe("自定义");
    expect(r.small).toBe("");
    expect(r.mono).toBe(true);
  });
});

function baseForm(overrides: Partial<Parameters<typeof buildSchedule>[0]> = {}) {
  return {
    kind: "daily" as const,
    everyAmount: "10",
    everyUnit: "m" as const,
    onceValue: "",
    tz: "",
    defaultTz: "Asia/Shanghai",
    cronExpr: "",
    time: "08:00",
    days: [] as string[],
    ...overrides,
  };
}

describe("buildSchedule", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FAKE_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("daily：生成每天固定时间的 cron 表达式", () => {
    const r = buildSchedule(baseForm({ kind: "daily", time: "08:00" }));
    expect(r.kind).toBe("cron");
    expect((r as { expr: string }).expr).toBe("0 8 * * *");
    expect((r as { tz: string }).tz).toBe("Asia/Shanghai");
  });

  it("daily：time 不是合法数字组合时抛错「选一下几点。」", () => {
    expect(() => buildSchedule(baseForm({ kind: "daily", time: "" }))).toThrow("选一下几点。");
  });

  it("weekly：多天按实现排序后用逗号拼接", () => {
    const r = buildSchedule(baseForm({ kind: "weekly", time: "09:30", days: ["3", "1"] }));
    expect(r.kind).toBe("cron");
    expect((r as { expr: string }).expr).toBe("30 9 * * 1,3");
  });

  it("every：有效分钟数，返回 everyMs", () => {
    const r = buildSchedule(baseForm({ kind: "every", everyAmount: "10", everyUnit: "m" }));
    expect(r.kind).toBe("every");
    expect((r as { everyMs: number }).everyMs).toBe(600000);
  });

  it("every：小时单位换算为分钟再转毫秒", () => {
    const r = buildSchedule(baseForm({ kind: "every", everyAmount: "2", everyUnit: "h" }));
    expect((r as { everyMs: number }).everyMs).toBe(2 * 60 * 60000);
  });

  it("every：小于 1 分钟抛错「间隔填 1 分钟到 1 年之间。」", () => {
    expect(() =>
      buildSchedule(baseForm({ kind: "every", everyAmount: "0", everyUnit: "m" })),
    ).toThrow("间隔填 1 分钟到 1 年之间。");
  });

  it("every：超过 1 年（525600 分钟）抛错", () => {
    expect(() =>
      buildSchedule(baseForm({ kind: "every", everyAmount: "525601", everyUnit: "m" })),
    ).toThrow("间隔填 1 分钟到 1 年之间。");
  });

  it("once：未来时间，返回 at 的 ISO 字符串", () => {
    const future = new Date(2024, 2, 16, 8, 0);
    const r = buildSchedule(baseForm({ kind: "once", onceValue: future.toISOString() }));
    expect(r.kind).toBe("at");
    expect((r as { at: string }).at).toBe(future.toISOString());
  });

  it("once：过去时间抛错「选一个还没到的时间。」", () => {
    const past = new Date(2024, 2, 14, 8, 0).toISOString();
    expect(() => buildSchedule(baseForm({ kind: "once", onceValue: past }))).toThrow(
      "选一个还没到的时间。",
    );
  });

  it("once：无法解析的时间字符串抛错", () => {
    expect(() => buildSchedule(baseForm({ kind: "once", onceValue: "not-a-date" }))).toThrow(
      "选一个还没到的时间。",
    );
  });

  it("cron：合法表达式与时区，原样返回 expr/tz", () => {
    const r = buildSchedule(baseForm({ kind: "cron", cronExpr: "0 8 * * *", tz: "Asia/Tokyo" }));
    expect(r.kind).toBe("cron");
    expect((r as { expr: string }).expr).toBe("0 8 * * *");
    expect((r as { tz: string }).tz).toBe("Asia/Tokyo");
    expect((r as { staggerMs: number }).staggerMs).toBe(0);
  });

  it("cron：表达式为空（不满足 5 段格式）抛错「时间表达式是 5 段：分 时 日 月 周。」", () => {
    expect(() => buildSchedule(baseForm({ kind: "cron", cronExpr: "" }))).toThrow(
      "时间表达式是 5 段：分 时 日 月 周。",
    );
  });

  it("cron：tz 留空时回退到 defaultTz", () => {
    const r = buildSchedule(
      baseForm({ kind: "cron", cronExpr: "0 8 * * *", tz: "", defaultTz: "UTC" }),
    );
    expect((r as { tz: string }).tz).toBe("UTC");
  });

  it("cron/daily/weekly：非法时区抛错「这个时区认不出来，例如 Asia/Shanghai。」", () => {
    expect(() =>
      buildSchedule(baseForm({ kind: "cron", cronExpr: "0 8 * * *", tz: "Not/AZone" })),
    ).toThrow("这个时区认不出来，例如 Asia/Shanghai。");
  });
});

type RequestOverrides = Record<string, (params?: Record<string, unknown>) => unknown>;

function makeDeps(
  depsOverrides: Partial<CronPanelDeps> = {},
  requestOverrides: RequestOverrides = {},
): { deps: CronPanelDeps; request: RequestFn & ReturnType<typeof vi.fn> } {
  const request = vi.fn(async (name: string, params?: Record<string, unknown>) => {
    if (requestOverrides[name]) {
      return requestOverrides[name](params);
    }
    if (name === "cron.list") {
      return { jobs: [] };
    }
    if (name === "cron.status") {
      return { enabled: true };
    }
    if (name === "pinkie.cron.targets") {
      return { targets: [] };
    }
    return {};
  }) as unknown as RequestFn & ReturnType<typeof vi.fn>;
  return { deps: { doc: document, request, ...depsOverrides }, request };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await Promise.resolve();
  }
}

describe("createCronPanel", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
  });

  afterEach(() => {
    container.remove();
  });

  it("mount 后父节点含面板根节点，class 带 pinkie-user-settings__ 前缀，并渲染 alarm SVG 图标", async () => {
    const { deps } = makeDeps();
    createCronPanel(deps).mount(container);
    await flush();
    const box = container.querySelector("#pinkie-schedules");
    expect(box).not.toBeNull();
    expect(box!.className).toContain("pinkie-user-settings__card");
    expect(box!.className).toContain("pk-cap");
    const icon = box!.querySelector(".pinkie-user-settings__icon");
    expect(icon?.textContent).toBe("");
    const svg = icon?.querySelector("svg.pinkie-page-mark");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg?.querySelector("path")?.getAttribute("d")).toBe(
      "M4 13a8 8 0 1 0 16 0 8 8 0 1 0-16 0ZM12 9v4l3 2M3 6l4-3m10 0 4 3",
    );
  });

  it("存在 Pinkie.pageTools.putIcon 时优先委托绘制 alarm 图标", async () => {
    const win = window as unknown as Record<string, unknown>;
    const prevPinkie = win.Pinkie;
    const putIcon = vi.fn((host: Element, name: string) => {
      host.setAttribute("data-icon-name", name);
    });
    win.Pinkie = { pageTools: { putIcon } };
    try {
      const { deps } = makeDeps();
      createCronPanel(deps).mount(container);
      await flush();
      const icon = container.querySelector("#pinkie-schedules .pinkie-user-settings__icon");
      expect(putIcon).toHaveBeenCalledWith(icon, "alarm");
      expect(icon?.getAttribute("data-icon-name")).toBe("alarm");
    } finally {
      if (prevPinkie === undefined) {
        delete win.Pinkie;
      } else {
        win.Pinkie = prevPinkie;
      }
    }
  });

  it("mount 时按 load() 实现并发调用 cron.list / cron.status / pinkie.cron.targets", async () => {
    const { deps, request } = makeDeps();
    createCronPanel(deps).mount(container);
    await flush();
    const names = request.mock.calls.map((c) => c[0]);
    expect(names).toContain("cron.list");
    expect(names).toContain("cron.status");
    expect(names).toContain("pinkie.cron.targets");
    const listCall = request.mock.calls.find((c) => c[0] === "cron.list");
    expect(listCall?.[1]).toEqual({ includeDisabled: true, limit: 100, offset: 0 });
  });

  it("jobsCache 为空时，面板里能查到 3 个预设模板文案", async () => {
    const { deps } = makeDeps();
    createCronPanel(deps).mount(container);
    await flush();
    const text = container.textContent || "";
    expect(text).toContain("早上的天气");
    expect(text).toContain("周一的待办");
    expect(text).toContain("睡前小结");
  });

  it("有任务时不渲染空状态的预设模板", async () => {
    const job = {
      id: "job-1",
      name: "job-1",
      displayName: "看看天气",
      enabled: true,
      schedule: { kind: "cron", expr: "0 8 * * *" },
      delivery: { mode: "none" },
      payload: { kind: "agentTurn", message: "看天气" },
    };
    const { deps } = makeDeps({}, { "cron.list": () => ({ jobs: [job] }) });
    createCronPanel(deps).mount(container);
    await flush();
    const text = container.textContent || "";
    expect(text).not.toContain("还没有定时任务");
    expect(text).toContain("看看天气");
  });

  it("request 在 load 阶段抛错时，状态文案走 say(out,...)，不会调用 toast", async () => {
    const toast = vi.fn();
    const { deps } = makeDeps(
      { toast },
      {
        "cron.list": () => {
          throw new Error("网络坏了");
        },
      },
    );
    createCronPanel(deps).mount(container);
    await flush();
    const statuses = [...container.querySelectorAll(".pk-cap__status")];
    expect(statuses.some((el) => el.textContent === "网络坏了")).toBe(true);
    expect(toast).not.toHaveBeenCalled();
  });

  it("zone 传入时，「换时区」展示区按该时区的中文名显示", async () => {
    const { deps } = makeDeps({ zone: "Asia/Shanghai" });
    createCronPanel(deps).mount(container);
    await flush();
    const addBtn = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "＋ 新的定时任务",
    ) as HTMLButtonElement;
    addBtn.click();
    await flush();
    expect(container.textContent).toContain("北京时间");
  });

  it("不传 zone 时回退系统时区，mount 与打开面板都不抛错", async () => {
    const { deps } = makeDeps();
    expect(() => createCronPanel(deps).mount(container)).not.toThrow();
    await flush();
    const addBtn = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "＋ 新的定时任务",
    ) as HTMLButtonElement;
    expect(() => addBtn?.click()).not.toThrow();
  });

  it("dispose 后按钮点击不再调用 request，面板从父节点移除", async () => {
    const job = {
      id: "job-1",
      name: "job-1",
      displayName: "看看天气",
      enabled: true,
      schedule: { kind: "cron", expr: "0 8 * * *" },
      delivery: { mode: "none" },
      payload: { kind: "agentTurn", message: "看天气" },
    };
    const { deps, request } = makeDeps({}, { "cron.list": () => ({ jobs: [job] }) });
    const handle = createCronPanel(deps);
    handle.mount(container);
    await flush();
    const callsBefore = request.mock.calls.length;
    handle.dispose();
    const runBtn = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "现在做一次",
    ) as HTMLButtonElement | undefined;
    runBtn?.click();
    await flush();
    expect(request.mock.calls.length).toBe(callsBefore);
    expect(container.querySelector("#pinkie-schedules")).toBeNull();
  });

  it("dispose 幂等：多次调用不抛错", async () => {
    const { deps } = makeDeps();
    const handle = createCronPanel(deps);
    handle.mount(container);
    await flush();
    expect(() => {
      handle.dispose();
      handle.dispose();
    }).not.toThrow();
  });
});

describe("pad", () => {
  it("个位数补零", () => {
    expect(pad(5)).toBe("05");
  });

  it("两位数原样返回", () => {
    expect(pad(42)).toBe("42");
  });

  it("0 补成 00", () => {
    expect(pad(0)).toBe("00");
  });

  it("负数：String(n).padStart(2,'0') 本身已是两位，原样返回", () => {
    expect(pad(-1)).toBe("-1");
    expect(pad(-9)).toBe("-9");
  });
});

describe("clock", () => {
  it("0 点格式化为 00:MM", () => {
    const ms = new Date(2024, 0, 1, 0, 5).getTime();
    expect(clock(ms)).toBe("00:05");
  });

  it("9 点个位补零为 09:MM", () => {
    const ms = new Date(2024, 0, 1, 9, 5).getTime();
    expect(clock(ms)).toBe("09:05");
  });

  it("23:59 原样两位", () => {
    const ms = new Date(2024, 0, 1, 23, 59).getTime();
    expect(clock(ms)).toBe("23:59");
  });

  it("跨日边界：23:59 的下一分钟是次日 00:00", () => {
    const before = new Date(2024, 0, 1, 23, 59).getTime();
    const after = before + 60000;
    expect(clock(before)).toBe("23:59");
    expect(clock(after)).toBe("00:00");
  });
});
