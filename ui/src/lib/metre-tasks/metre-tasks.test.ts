/**
 * Tests for metre-tasks.ts — written against the ported TypeScript module's
 * behavior, which matches the legacy /Users/Admin/pinkie-mac/tmp-src/metre-tasks.js
 * source 1:1.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clock,
  countLine,
  createMetreTasks,
  model,
  norm,
  type MetreTasksDeps,
  type Row,
  rows,
  stamp,
  type WorkDetailResult,
  type Workbench,
  type WorkStatus,
} from "./metre-tasks.ts";

function makeWorkbench(overrides: Partial<Workbench> = {}): Workbench {
  return {
    rpc: vi.fn(),
    state: { key: "s1" },
    openPage: vi.fn(async () => {}),
    renderTabs: vi.fn(),
    tabActions: new Map(),
    ...overrides,
  };
}

function makeDeps(wb: Workbench, nowMs = 0): MetreTasksDeps {
  return {
    doc: document,
    win: window,
    now: () => nowMs,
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

function makeRow(overrides: Partial<Row> = {}): Row {
  return {
    key: "job:1",
    kind: "job",
    id: "1",
    state: "running",
    title: "协作",
    model: "",
    what: "",
    note: "",
    startedAt: 0,
    endedAt: 0,
    hasOutput: false,
    ...overrides,
  };
}

afterEach(() => {
  setMetre(false);
});

describe("norm", () => {
  it.each(["fail", "FAIL", "failed", "error", "ERROR", "abort", "aborted", "cancel", "cancelled"])(
    "maps %s to failed",
    (input) => {
      expect(norm(input)).toBe("failed");
    },
  );

  it.each(["running", "queued", "pending", "armed", "answering", "reviewing", "fixing"])(
    "maps %s to running",
    (input) => {
      expect(norm(input)).toBe("running");
    },
  );

  it("maps unknown state to done", () => {
    expect(norm("something-else")).toBe("done");
    expect(norm(undefined)).toBe("done");
    expect(norm("")).toBe("done");
  });
});

describe("model", () => {
  it("returns the last path segment", () => {
    expect(model("anthropic/claude-sonnet-5")).toBe("claude-sonnet-5");
  });

  it("returns empty string for empty input", () => {
    expect(model("")).toBe("");
  });

  it("returns empty string for undefined input", () => {
    expect(model(undefined)).toBe("");
  });
});

describe("clock", () => {
  it("formats 0ms", () => {
    expect(clock(0)).toBe("0:00");
  });

  it("formats 59 seconds", () => {
    expect(clock(59000)).toBe("0:59");
  });

  it("formats 60 seconds", () => {
    expect(clock(60000)).toBe("1:00");
  });

  it("clamps negative durations to 0", () => {
    expect(clock(-5000)).toBe("0:00");
  });

  it("formats durations over 10 minutes", () => {
    expect(clock(725000)).toBe("12:05");
  });
});

describe("stamp", () => {
  it("pads hours, minutes and seconds", () => {
    const d = new Date(2026, 0, 1, 1, 2, 3);
    expect(stamp(d.getTime())).toBe("01:02:03");
  });
});

describe("countLine", () => {
  it("handles an empty list", () => {
    expect(countLine([])).toBe("共 0 项");
  });

  it("handles a single state", () => {
    const list = [makeRow({ state: "running" }), makeRow({ key: "job:2", state: "running" })];
    expect(countLine(list)).toBe("共 2 项：2 个在跑");
  });

  it("handles all three states in running/failed/done order", () => {
    const list = [
      makeRow({ key: "a", state: "done" }),
      makeRow({ key: "b", state: "running" }),
      makeRow({ key: "c", state: "failed" }),
    ];
    expect(countLine(list)).toBe("共 3 项：1 个在跑、1 个失败、1 个做完了");
  });
});

describe("rows", () => {
  it("maps background items with running state", () => {
    const status: WorkStatus = { background: [{ id: "b1", state: "running", command: "ls" }] };
    const [row] = rows(status);
    expect(row).toMatchObject({
      key: "bg:b1",
      kind: "bg",
      id: "b1",
      state: "running",
      title: "后台命令",
      model: "",
      what: "ls",
      note: "",
      hasOutput: false,
    });
  });

  it("marks a finished background item that woke the session", () => {
    const status: WorkStatus = {
      background: [{ id: "b1", state: "done", command: "ls", woke: true }],
    };
    const [row] = rows(status);
    expect(row?.state).toBe("done");
    expect(row?.note).toBe("已接着做");
  });

  it("does not note a finished background item that did not wake the session", () => {
    const status: WorkStatus = {
      background: [{ id: "b1", state: "done", command: "ls", woke: false }],
    };
    const [row] = rows(status);
    expect(row?.note).toBe("");
  });

  it("maps reasoning jobs with label, model and hasOutput", () => {
    const status: WorkStatus = {
      reasoning: {
        jobs: [
          {
            id: "j1",
            state: "running",
            label: "找 bug",
            model: "anthropic/claude-opus-5",
            summary: "正在看",
            hasOutput: true,
          },
        ],
      },
    };
    const [row] = rows(status);
    expect(row).toMatchObject({
      key: "job:j1",
      kind: "job",
      title: "找 bug",
      model: "claude-opus-5",
      what: "正在看",
      hasOutput: true,
    });
  });

  it("falls back to KIND.job label when reasoning job has no label", () => {
    const status: WorkStatus = { reasoning: { jobs: [{ id: "j1", state: "done" }] } };
    const [row] = rows(status);
    expect(row?.title).toBe("协作");
  });

  it("maps tier children with roleLabel, model and hasOutput", () => {
    const status: WorkStatus = {
      tier: {
        children: [
          {
            id: "c1",
            state: "failed",
            roleLabel: "审查员",
            model: "anthropic/claude-haiku-4-5",
            summary: "挂了",
            hasOutput: true,
          },
        ],
      },
    };
    const [row] = rows(status);
    expect(row).toMatchObject({
      key: "child:c1",
      kind: "child",
      state: "failed",
      title: "审查员",
      model: "claude-haiku-4-5",
      what: "挂了",
      hasOutput: true,
    });
  });

  it("falls back to KIND.child label when tier child has no roleLabel", () => {
    const status: WorkStatus = { tier: { children: [{ id: "c1", state: "done" }] } };
    const [row] = rows(status);
    expect(row?.title).toBe("子任务");
  });

  it("sorts running first, then failed, then done", () => {
    const status: WorkStatus = {
      background: [{ id: "b1", state: "done" }],
      reasoning: { jobs: [{ id: "j1", state: "failed" }] },
      tier: { children: [{ id: "c1", state: "running" }] },
    };
    expect(rows(status).map((r) => r.state)).toEqual(["running", "failed", "done"]);
  });

  it("sorts newer items first within the same state tier", () => {
    const status: WorkStatus = {
      reasoning: {
        jobs: [
          { id: "old", state: "running", startedAt: 100 },
          { id: "new", state: "running", startedAt: 200 },
        ],
      },
    };
    expect(rows(status).map((r) => r.id)).toEqual(["new", "old"]);
  });

  it("returns an empty list for an empty status", () => {
    expect(rows({})).toEqual([]);
  });

  it("tolerates missing fields with String()/Number() fallbacks", () => {
    const status: WorkStatus = { background: [{}] };
    const [row] = rows(status);
    expect(row).toMatchObject({
      id: "",
      what: "",
      startedAt: 0,
      endedAt: 0,
    });
  });
});

describe("createMetreTasks: current", () => {
  it("returns rows when sessionKey matches", () => {
    const wb = makeWorkbench({ state: { key: "s1" } });
    const api = createMetreTasks(makeDeps(wb));
    api.state.data = { sessionKey: "s1", background: [{ id: "b1", state: "running" }] };
    expect(api.current()).toHaveLength(1);
  });

  it("returns null when sessionKey does not match", () => {
    const wb = makeWorkbench({ state: { key: "s2" } });
    const api = createMetreTasks(makeDeps(wb));
    api.state.data = { sessionKey: "s1", background: [{ id: "b1", state: "running" }] };
    expect(api.current()).toBeNull();
  });

  it("returns null when data is null", () => {
    const wb = makeWorkbench();
    const api = createMetreTasks(makeDeps(wb));
    expect(api.current()).toBeNull();
  });
});

describe("createMetreTasks: load", () => {
  it("stores data and timestamp on success", async () => {
    const wb = makeWorkbench({
      rpc: vi.fn(async () => ({ sessionKey: "s1", background: [] })),
    });
    const api = createMetreTasks(makeDeps(wb, 1234));
    await api.load();
    expect(api.state.data).toEqual({ sessionKey: "s1", background: [] });
    expect(api.state.at).toBe(1234);
    expect(api.state.error).toBe("");
    expect(api.state.busy).toBe(false);
    expect(wb.renderTabs).toHaveBeenCalled();
  });

  it("sets an error when the result has no sessionKey", async () => {
    const wb = makeWorkbench({ rpc: vi.fn(async () => ({})) });
    const api = createMetreTasks(makeDeps(wb));
    await api.load();
    expect(api.state.data).toBeNull();
    expect(api.state.error).toBe("后台没给出这个会话的任务状态。");
  });

  it("sets an error message when rpc throws", async () => {
    const wb = makeWorkbench({
      rpc: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    const api = createMetreTasks(makeDeps(wb));
    await api.load();
    expect(api.state.data).toBeNull();
    expect(api.state.error).toBe("读不到后台任务：boom");
  });

  it("is a no-op re-entry guard when already busy", async () => {
    const wb = makeWorkbench({ rpc: vi.fn(async () => ({ sessionKey: "s1" })) });
    const api = createMetreTasks(makeDeps(wb));
    api.state.busy = true;
    await api.load();
    expect(wb.rpc).not.toHaveBeenCalled();
  });
});

describe("createMetreTasks: showDetail", () => {
  it("expands and fetches detail", async () => {
    const wb = makeWorkbench({
      rpc: vi.fn(async () => ({ found: true, output: "结果文本" }) as WorkDetailResult),
    });
    const api = createMetreTasks(makeDeps(wb));
    const row = makeRow({ key: "job:1", kind: "job", id: "1" });
    await api.showDetail(row);
    expect(api.state.open).toBe("job:1");
    expect(api.state.detail).toBe("结果文本");
    expect(api.state.detailBusy).toBe(false);
    expect(wb.rpc).toHaveBeenCalledWith("pinkie.work.detail", { kind: "job", id: "1" }, 10000);
  });

  it("collapses when clicking the same row again", async () => {
    const wb = makeWorkbench({ rpc: vi.fn(async () => ({ found: true, output: "x" })) });
    const api = createMetreTasks(makeDeps(wb));
    const row = makeRow({ key: "job:1" });
    await api.showDetail(row);
    await api.showDetail(row);
    expect(api.state.open).toBe("");
  });

  it("shows a cleaned-up message when found is false", async () => {
    const wb = makeWorkbench({ rpc: vi.fn(async () => ({ found: false })) });
    const api = createMetreTasks(makeDeps(wb));
    await api.showDetail(makeRow({ key: "job:1" }));
    expect(api.state.detail).toBe("这一项的结果已经清理掉了");
  });

  it("shows a placeholder message when output is empty", async () => {
    const wb = makeWorkbench({ rpc: vi.fn(async () => ({ found: true, output: "" })) });
    const api = createMetreTasks(makeDeps(wb));
    await api.showDetail(makeRow({ key: "job:1" }));
    expect(api.state.detail).toBe("（没有内容）");
  });

  it("shows a fallback message when the rpc throws", async () => {
    const wb = makeWorkbench({
      rpc: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    const api = createMetreTasks(makeDeps(wb));
    await api.showDetail(makeRow({ key: "job:1" }));
    expect(api.state.detail).toBe("暂时读不到结果");
  });
});

describe("createMetreTasks: tabAction", () => {
  it("returns null when not Metre", () => {
    setMetre(false);
    const wb = makeWorkbench();
    const api = createMetreTasks(makeDeps(wb));
    expect(api.tabAction()).toBeNull();
  });

  it("shows a running count when there are running rows", () => {
    setMetre(true);
    const wb = makeWorkbench({ state: { key: "s1" } });
    const api = createMetreTasks(makeDeps(wb));
    api.state.data = { sessionKey: "s1", background: [{ id: "b1", state: "running" }] };
    const b = api.tabAction();
    expect(b?.title).toBe("后台任务（1 个在跑）");
    expect(b?.querySelector(".pk-mtask__count")?.textContent).toBe("1");
  });

  it("omits the count badge when nothing is running", () => {
    setMetre(true);
    const wb = makeWorkbench({ state: { key: "s1" } });
    const api = createMetreTasks(makeDeps(wb));
    api.state.data = { sessionKey: "s1", background: [{ id: "b1", state: "done" }] };
    const b = api.tabAction();
    expect(b?.title).toBe("后台任务");
    expect(b?.querySelector(".pk-mtask__count")).toBeNull();
  });

  it("stops propagation and opens the page on click", async () => {
    setMetre(true);
    const wb = makeWorkbench({ state: { key: "s1" } });
    const api = createMetreTasks(makeDeps(wb));
    const b = api.tabAction();
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    const stopSpy = vi.spyOn(event, "stopPropagation");
    b?.dispatchEvent(event);
    expect(stopSpy).toHaveBeenCalled();
    await Promise.resolve();
    await Promise.resolve();
    expect(wb.openPage).toHaveBeenCalled();
  });
});

describe("createMetreTasks: attach/detach", () => {
  it("registers the tab action", () => {
    const wb = makeWorkbench();
    const api = createMetreTasks(makeDeps(wb));
    api.attach();
    expect(wb.tabActions?.has("tasks")).toBe(true);
    expect(wb.renderTabs).toHaveBeenCalled();
  });

  it("is idempotent: does not re-register if already present", () => {
    const wb = makeWorkbench();
    const api = createMetreTasks(makeDeps(wb));
    api.attach();
    const first = wb.tabActions?.get("tasks");
    (wb.renderTabs as ReturnType<typeof vi.fn>).mockClear();
    api.attach();
    expect(wb.tabActions?.get("tasks")).toBe(first);
    expect(wb.renderTabs).not.toHaveBeenCalled();
  });

  it("removes the tab action on detach", () => {
    const wb = makeWorkbench();
    const api = createMetreTasks(makeDeps(wb));
    api.attach();
    api.detach();
    expect(wb.tabActions?.has("tasks")).toBe(false);
  });
});

describe("createMetreTasks: session-selected reset", () => {
  let wb: Workbench;
  let api: ReturnType<typeof createMetreTasks>;

  beforeEach(() => {
    wb = makeWorkbench();
    api = createMetreTasks(makeDeps(wb));
    api.attach();
  });

  it("clears data/error/open/detail on pinkie:session-selected", () => {
    api.state.data = { sessionKey: "s1" };
    api.state.error = "err";
    api.state.open = "job:1";
    api.state.detail = "text";
    window.dispatchEvent(new Event("pinkie:session-selected"));
    expect(api.state.data).toBeNull();
    expect(api.state.error).toBe("");
    expect(api.state.open).toBe("");
    expect(api.state.detail).toBe("");
  });

  it("stops resetting after detach", () => {
    api.detach();
    api.state.data = { sessionKey: "s1" };
    window.dispatchEvent(new Event("pinkie:session-selected"));
    expect(api.state.data).toEqual({ sessionKey: "s1" });
  });
});

describe("createMetreTasks: page refresh", () => {
  it("re-renders the open tasks page when loading starts and when it ends", async () => {
    const refreshPage = vi.fn();
    const wb = makeWorkbench({ refreshPage, rpc: vi.fn(async () => ({ sessionKey: "s1" })) });
    const api = createMetreTasks(makeDeps(wb));
    const pending = api.load();
    expect(refreshPage).toHaveBeenCalledTimes(1);
    expect(api.state.busy).toBe(true);
    await pending;
    expect(refreshPage).toHaveBeenCalledTimes(2);
    expect(refreshPage).toHaveBeenLastCalledWith("tasks");
  });

  it("re-renders when a result opens, when it arrives, and when it collapses", async () => {
    const refreshPage = vi.fn();
    const wb = makeWorkbench({
      refreshPage,
      rpc: vi.fn(async () => ({ found: true, output: "x" }) as WorkDetailResult),
    });
    const api = createMetreTasks(makeDeps(wb));
    const row = makeRow({ key: "job:1" });
    const pending = api.showDetail(row);
    expect(refreshPage).toHaveBeenCalledTimes(1);
    expect(api.state.detailBusy).toBe(true);
    await pending;
    expect(refreshPage).toHaveBeenCalledTimes(2);
    await api.showDetail(row);
    expect(refreshPage).toHaveBeenCalledTimes(3);
    expect(refreshPage.mock.calls.every(([id]) => id === "tasks")).toBe(true);
  });

  it("does not re-render after the user opened another row meanwhile", async () => {
    const refreshPage = vi.fn();
    let resolve: (value: WorkDetailResult) => void = () => {};
    const wb = makeWorkbench({
      refreshPage,
      rpc: vi.fn(
        () =>
          new Promise<WorkDetailResult>((r) => {
            resolve = r;
          }),
      ),
    });
    const api = createMetreTasks(makeDeps(wb));
    const pending = api.showDetail(makeRow({ key: "job:1" }));
    api.state.open = "job:2";
    resolve({ found: true, output: "x" });
    await pending;
    expect(refreshPage).toHaveBeenCalledTimes(1);
  });
});
