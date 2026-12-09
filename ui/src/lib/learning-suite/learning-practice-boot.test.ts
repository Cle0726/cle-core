import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installLearningPractice } from "./learning-practice-boot.ts";
import type { PracticeHost, PracticeRecord, PracticeView } from "./practice-view.ts";

const LEGACY_KEY = "__pinkieLearningPractice";
const LEGACY_INLINE_KEY = "__pinkieLearningInline";
const LEGACY_DEVICES_KEY = "__pinkieLearningDevices";
const SIDEBAR_KEY = "__laolaoSidebar";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (rel: string) => readFileSync(path.resolve(repoRoot, rel), "utf8");

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
};

function makeHost(sent: unknown[] = []): PracticeHost {
  let id = 0;
  return {
    node: (tag, cls, text) => {
      const n = document.createElement(tag);
      if (cls) {
        n.className = cls;
      }
      if (text !== undefined) {
        n.textContent = String(text);
      }
      return n;
    },
    button: (text, onClick, cls) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.className = cls || "pinkie-il-button";
      b.addEventListener("click", () => void onClick());
      return b;
    },
    preserve: (_el, fn) => fn(),
    uid: () => `u${++id}`,
    call: async (method, params) => {
      sent.push([method, params]);
      return {};
    },
    mergeState: (state, patch) => ({ ...state, ...(patch as object) }),
  };
}

function makeView(visual: Partial<PracticeRecord>, said: unknown[] = []): PracticeView {
  const element = document.createElement("div");
  const body = document.createElement("div");
  element.append(body);
  document.body.append(element);
  return {
    body,
    element,
    data: { visual: visual as PracticeRecord },
    ref: { sessionKey: "agent:learning:main", id: "act-1" },
    pending: new Map(),
    disposed: false,
    visible: true,
    expanded: true,
    renderContent: () => {},
    enqueue: () => {},
    flush: async () => true,
    say: (message, isError) => said.push([message, Boolean(isError)]),
    load: async () => undefined,
  };
}

const baseState = {
  code: "int main(){\n  return 0;\n}",
  stdin: "",
  prediction: "",
  result: null,
  answers: {},
  flags: {},
  evidence: [],
};

describe("installLearningPractice", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("publishes the injection's API on Pinkie.learning.practice without writing the legacy global", () => {
    const target: Record<string, unknown> = { document };
    const bridge = installLearningPractice(target as never);
    expect(bridge).not.toBeNull();
    expect((target.Pinkie as { learning: { practice: unknown } }).learning.practice).toBe(bridge);
    for (const key of ["render", "cleanup", "open", "wordCount"] as const) {
      expect(typeof bridge![key]).toBe("function");
    }
    expect(bridge!.wordCount("I don't like it-well, ok.")).toBe(5);
    expect(target[LEGACY_KEY]).toBeUndefined();
  });

  it("renders a C program card and sends the run request through the card host", async () => {
    const bridge = installLearningPractice({ document } as never)!;
    const sent: unknown[] = [];
    const view = makeView({ kind: "c_program", revision: 4, state: baseState as never });
    bridge.render(view, makeHost(sent));
    expect(view.body.querySelector(".pinkie-practice-code-editor")).not.toBeNull();
    expect([...view.body.querySelectorAll("label > span")].map((n) => n.textContent)).toEqual([
      "C代码",
      "标准输入",
      "我预测的输出",
    ]);
    [...view.body.querySelectorAll("button")].find((b) => b.textContent === "运行核验")!.click();
    await settle();
    expect(sent[0]).toEqual([
      "pinkie.learning.practice.run",
      { sessionKey: "agent:learning:main", id: "act-1", revision: 4 },
    ]);
  });

  it("hands pointer-memory frames to Pinkie.learning.devices, else the legacy renderer", () => {
    const result = {
      compiled: true,
      exitCode: 0,
      stdout: "",
      trace: { verifiedOutput: true, frames: [{ line: 2, variables: [], memory: [{ id: "a" }] }] },
    };
    const native = { renderMemory: vi.fn() };
    const bridge = installLearningPractice({
      document,
      Pinkie: { learning: { devices: native } },
    } as never)!;
    bridge.render(
      makeView({ kind: "memory_lab", state: { ...baseState, result } as never }),
      makeHost(),
    );
    expect(native.renderMemory).toHaveBeenCalledTimes(1);

    const legacy = { renderMemory: vi.fn() };
    const other = installLearningPractice({ document, [LEGACY_DEVICES_KEY]: legacy } as never)!;
    other.render(
      makeView({ kind: "memory_lab", state: { ...baseState, result } as never }),
      makeHost(),
    );
    expect(legacy.renderMemory).toHaveBeenCalledTimes(1);
  });

  it("ticks the mock-exam clock on the page timer and stops it on cleanup", () => {
    vi.useFakeTimers({ now: 1_700_000_000_000 });
    const bridge = installLearningPractice({ document } as never)!;
    const view = makeView({
      kind: "mock_exam",
      definition: {
        origin: "2027 考纲",
        durationMinutes: 30,
        questions: [{ id: "q1", question: "Q", points: 5, options: [] }],
      } as never,
      analysis: {} as never,
      state: {
        ...baseState,
        phase: "running",
        deadline: 1_700_000_065_000,
        selected: "q1",
      } as never,
    });
    bridge.render(view, makeHost());
    const clock = view.body.querySelector(".pinkie-il-verdict")!;
    expect(clock.textContent).toBe("剩余 1:05");
    vi.advanceTimersByTime(5000);
    expect(clock.textContent).toBe("剩余 1:00");
    bridge.cleanup(view);
    vi.advanceTimersByTime(5000);
    expect(clock.textContent).toBe("剩余 1:00");
    expect(view.practiceTimer).toBe(0);
  });

  it("opens the dialog through the sidebar gateway and mounts cards via Pinkie.learning.inline", async () => {
    const request = vi.fn(async (method: string) =>
      method === "pinkie.learning.practice.list"
        ? { items: [{ id: "r1", kind: "math_check", title: "上次的极限" }] }
        : { inline: { id: "new" } },
    );
    const mount = vi.fn();
    const target = {
      document,
      [SIDEBAR_KEY]: { gwRequest: request },
      Pinkie: { learning: { inline: { mount } } },
    };
    const bridge = installLearningPractice(target as never)!;
    await bridge.open("agent:learning:main");
    await settle();
    const dialog = document.querySelector<HTMLDialogElement>("dialog.pinkie-practice-dialog")!;
    expect(dialog.querySelector("header strong")?.textContent).toBe("练习与实验");
    expect(request).toHaveBeenCalledWith(
      "pinkie.learning.practice.list",
      { sessionKey: "agent:learning:main" },
      22_000,
    );
    expect([...dialog.querySelectorAll("option")].map((o) => o.textContent)).toContain(
      "上次的极限",
    );
    [...dialog.querySelectorAll("button")].find((b) => b.textContent === "C语言")!.click();
    await settle();
    expect(request).toHaveBeenCalledWith(
      "pinkie.learning.practice.open",
      { sessionKey: "agent:learning:main", kind: "c_program" },
      22_000,
    );
    expect(mount).toHaveBeenCalledWith({ id: "new" }, expect.any(HTMLElement));
    expect(dialog.textContent).toContain("操作和草稿会保存在本机会话中");
  });

  it("falls back to the legacy inline mount, and says when neither is ready", async () => {
    const request = vi.fn(async () => ({ inline: { id: "x" } }));
    const legacyMount = vi.fn();
    const bridge = installLearningPractice({
      document,
      [SIDEBAR_KEY]: { gwRequest: request },
      [LEGACY_INLINE_KEY]: { mount: legacyMount },
    } as never)!;
    await bridge.open("agent:learning:main");
    const dialog = document.querySelector("dialog.pinkie-practice-dialog")!;
    [...dialog.querySelectorAll("button")].find((b) => b.textContent === "数学")!.click();
    await settle();
    expect(legacyMount).toHaveBeenCalledTimes(1);
    bridge.dispose();
    expect(document.querySelector("dialog.pinkie-practice-dialog")).toBeNull();

    const bare = installLearningPractice({
      document,
      [SIDEBAR_KEY]: { gwRequest: request },
    } as never)!;
    await bare.open("agent:learning:main");
    const next = document.querySelector("dialog.pinkie-practice-dialog")!;
    [...next.querySelectorAll("button")].find((b) => b.textContent === "数学")!.click();
    await settle();
    expect(next.textContent).toContain("题卡组件尚未就绪");
  });

  it("rejects like the injection without a learning session or a gateway", async () => {
    const bridge = installLearningPractice({ document } as never)!;
    await expect(bridge.open("agent:main:main")).rejects.toThrow("请先进入学习会话");
    await expect(bridge.open(undefined as never)).rejects.toThrow("请先进入学习会话");
    await bridge.open("agent:learning:main");
    const dialog = document.querySelector("dialog.pinkie-practice-dialog")!;
    [...dialog.querySelectorAll("button")].find((b) => b.textContent === "网络")!.click();
    await settle();
    expect(dialog.textContent).toContain("学习服务正在连接");
  });

  it("opens below the app top bar and aligns the card slot with the tabs", async () => {
    const bar = document.createElement("div");
    bar.className = "topbar";
    bar.getBoundingClientRect = () => ({ top: 0, bottom: 57.6, left: 0, right: 820 }) as DOMRect;
    document.body.append(bar);
    try {
      const bridge = installLearningPractice({ document } as never)!;
      await bridge.open("agent:learning:main");
      const dialog = document.querySelector<HTMLDialogElement>("dialog.pinkie-practice-dialog")!;
      expect(dialog.style.getPropertyValue("--pinkie-practice-top")).toBe("58px");
      expect(dialog.lastElementChild?.className).toBe("pinkie-practice-slot");
      const css = read("ui/src/styles/learning-practice.css");
      expect(css).toMatch(/inset-block-start: calc\(var\(--pinkie-practice-top, 0px\) \+ 12px\)/);
      expect(css).toMatch(
        /:is\([^)]*\.pinkie-il-items[^)]*\.pinkie-practice-slot[^)]*\) \{\s*margin: 8px;/,
      );
    } finally {
      bar.remove();
    }
  });

  it("closes the dialog on a backdrop click (as the injection did)", async () => {
    const bridge = installLearningPractice({ document } as never)!;
    await bridge.open("agent:learning:main");
    const dialog = document.querySelector<HTMLDialogElement>("dialog.pinkie-practice-dialog")!;
    dialog.close = vi.fn(() => dialog.dispatchEvent(new Event("close")));
    dialog.getBoundingClientRect = () =>
      ({ left: 100, right: 500, top: 100, bottom: 400 }) as DOMRect;
    dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 300, clientY: 200 }));
    expect(dialog.close).not.toHaveBeenCalled();
    dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 20, clientY: 200 }));
    expect(dialog.close).toHaveBeenCalledTimes(1);
    expect(document.querySelector("dialog.pinkie-practice-dialog")).toBeNull();
  });

  it("is inert while the legacy injection owns the global, and never takes a filled slot", () => {
    const legacy = { render: () => {} };
    const target: Record<string, unknown> = { document, [LEGACY_KEY]: legacy };
    expect(installLearningPractice(target as never)).toBeNull();
    expect(target.Pinkie).toBeUndefined();

    const devices = { renderMemory: () => {} };
    const pinkie = { learning: { devices } };
    const shared = installLearningPractice({ document, Pinkie: pinkie } as never)!;
    expect(pinkie.learning.devices).toBe(devices);
    expect(installLearningPractice({ document, Pinkie: pinkie } as never)).toBeNull();
    shared.dispose();
    expect(Object.hasOwn(pinkie.learning, "practice")).toBe(false);
    expect(installLearningPractice({ document, Pinkie: 1 } as never)).toBeNull();
    expect(installLearningPractice({ document: undefined } as never)).toBeNull();
  });
});

describe("learning-practice wiring", () => {
  const code = read("ui/src/styles/learning-practice.css").replace(/\/\*[\s\S]*?\*\//g, "");

  it("moves the practice styles out of the unimported learning-suite.css", () => {
    expect(code).toContain(".pinkie-practice-dialog");
    expect(read("ui/src/styles/learning-suite.css")).not.toMatch(/\.pinkie-practice-/);
    expect(read("ui/src/styles/boot/220-learning-practice.css")).toContain(
      '@import "../learning-practice.css";',
    );
  });

  it("follows the K6 CSS rules", () => {
    expect(code).not.toMatch(new RegExp(["!", "important"].join("")));
    expect(code).not.toMatch(/light-dark\(/);
    expect(code).not.toMatch(/:host-context/);
    // Pinkie night is [data-pinkie-night] (night-mode-boot.ts), not always data-theme-mode="dark".
    expect(code.replace(/\s+/g, " ")).toContain(
      'html:is([data-pinkie-night], [data-theme-mode="dark"]) .pinkie-practice-dialog {',
    );
    expect((code.match(/\{/g) ?? []).length).toBe((code.match(/\}/g) ?? []).length);
  });

  it("is installed from its boot module", () => {
    const main = read("ui/src/boot/950-learning-practice.ts");
    expect(main).toContain(
      'import { installLearningPractice } from "../lib/learning-suite/learning-practice-boot.ts";',
    );
    expect(main).toMatch(/^\s*installLearningPractice\(\);$/m);
  });
});
