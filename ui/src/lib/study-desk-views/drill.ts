/**
 * Study desk spaced-repetition drill player supporting all 16 question modes
 * (look, meet, flip, choice, truefalse, word2meaning, meaning2word, listen,
 * cloze, collocation, pairs, homophonePairs, order, write, spell, dictate).
 * Migrated from legacy `laolao-study-desk-drill.js` into native `cle-core` TypeScript.
 * Zero global `window.__*` mutations, zero `MutationObserver`, zero module-load side effects.
 */

import { createStudyLecture } from "../study-game-modes/game-lecture.ts";
import { createStudyProgress } from "../study-game-modes/game-progress.ts";
import type { RewardController, RewardMotionAdapter, RewardSummary } from "./reward.js";

export type DrillMode =
  | "look"
  | "meet"
  | "flip"
  | "choice"
  | "truefalse"
  | "word2meaning"
  | "meaning2word"
  | "listen"
  | "cloze"
  | "collocation"
  | "pairs"
  | "homophonePairs"
  | "order"
  | "write"
  | "spell"
  | "dictate";

export const DRILL_CHOICE_MODES: ReadonlySet<string> = new Set<DrillMode>([
  "choice",
  "truefalse",
  "word2meaning",
  "meaning2word",
  "listen",
]);

export const DRILL_MODE_LABELS: Record<DrillMode, string> = {
  choice: "单选",
  truefalse: "判断",
  word2meaning: "看词选义",
  meaning2word: "看义选词",
  listen: "听音选择",
  cloze: "填空",
  collocation: "搭配",
  pairs: "配对",
  homophonePairs: "谐音配对",
  order: "排序",
  write: "默写",
  spell: "拼写",
  dictate: "听写",
  flip: "回想",
  look: "认识一下",
  meet: "认识一下",
};

export const DRILL_RETURN_LABELS: Record<string, string> = {
  today: "回营地",
  gamemap: "回地图",
  gamehunt: "回讨伐",
  gameexam: "回考场",
  vocab: "回生词本",
  notes: "回笔记本",
  stage: "回舞台",
};

export interface DrillCardRef {
  book: string;
  noteId?: string;
  wordId?: string;
  recallId?: string;
}

export interface DrillItem {
  itemId: string;
  cardRef?: DrillCardRef;
  mode: DrillMode;
  strength?: number;
  prompt?: string;
  point?: string;
  topic?: string;
  monster?: { topic?: string };
  options?: string[];
  answer?: number | boolean | string | string[] | Array<[number, number]>;
  bank?: string[];
  pairs?: { left: string[]; right: string[] };
  steps?: string[];
  speak?: string;
  judge?: string;
  replay?: boolean;
  reveal?: { question?: string; answer?: string; extra?: string };
}

export interface DrillRoute {
  source?: string;
  scope?: Record<string, unknown> & { ids?: string[]; kind?: string };
  size?: number;
  returnTo?: string;
  task?: string;
  node?: unknown;
  demo?: boolean;
  auto?: boolean;
  force?: boolean;
  quiet?: boolean;
  items?: DrillItem[];
  pending?: number;
  session?: DrillSessionData;
  demoCheer?: Promise<string> | string;
}

export interface DrillSessionData {
  sessionId: string;
  items: DrillItem[];
  pending?: number;
  dueLeft?: number;
  settings?: { size?: number; jarGoal?: number; flipOnly?: boolean; soundDefault?: boolean };
}

export interface DrillAnswerResponse {
  rating?: string;
  stars?: number;
  requeue?: boolean;
}

export interface DrillJudgeResult {
  verdict: "correct" | "partial" | "wrong" | string;
  missing?: string[];
  comment?: string;
}

export interface DrillExplainResult {
  text?: string;
  source?: string;
  error?: string;
}

export interface DrillSavedSnapshot {
  source?: string;
  scope?: DrillRoute["scope"];
  size?: number;
  returnTo?: string;
  task?: string;
  sessionId: string;
  queue: DrillItem[];
  index: number;
  combo: number;
  maxCombo: number;
  stars: number;
  pendingN: number;
  original: number;
  startedAt: number;
  correct: string[];
  first: string[];
  firstRight: string[];
}

export interface DrillGradeResult {
  correct?: boolean;
  learned?: boolean;
  hinted?: boolean;
  verdict?: string;
  yours?: string;
  kind?: "right" | "wrong" | "partial";
  title?: string;
  line?: string;
  missing?: string[];
  answerHtml?: string;
  silent?: boolean;
  shake?: HTMLElement | null;
  after?: () => void;
}

export interface DrillBattleAdapter {
  attach?: (
    root: HTMLElement,
    opts: { route: DrillRoute; top: HTMLElement; stage: HTMLElement },
  ) => DrillBattleSession | null;
}

export interface DrillBattleSession {
  show?: (item: DrillItem, meta: { total: number }) => void;
  strike?: (info: {
    correct: boolean;
    firstTry: boolean;
    learned: boolean;
    partial: boolean;
    ms: number;
  }) => void;
  settled?: (info: {
    response: DrillAnswerResponse;
    combo: number;
    ok: boolean;
    correctCount: number;
    total: number;
  }) => void;
  finish?: (summary: RewardSummary) => void;
  detach?: () => void;
}

export interface DrillContext {
  reward: RewardController;
  motion?: RewardMotionAdapter;
  local?: () => Record<string, unknown>;
  desk?: {
    isFocused?: () => boolean;
    backName?: (dest: string) => string | undefined;
    openBuiltinModel?: () => void;
  };
  battle?: DrillBattleAdapter | null;
  request: <T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    timeout?: number,
  ) => Promise<T>;
  go?: (view: string, opts?: Record<string, unknown>) => void;
  initialRoute?: DrillRoute;
  speechSynthesis?: SpeechSynthesis | null;
}

export interface DrillHandle {
  unmount: () => void;
  keydown: (event: KeyboardEvent) => void;
  pause: () => void;
  resume: () => void;
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) {
    n.className = cls;
  }
  if (text != null) {
    n.textContent = text;
  }
  return n;
}

export function escapeHtml(s: unknown): string {
  const map: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return String(s ?? "").replace(/[&<>"']/g, (c) => map[c] || c);
}

export function normalizeAnswer(s: unknown): string {
  return String(s ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function editDistance(aRaw: string, bRaw: string): number {
  const a = normalizeAnswer(aRaw);
  const b = normalizeAnswer(bRaw);
  if (a === b) {
    return 0;
  }
  if (Math.abs(a.length - b.length) > 1) {
    return 2;
  }
  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    Array<number>(b.length + 1).fill(0),
  );
  for (let i = 0; i <= a.length; i++) {
    dp[i][0] = i;
  }
  for (let j = 0; j <= b.length; j++) {
    dp[0][j] = j;
  }
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[a.length][b.length];
}

export function highlightAnswerHtml(text: string, reduced = false): string {
  return `<span class="pk-hl${reduced ? "" : " pk-anim"}">${escapeHtml(text)}</span>`;
}

export function scopeKey(scope?: unknown): string {
  try {
    return JSON.stringify(scope || null);
  } catch {
    return "";
  }
}

export function isChoiceCorrect(item: DrillItem, index: number | null): boolean {
  if (index === null) {
    return false;
  }
  if (typeof item.answer === "number") {
    return index === item.answer;
  }
  if (typeof item.answer === "boolean") {
    return (index === 0) === item.answer;
  }
  return normalizeAnswer(item.options?.[index]) === normalizeAnswer(item.answer);
}

export function gradeSpellAnswer(
  typed: string,
  expected: string,
  reduced = false,
): Pick<DrillGradeResult, "correct" | "verdict" | "yours" | "kind" | "line" | "answerHtml"> {
  const d = editDistance(typed, expected);
  const verdict = d === 0 ? "correct" : d === 1 ? "partial" : "wrong";
  return {
    correct: verdict === "correct",
    verdict,
    yours: typed,
    kind: verdict === "partial" ? "partial" : verdict === "correct" ? "right" : "wrong",
    line: verdict === "partial" ? "差一个字母。" : undefined,
    answerHtml: highlightAnswerHtml(String(expected), reduced),
  };
}

export function gradeClozeAnswer(
  filled: string[],
  expectedRaw: DrillItem["answer"],
  reduced = false,
): Pick<DrillGradeResult, "correct" | "answerHtml"> {
  const expect = Array.isArray(expectedRaw)
    ? expectedRaw.map(String)
    : expectedRaw != null
      ? [String(expectedRaw)]
      : [];
  const correct =
    expect.length === filled.length &&
    expect.every((word, i) => normalizeAnswer(filled[i]) === normalizeAnswer(word));
  return {
    correct,
    answerHtml: highlightAnswerHtml(expect.join("、"), reduced),
  };
}

export function gradeOrderAnswer(
  picked: string[],
  steps: string[],
  reduced = false,
): Pick<DrillGradeResult, "correct" | "answerHtml"> {
  const correct = steps.length === picked.length && steps.every((step, i) => step === picked[i]);
  return {
    correct,
    answerHtml: highlightAnswerHtml(steps.join(" → "), reduced),
  };
}

export function resolveDrillDestination(route: DrillRoute, localReturnView?: string): string {
  if (route.returnTo) {
    return route.returnTo;
  }
  if (localReturnView && localReturnView !== "drill") {
    return localReturnView;
  }
  if (route.source === "vocab") {
    return "vocab";
  }
  if (route.source === "mixed") {
    return "today";
  }
  return "notes";
}

function makeFixture(mode: DrillMode, fields: Partial<DrillItem>): DrillItem {
  const notesModes: ReadonlySet<DrillMode> = new Set([
    "look",
    "flip",
    "choice",
    "truefalse",
    "cloze",
    "pairs",
    "order",
    "write",
  ]);
  return {
    cardRef: {
      book: notesModes.has(mode) ? "notes" : "vocab",
      noteId: `n-${mode}`,
      wordId: `w-${mode}`,
      recallId: `r-${mode}`,
    },
    mode,
    strength: 1,
    answer: "",
    reveal: { question: "", answer: "" },
    ...fields,
    itemId: mode,
  };
}

export function createDrillFixtures(): Record<DrillMode, DrillItem> {
  return {
    look: makeFixture("look", {
      strength: 0,
      prompt: "TCP 三次握手的第二步是什么？",
      reveal: { question: "TCP 三次握手的第二步是什么？", answer: "服务器回 SYN-ACK。" },
    }),
    flip: makeFixture("flip", {
      prompt: "sizeof 一个字符串为什么比 strlen 大 1？",
      reveal: { question: "sizeof 一个字符串为什么比 strlen 大 1？", answer: "末尾还有一个 \\0。" },
    }),
    choice: makeFixture("choice", {
      prompt: "do-while 的循环体至少执行几次？",
      options: ["可能一次也不执行", "至少一次", "必须是偶数次", "和 while 完全一样"],
      answer: 1,
      reveal: { question: "do-while 的循环体至少执行几次？", answer: "至少一次" },
    }),
    truefalse: makeFixture("truefalse", {
      prompt: "int a[10] 的合法下标是 0 到 9。",
      options: ["对", "错"],
      answer: 0,
      reveal: { answer: "对。下标从 0 到 9。" },
    }),
    cloze: makeFixture("cloze", {
      prompt: "be used to {{1}} 表示习惯于，这里的 to 是介词。",
      answer: ["doing"],
      bank: ["doing", "do", "done", "to do"],
      reveal: { answer: "doing" },
    }),
    pairs: makeFixture("pairs", {
      prompt: "把左边的问题和右边的答案配上",
      pairs: {
        left: ["avoid 后面", "do-while", "数组下标", "sizeof 字符串"],
        right: ["接 doing", "至少一次", "从 0 开始", "比长度多 1"],
      },
      answer: [
        [0, 0],
        [1, 1],
        [2, 2],
        [3, 3],
      ],
      reveal: { answer: "按左边顺序对应右边。" },
    }),
    order: makeFixture("order", {
      strength: 3,
      prompt: "把 TCP 三次握手排成正确顺序",
      steps: ["客户端发送 SYN", "服务器回复 SYN-ACK", "客户端发送 ACK"],
      reveal: { answer: "SYN → SYN-ACK → ACK" },
    }),
    write: makeFixture("write", {
      strength: 3,
      prompt: "用一句话写出 do-while 和 while 的差别",
      judge: "model",
      answer: "do-while 至少执行一次",
      reveal: {
        answer: "do-while 先执行再判断，循环体至少一次；while 先判断，可能一次也不执行。",
      },
    }),
    meet: makeFixture("meet", {
      strength: 0,
      prompt: "ambulance",
      speak: "ambulance",
      reveal: { question: "ambulance", answer: "救护车", extra: "/ˈæmbjələns/ · 谐音：俺不能死" },
    }),
    word2meaning: makeFixture("word2meaning", {
      prompt: "ambulance",
      options: ["救护车", "大使馆", "雄心", "含糊的"],
      answer: 0,
      reveal: { answer: "救护车" },
    }),
    meaning2word: makeFixture("meaning2word", {
      prompt: "救护车",
      speak: "ambulance",
      options: ["ambulance", "embassy", "ambition", "ambiguous"],
      answer: 0,
      reveal: { answer: "ambulance" },
    }),
    listen: makeFixture("listen", {
      prompt: "听发音，选出听到的词",
      speak: "ambition",
      options: ["ambition", "ambulance", "ambiguous", "embassy"],
      answer: 0,
      reveal: { answer: "ambition" },
    }),
    collocation: makeFixture("collocation", {
      prompt: "have an impact {{1}} the result",
      answer: ["on"],
      bank: ["on", "in", "to", "at"],
      reveal: { answer: "on" },
    }),
    homophonePairs: makeFixture("homophonePairs", {
      prompt: "单词对上碧琪编的谐音",
      pairs: {
        left: ["ambulance", "ambition", "embassy"],
        right: ["俺不能死", "俺必胜", "安倍喜"],
      },
      answer: [
        [0, 0],
        [1, 1],
        [2, 2],
      ],
      reveal: { answer: "谐音只帮你记，考试别照着念。" },
    }),
    spell: makeFixture("spell", {
      strength: 3,
      prompt: "救护车",
      speak: "ambulance",
      answer: "ambulance",
      reveal: { answer: "ambulance" },
    }),
    dictate: makeFixture("dictate", {
      strength: 3,
      prompt: "听写这个词",
      speak: "embassy",
      answer: "embassy",
      reveal: { answer: "embassy" },
    }),
  };
}

export const DRILL_FIXTURES: Readonly<Record<DrillMode, DrillItem>> = createDrillFixtures();

export function localDrillRpc(name: string, params: Record<string, unknown> = {}): unknown {
  const fixtures = createDrillFixtures();
  if (name === "session") {
    const scope = params.scope as { ids?: string[] } | undefined;
    const id = scope?.ids?.[0] as DrillMode | undefined;
    const items =
      id && id in fixtures
        ? [structuredClone(fixtures[id])]
        : Object.values(fixtures).map((item) => structuredClone(item));
    return {
      sessionId: "local-drill",
      items,
      pending: 0,
      dueLeft: items.length,
      settings: { soundDefault: true },
    } satisfies DrillSessionData;
  }
  if (name === "answer") {
    const correct = Boolean(params.correct);
    return {
      rating: correct ? (params.hinted ? "fuzzy" : "remembered") : "forgot",
      stars: correct && params.firstTry ? 1 : 0,
      requeue: !correct,
    } satisfies DrillAnswerResponse;
  }
  if (name === "learned") {
    return { ok: true };
  }
  if (name === "judge") {
    const text = String(params.text || "");
    if (!text.trim()) {
      return {
        verdict: "wrong",
        missing: ["关键词"],
        comment: "先写下你记得的",
      } satisfies DrillJudgeResult;
    }
    if (text.includes("部分")) {
      return {
        verdict: "partial",
        missing: ["一个要点"],
        comment: "差在这一处",
      } satisfies DrillJudgeResult;
    }
    return { verdict: "correct", missing: [], comment: "意思对了" } satisfies DrillJudgeResult;
  }
  if (name === "finish") {
    throw new Error("结算没记上");
  }
  if (name === "cheer") {
    return { line: "这一页先放进手账，明天再遇见会更熟。" };
  }
  if (name === "settings.get") {
    return { size: 10, jarGoal: 30, flipOnly: false };
  }
  return { ok: true };
}

interface BodyController {
  node: HTMLElement;
  grade?: () => DrillGradeResult;
  flip?: () => void;
  focus?: () => void;
}

export function mountDrillView(root: HTMLElement, ctx: DrillContext): DrillHandle {
  const local = ctx.local?.() || {};
  const route: DrillRoute = {
    ...((local.drillRoute as DrillRoute | undefined) || ctx.initialRoute),
  };
  local.drillRoute = null;

  const R = ctx.reward;
  const lines = () => R.lines;
  let alive = true;
  let busy = false;
  let phase: "load" | "ask" | "judge" | "sheet" | "over" = "load";
  let index = 0;
  let combo = 0;
  let maxCombo = 0;
  let stars = 0;
  let shownAt = 0;
  let startedAt = Date.now();
  let queue: DrillItem[] = [];
  let sessionId = "";
  let pendingN = 0;
  let original = 0;
  let holdFinish = Boolean(route.demo);
  let restId: ReturnType<typeof setTimeout> | undefined;
  let currentBody: BodyController | null = null;
  let stemResizeObserver: ResizeObserver | null = null;

  const correctIds = new Set<string>();
  const firstDone = new Set<string>();
  const firstRight = new Set<string>();

  let pickAt: (i: number) => void = () => {};
  let selectedEl: HTMLButtonElement | null = null;
  let selection: number | null = null;
  let filled: string[] | null = null;
  let typed: string | null = null;
  let hinted = false;
  let ready = false;
  let judgeApply: (verdict: DrillJudgeResult) => void = () => {};

  const synth =
    ctx.speechSynthesis ?? (typeof window !== "undefined" ? window.speechSynthesis : null);

  function speak(text: string): void {
    if (!synth || !text) {
      return;
    }
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "en-US";
    utter.rate = 0.9;
    const voice = synth.getVoices?.().find((item) => /^en[-_]US/i.test(item.lang));
    if (voice) {
      utter.voice = voice;
    }
    synth.speak(utter);
  }

  function restTicker(): void {
    clearTimeout(restId);
    restId = setTimeout(() => {
      const gsap = ctx.motion?.gsap;
      if (!gsap) {
        return;
      }
      const kids = gsap.globalTimeline?.getChildren(true, true, true) || [];
      if (!kids.some((t) => t.isActive?.())) {
        gsap.ticker?.sleep();
      }
    }, 800);
  }

  root.classList.add("pk-drill");
  root.replaceChildren();

  const top = createEl("header", "pk-drill-top");
  const verb =
    route.source === "hunt" ? "打" : route.returnTo === "gamemap" || route.node ? "做" : "背";
  const exit = createEl("button", "pk-drill-exit", "×");
  exit.type = "button";
  exit.setAttribute(
    "aria-label",
    route.source === "hunt" ? "退出讨伐" : verb === "做" ? "退出这一关" : "退出背一背",
  );

  const prog = createEl("div", "pk-drill-progress");
  prog.setAttribute("role", "progressbar");
  prog.setAttribute("aria-valuemin", "0");
  prog.setAttribute("aria-valuemax", "1");
  prog.setAttribute("aria-valuenow", "0");
  prog.setAttribute("aria-label", "本组进度");
  const ink = createEl("span", "pk-drill-ink");
  const nib = createEl("i", "pk-drill-nib");
  nib.innerHTML =
    '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 6 L7 2.5 L11 6 L7 9.5 Z" fill="currentColor"/></svg>';
  prog.append(ink, nib);

  const comboHost = createEl("div", "pk-drill-combo");
  const count = createEl("span", "pk-drill-count", "");
  count.setAttribute("aria-hidden", "true");
  const starLabel = createEl("span", "pk-drill-stars");
  starLabel.innerHTML =
    '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.2l1.9 4.3 4.7.4-3.6 3.1 1.1 4.6L8 11.2l-4.1 2.4 1.1-4.6L1.4 5.9l4.7-.4z"/></svg><b>0</b>';
  const starNum = starLabel.querySelector<HTMLElement>("b")!;
  starLabel.setAttribute("aria-label", "这组星星 0");
  top.append(exit, prog, count, comboHost, starLabel);

  const pendingLine = createEl("p", "pk-drill-pending");
  pendingLine.hidden = true;
  const stage = createEl("div", "pk-drill-stage");
  const col = createEl("div", "pk-drill-col");
  const q = createEl("div", "pk-drill-q");
  const stickerHost = createEl("div", "pk-drill-sticker pk-react-host");
  const bar = createEl("footer", "pk-drill-bar");
  const keys = createEl("span", "pk-drill-keys");
  const check = createEl("button", "pk-drill-check");
  check.type = "button";
  const checkLabel = createEl("span", "pk-drill-check-label", "检查");
  check.append(checkLabel);
  check.setAttribute("aria-disabled", "true");
  bar.append(keys, check);
  col.append(q, bar);
  stage.append(col, stickerHost);
  const live = createEl("div", "pk-sr");
  live.setAttribute("aria-live", "polite");
  root.append(top, pendingLine, stage, live);

  void R.sticker(stickerHost, "focus");
  exit.addEventListener("click", () => {
    void askLeave();
  });

  let battle: DrillBattleSession | null = null;
  try {
    battle = ctx.battle?.attach?.(root, { route, top, stage }) || null;
  } catch {
    battle = null;
  }

  check.addEventListener("click", () => {
    void onCheck();
  });
  check.addEventListener("pointerdown", () => {
    if (ready && !ctx.motion?.reduced) {
      check.classList.remove("pk-press");
      void check.offsetWidth;
      check.classList.add("pk-press");
    }
  });

  const paintCount = () => {
    count.textContent = original ? `${Math.min(correctIds.size, original)} / ${original}` : "";
  };
  const focused = () => !ctx.desk?.isFocused || ctx.desk.isFocused();
  const fx = (name: Parameters<RewardController["sound"]>[0], opts?: { bell?: boolean }) => {
    if (focused()) {
      R.sound(name, opts);
    }
  };

  function setReady(on: boolean, label?: string): void {
    ready = Boolean(on);
    if (label) {
      checkLabel.textContent = label;
    }
    check.classList.toggle("is-ready", ready);
    check.setAttribute("aria-disabled", String(!ready));
  }

  function shake(node: HTMLElement | null): void {
    if (!node || ctx.motion?.reduced) {
      return;
    }
    node.classList.remove("pk-shake");
    void node.offsetWidth;
    node.classList.add("pk-shake");
    node.addEventListener("animationend", () => node.classList.remove("pk-shake"), { once: true });
  }

  function enter(node: HTMLElement | null): void {
    if (!node) {
      return;
    }
    const name = ctx.motion?.reduced ? "pk-fade" : "pk-enter";
    node.classList.add(name);
    node.addEventListener("animationend", () => node.classList.remove(name), { once: true });
  }

  function stem(node: HTMLElement, text: string): void {
    node.textContent = text || "";
    if ((text || "").length <= 40) {
      ctx.motion?.splitIn?.(node, { duration: 0.35, stagger: 0.016 });
    } else if (!ctx.motion?.reduced) {
      node.classList.add("pk-fade");
    }
    restTicker();
  }

  const destination = () => resolveDrillDestination(route, local.returnView as string | undefined);
  const backLabel = () => {
    const dest = destination();
    return ctx.desk?.backName?.(dest) || DRILL_RETURN_LABELS[dest] || "返回";
  };

  const progress = createStudyProgress({
    doc: root.ownerDocument,
    getStudyLecture: () => createStudyLecture({ doc: root.ownerDocument }),
  });
  const { snapshot, stop, clear, label, saved } = progress.drill({ ...route }, local, () => ({
    phase,
    index,
    sessionId,
    queue,
    combo,
    maxCombo,
    stars,
    pendingN,
    original,
    startedAt,
    correct: [...correctIds],
    first: [...firstDone],
    firstRight: [...firstRight],
  }));

  async function rpc<T = unknown>(
    name: string,
    params: Record<string, unknown> = {},
    timeout = 20_000,
  ): Promise<T> {
    try {
      return await ctx.request<T>(`pinkie.learning.drill.${name}`, params, timeout);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (!/unknown method|method not found|未知方法/i.test(msg)) {
        throw error;
      }
      return localDrillRpc(name, params) as T;
    }
  }

  function demoSummary(): RewardSummary {
    return {
      stars: stars + 5,
      accuracy: original ? correctIds.size / original : 1,
      ms: 252_000,
      maxCombo: Math.max(combo, 10),
      firstFinishToday: true,
      streak: {
        current: 4,
        best: 4,
        stampedToday: true,
        leaveUsedYesterday: false,
        week: [true, true, true, true, false, false, false],
      },
      jar: { today: 2, goal: 2, unit: "sets", filledNow: true },
      quiet: Boolean(route.quiet),
      backLabel: backLabel(),
      nextSuggestion: { source: "notes", scope: { kind: "more" }, label: "再背一组" },
    };
  }

  function localSummary(): RewardSummary {
    const scored = firstDone.size;
    return {
      failed: true,
      stars,
      accuracy: scored ? firstRight.size / scored : 0,
      ms: Math.max(0, Date.now() - startedAt),
      maxCombo,
      firstFinishToday: false,
      quiet: Boolean(route.quiet),
      backLabel: backLabel(),
    };
  }

  function markChoices(item: DrillItem, correct: boolean): void {
    const buttons = [...q.querySelectorAll<HTMLButtonElement>(".pk-drill-options .pk-choice")];
    buttons.forEach((button, i) => {
      button.disabled = true;
      button.classList.remove("is-on");
      if (isChoiceCorrect(item, i)) {
        button.classList.add("is-answer");
        const text = button.querySelector("span");
        if (text && !correct) {
          text.className = `pk-hl${ctx.motion?.reduced ? "" : " pk-anim"}`;
        }
      } else if (i === selection) {
        button.classList.add("is-wrong");
      }
    });
  }

  const revealText = (item: DrillItem) => item.reveal?.answer || item.reveal?.question || "";

  function hear(text: string): HTMLButtonElement {
    const b = createEl("button", "pk-drill-hear");
    b.type = "button";
    b.setAttribute("aria-label", "再听一遍");
    b.innerHTML =
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 5.2v9.6L14.6 10z"/></svg><span>再听一遍</span><i aria-hidden="true"></i>';
    b.addEventListener("click", () => speak(text));
    return b;
  }

  function renderChoice(item: DrillItem): BodyController {
    const box = createEl("div", "pk-drill-options");
    const buttons = (item.options || ["对", "错"]).map((text, i) => {
      const b = createEl("button", "pk-choice");
      b.type = "button";
      b.append(createEl("kbd", "", "ABCDEFGHI"[i] || String(i + 1)), createEl("span", "", text));
      b.addEventListener("pointerdown", () => {
        if (!ctx.motion?.reduced) {
          b.classList.remove("pk-press");
          void b.offsetWidth;
          b.classList.add("pk-press");
        }
      });
      b.addEventListener("click", () => {
        selection = i;
        selectedEl = b;
        box.querySelectorAll(".pk-choice").forEach((n) => {
          n.classList.toggle("is-on", n === b);
          n.setAttribute("aria-pressed", String(n === b));
        });
        setReady(true, "检查");
        fx("tick");
      });
      box.append(b);
      return b;
    });
    pickAt = (i) => buttons[i]?.click();
    return { node: box };
  }

  function renderCloze(item: DrillItem): BodyController {
    const bank = [...(item.bank || [])];
    const slots: HTMLButtonElement[] = [];
    const prompt = createEl("div", "pk-drill-cloze");
    String(item.prompt || "")
      .split(/(\{\{\d+\}\}|\{\{blank\}\})/)
      .forEach((part) => {
        if (part.startsWith("{{")) {
          const slot = createEl("button", "pk-blank", "____");
          slot.type = "button";
          slot.dataset.i = String(slots.length);
          slot.setAttribute("aria-label", `第 ${slots.length + 1} 空`);
          slot.addEventListener("click", () => {
            if (slot.dataset.word) {
              bank.push(slot.dataset.word);
              slot.dataset.word = "";
              slot.textContent = "____";
              drawBank();
              sync();
            }
          });
          slots.push(slot);
          prompt.append(slot);
        } else {
          prompt.append(document.createTextNode(part));
        }
      });
    const bankHost = createEl("div", "pk-bank");
    const sync = () => {
      filled = slots.map((s) => s.dataset.word || "");
      setReady(filled.every(Boolean), "检查");
    };
    const drawBank = () => {
      bankHost.replaceChildren();
      bank.forEach((word, i) => {
        const chip = createEl("button", "pk-chip", word);
        chip.type = "button";
        chip.addEventListener("click", () => {
          const slot = slots.find((s) => !s.dataset.word);
          if (!slot) {
            return;
          }
          slot.dataset.word = word;
          slot.textContent = word;
          bank.splice(i, 1);
          drawBank();
          sync();
          fx("tick");
        });
        bankHost.append(chip);
      });
    };
    drawBank();
    filled = slots.map(() => "");
    pickAt = () => {};
    q.dataset.slots = String(slots.length);
    const wrap = createEl("div");
    wrap.append(prompt, bankHost);
    return {
      node: wrap,
      grade: () => {
        const graded = gradeClozeAnswer(filled || [], item.answer, Boolean(ctx.motion?.reduced));
        return { ...graded, shake: graded.correct ? null : prompt };
      },
    };
  }

  function renderPairs(item: DrillItem): BodyController {
    const left = item.pairs?.left || [];
    const right = item.pairs?.right || [];
    const pairs: Array<[number, number]> = Array.isArray(item.answer)
      ? (item.answer as Array<[number, number]>)
      : left.map((_, i) => [i, i]);
    const map = new Map<number, number>(pairs.map(([l, r]) => [l, r]));
    const matched = new Set<string>();
    let side: { i: number; el: HTMLButtonElement } | null = null;
    const box = createEl("div", "pk-pairs");
    const colL = createEl("div", "pk-pair-col");
    const colR = createEl("div", "pk-pair-col");
    let misses = 0;
    const homophone = item.mode === "homophonePairs";
    colL.append(createEl("p", "pk-pair-head", homophone ? "单词" : "问"));
    colR.append(createEl("p", "pk-pair-head", homophone ? "谐音" : "答"));

    left.forEach((text, i) => {
      const b = createEl("button", "pk-choice pk-pair", text);
      b.type = "button";
      b.setAttribute("aria-label", `左 ${i + 1} ${text}`);
      b.addEventListener("click", () => {
        if (matched.has(`L${i}`)) {
          return;
        }
        side = { i, el: b };
        colL.querySelectorAll(".is-on").forEach((n) => n.classList.remove("is-on"));
        b.classList.add("is-on");
        fx("tick");
      });
      colL.append(b);
    });
    right.forEach((text, i) => {
      const b = createEl("button", "pk-choice pk-pair", text);
      b.type = "button";
      b.setAttribute("aria-label", `右 ${i + 1} ${text}`);
      b.addEventListener("click", () => {
        if (!side || matched.has(`R${i}`)) {
          return;
        }
        if (map.get(side.i) === i) {
          matched.add(`L${side.i}`);
          matched.add(`R${i}`);
          side.el.disabled = true;
          b.disabled = true;
          side.el.classList.add("is-lock");
          b.classList.add("is-lock");
          fx("tick");
          if (matched.size >= left.length * 2) {
            setReady(true, "检查");
          }
        } else {
          hinted = true;
          misses += 1;
          side.el.dataset.miss = "1";
          b.dataset.miss = "1";
          fx("wrong");
          shake(side.el);
          shake(b);
        }
        side = null;
        colL.querySelectorAll(".is-on").forEach((n) => n.classList.remove("is-on"));
      });
      colR.append(b);
    });
    box.append(colL, colR);
    return {
      node: box,
      grade: () => ({
        correct: matched.size >= left.length * 2,
        hinted,
        answerHtml: highlightAnswerHtml(revealText(item), Boolean(ctx.motion?.reduced)),
        ...(misses
          ? { kind: "partial" as const, line: `连错了 ${misses} 次，记一下标了灰的那几组` }
          : {}),
      }),
    };
  }

  function renderOrder(item: DrillItem): BodyController {
    const steps = item.steps || [];
    const pool = steps.length > 1 ? [...steps.slice(1), steps[0]] : steps.slice();
    const picked: string[] = [];
    const slots = createEl("div", "pk-order-slots");
    const bank = createEl("div", "pk-order-bank");
    const paint = () => {
      slots.replaceChildren(
        ...(picked.length
          ? picked.map((text, i) => {
              const b = createEl("button", "pk-chip", `${i + 1}. ${text}`);
              b.type = "button";
              b.addEventListener("click", () => {
                pool.push(text);
                picked.splice(i, 1);
                paint();
              });
              return b;
            })
          : [createEl("p", "pk-drill-extra", "按正确顺序点下面的步骤")]),
      );
      bank.replaceChildren(
        ...pool.map((text, i) => {
          const b = createEl("button", "pk-choice", text);
          b.type = "button";
          b.append(createEl("kbd", "", String(i + 1)));
          b.addEventListener("click", () => {
            picked.push(text);
            pool.splice(i, 1);
            paint();
            fx("tick");
          });
          return b;
        }),
      );
      filled = picked.slice();
      setReady(picked.length === steps.length, "检查");
    };
    pickAt = (i) => bank.querySelectorAll<HTMLButtonElement>(".pk-choice")[i]?.click();
    paint();
    const wrap = createEl("div");
    wrap.append(slots, bank);
    return {
      node: wrap,
      grade: () => {
        const graded = gradeOrderAnswer(picked, steps, Boolean(ctx.motion?.reduced));
        return { ...graded, shake: graded.correct ? null : bank };
      },
    };
  }

  function renderTyped(
    item: DrillItem,
    { rows = 1, placeholder = "写下你的答案" }: { rows?: number; placeholder?: string } = {},
  ): BodyController {
    const input = rows > 1 ? createEl("textarea") : createEl("input");
    input.className = "pk-drill-input";
    input.placeholder = placeholder;
    input.setAttribute("aria-label", "答案");
    if (rows > 1 && input instanceof HTMLTextAreaElement) {
      input.rows = rows;
    }
    input.addEventListener("input", () => {
      typed = input.value;
      setReady(Boolean(input.value.trim()), phase === "judge" ? "我自己判" : "检查");
    });
    input.addEventListener("keydown", (event: Event) => {
      const keyEvent = event as KeyboardEvent;
      if (keyEvent.key === "Enter" && (rows === 1 || keyEvent.metaKey || keyEvent.ctrlKey)) {
        event.preventDefault();
        void onCheck();
      }
    });
    typed = "";
    const wrap = createEl("div");
    wrap.append(input);
    if (item.speak) {
      wrap.append(hear(item.speak));
    }
    return {
      node: wrap,
      focus: () => input.focus(),
    };
  }

  function renderLook(item: DrillItem, meet: boolean): BodyController {
    const box = createEl("div");
    const title = createEl("h3", "pk-drill-stem", item.prompt || item.reveal?.question || "");
    box.append(title);
    if (meet && item.reveal?.extra) {
      box.append(createEl("p", "pk-drill-extra", item.reveal.extra));
    }
    box.append(createEl("p", "pk-drill-extra", item.reveal?.answer || ""));
    if (item.speak) {
      box.append(hear(item.speak));
    }
    setReady(true, "记住了");
    return { node: box, grade: () => ({ learned: true, correct: true }) };
  }

  function renderFlip(item: DrillItem): BodyController {
    const box = createEl("div");
    const answer = createEl("div", "pk-drill-extra pk-drill-answer");
    answer.hidden = true;
    box.append(answer);
    let open = false;
    const flip = () => {
      if (open) {
        return;
      }
      open = true;
      answer.hidden = false;
      answer.textContent = revealText(item);
      check.hidden = true;
      const rate = createEl("div", "pk-rate");
      for (const [rating, label, key] of [
        ["forgot", "忘了", "1"],
        ["fuzzy", "模糊", "2"],
        ["remembered", "记得", "3"],
      ] as const) {
        const b = createEl("button", "", label);
        b.type = "button";
        b.dataset.rating = rating;
        b.append(createEl("kbd", "", key));
        b.addEventListener("click", () => {
          void gradeFlip(rating);
        });
        rate.append(b);
      }
      box.append(rate);
      pickAt = (i) => rate.querySelectorAll<HTMLButtonElement>("button")[i]?.click();
    };
    setReady(true, "翻面");
    return { node: box, flip };
  }

  async function gradeFlip(rating: "forgot" | "fuzzy" | "remembered"): Promise<void> {
    if (busy || phase !== "ask") {
      return;
    }
    const item = queue[index];
    const correct = rating !== "forgot";
    await settle({
      correct,
      hinted: rating === "fuzzy",
      kind: correct ? (rating === "fuzzy" ? "partial" : "right") : "wrong",
      line: rating === "fuzzy" ? "记个大概，等会儿再对一次。" : undefined,
      answerHtml: highlightAnswerHtml(revealText(item), Boolean(ctx.motion?.reduced)),
    });
  }

  function show(item: DrillItem | undefined = queue[index]): void {
    if (!alive || !item) {
      void maybeFinish();
      return;
    }
    stemResizeObserver?.disconnect();
    stemResizeObserver = null;
    phase = "ask";
    selection = null;
    selectedEl = null;
    filled = null;
    typed = null;
    hinted = false;
    pickAt = () => {};
    setReady(false, "检查");
    shownAt = performance.now();
    q.replaceChildren();

    const head = createEl("h3", "pk-drill-stem");
    const mode = item.mode;
    const isChoice = DRILL_CHOICE_MODES.has(mode);
    let body: BodyController;
    if (mode === "look" || mode === "meet") {
      body = renderLook(item, mode === "meet");
    } else if (mode === "flip") {
      body = renderFlip(item);
    } else if (isChoice) {
      body = renderChoice(item);
    } else if (mode === "cloze" || mode === "collocation") {
      body = renderCloze(item);
    } else if (mode === "pairs" || mode === "homophonePairs") {
      body = renderPairs(item);
    } else if (mode === "order") {
      body = renderOrder(item);
    } else if (mode === "write") {
      body = renderTyped(item, { rows: 3, placeholder: "凭记忆写下来。⌘↩ 也可以检查" });
    } else if (mode === "spell" || mode === "dictate") {
      body = renderTyped(item, { placeholder: mode === "dictate" ? "听到的词" : "拼出这个词" });
    } else {
      body = renderFlip(item);
    }

    if (mode === "look" || mode === "meet" || mode === "cloze" || mode === "collocation") {
      q.append(body.node);
    } else {
      q.append(head, body.node);
    }

    if (item.speak) {
      if (mode !== "meet" && mode !== "look") {
        const h = hear(item.speak);
        const s0 = q.querySelector(".pk-drill-stem, .pk-drill-cloze");
        if (s0) {
          s0.before(h);
        } else {
          q.prepend(h);
        }
      }
      speak(item.speak);
    }

    const stemNode = q.querySelector<HTMLElement>(".pk-drill-stem");
    if (stemNode && mode !== "cloze" && mode !== "collocation") {
      stem(stemNode, stemNode.textContent || item.prompt || "");
    }
    if (isChoice || mode === "write" || mode === "spell" || mode === "dictate") {
      setReady(false, "检查");
    }
    const topic = item.point || item.topic || item.monster?.topic || "";
    q.prepend(
      createEl(
        "p",
        "pk-drill-kicker",
        [DRILL_MODE_LABELS[mode] || "作答", topic].filter(Boolean).join(" · "),
      ),
    );
    if (stemNode && (stemNode.textContent || "").length > 90) {
      stemNode.classList.add("is-long");
      const fit = () =>
        stemNode.classList.toggle(
          "is-fit",
          stemNode.scrollHeight - stemNode.clientHeight < 2 ||
            stemNode.scrollTop + stemNode.clientHeight >= stemNode.scrollHeight - 2,
        );
      stemNode.addEventListener("scroll", fit, { passive: true });
      setTimeout(fit, 60);
      if (typeof ResizeObserver !== "undefined") {
        stemResizeObserver = new ResizeObserver(fit);
        stemResizeObserver.observe(stemNode);
      }
    }

    const nOpt = Math.min(9, (item.options || ["", ""]).length);
    keys.textContent = isChoice
      ? `${nOpt > 1 ? `1–${nOpt} 或 A–${"ABCDEFGHI"[nOpt - 1]} 选择 · ` : ""}Enter 检查`
      : mode === "flip"
        ? "空格翻面"
        : mode === "look" || mode === "meet"
          ? "Enter 记住了"
          : "Enter 检查";
    paintCount();
    if (index > 0) {
      enter(q);
    }
    check.hidden = false;
    void R.sticker(stickerHost, "focus");
    currentBody = body;
    try {
      battle?.show?.(item, { total: original });
    } catch {
      // Battle layer must never break drill flow.
    }
    bar.hidden = false;
    if (body.focus) {
      setTimeout(() => {
        if (alive && phase === "ask") {
          body.focus?.();
        }
      }, 40);
    }
  }

  async function onCheck(): Promise<void> {
    if (!alive || busy) {
      return;
    }
    if (phase === "sheet") {
      root.querySelector<HTMLButtonElement>(".pk-sheet .pk-btn")?.click();
      return;
    }
    const item = queue[index];
    if (!item) {
      return;
    }
    if (item.mode === "flip") {
      currentBody?.flip?.();
      return;
    }
    if (item.mode === "look" || item.mode === "meet") {
      await settle({
        learned: true,
        correct: true,
        silent: true,
        title: "记住了",
        line: "等会儿再考这一条。",
        kind: "right",
      });
      return;
    }
    if (!ready && item.mode !== "write") {
      return;
    }
    if (item.mode === "write") {
      await judgeWrite(item);
      return;
    }

    let result: DrillGradeResult;
    if (currentBody?.grade && !DRILL_CHOICE_MODES.has(item.mode)) {
      result = currentBody.grade();
    } else if (item.mode === "spell" || item.mode === "dictate") {
      const graded = gradeSpellAnswer(
        typed || "",
        String(item.answer ?? ""),
        Boolean(ctx.motion?.reduced),
      );
      result = {
        ...graded,
        shake: graded.verdict === "correct" ? null : currentBody?.node || null,
      };
    } else {
      const correct = isChoiceCorrect(item, selection);
      const ansIdx = typeof item.answer === "number" ? item.answer : -1;
      result = {
        correct,
        yours: selection !== null ? item.options?.[selection] || "" : "",
        answerHtml: highlightAnswerHtml(
          (ansIdx >= 0 ? item.options?.[ansIdx] : undefined) || revealText(item),
          Boolean(ctx.motion?.reduced),
        ),
        shake: correct ? null : selectedEl,
        after: () => markChoices(item, correct),
      };
    }
    if (hinted) {
      result.hinted = true;
    }
    await settle(result);
  }

  async function judgeWrite(item: DrillItem): Promise<void> {
    if (phase === "judge") {
      if (q.querySelector(".pk-rate")) {
        return;
      }
      const self = createEl("div", "pk-rate");
      for (const [verdict, label] of [
        ["correct", "我对了"],
        ["partial", "部分对"],
        ["wrong", "我错了"],
      ] as const) {
        const b = createEl("button", "", label);
        b.type = "button";
        b.addEventListener("click", () =>
          judgeApply({
            verdict,
            missing: [],
            comment:
              verdict === "partial"
                ? "先记最关键的那个词。"
                : verdict === "wrong"
                  ? "先记荧光笔那几个字。"
                  : "是这个意思。",
          }),
        );
        self.append(b);
      }
      q.append(self);
      return;
    }
    phase = "judge";
    setReady(true, "我自己判");
    const note = createEl("p", "pk-drill-extra", lines().judging);
    q.append(note);
    void R.sticker(stickerHost, "focus");
    let settled = false;
    judgeApply = (verdict) => {
      if (settled) {
        return;
      }
      settled = true;
      q.querySelector(".pk-rate")?.remove();
      note.remove();
      finishWrite(item, verdict);
    };
    try {
      const judged = await rpc<DrillJudgeResult>(
        "judge",
        { sessionId, itemId: item.itemId, text: typed || "" },
        26_000,
      );
      judgeApply(
        judged || { verdict: "wrong", missing: [], comment: "碧琪没来得及细看，按关键词判的" },
      );
    } catch {
      // Manual self-judge remains available.
    }
  }

  function finishWrite(item: DrillItem, judged: DrillJudgeResult): void {
    const verdict = judged?.verdict || "wrong";
    const correct = verdict === "correct";
    void settle({
      correct,
      verdict,
      yours: typed || "",
      kind: verdict === "partial" ? "partial" : correct ? "right" : "wrong",
      line: judged?.comment || "",
      missing: judged?.missing || [],
      answerHtml: highlightAnswerHtml(revealText(item), Boolean(ctx.motion?.reduced)),
    });
  }

  async function settle(result: DrillGradeResult): Promise<void> {
    if (!alive) {
      return;
    }
    busy = true;
    const item = queue[index];
    const firstTry = !firstDone.has(item.itemId);
    const ms = Math.max(0, Math.round(performance.now() - shownAt));
    let response: DrillAnswerResponse = { stars: 0, requeue: !result.correct };
    try {
      battle?.strike?.({
        correct: Boolean(result.correct),
        firstTry,
        learned: Boolean(result.learned),
        partial: result.verdict === "partial",
        ms,
      });
    } catch {
      // Ignore battle errors.
    }
    try {
      if (route.demo) {
        response = {
          stars: result.correct && firstTry && !result.learned ? 1 : 0,
          requeue: !result.correct && !result.learned,
        };
      } else if (result.learned) {
        await rpc("learned", { sessionId, itemId: item.itemId });
      } else {
        response =
          (await rpc<DrillAnswerResponse>("answer", {
            sessionId,
            itemId: item.itemId,
            correct: Boolean(result.correct),
            firstTry,
            hinted: Boolean(result.hinted),
            ms,
            ...(result.verdict ? { verdict: result.verdict } : {}),
          })) || response;
      }
    } catch (error) {
      busy = false;
      live.textContent = error instanceof Error && error.message ? error.message : "没记上";
      return;
    }
    if (!alive) {
      return;
    }
    result.after?.();
    if (!result.learned && firstTry) {
      firstDone.add(item.itemId);
      if (result.correct && !result.hinted && result.verdict !== "partial") {
        firstRight.add(item.itemId);
      }
    }
    if (result.correct) {
      correctIds.add(item.itemId);
    }
    if (result.correct && !result.learned) {
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      if (firstTry) {
        stars += response.stars || (route.demo ? 1 : 0);
      }
    } else if (!result.learned) {
      combo = 0;
      if (!route.demo && response.requeue !== false) {
        queue.push({ ...item, replay: true });
      }
    }
    starNum.textContent = String(stars);
    starLabel.setAttribute("aria-label", `这组星星 ${stars}`);
    paintCount();
    void R.paintProgress(prog, original ? correctIds.size / original : 0);
    if (!result.learned) {
      R.comboBadge(comboHost, combo);
    }
    try {
      if (!result.learned) {
        battle?.settled?.({
          response,
          combo,
          ok: Boolean(result.correct),
          correctCount: correctIds.size,
          total: original,
        });
      }
    } catch {
      // Ignore battle errors.
    }
    void R.sticker(stickerHost, result.correct ? (combo >= 3 ? "combo" : "cheer") : "oops");
    if (result.shake) {
      shake(result.shake);
    }
    phase = "sheet";
    snapshot(index + 1);
    busy = false;
    check.hidden = true;
    bar.hidden = true;
    const kind = result.kind || (result.correct ? "right" : "wrong");
    const sheetApi = R.feedbackSheet(col, {
      kind,
      title: result.title,
      line: result.line,
      answerHtml: result.answerHtml,
      missing: result.missing,
      silent: result.silent,
      onContinue: advance,
    });
    attachExplain(sheetApi.sheet, item, result);
    live.textContent = `${result.title || (result.correct ? "对啦" : "差一点")}。${result.line || ""}`;
  }

  function attachExplain(
    sheet: HTMLElement | null,
    item: DrillItem,
    result: DrillGradeResult,
  ): void {
    if (!sheet || route.demo || result.learned) {
      return;
    }
    const copy = sheet.querySelector(".pk-sheet-copy");
    if (!copy) {
      return;
    }
    const known = item.reveal?.extra || "";
    const p = createEl("p", "pk-sheet-explain", known);
    copy.append(p);
    const retry = (message?: string, fallback = known) => {
      if (!p.isConnected) {
        return;
      }
      p.textContent = [fallback, message || "这次没有生成讲解，请检查内置模型后重试。"]
        .filter(Boolean)
        .join("\n");
      const b = createEl("button", "pkb-link", "重新讲解");
      b.type = "button";
      b.addEventListener("click", run);
      p.append(document.createTextNode(" "), b);
      const switchModel = createEl("button", "pkb-link", "切换模型");
      switchModel.type = "button";
      switchModel.addEventListener("click", () => ctx.desk?.openBuiltinModel?.());
      p.append(switchModel);
    };
    const run = () => {
      p.textContent = known ? `${known}\n碧琪在按标准答案讲…` : "碧琪在按标准答案讲…";
      void rpc<DrillExplainResult>(
        "explain",
        { sessionId, itemId: item.itemId, yours: result.yours || "" },
        260_000,
      )
        .then((r) => {
          if (!p.isConnected) {
            return;
          }
          if (r?.text && r.source === "model") {
            progress.explain(p, r.text);
          } else {
            retry(r?.error, r?.text || known);
          }
        })
        .catch((error) => retry(error instanceof Error ? error.message : String(error)));
    };
    const ask = createEl("button", "pkb-link", "讲给我听");
    ask.type = "button";
    ask.addEventListener("click", run);
    if (known) {
      p.append(document.createTextNode(" "));
    }
    p.append(ask);
  }

  function advance(): void {
    index += 1;
    snapshot(index);
    if (index >= queue.length) {
      void maybeFinish();
      return;
    }
    check.hidden = false;
    show();
  }

  async function maybeFinish(): Promise<void> {
    if (holdFinish) {
      root.dataset.demo = "hold";
      return;
    }
    if (!alive || phase === "over") {
      return;
    }
    phase = "over";
    check.hidden = true;
    bar.hidden = true;
    let summary: RewardSummary;
    try {
      summary = route.demo ? demoSummary() : await rpc<RewardSummary>("finish", { sessionId });
    } catch (error) {
      summary = localSummary();
      live.textContent = `${error instanceof Error ? error.message : ""}。${lines().failed}`;
    }
    if (!route.demo && !summary.failed) {
      clear();
    }
    if (!alive) {
      return;
    }
    try {
      battle?.finish?.(summary);
    } catch {
      // Ignore battle errors.
    }
    showDone(summary);
  }

  function showDone(raw: RewardSummary): void {
    if (!alive) {
      return;
    }
    const summary: RewardSummary = {
      ...raw,
      backLabel: backLabel(),
      quiet: route.quiet || raw.quiet,
    };
    const cheer = summary.failed
      ? null
      : route.demoCheer ||
        (route.demo
          ? new Promise<string>((resolve) => {
              setTimeout(() => resolve("计算机网络这组，握手的顺序你已经能自己排了。"), 2200);
            })
          : rpc<{ line?: string }>("cheer", { sessionId })
              .then((r) => r?.line || "")
              .catch(() => ""));
    R.completeScreen(root, summary, {
      cheer,
      requireSuggestion: true,
      onAgain: () => again(summary),
      onBack: () => goBack(summary),
      onRetry: async () => {
        const done = await rpc<RewardSummary>("finish", { sessionId });
        if (!alive || !done || done.failed) {
          return false;
        }
        clear();
        setTimeout(() => {
          if (alive) {
            showDone(done);
          }
        }, 0);
        return true;
      },
    });
  }

  function again(summary: RewardSummary): void {
    const next = summary.nextSuggestion as
      | { source?: string; scope?: DrillRoute["scope"] }
      | undefined;
    if (!next) {
      goBack(summary);
      return;
    }
    local.drillRoute = {
      source: next.source,
      scope: next.scope,
      size: route.size,
      returnTo: route.returnTo,
      task: route.task,
    } satisfies DrillRoute;
    ctx.go?.("drill");
  }

  function goBack(summary?: RewardSummary): void {
    const to = destination();
    if (summary && to === "today") {
      local.drillJustFinished = { task: route.task || route.source, stars: summary.stars || stars };
    }
    ctx.go?.(to);
  }

  function askLeave(): void {
    if (phase === "over") {
      goBack();
      return;
    }
    const n = Math.max(0, original - correctIds.size);
    const dialog = createEl("dialog", "lesson-dialog pk-drill-ask");
    dialog.setAttribute("aria-label", "先放着");
    dialog.append(createEl("p", "", lines().exit(n)));
    const row = createEl("div", "pk-done-actions");
    const stay = createEl("button", "pk-btn", `接着${verb}`);
    stay.type = "button";
    stay.dataset.kind = "go";
    stay.setAttribute("aria-label", `接着${verb}`);
    const quit = createEl("button", "pk-link", `先放着，${backLabel()}`);
    quit.type = "button";
    quit.setAttribute("aria-label", `先放着，${backLabel()}`);
    stay.addEventListener("click", () => dialog.close("stay"));
    quit.addEventListener("click", () => dialog.close("leave"));
    row.append(stay, quit);
    dialog.append(row);
    root.append(dialog);
    dialog.showModal?.();
    dialog.addEventListener(
      "close",
      () => {
        const go = dialog.returnValue === "leave";
        dialog.remove();
        if (go) {
          snapshot();
          goBack();
        }
      },
      { once: true },
    );
  }

  function resumeSaved(saved: DrillSavedSnapshot): void {
    sessionId = saved.sessionId;
    queue = saved.queue || [];
    index = saved.index || 0;
    combo = saved.combo || 0;
    maxCombo = saved.maxCombo || combo;
    stars = saved.stars || 0;
    pendingN = saved.pendingN || 0;
    original = saved.original || queue.length;
    startedAt = saved.startedAt || Date.now();
    saved.correct?.forEach((id) => correctIds.add(id));
    saved.first?.forEach((id) => firstDone.add(id));
    saved.firstRight?.forEach((id) => firstRight.add(id));
    prog.setAttribute("aria-valuemax", String(original || 1));
    starNum.textContent = String(stars);
    paintCount();
    void R.paintProgress(prog, original ? correctIds.size / original : 0);
    R.comboBadge(comboHost, combo);
    if (pendingN > 0) {
      pendingLine.hidden = false;
      pendingLine.textContent = lines().pending(pendingN);
    }
    root.dataset.demo = route.demo ? "ready" : "";
    show();
  }

  function askResume(saved: DrillSavedSnapshot): void {
    phase = "ask";
    q.replaceChildren(
      createEl("h3", "pk-drill-stem", "接着上次那组？"),
      createEl("p", "pk-drill-extra", label),
    );
    const row = createEl("div", "pk-done-actions");
    const yes = createEl("button", "pk-btn", `接着${verb}`);
    yes.type = "button";
    yes.dataset.kind = "go";
    const no = createEl("button", "pk-link", "重新开始");
    no.type = "button";
    yes.addEventListener("click", () => resumeSaved(saved));
    no.addEventListener("click", () => {
      clear();
      void openFresh();
    });
    row.append(yes, no);
    q.append(row);
    check.hidden = true;
  }

  async function openFresh(): Promise<void> {
    phase = "load";
    q.replaceChildren(createEl("p", "pk-drill-empty", "碧琪在翻这一组…"));
    try {
      let settings: { size?: number; flipOnly?: boolean } = {};
      try {
        settings = await rpc<{ size?: number; flipOnly?: boolean }>("settings.get", {});
      } catch {
        settings = {};
      }
      if (!alive) {
        return;
      }
      const size = route.size || settings.size || 10;
      const data: DrillSessionData = route.session
        ? route.session
        : route.items
          ? {
              sessionId: "demo",
              items: route.items,
              pending: route.pending || 0,
              dueLeft: route.items.length,
            }
          : await rpc<DrillSessionData>("session", {
              source: route.source || "mixed",
              scope: route.scope || { kind: "due" },
              size,
            });
      if (!alive) {
        return;
      }
      sessionId = data.sessionId;
      pendingN = data.pending || 0;
      startedAt = Date.now();
      settings = { ...settings, ...data.settings };
      queue = [];
      for (const item of data.items || []) {
        if (
          settings.flipOnly &&
          item.mode !== "look" &&
          item.mode !== "meet" &&
          item.mode !== "flip"
        ) {
          queue.push({ ...item, mode: "flip" });
        } else {
          queue.push(item);
        }
      }
      original = queue.length;
      index = 0;
      prog.setAttribute("aria-valuemax", String(original || 1));
      if (pendingN > 0) {
        pendingLine.hidden = false;
        pendingLine.textContent = lines().pending(pendingN);
      }
      if (!queue.length) {
        const box = createEl("div", "pk-drill-empty");
        const back = createEl("button", "pk-btn", backLabel());
        back.type = "button";
        back.dataset.kind = "go";
        back.addEventListener("click", () => goBack());
        box.append(
          createEl(
            "p",
            "",
            route.source === "hunt"
              ? "现在没有要讨伐的错题怪。"
              : route.source === "vocab"
                ? "今天的生词都背过了，没有到期的。"
                : route.source === "notes"
                  ? "今天的笔记都回顾过了，没有到期的卡片。"
                  : "这组暂时没有题。",
          ),
          back,
        );
        q.replaceChildren(box);
        check.hidden = true;
        return;
      }
      root.dataset.demo = route.demo ? "ready" : "";
      show();
      if (route.demo && route.auto !== false) {
        void autorun();
      }
    } catch (error) {
      if (!alive) {
        return;
      }
      check.hidden = true;
      const retry = createEl("button", "pk-link", "再试一次");
      retry.type = "button";
      retry.setAttribute("aria-label", "再试一次");
      retry.addEventListener("click", () => {
        check.hidden = false;
        void openFresh();
      });
      const message = error instanceof Error ? error.message : String(error);
      const nothing = /没有(可背|到期|要背|可练|题)/.test(message);
      const box = createEl("div", "pk-drill-empty");
      const back = createEl("button", "pk-btn", backLabel());
      back.type = "button";
      back.dataset.kind = "go";
      back.addEventListener("click", () => goBack());
      box.append(createEl("p", "", message || "这组没有打开"), back);
      if (!nothing) {
        box.append(retry);
      }
      q.replaceChildren(box);
    }
  }

  async function autorun(): Promise<void> {
    root.dataset.demo = "playing";
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      });
    const clickSheet = () => root.querySelector<HTMLButtonElement>(".pk-sheet .pk-btn")?.click();
    await wait(700);
    pickAt(1);
    await wait(280);
    await onCheck();
    await wait(1600);
    clickSheet();
    await wait(600);
    pickAt(0);
    await wait(280);
    await onCheck();
    await wait(1700);
    clickSheet();
    await wait(500);
    R.comboBadge(root, 3);
    await wait(1500);
    R.comboBadge(root, 5);
    await wait(1300);
    R.comboBadge(root, 10);
    await wait(1600);
    holdFinish = false;
    await maybeFinish();
    await wait(4200);
    if (alive) {
      root.dataset.demo = "done";
    }
  }

  function onKey(event: KeyboardEvent): void {
    if (!alive || !focused()) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (event.key === "Escape") {
      event.preventDefault();
      askLeave();
      return;
    }
    if (
      (event.key === "Enter" || event.code === "Space") &&
      target?.closest?.(".pk-done, .pk-drill .pk-choice")
    ) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      void onCheck();
      return;
    }
    if (event.code === "Space") {
      event.preventDefault();
      if (queue[index]?.mode === "flip" && phase === "ask") {
        currentBody?.flip?.();
      }
      return;
    }
    const choice = progress.choice(event);
    if (phase === "ask" && /^[1-9]$/.test(event.key)) {
      event.preventDefault();
      pickAt(Number(event.key) - 1);
      return;
    }
    if (
      phase === "ask" &&
      choice > 0 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      DRILL_CHOICE_MODES.has(queue[index]?.mode) &&
      !target?.closest?.("input,textarea")
    ) {
      event.preventDefault();
      pickAt(choice - 1);
    }
  }

  if (route.demo) {
    route.items = route.items || [
      structuredClone(DRILL_FIXTURES.choice),
      {
        ...structuredClone(DRILL_FIXTURES.choice),
        itemId: "choice-2",
        prompt: "for 循环里 continue 会怎样？",
        options: ["结束整个循环", "跳过这一次", "从头再来", "什么也不做"],
        answer: 1,
      },
    ];
    void openFresh();
  } else if (!route.force && saved) {
    askResume(saved as unknown as DrillSavedSnapshot);
  } else {
    void openFresh();
  }

  return {
    unmount() {
      stop();
      alive = false;
      stemResizeObserver?.disconnect();
      stemResizeObserver = null;
      try {
        battle?.detach?.();
      } catch {
        // Ignore battle detach errors.
      }
      clearTimeout(restId);
      synth?.cancel();
      root.querySelectorAll<HTMLDialogElement>("dialog").forEach((d) => {
        d.close();
        d.remove();
      });
      R.stop();
    },
    keydown: onKey,
    pause() {
      snapshot();
      synth?.cancel();
    },
    resume() {},
  };
}
