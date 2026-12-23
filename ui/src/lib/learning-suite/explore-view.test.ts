// Explore lab renderer: key behaviour per lab kind (legacy parity was verified against
// laolao-learning-explore.js in jsdom when this was ported).
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeviceHost } from "./devices-view.ts";
import { createExploreView, type ExploreView } from "./explore-view.ts";
import { LEARNING_EXPLORE_CONCEPTS } from "./explore.ts";

const api = createExploreView({
  document,
  createResizeObserver: () => null,
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
});

function mount(visual: Record<string, unknown>) {
  const queued: unknown[] = [];
  const sent: unknown[] = [];
  const said: unknown[] = [];
  const element = document.createElement("div");
  const body = document.createElement("div");
  element.append(body);
  document.body.append(element);
  const h: DeviceHost = {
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
    call: async (method, params) => {
      sent.push([method, params]);
      return {};
    },
  };
  const view: ExploreView = {
    body,
    element,
    data: { visual: visual as never },
    ref: { sessionKey: "agent:learning:main", id: "act-1" },
    loaded: true,
    visible: true,
    expanded: true,
    disposed: false,
    scheduleDraw: () => view.draw?.(),
    enqueue: (key, patch) => queued.push([key, patch]),
    flush: async () => true,
    say: (...args) => said.push(args),
  };
  api.render(view, h);
  const button = (text: string) =>
    [...body.querySelectorAll("button")].find((b) => b.textContent === text)!;
  return { view, body, queued, sent, said, button };
}

function press(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  document.activeElement!.dispatchEvent(event);
  return event.defaultPrevented;
}

function mountOptions(voltage: number) {
  return mount({
    kind: "concept_lab",
    title: "欧姆定律",
    definition: {
      concept: "ohm",
      vars: [
        { key: "U", label: "电压", options: [6, 12, 18].map((v) => [v, `${v} V`]) },
        { key: "R", label: "电阻", options: [10, 20].map((r) => [r, `${r} Ω`]) },
      ],
    },
    state: { values: { U: voltage, R: 20 } },
  });
}

describe("createExploreView", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("exposes the injection's API and a draw for every native concept", () => {
    expect([...api.kinds]).toEqual(["concept_lab", "logic_lab", "timing_lab", "sequence_lab"]);
    expect(Object.keys(api.CONCEPTS).toSorted()).toEqual(
      Object.keys(LEARNING_EXPLORE_CONCEPTS).toSorted(),
    );
    expect(api.fmt(0.0047, "F")).toBe("4.7 mF");
    expect(
      api.wave({ device: "counter", clocks: 4, bits: 2, direction: "up" }, { q0: 0, inputs: {} }),
    ).toEqual([0, 1, 2, 3, 0]);
  });

  it("concept_lab: draws the circuit + curve, scales unit sliders and asks 碧琪 with the state", async () => {
    const { body, queued, sent, said, button } = mount({
      kind: "concept_lab",
      title: "欧姆定律",
      definition: {
        concept: "ohm",
        vars: [
          { key: "U", label: "U", unit: "V", min: 0, max: 36, step: 0.5 },
          { key: "R", label: "R", unit: "kΩ", min: 0.1, max: 10 },
        ],
      },
      state: { values: { U: 12, R: 0.1 } },
    });
    expect(body.querySelector(".pil-formula")?.textContent).toBe(
      "I = U / R = 12 V ÷ 100 Ω = 120 mA",
    );
    expect(body.querySelector("svg.pil-svg path.pil-current")).not.toBeNull();
    expect(body.querySelector("svg.pil-svg path.pil-curve")).not.toBeNull();
    expect([...body.querySelectorAll(".pil-control-value")].map((n) => n.textContent)).toEqual([
      "12 V",
      "100 Ω",
    ]);
    const slider = body.querySelector<HTMLInputElement>('input[aria-label="U"]')!;
    slider.value = "24";
    slider.dispatchEvent(new Event("input"));
    expect(queued.at(-1)).toEqual(["visual", { state: { values: { U: 24 } } }]);
    expect(body.querySelector(".pil-formula")?.textContent).toContain("= 240 mA");
    button("问碧琪").click();
    await Promise.resolve();
    await Promise.resolve();
    expect((sent[0] as [string, { message: string }])[1].message).toContain(
      "实验：欧姆定律（ohm）",
    );
    expect(said).toContainEqual(["已把当前状态交给碧琪"]);
  });

  it("concept_lab: option headings name the groups without activating their first buttons", () => {
    const { view, body, button, queued } = mountOptions(12);
    const headings = body.querySelectorAll<HTMLElement>(".pil-control-head");
    expect([...headings].map((h) => h.textContent)).toEqual(["电压", "电阻"]);
    for (const heading of headings) {
      heading.click();
    }
    expect(queued).toEqual([]);
    expect(view.data.visual.state.values).toEqual({ U: 12, R: 20 });
    expect(button("6 V").labels).toHaveLength(0);
    expect(button("10 Ω").labels).toHaveLength(0);
    const groups = body.querySelectorAll('[role="radiogroup"]');
    expect([...groups].map((g) => g.getAttribute("aria-label"))).toEqual(["电压", "电阻"]);
  });

  it("concept_lab: arrow keys move one tab stop and change the value exactly once", () => {
    const { body, button, queued } = mountOptions(12);
    const voltage = [button("6 V"), button("12 V"), button("18 V")];
    const resistance = [button("10 Ω"), button("20 Ω")];
    expect(voltage.map((b) => b.tabIndex)).toEqual([-1, 0, -1]);
    voltage[1].focus();
    for (const [key, value] of [
      ["ArrowRight", 18],
      ["ArrowDown", 6],
      ["ArrowLeft", 18],
      ["ArrowUp", 12],
    ] as const) {
      const before = queued.length;
      expect(press(key)).toBe(true);
      const selected = button(`${value} V`);
      expect(document.activeElement).toBe(selected);
      expect(voltage.filter((b) => b.tabIndex === 0)).toEqual([selected]);
      expect(voltage.filter((b) => b.getAttribute("aria-checked") === "true")).toEqual([selected]);
      expect(body.querySelector(".pil-formula")?.textContent).toContain(`${value} V`);
      expect(queued.slice(before)).toEqual([["visual", { state: { values: { U: value } } }]]);
    }
    expect(resistance.map((b) => b.tabIndex)).toEqual([-1, 0]);
  });

  it("concept_lab: redraws from the current values after the host replaces the record", () => {
    const { view, body, button, queued } = mountOptions(12);
    const original = view.data.visual;
    view.data.visual = structuredClone(original);
    button("12 V").focus();
    expect(press("ArrowRight")).toBe(true);
    expect(body.querySelector(".pil-formula")?.textContent).toContain("18 V ÷ 20 Ω = 900 mA");
    expect(original.state.values).toEqual({ U: 12, R: 20 });

    const previous = view.data.visual;
    view.data.visual = structuredClone(previous);
    button("10 Ω").click();
    expect(body.querySelector(".pil-formula")?.textContent).toContain("18 V ÷ 10 Ω = 1.8 A");
    expect(view.data.visual.state.values).toEqual({ U: 18, R: 10 });
    expect(previous.state.values).toEqual({ U: 18, R: 20 });
    expect(queued).toEqual([
      ["visual", { state: { values: { U: 18 } } }],
      ["visual", { state: { values: { R: 10 } } }],
    ]);
  });

  it("concept_lab: unmatched options stay reachable without stealing shortcuts", () => {
    const { body, button, queued } = mountOptions(9);
    const first = button("6 V");
    first.focus();
    for (const init of [
      { altKey: true },
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
      { isComposing: true },
    ]) {
      expect(press("ArrowRight", init)).toBe(false);
    }
    expect(press("Tab")).toBe(false);
    first.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
    press("ArrowRight");
    expect(document.activeElement).toBe(first);
    expect(queued).toEqual([]);
    const group = body.querySelector('[role="radiogroup"][aria-label="电压"]')!;
    expect(group.querySelector('[aria-checked="true"]')).toBeNull();
    expect([first.tabIndex, button("12 V").tabIndex, button("18 V").tabIndex]).toEqual([0, -1, -1]);
  });

  it("concept_lab: rejects an invalid IPv4 and keeps the old value; unknown concepts say so", () => {
    const { body, said, queued } = mount({
      kind: "concept_lab",
      title: "子网",
      definition: {
        concept: "subnet",
        vars: [
          { key: "ip", label: "IP", type: "text", min: 0, max: 0 },
          { key: "prefix", label: "前缀", min: 0, max: 32, step: 1 },
        ],
      },
      state: { values: { ip: "192.168.10.34", prefix: 26 } },
    });
    expect(body.querySelectorAll("rect.pil-bit-net")).toHaveLength(26 * 3);
    const ip = body.querySelector<HTMLInputElement>("input.pil-text")!;
    ip.value = "999.1.1.1";
    ip.dispatchEvent(new Event("change"));
    expect(said).toContainEqual(["请输入有效的 IPv4 地址，例如 192.168.10.34", true]);
    expect(ip.value).toBe("192.168.10.34");
    expect(queued).toEqual([]);
    const other = mount({
      kind: "concept_lab",
      title: "x",
      definition: { concept: "nope", vars: [] },
      state: { values: {} },
    });
    expect(other.body.textContent).toBe("这个实验需要更新碧琪后才能显示");
  });

  it("logic_lab: toggles inputs, lights the lamp and switches table / K-map / gates", () => {
    const tree = {
      op: "or",
      args: [
        {
          op: "and",
          args: [
            { op: "var", name: "A" },
            { op: "var", name: "B" },
          ],
        },
        {
          op: "and",
          args: [
            { op: "not", args: [{ op: "var", name: "A" }] },
            { op: "var", name: "C" },
          ],
        },
      ],
    };
    const { body, queued, button } = mount({
      kind: "logic_lab",
      title: "逻辑",
      definition: {
        variables: ["A", "B", "C"],
        expression: "AB + A'C",
        sop: [
          [{ v: "A" }, { v: "B" }],
          [{ v: "A", neg: true }, { v: "C" }],
        ],
        outputs: [0, 1, 0, 1, 0, 0, 1, 1],
        tree,
      },
      state: { inputs: { A: 0, B: 0, C: 0 }, view: "table" },
    });
    const lamp = body.querySelector<HTMLElement>(".pil-lamp")!;
    expect(lamp.dataset.on).toBe("false");
    expect(body.querySelector(".pil-row-current td")?.textContent).toBe("0");
    body.querySelector<HTMLButtonElement>('button[data-var="C"]')!.click();
    expect(queued.at(-1)).toEqual(["visual", { state: { inputs: { C: 1 } } }]);
    expect(lamp.dataset.on).toBe("true");
    expect(body.querySelector(".pil-hint")?.textContent).toContain("第 1 号最小项 m1，输出 Y=1");
    expect([...body.querySelectorAll(".pil-readout b")].map((n) => n.textContent)).toContain(
      "Σm(1, 3, 6, 7)",
    );
    button("卡诺图").click();
    expect(body.querySelector("table.pil-kmap .pil-cell-current")).not.toBeNull();
    button("逻辑图").click();
    expect(body.querySelectorAll("svg rect.pil-gate")).toHaveLength(4);
    expect(body.querySelector("svg")?.textContent).toContain("Y=1");

    // The pointer-selected view is now the group's sole Tab stop.
    const tabs = [button("真值表"), button("卡诺图"), button("逻辑图")];
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, -1, 0]);
    tabs[2].focus();
    const before = queued.length;
    expect(press("ArrowRight")).toBe(true);
    expect(document.activeElement).toBe(tabs[0]);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
    expect(tabs[0].getAttribute("aria-checked")).toBe("true");
    expect(queued.slice(before)).toEqual([["visual", { state: { view: "table" } }]]);
    expect(body.querySelector(".pil-row-current")).not.toBeNull();
  });

  it("logic_lab: keeps the current inputs and view after the host replaces the record", () => {
    const { view, body, button, queued } = mount({
      kind: "logic_lab",
      title: "逻辑",
      definition: {
        variables: ["A", "B"],
        expression: "A",
        sop: [[{ v: "A" }]],
        outputs: [0, 0, 1, 1],
        tree: { op: "var", name: "A" },
      },
      state: { inputs: { A: 0, B: 0 }, view: "table" },
    });
    const original = view.data.visual;
    view.data.visual = structuredClone(original);
    button("真值表").focus();
    expect(press("ArrowRight")).toBe(true);
    expect(view.data.visual.state.view).toBe("kmap");
    expect(body.querySelector("table.pil-kmap")).not.toBeNull();

    const previous = view.data.visual;
    view.data.visual = structuredClone(previous);
    body.querySelector<HTMLButtonElement>('button[data-var="A"]')!.click();
    expect(view.data.visual.state).toEqual({ inputs: { A: 1, B: 0 }, view: "kmap" });
    expect(body.querySelector<HTMLElement>(".pil-lamp")?.dataset.on).toBe("true");
    expect(original.state.view).toBe("table");
    expect(previous.state.inputs).toEqual({ A: 0, B: 0 });
    expect(queued).toEqual([
      ["visual", { state: { view: "kmap" } }],
      ["visual", { state: { inputs: { A: 1 } } }],
    ]);
  });

  it("timing_lab: flips an input cell, moves the cursor and follows the JK equation", () => {
    const { body, queued, button } = mount({
      kind: "timing_lab",
      title: "JK",
      definition: {
        device: "jk",
        name: "JK 触发器",
        edge: "falling",
        inputNames: ["J", "K"],
        clocks: 4,
      },
      state: { q0: 0, inputs: { J: [1, 0, 1, 0], K: [0, 0, 1, 1] }, cursor: 0 },
    });
    expect(body.querySelector(".pil-formula")?.textContent).toBe(
      "JK 触发器特性方程：Qⁿ⁺¹ = J·Q̄ⁿ + K̄·Qⁿ，下降沿触发",
    );
    expect([...body.querySelectorAll(".pil-readout b")].map((n) => n.textContent)).toEqual([
      "J=1、K=0，Qⁿ=0",
      "1",
    ]);
    body.querySelectorAll(".pil-hit")[2]!.dispatchEvent(new MouseEvent("click"));
    expect(queued.at(-1)).toEqual([
      "visual",
      { state: { inputs: { J: [1, 0, 0, 0] }, cursor: 2 } },
    ]);
    expect([...body.querySelectorAll(".pil-readout b")].map((n) => n.textContent)).toEqual([
      "J=0、K=1，Qⁿ=1",
      "0",
    ]);
    button("初态 Q = 0（点击切换）").click();
    expect(queued.at(-1)).toEqual(["visual", { state: { q0: 1 } }]);
  });

  it("timing_lab: retains keyboard focus on the edited .pil-hit cell across redraws and ignores key repeat", () => {
    const { body, queued, button } = mount({
      kind: "timing_lab",
      title: "JK",
      definition: {
        device: "jk",
        name: "JK 触发器",
        edge: "falling",
        inputNames: ["J", "K"],
        clocks: 4,
      },
      state: { q0: 0, inputs: { J: [0, 0, 0, 0], K: [0, 0, 0, 0] }, cursor: 0 },
    });
    const hits = () => [...body.querySelectorAll<SVGElement>(".pil-hit")];
    // K is the second input row (4 clocks for J, then 4 clocks for K => K2 is index 5).
    const k2Index = 5;
    const oldK2 = hits()[k2Index];
    expect(oldK2.getAttribute("aria-label")).toBe("K 第 2 个周期 = 0，点击切换");
    oldK2.focus();
    expect(document.activeElement).toBe(oldK2);

    const enter = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
    oldK2.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(oldK2.isConnected).toBe(false);
    const updatedK2 = hits()[k2Index];
    expect(updatedK2.getAttribute("aria-label")).toBe("K 第 2 个周期 = 1，点击切换");
    expect(document.activeElement).toBe(updatedK2);

    // Held repeat key must preventDefault without toggling K2 back.
    const queuedBeforeRepeat = queued.length;
    const repeat = new KeyboardEvent("keydown", { key: "Enter", repeat: true, cancelable: true });
    updatedK2.dispatchEvent(repeat);
    expect(repeat.defaultPrevented).toBe(true);
    expect(queued.length).toBe(queuedBeforeRepeat);
    expect(hits()[k2Index].getAttribute("aria-label")).toBe("K 第 2 个周期 = 1，点击切换");

    // Space also toggles and keeps focus on the active cell.
    const k3Index = 6;
    const oldK3 = hits()[k3Index];
    oldK3.focus();
    const space = new KeyboardEvent("keydown", { key: " ", cancelable: true });
    oldK3.dispatchEvent(space);
    expect(space.defaultPrevented).toBe(true);
    expect(hits()[k3Index].getAttribute("aria-label")).toBe("K 第 3 个周期 = 1，点击切换");
    expect(document.activeElement).toBe(hits()[k3Index]);

    // A redraw triggered from another control must not reclaim focus into the SVG.
    const initBtn = button("初态 Q = 0（点击切换）");
    initBtn.focus();
    initBtn.click();
    expect(document.activeElement).toBe(initBtn);
  });

  it("sequence_lab: steps, fills seeds and auto-plays until the end, stopped by cleanup", () => {
    vi.useFakeTimers();
    const { view, body, button } = mount({
      kind: "sequence_lab",
      title: "三次握手",
      definition: {
        actors: ["客户端", "服务器"],
        seeds: { x: 100 },
        why: "三次才能确认双方收发都正常。",
        messages: [
          { from: 0, to: 1, label: "SYN seq={x}" },
          { from: 1, to: 0, label: "ACK ack={x+1}", detail: "服务器确认" },
        ],
      },
      state: { step: 0, seeds: { x: 100 } },
    });
    expect(body.querySelector(".pil-detail")?.textContent).toBe(
      "点“下一步”或“自动播放”，一条一条看报文怎么走。",
    );
    expect(button("上一步").disabled).toBe(true);
    button("下一步").click();
    expect(body.querySelector(".pil-detail strong")?.textContent).toBe(
      "第 1 步：客户端 → 服务器  SYN seq=100",
    );
    button("自动播放").click();
    vi.advanceTimersByTime(1300);
    expect(body.querySelector(".pil-detail")?.textContent).toContain("ACK ack=101");
    expect(body.querySelector(".pil-keypoint")?.textContent).toBe("三次才能确认双方收发都正常。");
    vi.advanceTimersByTime(1300);
    expect(button("重新播放")).toBeDefined();
    button("重新播放").click();
    expect(body.querySelector(".pil-tick")?.textContent).toBe("0 / 2");
    api.cleanup(view);
    vi.advanceTimersByTime(5000);
    expect(body.querySelector(".pil-tick")?.textContent).toBe("0 / 2");
    expect(view.stopTimer).toBeNull();
  });
});
