/**
 * Native Learning Practice catalog, word counter, and interactive practice
 * view renderer (migrated from `laolao-learning-practice.js`).
 *
 * Covers C program / memory lab, math check, circuit/network labs, English
 * reading/writing, mock exams, and review queue with full dependency injection
 * and zero `window.__*` globals.
 */

export const LEARNING_PRACTICE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  c_program: "C语言",
  memory_lab: "指针内存图",
  circuit_lab: "电路",
  network_lab: "网络",
  math_check: "数学",
  english_reading: "英语阅读",
  english_writing: "英语写作",
  review_queue: "错题复习",
});

export const LEARNING_PRACTICE_PAPERS: Readonly<Record<string, string>> = Object.freeze({
  pro: "专业综合 300 分",
  ee: "电工电子卷",
  c: "C语言卷",
  net: "计网卷",
  math: "数学卷",
  en: "英语卷",
});

export type PracticeLabEntry = readonly [
  label: string,
  spec: readonly [kind: string, visual: Record<string, unknown>],
];

const concept = (name: string): readonly [string, Record<string, unknown>] => [
  "concept_lab",
  { concept: name },
];

export const LEARNING_PRACTICE_LABS: readonly (readonly [string, readonly PracticeLabEntry[]])[] =
  Object.freeze([
    [
      "电工电子",
      [
        ["欧姆定律", concept("ohm")],
        ["串联分压", concept("series_divider")],
        ["并联分流", concept("parallel_divider")],
        ["RC 暂态", concept("rc_transient")],
        ["RL 暂态", concept("rl_transient")],
        ["正弦量", concept("sine_ac")],
        ["RLC 谐振", concept("rlc_series")],
        ["整流滤波", concept("rectifier")],
        ["三极管工作点", concept("bjt_bias")],
        ["比例运放", concept("opamp")],
        ["逻辑函数", ["logic_lab", { expression: "AB + A'C + BC" }]],
        ["JK 触发器", ["timing_lab", { device: "jk" }]],
        ["计数器", ["timing_lab", { device: "counter", bits: 3, clocks: 10 }]],
      ],
    ],
    [
      "高数",
      [
        ["重要极限", concept("limit")],
        ["导数与切线", concept("derivative")],
        ["定积分", concept("integral")],
        ["微分方程", concept("ode")],
      ],
    ],
    [
      "计算机网络",
      [
        ["子网划分", concept("subnet")],
        ["三次握手", ["sequence_lab", { template: "tcp_handshake" }]],
        ["四次挥手", ["sequence_lab", { template: "tcp_close" }]],
        ["DNS 解析", ["sequence_lab", { template: "dns_query" }]],
        ["访问网页", ["sequence_lab", { template: "http_request" }]],
      ],
    ],
  ]);

export function countEnglishWords(value: string): number {
  return (String(value ?? "").match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g) ?? []).length;
}

export function formatMockExamCountdown(
  deadlineMs: number,
  nowMs = Date.now(),
): {
  seconds: number;
  label: string;
} {
  const seconds = Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
  const mins = Math.floor(seconds / 60);
  const secs = String(seconds % 60).padStart(2, "0");
  return { seconds, label: `剩余 ${mins}:${secs}` };
}

// Use the projected line: SVG y increases downwards, and distinct samples
// can round to the same plotted coordinate.
function practiceWaveTrend(points: ReadonlyArray<{ x: number; y: number }>): string {
  if (points.length < 2) {
    return "";
  }
  let rises = false;
  let falls = false;
  for (let i = 1; i < points.length; i++) {
    const previous = points[i - 1];
    const current = points[i];
    if (!previous || !current || current.x <= previous.x) {
      return "";
    }
    rises ||= current.y < previous.y;
    falls ||= current.y > previous.y;
  }
  if (rises && falls) {
    return "有升有降";
  }
  return rises ? "上升" : falls ? "下降" : "水平";
}

export function plotPracticeSamplesSvg(
  samples: ReadonlyArray<{ x: number; y: number }>,
  doc: Document = document,
): { svg: SVGSVGElement; caption: string } {
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 400 150");
  svg.setAttribute("role", "img");
  const maxX = samples[samples.length - 1]?.x || 1;
  const maxY = Math.max(1, ...samples.map((p) => Math.abs(p.y)));
  const points = samples.map(({ x, y }) => ({
    x: 30 + (x / maxX) * 350,
    y: 75 - (y / maxY) * 60,
  }));
  const axes = "RC充电曲线，横轴时间、纵轴电容电压";
  const trend = samples.every(({ x, y }) => Number.isFinite(x) && x >= 0 && Number.isFinite(y))
    ? practiceWaveTrend(points)
    : "";
  svg.setAttribute("aria-label", trend ? `${axes}，走势：${trend}` : axes);
  svg.classList.add("pinkie-practice-wave");
  const path = doc.createElementNS(ns, "path");
  path.setAttribute("d", points.map(({ x, y }, i) => `${i ? "L" : "M"}${x},${y}`).join(" "));
  path.setAttribute("class", "pinkie-il-curve");
  svg.append(path);
  return {
    svg,
    caption: `0 – ${maxX.toPrecision(4)}秒 · 电压范围±${maxY.toPrecision(4)}V`,
  };
}

export interface LearningPracticeDialogOptions {
  rpc: <T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ) => Promise<T>;
  mountInline: (payload: unknown, slot: HTMLElement) => void;
  document?: Document;
}

export interface LearningPracticeDialogController {
  open: (sessionKey: string) => Promise<HTMLDialogElement>;
  close: () => void;
  isOpen: () => boolean;
}

export function createLearningPracticeDialog(
  options: LearningPracticeDialogOptions,
): LearningPracticeDialogController {
  const doc = options.document ?? document;
  let dialog: HTMLDialogElement | null = null;

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const n = doc.createElement(tag);
    if (cls) {
      n.className = cls;
    }
    if (text !== undefined) {
      n.textContent = text;
    }
    return n;
  };

  const action = (label: string, fn: () => void): HTMLButtonElement => {
    const n = el("button", "pinkie-il-button", label);
    n.type = "button";
    n.addEventListener("click", fn);
    return n;
  };

  async function open(sessionKey: string): Promise<HTMLDialogElement> {
    if (!sessionKey.startsWith("agent:learning:")) {
      throw new Error("请先进入学习会话");
    }
    if (dialog?.isConnected) {
      dialog.focus();
      return dialog;
    }
    const previousFocus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
    const currentDialog = (dialog = el("dialog", "pinkie-practice-dialog"));
    const head = el("header", "pinkie-il-header");
    const status = el("p", "pinkie-il-source");
    const tabs = el("nav", "pinkie-il-items");
    const slot = el("div", "pinkie-practice-slot");

    head.append(
      el("strong", "", "练习与实验"),
      action("关闭", () => currentDialog.close?.()),
    );
    currentDialog.append(head, tabs, status, slot);
    doc.body.append(currentDialog);

    let generation = 0;
    const show = async (
      kind: string,
      ref?: Record<string, unknown> | null,
      visual?: Record<string, unknown>,
    ): Promise<void> => {
      const gen = ++generation;
      status.textContent = "正在准备…";
      try {
        const data = ref
          ? { inline: ref }
          : await options.rpc<{ inline: unknown }>("pinkie.learning.practice.open", {
              sessionKey,
              kind,
              ...(visual ? { visual } : {}),
            });
        if (gen !== generation || !currentDialog.isConnected) {
          return;
        }
        options.mountInline(data.inline, slot);
        status.textContent = "操作和草稿会保存在本机会话中";
      } catch (error) {
        if (gen === generation) {
          status.textContent = error instanceof Error ? error.message : String(error);
        }
      }
    };

    for (const [kind, label] of Object.entries(LEARNING_PRACTICE_LABELS)) {
      tabs.append(action(label, () => void show(kind)));
    }
    for (const [group, items] of LEARNING_PRACTICE_LABS) {
      const nav = el("nav", "pinkie-il-items pinkie-practice-labs");
      nav.setAttribute("aria-label", `${group}实验`);
      nav.append(el("span", "pinkie-practice-group", group));
      for (const [label, [kind, visual]] of items) {
        nav.append(action(label, () => void show(kind, null, visual)));
      }
      currentDialog.insertBefore(nav, status);
    }
    const paperTabs = el("nav", "pinkie-il-items");
    paperTabs.setAttribute("aria-label", "专升本模拟卷");
    for (const [paper, label] of Object.entries(LEARNING_PRACTICE_PAPERS)) {
      paperTabs.append(action(label, () => void show("mock_exam", null, { bank: { paper } })));
    }
    currentDialog.insertBefore(paperTabs, status);

    const recent = el("select", "pinkie-il-answer");
    recent.setAttribute("aria-label", "恢复最近练习");
    const placeholder = el("option", "", "恢复最近练习…");
    placeholder.value = "";
    recent.append(placeholder);
    currentDialog.insertBefore(recent, slot);

    let references: Array<{ id: string; kind: string; title: string }> = [];
    recent.addEventListener("change", () => {
      const ref = references.find((r) => r.id === recent.value);
      if (ref) {
        void show(ref.kind, ref);
      }
    });

    currentDialog.addEventListener(
      "close",
      () => {
        generation++;
        currentDialog.remove();
        if (dialog === currentDialog) {
          dialog = null;
        }
        if (previousFocus?.isConnected) {
          previousFocus.focus({ preventScroll: true });
        }
      },
      { once: true },
    );

    currentDialog.addEventListener("click", (event) => {
      if (event.target !== currentDialog) {
        return;
      }
      const r = currentDialog.getBoundingClientRect();
      if (
        event.clientX < r.left ||
        event.clientX > r.right ||
        event.clientY < r.top ||
        event.clientY > r.bottom
      ) {
        currentDialog.close?.();
      }
    });

    // The modal opens below the app top bar instead of over its pills (cle-core#550 review).
    const bar = doc.querySelector(".topbar")?.getBoundingClientRect();
    if (bar && bar.bottom > 0) {
      currentDialog.style.setProperty("--pinkie-practice-top", `${Math.round(bar.bottom)}px`);
    }
    if (typeof currentDialog.showModal === "function") {
      currentDialog.showModal();
    } else {
      currentDialog.setAttribute("open", "");
    }

    void options
      .rpc<{ items?: Array<{ id: string; kind: string; title: string }> }>(
        "pinkie.learning.practice.list",
        { sessionKey },
      )
      .then((result) => {
        if (!currentDialog.isConnected) {
          return;
        }
        references = result.items ?? [];
        for (const r of references) {
          const opt = el("option", "", r.title);
          opt.value = r.id;
          recent.append(opt);
        }
      })
      .catch(() => {});

    status.textContent = "选择练习类型，或恢复最近练习";
    return currentDialog;
  }

  return {
    open,
    close: () => {
      if (dialog) {
        if (typeof dialog.close === "function") {
          dialog.close();
        } else {
          dialog.remove();
          dialog = null;
        }
      }
    },
    isOpen: () => Boolean(dialog?.isConnected),
  };
}
