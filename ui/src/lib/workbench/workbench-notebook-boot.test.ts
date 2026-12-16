/* @vitest-environment jsdom */

// K6 workbench-notebook boot: wiring + publishing contract replacing laolao-workbench-notebook.js.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NbLoadPayload } from "./notebook.ts";
import { installWorkbenchNotebook, type PinkieNotebookApi } from "./workbench-notebook-boot.ts";

// Split so a repo-wide grep for these tokens only hits real offenders.
const IMPORTANT = ["!", "important"].join("");
const HOST_CONTEXT = [":host", "-context("].join("");
const RAW_OBSERVER = ["Mutation", "Observer"].join("");
const NOTEBOOK_KEY = "__pinkieNotebook";
const WORKBENCH_KEY = "__pinkieWorkbench";

const readSource = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");

type RpcFn = (method: string, body: unknown, timeoutMs: number) => Promise<unknown>;

function makeTarget(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { document, ...extra };
}

function withRpc(rpc: RpcFn, extra: Record<string, unknown> = {}) {
  const spy = vi.fn(rpc);
  const target = makeTarget({ __pinkieWorkbench: { rpc: spy }, ...extra });
  const api = installWorkbenchNotebook(target as never);
  expect(api).not.toBeNull();
  return { target, api: api as PinkieNotebookApi, rpc: spy };
}

function mountHost(): HTMLElement {
  const host = document.createElement("div");
  host.className = "pk-nb-host";
  document.body.append(host);
  return host;
}

const SAMPLE: NbLoadPayload = {
  path: "/work/demo/analysis.ipynb",
  cells: [
    { cellType: "markdown", source: "# 销量分析\n先读数据。" },
    {
      cellType: "code",
      source: "total = sum([1, 2, 3])\nprint(total)",
      executionCount: 3,
      outputs: [{ output_type: "stream", name: "stdout", text: "6\n" }],
    },
  ],
};

const flush = async () => {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
};

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("workbench-notebook styles", () => {
  it("is imported from styles.css", () => {
    expect(readSource("../../styles/boot/200-workbench-notebook.css")).toContain(
      '@import "../workbench-notebook.css";',
    );
  });

  it("raw stylesheet and boot source stay free of overrides, host-context and raw observers", () => {
    const css = readSource("../../styles/workbench-notebook.css");
    expect(css).toContain(".pk-nb-bar");
    expect(css).toContain("html[data-pinkie-night] .pk-nb-host");
    expect(css).not.toContain(IMPORTANT);
    expect(css).not.toContain(HOST_CONTEXT);
    const boot = readSource("./workbench-notebook-boot.ts");
    expect(boot).not.toContain(IMPORTANT);
    expect(boot).not.toContain(HOST_CONTEXT);
    expect(boot).not.toContain(RAW_OBSERVER);
  });
});

describe("installWorkbenchNotebook load order", () => {
  it("publishes {open, render, call, ENDPOINT} on __pinkieNotebook and Pinkie.workbenchNotebook", () => {
    const { target, api } = withRpc(async () => ({}));
    expect(Object.keys(api).toSorted()).toEqual(["ENDPOINT", "call", "open", "render"]);
    expect(Object.isFrozen(api)).toBe(true);
    expect(api.ENDPOINT()).toBe("gateway-rpc");
    expect(target[NOTEBOOK_KEY]).toBe(api);
    expect((target.Pinkie as Record<string, unknown>).workbenchNotebook).toBe(api);
  });

  it("keeps an existing Pinkie object and its other slots", () => {
    const pinkie = { domWatch: { poll: () => undefined } };
    const { target, api } = withRpc(async () => ({}), { Pinkie: pinkie });
    expect(target.Pinkie).toBe(pinkie);
    expect((pinkie as Record<string, unknown>).workbenchNotebook).toBe(api);
    expect(pinkie.domWatch).toBeDefined();
  });

  it("yields when the legacy injection already owns __pinkieNotebook", () => {
    const legacy = { open: () => undefined };
    const target = makeTarget({ __pinkieNotebook: legacy });
    expect(installWorkbenchNotebook(target as never)).toBeNull();
    expect(target[NOTEBOOK_KEY]).toBe(legacy);
    expect(target.Pinkie).toBeUndefined();
  });

  it("yields when Pinkie.workbenchNotebook is already taken or Pinkie is not an object", () => {
    const owned = { workbenchNotebook: { legacy: true } };
    const taken = makeTarget({ Pinkie: owned });
    expect(installWorkbenchNotebook(taken as never)).toBeNull();
    expect(Object.hasOwn(taken, "__pinkieNotebook")).toBe(false);
    expect(owned.workbenchNotebook).toEqual({ legacy: true });

    const foreign = makeTarget({ Pinkie: "nope" });
    expect(installWorkbenchNotebook(foreign as never)).toBeNull();
    expect(Object.hasOwn(foreign, "__pinkieNotebook")).toBe(false);
  });

  it("does nothing without a document", () => {
    const target: Record<string, unknown> = {};
    expect(installWorkbenchNotebook(target as never)).toBeNull();
    expect(Object.hasOwn(target, "__pinkieNotebook")).toBe(false);
  });

  it("a non-configurable accessor swallows the injection's late strict-mode assignment", () => {
    const { target, api } = withRpc(async () => ({}));
    const descriptor = Object.getOwnPropertyDescriptor(target, "__pinkieNotebook");
    expect(descriptor?.configurable).toBe(false);
    expect(descriptor?.enumerable).toBe(true);
    expect(typeof descriptor?.get).toBe("function");
    expect(typeof descriptor?.set).toBe("function");

    // Module code is strict: a plain accessor assignment must neither throw nor win.
    const late = { open: () => undefined, render: () => undefined };
    expect(() => {
      target[NOTEBOOK_KEY] = late;
    }).not.toThrow();
    expect(target[NOTEBOOK_KEY]).toBe(api);
    expect(() => Object.defineProperty(target, "__pinkieNotebook", { value: late })).toThrow(
      TypeError,
    );
    expect(target[NOTEBOOK_KEY]).toBe(api);

    // A second boot also yields.
    expect(installWorkbenchNotebook(target as never)).toBeNull();
  });
});

describe("installWorkbenchNotebook view + rpc", () => {
  it.each(["open", "render"])(
    "isolates edits and run requests across two views after %s",
    async (method) => {
      const { api, rpc } = withRpc(async () => ({ ok: true, ...SAMPLE }));
      const first =
        method === "open"
          ? await api.open(mountHost(), SAMPLE.path)
          : api.render(mountHost(), SAMPLE);
      const other = api.render(mountHost(), { ...SAMPLE, path: "/work/other.ipynb" });
      const cell = first.node.querySelectorAll<HTMLElement>(".pk-nb-cell")[1]!;
      const input = cell.querySelector("textarea")!;
      input.value = "first edit";
      input.dispatchEvent(new Event("input"));
      await first.api.runCell(1, cell);
      expect(rpc).toHaveBeenCalledWith(
        "pinkie.nb.run",
        { path: SAMPLE.path, index: 1, source: "first edit" },
        300_000,
      );
      expect(other.api.getState().dirty).toBe(false);
      expect(other.api.getState().cells[1]?.source).toBe(SAMPLE.cells[1]?.source);
    },
  );

  it("open() loads through pinkie.nb.load and renders bar, cells and 重启内核", async () => {
    const { api, rpc } = withRpc(async () => ({ ok: true, ...SAMPLE }));
    const host = mountHost();
    const view = await api.open(host, SAMPLE.path);

    expect(rpc).toHaveBeenCalledWith("pinkie.nb.load", { path: SAMPLE.path }, 300_000);
    expect(view.node).toBe(host);
    expect(host.querySelector(".pk-nb-bar .pk-nb-title")?.textContent).toBe("analysis.ipynb");
    expect(host.querySelector(".pk-nb-sub")?.textContent).toBe("2 个单元 · ipykernel 持久内核");
    expect(host.querySelector(".pk-nb-restart")?.textContent).toBe("重启内核");
    const cells = host.querySelectorAll(".pk-nb-cells > .pk-nb-cell");
    expect(cells).toHaveLength(2);
    expect(cells[0]?.classList.contains("is-md")).toBe(true);
    expect(cells[1]?.querySelector(".pk-nb-stream")?.textContent).toBe("6\n");
    expect(cells[1]?.querySelector(".pk-nb-count")?.textContent).toBe("3");
    expect(view.api.getState().path).toBe(SAMPLE.path);
  });

  it("open() shows 打不开这个笔记本 and rethrows when the load fails", async () => {
    const { api } = withRpc(async () => ({ ok: false, error: "nb_runner.py 不可用" }));
    const host = mountHost();
    await expect(api.open(host, "/work/broken.ipynb")).rejects.toThrow("nb_runner.py 不可用");
    expect(host.querySelector(".pk-nb-failed-title")?.textContent).toBe("打不开这个笔记本");
    expect(host.querySelector(".pk-nb-failed .pk-nb-error")?.textContent).toBe(
      "nb_runner.py 不可用",
    );
    expect(host.querySelector(".pk-nb-hint")?.textContent).toContain("nb_runner.py");
    expect(host.querySelector(".pk-nb-bar")).toBeNull();
  });

  it("reports 工作台还没准备好 while __pinkieWorkbench.rpc is missing", async () => {
    const target = makeTarget();
    const api = installWorkbenchNotebook(target as never) as PinkieNotebookApi;
    const host = mountHost();
    await expect(api.open(host, SAMPLE.path)).rejects.toThrow("工作台还没准备好");
    expect(host.querySelector(".pk-nb-failed-title")?.textContent).toBe("打不开这个笔记本");

    // The workbench is looked up on every call, so a late one still works.
    target[WORKBENCH_KEY] = { rpc: async () => ({ ok: true, ...SAMPLE }) };
    await api.open(host, SAMPLE.path);
    expect(host.querySelector(".pk-nb-bar")).not.toBeNull();
  });

  it("render() + ▶ runs the code cell through pinkie.nb.run", async () => {
    const { api, rpc } = withRpc(async (method) =>
      method === "pinkie.nb.run"
        ? {
            ok: true,
            outputs: [
              { output_type: "stream", name: "stdout", text: "6\n" },
              { output_type: "execute_result", data: { "text/plain": "6" } },
            ],
            executionCount: 4,
            elapsedMs: 12,
            saved: true,
          }
        : {},
    );
    const host = mountHost();
    api.render(host, SAMPLE);
    const code = host.querySelectorAll<HTMLElement>(".pk-nb-cell")[1] as HTMLElement;
    code.querySelector<HTMLButtonElement>(".pk-nb-run")?.click();
    await flush();

    expect(rpc).toHaveBeenCalledWith(
      "pinkie.nb.run",
      { path: SAMPLE.path, index: 1, source: SAMPLE.cells[1]?.source },
      300_000,
    );
    expect(code.querySelector(".pk-nb-count")?.textContent).toBe("4");
    expect(code.querySelector(".pk-nb-result")?.textContent).toBe("6");
    expect(code.querySelector(".pk-nb-meta")?.textContent).toBe("12 ms · 已写回文件");
    expect(code.querySelector(".pk-nb-run")?.classList.contains("is-busy")).toBe(false);
  });

  it("重启内核 calls pinkie.nb.restart, clears outputs and resets the button", async () => {
    vi.useFakeTimers();
    const { api, rpc } = withRpc(async () => ({ ok: true }));
    const host = mountHost();
    api.render(host, SAMPLE);
    const restart = host.querySelector<HTMLButtonElement>(".pk-nb-restart") as HTMLButtonElement;
    restart.click();
    expect(restart.disabled).toBe(true);
    expect(restart.textContent).toBe("重启中…");
    await vi.advanceTimersByTimeAsync(0);

    expect(rpc).toHaveBeenCalledWith("pinkie.nb.restart", { path: SAMPLE.path }, 300_000);
    expect(restart.textContent).toBe("已重启");
    expect(host.querySelector(".pk-nb-stream")).toBeNull();
    for (const count of host.querySelectorAll(".pk-nb-count")) {
      expect(count.textContent).toBe("");
    }
    await vi.advanceTimersByTimeAsync(1200);
    expect(restart.disabled).toBe(false);
    expect(restart.textContent).toBe("重启内核");
  });

  it("call() routes pinkie.nb.<action> and enforces the envelope", async () => {
    const { api, rpc } = withRpc(async (method) =>
      method === "pinkie.nb.restart" ? { ok: true, restarted: true } : undefined,
    );
    await expect(api.call("restart", { path: "/a.ipynb" })).resolves.toEqual({
      ok: true,
      restarted: true,
    });
    expect(rpc).toHaveBeenLastCalledWith("pinkie.nb.restart", { path: "/a.ipynb" }, 300_000);
    await expect(api.call("load", { path: "/a.ipynb" }, 5_000)).rejects.toThrow("内核没有返回结果");
    expect(rpc).toHaveBeenLastCalledWith("pinkie.nb.load", { path: "/a.ipynb" }, 5_000);

    rpc.mockImplementation(async () => ({ ok: false }));
    await expect(api.call("run", {})).rejects.toThrow("内核执行失败");
  });
});
