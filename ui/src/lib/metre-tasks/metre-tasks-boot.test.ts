/* @vitest-environment jsdom */

// K6 metre-tasks boot: Pinkie.metreTasks publishing and workbench wiring through the bridge.
import { afterEach, describe, expect, it, vi } from "vitest";
import { installMetreTasks } from "./metre-tasks-boot.ts";
import type { Workbench } from "./metre-tasks.ts";

const WORKBENCH_KEY = "__pinkieWorkbench";

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
});

function makeWorkbench(overrides: Partial<Workbench> = {}): Workbench {
  return {
    rpc: vi.fn(async () => ({ sessionKey: "s1", background: [], reasoning: { jobs: [] } })),
    state: { key: "s1" },
    openPage: vi.fn(async () => {}),
    renderTabs: vi.fn(),
    refreshPage: vi.fn(),
    tabActions: new Map(),
    ...overrides,
  };
}

function makeTarget(extra: Record<string, unknown> = {}) {
  const target: Record<string, unknown> = {
    document,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    ...extra,
  };
  return target;
}

describe("installMetreTasks", () => {
  it("publishes Pinkie.metreTasks with the injection's shape", () => {
    const target = makeTarget({ __pinkieWorkbench: makeWorkbench() });
    const tasks = installMetreTasks(target as never);
    expect(tasks).not.toBeNull();
    expect((target.Pinkie as { metreTasks: unknown }).metreTasks).toBe(tasks);
    for (const name of ["open", "rows", "render", "tabAction"] as const) {
      expect(typeof tasks?.[name]).toBe("function");
    }
    expect(tasks?.state).toMatchObject({ data: null, busy: false, open: "" });
  });

  it("keeps an existing Pinkie namespace and adds no other globals", () => {
    const pinkie = { crew: {} };
    const target = makeTarget({ Pinkie: pinkie, __pinkieWorkbench: makeWorkbench() });
    const before = Object.keys(target).toSorted();
    installMetreTasks(target as never);
    expect(target.Pinkie).toBe(pinkie);
    expect(Object.keys(pinkie)).toEqual(["crew", "metreTasks"]);
    expect(Object.keys(target).toSorted()).toEqual(before);
  });

  it("is inert when the legacy injection already owns Pinkie.metreTasks", () => {
    const legacy = { open: () => {} };
    const wb = makeWorkbench();
    const target = makeTarget({ Pinkie: { metreTasks: legacy }, __pinkieWorkbench: wb });
    expect(installMetreTasks(target as never)).toBeNull();
    expect((target.Pinkie as { metreTasks: unknown }).metreTasks).toBe(legacy);
    expect(wb.tabActions?.size).toBe(0);
  });

  it("returns null without a document", () => {
    expect(installMetreTasks({} as never)).toBeNull();
  });

  it("registers the tasks tab action on a workbench that is already there", () => {
    const wb = makeWorkbench();
    installMetreTasks(makeTarget({ __pinkieWorkbench: wb }) as never);
    expect(wb.tabActions?.has("tasks")).toBe(true);
    expect(wb.renderTabs).toHaveBeenCalledTimes(1);
  });

  it("attaches once on DOMContentLoaded when the deferred workbench mounts later", () => {
    const target = makeTarget();
    installMetreTasks(target as never);
    const wb = makeWorkbench();
    target[WORKBENCH_KEY] = wb;
    document.dispatchEvent(new Event("DOMContentLoaded"));
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(wb.tabActions?.has("tasks")).toBe(true);
    expect(wb.renderTabs).toHaveBeenCalledTimes(1);
  });

  it("shows the tab button only in Metre and opens the 后台任务 page", async () => {
    const wb = makeWorkbench();
    installMetreTasks(makeTarget({ __pinkieWorkbench: wb }) as never);
    const make = wb.tabActions?.get("tasks");
    expect(make?.()).toBeNull();
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const button = make?.() as HTMLButtonElement;
    expect(button.getAttribute("aria-label")).toBe("后台任务");
    expect(button.querySelector("i.codicon-server-process")).not.toBeNull();
    button.click();
    await vi.waitFor(() => expect(wb.rpc).toHaveBeenCalledWith("pinkie.work.status", {}, 8000));
    expect(wb.openPage).toHaveBeenCalledWith(
      "tasks",
      "后台任务",
      "server-process",
      expect.any(Function),
    );
  });

  it("re-renders the open page while loading and after the status arrives", async () => {
    const wb = makeWorkbench();
    const tasks = installMetreTasks(makeTarget({ __pinkieWorkbench: wb }) as never);
    await tasks?.load();
    expect(wb.refreshPage).toHaveBeenCalledTimes(2);
    expect(wb.refreshPage).toHaveBeenNthCalledWith(1, "tasks");
    expect(wb.refreshPage).toHaveBeenNthCalledWith(2, "tasks");
    const box = document.createElement("div");
    tasks?.render(box);
    expect(box.querySelector(".pk-mtask__empty")?.textContent).toBe("暂无任务");
  });
});
