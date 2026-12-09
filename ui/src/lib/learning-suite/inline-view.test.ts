// Inline learning cards: key behaviour of the card shell (legacy parity was verified against
// laolao-learning-inline.js in jsdom when this was ported).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLearningInline, type LearningInlineDeps } from "./inline-view.ts";
import { buildInlineJournalKey } from "./inline.ts";

const SESSION = "agent:learning:s1";
const ref = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({
  v: 1,
  sessionKey: SESSION,
  kind,
  id,
  title: `卡 ${id}`,
  ...extra,
});

type Call = { method: string; params: any; timeout?: number };

function setup(records: Record<string, any>, overrides: Partial<LearningInlineDeps> = {}) {
  const calls: Call[] = [];
  const store = structuredClone(records);
  let n = 0;
  const request = async (method: string, params: any, timeout?: number) => {
    calls.push({ method, params, timeout });
    const rec = store[params?.id ?? params?.activityId];
    if (method === "pinkie.learning.inline.get") {
      return structuredClone(rec);
    }
    if (method === "pinkie.learning.inline.draft") {
      return { drafts: { revision: params.revision + 1 } };
    }
    if (method === "pinkie.learning.inline.save") {
      rec.visual = {
        ...rec.visual,
        state: { ...rec.visual.state, ...params.state },
        revision: rec.visual.revision + 1,
      };
      return { visual: structuredClone(rec.visual) };
    }
    if (method === "pinkie.learning.submit") {
      const activity = rec.activity;
      activity.submission = { answer: params.answer, attemptId: "a1", correctness: true };
      return { current: structuredClone(activity) };
    }
    return { ok: true };
  };
  const deps: LearningInlineDeps = {
    document,
    window,
    request: () => request,
    storage: () => localStorage,
    uid: () => `u${++n}`,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    queueMicrotask: (fn) => queueMicrotask(fn),
    requestAnimationFrame: (fn) => Number(setTimeout(fn, 16)),
    cancelAnimationFrame: (handle) => clearTimeout(handle),
    createResizeObserver: () => null,
    createIntersectionObserver: () => null,
    createDomObserver: () => null,
    practice: () => undefined,
    explore: () => undefined,
    devices: () => undefined,
    library: () => undefined,
    chatViewport: () => undefined,
    deskChat: () => undefined,
    ...overrides,
  };
  const api = createLearningInline(deps);
  return { api, calls, store };
}

function slot(cards: unknown[], parent: Element = document.body) {
  const el = document.createElement("div") as HTMLElement & Record<string, unknown>;
  el.setAttribute("data-pinkie-learning-slot", "t");
  el.pinkieLearningSession = SESSION;
  el.pinkieLearningCards = cards;
  parent.append(el);
  return el;
}
const buttons = (text: string) =>
  [...document.querySelectorAll<HTMLElement>("button,[role=button]")].filter(
    (b) => b.textContent?.trim() === text,
  );
const settle = () => vi.advanceTimersByTimeAsync(300);

const flow = (id: string) => ({
  activity: null,
  visual: { definition: { steps: [{ id: "x", label: `步 ${id}` }] }, state: {}, revision: 1 },
});

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("inline learning cards", () => {
  it("loads a card only while it is on screen", async () => {
    let io: any;
    const { api, calls } = setup(
      { p1: flow("p1") },
      {
        createIntersectionObserver: (cb) => {
          io = { cb, observe() {}, unobserve() {}, disconnect() {} };
          return io;
        },
      },
    );
    slot([ref("p1", "process_flow")]);
    api.start();
    await settle();
    expect(document.querySelector(".pinkie-il-title")?.textContent).toBe("卡 p1");
    expect(calls).toHaveLength(0);
    io.cb([{ target: document.querySelector(".pinkie-learning-inline"), isIntersecting: true }]);
    await settle();
    expect(calls[0]).toMatchObject({ method: "pinkie.learning.inline.get", timeout: 16000 });
    expect(buttons("步 p1")).toHaveLength(1);
    io.cb([{ target: document.querySelector(".pinkie-learning-inline"), isIntersecting: false }]);
    expect(document.querySelector(".pinkie-il-placeholder")?.textContent).toBe(
      "交互内容已暂停，回到这里继续",
    );
    api.stop();
  });

  it("saves quiz drafts, submits and asks for the explanation", async () => {
    const { api, calls } = setup({
      q1: {
        activity: {
          id: "q1",
          kind: "single_choice",
          question: "后进先出？",
          options: [
            { id: "1", label: "栈" },
            { id: "2", label: "队列" },
          ],
        },
        visual: null,
        drafts: { revision: 3, items: {} },
      },
    });
    slot([ref("q1", "quiz")]);
    api.start();
    await settle();
    expect([...document.querySelectorAll(".pinkie-il-letter")].map((b) => b.textContent)).toEqual([
      "A",
      "B",
    ]);
    document.querySelector<HTMLInputElement>("input[value='1']")?.click();
    await settle();
    expect(calls.at(-1)).toMatchObject({
      method: "pinkie.learning.inline.draft",
      params: { itemId: "q1", answer: "1", revision: 3 },
    });
    buttons("提交答案")[0].click();
    await settle();
    const methods = calls.map((c) => c.method);
    expect(methods.slice(-2)).toEqual(["pinkie.learning.submit", "chat.send"]);
    expect(calls.at(-1)?.params.message).toContain(
      '[[CLEKK_LEARNING_ANSWER_V1]]\nactivity_id: q1\nitem_id: q1\nanswer: "1"',
    );
    expect(document.querySelector(".pinkie-il-verdict")?.textContent).toBe(
      "✓ 答案正确，讲解正在准备",
    );
    expect(document.querySelector(".pinkie-il-status")?.textContent).toBe(
      "答案已保存，正在准备讲解",
    );
    api.stop();
  });

  it("hands practice / explore / device kinds to their renderers", async () => {
    const seen: string[] = [];
    const renderer = (name: string) => ({
      render: (view: any) => {
        seen.push(`${name}:${view.ref.id}`);
        view.body.append(document.createTextNode(name));
      },
    });
    const visual = { activity: null, visual: { definition: {}, state: {}, revision: 1 } };
    const { api } = setup(
      { c: visual, e: visual, d: visual, m: visual },
      {
        practice: () => renderer("practice") as any,
        explore: () => renderer("explore") as any,
        devices: () => ({ ...renderer("devices"), applyPatch: () => ({}) }) as any,
      },
    );
    slot([ref("c", "c_program"), ref("e", "logic_lab"), ref("d", "device_lab")]);
    api.start();
    await settle();
    expect(seen.toSorted()).toEqual(["devices:d", "explore:e", "practice:c"]);
    api.stop();

    const bare = setup({ m: visual });
    slot([ref("m", "memory_lab")]);
    bare.api.start();
    await settle();
    expect(document.body.textContent).toContain("练习组件正在加载，请重新展开");
    bare.api.stop();
  });

  it("journals unsaved memory-lab input and replays it on the next load", async () => {
    const key = buildInlineJournalKey(ref("m", "memory_lab") as any);
    localStorage.setItem(
      key,
      JSON.stringify({
        v: 1,
        definition: { p: 1 },
        rows: [["visual", { state: { code: "x = 1;" } }]],
      }),
    );
    const states: unknown[] = [];
    const { api, calls } = setup(
      { m: { activity: null, visual: { definition: { p: 1 }, state: { code: "" }, revision: 1 } } },
      {
        practice: () =>
          ({ render: (view: any) => states.push(structuredClone(view.data.visual.state)) }) as any,
      },
    );
    slot([ref("m", "memory_lab")]);
    api.start();
    await settle();
    expect(states[0]).toEqual({ code: "x = 1;", result: null });
    expect(calls.find((c) => c.method === "pinkie.learning.inline.save")?.params).toMatchObject({
      id: "m",
      revision: 1,
      state: { code: "x = 1;" },
    });
    expect(localStorage.getItem(key)).toBeNull();
    api.stop();
  });

  it("filters slots: nested work cards, other sessions, and pages of 12", async () => {
    const many = Array.from({ length: 14 }, (_, i) => ref(`n${i}`, "process_flow"));
    const records = Object.fromEntries(many.map((r) => [r.id, flow(r.id)]));
    const binds: number[] = [];
    const { api } = setup(records, {
      deskChat: () => ({ bind: (_s, refs) => void binds.push(refs.length) }),
    });
    const group = document.createElement("div");
    group.className = "chat-work-group";
    document.body.append(group);
    const nested = slot([ref("n0", "process_flow")], group);
    slot([
      ...many,
      ref("x", "process_flow", { sessionKey: "agent:learning:other" }),
      { kind: "bogus" },
    ]);
    api.start();
    await settle();
    expect(nested.children).toHaveLength(0);
    expect(document.querySelectorAll(".pinkie-learning-inline")).toHaveLength(12);
    expect(binds.toSorted((a, b) => a - b)).toEqual([0, 16]);
    buttons("再显示2条互动内容")[0].click();
    await settle();
    expect(document.querySelectorAll(".pinkie-learning-inline")).toHaveLength(14);
    expect(api.stats()).toMatchObject({ slots: 2, cards: 14, loaded: 14 });
    api.stop();
    expect(document.querySelectorAll(".pinkie-learning-inline")).toHaveLength(0);
  });

  it("runs the MapReduce lab through the demo bucket and Reduce", async () => {
    const { api, calls } = setup({
      m: {
        activity: null,
        visual: {
          definition: { workers: 2 },
          state: { phase: "input", input: "to be or not to be", assignments: {} },
          revision: 1,
        },
      },
    });
    slot([ref("m", "mapreduce_lab")]);
    api.start();
    await settle();
    buttons("运行 Map")[0].click();
    buttons("演示自动分桶")[0].click();
    buttons("运行 Reduce")[0].click();
    await settle();
    const rows = [...document.querySelectorAll(".pinkie-il-reduce-row")].map((r) => r.textContent);
    expect(rows).toEqual(["be：1 + 1 = 2", "not：1 = 1", "or：1 = 1", "to：1 + 1 = 2"]);
    expect(
      calls.findLast((c) => c.method === "pinkie.learning.inline.save")?.params.state,
    ).toMatchObject({ phase: "reduce" });
    api.stop();
  });

  it("rejects a malformed mount reference", () => {
    const { api } = setup({});
    expect(() => api.mount({ kind: "quiz" }, document.createElement("div"))).toThrow(
      "练习引用不正确",
    );
  });
});
