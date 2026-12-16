/**
 * Tests for metre-pr.ts — written against the ported TypeScript module's
 * behavior, which matches the legacy /Users/Admin/pinkie-mac/tmp-src/metre-pr.js
 * source 1:1. Where metre-pr.ts and the source differ only in TypeScript-only
 * adjustments (documented in metre-pr.ts's module comment), the source
 * behavior is the baseline for expected values here.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMetrePr,
  type MetrePrDeps,
  type PullRequest,
  type PrStatusData,
  type Workbench,
} from "./metre-pr.ts";

function makeWorkbench(overrides: Partial<Workbench> = {}): Workbench {
  return {
    rpc: vi.fn(),
    refreshPage: vi.fn(),
    open: vi.fn(),
    openPage: vi.fn(async () => {}),
    extraStatus: new Map(),
    renderStatus: vi.fn(),
    ...overrides,
  };
}

function makeDeps(wb: Workbench): MetrePrDeps {
  return {
    doc: document,
    win: window,
    now: () => 0,
    setTimeout: (handler: () => void) => {
      handler();
      return 0;
    },
    clearTimeout: () => {},
    requestAnimationFrame: (cb: () => void) => {
      cb();
      return 0;
    },
    cancelAnimationFrame: () => {},
    workbench: () => wb,
  };
}

function setMetre(on: boolean): void {
  if (on) {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
  } else {
    document.documentElement.removeAttribute("data-laolao-mode");
  }
}

function makePr(overrides: Partial<PullRequest> = {}): PullRequest {
  return {
    number: 42,
    title: "示例 PR",
    state: "OPEN",
    headRefName: "feature/x",
    baseRefName: "main",
    headRefOid: "abcdef1234567890",
    statusCheckRollup: [{ conclusion: "SUCCESS" }],
    ...overrides,
  };
}

function makeData(overrides: Partial<PrStatusData> = {}): PrStatusData {
  return { ready: true, recent: [], ...overrides };
}

beforeEach(() => {
  setMetre(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  setMetre(false);
});

describe("mergeBlock", () => {
  it("当没有 PR 时返回「当前分支无 PR」", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    expect(api.mergeBlock(null)).toBe("当前分支无 PR");
  });

  it("当 PR 不是 OPEN 状态时返回提示", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    expect(api.mergeBlock(makePr({ state: "CLOSED" }))).toBe("这个 PR 不是打开的。");
  });

  it("当 PR 是草稿时返回提示", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    expect(api.mergeBlock(makePr({ isDraft: true }))).toBe("还是草稿，先改成可以审查。");
  });

  it("当没有 CI 结果时返回提示", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    expect(api.mergeBlock(makePr({ statusCheckRollup: [] }))).toBe("CI 还没有结果。");
  });

  it("当 CI 没有全绿时返回提示", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    const pr = makePr({
      statusCheckRollup: [{ conclusion: "SUCCESS" }, { conclusion: "FAILURE" }],
    });
    expect(api.mergeBlock(pr)).toBe("CI 还没全绿。");
  });

  it("当 CI 全绿（含 NEUTRAL/SKIPPED，大小写不敏感）时返回空字符串", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    const pr = makePr({
      statusCheckRollup: [
        { conclusion: "success" },
        { state: "neutral" },
        { conclusion: "SKIPPED" },
      ],
    });
    expect(api.mergeBlock(pr)).toBe("");
  });
});

describe("render - 顶部 bar 与消息", () => {
  it("点击「刷新」按钮会触发 pinkie.pr.status RPC", () => {
    const wb = makeWorkbench();
    const api = createMetrePr(makeDeps(wb));
    const box = document.createElement("div");
    api.render(box);
    const refreshBtn = box.querySelector(".pk-mpr__bar .pk-mpr__btn") as HTMLButtonElement;
    expect(refreshBtn.textContent).toBe("刷新");
    refreshBtn.click();
    expect(wb.rpc).toHaveBeenCalledWith("pinkie.pr.status", {}, 60000);
  });

  it("忙碌时显示忙碌文案与「停下」按钮，点击「停下」触发 pinkie.pr.stop", () => {
    const wb = makeWorkbench();
    const api = createMetrePr(makeDeps(wb));
    api.state.busy = "正在看这个仓库的 PR…";
    const box = document.createElement("div");
    api.render(box);
    const busy = box.querySelector(".pk-mpr__busy");
    expect(busy?.textContent).toBe("正在看这个仓库的 PR…");
    const stopBtn = Array.from(box.querySelectorAll(".pk-mpr__btn")).find(
      (b) => b.textContent === "停下",
    ) as HTMLButtonElement;
    stopBtn.click();
    expect(wb.rpc).toHaveBeenCalledWith("pinkie.pr.stop", {}, 20000);
  });

  it("有错误信息时渲染 pk-mpr__msg--error", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    api.state.error = "出错了";
    const box = document.createElement("div");
    api.render(box);
    const msg = box.querySelector(".pk-mpr__msg--error");
    expect(msg?.textContent).toBe("出错了");
  });

  it("有结果信息时渲染 pk-mpr__msg", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    api.state.result = "做完了";
    const box = document.createElement("div");
    api.render(box);
    const msgs = Array.from(box.querySelectorAll(".pk-mpr__msg")).map((n) => n.textContent);
    expect(msgs).toContain("做完了");
  });
});

describe("render - 无数据 / 未就绪", () => {
  it("没有数据且不忙碌时显示提示文案", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    const box = document.createElement("div");
    api.render(box);
    const msg = box.querySelector(".pk-mpr__msg");
    expect(msg?.textContent).toBe("还没取到状态，点「刷新」。");
  });

  it("没有数据但忙碌时提示文案为空", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    api.state.busy = "正在看这个仓库的 PR…";
    const box = document.createElement("div");
    api.render(box);
    const msg = box.querySelector(".pk-mpr__msg");
    expect(msg?.textContent).toBe("");
  });

  it("data.ready 为 false 时显示 why 文案并带 pk-mpr__why 类", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    api.state.data = makeData({ ready: false, why: "仓库没有关联 PR" });
    const box = document.createElement("div");
    api.render(box);
    const msg = box.querySelector(".pk-mpr__why");
    expect(msg?.className).toBe("pk-mpr__msg pk-mpr__why");
    expect(msg?.textContent).toBe("仓库没有关联 PR");
  });
});

describe("render - CI 行文案（ciLine）", () => {
  it("CI 没有结果时 meta 显示「CI：还没有结果」", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    const pr = makePr({ statusCheckRollup: [] });
    api.state.data = makeData({ recent: [pr], current: pr });
    api.state.number = pr.number;
    const box = document.createElement("div");
    api.render(box);
    const meta = box.querySelector(".pk-mpr__meta");
    expect(meta?.textContent).toContain("CI：还没有结果");
  });

  it("CI 部分通过时 meta 显示「CI：N / M 通过」", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    const pr = makePr({
      statusCheckRollup: [{ conclusion: "SUCCESS" }, { conclusion: "FAILURE" }],
    });
    api.state.data = makeData({ recent: [pr], current: pr });
    api.state.number = pr.number;
    const box = document.createElement("div");
    api.render(box);
    const meta = box.querySelector(".pk-mpr__meta");
    expect(meta?.textContent).toContain("CI：1 / 2 通过");
  });

  it("CI 全部通过时 meta 显示「CI：N / N 通过」", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    const pr = makePr({
      statusCheckRollup: [{ conclusion: "SUCCESS" }, { state: "NEUTRAL" }],
    });
    api.state.data = makeData({ recent: [pr], current: pr });
    api.state.number = pr.number;
    const box = document.createElement("div");
    api.render(box);
    const meta = box.querySelector(".pk-mpr__meta");
    expect(meta?.textContent).toContain("CI：2 / 2 通过");
  });
});

describe("render - PR 选择器", () => {
  it("recent 有多个 PR 时渲染 select，草稿 PR 标注「（草稿）」", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    const pr1 = makePr({ number: 1, title: "A" });
    const pr2 = makePr({ number: 2, title: "B", isDraft: true });
    api.state.data = makeData({ recent: [pr1, pr2], current: pr1 });
    api.state.number = 1;
    const box = document.createElement("div");
    api.render(box);
    const select = box.querySelector(".pk-mpr__pick") as HTMLSelectElement;
    const options = Array.from(select.options).map((o) => o.textContent);
    expect(options).toEqual(["#1 A", "#2 B（草稿）"]);
    expect(select.value).toBe("1");
  });

  it("切换 select 会更新 number 并清空 review/picked/confirm，同时刷新页面", () => {
    const wb = makeWorkbench();
    const api = createMetrePr(makeDeps(wb));
    const pr1 = makePr({ number: 1 });
    const pr2 = makePr({ number: 2 });
    api.state.data = makeData({ recent: [pr1, pr2], current: pr1 });
    api.state.number = 1;
    api.state.review = { number: 1, findings: [] };
    api.state.picked = new Set([0]);
    api.state.confirm = true;
    const box = document.createElement("div");
    api.render(box);
    const select = box.querySelector(".pk-mpr__pick") as HTMLSelectElement;
    select.value = "2";
    select.dispatchEvent(new Event("change"));
    expect(api.state.number).toBe(2);
    expect(api.state.review).toBeNull();
    expect(api.state.picked.size).toBe(0);
    expect(api.state.confirm).toBe(false);
    expect(wb.refreshPage).toHaveBeenCalledWith("pr");
  });
});

describe("render - 无 PR / number 为 0", () => {
  it("recent 为空时显示「暂无打开的 PR」", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    api.state.data = makeData({ recent: [] });
    const box = document.createElement("div");
    api.render(box);
    const msgs = Array.from(box.querySelectorAll(".pk-mpr__msg")).map((n) => n.textContent);
    expect(msgs).toContain("暂无打开的 PR");
  });

  it("s.number 为 0 时不渲染审查/跟进/合并区块", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    api.state.data = makeData({ recent: [] });
    api.state.number = 0;
    const box = document.createElement("div");
    api.render(box);
    expect(box.querySelectorAll(".pk-mpr__sec").length).toBe(0);
  });
});

describe("render - --main 修饰类", () => {
  it("审查/跟进/合并的主按钮都带 pk-mpr__btn--main", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    const pr = makePr();
    api.state.data = makeData({ recent: [pr], current: pr });
    api.state.number = pr.number;
    const box = document.createElement("div");
    api.render(box);
    const mains = Array.from(box.querySelectorAll(".pk-mpr__btn--main")).map((b) => b.textContent);
    expect(mains).toEqual(["让引擎审查", "开始跟进", "合并"]);
  });

  it("已有 review 后主按钮文案变为「重新审查」", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    const pr = makePr();
    api.state.data = makeData({ recent: [pr], current: pr });
    api.state.number = pr.number;
    api.state.review = { number: pr.number, findings: [] };
    const box = document.createElement("div");
    api.render(box);
    const btn = box.querySelector(".pk-mpr__btn--main") as HTMLButtonElement;
    expect(btn.textContent).toBe("重新审查");
  });
});

describe("render - 事件名与参数", () => {
  it("勾选 finding 的 checkbox 会把下标加入 s.picked，取消勾选则移除", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    const pr = makePr();
    api.state.data = makeData({ recent: [pr], current: pr });
    api.state.number = pr.number;
    api.state.review = {
      number: pr.number,
      findings: [{ severity: "low", title: "x" }],
    };
    const box = document.createElement("div");
    api.render(box);
    const cb = box.querySelector(".pk-mpr__finding input[type=checkbox]") as HTMLInputElement;
    expect(cb.checked).toBe(false);
    cb.checked = true;
    cb.dispatchEvent(new Event("change"));
    expect(api.state.picked.has(0)).toBe(true);
    cb.checked = false;
    cb.dispatchEvent(new Event("change"));
    expect(api.state.picked.has(0)).toBe(false);
  });

  it("勾选 STEPS 的 checkbox 会更新 s.steps 并触发 refreshPage", () => {
    const wb = makeWorkbench();
    const api = createMetrePr(makeDeps(wb));
    const pr = makePr();
    api.state.data = makeData({ recent: [pr], current: pr });
    api.state.number = pr.number;
    const box = document.createElement("div");
    api.render(box);
    const steps = box.querySelectorAll(".pk-mpr__step input[type=checkbox]");
    const mainCb = steps[1] as HTMLInputElement;
    mainCb.checked = true;
    mainCb.dispatchEvent(new Event("change"));
    expect(api.state.steps.has("main")).toBe(true);
    expect(wb.refreshPage).toHaveBeenCalledWith("pr");
  });

  it("勾选 reply 步骤后 textarea 的 input 会同步 s.body", () => {
    const api = createMetrePr(makeDeps(makeWorkbench()));
    const pr = makePr();
    api.state.data = makeData({ recent: [pr], current: pr });
    api.state.number = pr.number;
    api.state.steps = new Set(["ci", "reply"]);
    const box = document.createElement("div");
    api.render(box);
    const ta = box.querySelector(".pk-mpr__body") as HTMLTextAreaElement;
    ta.value = "写点什么";
    ta.dispatchEvent(new Event("input"));
    expect(api.state.body).toBe("写点什么");
  });

  it("点击带文件的 finding 定位按钮会调用 workbench.open(file, {line})", () => {
    const wb = makeWorkbench();
    const api = createMetrePr(makeDeps(wb));
    const pr = makePr();
    api.state.data = makeData({ recent: [pr], current: pr });
    api.state.number = pr.number;
    api.state.review = {
      number: pr.number,
      findings: [{ severity: "low", title: "x", file: "a.ts", line: 10 }],
    };
    const box = document.createElement("div");
    api.render(box);
    const fileBtn = box.querySelector(".pk-mpr__file") as HTMLButtonElement;
    fileBtn.click();
    expect(wb.open).toHaveBeenCalledWith("a.ts", { line: 10 });
  });
});

describe("start/dispose - 监听器注册与对等移除", () => {
  it("metre 模式下 extraStatus 存在时 start() 直接挂载，dispose() 精确移除", () => {
    const wb = makeWorkbench();
    setMetre(true);
    const api = createMetrePr(makeDeps(wb));
    api.start();
    expect(wb.extraStatus!.has("pr")).toBe(true);
    expect(wb.renderStatus).toHaveBeenCalledTimes(1);
    api.dispose();
    expect(wb.extraStatus!.has("pr")).toBe(false);
    expect(wb.renderStatus).toHaveBeenCalledTimes(2);
  });

  it("晚挂上时「PR」仍排在 extra 项最前（同注入紧跟 laolao-workbench.js 的位置；「文件」靠 ~ 选择器跟它一起藏）", () => {
    const outputs = () => null;
    const lsp = () => null;
    const wb = makeWorkbench({
      extraStatus: new Map([
        ["outputs", outputs],
        ["lsp", lsp],
      ]),
    });
    setMetre(true);
    const api = createMetrePr(makeDeps(wb));
    api.start();
    expect([...wb.extraStatus.keys()]).toEqual(["pr", "outputs", "lsp"]);
    expect(wb.extraStatus.get("outputs")).toBe(outputs);
    expect(wb.extraStatus.get("lsp")).toBe(lsp);
    api.dispose();
    expect([...wb.extraStatus.keys()]).toEqual(["outputs", "lsp"]);
  });

  it("extraStatus 里已有 pr（旧注入先挂了）时不重排、不覆盖", () => {
    const legacy = () => null;
    const outputs = () => null;
    const wb = makeWorkbench({
      extraStatus: new Map([
        ["pr", legacy],
        ["outputs", outputs],
      ]),
    });
    setMetre(true);
    const api = createMetrePr(makeDeps(wb));
    api.start();
    expect([...wb.extraStatus.entries()]).toEqual([
      ["pr", legacy],
      ["outputs", outputs],
    ]);
    expect(wb.renderStatus).not.toHaveBeenCalled();
    api.dispose();
    expect(wb.extraStatus.get("pr")).toBe(legacy);
  });

  it("extraStatus 不存在时 start() 注册一次性 DOMContentLoaded 监听，dispose() 精确移除", () => {
    const wb = makeWorkbench({ extraStatus: undefined });
    const addSpy = vi.spyOn(document, "addEventListener");
    const removeSpy = vi.spyOn(document, "removeEventListener");
    const api = createMetrePr(makeDeps(wb));
    api.start();
    expect(addSpy).toHaveBeenCalledWith("DOMContentLoaded", expect.any(Function), {
      once: true,
    });
    const handler = addSpy.mock.calls[0][1];
    api.dispose();
    expect(removeSpy).toHaveBeenCalledWith("DOMContentLoaded", handler);
  });

  it("非 metre 模式下 extraStatus 存在时 start() 仍直接挂载（不受 isMetre 影响），dispose() 精确移除", () => {
    const wb = makeWorkbench();
    const api = createMetrePr(makeDeps(wb));
    api.start();
    expect(wb.extraStatus!.has("pr")).toBe(true);
    expect(wb.renderStatus).toHaveBeenCalledTimes(1);
    expect(() => api.dispose()).not.toThrow();
    expect(wb.extraStatus!.has("pr")).toBe(false);
    expect(wb.renderStatus).toHaveBeenCalledTimes(2);
  });

  it("重复调用 dispose() 不报错、不重复操作", () => {
    const wb = makeWorkbench();
    setMetre(true);
    const api = createMetrePr(makeDeps(wb));
    api.start();
    api.dispose();
    expect(() => api.dispose()).not.toThrow();
    expect(wb.renderStatus).toHaveBeenCalledTimes(2);
  });
});

describe("边界与异常分支 - call() 与 load()", () => {
  it("call() 捕获异常时把 error.message 写入 s.error，并清空 busy", async () => {
    const wb = makeWorkbench({ rpc: vi.fn().mockRejectedValue(new Error("网络错误")) });
    const api = createMetrePr(makeDeps(wb));
    const box = document.createElement("div");
    api.render(box);
    const refreshBtn = box.querySelector(".pk-mpr__bar .pk-mpr__btn") as HTMLButtonElement;
    refreshBtn.click();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(api.state.error).toBe("网络错误");
    expect(api.state.busy).toBe("");
  });

  it("call() 捕获的异常没有 message 时，用 String(error) 写入 s.error", async () => {
    const wb = makeWorkbench({ rpc: vi.fn().mockRejectedValue("出错字符串") });
    const api = createMetrePr(makeDeps(wb));
    const box = document.createElement("div");
    api.render(box);
    const refreshBtn = box.querySelector(".pk-mpr__bar .pk-mpr__btn") as HTMLButtonElement;
    refreshBtn.click();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(api.state.error).toBe("出错字符串");
  });

  it("load() 在 s.number 不在新 recent 列表时回退为 current.number", async () => {
    const pr1 = makePr({ number: 1 });
    const pr2 = makePr({ number: 2 });
    const wb = makeWorkbench({
      rpc: vi.fn().mockResolvedValue({ ready: true, recent: [pr1, pr2], current: pr2 }),
    });
    const api = createMetrePr(makeDeps(wb));
    api.state.number = 99;
    const box = document.createElement("div");
    api.render(box);
    const refreshBtn = box.querySelector(".pk-mpr__bar .pk-mpr__btn") as HTMLButtonElement;
    refreshBtn.click();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(api.state.number).toBe(2);
  });

  it("load() 在没有 current 时回退为 recent[0].number", async () => {
    const pr1 = makePr({ number: 5 });
    const wb = makeWorkbench({ rpc: vi.fn().mockResolvedValue({ ready: true, recent: [pr1] }) });
    const api = createMetrePr(makeDeps(wb));
    api.state.number = 99;
    const box = document.createElement("div");
    api.render(box);
    const refreshBtn = box.querySelector(".pk-mpr__bar .pk-mpr__btn") as HTMLButtonElement;
    refreshBtn.click();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(api.state.number).toBe(5);
  });
});
