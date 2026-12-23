// Interactive device-lab and illustrated-guide rendering. Ported from the
// legacy browser IIFE; DOM, timers and host calls are injected via deps so
// this module has no load-time side effects and no globals.

import {
  DEVICES,
  deviceContext,
  deviceResult,
  saveDeviceState,
  zenerResult,
  type DeviceName,
  type DeviceRecord,
  type DeviceAnalysisResult,
  type DeviceLabState,
  type CounterHistoryPoint,
  type Counter161Analysis,
} from "./devices-engine.ts";

export type VisualRecord = DeviceRecord & { id: string };

export interface DeviceViewData {
  visual: VisualRecord;
}

export interface DeviceView {
  data: DeviceViewData;
  body: HTMLElement;
  element: Element;
  draw: () => void;
  disposed: boolean;
  visible: boolean;
  expanded: boolean;
  generation: number;
  ref: { sessionKey: string };
  deviceCleanups?: Array<() => void>;
  enqueue: (key: string, patch: unknown) => void;
  say: (message: string, isError?: boolean) => void;
  flush: () => Promise<boolean>;
}

export interface DeviceHost {
  button: (text: string, onClick: () => void | Promise<void>, cls?: string) => HTMLButtonElement;
  preserve: (element: Element, fn: () => void) => void;
  uid: () => string;
  call: (method: string, params: unknown) => Promise<unknown>;
}

export interface MemoryPointer {
  target: string;
  index: number;
  null?: boolean;
  uninitialized?: boolean;
  dangling?: boolean;
  onePast?: boolean;
}

export interface MemoryCell {
  id: string;
  name: string;
  type: string;
  alive?: boolean;
  values: Array<string | number>;
  pointer?: MemoryPointer;
}

export interface ResizeObserverLike {
  observe: (target: Element) => void;
  disconnect: () => void;
}

export interface DevicesDeps {
  document: Document;
  requestAnimationFrame: (callback: () => void) => number;
  cancelAnimationFrame: (handle: number) => void;
  createResizeObserver: (callback: () => void) => ResizeObserverLike | null;
}

export interface DevicesApi {
  render: (view: DeviceView, h: DeviceHost) => void;
  renderMemory: (body: HTMLElement, memory: MemoryCell[], h: DeviceHost, view?: DeviceView) => void;
  applyPatch: (
    record: DeviceRecord,
    patch: { events?: unknown[] } & Record<string, unknown>,
  ) => DeviceRecord["state"];
  cleanup: (view: DeviceView) => void;
}

export function createDevices(deps: DevicesDeps): DevicesApi {
  const { document: doc } = deps;

  const E = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: unknown,
  ): HTMLElementTagNameMap[K] => {
    const n = doc.createElement(tag);
    if (cls) {
      n.className = cls;
    }
    if (text !== undefined) {
      n.textContent = String(text);
    }
    return n;
  };

  const S = (
    tag: string,
    attrs: Record<string, string | number> = {},
    text?: unknown,
  ): SVGElement => {
    const n = doc.createElementNS("http://www.w3.org/2000/svg", tag) as unknown as SVGElement;
    for (const [k, v] of Object.entries(attrs)) {
      n.setAttribute(k, String(v));
    }
    if (text !== undefined) {
      n.textContent = String(text);
    }
    return n;
  };

  const label = (svgEl: SVGElement, x: number, y: number, text: unknown, cls = ""): void => {
    svgEl.append(S("text", { x, y, class: cls }, text));
  };

  const line = (
    svgEl: SVGElement,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    cls = "",
  ): void => {
    svgEl.append(S("line", { x1, y1, x2, y2, class: cls }));
  };

  const f = (v: number, unit = ""): string =>
    !Number.isFinite(v) ? "—" : `${Number(v.toPrecision(4))}${unit ? " " + unit : ""}`;

  const svg = (title: string, height = 210): SVGElement => {
    const n = S("svg", {
      viewBox: `0 0 480 ${height}`,
      role: "img",
      "aria-label": title,
      class: "pld-svg",
    });
    n.append(S("title", {}, title));
    return n;
  };

  const table = (headers: unknown[], rows: unknown[][]): HTMLDivElement => {
    const wrap = E("div", "pld-table-wrap");
    const t = E("table", "pld-table");
    const head = E("thead");
    const tr = E("tr");
    headers.forEach((v) => tr.append(E("th", "", v)));
    head.append(tr);
    t.append(head);
    const body = E("tbody");
    rows.forEach((row) => {
      const r = E("tr");
      row.forEach((v) => r.append(E("td", "", v)));
      body.append(r);
    });
    t.append(body);
    wrap.append(t);
    return wrap;
  };

  const badge = (name: string, value: unknown, active = false): HTMLSpanElement => {
    const n = E("span", "pld-badge", `${name} ${String(value)}`);
    n.dataset.active = String(active);
    return n;
  };

  const stat = (name: string, value: unknown): HTMLDivElement => {
    const n = E("div", "pld-stat");
    n.append(E("span", "", name), E("strong", "", value));
    return n;
  };

  const hint = (text: unknown): HTMLParagraphElement => E("p", "pld-hint", text);

  function zenerDiagram(
    values: Record<string, number>,
    result: DeviceAnalysisResult & { Iz: number },
  ): SVGElement {
    const n = svg("稳压管并联稳压电路，限流电阻与负载、稳压管支路");
    line(n, 40, 40, 130, 40);
    n.append(S("rect", { x: 130, y: 28, width: 90, height: 24, rx: 3 }));
    line(n, 220, 40, 410, 40);
    line(n, 410, 40, 410, 82);
    n.append(S("rect", { x: 398, y: 82, width: 24, height: 55, rx: 3 }));
    line(n, 410, 137, 410, 175);
    line(n, 40, 175, 410, 175);
    line(n, 40, 40, 40, 75);
    n.append(S("circle", { cx: 40, cy: 106, r: 30 }));
    line(n, 40, 136, 40, 175);
    label(n, 31, 101, "+");
    label(n, 31, 125, "−");
    label(n, 61, 112, f(values.Vin, "V"));
    line(n, 300, 40, 300, 86);
    line(n, 300, 128, 300, 175);
    n.append(
      S("path", {
        d: "M283 128 L300 91 L317 128 Z M280 86 L286 91 L314 91 L320 96",
        class: result.Iz > 0 ? "pld-active" : "",
      }),
    );
    label(n, 143, 22, "R " + f(values.R, "Ω"));
    label(n, 330, 118, "DZ");
    label(n, 338, 148, f(values.Vz, "V"));
    label(n, 376, 73, "RL");
    label(n, 340, 196, f(values.RL, "Ω"));
    label(n, 230, 27, "IR →");
    label(n, 245, 162, "IZ ↓");
    label(n, 419, 162, "IL ↓");
    n.append(S("circle", { cx: 300, cy: 40, r: 4, class: "pld-node" }));
    return n;
  }

  function chipDiagram(
    device: DeviceName,
    p: Record<string, number>,
    r: DeviceAnalysisResult,
  ): SVGElement {
    const n = svg(
      device === "decoder138"
        ? "74LS138 输入与八路低有效输出"
        : device === "mux151"
          ? "74LS151 选择路径与互补输出"
          : "74LS161 时钟、控制输入和四位输出",
    );
    n.append(S("rect", { x: 147, y: 24, width: 190, height: 170, rx: 12 }));
    label(
      n,
      174,
      51,
      device === "decoder138" ? "74LS138" : device === "mux151" ? "74LS151" : "74LS161",
      "pld-chip-title",
    );
    const names =
      device === "counter161"
        ? ["CP", "/CLR", "/LOAD", "ENP · ENT"]
        : ["C", "B", "A", device === "decoder138" ? "G1 · /G2" : "/G"];
    names.forEach((name, i) => {
      const y = 78 + i * 31;
      line(n, 76, y, 147, y);
      label(n, 9, y + 5, name);
    });
    if (device === "decoder138") {
      const decoded = r as { selected: number | null; outputs: number[] };
      for (let i = 0; i < 8; i++) {
        const y = 66 + i * 16;
        line(n, 341, y, 393, y, decoded.selected === i ? "pld-active" : "");
        n.append(S("circle", { cx: 341, cy: y, r: 4 }));
        label(
          n,
          399,
          y + 5,
          `/Y${i} ${decoded.outputs[i]}`,
          decoded.selected === i ? "pld-active-text" : "",
        );
      }
    } else if (device === "mux151") {
      const muxed = r as { enabled: boolean; selected: number | null; Y: number; W: number };
      label(n, 163, 94, muxed.enabled ? `CBA=${p.C}${p.B}${p.A}` : "禁止输出");
      label(n, 163, 128, muxed.enabled ? `D${muxed.selected} → Y` : "Y=0, W=1");
      line(n, 337, 91, 397, 91, muxed.Y ? "pld-active" : "");
      line(n, 337, 145, 397, 145, muxed.W ? "pld-active" : "");
      label(n, 403, 96, `Y ${muxed.Y}`);
      label(n, 403, 150, `W ${muxed.W}`);
    } else {
      const counted = r as { binary: string; RCO: number };
      label(n, 169, 102, `DCBA=${p.DATA.toString(2).padStart(4, "0")}`);
      label(n, 174, 143, `Q=${counted.binary}`, "pld-chip-title");
      line(n, 337, 100, 405, 100, counted.RCO ? "pld-active" : "");
      label(n, 357, 90, `RCO ${counted.RCO}`);
    }
    return n;
  }

  function sweep(values: Record<string, number>): SVGElement {
    const n = svg("输入电压变化时的稳压输出曲线", 185);
    const sx = (x: number): number => 45 + (x / 36) * 405;
    const sy = (y: number): number => 148 - (y / 36) * 124;
    for (const x of [0, 12, 24, 36]) {
      line(n, sx(x), 20, sx(x), 148, "pld-grid");
      label(n, sx(x) - 5, 170, x);
    }
    for (const y of [0, 12, 24, 36]) {
      line(n, 45, sy(y), 450, sy(y), "pld-grid");
      label(n, 8, sy(y) + 4, y);
    }
    let d = "";
    for (let i = 0; i <= 100; i++) {
      const x = i * 0.36;
      const y = zenerResult({ ...values, Vin: x }).Vo;
      d += `${i ? " L" : "M"}${sx(x)} ${sy(y)}`;
    }
    n.append(S("path", { d, class: "pld-curve" }));
    n.append(
      S("circle", { cx: sx(values.Vin), cy: sy(zenerResult(values).Vo), r: 5, class: "pld-node" }),
    );
    label(n, 355, 184, "输入 Vin / V");
    label(n, 10, 15, "Vo / V");
    return n;
  }

  function counterWave(history: CounterHistoryPoint[]): SVGElement {
    const n = svg("74LS161 控制信号与四位计数时序", 238);
    const points = history.slice(-16);
    const signals: Array<[string, (v: CounterHistoryPoint) => number]> = [
      ["CP", (v) => v.values.CLK],
      ["/CLR", (v) => v.values.CLR_n],
      ["/LOAD", (v) => v.values.LOAD_n],
      ["QA", (v) => v.q & 1],
      ["QB", (v) => (v.q >> 1) & 1],
      ["QC", (v) => (v.q >> 2) & 1],
      ["QD", (v) => (v.q >> 3) & 1],
      ["RCO", (v) => Number(v.values.ENT === 1 && v.q === 15)],
    ];
    signals.forEach(([name, read], row) => {
      const y = 22 + row * 27;
      const dx = 380 / Math.max(1, points.length);
      label(n, 2, y + 4, name);
      line(n, 68, y + 7, 460, y + 7, "pld-grid");
      let d = "";
      points.forEach((p, i) => {
        const x = 70 + i * dx;
        const py = y + 7 - read(p) * 15;
        d += i
          ? ` L${x} ${y + 7 - read(points[i - 1] as CounterHistoryPoint) * 15} L${x} ${py}`
          : `M${x} ${py}`;
        d += ` L${x + dx} ${py}`;
      });
      n.append(S("path", { d, class: "pld-wave" }));
    });
    return n;
  }

  function renderDevice(view: DeviceView, h: DeviceHost): void {
    const record = view.data.visual as VisualRecord & { kind: "device_lab" };
    const d = record.definition;
    const spec = DEVICES[d.device];
    const root = E("div", "pld-root");
    view.body.append(root);
    const summary = E("div", "pld-summary");
    const layout = E("div", "pld-layout");
    const figure = E("div", "pld-figure");
    const controls = E("div", "pld-controls");
    const resultArea = E("div", "pld-results");
    root.append(summary, layout, resultArea);
    layout.append(figure, controls);

    const update = (patch: Record<string, unknown>): void => {
      try {
        const visual = view.data.visual;
        visual.state = saveDeviceState(visual, patch) as typeof visual.state;
        view.enqueue("visual", { state: patch });
        h.preserve(view.element, () => view.draw());
      } catch (error) {
        view.say(error instanceof Error ? error.message : String(error), true);
      }
    };
    const event = (type: "inputs" | "tick" | "reset", values?: Record<string, number>): void =>
      update({ events: [{ id: h.uid(), type, ...(values ? { values } : {}) }] });
    const setValue = (key: string, value: number): void =>
      d.device === "counter161"
        ? event("inputs", { [key]: value })
        : update({ values: { [key]: value } });

    interface Widget {
      field: (typeof spec.fields)[number];
      toggle?: HTMLButtonElement;
      number?: HTMLInputElement;
      slider?: HTMLInputElement;
    }
    const widgets: Widget[] = [];
    for (const field of spec.fields) {
      const row = E("label", "pld-control");
      const title = E("span", "", field.label);
      row.append(title);
      if (field.max === 1) {
        const toggle = h.button(
          "",
          () =>
            setValue(
              field.key,
              1 - (view.data.visual.state as { values: Record<string, number> }).values[field.key]!,
            ),
          "pld-bit",
        );
        toggle.setAttribute("aria-label", field.label);
        row.append(toggle);
        widgets.push({ field, toggle });
      } else {
        const pair = E("div", "pld-number");
        const number = E("input");
        const unit = E("span", "", field.unit);
        const slider = E("input", "pld-range");
        for (const input of [number, slider]) {
          input.type = input === number ? "number" : "range";
          input.min = String(field.min);
          input.max = String(field.max);
          input.step = String(field.step);
          input.value = String(
            (view.data.visual.state as { values: Record<string, number> }).values[field.key],
          );
          input.setAttribute("aria-label", field.label + (input === number ? "数值" : "滑杆"));
        }
        slider.addEventListener("input", () => setValue(field.key, Number(slider.value)));
        number.addEventListener("change", () => {
          const value = Number(number.value);
          if (
            number.value !== "" &&
            Number.isFinite(value) &&
            value >= field.min &&
            value <= field.max
          ) {
            setValue(field.key, value);
          } else {
            view.say(`${field.label}需要在 ${field.min}–${field.max} 之间`, true);
            number.value = String(
              (view.data.visual.state as { values: Record<string, number> }).values[field.key],
            );
          }
        });
        pair.append(number, unit);
        row.append(pair, slider);
        widgets.push({ field, number, slider });
      }
      controls.append(row);
    }

    const actions = E("div", "pinkie-il-actions");
    root.append(actions);
    if (d.exampleFields.length) {
      root.append(
        hint(
          "未指定的可调示例参数：" +
            d.exampleFields
              .map((key) => spec.fields.find((fld) => fld.key === key)?.label)
              .join("、") +
            "。请按题目或器件资料修改。",
        ),
      );
    }
    if (d.device === "counter161") {
      actions.append(
        h.button("一个 CP 脉冲", () => event("tick"), "pinkie-il-primary"),
        h.button("复位实验", () => event("reset")),
      );
      const back = h.button("上一步观察", () =>
        update({ cursor: Math.max(0, (view.data.visual.state as { cursor: number }).cursor - 1) }),
      );
      const next = h.button("下一步观察", () =>
        update({
          cursor: Math.min(
            (view.data.visual.state as { history: unknown[] }).history.length - 1,
            (view.data.visual.state as { cursor: number }).cursor + 1,
          ),
        }),
      );
      actions.append(
        back,
        next,
        h.button("回到当前", () =>
          update({ cursor: (view.data.visual.state as { history: unknown[] }).history.length - 1 }),
        ),
      );
      root.append(
        hint(
          "CP 脉冲会产生低→高→低；/CLR 随时清零，/LOAD 只在上升沿装数。观察历史不会改变当前芯片状态。",
        ),
      );
    } else {
      actions.append(h.button("恢复题目初值", () => update({ values: d.values })));
    }
    const details = E("details", "pld-details");
    const caption = E("summary", "", d.device === "zener" ? "公式与适用条件" : "完整真值表与规则");
    details.append(caption);
    root.append(details);

    view.draw = () => {
      if (view.disposed) {
        return;
      }
      const state = view.data.visual.state as { values: Record<string, number>; q: number };
      const p = state.values;
      const current = deviceResult(d.device, p, state.q, d.minterms);
      widgets.forEach((w) => {
        const value = p[w.field.key];
        if (w.toggle) {
          w.toggle.textContent = String(value);
          w.toggle.setAttribute("aria-pressed", String(value === 1));
        } else if (w.number && w.slider) {
          if (doc.activeElement !== w.number) {
            w.number.value = String(value);
          }
          w.slider.value = String(value);
        }
      });
      summary.replaceChildren(
        E("span", "pld-eyebrow", d.device === "zener" ? "电路实验" : "数字逻辑"),
        E("strong", "", spec.title),
      );
      figure.replaceChildren();
      resultArea.replaceChildren();
      details.querySelectorAll(":scope > :not(summary)").forEach((n) => n.remove());

      if (d.device === "zener") {
        const zener = current as ReturnType<typeof zenerResult>;
        summary.append(badge("状态", zener.region, zener.regulated));
        figure.append(zenerDiagram(p, zener), sweep(p));
        const stats = E("div", "pld-stats");
        stats.append(
          stat("输出 Vo", f(zener.Vo, "V")),
          stat("限流 IR", f(zener.IR * 1000, "mA")),
          stat("负载 IL", f(zener.IL * 1000, "mA")),
          stat("稳压 IZ", f(zener.Iz * 1000, "mA")),
          stat("管耗 PZ", f(zener.Pz, "W")),
          stat("电阻耗散", f(zener.PR, "W")),
        );
        resultArea.append(stats);
        zener.warnings.forEach((w) => resultArea.append(E("p", "pld-warning", w)));
        details.append(
          hint(
            "IR=(Vin−Vo)/R，IL=Vo/RL，IZ=IR−IL，PZ=Vo·IZ。未击穿时 Vo=Vin·RL/(R+RL)。这是理想钳位模型，临界电流和功率会单独检查，不把理想电压平台当作真实器件保证。",
          ),
        );
        if (zener.Rmax > 0) {
          details.append(
            hint(
              `当前输入与负载下，按最小电流和稳压管功率推算的限流电阻范围约 ${f(Math.max(0, zener.Rmin))}–${f(zener.Rmax)} Ω；仍须检查电阻功率。`,
            ),
          );
        }
      } else if (d.device === "counter161") {
        const labState = view.data.visual.state as DeviceLabState;
        const point = labState.history[labState.cursor] as CounterHistoryPoint;
        const shownP = point.values;
        const shown = deviceResult(d.device, shownP, point.q);
        const counted = current as { q: number; RCO: number };
        summary.append(badge("计数", counted.q), badge("RCO", counted.RCO, counted.RCO === 1));
        figure.append(chipDiagram(d.device, shownP, shown));
        resultArea.append(
          E(
            "strong",
            "pld-step",
            `观察 ${labState.cursor + 1}/${labState.history.length}：${point.reason}`,
          ),
          hint(
            `此步 Q=${point.q}（${(shown as { binary: string }).binary}），RCO=${(shown as { RCO: number }).RCO}。当前实际 Q=${labState.q}。`,
          ),
        );
        resultArea.append(counterWave(labState.history));
        const history = labState.history.slice(-12);
        details.append(
          table(
            ["事件", "CP", "/CLR", "/LOAD", "Q", "RCO"],
            history.map((v, i) => [
              labState.history.length - history.length + i + 1,
              v.values.CLK,
              v.values.CLR_n,
              v.values.LOAD_n,
              v.q,
              (deviceResult(d.device, v.values, v.q) as Counter161Analysis).RCO,
            ]),
          ),
        );
        details.append(
          hint(
            "优先级：/CLR=0 异步清零 > 上升沿 /LOAD=0 装数 > ENP=ENT=1 加1 > 保持。RCO=ENT·QA·QB·QC·QD，与 ENP 无关；改变 /LOAD 或 DATA 本身不会装数。",
          ),
        );
      } else if (d.device === "decoder138") {
        const decoded = current as {
          enabled: boolean;
          selected: number | null;
          outputs: number[];
          F: number;
        };
        summary.append(
          badge("选通", decoded.enabled ? "/Y" + decoded.selected : "禁止", decoded.enabled),
        );
        figure.append(chipDiagram(d.device, p, current));
        const bits = E("div", "pld-outputs");
        decoded.outputs.forEach((value, i) => bits.append(badge("/Y" + i, value, value === 0)));
        resultArea.append(
          bits,
          hint("输出低有效：高亮标记的是 0。G1=1 且 /G2A=/G2B=0 时才选通，其余情况所有输出为 1。"),
        );
        if (d.minterms.length) {
          resultArea.append(stat(`F=Σm(${d.minterms.join(",")})`, decoded.F));
        }
        details.append(
          table(
            ["C", "B", "A", ...Array.from({ length: 8 }, (_, i) => "/Y" + i)],
            Array.from({ length: 8 }, (_, i) => [
              i >> 2,
              (i >> 1) & 1,
              i & 1,
              ...Array.from({ length: 8 }, (_j, j) => Number(i !== j)),
            ]),
          ),
          hint("此表为使能状态；禁用时八个输出全为 1。"),
        );
      } else {
        const muxed = current as {
          enabled: boolean;
          selected: number | null;
          Y: number;
          W: number;
        };
        summary.append(
          badge("通道", muxed.enabled ? "D" + muxed.selected : "禁止"),
          badge("Y", muxed.Y, muxed.Y === 1),
          badge("W", muxed.W, muxed.W === 1),
        );
        figure.append(chipDiagram(d.device, p, current));
        resultArea.append(
          hint(
            muxed.enabled
              ? `CBA=${p.C}${p.B}${p.A}，选择 D${muxed.selected}=${p[`D${muxed.selected}`]}。Y 与输入同相，W 反相。`
              : "/G=1 禁用，Y=0、W=1。",
          ),
        );
        details.append(
          table(
            ["/G", "CBA", "选择", "Y", "W"],
            [
              ...Array.from({ length: 8 }, (_, i) => [
                0,
                i.toString(2).padStart(3, "0"),
                "D" + i,
                p[`D${i}`],
                1 - (p[`D${i}`] as number),
              ]),
              [1, "任意", "禁止", 0, 1],
            ],
          ),
        );
      }
    };

    const explain = h.button("解释我现在这一步", async () => {
      if (explain.disabled) {
        return;
      }
      explain.disabled = true;
      try {
        if (!(await view.flush())) {
          return;
        }
        await h.call("chat.send", {
          sessionKey: view.ref.sessionKey,
          idempotencyKey: h.uid(),
          message: `请解释我现在这一步，沿用这张实验图，不要新建相同的组件。\nactivity_id: ${record.id}\n${JSON.stringify(deviceContext(record))}\n说明当前输入、结果和适用条件，操作过不代表已经掌握。`,
        });
        view.say("已把当前实验状态交给碧琪");
      } catch (error) {
        view.say(
          error instanceof Error ? error.message || "暂时无法发送问题" : "暂时无法发送问题",
          true,
        );
      } finally {
        explain.disabled = false;
      }
    });
    actions.append(explain);
    view.draw();
  }

  function showImage(
    image: { url: string; alt: string; caption: string },
    h: DeviceHost,
    opener: HTMLButtonElement,
  ): void {
    const restoreFocus = opener.matches(":focus");
    const dialog = E("dialog", "pld-lightbox");
    const close = h.button("关闭", () => dialog.close());
    const img = E("img");
    img.src = image.url;
    img.alt = image.alt;
    img.referrerPolicy = "no-referrer";
    let backdropPress = false;
    const onBackdrop = (e: PointerEvent | MouseEvent): boolean => {
      const r = dialog.getBoundingClientRect();
      return (
        e.target === dialog &&
        (e.clientX < r.left || e.clientX >= r.right || e.clientY < r.top || e.clientY >= r.bottom)
      );
    };
    dialog.addEventListener("pointerdown", (e) => {
      backdropPress = onBackdrop(e);
    });
    dialog.addEventListener("click", (e) => {
      if (backdropPress && onBackdrop(e)) {
        dialog.close();
      }
    });
    dialog.addEventListener(
      "close",
      () => {
        dialog.remove();
        // Native focus restoration cannot return to a thumbnail that failed while open.
        if (restoreFocus && opener.isConnected && opener.hidden && doc.activeElement === doc.body) {
          opener.parentElement
            ?.querySelector<HTMLButtonElement>(".pld-image-error button")
            ?.focus();
        }
      },
      { once: true },
    );
    dialog.append(close, img, hint(image.caption || image.alt));
    doc.body.append(dialog);
    dialog.showModal();
    close.focus();
  }

  function memoryThumbnail(): SVGElement {
    const n = svg("指针指向数组元素的示意图", 150);
    label(n, 24, 35, "int *p");
    n.append(S("rect", { x: 24, y: 48, width: 88, height: 42, rx: 5 }));
    label(n, 52, 76, "&a[1]");
    for (let i = 0; i < 3; i++) {
      n.append(
        S("rect", {
          x: 198 + i * 80,
          y: 48,
          width: 78,
          height: 42,
          rx: 3,
          class: i === 1 ? "pld-selected-cell" : "",
        }),
      );
      label(n, 219 + i * 80, 76, [10, 20, 30][i]);
      label(n, 214 + i * 80, 118, `a[${i}]`);
    }
    n.append(S("path", { d: "M112 70 C170 70 180 20 308 46", class: "pld-pointer-link" }));
    return n;
  }

  function renderGuide(view: DeviceView, h: DeviceHost): void {
    const record = view.data.visual as VisualRecord & { kind: "illustrated_guide" };
    const d = record.definition;
    const root = E("div", "pld-guide");
    view.body.append(root);
    for (const card of d.cards) {
      const row = E("article", "pld-guide-row");
      const media = E("div", "pld-guide-media");
      const copy = E("div", "pld-guide-copy");
      copy.append(E("h3", "", card.title));
      card.body
        .split(/\n+/)
        .filter(Boolean)
        .forEach((p) => copy.append(E("p", "", p)));
      if (card.image) {
        const cardImage = card.image;
        const zoom = h.button("", () => showImage(cardImage, h, zoom), "pld-image-button");
        const load = (): void => {
          const img = E("img");
          img.alt = cardImage.alt;
          img.loading = "lazy";
          img.decoding = "async";
          img.referrerPolicy = "no-referrer";
          // A fresh image request matters in WebKit: assigning the same src to
          // a previously failed element can retain its failed request forever.
          img.addEventListener(
            "error",
            () => {
              const zoomFocused = zoom.matches(":focus");
              zoom.hidden = true;
              const errorBox = E("div", "pld-image-error");
              const retry = h.button("重试图片", () => {
                const retryFocused = retry.matches(":focus");
                errorBox.remove();
                zoom.hidden = false;
                load();
                if (retryFocused) {
                  zoom.focus();
                }
              });
              errorBox.append(hint("图片暂时未载入"), retry);
              media.append(errorBox);
              if (zoomFocused) {
                retry.focus();
              }
            },
            { once: true },
          );
          zoom.replaceChildren(img);
          img.src = cardImage.url;
        };
        zoom.setAttribute("aria-label", "放大：" + cardImage.alt);
        media.append(zoom);
        load();
        if (cardImage.caption) {
          media.append(hint(cardImage.caption));
        }
      } else if (card.diagram) {
        const p =
          card.diagram === "memory"
            ? null
            : Object.fromEntries(
                DEVICES[card.diagram as DeviceName].fields.map((v) => [v.key, v.value]),
              );
        media.append(
          card.diagram === "memory"
            ? memoryThumbnail()
            : card.diagram === "zener"
              ? zenerDiagram(p as Record<string, number>, zenerResult(p as Record<string, number>))
              : chipDiagram(
                  card.diagram as DeviceName,
                  p as Record<string, number>,
                  deviceResult(card.diagram as DeviceName, p as Record<string, number>, 0),
                ),
        );
      } else {
        row.classList.add("pld-text-only");
      }
      row.append(media, copy);
      root.append(row);
    }
    if (d.table) {
      root.append(table(d.table.columns, d.table.rows));
    }
    if (d.sizes.length) {
      const section = E("section", "pld-size-section");
      const picker = E("div", "pinkie-il-actions");
      const display = E("div", "pld-size-preview");
      const caption = E("p", "pld-hint");
      section.append(E("h3", "", "横竖版比例预览"), picker, display, caption);
      root.append(section);
      const redraw = (): void => {
        const guideState = view.data.visual.state as { size: number };
        const s = d.sizes[guideState.size || 0];
        if (!s) {
          return;
        }
        display.style.aspectRatio = `${s.width}/${s.height}`;
        display.style.width = `min(100%,${Math.min(390, (250 * s.width) / s.height)}px)`;
        display.textContent = `${s.width} × ${s.height}`;
        caption.textContent = `${s.label || "画布"} · 比例示意，非生成图片`;
      };
      d.sizes.forEach((s, i) => {
        picker.append(
          h.button(s.label || `${s.width}×${s.height}`, () => {
            const state = { size: i };
            view.data.visual.state = saveDeviceState(
              view.data.visual,
              state,
            ) as typeof view.data.visual.state;
            view.enqueue("visual", { state });
            redraw();
          }),
        );
      });
      redraw();
    }
  }

  function renderMemory(
    body: HTMLElement,
    memory: MemoryCell[],
    h: DeviceHost,
    view?: DeviceView,
  ): void {
    const root = E("section", "pld-memory");
    const title = E("h3", "", "内存与指针");
    const grid = E("div", "pld-memory-grid");
    root.append(
      title,
      hint("格子按对象和元素组织；地址是符号示意，不是进程的实际物理地址。"),
      grid,
    );
    const targets = new Map<string, HTMLButtonElement>();
    memory.forEach((cell) => {
      const row = E("div", "pld-memory-row");
      const name = E("strong", "", cell.name);
      const kind = E("small", "", cell.type + (cell.alive === false ? "（生命周期结束）" : ""));
      const values = E("div", "pld-cells");
      row.dataset.memoryObject = cell.id;
      row.dataset.alive = String(cell.alive !== false);
      row.append(name, kind, values);
      cell.values.forEach((value, i) => {
        const box = E("button", "pld-cell", value);
        box.type = "button";
        box.setAttribute("aria-label", `${cell.name}[${i}] 当前值 ${value}`);
        values.append(box);
        box.addEventListener("click", () => {
          root
            .querySelectorAll(".pld-cell")
            .forEach((n) => n.classList.remove("pld-selected-cell"));
          box.classList.add("pld-selected-cell");
          detail.textContent = `${cell.name}${cell.values.length > 1 ? "[" + i + "]" : ""}：${cell.type}，当前值 ${value}`;
        });
        targets.set(cell.id + ":" + i, box);
      });
      grid.append(row);
    });
    const detail = E("p", "pld-memory-detail", "点一个内存格，查看对象、下标与当前值。");
    const links = E("div", "pld-pointer-list");
    root.append(links, detail);
    memory
      .filter((c) => c.pointer)
      .forEach((cell) => {
        const p = cell.pointer as MemoryPointer;
        const target = memory.find((c) => c.id === p.target);
        const text = p.null
          ? "NULL（不能解引用）"
          : p.uninitialized
            ? "未初始化（不能解引用）"
            : target
              ? `${target.name}[${p.index}]${p.dangling ? "（悬空，生命周期已结束）" : p.onePast ? "（尾后，不能解引用）" : ""}`
              : "当前轨迹不支持的目标";
        const link = h.button(
          `${cell.name} → ${text}`,
          () => {
            root
              .querySelectorAll(".pld-cell")
              .forEach((n) => n.classList.remove("pld-selected-cell"));
            targets.get(cell.id + ":0")?.classList.add("pld-selected-cell");
            targets.get(p.target + ":" + p.index)?.classList.add("pld-selected-cell");
            detail.textContent = `${cell.name} 指向 ${text}`;
          },
          "pld-pointer",
        );
        links.append(link);
        if (target && !p.onePast) {
          targets.get(p.target + ":" + p.index)?.classList.add("pld-pointed-cell");
        }
      });
    body.append(root);
    const overlay = S("svg", { "aria-hidden": "true", class: "pld-memory-arrows" });
    grid.append(overlay);
    const draw = (): void => {
      if (!root.isConnected) {
        return;
      }
      const box = grid.getBoundingClientRect();
      if (!box.width || !box.height) {
        return;
      }
      overlay.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
      overlay.replaceChildren();
      const id = "arrow-" + h.uid();
      const defs = S("defs");
      const marker = S("marker", {
        id,
        viewBox: "0 0 10 10",
        refX: 9,
        refY: 5,
        markerWidth: 5,
        markerHeight: 5,
        orient: "auto",
      });
      marker.append(S("path", { d: "M0 0 L10 5 L0 10 Z", fill: "currentColor" }));
      defs.append(marker);
      overlay.append(defs);
      memory
        .filter((c) => c.pointer && !c.pointer.onePast)
        .forEach((cell) => {
          const pointer = cell.pointer as MemoryPointer;
          const from = targets.get(cell.id + ":0");
          const to = targets.get(pointer.target + ":" + pointer.index);
          if (!from || !to) {
            return;
          }
          const a = from.getBoundingClientRect();
          const b = to.getBoundingClientRect();
          const x1 = a.left - box.left + a.width / 2;
          const y1 = a.top - box.top;
          const x2 = b.left - box.left + b.width / 2;
          const y2 = b.bottom - box.top;
          overlay.append(
            S("path", {
              d: `M${x1} ${y1} C${x1 + 15} ${y1 - 17} ${x2 + 15} ${y2 + 17} ${x2} ${y2}`,
              "marker-end": `url(#${id})`,
            }),
          );
        });
    };
    const observer = deps.createResizeObserver(draw);
    observer?.observe(grid);
    const frame = deps.requestAnimationFrame(draw);
    if (view) {
      (view.deviceCleanups ??= []).push(() => {
        observer?.disconnect();
        deps.cancelAnimationFrame(frame);
      });
    }
  }

  function render(view: DeviceView, h: DeviceHost): void {
    if (view.data.visual.kind === "device_lab") {
      renderDevice(view, h);
    } else {
      renderGuide(view, h);
    }
  }

  function applyPatch(
    record: DeviceRecord,
    patch: { events?: unknown[]; cursor?: number } & Record<string, unknown>,
  ): DeviceRecord["state"] {
    if (!patch.events || patch.events.length <= 100) {
      return saveDeviceState(record, patch);
    }
    let state = record.state;
    for (let i = 0; i < patch.events.length; i += 80) {
      state = saveDeviceState({ ...record, state } as DeviceRecord, {
        ...patch,
        events: patch.events.slice(i, i + 80),
        ...(i + 80 < patch.events.length ? { cursor: undefined } : {}),
      });
    }
    return state;
  }

  function cleanup(view: DeviceView): void {
    view.deviceCleanups?.forEach((fn) => fn());
    view.deviceCleanups = [];
  }

  return { render, renderMemory, applyPatch, cleanup };
}
