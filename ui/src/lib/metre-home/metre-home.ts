/* Metre 空状态引导语（PLAN 6.3，批 4）和整页进场（11-23）。
 * 题库 laolao-metre-prompts.js；换句 9–12、14–18 点 25 秒，12–14、18–23 点 45 秒，其余 90 秒；悬停、页面不可见不换。
 * 登录了官方服务时，先出按记忆、手上的事和节日现写的几句（pinkie.home.lines，每个时段写一次），出完再轮题库。
 * 类别按时段加权，同一句 24 小时内不重复。彩蛋（有数据才出，不编）：问候、节日、假日、节气、季节、最近的记忆；现写优先，节日当天的回退首句优先，之后不超过三成且不连续出节日。
 * 逐字浮现（每字 18ms、最长 1.2s），减少动效直接换字；句子点了不进输入框。
 * 纯新增、未接线：模块加载零副作用，所有外部能力从 deps 注入。 */

export const DAY = 24 * 3600_000;
export const HISTORY_KEY = "pinkie-metre-prompt-history-v1";
export const EGG_KEY = "pinkie-metre-prompt-eggs-v1";
export const NAME_KEY = "pinkie-metre-name";
export const EGG_SHARE = 0.3;
/** 上次有没有现写的句子：有，进首页时才等它。 */
export const LIVE_KEY = "pinkie-metre-prompt-live-v1";
const LIVE_WAIT_MS = 3000;

export const CATEGORY_NOTES: Record<string, string> = {
  heuristic: "启发式提问：不催促、不施压，帮你从复杂局面里找到最核心的抓手",
  socratic: "苏格拉底式提问：温和而锋利，追问前提，拆盲区和执念",
  reflective: "反思性提示：按下一秒暂停键，看看自己此刻真实的状态",
  powerful: "强有力提问：一个画面感很强的假设，把视野从琐碎拉到高处",
  koan: "顿悟式提问 / 机锋：化进乐团与独奏的隐喻和人间烟火，让人停一秒",
};

export type Bucket = "early" | "morning" | "afternoon" | "dusk" | "night" | "late";

export const GREETINGS: Record<Bucket, string[]> = {
  early: [
    "早，{name}。天刚亮，今天[[第一件想落位的事]]是什么？",
    "早上好，{name}。先喝口水，再决定今天从[[哪一小步]]开始。",
  ],
  morning: [
    "上午好，{name}。[[脑子最清楚]]的这几个小时，想留给哪件事？",
    "上午好，{name}。今天要是[[只做成一件事]]，你希望是哪一件？",
  ],
  afternoon: [
    "午后好，{name}。上午走到哪了，下午还要接着走[[同一条路]]吗？",
    "午后好，{name}。困意上来的时候，先挑一件[[最小的事]]做完。",
  ],
  dusk: [
    "傍晚了，{name}。今天哪件事已经[[可以放下]]了？",
    "傍晚好，{name}。天色暗下来之前，还有[[哪一句话]]想说完？",
  ],
  night: [
    "晚上好，{name}。今天哪个瞬间，你想[[记得久一点]]？",
    "夜里好，{name}。[[白天没说完]]的那件事，现在想说说吗？",
  ],
  late: [
    "深夜了，{name}。还醒着的话，是什么事[[放不下]]？",
    "这么晚了，{name}。今天先到这里，还是还差[[最后一小段]]？",
  ],
};

export interface PromptItem {
  category: string;
  en?: string;
  zh?: string;
  note?: string;
  text: string;
}

export interface CategoryData {
  id: string;
  en?: string;
  zh?: string;
  note?: string;
  user?: string[];
  fable?: string[];
}

export interface PromptsData {
  categories?: CategoryData[];
}

export interface PickedPrompt {
  kind: "prompt";
  category: string;
  en?: string;
  zh?: string;
  note?: string;
  text: string;
  key: string;
}

export interface EggCandidate {
  type: "greeting" | "festival" | "term" | "season" | "memory";
  text: string;
}

export interface CurrentItem {
  kind: "prompt" | "egg";
  text: string;
  category?: string;
  en?: string;
  zh?: string;
  note?: string;
  key?: string;
}

export interface Token {
  ch: string;
  kw: boolean;
}

export type Random = () => number;

export function intervalFor(hour: number): number {
  if ((hour >= 9 && hour < 12) || (hour >= 14 && hour < 18)) {
    return 25_000;
  }
  if ((hour >= 12 && hour < 14) || (hour >= 18 && hour < 23)) {
    return 45_000;
  }
  return 90_000;
}

// 每个时段多出几类（×3），其余各 1；题库里有的类都能轮到。
const BOOSTS: Array<[(hour: number) => boolean, string[]]> = [
  [(h) => h >= 5 && h < 12, ["heuristic", "powerful", "ignition", "microaction"]],
  [(h) => h >= 12 && h < 18, ["socratic", "friction", "firstprinciples"]],
  [(h) => h >= 18 && h < 23, ["reflective", "review", "warmth"]],
  [() => true, ["koan", "latenight", "zen"]],
];

export function weightsFor(hour: number, ids?: string[]): Record<string, number> {
  const w: Record<string, number> = {};
  for (const id of ids || ["heuristic", "socratic", "reflective", "powerful", "koan"]) {
    w[id] = 1;
  }
  const boosted = BOOSTS.find(([test]) => test(hour))![1];
  for (const id of boosted) {
    if (id in w || !ids) {
      w[id] = 3;
    }
  }
  return w;
}

// 时段：早、上午、午后、傍晚、夜里、深夜
export function bucketOf(hour: number): Bucket {
  if (hour >= 5 && hour < 9) {
    return "early";
  }
  if (hour >= 9 && hour < 12) {
    return "morning";
  }
  if (hour >= 12 && hour < 17) {
    return "afternoon";
  }
  if (hour >= 17 && hour < 19) {
    return "dusk";
  }
  if (hour >= 19 && hour < 23) {
    return "night";
  }
  return "late";
}

export const stripMarks = (text: unknown): string => String(text).replace(/\[\[|\]\]/g, "");
// 句子里的英文注释「（Blocking I/O）」只留在题库里，首页不显示。
export const dropGlosses = (text: unknown): string =>
  String(text).replace(/（[^（）]*[A-Za-z][^（）]*）/g, "");

// 「下午好，C.le. 此时此刻……」：只在 12–18 点出；称呼换成设置里的名字，没有名字时从「此时此刻」开始。
const GREETED = /^下午好，C\.le\.\s*/;
export function personalize(text: string, name: string, hour: number): string | null {
  if (!GREETED.test(text)) {
    return text;
  }
  if (hour < 12 || hour >= 18) {
    return null;
  }
  return name ? text.replace(GREETED, `下午好，${name}。`) : text.replace(GREETED, "");
}

export function withName(template: string, name: string): string {
  return name
    ? template.replace("{name}", name)
    : template.replace(/[，,]\s*\{name\}/, "").replace("{name}", "");
}

export function allPrompts(data?: PromptsData | null): PromptItem[] {
  const out: PromptItem[] = [];
  for (const category of (data && data.categories) || []) {
    for (const text of [...(category.user || []), ...(category.fable || [])]) {
      out.push({
        category: category.id,
        en: category.en,
        zh: category.zh,
        note: category.note,
        text,
      });
    }
  }
  return out;
}

function weightedCategory(weights: Record<string, number>, random: Random): string {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let roll = random() * total;
  for (const [id, w] of entries) {
    roll -= w;
    if (roll < 0) {
      return id;
    }
  }
  return entries[entries.length - 1][0];
}

export interface PickPromptArgs {
  data?: PromptsData | null;
  now: number;
  history?: Record<string, number>;
  random?: Random;
  name?: string;
}

// 选下一句。history: {text → 上次显示的时间}；24 小时内出过的不再出（全出过了就选最久以前的）。
export function pickPrompt({
  data,
  now,
  history = {},
  random = Math.random,
  name = "",
}: PickPromptArgs): PickedPrompt {
  const date = new Date(now);
  const hour = date.getHours();
  const fresh = (item: PromptItem) => !history[item.text] || now - history[item.text] >= DAY;
  const usable: Array<PromptItem & { shown: string }> = [];
  for (const item of allPrompts(data)) {
    const shown = personalize(dropGlosses(item.text), name, hour);
    if (shown) {
      usable.push({ ...item, shown });
    }
  }
  const category = weightedCategory(
    weightsFor(hour, [...new Set(usable.map((item) => item.category))]),
    random,
  );
  let pool = usable.filter((item) => item.category === category && fresh(item));
  if (!pool.length) {
    pool = usable.filter(fresh);
  }
  if (!pool.length) {
    pool = usable.toSorted((a, b) => (history[a.text] || 0) - (history[b.text] || 0)).slice(0, 1);
  }
  const item = pool[Math.floor(random() * pool.length) % pool.length];
  return {
    kind: "prompt",
    category: item.category,
    en: item.en,
    zh: item.zh,
    note: item.note,
    text: item.shown,
    key: item.text,
  };
}

const SEASON_NAMES = new Map([
  ["spring", "春"],
  ["summer", "夏"],
  ["autumn", "秋"],
  ["winter", "冬"],
]);

export interface TodayData {
  festivals?: Array<{ name: string; kind?: string }>;
  holiday?: string;
  term?: string;
  season?: string;
  recent?: { text?: string; folderName?: string; category?: string };
}

export interface EggCandidatesArgs {
  today?: TodayData | null;
  now: number;
  name?: string;
  eggsToday?: Record<string, boolean>;
  lastType?: string;
}

// 彩蛋候选：有数据才有；普通类每天一次，节日 / 假日不限次数但不连续。
export function eggCandidates({
  today,
  now,
  name = "",
  eggsToday = {},
  lastType = "",
}: EggCandidatesArgs): EggCandidate[] {
  const hour = new Date(now).getHours();
  const out: EggCandidate[] = [];
  const greet = GREETINGS[bucketOf(hour)];
  if (!eggsToday.greeting) {
    out.push({
      type: "greeting",
      text: withName(greet[Math.floor(now / 60_000) % greet.length], name),
    });
  }
  if (today) {
    // Calendar candidates are only supplied by today's RPC data. Invalid or
    // incomplete calendar payloads must not invent a holiday or season.
    const festivals = Array.isArray(today.festivals)
      ? today.festivals.filter((item) => typeof item?.name === "string" && item.name !== "")
      : [];
    const festival =
      festivals.find((item) => item.kind === "big" || item.kind === "term") || festivals[0];
    if (lastType !== "festival") {
      if (festival) {
        out.push({
          type: "festival",
          text: `今天是[[${festival.name}]]。忙完手上这一段，留一点时间给自己和身边的人。`,
        });
      } else if (typeof today.holiday === "string" && today.holiday) {
        out.push({
          type: "festival",
          text: `今天放${today.holiday}的假。要做的事挑[[最小的一件]]做完就好，剩下的交给明天。`,
        });
      }
    }
    if (typeof today.term === "string" && today.term && !eggsToday.term) {
      out.push({
        type: "term",
        text: `今天[[${today.term}]]。节气换了一格，手上的事要不要也换一换节奏？`,
      });
    } else if (!today.term && !eggsToday.season) {
      const season = SEASON_NAMES.get(today.season ?? "");
      if (season) {
        out.push({
          type: "season",
          text: `${season}天了。这个季节里，你[[最想做完]]的是哪一件事？`,
        });
      }
    }
  }
  const recent = today?.recent;
  if (recent?.text && !eggsToday.memory) {
    const text = stripMarks(recent.text);
    const where = recent.folderName ? `在 ${recent.folderName} ` : "";
    out.push({
      type: "memory",
      text:
        recent.category === "open"
          ? `上次你${where}停在了「[[${text}]]」，今天要先把它落位吗？`
          : `上次${where}定下了「[[${text}]]」，今天还照这个走吗？`,
    });
  }
  return out;
}

export interface ShouldEggArgs {
  shownToday?: number;
  eggsCount?: number;
  candidates?: EggCandidate[];
  random?: Random;
}

// 这一次出不出彩蛋：节日当天首句回退优先；之后彩蛋占比不超过三成。
const FESTIVAL_WEIGHT = 3;
export function shouldEgg({
  shownToday = 0,
  eggsCount = 0,
  candidates = [],
  random = Math.random,
}: ShouldEggArgs): boolean {
  if (!candidates.length) {
    return false;
  }
  if (shownToday === 0 && candidates.some((egg) => egg.type === "festival")) {
    return true;
  }
  if ((eggsCount + 1) / (shownToday + 1) > EGG_SHARE) {
    return false;
  }
  return random() < EGG_SHARE;
}

export function pickEgg(
  candidates: EggCandidate[],
  random: Random = Math.random,
  { first = false }: { first?: boolean } = {},
): EggCandidate {
  const festival = candidates.find((egg) => egg.type === "festival");
  if (first && festival) {
    return festival;
  }
  const weight = (egg: EggCandidate) => (egg.type === "festival" ? FESTIVAL_WEIGHT : 1);
  let roll = random() * candidates.reduce((sum, egg) => sum + weight(egg), 0);
  for (const egg of candidates) {
    roll -= weight(egg);
    if (roll < 0) {
      return egg;
    }
  }
  return candidates[candidates.length - 1];
}

/** 现写的句子里，24 小时内没出过的第一句。 */
export function pickLive(
  lines: readonly string[],
  history: Record<string, number>,
  now: number,
): string | undefined {
  return lines.find((text) => !history[text] || now - history[text] >= DAY);
}

export function tokens(text: unknown): Token[] {
  // [[关键词]] → 强调；其余逐字。返回 [{ch, kw}]
  const out: Token[] = [];
  const parts = String(text).split(/(\[\[[^\]]+\]\])/);
  for (const part of parts) {
    const kw = part.startsWith("[[");
    for (const ch of kw ? part.slice(2, -2) : part) {
      out.push({ ch, kw });
    }
  }
  return out;
}

export const charDelay = (length: number): number => Math.min(18, 1200 / Math.max(1, length));

export interface MetreStage {
  melody?(line: Element, quick?: boolean): void;
  finishLine?(): void;
  lights?(): void;
  turn?(rect?: DOMRect | null): void;
}

export interface MetreDomObserveOptions {
  childList?: boolean;
  attributes?: boolean;
  attributeFilter?: string[];
}

interface SessionRow {
  key?: string;
  label?: string;
  derivedTitle?: string;
  updatedAt?: number;
  archived?: boolean;
}

export interface MetreHomeDeps {
  doc: Document;
  win: Window;
  storage?: Storage;
  sessionStorage?: Storage;
  now?: () => number;
  random?: Random;
  setTimeout?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (timer: ReturnType<typeof setTimeout>) => void;
  getPromptsData?: () => PromptsData | undefined;
  rpc?: (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>;
  getLocationHref?: () => string;
  getPathname?: () => string;
  isReducedMotion?: () => boolean;
  stage?: MetreStage;
  observeDom?: (
    callback: (records: MutationRecord[]) => void,
    root: Element,
    options: MetreDomObserveOptions,
  ) => { disconnect(): void } | null | undefined;
}

export interface MetreHome {
  show(): void;
  readonly current: CurrentItem | null;
  sync(): void;
  syncTitle(): void;
  enter(withLine: boolean): void;
  onSwitch(): void;
  refreshToday(): Promise<void>;
  attach(): void;
  detach(): void;
  destroy(): void;
  intervalFor: typeof intervalFor;
  weightsFor: typeof weightsFor;
  bucketOf: typeof bucketOf;
  stripMarks: typeof stripMarks;
  dropGlosses: typeof dropGlosses;
  personalize: typeof personalize;
  withName: typeof withName;
  allPrompts: typeof allPrompts;
  pickPrompt: typeof pickPrompt;
  eggCandidates: typeof eggCandidates;
  shouldEgg: typeof shouldEgg;
  pickEgg: typeof pickEgg;
  tokens: typeof tokens;
  charDelay: typeof charDelay;
  EGG_SHARE: number;
}

export function createMetreHome(deps: MetreHomeDeps): MetreHome {
  const { doc, win } = deps;
  const nowFn = deps.now ?? (() => Date.now());
  const random = deps.random ?? Math.random;
  const setTimer =
    deps.setTimeout ?? ((callback: () => void, ms: number) => setTimeout(callback, ms));
  const clearTimer =
    deps.clearTimeout ?? ((timer: ReturnType<typeof setTimeout>) => clearTimeout(timer));
  const getStorage = () => deps.storage ?? win.localStorage;
  const getPromptsData = deps.getPromptsData ?? (() => undefined);

  const load = <T>(key: string, fallback: T): T => {
    try {
      return JSON.parse(getStorage().getItem(key) || "") || fallback;
    } catch {
      return fallback;
    }
  };
  const save = (key: string, value: unknown) => {
    try {
      getStorage().setItem(key, JSON.stringify(value));
    } catch {
      /* 坏掉就当没有 */
    }
  };
  const todayStamp = (now: number) => new Date(now).toDateString();
  const userName = () => {
    try {
      return String(getStorage().getItem(NAME_KEY) || "")
        .trim()
        .slice(0, 24);
    } catch {
      return "";
    }
  };

  const isMetre = () => doc.documentElement.getAttribute("data-laolao-mode") === "metre";
  const reduced = () => {
    if (deps.isReducedMotion) {
      return deps.isReducedMotion();
    }
    return (
      doc.documentElement.hasAttribute("data-pinkie-reduce-motion") ||
      Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
    );
  };
  const rpc = (method: string, params: Record<string, unknown>) => {
    if (deps.rpc) {
      return deps.rpc(method, params);
    }
    return Promise.reject(new Error("offline"));
  };
  const sessionKey = () => {
    try {
      const href = deps.getLocationHref ? deps.getLocationHref() : win.location.href;
      return new URL(href).searchParams.get("session") || "";
    } catch {
      return "";
    }
  };
  const pathname = () => {
    if (deps.getPathname) {
      return deps.getPathname();
    }
    try {
      return win.location.pathname;
    } catch {
      return "";
    }
  };

  let box: HTMLDivElement | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let hovering = false;
  let current: CurrentItem | null = null;
  let today: TodayData | null = null;
  let todayFor = "";
  let todayAt = 0;
  let todayRequest = 0;
  let liveFor = "";
  let liveLines: string[] = [];
  let opening = 0;
  let titleEl: HTMLSpanElement | null = null;
  let enterTimer: ReturnType<typeof setTimeout> | null = null;
  let melodyTimer: ReturnType<typeof setTimeout> | null = null;
  let renderTimer: ReturnType<typeof setTimeout> | null = null;
  let mountedLine = false;
  let melodyEpoch = 0;
  let renderEpoch = 0;
  const canAnimateLine = (line: Element): boolean =>
    line.isConnected && isMetre() && !reduced() && !doc.hidden;
  function finishLine(): void {
    melodyEpoch += 1;
    if (melodyTimer !== null) {
      clearTimer(melodyTimer);
      melodyTimer = null;
    }
    deps.stage?.finishLine?.();
    box?.querySelector(".pk-metre-prompt__text")?.classList.remove("is-wait");
  }
  const ownsLine = (): boolean => mountedLine || melodyTimer !== null || renderTimer !== null;
  const finishActiveLine = (): void => {
    if (isMetre() || ownsLine()) {
      finishLine();
    }
  };
  function clearRenderTimer(): void {
    renderEpoch += 1;
    if (renderTimer !== null) {
      clearTimer(renderTimer);
      renderTimer = null;
    }
  }
  const clearMainTimer = (): void => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  };
  const clearEnterTimer = (): void => {
    if (enterTimer !== null) {
      clearTimer(enterTimer);
      enterTimer = null;
    }
  };
  let lineEl: HTMLElement | null = null;
  let firstShown = false;
  let syncTimer: ReturnType<typeof setTimeout> | null = null;
  let observer: { disconnect(): void } | null = null;
  let attached = false;

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
  ): HTMLElementTagNameMap[K] => Object.assign(doc.createElement(tag), { className });

  function build(): HTMLDivElement {
    const boxEl = el("div", "pk-metre-prompt");
    box = boxEl;
    const label = el("span", "pk-metre-prompt__kind");
    const line = el("p", "pk-metre-prompt__text");
    const next = el("button", "pk-metre-prompt__next");
    Object.assign(next, { type: "button", title: "换一句", textContent: "换一句 →" });
    next.setAttribute("aria-label", "换一句");
    // 第六版：上面一行是「速度记号」——类别、♩ = 72、四个拍点（背景点阵每拍把 data-beat 改一次），右边「换一句」。
    const tempo = el("span", "pk-metre-tempo");
    tempo.setAttribute("aria-hidden", "true");
    tempo.dataset.beat = "0";
    tempo.innerHTML =
      '<span class="pk-metre-tempo__mark">♩ = 72</span><i></i><i></i><i></i><i></i>';
    const head = el("div", "pk-metre-prompt__head");
    const row = el("div", "pk-metre-prompt__row");
    head.append(label, tempo, next);
    row.append(line);
    boxEl.append(head, row);
    boxEl.addEventListener("mouseenter", () => {
      hovering = true;
    });
    boxEl.addEventListener("mouseleave", () => {
      hovering = false;
      arm();
    });
    next.addEventListener("click", () => {
      show(true);
    });
    return boxEl;
  }

  function render(item: CurrentItem, manual: boolean): void {
    if (!box) {
      return;
    }
    finishLine();
    clearRenderTimer();
    const owner = melodyEpoch;
    const renderOwner = renderEpoch;
    const label = box.querySelector<HTMLSpanElement>(".pk-metre-prompt__kind")!;
    const line = box.querySelector<HTMLParagraphElement>(".pk-metre-prompt__text")!;
    label.textContent = item.kind === "egg" ? "" : (item.en ?? "");
    label.title =
      item.kind === "egg"
        ? ""
        : CATEGORY_NOTES[item.category ?? ""] ||
          (item.note ? `${item.zh}：${item.note}` : (item.zh ?? ""));
    label.hidden = item.kind === "egg";
    line.setAttribute("aria-label", stripMarks(item.text));
    const list = tokens(item.text);
    const step = charDelay(list.length);
    const animate = canAnimateLine(line);
    const write = () => {
      if (renderOwner !== renderEpoch) {
        return;
      }
      renderTimer = null;
      if (!line.isConnected) {
        return;
      }
      // A cancelled melody may still have a pending text update; settle the
      // latest prompt without starting another animation.
      const play = animate && owner === melodyEpoch && canAnimateLine(line);
      // 逐字一个 span（浮现用）；同一个关键词的字包在一个 .pk-metre-kw 里（下划线连成一条）；行尾标点与前字绑定防行首孤立逗号。
      const nodes: HTMLElement[] = [];
      const NO_START = /^[，。！？、；：）》」』】…—.,!?;:)]$/;
      let group: HTMLSpanElement | null = null;
      list.forEach(({ ch, kw }, index) => {
        const span = doc.createElement("span");
        span.className = "pk-metre-ch";
        span.textContent = ch;
        if (play) {
          span.style.animationDelay = `${Math.round(index * step)}ms`;
        }
        if (kw) {
          if (!group) {
            group = doc.createElement("span");
            group.className = "pk-metre-kw";
            nodes.push(group);
          }
          group.append(span);
        } else if (NO_START.test(ch) && nodes.length) {
          group = null;
          const prev = nodes[nodes.length - 1];
          if (prev.dataset?.pkNoBreak === "1") {
            prev.append(span);
          } else {
            const w = doc.createElement("span");
            w.style.whiteSpace = "nowrap";
            w.dataset.pkNoBreak = "1";
            w.append(prev, span);
            nodes[nodes.length - 1] = w;
          }
        } else {
          group = null;
          nodes.push(span);
        }
      });
      line.replaceChildren(...nodes);
      line.classList.remove("is-sung");
      line.classList.toggle("is-enter", play);
      line.style.setProperty("--metre-reveal", Math.round(list.length * step + 320) + "ms");
      line.classList.remove("is-leave");
      if (play && firstShown && !line.classList.contains("is-wait")) {
        deps.stage?.melody?.(line, manual);
      }
    };
    // Automatic rotation keeps its leave fade. An explicit "换一句" click
    // must commit text and aria together in this event, so rapid clicks always
    // replace the active quick melody rather than waiting behind a stale line.
    if (!manual && animate && line.childNodes.length) {
      line.classList.add("is-leave");
      renderTimer = setTimer(write, 220);
    } else {
      write();
    }
  }

  function show(manual = false): void {
    if (!box) {
      return;
    }
    const now = nowFn();
    const history = load<Record<string, number>>(HISTORY_KEY, {});
    const stamp = todayStamp(now);
    const eggs = load<{
      day?: string;
      shown?: number;
      count?: number;
      types?: Record<string, boolean>;
      last?: string;
    }>(EGG_KEY, {});
    const day =
      eggs.day === stamp
        ? {
            day: stamp,
            shown: eggs.shown ?? 0,
            count: eggs.count ?? 0,
            types: eggs.types ?? {},
            last: eggs.last ?? "",
          }
        : { day: stamp, shown: 0, count: 0, types: {} as Record<string, boolean>, last: "" };
    const name = userName();
    const candidates = eggCandidates({
      today: todayFor === sessionKey() ? today : null,
      now,
      name,
      eggsToday: day.types,
      lastType: day.last,
    });
    const written = pickLive(liveLines, history, now);
    let item: CurrentItem;
    if (written) {
      item = { kind: "egg", text: written };
      day.last = "";
      history[written] = now;
      save(HISTORY_KEY, history);
    } else if (shouldEgg({ shownToday: day.shown, eggsCount: day.count, candidates, random })) {
      const egg = pickEgg(candidates, random, { first: day.shown === 0 });
      item = { kind: "egg", text: egg.text };
      day.types[egg.type] = true;
      day.count += 1;
      day.last = egg.type;
    } else {
      day.last = "";
      const picked = pickPrompt({ data: getPromptsData(), now, history, random, name });
      item = picked;
      history[picked.key] = now;
      for (const [text, at] of Object.entries(history)) {
        if (now - at >= DAY) {
          delete history[text];
        }
      }
      save(HISTORY_KEY, history);
    }
    day.shown += 1;
    save(EGG_KEY, day);
    current = item;
    render(item, manual);
    arm();
  }

  function arm(): void {
    clearMainTimer();
    if (!box || !box.isConnected || doc.hidden || hovering) {
      return;
    }
    timer = setTimer(
      () => {
        timer = null;
        if (!hovering && !doc.hidden && box?.isConnected) {
          void refreshLive();
          show();
        }
      },
      intervalFor(new Date(nowFn()).getHours()),
    );
  }

  // 请求 6 秒就放手，后台会接着写完存下来：没拿到时下一次换句再问，那时就是现成的。
  async function refreshLive(): Promise<void> {
    const date = new Date(nowFn());
    const key = `${date.toDateString()}:${bucketOf(date.getHours())}`;
    if (liveFor === key) {
      return;
    }
    liveFor = key;
    liveLines = [];
    try {
      const listed = await rpc("sessions.list", {
        agentId: "metre",
        includeDerivedTitles: true,
        limit: 20,
      });
      const rows = Array.isArray(listed?.sessions) ? (listed.sessions as SessionRow[]) : [];
      const recent = rows
        .filter(
          (row) =>
            row.key?.startsWith("agent:metre:") && !row.key.includes(":subagent:") && !row.archived,
        )
        .map((row) => ({
          title: row.label || row.derivedTitle || "",
          when: row.updatedAt ? new Date(row.updatedAt).toLocaleDateString("zh-CN") : "",
        }))
        .filter((row) => row.title);
      const pad = (value: number) => String(value).padStart(2, "0");
      const result = await rpc("pinkie.home.lines", {
        mode: "metre",
        name: userName(),
        recent,
        date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
        hour: date.getHours(),
      });
      const lines = Array.isArray(result?.lines) ? result.lines : [];
      if (liveFor === key) {
        liveLines = lines.filter((text): text is string => typeof text === "string" && text !== "");
        save(LIVE_KEY, liveLines.length > 0);
      }
    } catch {
      if (liveFor === key) {
        liveFor = "";
      }
    }
  }

  async function refreshToday(): Promise<void> {
    const key = sessionKey();
    if (today && todayFor === key && nowFn() - todayAt < 30 * 60_000) {
      return;
    }
    const request = ++todayRequest;
    if (todayFor !== key) {
      today = null;
      todayFor = key;
    }
    try {
      const result = await rpc(
        "pinkie.metre.today",
        key.startsWith("agent:metre:") ? { sessionKey: key } : {},
      );
      if (request === todayRequest && sessionKey() === key && result && result.ok !== false) {
        todayAt = nowFn();
        today = result as TodayData;
      }
    } catch {
      /* 没数据就不出那几类彩蛋 */
    }
  }

  // 对话页左上角的会话标题（内容区顶上左边是这次会话的名字）。
  // 名字直接取侧栏里选中的那一行，不另发请求；首页和没有选中会话时不出现。
  function syncTitle(): void {
    const root = doc.documentElement;
    const header =
      isMetre() && root.getAttribute("data-laolao-startup-home") !== "1"
        ? doc.querySelector<HTMLElement>(".dashboard-header")
        : null;
    // 选了外部引擎时：侧栏这一行还是外层 Metre 会话，未必起过名；引擎线自己的标题更准，优先用它。
    const engineTitle =
      header && root.getAttribute("data-pk-engine") === "on"
        ? (root.dataset.pkEngineTitle || "").trim()
        : "";
    const onUsage = /^\/usage(?:\/|$)/.test(pathname());
    const sideName = header
      ? onUsage
        ? "用量"
        : (
            [
              ...doc.querySelectorAll<HTMLElement>(
                "aside.sidebar .sidebar-recent-session--active .sidebar-recent-session__name",
              ),
            ].find((node) => node.getClientRects().length)?.textContent || ""
          ).trim()
      : "";
    const name = engineTitle || sideName;
    if (!name) {
      if (titleEl?.isConnected) {
        titleEl.remove();
      }
      return;
    }
    if (!titleEl) {
      titleEl = doc.createElement("span");
      titleEl.className = "pk-metre-title";
    }
    if (titleEl.textContent !== name) {
      titleEl.textContent = name;
      titleEl.title = name;
    }
    if (titleEl.parentElement !== header) {
      header!.prepend(titleEl);
    }
  }

  function enter(withLine: boolean): void {
    const root = doc.documentElement;
    const main = doc.querySelector<HTMLElement>("main.content");
    if (!isMetre() || reduced() || doc.hidden || !main) {
      return;
    }
    clearEnterTimer();
    lineEl?.remove();
    lineEl = null;
    root.removeAttribute("data-metre-enter");
    void root.offsetWidth; // 拿掉再放上，CSS 动画才会从头来
    root.setAttribute(
      "data-metre-enter",
      root.getAttribute("data-laolao-startup-home") === "1" || box?.isConnected ? "home" : "chat",
    );
    const line = box?.isConnected ? box.querySelector<HTMLElement>(".pk-metre-prompt__text") : null;
    main.getBoundingClientRect();
    if (line) {
      finishLine();
      const owner = melodyEpoch;
      line.classList.remove("is-enter");
      line.classList.add("is-wait");
      melodyTimer = setTimer(() => {
        if (owner !== melodyEpoch) {
          return;
        }
        melodyTimer = null;
        line.classList.remove("is-wait");
        if (!canAnimateLine(line)) {
          return;
        }
        void line.offsetWidth;
        line.classList.add("is-enter");
        deps.stage?.melody?.(line);
      }, 208);
    }
    if (!withLine && root.getAttribute("data-metre-enter") === "home") {
      deps.stage?.lights?.();
    }
    enterTimer = setTimer(() => {
      root.removeAttribute("data-metre-enter");
      lineEl?.remove();
      lineEl = null;
    }, 1700);
  }

  // 换会话：等新内容到了再显（第一组消息换了、或者出了欢迎页），最多等 600ms；预备拍还盖着时不另做
  function onSwitch(): void {
    finishActiveLine();
    if (!isMetre() || reduced() || doc.querySelector(".pk-metre-transition")) {
      return;
    }
    if (deps.stage?.turn) {
      deps.stage.turn(doc.querySelector<HTMLElement>("main.content")?.getBoundingClientRect());
      return;
    }
    const before = doc.querySelector(".chat-thread .chat-group");
    const t0 = nowFn();
    const wait = () => {
      const now = doc.querySelector(".chat-thread .chat-group");
      if ((now && now !== before) || box?.isConnected || nowFn() - t0 > 600) {
        enter(true);
      } else {
        setTimer(wait, 40);
      }
    };
    setTimer(wait, 40);
  }

  function sync(): void {
    syncTitle();
    const welcome = isMetre()
      ? [...doc.querySelectorAll<HTMLElement>(".agent-chat__welcome")].find(
          (node) => node.getClientRects().length,
        )
      : null;
    if (!welcome) {
      if (ownsLine()) {
        finishLine();
        clearRenderTimer();
        box?.remove();
        mountedLine = false;
      }
      hovering = false;
      clearMainTimer();
      if (doc.documentElement.getAttribute("data-metre-enter") === "wait") {
        doc.documentElement.removeAttribute("data-metre-enter");
      }
      return;
    }
    if (!box) {
      build();
    }
    if (box!.parentElement !== welcome) {
      welcome.append(box!);
      mountedLine = true;
      void refreshToday();
      const written = refreshLive();
      const turn = ++opening;
      const open = () => {
        if (turn !== opening || !box || box.parentElement !== welcome || !welcome.isConnected) {
          return;
        }
        opening++;
        show();
        if (!firstShown) {
          firstShown = true;
          const go = (n: number): void => {
            if (doc.documentElement.hasAttribute("data-laolao-splash-metre") && n < 25) {
              setTimer(() => go(n + 1), 200);
            } else {
              enter(false);
            }
          };
          go(0);
        }
      };
      // 上次有现写的句子，第一句最多等它 3 秒；没有就马上出题库。
      if (load<boolean>(LIVE_KEY, false)) {
        void written.then(open);
        setTimer(open, LIVE_WAIT_MS);
      } else {
        open();
      }
    } else if (!timer && !hovering && !doc.hidden) {
      arm();
    }
  }

  const onVisibility = () => {
    if (doc.hidden) {
      clearMainTimer();
      finishActiveLine();
    } else {
      arm();
    }
  };
  const onMotionChange = () => {
    if (reduced()) {
      finishActiveLine();
    }
  };
  const queueSync = () => {
    if (!attached || syncTimer !== null) {
      return;
    }
    syncTimer = setTimer(() => {
      syncTimer = null;
      if (attached) {
        sync();
      }
    }, 0);
  };
  const onSweep = () => enter(false);
  const onSessionSelected = () => onSwitch();

  // 刚打开 App：进场前先压暗，不先闪一下。原来是模块加载时的副作用，改为 attach 时才做。
  function primeStartupEnter(): void {
    const seen = (() => {
      try {
        return (
          (deps.sessionStorage ?? win.sessionStorage).getItem("laolao:startup-home-seen") || ""
        );
      } catch {
        return "";
      }
    })();
    if (reduced() || (!doc.documentElement.hasAttribute("data-laolao-splash-metre") && seen)) {
      return;
    }
    doc.documentElement.setAttribute("data-metre-enter", "wait");
    setTimer(() => {
      if (doc.documentElement.getAttribute("data-metre-enter") === "wait") {
        doc.documentElement.removeAttribute("data-metre-enter");
      }
    }, 8000);
  }

  function attach(): void {
    if (attached) {
      return;
    }
    attached = true;
    primeStartupEnter();
    doc.addEventListener("visibilitychange", onVisibility);
    win.addEventListener("pinkie:motion-change", onMotionChange);
    win.addEventListener("pinkie:metre-board-open", finishActiveLine);
    win.addEventListener("pinkie:metre-sweep", onSweep);
    win.addEventListener("pinkie:session-selected", onSessionSelected);
    win.addEventListener("laolao:modechange", queueSync);
    win.addEventListener("pinkie:session-selected", queueSync);
    win.addEventListener("laolao:sessions-changed", queueSync);
    if (deps.observeDom) {
      const root = doc.documentElement;
      observer =
        deps.observeDom(
          (records) => {
            if (!isMetre() && !box?.isConnected && !titleEl?.isConnected) {
              return;
            }
            const mountSelector =
              ".agent-chat__welcome, .dashboard-header, .sidebar-recent-session--active, .sidebar-recent-session__name";
            const hit = records.some((rec) =>
              rec.type === "attributes"
                ? rec.target === root ||
                  (rec.target as Element).matches?.(".sidebar-recent-session")
                : (rec.target as Element).closest?.(".sidebar-recent-session--active") ||
                  [...rec.addedNodes, ...rec.removedNodes].some(
                    (node) =>
                      (node as Element).matches?.(mountSelector) ||
                      (node as Element).querySelector?.(mountSelector),
                  ),
            );
            if (hit) {
              queueSync();
            }
          },
          root,
          {
            childList: true,
            attributes: true,
            attributeFilter: [
              "class",
              "data-laolao-startup-home",
              "data-laolao-mode",
              "data-pk-engine",
              "data-pk-engine-title",
            ],
          },
        ) ?? null;
    }
    queueSync();
  }

  function detach(): void {
    if (!attached) {
      return;
    }
    attached = false;
    if (ownsLine()) {
      finishLine();
      clearRenderTimer();
    }
    if (syncTimer !== null) {
      clearTimer(syncTimer);
      syncTimer = null;
    }
    doc.removeEventListener("visibilitychange", onVisibility);
    win.removeEventListener("pinkie:motion-change", onMotionChange);
    win.removeEventListener("pinkie:metre-board-open", finishActiveLine);
    win.removeEventListener("pinkie:metre-sweep", onSweep);
    win.removeEventListener("pinkie:session-selected", onSessionSelected);
    win.removeEventListener("laolao:modechange", queueSync);
    win.removeEventListener("pinkie:session-selected", queueSync);
    win.removeEventListener("laolao:sessions-changed", queueSync);
    observer?.disconnect();
    observer = null;
  }

  function destroy(): void {
    if (!attached && ownsLine()) {
      finishLine();
      clearRenderTimer();
    }
    detach();
    clearMainTimer();
    clearEnterTimer();
    lineEl?.remove();
    lineEl = null;
    if (box?.isConnected) {
      box.remove();
    }
    box = null;
    mountedLine = false;
    titleEl?.remove();
    titleEl = null;
    current = null;
  }

  return {
    show,
    get current() {
      return current;
    },
    sync,
    syncTitle,
    enter,
    onSwitch,
    refreshToday,
    attach,
    detach,
    destroy,
    intervalFor,
    weightsFor,
    bucketOf,
    stripMarks,
    dropGlosses,
    personalize,
    withName,
    allPrompts,
    pickPrompt,
    eggCandidates,
    shouldEgg,
    pickEgg,
    tokens,
    charDelay,
    EGG_SHARE,
  };
}
