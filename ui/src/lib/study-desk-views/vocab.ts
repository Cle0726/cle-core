/**
 * Study desk vocabulary notebook view & selection-action integration.
 * Migrated from legacy `laolao-study-desk-vocab.js` into native `cle-core` TypeScript.
 * Zero global `window.__*` mutations, zero `MutationObserver`, zero module-load side effects.
 */

export type VocabFilter = "all" | "due" | "resting" | "pending" | "failed";
export type VocabLayout = "cards" | "table";
export type VocabStatus = "pending" | "organizing" | "ready" | "failed";

export interface VocabExamTag {
  id: string;
  tier: string;
}

export interface VocabCollocation {
  en: string;
  zh: string;
}

export interface VocabExample {
  en: string;
  zh?: string;
}

export interface VocabWord {
  id: string;
  word: string;
  status: VocabStatus;
  phonetic?: string;
  pos?: string;
  meaning?: string;
  hint?: string;
  error?: string;
  homophone?: string;
  userHomophone?: string;
  memory?: string;
  collocations?: VocabCollocation[];
  example?: VocabExample;
  examTip?: string;
  exams?: VocabExamTag[];
  reviewLevel?: number;
  reviewCount?: number;
  nextReviewAt?: number;
  createdAt?: number;
  sourceNoteId?: string;
}

export interface VocabExamDef {
  id: string;
  name: string;
  short: string;
  approxSize?: number;
}

export interface VocabExamStats {
  total: number;
  mastered: number;
  learning: number;
}

export interface VocabCounts {
  total: number;
  due: number;
  resting: number;
  pending: number;
  failed: number;
  byExam?: Record<string, VocabExamStats>;
}

export interface VocabImportedList {
  id?: string;
  name: string;
  total: number;
  covered: number;
  exam?: string;
}

export interface VocabSettings {
  exams: string[];
  primary: string;
}

export interface VocabListResponse {
  words: VocabWord[];
  counts: VocabCounts;
  exams?: VocabExamDef[];
  lists?: VocabImportedList[];
  settings?: VocabSettings;
  model?: string;
  organizing?: boolean;
  retagging?: boolean;
}

export interface VocabAddResult {
  added: Array<{ id?: string; word: string }>;
  duplicates: string[];
}

export interface VocabRoute {
  query?: string;
  wordId?: string;
  review?: boolean;
  started?: boolean;
  from?: string;
}

export interface VocabUiState {
  filter: VocabFilter;
  query: string;
  examFilter: string;
  layout: VocabLayout;
}

export interface VocabSelectionPayload {
  text: string;
  assistant?: unknown;
  library?: unknown;
  desk?: unknown;
}

export interface VocabSelectionSpec {
  id: string;
  order: number;
  when: (payload: VocabSelectionPayload) => boolean;
  create: () => HTMLButtonElement;
  run: (payload: VocabSelectionPayload) => void;
}

export interface VocabKitAdapter {
  star?: (kind: "" | "half" | "full" | "gold") => HTMLElement;
  stars?: (kinds: Array<"" | "half" | "full" | "gold">, opts?: { label?: string }) => HTMLElement;
}

export interface VocabDeskAdapter {
  icon: (name: string, opts?: { size?: string }) => HTMLElement;
  sticker?: (name: string) => string;
  local: () => Record<string, unknown>;
  isFocused?: () => boolean;
  askRef?: (ref: string, label: string) => void;
  revealRef?: (ref: string) => void;
}

export interface VocabMotionAdapter {
  reduced?: boolean;
  confettiAt?: (anchor: HTMLElement, size?: "small" | "large") => void;
}

export interface VocabViewContext {
  desk: VocabDeskAdapter;
  pane?: unknown;
  motion?: VocabMotionAdapter;
  kit?: VocabKitAdapter;
  request: <T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    timeout?: number,
  ) => Promise<T>;
  go: (view: string, params?: Record<string, unknown>) => void;
  startDrill?: (opts: {
    source: string;
    scope: { kind: string };
    size: number;
    returnTo: string;
  }) => void;
  storage?: Pick<Storage, "getItem" | "setItem">;
  speechSynthesis?: SpeechSynthesis | null;
}

export interface VocabViewHandle {
  unmount: () => void;
  keydown: (event: KeyboardEvent) => void;
  pause: () => void;
  resume: () => void;
}

export const VOCAB_FILTERS: ReadonlyArray<readonly [VocabFilter, string]> = [
  ["all", "全部"],
  ["due", "待复习"],
  ["resting", "过几天"],
  ["pending", "整理中"],
  ["failed", "需重试"],
];

export const VOCAB_LAYOUT_KEY = "pinkie.vocab.layout";

/**
 * Matches lines containing grammar/usage explanation text rather than a simple vocabulary entry.
 */
export const VOCAB_RULE_HINT =
  /[A-Za-z]|后接|后面|接动|区别|用于|用法|表示|不能|必须|一般|注意|句|[。！？]/;

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) {
    node.className = cls;
  }
  if (text != null) {
    node.textContent = text;
  }
  return node;
}

export function readVocabLayout(storage?: Pick<Storage, "getItem"> | null): VocabLayout {
  try {
    const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    return store?.getItem(VOCAB_LAYOUT_KEY) === "table" ? "table" : "cards";
  } catch {
    return "cards";
  }
}

export function saveVocabLayout(
  value: VocabLayout,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  try {
    const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    store?.setItem(VOCAB_LAYOUT_KEY, value);
  } catch {
    // Ignore storage write failure in restricted contexts.
  }
}

export function formatNextReviewLabel(at?: number | null, now = Date.now()): string {
  const days = Math.round(((Number(at) || 0) - now) / 86_400_000);
  if (!at || days <= 0) {
    return "今天复习";
  }
  if (days === 1) {
    return "明天复习";
  }
  return `${days} 天后复习`;
}

export function speakEnglishTerm(
  text: string,
  synth?: SpeechSynthesis | null,
): SpeechSynthesisUtterance | undefined {
  const engine = synth ?? (typeof window !== "undefined" ? window.speechSynthesis : null);
  if (!engine || !text) {
    return;
  }
  engine.cancel();
  const say = new SpeechSynthesisUtterance(text);
  say.lang = "en-US";
  say.rate = 0.9;
  const voice = engine.getVoices?.().find((item) => /^en[-_]US/i.test(item.lang));
  if (voice) {
    say.voice = voice;
  }
  engine.speak(say);
  return say;
}

export function computeVocabMemoryLevel(reviewLevel?: number, reviewCount?: number): number {
  const raw = Number(reviewLevel);
  if (reviewCount !== undefined) {
    return Math.max(0, Math.min(5, (Number.isFinite(raw) ? raw : 0) + (reviewCount ? 1 : 0)));
  }
  return Number.isFinite(raw) ? Math.max(0, Math.min(5, raw + 1)) : 0;
}

export function computeExamStarSlots(
  totalCount: number,
  mastered: number,
  learning: number,
  slotCount = 8,
): Array<"" | "half" | "gold"> {
  const total = Math.max(1, totalCount);
  const slots = Math.min(slotCount, Math.max(0, totalCount));
  const gold = Math.round((mastered / total) * slots);
  const half = Math.min(slots - gold, Math.round((learning / total) * slots));
  return Array.from({ length: slotCount }, (_, i) =>
    i < gold ? "gold" : i < gold + half ? "half" : "",
  );
}

/**
 * Same heuristic as backend: each line is an English word/phrase optionally followed by a short Chinese gloss;
 * grammar explanations or full English sentences are rejected.
 */
export function looksLikeVocab(text: string): boolean {
  const lines = text
    .split(/\n+/)
    .map((line) => line.trim().replace(/^[-*•\d.、)\s]+/, ""))
    .filter(Boolean);
  if (lines.length < 1 || lines.length > 30 || text.length > 600) {
    return false;
  }
  return lines.every((line) => {
    const match =
      /^([A-Za-z][A-Za-z'’\- .()/]*[A-Za-z.)]|[A-Za-z])\s*(?:[-—–:：=,，]\s*)?([^A-Za-z].*)?$/.exec(
        line,
      );
    if (!match) {
      return false;
    }
    const words = match[1].trim().split(/\s+/);
    const hint = (match[2] || "").trim();
    if (
      words.length > 6 ||
      (words.length >= 3 && match[1].endsWith(".") && !/\b(?:sth|sb)\.$/.test(match[1]))
    ) {
      return false;
    }
    return hint.length <= 24 && !VOCAB_RULE_HINT.test(hint);
  });
}

/**
 * Inserts a space between an English collocation and immediately adjacent Chinese characters
 * when selected from answer cards so backend vocab parsing splits term and gloss cleanly.
 */
export function normalizeDeskVocabSelection(text: string): string {
  return text.replace(/([A-Za-z.)])(?=[^\sA-Za-z'’./()-])/g, "$1 ");
}

export function isLearningMode(doc: Document = document, href?: string): boolean {
  if (doc.documentElement?.getAttribute("data-laolao-mode") === "learning") {
    return true;
  }
  const activeSession =
    (href ? new URL(href).searchParams.get("session") : null) ||
    (doc.querySelector(".sidebar-recent-session--active[data-session-key]") as HTMLElement | null)
      ?.dataset.sessionKey ||
    "";
  return activeSession.startsWith("agent:learning:");
}

export interface VocabSelectionDeps {
  isLearning: () => boolean;
  isDeskChatActive?: () => boolean;
  collectDeskChatSelection?: (payload: VocabSelectionPayload, kind: "word") => Promise<void>;
  saveSelectedWords: (text: string) => Promise<void> | void;
}

export function createVocabSelectionSpec(deps: VocabSelectionDeps): VocabSelectionSpec {
  return {
    id: "vocab",
    order: 0,
    when: ({ text, assistant, library, desk }) =>
      deps.isLearning() &&
      (Boolean(assistant) || Boolean(library) || Boolean(desk)) &&
      (desk ? /[A-Za-z]/.test(text) : looksLikeVocab(text)),
    create: () =>
      createEl(
        "button",
        "laolao-learning-selection-save laolao-learning-selection-vocab",
        "记生词",
      ),
    run: (selected) => {
      if (selected.assistant && deps.isDeskChatActive?.() && deps.collectDeskChatSelection) {
        void deps.collectDeskChatSelection(selected, "word").catch(() => {});
        return;
      }
      const text = selected.desk ? normalizeDeskVocabSelection(selected.text) : selected.text;
      void deps.saveSelectedWords(text);
    },
  };
}

export function mountVocabView(root: HTMLElement, ctx: VocabViewContext): VocabViewHandle {
  let keyHandler: ((event: KeyboardEvent) => void) | null = null;
  const desk = ctx.desk;
  const kit = ctx.kit;
  const icon = (name: string, size = "xs") => desk.icon(name, { size });
  const request = <T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    timeout = 20_000,
  ) => ctx.request<T>(`pinkie.learning.vocab.${method}`, params, timeout);

  const synth =
    ctx.speechSynthesis ?? (typeof window !== "undefined" ? window.speechSynthesis : null);
  let speaking: { id: string; utterance: SpeechSynthesisUtterance } | undefined;
  const stopPronunciation = () => {
    speaking = undefined;
    synth?.cancel();
  };
  let alive = true;
  let revision = 0;
  let filter: VocabFilter = "all";
  let query = "";
  let data: VocabListResponse | null = null;
  let poll: ReturnType<typeof setTimeout> | undefined;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let examFilter = "";
  let layout: VocabLayout = readVocabLayout(ctx.storage);

  const localState = desk.local();
  const saved = localState.vocabUi as VocabUiState | undefined;
  if (saved) {
    filter = saved.filter;
    query = saved.query;
    examFilter = saved.examFilter;
    layout = saved.layout;
  }
  const route: VocabRoute = { ...(localState.vocabRoute as VocabRoute | undefined) };
  localState.vocabRoute = null;
  if (route.query) {
    query = route.query;
    filter = "all";
    examFilter = "";
  }

  root.classList.add("pinkie-desk-vocab");
  root.replaceChildren();

  const top = createEl("header", "v-top");
  const title = createEl("h2", "v-title", "生词本");
  const count = createEl("span", "v-count", "正在打开…");
  const filters = createEl("div", "v-filters pk-seg");
  filters.setAttribute("role", "group");
  filters.setAttribute("aria-label", "筛选");
  for (const [id, label] of VOCAB_FILTERS) {
    const b = createEl("button", "", label);
    b.type = "button";
    b.dataset.filter = id;
    b.setAttribute("aria-pressed", String(id === filter));
    b.addEventListener("click", () => {
      filter = id;
      for (const node of filters.children) {
        const btn = node as HTMLElement;
        btn.setAttribute("aria-pressed", String(btn.dataset.filter === id));
      }
      void load();
    });
    filters.append(b);
  }

  const model = createEl("span", "v-model", "内置模型");
  const reviewButton = createEl("button", "v-review", "背一组新的");
  reviewButton.type = "button";
  reviewButton.setAttribute("aria-label", "背一背");
  reviewButton.addEventListener("click", () =>
    ctx.startDrill?.({
      source: "vocab",
      scope: data?.counts?.due ? { kind: "due" } : { kind: "more" },
      size: 10,
      returnTo: "vocab",
    }),
  );

  const heading = createEl("div", "v-heading");
  const bookKicker = createEl("div", "v-book-kicker pk-kicker", "生词本");
  count.classList.add("pk-kicker");
  heading.append(bookKicker, count, title);
  top.append(heading, filters, model, reviewButton);

  const aside = createEl("aside", "v-aside");
  const wordCard = createEl("img", "pk-sticker");
  wordCard.src = desk.sticker?.("vocab-card") || "";
  wordCard.alt = "";
  wordCard.setAttribute("aria-hidden", "true");
  const note = createEl("div", "pk-note");
  note.append(
    createEl("small", "", "碧琪写在页边"),
    document.createTextNode("粉色字是我编的谐音，只帮你记，考试别照着念哦。"),
  );
  aside.append(note, wordCard);

  const shelfStamp = createEl("span", "pk-stamp pk-mstamp", "已收录");
  shelfStamp.hidden = true;

  const examsRow = createEl("div", "v-exams");
  examsRow.setAttribute("role", "group");
  examsRow.setAttribute("aria-label", "我在备考");
  const cover = createEl("div", "v-cover");

  const add = createEl("form", "v-add");
  let draftRevision = 0;
  const input = createEl("textarea");
  input.rows = 2;
  input.placeholder =
    "写下生词，一行一个，可以在后面附中文\n例如：ambulance　或　look forward to 期待";
  input.setAttribute("aria-label", "要加入生词本的单词或短语");
  input.addEventListener("input", () => {
    draftRevision++;
  });
  const submit = createEl("button", "v-add-button", "加入生词本");
  submit.type = "submit";
  submit.prepend(icon("book-a"));
  const addHint = createEl(
    "p",
    "v-add-hint",
    "碧琪会用内置模型整理音标、中文谐音、所备考试的常考搭配和例句；⌘↩ 也能加入。",
  );
  add.append(input, submit, addHint);
  add.addEventListener("submit", (event) => {
    event.preventDefault();
    void addWords();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void addWords();
    }
  });

  const tools = createEl("div", "v-tools");
  const searchBox = createEl("label", "v-search");
  const search = createEl("input");
  search.type = "search";
  search.placeholder = "搜单词、中文、谐音或搭配";
  search.setAttribute("aria-label", "搜索生词本");
  search.value = query;
  searchBox.append(icon("search"), search);
  search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      query = search.value.trim();
      void load();
    }, 180);
  });

  const retryAll = createEl("button", "v-text-button", "全部重新整理");
  retryAll.type = "button";
  retryAll.hidden = true;
  retryAll.addEventListener("click", async () => {
    const ids = (data?.words || [])
      .filter((word) => word.status === "failed")
      .map((word) => word.id);
    if (!ids.length) {
      return;
    }
    retryAll.disabled = true;
    try {
      await request("organize", { ids });
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
    } finally {
      retryAll.disabled = false;
    }
  });

  const examSelect = createEl("select", "v-exam-filter");
  examSelect.setAttribute("aria-label", "按考试筛选");
  examSelect.addEventListener("change", () => {
    examFilter = examSelect.value;
    void load();
  });

  const layoutGroup = createEl("div", "v-layout");
  layoutGroup.setAttribute("role", "group");
  layoutGroup.setAttribute("aria-label", "显示方式");
  const layoutModes: ReadonlyArray<readonly [VocabLayout, string, string]> = [
    ["cards", "卡片", "layout-grid"],
    ["table", "词表", "list"],
  ];
  for (const [id, label, mark] of layoutModes) {
    const b = createEl("button");
    b.type = "button";
    b.dataset.layout = id;
    b.append(icon(mark), createEl("span", "", label));
    b.setAttribute("aria-pressed", String(layout === id));
    b.addEventListener("click", () => {
      layout = id;
      saveVocabLayout(id, ctx.storage);
      for (const node of layoutGroup.children) {
        const btn = node as HTMLElement;
        btn.setAttribute("aria-pressed", String(btn.dataset.layout === id));
      }
      if (data) {
        render();
      }
    });
    layoutGroup.append(b);
  }
  tools.append(searchBox, examSelect, layoutGroup, retryAll);

  const list = createEl("div", "v-list");
  list.setAttribute("aria-live", "polite");
  const toastHost = createEl("div", "v-toast");
  toastHost.setAttribute("role", "status");
  toastHost.hidden = true;
  const compactTitle = createEl("h2", "v-spread-title", "生词本");
  heading.append(compactTitle);
  const compactList = createEl("div", "v-spread-list");
  compactList.setAttribute("aria-label", "手账词表");
  const foot = createEl("footer", "v-foot");
  const manage = createEl("button", "v-text-button", "管理");
  manage.type = "button";
  manage.addEventListener("click", manageDialog);
  foot.append(manage, reviewButton);
  root.append(
    shelfStamp,
    top,
    aside,
    examsRow,
    cover,
    add,
    tools,
    list,
    compactList,
    foot,
    toastHost,
  );

  function toast(text: string, action?: { label: string; run: () => void | Promise<void> }): void {
    clearTimeout(toastTimer);
    toastHost.replaceChildren(createEl("span", "", text));
    toastHost.hidden = false;
    if (action) {
      const b = createEl("button", "", action.label);
      b.type = "button";
      b.addEventListener("click", () => {
        toastHost.hidden = true;
        void action.run();
      });
      toastHost.append(b);
    }
    toastTimer = setTimeout(
      () => {
        toastHost.hidden = true;
      },
      action ? 6000 : 3200,
    );
  }

  async function load(): Promise<void> {
    const token = ++revision;
    try {
      const raw = await request<Partial<VocabListResponse>>("list", {
        filter,
        query,
        limit: 500,
        exam: examFilter,
      });
      const words = Array.isArray(raw?.words) ? raw.words : [];
      if (!alive || token !== revision) {
        return;
      }
      const result: VocabListResponse = {
        ...raw,
        words,
        counts: {
          total: words.length,
          due: 0,
          resting: 0,
          pending: 0,
          failed: 0,
          ...raw?.counts,
        },
      };
      if (speaking && !words.some((word) => word.id === speaking?.id)) {
        stopPronunciation();
      }
      data = result;
      render();

      if (route.wordId) {
        const node = [...root.querySelectorAll<HTMLElement>("[data-id]")].find(
          (n) => n.dataset.id === route.wordId && n.getClientRects().length > 0,
        );
        if (node) {
          node.tabIndex = -1;
          node.scrollIntoView({ block: "center" });
          node.focus();
          delete route.wordId;
        }
      }

      clearTimeout(poll);
      const isFocused = !ctx.pane || (desk.isFocused ? desk.isFocused() : true);
      if ((result.counts.pending || result.retagging) && !document.hidden && isFocused) {
        poll = setTimeout(() => {
          void load();
        }, 2500);
      }

      if (route.review && !route.started) {
        route.started = true;
        ctx.startDrill?.({
          source: "vocab",
          scope: result.counts.due ? { kind: "due" } : { kind: "more" },
          size: 10,
          returnTo:
            route.from && route.from !== "vocab" && route.from !== "drill" ? route.from : "vocab",
        });
        if (!result.counts.due) {
          toast("今天没有到期的，先背一组新的");
        }
      }
    } catch (error) {
      if (!alive || token !== revision) {
        return;
      }
      const bug =
        error instanceof TypeError ||
        error instanceof ReferenceError ||
        error instanceof RangeError;
      if (bug) {
        console.warn("[pinkie] 生词本渲染失败", error);
      }
      count.textContent = bug
        ? "生词本暂时读不出来，稍后再试"
        : error instanceof Error && error.message
          ? error.message
          : "读取失败";
    }
  }

  const examOf = (id?: string) => data?.exams?.find((item) => item.id === id);

  function examTags(word: VocabWord, max = 3): HTMLSpanElement {
    const wrap = createEl("span", "v-tags");
    for (const tag of (word.exams || []).slice(0, max)) {
      const exam = examOf(tag.id);
      if (!exam) {
        continue;
      }
      wrap.append(
        createEl(
          "span",
          `v-tag${tag.id === "pretco-b" ? " is-b" : ""}${tag.tier === "超纲" ? " is-out" : ""}`,
          `${exam.short} ${tag.tier}`,
        ),
      );
    }
    return wrap;
  }

  function render(): void {
    if (!data) {
      return;
    }
    const view = data;
    const { counts, words } = view;
    compactTitle.textContent = `今天到期 ${counts.due || 0} 个`;
    const primary = view.exams?.find((exam) => exam.id === view.settings?.primary);
    bookKicker.textContent = `生词本 · ${primary?.name || "单词和短语"}`;
    compactList.replaceChildren();

    for (const word of words) {
      const row = createEl("article", "v-book-word");
      row.dataset.id = word.id;
      const term = createEl("div", "v-book-term");
      term.append(
        createEl("b", "", word.word),
        createEl("span", "v-book-sound", word.userHomophone || word.homophone || ""),
      );
      const meaning = createEl("div", "v-book-meaning");
      meaning.append(
        createEl(
          "span",
          "",
          word.meaning || word.hint || (word.status === "failed" ? "整理失败" : "碧琪正在整理…"),
        ),
      );
      if (word.collocations?.length) {
        meaning.append(document.createTextNode(` · ${word.collocations[0].en}`));
      }
      const strength = createEl("span", "v-book-memory");
      const level = computeVocabMemoryLevel(word.reviewLevel, word.reviewCount ?? 0);
      strength.setAttribute("aria-label", `记忆强度 ${level} / 5`);
      for (let i = 0; i < 5; i++) {
        const star = kit?.star?.(i < level ? (level >= 4 ? "gold" : "full") : "");
        if (star) {
          strength.append(star);
        }
      }
      const detail = createEl("button", "v-book-detail", "详情");
      detail.type = "button";
      detail.setAttribute("aria-label", `查看 ${word.word}`);
      detail.addEventListener("click", () => wordDialog(word));
      if (word.sourceNoteId) {
        const origin = createEl("button", "v-book-origin", "出处 ↗");
        origin.type = "button";
        origin.addEventListener("click", () => ctx.go("notes", { noteId: word.sourceNoteId }));
        meaning.append(origin);
      }
      row.append(term, meaning, strength, detail);
      if (Number(word.createdAt) > Date.now() - 600_000) {
        row.classList.add("is-new");
        row.prepend(createEl("span", "pk-stamp v-book-new", "刚收"));
      }
      compactList.append(row);
    }

    if (!words.length) {
      compactList.append(
        createEl(
          "p",
          "v-book-empty",
          filter === "resting"
            ? "还没有先放下的词。"
            : "生词本还是空的。点页底「管理」，写下要背的词。",
        ),
      );
    }

    count.textContent = counts.total
      ? `${counts.total} 个词${counts.pending ? ` · ${counts.pending} 个整理中` : ""}`
      : "还没有生词";
    model.textContent = data.model
      ? `内置模型 · ${data.model}`
      : data.organizing
        ? "内置模型整理中"
        : "内置模型";
    reviewButton.textContent = counts.due ? `背 ${counts.due} 个` : "背一组新的";
    if (counts.due && kit?.star) {
      reviewButton.append(kit.star("full"));
    }
    shelfStamp.hidden = !counts.total;
    for (const node of filters.children) {
      const btn = node as HTMLElement;
      if (btn.dataset.filter === "resting") {
        btn.textContent = counts.resting ? `过几天 ${counts.resting}` : "过几天";
      }
    }
    retryAll.hidden = !counts.failed;
    renderExams();

    list.replaceChildren();
    list.classList.toggle("is-table", layout === "table");
    if (!words.length) {
      const empty = createEl("div", "v-empty");
      const parked = filter === "resting";
      empty.append(
        createEl(
          "strong",
          "",
          parked ? "这里还空着" : counts.total ? "没有符合条件的生词" : "生词本还是空的",
        ),
        createEl(
          "p",
          "",
          parked
            ? "点过「记得」、或已经掌握的词会先放在这里，到期后再出现在生词本和复习里。"
            : counts.resting && filter === "all"
              ? "记得和已掌握的先放到了「过几天」，到期再回来。"
              : counts.total
                ? "换个筛选或搜索词试试。"
                : "在上面写下第一个词，碧琪会把它整理成好记的谐音和常考搭配。",
        ),
      );
      list.append(empty);
      return;
    }
    if (layout === "table") {
      list.append(renderTable(words));
      return;
    }
    for (const word of words) {
      list.append(renderCard(word));
    }
  }

  function renderExams(): void {
    if (!data) {
      return;
    }
    const settings = data.settings || { exams: [], primary: "" };
    const selected = settings.exams || [];
    examsRow.replaceChildren(createEl("span", "v-exams-label", "我在备考"));
    for (const exam of data.exams || []) {
      const on = selected.includes(exam.id);
      const b = createEl("button", `v-exam${on ? " is-on" : ""}`);
      b.type = "button";
      b.setAttribute("aria-pressed", String(on));
      b.append(createEl("span", "", exam.name));
      if (on && settings.primary === exam.id && selected.length > 1) {
        b.append(createEl("span", "v-exam-primary", "主"));
      }
      b.append(createEl("span", "v-exam-count", String(data.counts.byExam?.[exam.id]?.total ?? 0)));
      b.title = on
        ? settings.primary === exam.id
          ? "主考试：释义和搭配按它来写"
          : "再点一次取消；按住 ⌥ 点设为主考试"
        : "加入备考";
      b.addEventListener("click", (event) => {
        let next = on ? selected.filter((id) => id !== exam.id) : [...selected, exam.id];
        let primary = settings.primary;
        if (on && event.altKey) {
          next = selected;
          primary = exam.id;
        }
        if (!next.length) {
          toast("至少选一个考试");
          return;
        }
        if (!next.includes(primary)) {
          primary = next[0];
        }
        void saveSettings({ exams: next, primary });
      });
      examsRow.append(b);
    }

    const importButton = createEl("button", "v-exam is-add");
    importButton.type = "button";
    importButton.append(icon("upload"), createEl("span", "", "导入自己的词表"));
    importButton.addEventListener("click", importDialog);
    examsRow.append(importButton);

    if (selected.length > 1) {
      const primary = createEl("select", "v-primary");
      primary.setAttribute("aria-label", "主考试");
      for (const id of selected) {
        const o = createEl("option", "", `主考试：${examOf(id)?.name || id}`);
        o.value = id;
        primary.append(o);
      }
      primary.value = settings.primary;
      primary.addEventListener("change", () => {
        void saveSettings({ exams: selected, primary: primary.value });
      });
      examsRow.append(primary);
    }
    if (data.retagging) {
      const busy = createEl("span", "v-retag");
      busy.append(icon("loader-circle"), document.createTextNode("碧琪正在补考试标注…"));
      examsRow.append(busy);
    }

    cover.replaceChildren();
    for (const id of selected) {
      const exam = examOf(id);
      const stats = data.counts.byExam?.[id] || { total: 0, mastered: 0, learning: 0 };
      if (!exam) {
        continue;
      }
      const cardNode = createEl("div", "v-cv");
      const row = createEl("div", "v-cv-row");
      row.append(
        createEl("strong", "", exam.name),
        createEl("span", "v-cv-num", `已收 ${stats.total} · 掌握 ${stats.mastered}`),
      );
      const bar = createEl("div", "v-cv-bar v-cv-stars");
      const starKinds = computeExamStarSlots(stats.total, stats.mastered, stats.learning, 8);
      if (kit?.stars) {
        bar.append(kit.stars(starKinds));
      }
      bar.setAttribute("role", "img");
      bar.setAttribute(
        "aria-label",
        `${exam.name}：已收 ${stats.total}，掌握 ${stats.mastered}，学习中 ${stats.learning}`,
      );
      cardNode.append(
        row,
        bar,
        createEl(
          "small",
          "",
          exam.approxSize
            ? `考纲约 ${exam.approxSize} 词 · 只统计你收进来的词`
            : "只统计你收进来的词",
        ),
      );
      cover.append(cardNode);
    }

    for (const item of data.lists || []) {
      const cardNode = createEl("div", "v-cv is-list");
      const row = createEl("div", "v-cv-row");
      row.append(
        createEl("strong", "", item.name),
        createEl("span", "v-cv-num", `覆盖 ${item.covered} / ${item.total}`),
      );
      const bar = createEl("div", "v-cv-bar v-cv-stars");
      const lit = item.covered
        ? Math.max(1, Math.round((item.covered / Math.max(1, item.total)) * 8))
        : 0;
      if (kit?.stars) {
        bar.append(kit.stars(Array.from({ length: 8 }, (_, i) => (i < lit ? "full" : ""))));
      }
      cardNode.append(
        row,
        bar,
        createEl(
          "small",
          "",
          `我导入的词表${item.exam ? ` · ${examOf(item.exam)?.name || ""}` : ""}`,
        ),
      );
      cover.append(cardNode);
    }
    cover.hidden = cover.children.length === 0;

    const current = examSelect.value;
    examSelect.replaceChildren(
      ...[["", "全部考试"], ...(data.exams || []).map((exam) => [exam.id, exam.name] as const)].map(
        ([v, t]) => {
          const o = createEl("option", "", t);
          o.value = v;
          return o;
        },
      ),
    );
    examSelect.value = current || examFilter;
  }

  async function saveSettings(next: VocabSettings): Promise<void> {
    try {
      const result = await request<{ retagging?: number }>("settings.set", { ...next });
      toast(
        result.retagging
          ? `已更新备考考试，碧琪正在给 ${result.retagging} 个词补标注`
          : "已更新备考考试",
      );
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
    }
  }

  function renderTable(words: VocabWord[]): HTMLDivElement {
    const grid = createEl("div", "v-table");
    grid.setAttribute("role", "table");
    const head = createEl("div", "v-row is-head");
    head.setAttribute("role", "row");
    for (const label of ["单词", "谐音", "释义 · 搭配", "考试", "记忆强度"]) {
      const c = createEl("span", "", label);
      c.setAttribute("role", "columnheader");
      head.append(c);
    }
    grid.append(head);
    for (const word of words) {
      const row = createEl("div", "v-row");
      row.setAttribute("role", "row");
      row.dataset.status = word.status;
      const w = createEl("div", "v-cell-word");
      w.append(
        createEl("b", "", word.word),
        createEl("span", "v-ph", [word.phonetic, word.pos].filter(Boolean).join(" ")),
      );
      const sound = createEl("div", "v-cell-sound");
      if (word.userHomophone) {
        sound.append(createEl("span", "v-hm", word.userHomophone));
      }
      if (word.homophone && word.homophone !== word.userHomophone) {
        sound.append(createEl("span", word.userHomophone ? "v-hm-alt" : "v-hm", word.homophone));
      }
      const meaning = createEl("div", "v-cell-meaning");
      meaning.append(
        createEl(
          "span",
          "",
          word.status === "ready"
            ? word.meaning || ""
            : word.status === "failed"
              ? word.error || "整理失败"
              : "碧琪正在整理…",
        ),
      );
      if (word.collocations?.length) {
        meaning.append(
          createEl(
            "span",
            "v-ph",
            word.collocations
              .slice(0, 2)
              .map((pair) => pair.en)
              .join(" · "),
          ),
        );
      }
      const level = computeVocabMemoryLevel(word.reviewLevel);
      const strength = createEl("span", "v-strength");
      strength.setAttribute("aria-label", `记忆强度 ${level} / 5`);
      for (let i = 0; i < 5; i++) {
        strength.append(
          kit?.star?.(i < level ? (level >= 4 ? "gold" : "full") : "") ||
            createEl("i", i < level ? "f" : ""),
        );
      }
      row.append(w, sound, meaning, examTags(word), strength);
      grid.append(row);
    }
    return grid;
  }

  function wordDialog(word: VocabWord): void {
    const d = createEl("dialog", "lesson-dialog v-dialog");
    d.setAttribute("aria-label", "生词详情");
    const close = createEl("button", "v-text-button", "关闭");
    close.type = "button";
    close.addEventListener("click", () => d.close());
    d.append(close, renderCard(word));
    root.append(d);
    d.addEventListener("close", () => d.remove(), { once: true });
    d.showModal?.();
  }

  function manageDialog(): void {
    const d = createEl("dialog", "lesson-dialog v-dialog v-management");
    d.setAttribute("aria-label", "生词本管理");
    const close = createEl("button", "v-text-button", "关闭");
    close.type = "button";
    close.addEventListener("click", () => d.close());
    d.append(createEl("h2", "", "生词本管理"), close);
    const managed = [examsRow, cover, add, tools];
    for (const node of managed) {
      d.append(node);
    }
    root.append(d);
    d.addEventListener(
      "close",
      () => {
        for (const node of managed) {
          root.insertBefore(node, list);
        }
        d.remove();
      },
      { once: true },
    );
    d.showModal?.();
  }

  function importDialog(): void {
    const d = createEl("dialog", "lesson-dialog v-dialog");
    d.setAttribute("aria-label", "导入自己的词表");
    const head = createEl("header");
    const close = createEl("button", "v-icon-button");
    close.type = "button";
    close.setAttribute("aria-label", "关闭");
    close.append(icon("x"));
    close.addEventListener("click", () => d.close());
    head.append(createEl("h2", "", "导入自己的词表"), close);

    const form = createEl("form", "v-import");
    const name = createEl("input");
    name.placeholder = "词表名字，例如：四级高频 500";
    name.setAttribute("aria-label", "词表名字");
    const exam = createEl("select");
    exam.setAttribute("aria-label", "属于哪个考试");
    for (const [v, t] of [
      ["", "不属于某个考试"],
      ...(data?.exams || []).map((item) => [item.id, item.name] as const),
    ]) {
      const o = createEl("option", "", t);
      o.value = v;
      exam.append(o);
    }
    const text = createEl("textarea");
    text.rows = 8;
    text.placeholder = "一行一个英文单词或短语；也可以选一个 txt / csv 文件";
    text.setAttribute("aria-label", "词表内容");
    const file = createEl("input");
    file.type = "file";
    file.accept = ".txt,.csv,text/plain,text/csv";
    file.setAttribute("aria-label", "选择词表文件");
    let readVersion = 0;
    text.addEventListener("input", () => {
      readVersion++;
    });
    file.addEventListener("change", async () => {
      const version = ++readVersion;
      const f = file.files?.[0];
      if (!f) {
        return;
      }
      if (f.size > 2_000_000) {
        toast("文件太大，最多 2MB");
        return;
      }
      let contents: string;
      try {
        contents = await f.text();
      } catch {
        if (alive && version === readVersion && root.contains(d)) {
          file.value = "";
          toast("无法读取词表文件，请重新选择");
        }
        return;
      }
      if (!alive || version !== readVersion || !root.contains(d)) {
        return;
      }
      text.value = contents;
      if (!name.value) {
        name.value = f.name.replace(/\.[^.]+$/, "");
      }
    });
    const noteEl = createEl("p", "v-add-hint", "只用来算覆盖率，不会把这些词塞进生词本。");
    const ok = createEl("button", "v-add-button", "导入");
    ok.type = "submit";
    form.append(name, exam, text, file, noteEl, ok);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (ok.disabled) {
        return;
      }
      ok.disabled = true;
      try {
        const result = await request<{ list: { total: number; covered: number } }>("importList", {
          name: name.value,
          text: text.value,
          exam: exam.value,
        });
        d.close();
        toast(`已导入 ${result.list.total} 个词，覆盖 ${result.list.covered} 个`);
        await load();
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error));
      } finally {
        ok.disabled = false;
      }
    });
    d.append(head, form);
    root.append(d);
    d.addEventListener("close", () => d.remove(), { once: true });
    d.showModal?.();
    name.focus();
  }

  function renderCard(word: VocabWord, { full = true }: { full?: boolean } = {}): HTMLElement {
    const item = createEl("article", "v-card");
    item.dataset.status = word.status;
    item.dataset.id = word.id;
    const head = createEl("div", "v-head");
    head.append(createEl("h3", "v-word", word.word));
    if (synth) {
      const say = createEl("button", "v-say");
      say.type = "button";
      say.setAttribute("aria-label", `朗读 ${word.word}`);
      say.append(icon("volume-2"));
      say.addEventListener("click", () => {
        const utterance = speakEnglishTerm(word.word, synth);
        if (!utterance) {
          return;
        }
        speaking = { id: word.id, utterance };
        const clear = () => {
          if (speaking?.utterance === utterance) {
            speaking = undefined;
          }
        };
        utterance.addEventListener("end", clear, { once: true });
        utterance.addEventListener("error", clear, { once: true });
      });
      head.append(say);
    }
    if (word.exams?.length) {
      head.append(examTags(word));
    }
    item.append(head);

    const sub = [word.phonetic, word.pos].filter(Boolean).join("  ");
    if (sub) {
      item.append(createEl("p", "v-phonetic", sub));
    }
    if (word.status === "pending" || word.status === "organizing") {
      const wait = createEl("p", "v-wait");
      wait.append(
        icon("loader-circle"),
        document.createTextNode(
          word.hint ? `${word.hint} · 碧琪正在整理谐音和搭配…` : "碧琪正在整理谐音和搭配…",
        ),
      );
      item.append(wait);
      if (full) {
        item.append(renderActions(word));
      }
      return item;
    }
    if (word.status === "failed") {
      if (word.hint) {
        item.append(createEl("p", "v-meaning", word.hint));
      }
      item.append(createEl("p", "v-error", word.error || "整理失败，原词已保存"));
      if (full) {
        item.append(renderActions(word));
      }
      return item;
    }
    if (word.meaning) {
      item.append(createEl("p", "v-meaning", word.meaning));
    }
    if (word.userHomophone || word.homophone || word.memory) {
      const sound = createEl("div", "v-sound");
      sound.append(
        createEl("span", "v-label", word.userHomophone || word.homophone ? "谐音" : "记忆"),
      );
      const body = createEl("div");
      if (word.userHomophone) {
        const mine = createEl("strong", "", word.userHomophone);
        mine.append(createEl("small", "v-mine", "我写的"));
        body.append(mine);
      }
      if (word.homophone && word.homophone !== word.userHomophone) {
        body.append(
          word.userHomophone
            ? createEl("p", "v-hm-alt", `碧琪：${word.homophone}`)
            : createEl("strong", "", word.homophone),
        );
      }
      if (word.memory) {
        body.append(createEl("p", "", word.memory));
      }
      sound.append(body);
      item.append(sound);
    }
    if (word.collocations?.length) {
      const primary = examOf(data?.settings?.primary);
      const block = createEl("div", "v-block");
      block.append(createEl("span", "v-label", `${primary ? primary.short : ""}常考搭配`));
      const ul = createEl("ul", "v-colls");
      for (const pair of word.collocations) {
        const li = createEl("li");
        li.append(createEl("b", "", pair.en), createEl("span", "", pair.zh));
        ul.append(li);
      }
      block.append(ul);
      item.append(block);
    }
    if (word.example?.en) {
      const block = createEl("div", "v-block v-example");
      block.append(createEl("span", "v-label", "例句"), createEl("p", "v-en", word.example.en));
      if (word.example.zh) {
        block.append(createEl("p", "v-zh", word.example.zh));
      }
      item.append(block);
    }
    if (word.examTip) {
      const tip = createEl("p", "v-tip");
      tip.append(icon("lightbulb"), document.createTextNode(word.examTip));
      item.append(tip);
    }
    if (full) {
      item.append(renderActions(word));
    }
    return item;
  }

  function renderActions(word: VocabWord): HTMLElement {
    const footEl = createEl("footer", "v-foot");
    const level = computeVocabMemoryLevel(word.reviewLevel);
    if (word.status === "ready" && kit?.stars) {
      const mem = kit.stars(
        Array.from({ length: 5 }, (_, i) => (i < level ? (level >= 4 ? "gold" : "full") : "")),
        { label: `记忆强度 ${level} / 5` },
      );
      mem.classList.add("v-mem");
      footEl.append(mem);
    }
    footEl.append(
      createEl(
        "span",
        "v-next",
        word.status === "ready"
          ? formatNextReviewLabel(word.nextReviewAt)
          : word.status === "failed"
            ? "未整理"
            : "整理中",
      ),
    );
    if (word.status !== "organizing") {
      const redo = createEl("button", "v-icon-button");
      redo.type = "button";
      redo.title = "重新整理";
      redo.setAttribute("aria-label", `重新整理 ${word.word}`);
      redo.append(icon("refresh-cw"));
      redo.addEventListener("click", async () => {
        redo.disabled = true;
        try {
          await request("organize", { ids: [word.id] });
          await load();
        } catch (error) {
          toast(error instanceof Error ? error.message : String(error));
          redo.disabled = false;
        }
      });
      footEl.append(redo);
    }

    const remove = createEl("button", "v-icon-button");
    remove.type = "button";
    remove.title = "删除";
    remove.setAttribute("aria-label", `删除 ${word.word}`);
    remove.append(icon("trash-2"));
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      try {
        const result = await request<{ word: VocabWord }>("delete", { id: word.id });
        await load();
        toast(`已删除 ${word.word}`, {
          label: "撤销",
          run: async () => {
            try {
              await request("restore", { word: result.word });
              await load();
            } catch (error) {
              toast(error instanceof Error ? error.message : String(error));
            }
          },
        });
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error));
        remove.disabled = false;
      }
    });

    const ask = createEl("button", "v-text-button", "问碧琪");
    ask.type = "button";
    ask.addEventListener("click", () => desk.askRef?.(`word:${word.id}`, word.word));
    const origin = createEl("button", "v-text-button", "出处");
    origin.type = "button";
    origin.addEventListener("click", () => desk.revealRef?.(`word:${word.id}`));
    footEl.append(ask, origin, remove);
    return footEl;
  }

  async function addWords(): Promise<void> {
    const text = input.value.trim();
    if (!text || submit.disabled) {
      return;
    }
    const submittedRevision = draftRevision;
    const restoreFocus = document.activeElement === submit;
    submit.disabled = true;
    try {
      const result = await request<VocabAddResult>("add", { text });
      if (submittedRevision === draftRevision) {
        input.value = "";
      }
      const parts: string[] = [];
      if (result.added.length) {
        parts.push(`加入 ${result.added.length} 个，碧琪正在整理`);
      }
      if (result.duplicates.length) {
        parts.push(
          `${result.duplicates.slice(0, 3).join("、")}${result.duplicates.length > 3 ? " 等" : ""}已经在生词本里`,
        );
      }
      toast(parts.join("；"));
      if (filter !== "all" && filter !== "pending") {
        filter = "all";
        for (const node of filters.children) {
          const btn = node as HTMLElement;
          btn.setAttribute("aria-pressed", String(btn.dataset.filter === "all"));
        }
      }
      await load();
      if (result.added.length) {
        ctx.motion?.confettiAt?.(submit, "small");
      }
    } catch (error) {
      toast(error instanceof Error && error.message ? error.message : "加入失败");
    } finally {
      submit.disabled = false;
      if (alive && restoreFocus && document.activeElement === document.body) {
        input.focus();
      }
    }
  }

  const teardown = () => {
    desk.local().vocabUi = { filter, query, examFilter, layout } satisfies VocabUiState;
    alive = false;
    revision++;
    clearTimeout(poll);
    clearTimeout(searchTimer);
    clearTimeout(toastTimer);
    stopPronunciation();
    keyHandler = null;
  };

  void load();
  return {
    unmount: teardown,
    keydown: (event) => keyHandler?.(event),
    pause() {
      clearTimeout(poll);
      stopPronunciation();
    },
    resume() {
      if (alive && (data?.counts?.pending || data?.retagging)) {
        clearTimeout(poll);
        poll = setTimeout(() => {
          void load();
        }, 2500);
      }
    },
  };
}
