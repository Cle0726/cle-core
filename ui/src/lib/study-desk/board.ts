/**
 * Native Study Desk learning board view
 * (migrated from `laolao-study-desk-board.js`).
 *
 * Renders metrics, mastery star tracks, pace projection SVG chart, model
 * diagnostics with inline evidence tooltips, plan adoption, and recent
 * undoable receipts. Pure dependency injection, zero `window.__*` globals.
 */
import type {
  StudyDeskMotionTween,
  StudyDeskViewContext,
  StudyDeskViewHandle,
  StudyDeskViewSpec,
} from "./types.ts";

const SVG_NS = "http://www.w3.org/2000/svg";

export const BOARD_EVIDENCE_FIELDS: Readonly<Record<string, string>> = Object.freeze({
  date: "日期",
  minutes: "专注分钟",
  answered: "作答",
  correct: "答对",
  reviews: "复习",
  attempts: "作答",
  independent: "独立答对",
  hinted: "看过提示",
  count: "次数",
  unresolved: "待复测",
  done: "已复习",
  backlog: "到期积压",
  total: "考点",
  lit: "点亮",
  mastered: "掌握",
  weak: "薄弱",
  daysLeft: "距考试天数",
  lastActivityAt: "最后记录",
  daysIdle: "无记录天数",
});

export function coerceBoardNumber(value: unknown): number {
  return value != null && Number.isFinite(Number(value)) ? Number(value) : 0;
}

export function boardDayDiff(startIsoDate: string, endIsoDate: string): number {
  return (
    (Date.parse(`${endIsoDate}T00:00:00Z`) - Date.parse(`${startIsoDate}T00:00:00Z`)) / 86_400_000
  );
}

export function formatBoardShortDate(isoDate?: string | null): string {
  return isoDate ? `${isoDate.slice(5).replace("-", " 月 ")} 日` : "尚无法推算";
}

export function computeBeijingBoardMeta(nowMs = Date.now()): {
  week: number;
  kickerFor: (range: string) => string;
} {
  const bj = new Date(nowMs + 8 * 3_600_000);
  const md = (d: Date): string => `${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日`;
  const span = (days: number): string => {
    const from = new Date(bj.getTime() - (days - 1) * 86_400_000);
    return `${md(from)} – ${from.getUTCMonth() === bj.getUTCMonth() ? `${bj.getUTCDate()} 日` : md(bj)}`;
  };
  const d = new Date(Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const week = Math.ceil(((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
  const kickerFor = (value: string): string =>
    (
      ({
        "7d": `最近 7 天 · ${span(7)}`,
        "30d": `最近 30 天 · ${span(30)}`,
        all: "从开始到今天",
      }) as Record<string, string>
    )[value] ?? "";
  return { week, kickerFor };
}

export function renderPlainBoardHeadline(
  root: HTMLElement,
  value: unknown,
  doc: Document = document,
): void {
  const template = doc.createElement("template");
  template.innerHTML = String(value ?? "");
  const append = (parent: Node, source: Node): void => {
    for (const node of Array.from(source.childNodes)) {
      if (node.nodeType === 3) {
        parent.appendChild(doc.createTextNode(node.textContent ?? ""));
      } else if (node.nodeName === "EM") {
        const mark = doc.createElement("em");
        mark.className = "pk-hl";
        append(mark, node);
        parent.appendChild(mark);
      } else if (!["SCRIPT", "STYLE"].includes(node.nodeName)) {
        append(parent, node);
      }
    }
  };
  root.replaceChildren();
  append(root, template.content);
}

export function createBoardSparkline(
  values: readonly unknown[] | undefined,
  doc: Document = document,
): SVGSVGElement {
  const svg = (tag: string, attrs: Record<string, string | number> = {}): SVGElement => {
    const node = doc.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    return node;
  };
  const data = (values ?? []).map(coerceBoardNumber);
  const graph = svg("svg", {
    viewBox: "0 0 100 26",
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  }) as SVGSVGElement;
  if (!data.length) {
    return graph;
  }
  const min = Math.min(...data);
  const max = Math.max(...data);
  const points: Array<[number, number]> = data.map((v, i) => [
    data.length === 1 ? 100 : (i / (data.length - 1)) * 100,
    24 - ((v - min) / (max - min || 1)) * 20,
  ]);
  graph.append(
    svg("path", {
      d: points.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" "),
      fill: "none",
      stroke: "var(--ink-3)",
      "stroke-width": 1.4,
      "vector-effect": "non-scaling-stroke",
    }),
    svg("circle", {
      cx: points[points.length - 1][0],
      cy: points[points.length - 1][1],
      r: 2.6,
      fill: "var(--pink)",
    }),
  );
  return graph;
}

interface BoardMetricsPayload {
  minutes?: { total?: number; delta?: number | null; series?: number[] };
  answered?: { total?: number; independentRate?: number | null; series?: number[] };
  reviews?: { done?: number; backlog?: number; series?: number[] };
  streak?: { current?: number; best?: number; series?: number[] };
  learning?: {
    total?: number;
    learned?: number;
    practiced?: number;
    mastered?: number;
    learnedNotPracticed?: number;
  };
  pace?: BoardPacePayload | null;
}

interface BoardPacePayload {
  lit: number;
  total: number;
  startDate: string;
  examDate: string;
  projectedDate?: string | null;
  ratePerDay?: number;
  daysEarly?: number;
  history?: Array<[number, number]>;
}

interface BoardEvidenceRow {
  id: string;
  label: string;
  values: Record<string, unknown>;
}

interface BoardInsightPayload {
  status?: string;
  autoSkipped?: boolean;
  error?: string;
  generatedAt?: number;
  ms?: number;
  model?: { name?: string };
  usage?: { total?: number | null };
  insightStale?: boolean;
  headline?: string;
  digest?: { rows?: BoardEvidenceRow[] };
  findings?: Array<{ text: string; evidence?: string[] }>;
  plan?: {
    id: string;
    text: string;
    items?: Array<{ kind?: string; k?: string; i?: number; text?: string; title?: string }>;
  };
}

interface BoardReceiptItem {
  receiptId: string;
  by?: string;
  title?: string;
  text?: string;
  action?: string;
  undone?: boolean;
  undoable?: boolean;
}

export function mountStudyDeskBoard(
  root: HTMLElement,
  ctx: StudyDeskViewContext,
  options: { document?: Document; window?: Window; now?: () => number } = {},
): StudyDeskViewHandle {
  const doc = options.document ?? document;
  const win = options.window ?? window;
  let alive = true;
  let revision = 0;
  let range = ctx.pane?.state.boardRange ?? "7d";
  let insight: BoardInsightPayload | null = null;
  let digest: { rows?: BoardEvidenceRow[] } | null = null;

  const animations = new Set<StudyDeskMotionTween>();
  const motion = ctx.motion ?? {};
  const key = typeof ctx.sessionKey === "function" ? ctx.sessionKey() : ctx.sessionKey;

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string | number,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text != null) {
      node.textContent = String(text);
    }
    return node;
  };

  const svg = (
    tag: string,
    attrs: Record<string, string | number> = {},
    text?: string | number,
  ): SVGElement => {
    const node = doc.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    if (text != null) {
      node.textContent = String(text);
    }
    return node;
  };

  const request = <T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 45_000,
  ): Promise<T> =>
    ctx.request<T>(`pinkie.learning.desk.${method}`, { sessionKey: key, ...params }, timeoutMs);

  const animate = (tween: StudyDeskMotionTween | undefined): StudyDeskMotionTween | undefined => {
    if (tween) {
      animations.add(tween);
    }
    return tween;
  };
  const stopMotion = (): void => {
    for (const tween of animations) {
      tween.kill?.();
    }
    animations.clear();
  };

  root.classList.add("pinkie-desk-board");
  root.replaceChildren();

  const { week, kickerFor } = computeBeijingBoardMeta((options.now ?? Date.now)());
  const top = el("div", "b-top");
  const title = el("h2", "b-title", "学习看板");
  const ranges = el("div", "b-ranges pk-seg");
  ranges.setAttribute("aria-label", "统计范围");
  const kicker = el("div", "pk-kicker b-kicker");
  const heading = el("div", "b-heading");
  heading.append(kicker, title);

  const model = el("div", "b-model");
  const chip = el("span", "b-model-chip", "正在连接内置模型");
  const refresh = el("button", "b-refresh", "重新分析");
  refresh.type = "button";
  const refreshIcon = ctx.icon?.("refresh-cw", { size: "xs" });
  if (refreshIcon) {
    refresh.prepend(refreshIcon);
  }
  model.append(chip, refresh);
  top.append(heading, ranges, model);

  const headline = el("div", "b-headline");
  headline.setAttribute("role", "status");
  headline.setAttribute("aria-live", "polite");

  const metrics = el("div", "b-metrics");
  const learning = el("section", "b-learning");
  const pace = el("section", "b-pace");
  const diag = el("section", "b-diag");
  pace.append(
    el("h3", "", "备考节奏 · 专升本"),
    el("p", "b-sub", "已点亮的考点和需要的进度，由程序计算"),
  );
  const chart = el("div", "b-chart");
  const paceNote = el("p", "b-pace-note");
  pace.append(chart, paceNote);

  diag.append(
    el("h3", "", "碧琪的诊断"),
    el("p", "b-sub", "内置模型读了账本和作答记录，每条都附依据"),
  );
  const lens = el("img", "pk-sticker b-sticker");
  lens.src = ctx.sticker?.("board-magnifier") ?? "";
  lens.alt = "";
  lens.setAttribute("aria-hidden", "true");
  diag.append(lens);

  const findings = el("div", "b-findings");
  const adoptRow = el("div", "b-adopt-row");
  const adopt = el("button", "b-adopt", "采纳为明天的计划");
  const adoptMsg = el("small", "", "会写进学习约定");
  adopt.type = "button";
  adopt.disabled = true;
  adoptRow.append(adopt, adoptMsg);
  diag.append(findings, adoptRow);

  root.append(
    top,
    headline,
    metrics,
    learning,
    pace,
    diag,
    el("div", "pk-pageno", `第 ${week} 周`),
  );

  const buttons = (
    [
      ["7d", "最近 7 天"],
      ["30d", "30 天"],
      ["all", "全部"],
    ] as const
  ).map(([value, label]) => {
    const button = el("button", "", label);
    button.type = "button";
    button.dataset.range = value;
    button.addEventListener("click", () => {
      if (range === value) {
        return;
      }
      range = value;
      if (ctx.pane) {
        ctx.pane.state.boardRange = range;
      }
      void load();
    });
    ranges.append(button);
    return button;
  });

  const skeleton = (container: HTMLElement, lines = 3): void => {
    container.replaceChildren();
    const skel = el("div", "b-skeleton");
    skel.setAttribute("aria-label", "正在分析");
    for (let i = 0; i < lines; i++) {
      skel.append(el("i"));
    }
    container.append(skel);
  };

  const countUp = (node: HTMLElement, value: number): void => {
    node.dataset.count = String(value);
    node.textContent = String(value);
    if (motion.reduced || !motion.gsap) {
      return;
    }
    const state = { value: 0 };
    animate(
      motion.gsap.to(state, {
        value,
        duration: 0.9,
        ease: "power2.out",
        onUpdate() {
          if (alive && node.isConnected) {
            node.textContent = String(Math.round(state.value));
          }
        },
      }),
    );
  };

  function renderMetrics(data: BoardMetricsPayload | null | undefined): void {
    const minutes = data?.minutes ?? {};
    const answered = data?.answered ?? {};
    const reviews = data?.reviews ?? {};
    const streak = data?.streak ?? {};
    const series = (value: unknown): number[] =>
      Array.isArray(value) ? value.map(coerceBoardNumber) : [];
    const rate =
      answered.independentRate == null ? null : coerceBoardNumber(answered.independentRate);
    const delta = minutes.delta == null ? null : coerceBoardNumber(minutes.delta);

    const entries: Array<[string, number | undefined, string, string, number[]]> = [
      [
        "专注",
        minutes.total,
        "分钟",
        delta == null
          ? "暂无上一周期对比"
          : `比上期${delta >= 0 ? "多" : "少"} ${Math.round(Math.abs(delta) * 100)}%`,
        series(minutes.series),
      ],
      [
        "作答",
        answered.total,
        "题",
        rate == null ? "暂无可判断的作答" : `独立正确 ${Math.round(rate * 100)}%`,
        series(answered.series),
      ],
      [
        "复习",
        reviews.done,
        "张",
        `积压 ${coerceBoardNumber(reviews.backlog)} 张`,
        series(reviews.series),
      ],
      [
        "连续",
        streak.current,
        "天",
        `历史最佳 ${coerceBoardNumber(streak.best)} 天`,
        series(streak.series),
      ],
    ];

    metrics.replaceChildren();
    for (const [label, value, unit, note, points] of entries) {
      const metric = el("div", "b-metric");
      const big = el("div", "b-metric-number");
      const counter = el("span", "b-counter");
      const small = el("span", "b-unit", unit);
      big.append(counter, small);
      metric.append(
        el("small", "", label),
        big,
        el("div", "b-delta", note),
        createBoardSparkline(points, doc),
      );
      metrics.append(metric);
      countUp(counter, coerceBoardNumber(value));
    }

    learning.replaceChildren();
    if (data?.learning && typeof data.learning === "object") {
      const progress = data.learning;
      learning.append(el("h3", "", "学习进度"));
      const stateKindMap: Record<string, string> = {
        learned: "half",
        practiced: "full",
        mastered: "gold",
      };
      for (const [field, label] of [
        ["learned", "已学"],
        ["practiced", "已练"],
        ["mastered", "已掌握"],
      ] as const) {
        const row = el("div", "b-learning-row");
        const track = el("div", "b-learning-track");
        row.dataset.state = field;
        const total = Math.max(0, coerceBoardNumber(progress.total));
        const val = Math.max(0, coerceBoardNumber(progress[field]));
        const lit = val ? Math.max(1, Math.round(Math.min(1, total ? val / total : 0) * 12)) : 0;
        if (ctx.deskKit) {
          track.append(
            ctx.deskKit.stars(
              Array.from({ length: 12 }, (_, idx) => (idx < lit ? stateKindMap[field] : "")),
            ),
          );
        }
        track.setAttribute("role", "progressbar");
        track.setAttribute("aria-label", label);
        track.setAttribute("aria-valuenow", String(Math.min(val, total)));
        track.setAttribute("aria-valuemin", "0");
        track.setAttribute("aria-valuemax", String(total));
        row.append(el("span", "", label), track, el("b", "", `${val} / ${total}`));
        learning.append(row);
      }
      if (coerceBoardNumber(progress.learnedNotPracticed) > 0) {
        const reminder = el(
          "p",
          "b-learning-reminder",
          `有 ${coerceBoardNumber(progress.learnedNotPracticed)} 个考点学了还没练`,
        );
        const practice = el("button", "b-text-button", "去练");
        practice.type = "button";
        const chevron = ctx.icon?.("chevron-right", { size: "xs" });
        if (chevron) {
          practice.append(chevron);
        }
        practice.addEventListener("click", () => {
          practice.disabled = true;
          void request<{
            mastery?: {
              subjects?: Array<{
                chapters?: Array<{ k: string; items: Array<{ i: number; state?: string }> }>;
              }>;
            };
          }>("today")
            .then(async (today) => {
              if (!alive) {
                return;
              }
              for (const subject of today.mastery?.subjects ?? []) {
                for (const chapter of subject.chapters ?? []) {
                  const item = chapter.items.find((entry) => entry.state === "learned");
                  if (item && ctx.startSet) {
                    await ctx.startSet({ chapter: chapter.k, item: item.i, size: 4 });
                    return;
                  }
                }
              }
              ctx.go("today");
            })
            .catch(() => {
              if (alive) {
                practice.textContent = "重试去练";
              }
            })
            .finally(() => {
              practice.disabled = false;
            });
        });
        reminder.append(practice);
        learning.append(reminder);
      }
    }
  }

  function renderPace(data: BoardPacePayload | null | undefined): void {
    chart.replaceChildren();
    if (!data || typeof data !== "object") {
      const empty = el("div", "b-chart-empty");
      const nap = el("img", "pk-sticker");
      const say = el("div");
      nap.src = ctx.sticker?.("asleep") ?? "";
      nap.alt = "";
      nap.setAttribute("aria-hidden", "true");
      say.append(el("p", "pk-note", "先告诉我两场考试的日期，我才能帮你排节奏哦。"));
      const setup = el("button", "b-text-button pk-link", "去今日页设置日期");
      setup.type = "button";
      setup.addEventListener("click", () => ctx.go("today"));
      say.append(setup);
      empty.append(nap, say);
      chart.append(empty);
      paceNote.textContent = "两场考试的准确日期待确认。";
      return;
    }
    const graph = svg("svg", {
      viewBox: "0 0 640 236",
      role: "img",
      "aria-label": `已点亮 ${data.lit} / ${data.total} 个考点；${data.projectedDate ? `预计 ${data.projectedDate}` : "证据不足，暂不推算"}`,
    });
    const history = data.history ?? [];
    const elapsed = history[history.length - 1]?.[0] ?? 0;
    const examDay = boardDayDiff(data.startDate, data.examDate);
    const projectedDay = data.projectedDate ? boardDayDiff(data.startDate, data.projectedDate) : 0;
    const span = Math.max(1, examDay, projectedDay, elapsed);
    const X = (d: number): number => 24 + (d / span) * 600;
    const Y = (v: number): number => 194 - (coerceBoardNumber(v) / Math.max(1, data.total)) * 180;

    for (const v of [0, Math.round(data.total / 2), data.total]) {
      graph.append(
        svg("line", { x1: 24, x2: 624, y1: Y(v), y2: Y(v), stroke: "var(--hair)" }),
        svg(
          "text",
          { x: 16, y: Y(v) + 4, fill: "var(--ink-3)", "font-size": 10, "text-anchor": "end" },
          v,
        ),
      );
    }
    if (examDay > 0) {
      graph.append(
        svg("line", {
          x1: X(0),
          x2: X(examDay),
          y1: Y(0),
          y2: Y(data.total),
          stroke: "var(--ink-3)",
          "stroke-dasharray": "3 5",
        }),
        svg(
          "text",
          { x: X(examDay), y: 5, fill: "var(--ink)", "font-size": 11, "text-anchor": "end" },
          "专升本",
        ),
      );
    }
    for (let i = 0; i <= 4; i++) {
      const d = Math.round((i * span) / 4);
      const dateStr = new Date(Date.parse(`${data.startDate}T00:00:00Z`) + d * 86_400_000)
        .toISOString()
        .slice(0, 10);
      graph.append(
        svg(
          "text",
          {
            x: X(d),
            y: 218,
            fill: "var(--ink-3)",
            "font-size": 10,
            "text-anchor": i === 4 ? "end" : "start",
          },
          dateStr.slice(5).replace("-", "/"),
        ),
      );
    }
    if (data.projectedDate && (data.ratePerDay ?? 0) > 0) {
      graph.append(
        svg("line", {
          x1: X(elapsed),
          x2: X(projectedDay),
          y1: Y(data.lit),
          y2: Y(data.total),
          stroke: "var(--pink)",
          "stroke-width": 2,
          "stroke-dasharray": "1 6",
          "stroke-linecap": "round",
        }),
      );
    }
    const line = svg("path", {
      d: history.map(([d, v], idx) => `${idx ? "L" : "M"}${X(d)} ${Y(v)}`).join(" "),
      fill: "none",
      stroke: "var(--ink)",
      "stroke-width": 2.2,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    });
    graph.append(
      line,
      svg("circle", { cx: X(elapsed), cy: Y(data.lit), r: 5, fill: "var(--pink)" }),
      svg(
        "text",
        {
          x: Math.min(540, X(elapsed) + 12),
          y: Y(data.lit) - 10,
          fill: "var(--ink)",
          "font-size": 12,
        },
        `今天 · ${data.lit} 个`,
      ),
    );
    chart.append(graph);
    animate(motion.drawIn?.(line));
    const daysEarly = data.daysEarly ?? 0;
    paceNote.textContent = data.projectedDate
      ? `按现在每天 ${coerceBoardNumber(data.ratePerDay).toFixed(1)} 个的速度，预计 ${formatBoardShortDate(data.projectedDate)}点亮全部考点，${daysEarly >= 0 ? "比考试早" : "比考试晚"} ${Math.abs(daysEarly)} 天。`
      : "还没有独立点亮的考点，先积累证据，再推算完成时间。";
  }

  function evidenceButton(id: string, rows: readonly BoardEvidenceRow[]): HTMLButtonElement {
    const row = rows.find((item) => item.id === id);
    const button = el("button", "b-evidence", id);
    button.type = "button";
    const description = row
      ? `${row.label}：${Object.entries(row.values)
          .filter(([k]) => Boolean(BOARD_EVIDENCE_FIELDS[k]))
          .map(([k, v]) => `${BOARD_EVIDENCE_FIELDS[k]} ${v == null ? "未设置" : String(v)}`)
          .join("；")}`
      : "本次摘要中没有这条依据";
    button.setAttribute("aria-label", `依据 ${id}，${description}`);
    const tooltip = el("span", "b-evidence-tip", description);
    tooltip.setAttribute("role", "tooltip");
    button.append(tooltip);
    return button;
  }

  function renderInsight(result: BoardInsightPayload): void {
    insight = result;
    findings.replaceChildren();
    adopt.disabled = true;
    adopt.textContent = "采纳为明天的计划";
    const time = result.generatedAt
      ? new Intl.DateTimeFormat("zh-CN", {
          timeZone: "Asia/Shanghai",
          hour: "2-digit",
          minute: "2-digit",
        }).format(result.generatedAt)
      : "";
    const tokens = result.usage?.total;
    chip.textContent = [
      result.autoSkipped ? "等待手动分析" : result.model?.name || "模型暂不可用",
      time,
      (result.ms ?? 0) > 0 ? `用时 ${((result.ms ?? 0) / 1000).toFixed(1)} 秒` : "",
      tokens == null ? "用量未返回" : `${Number(tokens).toLocaleString()} tokens`,
      result.insightStale ? "数据已更新" : result.status === "cached" ? "已缓存" : "",
    ]
      .filter(Boolean)
      .join(" · ");

    if (!["ok", "cached"].includes(result.status ?? "")) {
      headline.textContent = result.autoSkipped ? "这个范围还没分析" : "这次没分析成功";
      findings.append(el("p", "b-failure", result.error || "程序统计仍可查看，稍后再试一次。"));
      const retry = el("button", "b-text-button", "重试");
      retry.type = "button";
      retry.addEventListener("click", () => void load(true));
      findings.append(retry);
      adoptMsg.textContent = "分析成功后再安排明天。";
      return;
    }

    renderPlainBoardHeadline(headline, result.headline || "先看看这段时间留下的学习证据。", doc);
    animate(motion.splitIn?.(headline));
    const rows = result.digest?.rows ?? digest?.rows ?? [];
    (result.findings ?? []).forEach((finding, index) => {
      const item = el("div", "b-finding");
      const body = el("div");
      const refs = el("div", "b-references");
      refs.append(el("span", "", "依据 "));
      for (const id of finding.evidence ?? []) {
        refs.append(evidenceButton(id, rows));
      }
      body.append(el("p", "", finding.text), refs);
      item.append(el("span", "b-no", index + 1), body);
      findings.append(item);
    });

    if (result.plan) {
      const plan = el("div", "b-finding b-plan");
      const mark = el("span", "b-no");
      const calIcon = ctx.icon?.("calendar-check", { size: "sm" });
      if (calIcon) {
        mark.append(calIcon);
      }
      plan.append(mark, el("p", "", result.plan.text));
      findings.append(plan);
      adopt.disabled = false;
      for (const item of result.plan.items ?? []) {
        if (item.kind === "learn") {
          const local = ctx.local?.();
          const subjects = local?.today?.mastery?.subjects ?? [];
          const chapter = subjects.flatMap((s) => s.chapters ?? []).find((ch) => ch.k === item.k);
          const text =
            item.text ||
            item.title ||
            chapter?.items?.find((p) => p.i === item.i)?.text ||
            `${item.k ?? ""} · 考点 ${Number(item.i ?? 0) + 1}`;
          findings.append(el("p", "b-plan-learn", `学 · ${text}`));
        }
      }
    }
    adoptMsg.textContent = result.insightStale
      ? "数据有更新，可重新分析后再采纳。"
      : "会写进学习约定，明早按约定时间提醒。";
  }

  const failText = (error: unknown, fallback: string): string => {
    if (
      error instanceof TypeError ||
      error instanceof ReferenceError ||
      error instanceof RangeError
    ) {
      return fallback;
    }
    return error instanceof Error && error.message ? error.message : fallback;
  };

  const metricsFailed = (text: string): void => {
    metrics.replaceChildren(el("p", "b-failure", text));
    learning.replaceChildren();
    chart.replaceChildren();
    paceNote.textContent = "稍后重试。";
  };

  async function load(force = false): Promise<void> {
    const token = ++revision;
    stopMotion();
    refresh.disabled = true;
    root.setAttribute("aria-busy", "true");
    for (const button of buttons) {
      button.setAttribute("aria-pressed", String(button.dataset.range === range));
    }
    kicker.textContent = kickerFor(range);
    skeleton(headline, 1);
    skeleton(findings);
    adopt.disabled = true;
    const requestedRange = range;
    const report = request<BoardInsightPayload>("insight", { range: requestedRange, force }).catch(
      (error: unknown): BoardInsightPayload => ({
        status: "failed",
        error: failText(error, "分析暂时不可用，稍后再试一次。"),
      }),
    );
    const data = await Promise.allSettled([
      request<BoardMetricsPayload>("metrics", { range: requestedRange }),
      request<{ rows?: BoardEvidenceRow[] }>("digest", { range: requestedRange }),
    ]);
    if (!alive || token !== revision) {
      return;
    }
    if (data[0].status === "fulfilled") {
      try {
        renderMetrics(data[0].value);
        renderPace(data[0].value?.pace);
      } catch (error) {
        metricsFailed(failText(error, "统计暂时读不到，稍后重试。"));
      }
    } else {
      metricsFailed(`统计暂时没有读到：${failText(data[0].reason, "稍后重试。")}`);
    }
    digest = data[1].status === "fulfilled" ? data[1].value : null;
    const result = await report;
    if (!alive || token !== revision) {
      return;
    }
    try {
      renderInsight(result && typeof result === "object" ? result : { status: "failed" });
    } catch (error) {
      headline.textContent = "这次没分析成功";
      findings.replaceChildren(
        el("p", "b-failure", failText(error, "程序统计仍可查看，稍后再试一次。")),
      );
    }
    refresh.disabled = false;
    root.setAttribute("aria-busy", "false");
  }

  refresh.addEventListener("click", () => void load(true));
  adopt.addEventListener("click", () => {
    if (!insight?.plan || adopt.disabled) {
      return;
    }
    const planId = insight.plan.id;
    const token = revision;
    adopt.disabled = true;
    adopt.textContent = "正在写入…";
    void request<{ reminderAt?: string }>("adoptPlan", { planId })
      .then((result) => {
        if (!alive || token !== revision) {
          return;
        }
        adopt.textContent = "已采纳";
        adoptMsg.textContent = `明早 ${result.reminderAt ?? ""}，碧琪会按这个计划提醒你。`;
        motion.confettiAt?.(adopt, "small");
      })
      .catch((error: unknown) => {
        if (alive && token === revision) {
          adopt.disabled = false;
          adopt.textContent = "重试采纳";
          adoptMsg.textContent = failText(error, "没有写进学习约定，稍后再试一次。");
        }
      });
  });

  const changes = el("section", "b-receipts");
  changes.append(el("h3", "", "最近改动"));
  root.append(changes);

  const refreshChanges = async (): Promise<void> => {
    try {
      const { receipts = [] } = await ctx.request<{ receipts?: BoardReceiptItem[] }>(
        "pinkie.learning.ref.receipts",
        { recent: true },
      );
      if (!alive || !root.isConnected) {
        return;
      }
      changes.replaceChildren(el("h3", "", "最近改动"));
      if (!receipts.length) {
        changes.append(el("p", "b-sub", "收进手账、采纳计划和更正判分，都会在这里留下回执。"));
      }
      for (const receipt of receipts.slice(0, 8)) {
        const row = el("div", "b-receipt");
        row.append(
          el(
            "span",
            "",
            `${receipt.by === "biqi" ? "碧琪 · " : ""}${receipt.title || receipt.text || receipt.action || ""}`,
          ),
        );
        if (receipt.undone) {
          row.append(el("small", "", "已撤销"));
        } else if (receipt.undoable) {
          const undo = el("button", "b-refresh", "撤销");
          undo.type = "button";
          undo.addEventListener("click", () => {
            undo.disabled = true;
            void ctx
              .request("pinkie.learning.ref.undo", { receiptId: receipt.receiptId })
              .then(() => refreshChanges())
              .catch((error: unknown) => {
                undo.disabled = false;
                undo.textContent = failText(error, "重试撤销");
              });
          });
          row.append(undo);
        }
        changes.append(row);
      }
    } catch (error) {
      if (alive) {
        changes.append(el("p", "b-sub", `改动记录暂时没读到：${failText(error, "稍后重试。")}`));
      }
    }
  };
  void refreshChanges();

  const media =
    typeof win.matchMedia === "function"
      ? win.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
  const onReduce = (): void => {
    if (motion.reduced) {
      stopMotion();
      root.querySelectorAll<HTMLElement>("[data-count]").forEach((node) => {
        node.textContent = node.dataset.count ?? "";
      });
      root.querySelectorAll<SVGPathElement>(".b-chart path").forEach((path) => {
        path.style.strokeDasharray = "none";
        path.style.strokeDashoffset = "0";
      });
    }
  };
  media?.addEventListener?.("change", onReduce);

  void load();

  return {
    unmount(): void {
      alive = false;
      revision++;
      stopMotion();
      media?.removeEventListener?.("change", onReduce);
    },
    pause: stopMotion,
  };
}

export function createStudyDeskBoardViewSpec(
  options: { document?: Document; window?: Window; now?: () => number } = {},
): StudyDeskViewSpec {
  return {
    title: "看板",
    icon: "chart",
    mount: (host, ctx) => mountStudyDeskBoard(host, ctx, options),
  };
}
