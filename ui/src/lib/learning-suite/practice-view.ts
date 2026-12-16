// Practice card renderer (C program / memory trace / math / circuit / network /
// English reading & writing / mock exam / review queue). Ported section by section
// from the legacy laolao-learning-practice.js `render` / `cleanup`; DOM, clock,
// timers and the device renderer are injected so the module has no globals.

import type { DeviceHost, DeviceView, MemoryCell } from "./devices-view.ts";
import { countEnglishWords, plotPracticeSamplesSvg } from "./practice.ts";

type Rec = Record<string, unknown>;

export interface PracticeTraceFrame {
  line: number;
  memory?: MemoryCell[];
  variables: Array<{ name: string; type: string; value: unknown }>;
  stdout?: string;
}

export interface PracticeRunResult {
  compiled?: boolean;
  timedOut?: boolean;
  exitCode?: number;
  stdout: string;
  stderr?: string;
  truncated?: boolean;
  trace?: {
    undefinedBehavior?: boolean;
    verifiedOutput?: boolean;
    frames: PracticeTraceFrame[];
    message?: string;
  };
  // math_check
  result?: string;
  message?: string;
  matches?: boolean | null;
  left?: unknown;
  right?: unknown;
}

export interface PracticeQuestion {
  id: string;
  question: string;
  points: number;
  subject?: string;
  kind?: string;
  answer?: string;
  explanation?: string;
  options: Array<{ id: string; label: string }>;
}

export interface PracticeState {
  code: string;
  stdin: string;
  prediction: string;
  result: PracticeRunResult | null;
  traceStep?: number;
  operation: string;
  expression: string;
  point: string;
  answer: string;
  parameters: Rec & { circuit: string; logic: string; mode: string };
  checked: boolean;
  step: number;
  evidence: number[];
  draft: string;
  feedback?: {
    summary: string;
    changes: Array<{ quote: string; proposal: string; reason: string }>;
  } | null;
  phase: string;
  deadline: number;
  selected: string;
  answers: Record<string, string>;
  flags: Record<string, boolean>;
  results?: Array<{
    id: string;
    answer?: string;
    pending?: boolean;
    score?: number;
    feedback?: string;
    explanation?: string;
    reference?: string;
    gradeSource?: string;
  }>;
  dueOnly: boolean;
}

export interface PracticeDefinition {
  sentences: string[];
  question: { question: string; options: Array<{ id: string; label: string }> };
  prompt: string;
  minWords: number;
  maxWords: number;
  origin: string;
  questions: PracticeQuestion[];
  durationMinutes: number;
}

export interface PracticeAnalysis {
  // circuit
  value: number;
  unit: string;
  formula: string;
  resistance?: number;
  gain?: unknown;
  ideal?: unknown;
  tau?: unknown;
  samples?: Array<{ x: number; y: number }>;
  // network
  network: unknown;
  mask: unknown;
  broadcast: unknown;
  first: unknown;
  last: unknown;
  hosts: unknown;
  reachable: boolean;
  issue: string;
  path: string[];
  note: string;
  // reading
  correct: boolean;
  evidenceCorrect: boolean;
  explanation: string;
  // mock exam
  pending: number;
  earned: number;
  pendingPoints: number;
  total: number;
  // review queue
  due: number;
  items: Array<{
    id: string;
    question: string;
    answerText: string;
    errorType?: string;
    result?: { feedback?: string };
    hintUsed?: boolean;
    practicePassedBy?: unknown;
    nextRetestAt?: string | number;
  }>;
  hasMore?: boolean;
}

export interface PracticeRecord {
  kind: string;
  definition: PracticeDefinition;
  state: PracticeState;
  analysis: PracticeAnalysis;
  revision?: unknown;
}

export interface PracticeView {
  body: HTMLElement;
  element: Element;
  data: { visual: PracticeRecord };
  ref: { sessionKey: string; id: string };
  pending: Map<unknown, { state?: unknown }>;
  disposed: boolean;
  visible: boolean;
  expanded: boolean;
  practiceTimer?: unknown;
  traceIndex?: number;
  renderContent: () => void;
  enqueue: (key: string, patch: unknown) => void;
  flush: () => Promise<boolean>;
  say: (message: string, isError?: boolean) => void;
  load: (force?: boolean) => Promise<unknown>;
}

export interface PracticeHost extends DeviceHost {
  node: <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: unknown,
  ) => HTMLElementTagNameMap[K];
  mergeState: (state: PracticeState, patch: unknown) => PracticeState;
}

export interface PracticeMemoryRenderer {
  renderMemory: (body: HTMLElement, memory: MemoryCell[], h: DeviceHost, view?: DeviceView) => void;
}

export interface PracticeViewDeps {
  document: Document;
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  /** The device renderer, read when a trace frame carries memory (legacy: __pinkieLearningDevices). */
  devices: () => PracticeMemoryRenderer | null | undefined;
}

export interface PracticeViewApi {
  render: (view: PracticeView, h: PracticeHost) => void;
  cleanup: (view: PracticeView) => void;
}

interface FieldOptions {
  type?: string;
  options?: Array<[string, string]>;
  rows?: number;
  placeholder?: string;
  commit?: boolean;
}

export function createPracticeView(deps: PracticeViewDeps): PracticeViewApi {
  const doc = deps.document;

  function cleanup(view: PracticeView): void {
    deps.clearTimeout(view.practiceTimer);
    view.practiceTimer = 0;
  }

  function render(view: PracticeView, h: PracticeHost): void {
    const { node, button, call, uid, mergeState, preserve } = h;
    const body = view.body;
    const record = view.data.visual;
    const { kind, definition: d } = record;
    let state = record.state;
    const redraw = (): void => {
      if (!view.disposed && view.visible && view.expanded && view.element.isConnected) {
        preserve(view.element, () => view.renderContent());
      }
    };
    const update = (patch: Rec, refresh = false): void => {
      state = view.data.visual.state = mergeState(view.data.visual.state, patch);
      if (
        ((kind === "c_program" || kind === "memory_lab") &&
          ("code" in patch || "stdin" in patch)) ||
        (kind === "math_check" &&
          ["operation", "expression", "answer", "point"].some((key) => key in patch))
      ) {
        state.result = null;
        for (const old of body.querySelectorAll<HTMLElement>("[data-practice-computed]")) {
          old.hidden = true;
        }
      }
      view.enqueue("visual", { state: patch });
      if (refresh) {
        void view.flush().then((ok) => {
          if (ok) {
            redraw();
          }
        });
      }
    };
    const apply = async (patch: Rec): Promise<boolean> => {
      update(patch);
      if (!(await view.flush())) {
        return false;
      }
      redraw();
      return true;
    };
    const note = (text: string): void => {
      body.append(node("p", "pinkie-il-source", text));
    };
    const field = (
      label: string,
      value: unknown,
      change: (value: never) => void,
      { type = "text", options, rows = 2, placeholder = "", commit = false }: FieldOptions = {},
    ): HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement => {
      const wrap = node("label", "pinkie-practice-field");
      const caption = node("span", "", label);
      const emit = change as (value: unknown) => void;
      let input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      if (options) {
        const select = node("select", "pinkie-il-answer");
        for (const [id, title] of options) {
          const o = node("option", "", title);
          o.value = id;
          select.append(o);
        }
        select.value = String(value);
        select.addEventListener("change", () => emit(select.value));
        input = select;
      } else if (type === "textarea") {
        const area = node("textarea", "pinkie-il-answer");
        area.rows = rows;
        area.maxLength = kind === "c_program" || kind === "memory_lab" ? 16000 : 8000;
        area.value = value as string;
        area.addEventListener("input", () => emit(area.value));
        input = area;
      } else {
        const box = node("input", "pinkie-il-answer");
        box.type = type;
        box.value = value as string;
        box.addEventListener(type === "number" || commit ? "change" : "input", () =>
          emit(type === "number" ? Number(box.value) : box.value),
        );
        input = box;
      }
      input.setAttribute("aria-label", label);
      Reflect.set(input, "placeholder", placeholder);
      wrap.append(caption, input);
      body.append(wrap);
      return input;
    };
    const controls = node("div", "pinkie-practice-controls");
    const check = (): void => {
      body.append(
        button(
          "核对预测",
          () => {
            void apply({ check: true });
          },
          "pinkie-il-primary",
        ),
      );
    };
    const requestTeacher = async (message: string, btn?: HTMLButtonElement): Promise<void> => {
      if (btn) {
        btn.disabled = true;
      }
      try {
        if (!(await view.flush())) {
          return;
        }
        await call("chat.send", {
          sessionKey: view.ref.sessionKey,
          idempotencyKey: uid(),
          message,
        });
        view.say("已交给碧琪，讲解会回到这段对话");
      } catch (error) {
        view.say((error as Error).message, true);
      } finally {
        if (btn) {
          btn.disabled = false;
        }
      }
    };
    const table = (headers: string[], rows: unknown[][]): HTMLElement => {
      const wrap = node("div", "pinkie-practice-table-wrap");
      const t = node("table", "pinkie-practice-table");
      const head = node("tr");
      for (const label of headers) {
        head.append(node("th", "", label));
      }
      const thead = node("thead");
      thead.append(head);
      t.append(thead);
      const tbody = node("tbody");
      for (const row of rows) {
        const tr = node("tr");
        for (const value of row) {
          tr.append(
            node("td", "", Array.isArray(value) ? JSON.stringify(value) : String(value ?? "")),
          );
        }
        tbody.append(tr);
      }
      t.append(tbody);
      wrap.append(t);
      body.append(wrap);
      return wrap;
    };
    const run = (): void => {
      const go = button(
        "运行核验",
        async () => {
          go.disabled = true;
          try {
            if (!(await view.flush())) {
              return;
            }
            view.say("正在运行…");
            const revision = view.data.visual.revision;
            const result = (await call("pinkie.learning.practice.run", {
              sessionKey: view.ref.sessionKey,
              id: view.ref.id,
              revision,
            })) as { visual: PracticeRecord };
            if (view.disposed) {
              return;
            }
            // A response cannot overwrite input typed while the compiler worked.
            view.data.visual = result.visual;
            for (const pending of view.pending.values()) {
              if (pending.state) {
                view.data.visual.state = mergeState(view.data.visual.state, pending.state);
              }
            }
            if (view.pending.size) {
              view.data.visual.state.result = null;
              view.say("输入已修改，请重新运行");
            } else {
              view.say("核验完成");
              redraw();
            }
          } catch (error) {
            view.say((error as Error).message, true);
          } finally {
            go.disabled = false;
          }
        },
        "pinkie-il-primary",
      );
      body.append(go);
    };
    const markComputed = (previous: Set<Element>): void => {
      for (const added of body.children) {
        if (!previous.has(added)) {
          (added as HTMLElement).dataset.practiceComputed = "1";
        }
      }
    };

    if (kind === "c_program" || kind === "memory_lab") {
      note(
        kind === "memory_lab"
          ? state.result
            ? "按步骤观察代码与指针关系，点击内存格可查看当前值。本次真实运行的状态见下方；修改后可重新运行。"
            : "代码尚未完成真实运行。展开原代码并点击“运行核验”后，再观察内存关系。"
          : "先预测输出，再用真实Clang运行。逐步观察支持主函数中的基础分支、循环、数值数组及指针；其他语法仍可查看真实运行结果。",
      );
      const beforeEditor = new Set(body.children);
      const code = field("C代码", state.code, (value: string) => update({ code: value }), {
        type: "textarea",
        rows: 11,
      });
      code.spellcheck = false;
      code.classList.add("pinkie-practice-code-editor");
      field("标准输入", state.stdin, (value: string) => update({ stdin: value }), {
        type: "textarea",
      });
      if (kind !== "memory_lab") {
        field("我预测的输出", state.prediction, (value: string) => update({ prediction: value }));
      }
      run();
      const result = state.result;
      if (kind === "memory_lab") {
        const editor = node("details", "pld-details");
        const summary = node("summary", "", "查看或修改原代码");
        editor.append(summary);
        editor.open = !result?.trace?.verifiedOutput;
        for (const element of Array.from(body.children)) {
          if (!beforeEditor.has(element)) {
            editor.append(element);
          }
        }
        body.append(editor);
      }
      if (result) {
        const previous = new Set(body.children);
        if (result.trace?.undefinedBehavior) {
          note("检测到未定义行为：本次输出不能当作标准答案，请先修正代码。");
        }
        body.append(
          node(
            "p",
            "pinkie-il-verdict",
            !result.compiled
              ? "编译未通过"
              : result.timedOut
                ? "运行超时"
                : result.exitCode === 0
                  ? "运行完成"
                  : `运行未正常结束（${result.exitCode}）`,
          ),
        );
        if (result.stdout && (kind !== "memory_lab" || !result.trace?.verifiedOutput)) {
          body.append(node("pre", "pinkie-practice-output", result.stdout));
        }
        if (result.stderr) {
          body.append(node("pre", "pinkie-practice-output pinkie-il-error", result.stderr));
        }
        if (result.truncated) {
          note("输出较长，已按运行上限截取。");
        }
        if (result.exitCode === 0 && state.prediction.trim()) {
          note(
            state.prediction.trim() === result.stdout.trim()
              ? "预测与真实输出一致；继续解释每一步为什么这样变化。"
              : "预测与真实输出不同，可以逐步找出差异。",
          );
        }
        const trace = result.trace;
        if (trace?.verifiedOutput && trace.frames.length) {
          view.traceIndex = Math.min(
            kind === "memory_lab" ? state.traceStep || 0 : view.traceIndex || 0,
            trace.frames.length - 1,
          );
          const frame = trace.frames[view.traceIndex];
          const nav = node("div", "pinkie-il-actions");
          const prev = button("上一步", () => {
            view.traceIndex = Math.max(0, (view.traceIndex ?? 0) - 1);
            if (kind === "memory_lab") {
              update({ traceStep: view.traceIndex });
            }
            redraw();
          });
          const next = button("下一步", () => {
            view.traceIndex = Math.min(trace.frames.length - 1, (view.traceIndex ?? 0) + 1);
            if (kind === "memory_lab") {
              update({ traceStep: view.traceIndex });
            }
            redraw();
          });
          prev.disabled = view.traceIndex === 0;
          next.disabled = view.traceIndex === trace.frames.length - 1;
          nav.append(
            prev,
            node("span", "", `${view.traceIndex + 1}/${trace.frames.length}步 · 第${frame.line}行`),
            next,
          );
          body.append(nav);
          const lines = node("pre", "pinkie-practice-code");
          for (const [index, line] of state.code.split("\n").entries()) {
            const row = node("span", "", `${index + 1}  ${line}\n`);
            if (index + 1 === frame.line) {
              row.dataset.active = "true";
            }
            lines.append(row);
          }
          body.append(lines);
          const devices = deps.devices();
          if (frame.memory?.length && devices) {
            devices.renderMemory(body, frame.memory, h, view as unknown as DeviceView);
          }
          if (kind !== "memory_lab") {
            table(
              ["变量", "类型", "当前值"],
              frame.variables.map((v) => [v.name, v.type, v.value]),
            );
          } else {
            const diagram = body.querySelector(".pld-memory");
            const layout = node("div", "pld-memory-trace-layout");
            if (diagram) {
              lines.before(layout);
              layout.append(lines, diagram);
            }
          }
          if (frame.stdout) {
            body.append(node("pre", "pinkie-practice-output", frame.stdout));
          }
          note("逐步观察来自受限AST解释器，并已与本次真实标准输出核对；不等同于完整C调试器。");
        } else if (trace?.message) {
          note(trace.message);
        }
        markComputed(previous);
      }
    } else if (kind === "math_check") {
      field("核验类型", state.operation, (value: string) => update({ operation: value }, true), {
        options: [
          ["derivative", "求导"],
          ["integral", "不定积分"],
          ["limit", "双侧极限"],
          ["simplify", "化简"],
        ],
      });
      field("表达式", state.expression, (value: string) => update({ expression: value }), {
        placeholder: "例如 sin(x)/x，乘法写成 *",
      });
      if (state.operation === "limit") {
        field("x趋近于", state.point, (value: string) => update({ point: value }));
      }
      field("我的结果（可选）", state.answer, (value: string) => update({ answer: value }), {
        placeholder: "积分填写一个原函数，无需写+C",
      });
      run();
      note("支持x、pi、e、四则运算、乘方、sin/cos/tan/exp/log/sqrt/abs。");
      if (state.result) {
        const previous = new Set(body.children);
        const r = state.result;
        body.append(node("pre", "pinkie-practice-output", r.result || r.message));
        if (r.matches !== null && r.matches !== undefined) {
          note(
            r.matches
              ? "符号计算与所填结果一致。"
              : "所填结果未通过符号核验，请检查步骤和适用条件。",
          );
        }
        if (r.left !== undefined) {
          note(`左极限 ${String(r.left)}；右极限 ${String(r.right)}`);
        }
        if (r.result) {
          note(r.message as string);
        }
        markComputed(previous);
      }
    } else if (kind === "circuit_lab" || kind === "network_lab") {
      const p = state.parameters;
      const parameter = (key: string, label: string, options?: Array<[string, string]>): void => {
        field(
          label,
          p[key],
          (value: unknown) => update({ parameters: { [key]: value } }, true),
          options
            ? { options }
            : { type: typeof p[key] === "number" ? "number" : "text", commit: true },
        );
      };
      if (kind === "circuit_lab") {
        parameter("circuit", "电路", [
          ["series", "电阻串联"],
          ["parallel", "电阻并联"],
          ["rc", "RC充电"],
          ["inverting", "反相运放"],
          ["noninverting", "同相运放"],
          ["logic", "逻辑门"],
        ]);
        if (p.circuit === "logic") {
          parameter("logic", "逻辑门", [
            ["and", "AND"],
            ["or", "OR"],
            ["xor", "XOR"],
            ["nand", "NAND"],
          ]);
          for (const key of ["a", "b"]) {
            field(
              `输入${key.toUpperCase()}`,
              p[key],
              (value: string) => update({ parameters: { [key]: Number(value) } }, true),
              {
                options: [
                  ["0", "0"],
                  ["1", "1"],
                ],
              },
            );
          }
        } else {
          parameter("voltage", "电源/输入电压（V）");
          parameter("r1", p.circuit.includes("inverting") ? "Rin/Rg（Ω）" : "R1（Ω）");
          if (p.circuit !== "rc") {
            parameter("r2", p.circuit.includes("inverting") ? "Rf（Ω）" : "R2（Ω）");
          }
          if (p.circuit === "rc") {
            parameter("capacitance", "电容（μF）");
            parameter("time", "观察时刻（秒）");
          }
          if (p.circuit.includes("inverting")) {
            parameter("supply", "双电源轨 ±V");
          }
        }
        const v = (key: string): string => String(p[key]);
        const diagram = node(
          "div",
          "pinkie-practice-diagram",
          p.circuit === "logic"
            ? `A=${v("a")} ─┐\n      ${p.logic.toUpperCase()} ─ 输出\nB=${v("b")} ─┘`
            : p.circuit === "parallel"
              ? `           ┌─ R1=${v("r1")}Ω ─┐\nU=${v("voltage")}V ─┤               ├─ 回路\n           └─ R2=${v("r2")}Ω ─┘`
              : p.circuit === "rc"
                ? `U=${v("voltage")}V ─ R=${v("r1")}Ω ─ C=${v("capacitance")}μF ─ 回路`
                : p.circuit === "inverting" || p.circuit === "noninverting"
                  ? `输入 ${v("voltage")}V → ${p.circuit === "inverting" ? "反相" : "同相"}放大器 → 输出\nRin/Rg=${v("r1")}Ω；Rf=${v("r2")}Ω`
                  : `U=${v("voltage")}V ─ R1=${v("r1")}Ω ─ R2=${v("r2")}Ω ─ 回路`,
        );
        body.append(diagram);
      } else {
        parameter("mode", "练习", [
          ["subnet", "子网划分"],
          ["troubleshoot", "网络排障"],
        ]);
        parameter("ip", "本机IPv4");
        parameter("prefix", "前缀长度");
        if (p.mode === "troubleshoot") {
          parameter("peer", "目标主机IPv4");
          parameter("gateway", "默认网关");
          parameter("clientVlan", "本机VLAN");
          parameter("peerVlan", "目标VLAN");
          parameter("destination", "访问目标", [
            ["peer", "同一教学拓扑主机"],
            ["internet", "外网IP"],
            ["website", "外网域名"],
          ]);
          for (const [key, label] of [
            ["trunk", "交换机间链路允许当前VLAN"],
            ["dhcp", "DHCP成功分配当前IP"],
            ["dns", "DNS可用"],
          ]) {
            const wrap = node("label", "pinkie-practice-check");
            const input = node("input");
            input.type = "checkbox";
            input.checked = p[key] as boolean;
            input.addEventListener("change", () =>
              update({ parameters: { [key]: input.checked } }, true),
            );
            wrap.append(input, node("span", "", label));
            body.append(wrap);
          }
          body.append(
            node(
              "div",
              "pinkie-practice-diagram",
              "PC → 接入交换机 → 交换机间链路 → 目标/网关 → 外网",
            ),
          );
        }
      }
      field(
        kind === "circuit_lab" ? "预测电流/输出电压/逻辑电平" : "预测网络地址，或写下排障判断",
        state.prediction,
        (value: string) => update({ prediction: value }),
      );
      check();
      if (record.analysis && state.checked) {
        const r = record.analysis;
        if (kind === "circuit_lab") {
          body.append(
            node("p", "pinkie-il-verdict", `${Number(r.value.toPrecision(7))} ${r.unit}`),
            node("p", "", r.formula),
          );
          if (r.resistance !== undefined) {
            note(`等效电阻 ${Number(r.resistance.toPrecision(7))}Ω`);
          }
          if (r.gain !== undefined) {
            note(`线性区增益 ${String(r.gain)}；理想线性输出 ${String(r.ideal)}V`);
          }
          if (r.tau !== undefined) {
            note(`时间常数 τ=${String(r.tau)}s`);
          }
          if (r.samples) {
            const plot = plotPracticeSamplesSvg(r.samples, doc);
            body.append(plot.svg, node("p", "pinkie-il-source", plot.caption));
          }
        } else {
          table(
            ["项目", "计算结果"],
            [
              ["网络地址", r.network],
              ["掩码", r.mask],
              ["广播地址", r.broadcast],
              ["普通主机范围", `${String(r.first)} – ${String(r.last)}`],
              ["可用主机数", r.hosts],
            ],
          );
          if (p.mode === "troubleshoot") {
            body.append(node("p", "pinkie-il-verdict", r.reachable ? "当前教学拓扑可达" : r.issue));
            const steps = node("nav", "pinkie-il-flow");
            for (const [i, label] of r.path.entries()) {
              steps.append(button(`${i + 1}. ${label}`, () => update({ step: i }, true)));
            }
            body.append(steps);
            note(
              `当前查看：${r.path[Math.min(state.step, r.path.length - 1)]}。${r.issue || "各检查项在当前假设下通过。"}`,
            );
          }
        }
        note(r.note);
        note(`你的预测：${state.prediction}。实验操作本身不计为已掌握。`);
      }
    } else if (kind === "english_reading") {
      note("先选答案，再点选支持答案的原文句子。");
      const passage = node("div", "pinkie-practice-passage");
      for (const [index, sentence] of d.sentences.entries()) {
        const pick = button(sentence, () => {
          if (state.checked) {
            return;
          }
          const evidence = state.evidence.includes(index)
            ? state.evidence.filter((i) => i !== index)
            : [...state.evidence, index];
          update({ evidence });
          pick.setAttribute("aria-pressed", String(evidence.includes(index)));
        });
        pick.disabled = state.checked;
        pick.setAttribute("aria-pressed", String(state.evidence.includes(index)));
        pick.dataset.sentence = String(index);
        passage.append(pick);
      }
      body.append(passage, node("h3", "", d.question.question));
      for (const option of d.question.options) {
        const pick = button(`${option.id}. ${option.label}`, () => {
          update({ answer: option.id });
          for (const n of body.querySelectorAll<HTMLElement>("[data-reading-answer]")) {
            n.setAttribute("aria-pressed", String(n.dataset.readingAnswer === option.id));
          }
        });
        pick.dataset.readingAnswer = option.id;
        pick.disabled = state.checked;
        pick.setAttribute("aria-pressed", String(state.answer === option.id));
        controls.append(pick);
      }
      body.append(controls);
      if (!state.checked) {
        body.append(
          button(
            "核对答案与证据",
            () => {
              void apply({ check: true });
            },
            "pinkie-il-primary",
          ),
        );
      } else {
        const r = record.analysis;
        body.append(
          node("p", "pinkie-il-verdict", r.correct ? "答案正确" : "再检查答案"),
          node(
            "p",
            "",
            r.evidenceCorrect ? "证据与参考解析一致。" : "证据与参考解析不同，请回看原句。",
          ),
          node("p", "", r.explanation),
        );
        body.append(
          button("重新练习", () => {
            void apply({ reset: true });
          }),
        );
      }
    } else if (kind === "english_writing") {
      body.append(node("p", "pinkie-il-problem", d.prompt));
      const counter = node(
        "p",
        "pinkie-il-source",
        `${countEnglishWords(state.draft)}词 · 目标${d.minWords}–${d.maxWords}词`,
      );
      field(
        "我的作文",
        state.draft,
        (value: string) => {
          update({ draft: value });
          counter.textContent = `${countEnglishWords(value)}词 · 目标${d.minWords}–${d.maxWords}词`;
        },
        { type: "textarea", rows: 8 },
      );
      body.append(counter);
      const ask = button(
        "请碧琪批改",
        async () => {
          if (!(await apply({ requestFeedback: true }))) {
            return;
          }
          const current = view.data.visual;
          await requestTeacher(
            `请批改这张英语写作卡。activity_id: ${view.ref.id}\n题目：${d.prompt}\n原稿：${current.state.draft}\n用learning_activity action=feedback回填，draft逐字使用这份原稿，changes只引用真实片段。检查内容、结构、语法，给参考建议并保留原意，不给确定考试分数。`,
            ask,
          );
        },
        "pinkie-il-primary",
      );
      body.append(ask);
      if (state.feedback) {
        note("碧琪参考建议");
        body.append(node("p", "", state.feedback.summary));
        for (const change of state.feedback.changes) {
          const item = node("div", "pinkie-il-comparison-row");
          item.append(
            node("blockquote", "", change.quote),
            node("p", "", `建议：${change.proposal}`),
            node("p", "", change.reason),
          );
          body.append(item);
        }
      }
    } else if (kind === "mock_exam") {
      note(d.origin);
      const total = d.questions.reduce((sum, q) => sum + q.points, 0);
      if (state.phase === "ready") {
        note(
          `${d.questions.length}题 · ${total}分 · ${d.durationMinutes}分钟。开始后服务器计时，关闭卡片仍继续计时。`,
        );
        body.append(
          button(
            "开始模拟",
            () => {
              void apply({ start: true });
            },
            "pinkie-il-primary",
          ),
        );
        return;
      }
      const results = state.results || [];
      const selected = d.questions.find((q) => q.id === state.selected) || d.questions[0];
      if (state.phase === "running") {
        const clock = node("div", "pinkie-il-verdict");
        body.append(clock);
        const tick = (): void => {
          if (view.disposed || !view.visible || !view.expanded || doc.hidden) {
            return;
          }
          const seconds = Math.max(0, Math.ceil((state.deadline - deps.now()) / 1000));
          clock.textContent = `剩余 ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
          if (!seconds) {
            void apply({ submit: true }).then((ok) => {
              if (!ok) {
                void view.load(true);
              }
            });
            return;
          }
          view.practiceTimer = deps.setTimeout(tick, 1000);
        };
        tick();
      } else {
        const a = record.analysis;
        body.append(
          node(
            "p",
            "pinkie-il-verdict",
            a.pending
              ? `已确定 ${a.earned}分；${a.pending}道主观题（${a.pendingPoints}分）待评`
              : `${a.earned} / ${a.total}分`,
          ),
        );
        if (results.some((r) => r.gradeSource === "model-reference")) {
          note("主观题为模型参考评分，非正式阅卷。");
        }
      }
      const nav = node("nav", "pinkie-il-items");
      nav.setAttribute("aria-label", "模拟卷题号");
      for (const [index, q] of d.questions.entries()) {
        const tab = button(
          `${index + 1}${state.answers[q.id] ? " ✓" : ""}${state.flags[q.id] ? " ⚑" : ""}`,
          () => {
            if (state.phase === "submitted") {
              const focused = doc.activeElement === tab;
              const mode = doc.documentElement.dataset.laolaoMode;
              view.data.visual.state.selected = q.id;
              redraw();
              // Only repair focus lost to this card's synchronous replaceChildren.
              if (
                focused &&
                !tab.isConnected &&
                doc.activeElement === doc.body &&
                doc.documentElement.dataset.laolaoMode === mode &&
                !view.disposed &&
                view.visible &&
                view.expanded &&
                view.data.visual === record &&
                record.state.selected === q.id &&
                view.element.contains(body)
              ) {
                const current = body.querySelector<HTMLButtonElement>(
                  ':scope > nav.pinkie-il-items > button[aria-current="true"]:enabled',
                );
                if (
                  current?.isConnected &&
                  !current.closest(
                    '[hidden], [inert], [aria-disabled="true"], [aria-hidden="true"]',
                  )
                ) {
                  current.focus();
                }
              }
            } else {
              update({ selected: q.id }, true);
            }
          },
        );
        if (state.phase === "submitted") {
          const answer = state.answers[q.id] ? "已作答" : "未作答";
          const flag = state.flags[q.id] ? "，已标记待检查" : "";
          tab.setAttribute("aria-label", `第 ${index + 1} 题，${answer}${flag}`);
        }
        tab.setAttribute("aria-current", String(q.id === selected.id));
        nav.append(tab);
      }
      body.append(nav);
      body.append(
        node(
          "h3",
          "",
          `第 ${d.questions.indexOf(selected) + 1} 题${selected.subject ? " · " + selected.subject : ""}（${selected.points}分）`,
        ),
        node("p", "pinkie-il-problem", selected.question),
      );
      if (state.phase === "running") {
        if (selected.options.length) {
          for (const o of selected.options) {
            const btn = button(`${o.id}. ${o.label}`, () => {
              update({ answers: { [selected.id]: o.id } });
              for (const entry of controls.children) {
                entry.setAttribute(
                  "aria-pressed",
                  String((entry as HTMLElement).dataset.option === o.id),
                );
              }
            });
            btn.dataset.option = o.id;
            btn.setAttribute("aria-pressed", String(state.answers[selected.id] === o.id));
            controls.append(btn);
          }
          body.append(controls);
        } else {
          field(
            "本题答案",
            state.answers[selected.id] || "",
            (value: string) => update({ answers: { [selected.id]: value } }),
            { type: "textarea", rows: selected.kind === "short_answer" ? 4 : 2 },
          );
        }
        const actions = node("div", "pinkie-il-actions");
        actions.append(
          button(state.flags[selected.id] ? "取消标记" : "标记待检查", () =>
            update({ flags: { [selected.id]: !state.flags[selected.id] } }, true),
          ),
          button(
            "交卷",
            () => {
              void apply({ submit: true });
            },
            "pinkie-il-primary",
          ),
        );
        body.append(actions);
      } else {
        // Choice answers are option ids; show the option text so the result reads like the paper.
        const r = results.find((entry) => entry.id === selected.id);
        const optionText = (id: string): string => {
          const o = selected.options.find((entry) => entry.id === id);
          return o ? `${o.id}. ${o.label}` : id;
        };
        body.append(
          node("p", "", `你的答案：${r?.answer ? optionText(r.answer) : "未作答"}`),
          node("p", "", r?.pending ? "待批改" : `本题 ${r?.score ?? 0} / ${selected.points}分`),
          node("p", "", r?.feedback || r?.explanation || ""),
        );
        if (r?.reference) {
          note(`参考答案：${optionText(r.reference)}`);
        }
        if (record.analysis.pending) {
          const ask = button("请碧琪批改主观题", async () => {
            if (!(await apply({ requestFeedback: true }))) {
              return;
            }
            await requestTeacher(
              `请批改已交卷模拟卷中的待评主观题。activity_id: ${view.ref.id}\n${JSON.stringify(
                d.questions
                  .filter((q) => results.find((entry) => entry.id === q.id)?.pending)
                  .map((q) => ({
                    id: q.id,
                    question: q.question,
                    points: q.points,
                    answer: state.answers[q.id],
                    reference: q.answer || q.explanation,
                  })),
              )}\n使用learning_activity action=feedback和item_results逐题回填item_id、原始answer、score、feedback。保持客观评分不变，说明是参考评分。`,
              ask,
            );
          });
          body.append(ask);
        }
      }
    } else if (kind === "review_queue") {
      const r = record.analysis;
      note(`当前会话：${r.total}道待巩固，${r.due}道到期。只有隔天独立复测通过才确认巩固。`);
      body.append(
        button(state.dueOnly ? "查看全部错题" : "只看到期错题", () =>
          update({ dueOnly: !state.dueOnly }, true),
        ),
        button("刷新", () => {
          void view.load(true);
        }),
      );
      if (!r.items.length) {
        note(
          state.dueOnly ? "当前没有到期错题，可以查看全部错题提前练习。" : "当前还没有待巩固错题。",
        );
      }
      for (const item of r.items) {
        const row = node("article", "pinkie-practice-review");
        row.append(
          node("strong", "", item.question),
          node("p", "", `原答：${item.answerText}`),
          node("p", "", `错因：${item.errorType || item.result?.feedback || "待进一步分析"}`),
          node(
            "small",
            "",
            `${item.hintUsed ? "用过提示" : "未用提示"} · ${item.practicePassedBy ? "已同日练过，等待延迟复测" : "待练习"} · ${item.nextRetestAt ? new Date(item.nextRetestAt).toLocaleString() : "未安排"}`,
          ),
        );
        const retry = button("换题复测", async () => {
          await requestTeacher(
            `我选择复测这道错题，请出一道检验同一错因的新题，不直接重复答案。原作答ID: ${item.id}\n原题: ${item.question}\n真实原答: ${item.answerText}\n错因: ${item.errorType || item.result?.feedback || ""}\n请用learning_activity present，retry_of=${item.id}，先让我独立作答，记录是否用提示。`,
            retry,
          );
        });
        row.append(retry);
        body.append(row);
      }
      if (r.hasMore) {
        note("本次显示最早的30道；完成复测后刷新继续。");
      }
    }
  }

  return { render, cleanup };
}
