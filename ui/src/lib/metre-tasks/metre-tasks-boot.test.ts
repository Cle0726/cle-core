/* @vitest-environment jsdom */

// K6 metre-tasks boot: Pinkie.metreTasks publishing and workbench wiring through the bridge.
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { installMetreTasks } from "./metre-tasks-boot.ts";
import type { Workbench, WorkStatus } from "./metre-tasks.ts";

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

describe("background task keyboard focus", () => {
  const status = (): WorkStatus => ({
    sessionKey: "s1",
    reasoning: { jobs: [{ id: "same", label: "A", hasOutput: true }] },
    tier: { children: [{ id: "same", roleLabel: "B", hasOutput: true }] },
  });

  function mount() {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const box = document.createElement("div");
    const outside = document.createElement("button");
    document.body.append(box, outside);
    const wb = makeWorkbench();
    const tasks = installMetreTasks(makeTarget({ __pinkieWorkbench: wb }))!;
    onTestFinished(() => tasks.detach());
    // The workbench clears the page host before calling its renderer.
    function draw(host = box) {
      host.replaceChildren();
      tasks.render(host);
    }
    wb.refreshPage = () => draw();
    tasks.state.data = status();
    draw();
    const refresh = () => box.querySelector<HTMLButtonElement>(".pk-mtask__bar button")!;
    const result = (index: number) =>
      box.querySelectorAll<HTMLButtonElement>(".pk-mtask__more")[index]!;
    return { box, outside, wb, tasks, draw, refresh, result };
  }

  it.each(["success", "failure"])("retains Refresh while loading and on %s", async (outcome) => {
    const { tasks, wb, refresh } = mount();
    wb.rpc = async () => {
      if (outcome === "failure") {
        throw new Error("offline");
      }
      return status();
    };
    refresh().focus();
    const pending = tasks.load();
    expect(document.activeElement).toBe(refresh());
    await pending;
    expect(Boolean(tasks.state.error)).toBe(outcome === "failure");
    expect(document.activeElement).toBe(refresh());
  });

  it.each(["success", "failure"])(
    "retains the result toggle on %s and collapse",
    async (outcome) => {
      const { wb, tasks, result } = mount();
      const read = vi.fn(async () => {
        if (outcome === "failure") {
          throw new Error("offline");
        }
        return { found: true, output: "synthetic" };
      });
      wb.rpc = read;
      result(1).focus();
      result(1).click();
      expect(tasks.state.detailBusy).toBe(true);
      expect(document.activeElement).toBe(result(1));
      await vi.waitFor(() => expect(tasks.state.detailBusy).toBe(false));
      expect(document.activeElement).toBe(result(1));
      expect(result(1).getAttribute("aria-expanded")).toBe("true");
      result(1).click();
      expect(document.activeElement).toBe(result(1));
      expect(result(1).getAttribute("aria-expanded")).toBe("false");
      expect(read).toHaveBeenCalledTimes(1);
    },
  );

  it("follows the newly focused task by kind and ID, not its prior row index or title", async () => {
    const { wb, tasks, refresh, result } = mount();
    wb.rpc = async () => ({
      ...status(),
      tier: { children: [{ id: "same", roleLabel: "Renamed", hasOutput: true, startedAt: 2 }] },
    });
    refresh().focus();
    const pending = tasks.load();
    result(1).focus();
    await pending;
    expect(result(0).closest("li")?.dataset.kind).toBe("child");
    expect(result(0).closest("li")?.querySelector("strong")?.textContent).toBe("Renamed");
    expect(document.activeElement).toBe(result(0));
  });

  it.each(["before", "during"])("does not steal focus moved outside %s redraw", async (when) => {
    const { outside, wb, tasks, draw, result } = mount();
    wb.rpc = async () => status();
    const pending = tasks.load();
    result(1).focus();
    if (when === "before") {
      outside.focus();
    } else {
      wb.refreshPage = () => {
        draw();
        outside.focus();
      };
    }
    await pending;
    expect(document.activeElement).toBe(outside);
  });

  it.each(["load", "detail"])("does not restore a pending %s after detach", async (action) => {
    const { wb, tasks, result, draw } = mount();
    wb.rpc = vi.fn(async () => (action === "load" ? status() : { found: true, output: "B" }));
    wb.refreshPage = vi.fn(() => draw());
    const pending = action === "load" ? tasks.load() : tasks.showDetail(tasks.current()![1]!);
    result(1).focus();
    tasks.detach();
    await pending;
    expect(document.activeElement).toBe(document.body);
    expect(wb.refreshPage).toHaveBeenCalledTimes(2);
    expect(wb.rpc).toHaveBeenCalledOnce();
  });

  it.each(["load", "detail", "open"])(
    "does not transfer a pending %s to a reattached page in the same host",
    async (action) => {
      const { wb, tasks, box, result, draw } = mount();
      wb.rpc = vi.fn(async () => (action === "detail" ? { found: true, output: "B" } : status()));
      wb.refreshPage = vi.fn(() => draw());
      const pending =
        action === "open"
          ? tasks.open()
          : action === "load"
            ? tasks.load()
            : tasks.showDetail(tasks.current()![1]!);
      tasks.detach();
      box.remove();
      tasks.attach();
      document.body.append(box);
      draw();
      result(1).focus();
      await pending;
      expect(document.activeElement).toBe(document.body);
      expect(wb.refreshPage).toHaveBeenCalledTimes(2);
      expect(wb.rpc).toHaveBeenCalledOnce();
      result(1).focus();
      wb.rpc = async () => status();
      await tasks.load();
      expect(document.activeElement).toBe(result(1));
    },
  );

  it.each(["detach", "reattach"])(
    "checks ownership again after %s during redraw",
    async (action) => {
      const { wb, tasks, result, draw } = mount();
      wb.rpc = async () => status();
      const pending = tasks.load();
      result(1).focus();
      wb.refreshPage = () => {
        draw();
        tasks.detach();
        if (action === "reattach") {
          tasks.attach();
        }
      };
      await pending;
      expect(document.activeElement).toBe(document.body);
    },
  );

  it("keeps pending focus when attach is repeated without detaching", async () => {
    const { wb, tasks, result } = mount();
    wb.rpc = async () => status();
    const pending = tasks.load();
    result(1).focus();
    tasks.attach();
    await pending;
    expect(document.activeElement).toBe(result(1));
  });

  it("does not guess which previously duplicated task survived a refresh", async () => {
    const { wb, tasks, draw, result } = mount();
    wb.rpc = async () => status();
    tasks.state.data!.tier!.children!.push({ id: "same", roleLabel: "C", hasOutput: true });
    draw();
    const pending = tasks.load();
    result(2).focus();
    await pending;
    expect(document.activeElement).toBe(document.body);
  });

  it.each(["before", "after", "both"])(
    "does not transfer focus when a duplicate has no result button (%s)",
    async (when) => {
      const { wb, tasks, draw, result } = mount();
      const a = { id: "shared", label: "A", hasOutput: true };
      const b = { id: "shared", label: "B", hasOutput: true };
      const before = when === "after" ? [a] : [a, { ...b, hasOutput: false }];
      const after = when === "before" ? [b] : [{ ...a, hasOutput: false }, b];
      tasks.state.data = { sessionKey: "s1", reasoning: { jobs: before } };
      draw();
      wb.rpc = async () => ({ sessionKey: "s1", reasoning: { jobs: after } });
      const pending = tasks.load();
      expect(result(0).closest("li")?.querySelector("strong")?.textContent).toBe("A");
      result(0).focus();
      expect(document.activeElement).toBe(result(0));
      await pending;
      expect(result(0).closest("li")?.querySelector("strong")?.textContent).toBe("B");
      expect(document.activeElement).toBe(document.body);
    },
  );

  it.each(["session", "host", "removed", "duplicate"])(
    "does not guess after %s changes",
    async (change) => {
      const { box, wb, tasks, draw, result } = mount();
      const next = status();
      wb.rpc = async () => next;
      const pending = tasks.load();
      result(1).focus();
      if (change === "session") {
        wb.state = { key: "s2" };
        next.sessionKey = "s2";
      } else if (change === "host") {
        wb.refreshPage = () => {
          const fresh = document.createElement("div");
          box.replaceWith(fresh);
          draw(fresh);
        };
      } else if (change === "removed") {
        next.tier = {};
      } else {
        next.tier!.children!.push({ id: "same", roleLabel: "C", hasOutput: true });
      }
      await pending;
      expect(document.activeElement).toBe(document.body);
    },
  );
});
