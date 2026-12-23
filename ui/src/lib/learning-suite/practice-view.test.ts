// Practice card renderer: one behaviour check per card kind (legacy parity was
// verified against laolao-learning-practice.js in jsdom when this was ported).
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPracticeView,
  type PracticeHost,
  type PracticeRecord,
  type PracticeView,
} from "./practice-view.ts";

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
};

const api = createPracticeView({
  document,
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  devices: () => null,
});

function setup(visual: Record<string, unknown>) {
  const sent: unknown[] = [];
  const queued: unknown[] = [];
  const said: unknown[] = [];
  let id = 0;
  const element = document.createElement("div");
  const body = document.createElement("div");
  element.append(body);
  document.body.append(element);
  const h: PracticeHost = {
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
  const view: PracticeView = {
    body,
    element,
    data: { visual: visual as unknown as PracticeRecord },
    ref: { sessionKey: "agent:learning:main", id: "act-1" },
    pending: new Map(),
    disposed: false,
    visible: true,
    expanded: true,
    renderContent: () => {
      body.replaceChildren();
      api.render(view, h);
    },
    enqueue: (key, patch) => queued.push([key, patch]),
    flush: async () => true,
    say: (message, isError) => said.push([message, Boolean(isError)]),
    load: async () => undefined,
  };
  api.render(view, h);
  const button = (text: string) =>
    [...body.querySelectorAll("button")].find((b) => b.textContent === text)!;
  return { view, body, sent, queued, said, button };
}

const texts = (root: Element, selector: string) =>
  [...root.querySelectorAll(selector)].map((n) => n.textContent);

describe("createPracticeView", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("c_program: shows the run verdict, trace stepping and hides stale results on edit", () => {
    const { body, queued, button } = setup({
      kind: "c_program",
      state: {
        code: "int main(){\n  int a=1;\n}",
        stdin: "",
        prediction: "1",
        result: {
          compiled: true,
          exitCode: 0,
          stdout: "1\n",
          trace: {
            verifiedOutput: true,
            frames: [
              { line: 2, variables: [{ name: "a", type: "int", value: 1 }] },
              { line: 3, variables: [] },
            ],
          },
        },
      },
    });
    expect(texts(body, ".pinkie-il-verdict")).toEqual(["运行完成"]);
    expect(body.textContent).toContain("预测与真实输出一致");
    expect(body.textContent).toContain("1/2步 · 第2行");
    expect(body.querySelector('.pinkie-practice-code [data-active="true"]')?.textContent).toBe(
      "2    int a=1;\n",
    );
    expect(button("上一步").disabled).toBe(true);
    const code = body.querySelector<HTMLTextAreaElement>(".pinkie-practice-code-editor")!;
    code.value = "int main(){}";
    code.dispatchEvent(new Event("input"));
    expect(queued.at(-1)).toEqual(["visual", { state: { code: "int main(){}" } }]);
    expect(body.querySelector<HTMLElement>("[data-practice-computed]")!.hidden).toBe(true);
  });

  it("memory_lab: folds the editor into a details block until a verified trace exists", () => {
    const { body } = setup({
      kind: "memory_lab",
      state: { code: "", stdin: "", prediction: "", result: null },
    });
    const details = body.querySelector<HTMLDetailsElement>("details.pld-details")!;
    expect(details.open).toBe(true);
    expect(texts(details, "label > span")).toEqual(["C代码", "标准输入"]);
    expect(details.querySelector("button")?.textContent).toBe("运行核验");
  });

  it("math_check: shows the limit point only for limits and reports the symbolic check", () => {
    const { body } = setup({
      kind: "math_check",
      state: {
        operation: "limit",
        expression: "sin(x)/x",
        point: "0",
        answer: "1",
        result: { result: "1", message: "已核验", matches: true, left: 1, right: 1 },
      },
    });
    expect(texts(body, "label > span")).toContain("x趋近于");
    expect(body.textContent).toContain("符号计算与所填结果一致。");
    expect(body.textContent).toContain("左极限 1；右极限 1");
  });

  it("math_check: discards a late verification reply after input changed even if the save queue already drained", async () => {
    let releaseFirstRun: ((value: unknown) => void) | null = null;
    let runCount = 0;
    const said: unknown[] = [];
    const element = document.createElement("div");
    const body = document.createElement("div");
    element.append(body);
    document.body.append(element);

    const visual = {
      kind: "math_check",
      revision: 1,
      definition: {},
      state: { operation: "derivative", expression: "x^2", answer: "", result: null },
    } as unknown as PracticeRecord;
    const h: PracticeHost = {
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
      uid: () => "u1",
      call: async (method) => {
        if (method === "pinkie.learning.practice.run") {
          runCount++;
          if (runCount === 1) {
            return new Promise((resolve) => {
              releaseFirstRun = resolve;
            });
          }
          return {
            visual: {
              ...visual,
              revision: 4,
              state: {
                ...view.data.visual.state,
                result: { result: "3*x^2", message: "已核验" },
              },
            },
          };
        }
        return {};
      },
      mergeState: (state, patch) => ({ ...state, ...(patch as object) }),
    };
    const view: PracticeView = {
      body,
      element,
      data: { visual },
      ref: { sessionKey: "agent:learning:main", id: "math-1" },
      pending: new Map(),
      disposed: false,
      visible: true,
      expanded: true,
      renderContent: () => {
        body.replaceChildren();
        api.render(view, h);
      },
      enqueue: () => {
        // Simulate save draining before the slow run returns (view.pending stays empty).
      },
      flush: async () => true,
      say: (message, isError) => said.push([message, Boolean(isError)]),
      load: async () => undefined,
    };
    api.render(view, h);

    const runBtn = () =>
      [...body.querySelectorAll("button")].find((b) => b.textContent === "运行核验")!;
    const expr = () => body.querySelector<HTMLInputElement>('input[aria-label="表达式"]')!;

    runBtn().click();
    await settle();
    expect(releaseFirstRun).not.toBeNull();
    expect(runBtn().disabled).toBe(true);

    // User edits expression while first run is in flight; save queue is empty (already drained).
    expr().value = "x^3";
    expr().dispatchEvent(new Event("input"));
    expect(view.pending.size).toBe(0);

    // First run resolves late with old x^2 -> 2*x result.
    releaseFirstRun!({
      visual: {
        kind: "math_check",
        revision: 2,
        definition: {},
        state: {
          operation: "derivative",
          expression: "x^2",
          answer: "",
          result: { result: "2*x", message: "已核验" },
        },
      },
    });
    await settle();

    expect(expr().value).toBe("x^3");
    expect(view.data.visual.state.expression).toBe("x^3");
    expect(body.querySelector(".pinkie-practice-output")).toBeNull();
    expect(said.at(-1)).toEqual(["输入已修改，请重新运行", false]);
    expect(runBtn().disabled).toBe(false);

    // Re-running verifies x^3 cleanly.
    runBtn().click();
    await settle();
    expect(body.querySelector(".pinkie-practice-output")?.textContent).toContain("3*x^2");
    expect(said.at(-1)).toEqual(["核验完成", false]);
  });

  it("circuit_lab: draws the RC diagram and plots samples after checking", () => {
    const { body } = setup({
      kind: "circuit_lab",
      state: {
        prediction: "3V",
        checked: true,
        parameters: { circuit: "rc", voltage: 5, r1: 100, capacitance: 10, time: 0.1 },
      },
      analysis: {
        value: 3.1606027941,
        unit: "V",
        formula: "u=U(1-e^(-t/τ))",
        tau: 0.001,
        samples: [
          { x: 0, y: 0 },
          { x: 1, y: 5 },
        ],
        note: "理想模型",
      },
    });
    expect(body.querySelector(".pinkie-practice-diagram")?.textContent).toBe(
      "U=5V ─ R=100Ω ─ C=10μF ─ 回路",
    );
    expect(texts(body, ".pinkie-il-verdict")).toEqual(["3.160603 V"]);
    expect(body.textContent).toContain("时间常数 τ=0.001s");
    expect(body.querySelector("svg.pinkie-practice-wave")).not.toBeNull();
    expect(body.textContent).toContain("你的预测：3V。实验操作本身不计为已掌握。");
  });

  it("network_lab: troubleshoot mode lists checks, the subnet table and the current hop", () => {
    const { body } = setup({
      kind: "network_lab",
      state: {
        prediction: "",
        checked: true,
        step: 9,
        parameters: { mode: "troubleshoot", trunk: true, dhcp: false, dns: true },
      },
      analysis: {
        network: "10.0.0.0",
        mask: "255.255.255.0",
        broadcast: "10.0.0.255",
        first: "10.0.0.1",
        last: "10.0.0.254",
        hosts: 254,
        reachable: false,
        issue: "VLAN 不一致",
        path: ["PC", "交换机"],
        note: "教学拓扑",
      },
    });
    expect(texts(body, ".pinkie-practice-check span")).toEqual([
      "交换机间链路允许当前VLAN",
      "DHCP成功分配当前IP",
      "DNS可用",
    ]);
    expect(texts(body, ".pinkie-practice-table td")).toContain("10.0.0.1 – 10.0.0.254");
    expect(texts(body, ".pinkie-il-flow button")).toEqual(["1. PC", "2. 交换机"]);
    expect(body.textContent).toContain("当前查看：交换机。VLAN 不一致");
  });

  it("english_reading: toggles evidence sentences and the chosen answer", () => {
    const { body, queued } = setup({
      kind: "english_reading",
      definition: {
        sentences: ["S1.", "S2."],
        question: {
          question: "Why?",
          options: [
            { id: "A", label: "a" },
            { id: "B", label: "b" },
          ],
        },
      },
      state: { checked: false, evidence: [], answer: "" },
    });
    const s2 = body.querySelector<HTMLButtonElement>('[data-sentence="1"]')!;
    s2.click();
    expect(s2.getAttribute("aria-pressed")).toBe("true");
    expect(queued.at(-1)).toEqual(["visual", { state: { evidence: [1] } }]);
    body.querySelector<HTMLButtonElement>('[data-reading-answer="B"]')!.click();
    expect(texts(body, '[aria-pressed="true"][data-reading-answer]')).toEqual(["B. b"]);
    expect(texts(body, "button")).toContain("核对答案与证据");
  });

  it("english_writing: counts words live and asks 碧琪 for feedback with the draft", async () => {
    const { body, sent, said, button } = setup({
      kind: "english_writing",
      definition: { prompt: "Write about spring.", minWords: 80, maxWords: 120 },
      state: { draft: "I like it." },
    });
    expect(body.textContent).toContain("3词 · 目标80–120词");
    const draft = body.querySelector<HTMLTextAreaElement>("textarea")!;
    draft.value = "Spring is warm and bright.";
    draft.dispatchEvent(new Event("input"));
    expect(body.textContent).toContain("5词 · 目标80–120词");
    button("请碧琪批改").click();
    await settle();
    const [method, params] = sent[0] as [string, { message: string }];
    expect(method).toBe("chat.send");
    expect(params.message).toContain("原稿：Spring is warm and bright.");
    expect(said).toContainEqual(["已交给碧琪，讲解会回到这段对话", false]);
  });

  it("mock_exam: counts down and auto-submits at the deadline", async () => {
    vi.useFakeTimers({ now: 1_700_000_000_000 });
    const { body, queued } = setup({
      kind: "mock_exam",
      definition: {
        origin: "2027 考纲",
        durationMinutes: 30,
        questions: [
          { id: "q1", question: "选", points: 5, options: [{ id: "A", label: "甲" }] },
          { id: "q2", question: "答", points: 5, options: [] },
        ],
      },
      analysis: {},
      state: {
        phase: "running",
        deadline: 1_700_000_002_000,
        selected: "q1",
        answers: { q1: "A" },
        flags: { q2: true },
      },
    });
    expect(texts(body, ".pinkie-il-items button")).toEqual(["1 ✓", "2 ⚑"]);
    expect(body.querySelector(".pinkie-il-verdict")?.textContent).toBe("剩余 0:02");
    vi.advanceTimersByTime(2000);
    await settle();
    expect(queued).toContainEqual(["visual", { state: { submit: true } }]);
  });

  it("review_queue: shows due items and offers a fresh retest", async () => {
    const { body, sent, button } = setup({
      kind: "review_queue",
      state: { dueOnly: false },
      analysis: {
        total: 1,
        due: 1,
        items: [{ id: "x1", question: "Q?", answerText: "a", errorType: "概念" }],
        hasMore: true,
      },
    });
    expect(body.textContent).toContain("当前会话：1道待巩固，1道到期。");
    expect(body.textContent).toContain("错因：概念");
    expect(body.textContent).toContain("本次显示最早的30道");
    button("换题复测").click();
    await settle();
    expect((sent[0] as [string, { message: string }])[1].message).toContain("retry_of=x1");
  });
});
