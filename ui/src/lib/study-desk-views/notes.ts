/**
 * Study desk notebook view: TOC, inbox triage, manuscript preview/save, cards, wrong attempts,
 * inline/modal editing, move-to-vocab workflow, and Markdown/Anki CSV export.
 * Migrated from legacy `laolao-study-desk-notes.js` into native `cle-core` TypeScript.
 * Zero global `window.__*` mutations, zero `MutationObserver`, zero module-load side effects.
 */

export const NOTE_TYPES = ["规则", "易错", "句型", "方法", "概念", "摘录"] as const;
export type NoteType = (typeof NOTE_TYPES)[number];

export const NOTES_LIBRARY_SESSION = "agent:learning:notes-library";
export const NOTES_LEGACY_SUBJECT = "旧版整理稿";

export interface NoteSuggestion {
  noteType?: string;
  exam?: string;
  subject?: string;
  topic?: string;
  cue?: string;
  title?: string;
  isVocab?: boolean;
}

export interface NoteSourceAnchor {
  bookId: string;
  location?: number | string;
  quote?: string;
}

export interface NoteItem {
  id: string;
  title?: string;
  term?: string;
  content?: string;
  original?: string;
  meaning?: string;
  recallAnswer?: string;
  cue?: string;
  example?: string;
  tags?: string[];
  noteType?: string;
  exam?: string;
  subject?: string;
  topic?: string;
  status?: "active" | "moved" | "merged" | string;
  lapses?: number;
  reviewCount?: number;
  sourceLabel?: string;
  sourceAnchor?: NoteSourceAnchor;
  createdAt?: number;
  updatedAt?: number;
  suggestion?: NoteSuggestion | null;
}

export interface NoteTocTopic {
  name: string;
  count: number;
}

export interface NoteTocSubject {
  name: string;
  count: number;
  legacy?: boolean;
  topics?: NoteTocTopic[];
}

export interface NoteTocExam {
  id: string;
  name: string;
  subjects?: NoteTocSubject[];
}

export interface NoteTocData {
  inbox?: number;
  today?: { count?: number };
  resting?: number;
  mistakes?: number;
  moved?: number;
  exams?: NoteTocExam[];
}

export interface NoteTriageState {
  state?: "idle" | "running" | "failed" | string;
  queued?: number;
  error?: string;
}

export interface NotesListResponse {
  notes?: NoteItem[];
  triage?: NoteTriageState;
}

export interface ManuscriptPoint {
  text: string;
  sourceIds: string[];
  example?: string;
  reminder?: string;
}

export interface ManuscriptPart {
  title: string;
  type?: string;
  points: ManuscriptPoint[];
}

export interface ManuscriptSection {
  title?: string;
  sourceCount?: number;
  pointCount?: number;
  builtAt?: number;
  createdAt?: number;
  sections: ManuscriptPart[];
  text?: string;
  markdown?: string;
}

export interface ManuscriptResponse {
  noteCount?: number;
  stale?: boolean;
  newCount?: number;
  section?: ManuscriptSection | null;
}

export interface ManuscriptPreviewPlan {
  id: string;
  notebook: ManuscriptSection;
}

export interface NotesMoveWord {
  word: string;
  hint?: string;
  homophone?: string;
}

export interface NotesMoveItem {
  noteId: string;
  text: string;
  words: NotesMoveWord[];
}

export interface NotesMovesPreview {
  running?: boolean;
  pending?: number;
  error?: string;
  items?: NotesMoveItem[];
}

export interface WrongAttempt {
  id: string;
  question?: string;
  topic?: string;
  answerText?: string;
  answer?: string | string[];
  result?: { correct?: boolean; feedback?: string };
}

export interface NotesRoute {
  view?: "inbox" | "review" | "resting" | "mistakes" | "moved" | "merged" | string;
  exam?: string;
  subject?: string;
  topic?: string;
  mode?: "manuscript" | "cards";
  noteId?: string;
  from?: string;
  opened?: boolean;
}

export interface NotesDeskAdapter {
  icon: (name: string, opts?: { size?: string }) => HTMLElement;
  sticker?: (name: string) => string;
  local: () => Record<string, unknown>;
  isFocused?: () => boolean;
  askRef?: (ref: string, label: string) => void;
  revealRef?: (ref: string) => void;
  openBuiltinModel?: () => void;
}

export interface NotesViewContext {
  desk: NotesDeskAdapter;
  pane?: unknown;
  motion?: {
    reduced?: boolean;
    confettiAt?: (anchor: HTMLElement, size?: "small" | "large") => void;
  };
  local?: () => Record<string, unknown>;
  sessionKey?: string | (() => string);
  request: <T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    timeout?: number,
  ) => Promise<T>;
  startDrill?: (opts: {
    source: string;
    scope: Record<string, unknown>;
    size: number;
    returnTo?: string;
  }) => void;
  openConversation?: () => void;
  quizNotes?: (notes: NoteItem[]) => Promise<void> | void;
  retryAttempt?: (opts: { attemptId: string }) => Promise<void> | void;
  attachCorrection?: (card: HTMLElement, attemptId: string, correct?: boolean) => void;
  openLibrary?: (
    bookId: string,
    opts?: { location?: number | string; quote?: string },
  ) => Promise<void> | void;
}

export interface NotesViewHandle {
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

function createUuid(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `r-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function isValidNoteType(type?: string | null): type is NoteType {
  return Boolean(type && (NOTE_TYPES as readonly string[]).includes(type));
}

export function formatNoteDate(at?: number | string | null): string {
  return at ? new Date(at).toLocaleDateString("zh-CN", { month: "long", day: "numeric" }) : "";
}

export function formatNoteShortDate(at?: number | string | null): string {
  return at ? new Date(at).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" }) : "";
}

export function resolveNoteSubjectIcon(subjectName: string, legacy = false): string {
  if (legacy) {
    return "file-text";
  }
  if (/C\s*语言/.test(subjectName)) {
    return "code";
  }
  if (/网络/.test(subjectName)) {
    return "network";
  }
  if (/数/.test(subjectName)) {
    return "sigma";
  }
  if (/电/.test(subjectName)) {
    return "zap";
  }
  if (/写/.test(subjectName)) {
    return "pen-line";
  }
  return "book-open";
}

export function buildNoteListParams(route: NotesRoute, query: string): Record<string, unknown> {
  const params: Record<string, unknown> = { limit: 500, query };
  if (route.exam) {
    params.exam = route.exam;
    params.subject = route.subject;
    if (route.topic) {
      params.topic = route.topic;
    }
  }
  if (route.view === "inbox") {
    params.inbox = true;
  } else if (route.view === "mistakes" || route.view === "moved" || route.view === "resting") {
    params.view = route.view;
  } else if (route.view === "merged") {
    params.includeMerged = true;
  }
  return params;
}

export function collectSectionNoteIds(sections: ManuscriptPart[], notes: NoteItem[]): string[] {
  const activeIds = new Set(
    notes.filter((n) => n.status !== "moved" && n.status !== "merged").map((n) => n.id),
  );
  return [...new Set(sections.flatMap((s) => s.points.flatMap((p) => p.sourceIds)))].filter((id) =>
    activeIds.has(id),
  );
}

export function buildAnkiCsv(notes: NoteItem[]): string {
  const active = notes.filter((n) => n.status !== "moved" && n.status !== "merged");
  const rows: Array<Array<string | undefined>> = [
    ["Front", "Back", "Example", "Tags"],
    ...active.map((n) => [
      n.cue || n.title || n.term || n.content,
      n.meaning || n.content,
      n.example,
      (n.tags || []).join(" "),
    ]),
  ];
  return (
    "\uFEFF" +
    rows
      .map((row) => row.map((c) => `"${String(c || "").replace(/"/g, '""')}"`).join(","))
      .join("\r\n")
  );
}

export function mountNotesView(root: HTMLElement, ctx: NotesViewContext): NotesViewHandle {
  const desk = ctx.desk;
  const local = ctx.local ? ctx.local() : desk.local();
  const controller = new AbortController();
  const reduced = () => Boolean(ctx.motion?.reduced);
  let keyHandler: ((event: KeyboardEvent) => void) | null = null;

  let alive = true;
  let revision = 0;
  let loadedRevision = 0;
  let manuscriptRoute: NotesRoute | undefined;
  let data: NotesListResponse | null = null;
  let toc: NoteTocData | null = null;
  let menu: { node: HTMLElement; anchor: HTMLElement; scrollTop?: number } | null = null;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let section: ManuscriptResponse | null = null;
  let preview: ManuscriptPreviewPlan | null = null;
  let previewRevision = 0;
  let moves: NotesMovesPreview | null = null;
  let wrongAttempts: WrongAttempt[] = [];
  let autoSuggested = false;
  let editing = "";
  const checked = new Set<string>();

  let route: NotesRoute = {
    ...((local.notesRoute as NotesRoute | undefined) || { view: "inbox" }),
  };
  let mode: "manuscript" | "cards" = route.mode || (route.subject ? "manuscript" : "cards");
  let query = ((local.notesUi as { query?: string } | undefined)?.query || "").trim();

  root.classList.add("pinkie-desk-notes");
  root.replaceChildren();

  const rpc = <T = unknown>(name: string, params: Record<string, unknown> = {}, timeout = 20_000) =>
    ctx.request<T>(
      `pinkie.learning.${name}`,
      { sessionKey: NOTES_LIBRARY_SESSION, ...params },
      timeout,
    );

  const btn = (
    text: string,
    action: (button: HTMLButtonElement) => unknown,
    cls = "n-btn",
    mark?: string | null,
  ): HTMLButtonElement => {
    const n = createEl("button", cls);
    n.type = "button";
    if (mark) {
      n.append(desk.icon(mark, { size: "xs" }));
    }
    if (text) {
      n.append(createEl("span", "", text));
    }
    n.addEventListener("click", () => {
      if (n.dataset.busy) {
        return;
      }
      n.dataset.busy = "1";
      void Promise.resolve()
        .then(() => action(n))
        .catch((error) => toast(error instanceof Error ? error.message : String(error)))
        .finally(() => {
          delete n.dataset.busy;
        });
    });
    return n;
  };

  const badge = (type?: string) =>
    createEl("span", `n-chip n-type-${isValidNoteType(type) ? type : "摘录"}`, type || "未分类");

  const examName = (id?: string) =>
    toc?.exams?.find((exam) => exam.id === id)?.name || (id === "other" ? "其它" : id || "其它");

  const aside = createEl("nav", "n-toc");
  aside.setAttribute("aria-label", "笔记目录");
  const main = createEl("div", "n-main");
  const head = createEl("header", "n-head");
  const heading = createEl("div", "n-heading");
  const crumb = createEl("div", "n-crumb");
  const title = createEl("h2");
  const subtitle = createEl("p", "n-subtitle");
  heading.append(crumb, title, subtitle);

  const tools = createEl("div", "n-tools");
  const segment = createEl("div", "n-segment");
  segment.setAttribute("role", "group");
  segment.setAttribute("aria-label", "笔记显示方式");
  for (const [id, text] of [
    ["manuscript", "整理稿"],
    ["cards", "卡片"],
  ] as const) {
    const b = btn(
      text,
      () => {
        mode = id;
        local.notesRoute = { ...route, mode };
        void load();
      },
      "",
    );
    b.dataset.mode = id;
    segment.append(b);
  }

  const searchBox = createEl("label", "n-search");
  const search = createEl("input");
  search.type = "search";
  search.placeholder = "搜笔记";
  search.setAttribute("aria-label", "搜索笔记");
  search.value = query;
  searchBox.append(desk.icon("search", { size: "xs" }), search);
  search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      query = search.value.trim();
      if (query && mode !== "cards" && route.subject) {
        mode = "cards";
      }
      void load();
    }, 180);
  });

  const organize = btn("整理", () => organizeSection(), "n-btn", "sparkles");
  const add = btn("记一条", () => edit(null), "n-btn n-ink", "plus");
  const more = btn(
    "",
    (n) =>
      openMenu(n, [
        ["导出 Markdown", () => exportMarkdown()],
        ["导出 Anki CSV", () => exportAnki()],
        ["整理模型", () => modelDialog()],
        ["看已合并", () => navigate({ view: "merged" })],
      ]),
    "n-btn n-icon",
    "ellipsis",
  );
  more.setAttribute("aria-label", "笔记本更多");

  const directory = btn(
    "目录",
    () => {
      root.classList.toggle("n-directory-open");
      directory.setAttribute("aria-expanded", String(root.classList.contains("n-directory-open")));
    },
    "n-btn n-directory-toggle",
    "list",
  );
  directory.setAttribute("aria-expanded", "false");

  const drillHead = btn(
    "背一组新的",
    () =>
      ctx.startDrill?.({
        source: "notes",
        scope: toc?.today?.count ? { kind: "due" } : { kind: "more" },
        size: 10,
      }),
    "n-btn n-primary",
  );
  drillHead.setAttribute("aria-label", "背一背");
  tools.append(directory, segment, searchBox, organize, add, drillHead, more);
  head.append(heading, tools);

  const content = createEl("div", "n-scroll");
  content.setAttribute("aria-live", "polite");
  const toastHost = createEl("div", "n-toast");
  toastHost.setAttribute("role", "status");
  toastHost.hidden = true;
  main.append(head, content);
  root.append(aside, main, toastHost);

  function toast(
    text: string,
    action?: { label: string; run: () => Promise<unknown> | unknown },
  ): void {
    if (!alive) {
      return;
    }
    clearTimeout(toastTimer);
    toastHost.replaceChildren(createEl("span", "", text));
    toastHost.hidden = false;
    if (action) {
      toastHost.append(
        btn(
          action.label,
          async () => {
            toastHost.hidden = true;
            await action.run();
          },
          "",
        ),
      );
    }
    toastTimer = setTimeout(
      () => {
        toastHost.hidden = true;
      },
      action ? 8000 : 4000,
    );
  }

  const undoable = (text: string, run: () => Promise<unknown>) =>
    toast(text, {
      label: "撤销",
      run: async () => {
        await run();
        await load();
        toast("已撤销");
      },
    });

  function closeMenu(focus = false): void {
    if (!menu) {
      return;
    }
    const previous = menu.anchor;
    menu.node.remove();
    previous.setAttribute("aria-expanded", "false");
    menu = null;
    if (focus && previous.isConnected) {
      previous.focus();
    }
  }

  function place(node: HTMLElement, anchor: HTMLElement): void {
    const r = root.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const scale = r.width / (root.offsetWidth || r.width) || 1;
    const left = Math.max(
      8,
      Math.min(
        (a.right - r.left) / scale - node.offsetWidth,
        root.clientWidth - node.offsetWidth - 8,
      ),
    );
    const below = (a.bottom - r.top) / scale + 4;
    const top =
      below + node.offsetHeight > root.clientHeight - 8
        ? (a.top - r.top) / scale - node.offsetHeight - 4
        : below;
    Object.assign(node.style, { left: `${left}px`, top: `${Math.max(8, top)}px` });
  }

  function openMenu(anchor: HTMLElement, actions: Array<[string, () => unknown]>): void {
    if (menu?.anchor === anchor) {
      closeMenu(true);
      return;
    }
    closeMenu();
    const node = createEl("div", "n-menu");
    node.setAttribute("role", "menu");
    for (const [label, run] of actions) {
      const b = btn(
        label,
        () => {
          closeMenu();
          return run();
        },
        "",
      );
      b.setAttribute("role", "menuitem");
      node.append(b);
    }
    root.append(node);
    menu = { node, anchor, scrollTop: content.scrollTop };
    anchor.setAttribute("aria-expanded", "true");
    place(node, anchor);
    (node.firstElementChild as HTMLElement | null)?.focus();
  }

  function openSources(anchor: HTMLElement, ids: string[]): void {
    if (menu?.anchor === anchor) {
      closeMenu(true);
      return;
    }
    closeMenu();
    const node = createEl("div", "n-menu n-sources");
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-label", "来源原笔记");
    const byId = new Map((data?.notes || []).map((note) => [note.id, note]));
    for (const id of ids) {
      const note = byId.get(id);
      const b = btn(
        note
          ? (note.title || note.term || note.content || "").slice(0, 40)
          : "这条原笔记已不在本节",
        () => {
          closeMenu();
          if (note) {
            navigate({ ...route, mode: "cards", noteId: id });
          }
        },
        "",
      );
      b.disabled = !note;
      node.append(b);
    }
    root.append(node);
    menu = { node, anchor };
    anchor.setAttribute("aria-expanded", "true");
    place(node, anchor);
    (node.firstElementChild as HTMLElement | null)?.focus();
  }

  document.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target as Node | null;
      if (menu && target && !menu.node.contains(target) && !menu.anchor.contains(target)) {
        closeMenu();
      }
    },
    { signal: controller.signal },
  );
  content.addEventListener(
    "scroll",
    () => {
      if (menu && menu.scrollTop !== content.scrollTop) {
        closeMenu();
      }
    },
    { signal: controller.signal },
  );
  window.addEventListener("resize", () => closeMenu(), { signal: controller.signal });

  function openDialog(label: string): HTMLDialogElement {
    closeMenu();
    const d = createEl("dialog", "lesson-dialog n-dialog");
    const h = createEl("header");
    const previous = document.activeElement as HTMLElement | null;
    d.setAttribute("aria-label", label);
    const close = btn("", () => d.close(), "n-btn n-icon", "x");
    close.setAttribute("aria-label", `关闭${label}`);
    h.append(createEl("h2", "", label), close);
    d.append(h);
    root.append(d);
    d.addEventListener(
      "close",
      () => {
        d.remove();
        if (previous?.isConnected) {
          previous.focus();
        }
      },
      { once: true },
    );
    d.showModal?.();
    return d;
  }

  function navigate(next: NotesRoute): void {
    root.classList.remove("n-directory-open");
    directory.setAttribute("aria-expanded", "false");
    previewRevision++;
    organize.disabled = false;
    route = next;
    mode = next.mode || (next.subject ? "manuscript" : "cards");
    local.notesRoute = { ...route, mode };
    query = "";
    search.value = "";
    preview = null;
    editing = "";
    checked.clear();
    void load();
  }

  function renderToc(): void {
    aside.replaceChildren(createEl("h1", "", "笔记本"));
    if (!toc) {
      return;
    }
    const entry = (
      label: string,
      countVal: number | undefined,
      next: NotesRoute,
      mark?: string | null,
      sub = false,
    ) => {
      const b = btn(label, () => navigate(next), `n-toc-entry${sub ? " n-toc-sub" : ""}`, mark);
      b.append(createEl("span", "n-number", String(countVal ?? 0)));
      const on =
        next.view === route.view &&
        next.exam === route.exam &&
        next.subject === route.subject &&
        next.topic === route.topic;
      b.setAttribute("aria-current", on ? "page" : "false");
      aside.append(b);
      return b;
    };

    entry("收集箱", toc.inbox, { view: "inbox" }, "inbox").classList.add("n-inbox-entry");
    const startDrill = (scope: Record<string, unknown>) =>
      ctx.startDrill?.({ source: "notes", scope, size: 10 });
    const attach = (b: HTMLButtonElement, next: NotesRoute, label: string) => {
      if (!next.subject) {
        return b;
      }
      const drill = createEl("button", "n-toc-drill", "背");
      drill.type = "button";
      drill.setAttribute("aria-label", `背 ${label}`);
      drill.addEventListener("click", () =>
        startDrill({
          kind: "section",
          exam: next.exam,
          subject: next.subject,
          ...(next.topic ? { topic: next.topic } : {}),
        }),
      );
      const row = createEl("div", "n-toc-row");
      aside.insertBefore(row, b);
      row.append(b, drill);
      return b;
    };

    const todayBtn = btn(
      "今天要背",
      () => startDrill(toc?.today?.count ? { kind: "due" } : { kind: "more" }),
      "n-toc-entry",
      "rotate-ccw",
    );
    todayBtn.append(createEl("span", "n-number", String(toc.today?.count ?? 0)));
    todayBtn.setAttribute("aria-current", "false");
    aside.append(todayBtn);
    entry("过几天", toc.resting, { view: "resting" }, "calendar");
    entry("易错", toc.mistakes, { view: "mistakes" }, "triangle-alert");

    const expandedList = (local.notesExpanded as string[] | undefined) || [];
    for (const exam of toc.exams || []) {
      if (!exam.subjects?.length) {
        continue;
      }
      aside.append(createEl("div", "n-group", exam.name));
      for (const subject of exam.subjects) {
        attach(
          entry(
            subject.name,
            subject.count,
            { exam: exam.id, subject: subject.name },
            resolveNoteSubjectIcon(subject.name, Boolean(subject.legacy)),
          ),
          { exam: exam.id, subject: subject.name },
          subject.name,
        );
        const topics = subject.topics || [];
        const key = `${exam.id}/${subject.name}`;
        const expanded = expandedList.includes(key);
        for (const topic of expanded ? topics : topics.slice(0, 5)) {
          attach(
            entry(
              topic.name,
              topic.count,
              { exam: exam.id, subject: subject.name, topic: topic.name },
              null,
              true,
            ),
            { exam: exam.id, subject: subject.name, topic: topic.name },
            topic.name,
          );
        }
        if (topics.length > 5) {
          aside.append(
            btn(
              expanded ? "收起考点" : `展开另外 ${topics.length - 5} 个考点`,
              () => {
                local.notesExpanded = expanded
                  ? expandedList.filter((x) => x !== key)
                  : [...expandedList, key];
                renderToc();
              },
              "n-toc-expand",
            ),
          );
        }
      }
    }

    const foot = createEl("div", "n-toc-foot");
    aside.append(foot);
    const moved = entry("已搬进生词本", toc.moved, { view: "moved" }, "book-a");
    const pen = createEl("img", "pk-sticker n-toc-sticker");
    pen.src = desk.sticker?.("notes-highlighter") || "";
    pen.alt = "";
    pen.setAttribute("aria-hidden", "true");
    foot.append(
      moved,
      pen,
      createEl("p", "pk-note", "笔记记「道理」：规则、方法、易错。单词和短语请记进生词本。"),
    );
  }

  async function load(): Promise<void> {
    const token = ++revision;
    closeMenu();
    clearTimeout(pollTimer);
    content.setAttribute("aria-busy", "true");
    try {
      const legacy = route.exam === "other" && route.subject === NOTES_LEGACY_SUBJECT;
      const params = buildNoteListParams(route, query);
      const jobs: Array<Promise<unknown>> = [
        rpc<NoteTocData>("notes.toc"),
        legacy
          ? rpc<NotesListResponse>("notes.list", { limit: 500 })
          : rpc<NotesListResponse>("notes.list", params),
      ];
      if (route.subject && mode === "manuscript") {
        jobs.push(
          rpc<ManuscriptResponse>("notes.section.get", {
            exam: route.exam,
            subject: route.subject,
          }),
        );
      }
      if (route.view === "mistakes") {
        const sk = typeof ctx.sessionKey === "function" ? ctx.sessionKey() : ctx.sessionKey;
        jobs.push(
          rpc<{ attempts?: WrongAttempt[] }>("attempts.list", {
            sessionKey: sk,
            wrongOnly: true,
            limit: 20,
          }),
        );
      }
      if (route.view === "inbox") {
        jobs.push(rpc<NotesMovesPreview | null>("vocab.fromNotes.preview").catch(() => null));
      }
      const results = await Promise.all(jobs);
      if (!alive || token !== revision) {
        return;
      }
      toc = results[0] as NoteTocData;
      data = results[1] as NotesListResponse;
      loadedRevision = token;
      if (route.subject && mode === "manuscript") {
        section = results[2] as ManuscriptResponse;
        manuscriptRoute = route;
      }
      if (route.view === "inbox") {
        moves = results[2] as NotesMovesPreview | null;
      }
      if (route.view === "mistakes") {
        wrongAttempts = (results[2] as { attempts?: WrongAttempt[] } | undefined)?.attempts || [];
      }
      renderToc();
      render();
      if (route.noteId) {
        const card = [...content.querySelectorAll<HTMLElement>("[data-note-id]")].find(
          (n) => n.dataset.noteId === route.noteId,
        );
        card?.scrollIntoView({ block: "center" });
        card?.focus();
        route = { ...route, noteId: undefined };
      }
      if (route.view === "inbox") {
        inboxFollowUp();
      }
    } catch (error) {
      if (alive && token === revision) {
        content.replaceChildren(
          createEl("p", "n-empty", error instanceof Error ? error.message : String(error)),
          btn("重试", load),
        );
      }
    } finally {
      if (alive && token === revision) {
        content.removeAttribute("aria-busy");
      }
    }
  }

  function render(): void {
    closeMenu();
    content.replaceChildren();
    const isSection = Boolean(route.subject);
    const legacy = route.subject === NOTES_LEGACY_SUBJECT;
    const due = toc?.today?.count || 0;
    drillHead.replaceChildren(document.createTextNode(due ? `背 ${due} 条` : "背一组新的"));
    const viewLabels: Record<string, string> = {
      inbox: "收集箱",
      review: "今天要背",
      resting: "过几天",
      mistakes: "易错",
      moved: "已搬进生词本",
      merged: "已合并",
    };
    title.textContent =
      route.topic || route.subject || (route.view ? viewLabels[route.view] : undefined) || "原笔记";
    crumb.textContent = [route.exam ? examName(route.exam) : "", route.topic ? route.subject : ""]
      .filter(Boolean)
      .join(" / ");
    segment.hidden = !isSection || legacy;
    organize.hidden = !isSection || legacy;
    for (const b of segment.children) {
      const elNode = b as HTMLElement;
      elNode.setAttribute("aria-pressed", String(elNode.dataset.mode === mode));
    }
    const countVal = (data?.notes || []).length;

    if (route.view === "inbox") {
      subtitle.textContent = "聊天里随手记下的内容先放在这里，碧琪帮你分好类再收进笔记本";
      renderInbox();
      return;
    }
    if (route.view === "review") {
      subtitle.textContent = "今天要背的，打开背一背。";
      const openDrill = () =>
        ctx.startDrill?.({
          source: "notes",
          scope: toc?.today?.count ? { kind: "due" } : { kind: "more" },
          size: 10,
          ...(route.from && route.from !== "notes" && route.from !== "drill"
            ? { returnTo: route.from }
            : {}),
        });
      if (!route.opened) {
        route.opened = true;
        local.notesRoute = { ...route, mode };
        openDrill();
        content.append(createEl("p", "n-empty", "正在打开背一背…"));
        return;
      }
      const box = createEl("div", "n-empty");
      const again = btn(
        toc?.today?.count ? `背今天的 ${toc.today.count} 条` : "再背一组",
        openDrill,
        "n-btn n-primary",
      );
      box.append(
        createEl(
          "p",
          "",
          toc?.today?.count ? "今天到期的笔记卡还没背完。" : "今天到期的都背过了，可以再背一组。",
        ),
        again,
      );
      content.append(box);
      return;
    }
    if (isSection && (mode === "manuscript" || legacy)) {
      const savedSec = section?.section;
      subtitle.textContent = savedSec
        ? `${legacy ? savedSec.sourceCount : section?.noteCount} 条原笔记 → 提炼成 ${savedSec.pointCount} 个要点 · ${formatNoteDate(savedSec.builtAt || savedSec.createdAt)} 整理${legacy ? " · 只读" : ""}`
        : `${section?.noteCount ?? countVal} 条原笔记 · 还没有整理稿`;
      renderManuscript();
      return;
    }
    subtitle.textContent =
      route.view === "resting"
        ? `${countVal} 条 · 点过「记得」或已经掌握的先放在这里，到期后再出现`
        : route.view === "moved"
          ? `${countVal} 条 · 原笔记归档在这里，词在生词本里背`
          : `${countVal} 条 · 按最近更新`;
    renderCards();
    if (route.view === "mistakes") {
      renderWrongAttempts();
    }
  }

  function renderCards(): void {
    const cards = createEl("div", "n-cards");
    let notes = data?.notes || [];
    if (route.view === "merged") {
      notes = notes.filter((n) => n.status === "merged");
    }
    if (!notes.length) {
      content.append(createEl("div", "n-empty", query ? "没有找到相关笔记" : "这里还没有笔记"));
      return;
    }
    for (const note of notes) {
      const card = createEl("article", "n-card");
      card.dataset.noteId = note.id;
      card.tabIndex = 0;
      card.setAttribute("aria-label", note.title || note.term || "原笔记");
      const top = createEl("div", "n-card-top");
      top.append(badge(note.noteType));
      if (note.lapses) {
        top.append(createEl("span", "n-chip", `错 ${note.lapses} 次`));
      }
      const body = createEl("div", "n-card-body");
      body.append(
        createEl("h3", "", note.title || note.term || "原笔记"),
        createEl("p", "", note.recallAnswer || note.meaning || note.content || ""),
      );
      if (note.example) {
        body.append(createEl("p", "n-example", note.example));
      }
      const foot = createEl("footer");
      foot.append(
        createEl(
          "span",
          "",
          `${note.sourceLabel || "聊天摘录"} · ${formatNoteShortDate(note.updatedAt || note.createdAt)} · ${note.reviewCount ? `复习 ${note.reviewCount} 次` : "还没复习"}`,
        ),
      );
      const active = note.status !== "moved" && note.status !== "merged";
      if (active) {
        foot.append(btn("考我", () => quiz([note]), "n-text-button", "pencil-line"));
      }
      const moreBtn = btn(
        "",
        (n) =>
          openMenu(
            n,
            active
              ? [
                  ["问碧琪", () => desk.askRef?.(`note:${note.id}`, note.title || "这条笔记")],
                  [
                    "回到出处",
                    () =>
                      note.sourceAnchor
                        ? originalDialog(note)
                        : desk.revealRef?.(`note:${note.id}`),
                  ],
                  ["编辑", () => edit(note, card)],
                  [
                    "整理这条",
                    async () => {
                      await rpc("notes.organize.light", { id: note.id }, 120_000);
                      await load();
                      toast("已整理这条");
                    },
                  ],
                  ["移到…", () => moveDialog(note)],
                  ["搬进生词本", () => moveWords([note.id])],
                  ["删除", () => deleteNote(note)],
                ]
              : [["查看原文", () => originalDialog(note)]],
          ),
        "n-icon",
        "ellipsis",
      );
      moreBtn.setAttribute("aria-label", `更多：${note.title || note.term || "原笔记"}`);
      foot.append(moreBtn);
      card.append(top, body, foot);
      if (active) {
        body.addEventListener("click", () => edit(note, card));
        card.addEventListener("keydown", (e) => {
          if (e.target === card && e.key === "Enter") {
            e.preventDefault();
            edit(note, card);
          }
        });
      }
      cards.append(card);
    }
    content.append(cards);
  }

  function renderWrongAttempts(): void {
    if (!wrongAttempts.length) {
      return;
    }
    const list = createEl("section", "n-wrong-items");
    list.append(createEl("h3", "", "最近需要巩固的题目"));
    for (const attempt of wrongAttempts) {
      const card = createEl("article", "n-card n-wrong-record");
      const ansText =
        attempt.answerText ||
        (Array.isArray(attempt.answer) ? attempt.answer.join("、") : attempt.answer || "未填写");
      card.append(
        createEl("h3", "", attempt.question || attempt.topic || "练习记录"),
        createEl("p", "", `你的答案：${ansText}`),
      );
      if (attempt.result?.feedback) {
        card.append(createEl("p", "", attempt.result.feedback));
      }
      card.append(
        btn(
          "独立重做这题",
          async () => {
            ctx.openConversation?.();
            await ctx.retryAttempt?.({ attemptId: attempt.id });
          },
          "n-btn n-primary",
        ),
      );
      ctx.attachCorrection?.(card, attempt.id, attempt.result?.correct);
      list.append(card);
    }
    content.append(list);
  }

  function edit(note: NoteItem | null, card?: HTMLElement): void {
    closeMenu();
    const d = card ? null : openDialog("记一条");
    const form = createEl("form", "n-edit");
    const field = <T extends "input" | "textarea">(
      label: string,
      tag: T,
      value?: string,
    ): HTMLElementTagNameMap[T] => {
      const wrap = createEl("label", "", label);
      const input = createEl(tag);
      input.value = value || "";
      input.setAttribute("aria-label", label);
      wrap.append(input);
      form.append(wrap);
      return input;
    };
    const titleInput = field("笔记标题", "input", note?.title);
    const text = field("笔记正文", "textarea", note?.content);
    const cue = field("回忆提示问题", "input", note?.cue);
    const tags = field("笔记标签", "input", note?.tags?.join(", "));
    const cancel = () => {
      if (d) {
        d.close();
        return;
      }
      render();
      if (note) {
        [...content.querySelectorAll<HTMLElement>("[data-note-id]")]
          .find((item) => item.dataset.noteId === note.id)
          ?.focus({ preventScroll: true });
      }
    };
    text.rows = 5;
    const actions = createEl("div", "n-actions");
    const save = createEl("button", "n-btn n-ink", "保存");
    save.type = "submit";
    actions.append(save, btn("取消", cancel));
    form.append(actions);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!text.value.trim() || save.disabled) {
        text.focus();
        return;
      }
      save.disabled = true;
      try {
        const result = await rpc<{
          looksLikeVocab?: boolean;
          vocabKind?: string;
          note?: { id?: string };
        }>(note ? "notes.update" : "notes.save", {
          id: note?.id,
          title: titleInput.value,
          content: text.value,
          cue: cue.value,
          tags: tags.value
            .split(/[,，]/)
            .map((x) => x.trim())
            .filter(Boolean),
        });
        d?.close();
        await load();
        if (!note && result?.looksLikeVocab && result.note?.id) {
          toast(`已记进笔记本 · 这像是一个${result.vocabKind || "短语"}`, {
            label: "改记到生词本",
            run: () => moveWords([result.note!.id!]),
          });
        } else {
          toast(note ? "笔记已更新" : "已记进笔记本 · 在收集箱里");
        }
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error));
      } finally {
        save.disabled = false;
      }
    });
    if (card) {
      card.replaceChildren(form);
    } else {
      d?.append(form);
    }
    titleInput.focus();
  }

  async function deleteNote(note: NoteItem): Promise<void> {
    const result = await rpc<{ note: NoteItem }>("notes.delete", { id: note.id });
    await load();
    undoable("已删除笔记", () => rpc("notes.restore", { note: result.note }));
  }

  function originalDialog(note: NoteItem): void {
    const d = openDialog("原笔记");
    d.append(createEl("p", "n-original", note.original || note.content || ""));
    if (note.sourceAnchor) {
      const anchor = note.sourceAnchor;
      d.append(
        btn("打开书架原文", async () => {
          d.close();
          await ctx.openLibrary?.(anchor.bookId, {
            location: anchor.location,
            quote: anchor.quote,
          });
        }),
      );
    }
  }

  function classifyForm(
    seed: { noteType?: string; exam?: string; subject?: string; topic?: string },
    onSubmit: (fields: {
      noteType: string;
      exam: string;
      subject: string;
      topic: string;
    }) => Promise<void>,
    submitLabel = "收下",
  ): HTMLFormElement {
    const form = createEl("form", "n-classify");
    const exams = (toc?.exams || []).filter(
      (exam) => !exam.subjects?.some((s) => s.legacy) || exam.id === "other",
    );
    const select = (label: string, options: Array<[string, string]>, value: string) => {
      const s = createEl("select");
      s.setAttribute("aria-label", label);
      for (const [v, t] of options) {
        const o = createEl("option", "", t);
        o.value = v;
        s.append(o);
      }
      s.value = value;
      return s;
    };
    const type = select(
      "笔记类型",
      NOTE_TYPES.map((t) => [t, t]),
      isValidNoteType(seed.noteType) ? seed.noteType : "概念",
    );
    const exam = select(
      "考试",
      exams.map((e) => [e.id, e.name]),
      exams.some((e) => e.id === seed.exam) ? seed.exam! : "other",
    );
    const listId = `n-dl-${Math.random().toString(16).slice(2)}`;
    const topicId = `${listId}-t`;
    const subjectList = createEl("datalist");
    const topicList = createEl("datalist");
    subjectList.id = listId;
    topicList.id = topicId;
    const subject = createEl("input");
    subject.value = seed.subject || "";
    subject.maxLength = 12;
    subject.placeholder = "科目";
    subject.setAttribute("aria-label", "科目");
    subject.setAttribute("list", listId);
    const topic = createEl("input");
    topic.value = seed.topic || "";
    topic.maxLength = 16;
    topic.placeholder = "考点";
    topic.setAttribute("aria-label", "考点");
    topic.setAttribute("list", topicId);
    const fill = () => {
      const current = toc?.exams?.find((e) => e.id === exam.value);
      subjectList.replaceChildren(
        ...(current?.subjects || [])
          .filter((s) => !s.legacy)
          .map((s) => {
            const o = createEl("option");
            o.value = s.name;
            return o;
          }),
      );
      topicList.replaceChildren(
        ...(current?.subjects?.find((s) => s.name === subject.value)?.topics || []).map((t) => {
          const o = createEl("option");
          o.value = t.name;
          return o;
        }),
      );
    };
    exam.addEventListener("change", fill);
    subject.addEventListener("input", fill);
    fill();
    const ok = createEl("button", "n-btn n-ink", submitLabel);
    ok.type = "submit";
    form.append(type, exam, subject, topic, subjectList, topicList, ok);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (ok.disabled) {
        return;
      }
      ok.disabled = true;
      try {
        await onSubmit({
          noteType: type.value,
          exam: exam.value,
          subject: subject.value.trim() || "未分类",
          topic: topic.value.trim(),
        });
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error));
      } finally {
        ok.disabled = false;
      }
    });
    return form;
  }

  function moveDialog(note: NoteItem): void {
    const d = openDialog("移到…");
    d.append(createEl("p", "n-dialog-sub", note.title || note.content || ""));
    d.append(
      classifyForm(
        note,
        async (fields) => {
          const result = await rpc<{ backupId?: string }>("notes.triage.apply", {
            items: [{ id: note.id, ...fields }],
          });
          d.close();
          await load();
          undoable(`已移到 ${examName(fields.exam)} · ${fields.subject}`, () =>
            rpc("notes.triage.undo", { backupId: result.backupId }),
          );
        },
        "移过去",
      ),
    );
  }

  async function moveWords(ids: string[]): Promise<void> {
    const result = await rpc<{ wordCount: number; backupId?: string }>("vocab.fromNotes.apply", {
      noteIds: ids,
    });
    await load();
    ctx.motion?.confettiAt?.(content.querySelector<HTMLElement>(".n-move") || toastHost, "small");
    undoable(`已搬进生词本 ${result.wordCount} 个词 · 碧琪正在整理音标和搭配`, () =>
      rpc("vocab.fromNotes.undo", { backupId: result.backupId }),
    );
  }

  function inboxFollowUp(): void {
    const notes = data?.notes || [];
    const triage = data?.triage || {};
    if (
      !autoSuggested &&
      triage.state !== "running" &&
      triage.state !== "failed" &&
      notes.some((note) => !note.suggestion)
    ) {
      autoSuggested = true;
      void rpc<{ running?: boolean }>("notes.triage.suggest")
        .then((result) => {
          if (alive && result.running) {
            schedulePoll();
          }
        })
        .catch((error) => toast(error instanceof Error ? error.message : String(error)));
    }
    if (triage.state === "running" || moves?.running || moves?.pending) {
      schedulePoll();
    }
  }

  function schedulePoll(): void {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      if (
        !alive ||
        document.hidden ||
        (ctx.pane && desk.isFocused && !desk.isFocused()) ||
        route.view !== "inbox"
      ) {
        return;
      }
      if (editing) {
        schedulePoll();
        return;
      }
      void load();
    }, 2500);
  }

  function moveBanner(): HTMLElement | null {
    const items = moves?.items || [];
    if (!items.length && !moves?.running && !moves?.pending) {
      return null;
    }
    const banner = createEl("section", "n-move");
    const mark = createEl("span", "n-move-icon");
    mark.append(desk.icon("arrow-right-left", { size: "sm" }));
    const text = createEl("div", "n-move-text");
    if (!items.length) {
      text.append(
        createEl("strong", "", "碧琪正在看哪些其实是单词…"),
        createEl("p", "", moves?.error || `还有 ${moves?.pending || 0} 条在看，不影响你整理别的。`),
      );
      banner.append(mark, text);
      return banner;
    }
    const sample = [...new Set(items.flatMap((item) => item.words.map((word) => word.word)))]
      .slice(0, 3)
      .join("、");
    text.append(
      createEl("strong", "", `${items.length} 条看起来是单词或短语`),
      createEl(
        "p",
        "",
        `例如 ${sample}。搬进生词本能背音标、谐音、搭配；你写的谐音会保留，原笔记归档、可撤销。`,
      ),
    );
    const buttons = createEl("div", "n-move-buttons");
    buttons.append(
      btn("逐条看", () => moveReview(items)),
      btn(
        `全部搬进生词本（${items.length}）`,
        () => moveWords(items.map((item) => item.noteId)),
        "n-btn n-primary",
      ),
    );
    banner.append(mark, text, buttons);
    return banner;
  }

  function moveReview(items: NotesMoveItem[]): void {
    const d = openDialog("搬进生词本");
    const picked = new Set(items.map((item) => item.noteId));
    const list = createEl("div", "n-move-list");
    d.append(createEl("p", "n-dialog-sub", "取消勾选的笔记会留在笔记本里。"));
    const ok = btn(
      `搬进生词本（${picked.size}）`,
      async () => {
        d.close();
        await moveWords([...picked]);
      },
      "n-btn n-primary",
    );
    for (const item of items) {
      const row = createEl("label", "n-move-row");
      const box = createEl("input");
      box.type = "checkbox";
      box.checked = true;
      box.addEventListener("change", () => {
        if (box.checked) {
          picked.add(item.noteId);
        } else {
          picked.delete(item.noteId);
        }
        if (ok.lastChild) {
          ok.lastChild.textContent = `搬进生词本（${picked.size}）`;
        }
        ok.disabled = picked.size === 0;
      });
      const words = createEl("div", "n-move-words");
      for (const word of item.words) {
        const w = createEl("span", "n-move-word");
        w.append(createEl("b", "", word.word));
        if (word.hint) {
          w.append(createEl("span", "", word.hint));
        }
        if (word.homophone) {
          w.append(createEl("em", "", `谐音 ${word.homophone}`));
        }
        words.append(w);
      }
      row.append(box, createEl("p", "n-move-raw", item.text), words);
      list.append(row);
    }
    const actions = createEl("div", "n-actions");
    actions.append(
      ok,
      btn("取消", () => d.close()),
    );
    d.append(list, actions);
  }

  function renderInbox(): void {
    const banner = moveBanner();
    if (banner) {
      content.append(banner);
    }
    const notes = data?.notes || [];
    const triage = data?.triage || {};
    if (!notes.length) {
      const empty = createEl("div", "n-empty");
      empty.append(
        createEl("strong", "", "收集箱是空的"),
        createEl("p", "", "在聊天里选中一句规则，点「记笔记」就会出现在这里。"),
      );
      content.append(empty);
      return;
    }
    const ready = notes.filter((note) => note.suggestion && !note.suggestion.isVocab);
    const bar = createEl("div", "n-ibar");
    bar.append(
      createEl(
        "span",
        "",
        triage.state === "running"
          ? `共 ${notes.length} 条 · 碧琪正在给 ${triage.queued || 0} 条想分类…`
          : triage.state === "failed"
            ? `建议没生成：${triage.error || "整理模型暂时不可用"}`
            : `共 ${notes.length} 条 · ${ready.length} 条已有建议`,
      ),
    );
    const acceptAll = btn(
      checked.size ? `收下所选（${checked.size}）` : "全部按建议收下",
      () =>
        accept(
          checked.size
            ? notes.filter((n) => checked.has(n.id) && n.suggestion && !n.suggestion.isVocab)
            : ready,
        ),
      "n-btn",
    );
    acceptAll.disabled = ready.length === 0;
    bar.append(
      acceptAll,
      btn(
        "重新建议",
        async () => {
          autoSuggested = true;
          await rpc("notes.triage.suggest", { ids: notes.map((n) => n.id) });
          toast("碧琪重新看一遍，结果会陆续出现");
          await load();
        },
        "n-btn n-ghost",
        "sparkles",
      ),
    );
    const table = createEl("div", "n-inbox");
    table.setAttribute("role", "list");
    for (const note of notes) {
      table.append(inboxRow(note, triage));
    }
    content.append(bar, table);
  }

  function inboxRow(note: NoteItem, triage: NoteTriageState): HTMLDivElement {
    const s = note.suggestion;
    const row = createEl("div", `n-irow${s?.isVocab ? " is-word" : ""}`);
    row.dataset.noteId = note.id;
    row.setAttribute("role", "listitem");
    const box = createEl("input");
    box.type = "checkbox";
    box.checked = checked.has(note.id);
    box.setAttribute("aria-label", "选择这条");
    box.addEventListener("change", () => {
      if (box.checked) {
        checked.add(note.id);
      } else {
        checked.delete(note.id);
      }
      const b = content.querySelector(".n-ibar .n-btn");
      if (b?.lastChild) {
        b.lastChild.textContent = checked.size ? `收下所选（${checked.size}）` : "全部按建议收下";
      }
    });
    const raw = createEl("div", "n-raw");
    const original = note.original || note.content || "";
    if (s?.isVocab) {
      const m = /^\s*([A-Za-z][A-Za-z'’\- ]*[A-Za-z])/.exec(original);
      if (m) {
        raw.append(
          createEl("b", "", m[1]),
          document.createTextNode(original.slice(m.index + m[0].length)),
        );
      } else {
        raw.textContent = original;
      }
    } else {
      raw.textContent = original;
    }
    const text = createEl("div", "n-raw-wrap");
    text.append(
      raw,
      createEl(
        "div",
        "n-from",
        `${note.sourceLabel || "聊天摘录"} · ${formatNoteShortDate(note.createdAt)}`,
      ),
    );
    const sugg = createEl("div", "n-sugg");
    if (editing === note.id) {
      sugg.append(
        classifyForm(s || note, async (fields) => {
          await accept([{ ...note, suggestion: { ...s, ...fields, isVocab: false } }]);
          editing = "";
        }),
        btn(
          "取消",
          () => {
            editing = "";
            render();
          },
          "n-text-button",
        ),
      );
    } else if (!s) {
      sugg.append(
        createEl("span", "n-wait", triage.state === "running" ? "碧琪正在看…" : "还没有建议"),
        btn(
          "自己分类",
          () => {
            editing = note.id;
            render();
          },
          "n-text-button",
        ),
      );
    } else if (s.isVocab) {
      sugg.append(
        createEl("span", "n-arrow", "这是单词"),
        btn("搬进生词本", () => moveWords([note.id]), "n-btn n-primary", "book-a"),
        btn(
          "当笔记收下",
          () => {
            editing = note.id;
            render();
          },
          "n-text-button",
        ),
      );
    } else {
      sugg.append(
        createEl("span", "n-arrow", "收进"),
        createEl("span", "n-chip", `${examName(s.exam)} · ${s.subject || "未分类"}`),
        badge(s.noteType),
      );
      const change = btn(
        "",
        () => {
          editing = note.id;
          render();
        },
        "n-icon",
        "pencil-line",
      );
      change.setAttribute("aria-label", "改建议");
      sugg.append(
        change,
        btn("收下", () => accept([note], row), "n-btn"),
      );
    }
    row.append(box, text, sugg);
    return row;
  }

  async function accept(notes: NoteItem[], row?: HTMLElement): Promise<void> {
    const items: Array<Record<string, unknown> & { id: string }> = [];
    for (const n of notes) {
      if (!n.suggestion || n.suggestion.isVocab) {
        continue;
      }
      const entry: Record<string, unknown> & { id: string } = {
        id: n.id,
        noteType: n.suggestion.noteType,
        exam: n.suggestion.exam,
        subject: n.suggestion.subject || "未分类",
        topic: n.suggestion.topic || "",
      };
      if (n.suggestion.cue) {
        entry.cue = n.suggestion.cue;
      }
      if (n.suggestion.title) {
        entry.title = n.suggestion.title;
      }
      items.push(entry);
    }
    if (!items.length) {
      toast("没有可以收下的建议");
      return;
    }
    const result = await rpc<{ appliedCount: number; backupId?: string }>("notes.triage.apply", {
      items,
    });
    const rows = row
      ? [row]
      : items
          .map((item) =>
            content.querySelector<HTMLElement>(
              `.n-irow[data-note-id="${typeof CSS !== "undefined" && CSS.escape ? CSS.escape(item.id) : item.id}"]`,
            ),
          )
          .filter((n): n is HTMLElement => Boolean(n));
    if (!reduced()) {
      const animations = rows
        .filter((r) => typeof r.animate === "function")
        .map((r) =>
          r.animate(
            [
              { opacity: 1, transform: "scaleY(1)" },
              { opacity: 0, transform: "scaleY(.8)" },
            ],
            { duration: 220, easing: "ease-out", fill: "forwards" },
          ),
        );
      await Promise.all(animations.map((a) => a.finished.catch(() => {})));
    }
    for (const item of items) {
      checked.delete(item.id);
    }
    await load();
    undoable(`已收下 ${result.appliedCount} 条`, () =>
      rpc("notes.triage.undo", { backupId: result.backupId }),
    );
  }

  function renderManuscript(): void {
    const legacy = route.subject === NOTES_LEGACY_SUBJECT;
    const savedSec = preview?.notebook || section?.section;
    if (preview) {
      const bar = createEl("div", "n-stale n-preview-bar");
      bar.append(
        createEl("span", "", "这是新整理稿的预览，原笔记不会变。"),
        btn("保存这份整理稿", () => savePreview(), "n-btn n-primary"),
        btn(
          "放弃",
          () => {
            preview = null;
            render();
          },
          "n-btn",
        ),
      );
      content.append(bar);
    } else if (!legacy && section?.section && section.stale && section.newCount) {
      const bar = createEl("div", "n-stale");
      bar.append(
        createEl("span", "", `这一节有 ${section.newCount} 条新笔记还没并进整理稿。`),
        btn("并进来", () => organizeSection(), "n-btn"),
      );
      content.append(bar);
    }
    const page = createEl("article", "n-paper");
    const holes = createEl("div", "n-holes");
    holes.append(createEl("i"), createEl("i"), createEl("i"));
    page.append(holes);
    if (!savedSec) {
      page.append(
        createEl("h3", "", route.subject || ""),
        createEl("p", "n-paper-meta", `${section?.noteCount || 0} 条原笔记 · 还没有整理稿`),
        createEl(
          "p",
          "n-paper-empty",
          section?.noteCount
            ? "让碧琪把这一节的原笔记提炼成一页能抄进本子的整理稿。"
            : "收集箱里收下的笔记会出现在这一节。",
        ),
      );
      if (section?.noteCount) {
        const row = createEl("div", "n-quizme");
        row.append(btn("整理这一节", () => organizeSection(), "n-btn n-primary", "sparkles"));
        page.append(row);
      }
      content.append(page);
      return;
    }

    const sections =
      route.topic && savedSec.sections.some((s) => s.title === route.topic)
        ? savedSec.sections.filter((s) => s.title === route.topic)
        : savedSec.sections;
    page.append(createEl("h3", "", savedSec.title || route.subject || ""));
    const types = [...new Set(savedSec.sections.map((s) => s.type).filter(Boolean))];
    const meta = createEl("div", "n-paper-meta");
    meta.append(
      createEl(
        "span",
        "",
        `来自 ${savedSec.sourceCount || 0} 条原笔记 · ${savedSec.pointCount || 0} 个要点`,
      ),
    );
    for (const t of types) {
      meta.append(badge(t));
    }
    page.append(meta);

    for (const part of sections) {
      const h = createEl("h4", "", part.title);
      if (part.type) {
        h.append(badge(part.type));
      }
      page.append(h);
      const ol = createEl("ol");
      for (const point of part.points) {
        const li = createEl("li");
        const p = createEl("p", "", point.text);
        const src = createEl("button", "n-src", `来自 ${point.sourceIds.length} 条原笔记`);
        src.type = "button";
        src.setAttribute("aria-haspopup", "dialog");
        src.addEventListener("click", () => openSources(src, point.sourceIds));
        p.append(src);
        li.append(p);
        if (point.example) {
          li.append(createEl("p", "n-eg", `例：${point.example}`));
        }
        if (point.reminder) {
          li.append(createEl("p", "n-warn", `易错：${point.reminder}`));
        }
        ol.append(li);
      }
      page.append(ol);
    }

    if (!preview) {
      const ids = collectSectionNoteIds(sections, data?.notes || []);
      const row = createEl("div", "n-quizme");
      const quizButton = btn(
        `考考我这一节（${Math.min(10, ids.length)} 题）`,
        () => quiz(pickNotes(ids)),
        "n-btn n-primary",
        "pencil-line",
      );
      quizButton.disabled = ids.length === 0;
      const drillSection = btn(
        "背这一节",
        () =>
          ctx.startDrill?.({
            source: "notes",
            scope: {
              kind: "section",
              exam: route.exam,
              subject: route.subject,
              ...(route.topic ? { topic: route.topic } : {}),
            },
            size: 10,
          }),
        "n-btn",
      );
      drillSection.disabled = ids.length === 0;
      row.append(
        quizButton,
        drillSection,
        btn(
          "复制",
          async () => {
            await navigator.clipboard.writeText(section?.section?.text || "");
            toast("整理稿已复制");
          },
          "n-btn",
          "copy",
        ),
        btn("导出 Markdown", () => exportMarkdown(), "n-btn", "download"),
      );
      page.append(row);
    }
    content.append(page);
  }

  const pickNotes = (ids: string[]) =>
    ids
      .slice(0, 10)
      .map((id) => (data?.notes || []).find((n) => n.id === id))
      .filter((n): n is NoteItem => Boolean(n));

  async function organizeSection(): Promise<void> {
    if (!route.subject || route.subject === NOTES_LEGACY_SUBJECT) {
      toast("请先在目录里选一个科目");
      return;
    }
    if (mode !== "manuscript") {
      mode = "manuscript";
      local.notesRoute = { ...route, mode };
    }
    const token = ++previewRevision;
    organize.disabled = true;
    toast("碧琪正在整理这一节，大约需要半分钟…");
    try {
      const plan = await rpc<ManuscriptPreviewPlan>(
        "notes.section.build",
        { exam: route.exam, subject: route.subject, requestId: createUuid() },
        180_000,
      );
      if (!alive || token !== previewRevision) {
        return;
      }
      preview = plan;
      await load();
      if (token === previewRevision && preview === plan) {
        toast("预览好了，看一遍再保存");
      }
    } catch (error) {
      if (token === previewRevision) {
        throw error;
      }
    } finally {
      if (token === previewRevision) {
        organize.disabled = false;
      }
    }
  }

  async function savePreview(): Promise<void> {
    if (!preview) {
      return;
    }
    const plan = preview;
    const token = previewRevision;
    const result = await rpc<{ backupId?: string }>("notes.organize.apply", {
      requestId: plan.id,
      operationIds: [],
    });
    if (!alive || token !== previewRevision || preview !== plan) {
      return;
    }
    preview = null;
    await load();
    if (!alive || token !== previewRevision) {
      return;
    }
    undoable("整理稿已保存", () => rpc("notes.organize.undo", { backupId: result.backupId }));
  }

  async function quiz(notes: NoteItem[]): Promise<void> {
    if (!ctx.quizNotes) {
      toast("聊天舞台还在连接，稍后再试");
      return;
    }
    ctx.openConversation?.();
    await ctx.quizNotes(notes);
  }

  function downloadFile(text: string, name: string, type = "text/markdown"): void {
    const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
    const a = createEl("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportMarkdown(): void {
    const md = section?.section?.markdown;
    if (
      loadedRevision !== revision ||
      !route.subject ||
      manuscriptRoute?.exam !== route.exam ||
      manuscriptRoute?.subject !== route.subject ||
      !md
    ) {
      toast("请先打开一节整理稿");
      return;
    }
    downloadFile(md, `${route.subject}-整理稿.md`);
  }

  function exportAnki(): void {
    if (!data || loadedRevision !== revision) {
      toast("请先载入当前笔记再导出");
      return;
    }
    downloadFile(buildAnkiCsv(data?.notes || []), "笔记-Anki.csv", "text/csv");
  }

  function modelDialog(): void {
    if (desk.openBuiltinModel) {
      desk.openBuiltinModel();
    } else {
      toast("模型设置还在准备，请稍后再试");
    }
  }

  keyHandler = (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest?.("input,textarea,select,[contenteditable=true]")) {
      return;
    }
    if (menu && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    if (
      event.key === "Escape" &&
      root.classList.contains("n-directory-open") &&
      directory.offsetWidth
    ) {
      event.preventDefault();
      event.stopPropagation();
      root.classList.remove("n-directory-open");
      directory.setAttribute("aria-expanded", "false");
      directory.focus();
      return;
    }
    if (menu && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const items = [...menu.node.children] as HTMLElement[];
      const i = items.indexOf(document.activeElement as HTMLElement);
      if (items.length) {
        items[(i + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
      }
      return;
    }
    if (target?.closest?.(".n-toc") && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const entries = [...aside.querySelectorAll<HTMLElement>(".n-toc-entry")];
      const i = entries.indexOf(document.activeElement as HTMLElement);
      if (entries.length) {
        const n =
          entries[(i + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length];
        n.click();
        n.focus();
      }
    }
  };

  const teardown = () => {
    local.notesUi = { query };
    alive = false;
    revision++;
    controller.abort();
    clearTimeout(searchTimer);
    clearTimeout(toastTimer);
    clearTimeout(pollTimer);
    closeMenu();
    for (const d of root.querySelectorAll<HTMLDialogElement>("dialog")) {
      d.close();
      d.remove();
    }
    keyHandler = null;
  };

  void load();
  return {
    unmount: teardown,
    keydown: (event) => keyHandler?.(event),
    pause() {
      clearTimeout(pollTimer);
    },
    resume() {
      if (route.view === "inbox" && alive) {
        schedulePoll();
      }
    },
  };
}
