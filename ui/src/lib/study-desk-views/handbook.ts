/**
 * Study desk handbook companion layer: daily greeting, clippings, tonight receipts,
 * armed point reference chip, monthly calendar spread, saved clippings & entry detail views.
 * Migrated from legacy `laolao-study-desk-handbook.js` into native `cle-core` TypeScript.
 * Zero global `window.__*` mutations, zero `MutationObserver`, zero module-load side effects.
 */

export const HANDBOOK_WEEK_LABELS = ["一", "二", "三", "四", "五", "六", "日"] as const;
export const HANDBOOK_FIT_LEVELS = 5;
export const DESK_REF_PREFIX = "DESK_REF_V1";

export interface HandbookFocus {
  title?: string;
  payload?: { k?: string; i?: number };
}

export interface HandbookDailyLine {
  text?: string;
  source?: "model" | "template" | string;
  pending?: boolean;
}

export interface HandbookClipping {
  url: string;
  title: string;
  source?: string;
  publishedAt?: string;
  summary?: string;
  quote?: string;
  note?: string;
}

export interface HandbookReceipt {
  action?: string;
  undone?: boolean;
  at?: number;
  targetLabel?: string;
  by?: string;
  title?: string;
  text?: string;
  origin?: { messageId?: string; [key: string]: unknown };
}

export interface HandbookMemo {
  text: string;
}

export interface HandbookMonthDay {
  day: number;
  weekday: number;
  lunar?: string;
  today?: boolean;
  future?: boolean;
  off?: boolean;
  workday?: boolean;
  birthday?: boolean;
  anniversary?: boolean;
  term?: string;
  exams: string[];
  festivals: string[];
  studied?: boolean;
  stars?: number;
  minutes?: number;
  answered?: number;
  milestone?: string;
}

export interface HandbookMonthData {
  month: string;
  today: string;
  prev: string;
  next: string;
  studiedDays: number;
  days: HandbookMonthDay[];
}

export interface HandbookEntryCard {
  ok: boolean;
  error?: string;
  kind?: string;
  title: string;
  subtitle?: string;
  detail?: string;
  status?: string;
  origin?: Record<string, unknown>;
  chapter?: string;
  point?: { k?: string; chapter?: string; i?: number; index?: number };
  bookId?: string;
  location?: number | string;
}

export interface HandbookTodayData {
  focus?: HandbookFocus;
  almanac?: { protagonist?: { tape?: string } };
  streak?: { current?: number };
  drill?: {
    streak?: {
      current?: number;
      week?: boolean[];
      weekKind?: string[];
      leaveUsedYesterday?: boolean;
    };
    leaveUsedYesterday?: boolean;
    jar?: { today?: number; goal?: number };
  };
}

export interface HandbookKitAdapter {
  button: (
    label: string,
    onClick: () => unknown,
    opts?: { kind?: string; size?: string; withStar?: boolean },
  ) => HTMLButtonElement;
  stamp: (
    label: string,
    opts?: { size?: string; tone?: string; animateIn?: boolean },
  ) => HTMLElement;
  note: (text: string, opts?: { by?: string }) => HTMLElement;
  refChip: (spec: { kind: string; title: string }, opts?: { onOpen?: () => void }) => HTMLElement;
  stars: (kinds: string[], opts?: { label?: string }) => HTMLElement;
}

export interface HandbookRewardAdapter {
  stampStreak: (
    host: HTMLElement,
    spec: {
      days: number;
      week: boolean[];
      weekKind?: string[];
      leave: number[];
      caption: string;
    },
  ) => unknown;
  starJar: (host: HTMLElement, spec: { today: number; goal: number }) => unknown;
  starsFly: (fromEl: HTMLElement, toEl: HTMLElement, n: number) => Promise<void> | unknown;
}

export interface HandbookContext {
  pane?: unknown;
  motion?: { reduced?: boolean };
  local: () => Record<string, unknown>;
  request: <T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    timeout?: number,
  ) => Promise<T>;
  go: (view: string, params?: Record<string, unknown>) => void;
  desk?: {
    askRef?: (ref: string, title: string) => void;
    ask?: (text: string) => void;
    startSet?: (opts: { chapter?: string }) => void;
  };
}

export interface HandbookControllerDeps {
  kit: HandbookKitAdapter;
  reward?: HandbookRewardAdapter | null;
  startDrill?: (opts: {
    source: string;
    scope: { kind: string };
    returnTo: string;
    task: string;
  }) => void;
  revealOrigin?: (origin: Record<string, unknown>) => void;
  openLessonPoint?: (point: { k?: string; i?: number }, pane?: unknown) => void;
  openMaterials?: (pane?: unknown) => void;
  retryWrongAttempt?: (attemptId: string) => Promise<void> | void;
  openLibraryPage?: (bookId: string, location: number) => void;
}

export interface HandbookController {
  mountToday: (host: HTMLElement, data: HandbookTodayData, ctx: HandbookContext) => void;
  buildToday: (host: HTMLElement, data: HandbookTodayData, ctx: HandbookContext) => void;
  withRefs: (text: string, form?: HTMLFormElement | null) => string;
  mountMonth: (host: HTMLElement, ctx: HandbookContext) => void;
  mountClippingsView: (host: HTMLElement, ctx: HandbookContext) => { unmount: () => void };
  mountEntryView: (host: HTMLElement, ctx: HandbookContext) => { unmount: () => void };
  renderClippingCard: (
    clip: HandbookClipping,
    opts?: { small?: boolean; onSave?: ((clip: HandbookClipping) => Promise<unknown>) | null },
  ) => HTMLElement;
  dispose: () => void;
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
  if (text !== undefined) {
    n.textContent = text;
  }
  return n;
}

export function beijingDay(at = Date.now()): string {
  return new Date(at + 8 * 3_600_000).toISOString().slice(0, 10);
}

export function beijingWeekdayIndex(at = Date.now()): number {
  const name = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    weekday: "short",
  }).format(new Date(at));
  const map: Record<string, number> = {
    Mon: 0,
    Tue: 1,
    Wed: 2,
    Thu: 3,
    Fri: 4,
    Sat: 5,
    Sun: 6,
  };
  return map[name] ?? 0;
}

export function pointRef(focus?: HandbookFocus | null): string {
  return focus?.payload?.k && Number.isInteger(focus.payload.i)
    ? `point:${focus.payload.k}.${focus.payload.i}`
    : "";
}

export function stripFocusTitlePrefix(title?: string): string {
  return String(title || "").replace(/^(?:学|继续上课|继续)\s*·\s*/, "");
}

export function formatRefToken(text: string, ref?: string | null): string {
  if (!ref || !String(text || "").trim()) {
    return text;
  }
  return `${String(text).trim()}\n\n[[${DESK_REF_PREFIX} ${ref}]]`;
}

export function monthLeadingPadCount(firstWeekday: number): number {
  return (firstWeekday + 6) % 7;
}

export function collectMonthDayTags(day: HandbookMonthDay): string[] {
  return [
    ...new Set(
      [
        ...day.exams,
        day.birthday ? "生日" : "",
        day.anniversary ? "纪念日" : "",
        day.term || "",
        ...day.festivals,
        day.off ? "休" : "",
        day.workday ? "班" : "",
      ].filter(Boolean),
    ),
  ];
}

export function fitHandbookLayout(host: HTMLElement | null): void {
  if (!host?.isConnected) {
    return;
  }
  const left = host.querySelector<HTMLElement>(".h-left");
  if (!left) {
    return;
  }
  const limit =
    host.clientHeight - (Number.parseFloat(getComputedStyle(host).paddingBottom) || 0) + 1;
  const over = () =>
    [...left.children].some((child) => {
      const n = child as HTMLElement;
      return n.offsetParent === host && n.offsetHeight > 0 && n.offsetTop + n.offsetHeight > limit;
    });
  for (let level = 0; level <= HANDBOOK_FIT_LEVELS; level++) {
    if (level > 0) {
      host.dataset.pkFit = String(level);
    } else {
      delete host.dataset.pkFit;
    }
    if (!over()) {
      return;
    }
  }
}

export function createHandbookController(deps: HandbookControllerDeps): HandbookController {
  const armed = new WeakMap<HTMLFormElement, string>();
  let fitTimer: ReturnType<typeof setTimeout> | undefined;
  let fitHost: HTMLElement | null = null;
  let resizeBound = false;

  const onResize = () => {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(() => {
      if (fitHost?.isConnected) {
        fitHandbookLayout(fitHost);
      }
    }, 120);
  };

  function ensureResizeListener(): void {
    if (resizeBound || typeof window === "undefined") {
      return;
    }
    resizeBound = true;
    window.addEventListener("resize", onResize);
  }

  async function mountDaily(host: HTMLElement, request: HandbookContext["request"]): Promise<void> {
    const bubble = host.querySelector<HTMLElement>(".bubble");
    if (!bubble) {
      return;
    }
    const paint = (result?: { line?: HandbookDailyLine }) => {
      const line = result?.line;
      if (!line?.text || !bubble.isConnected) {
        return;
      }
      bubble.textContent = line.text;
      if (line.source) {
        bubble.dataset.source = line.source;
      }
      bubble.append(
        createEl(
          "small",
          "pk-daily-by",
          line.source === "model" ? "碧琪今天写给你的" : "碧琪随手写的",
        ),
      );
    };
    try {
      const first = await request<{ line?: HandbookDailyLine }>(
        "pinkie.learning.desk.companion",
        {},
      );
      paint(first);
      if (first?.line?.pending) {
        paint(
          await request<{ line?: HandbookDailyLine }>(
            "pinkie.learning.desk.companion",
            { wait: true },
            40_000,
          ),
        );
      }
    } catch {
      // Optional daily companion line.
    }
  }

  function renderClippingCard(
    clip: HandbookClipping,
    {
      small = false,
      onSave = null,
    }: { small?: boolean; onSave?: ((clip: HandbookClipping) => Promise<unknown>) | null } = {},
  ): HTMLElement {
    const k = deps.kit;
    const card = createEl("article", `pk-clip${small ? " pk-clip--small" : ""}`);
    card.append(
      createEl("small", "pk-clip-src", [clip.source, clip.publishedAt].filter(Boolean).join(" · ")),
    );
    const title = createEl("a", "pk-clip-title", clip.title);
    title.href = clip.url;
    title.target = "_blank";
    title.rel = "noopener noreferrer";
    card.append(title);
    if (!small) {
      card.append(createEl("p", "pk-clip-sum", clip.summary || ""));
      if (clip.quote) {
        card.append(createEl("q", "pk-clip-quote", clip.quote));
      }
      if (clip.note) {
        card.append(k.note(clip.note, { by: "" }));
      }
      const row = createEl("div", "pk-clip-row");
      const open = createEl("a", "pk-link", "读原文 ↗");
      open.href = clip.url;
      open.target = "_blank";
      open.rel = "noopener noreferrer";
      row.append(open);
      if (onSave) {
        const save = k.button(
          "收进剪报本",
          async () => {
            save.disabled = true;
            try {
              await onSave(clip);
              save.replaceWith(k.stamp("已收", { size: "sm", animateIn: true }));
            } catch (error) {
              save.disabled = false;
              save.title = error instanceof Error ? error.message : String(error);
            }
          },
          { kind: "link" },
        );
        row.append(save);
      }
      card.append(row);
    }
    return card;
  }

  async function mountClippings(
    slot: HTMLElement,
    request: HandbookContext["request"],
  ): Promise<void> {
    try {
      let result = await request<{
        hidden?: boolean;
        status?: string;
        small?: boolean;
        clippings?: HandbookClipping[];
      }>("pinkie.learning.desk.clippings", {});
      if (result?.hidden) {
        return;
      }
      if (result?.status === "running") {
        result = await request("pinkie.learning.desk.clippings", { wait: true }, 270_000);
      }
      if (!slot.isConnected || result?.status !== "ok" || !result.clippings?.length) {
        return;
      }
      let saved = new Set<string>();
      try {
        const savedResp = await request<{ clips?: Array<{ url: string }> }>(
          "pinkie.learning.desk.clippings.saved",
          {},
        );
        saved = new Set((savedResp.clips || []).map((clip) => clip.url));
      } catch {
        // Ignore saved-set lookup failures.
      }
      const box = createEl("section", "pk-clips");
      box.setAttribute("aria-label", "剪报");
      box.append(createEl("h4", "pk-clips-h", "剪报"));
      result.clippings.slice(0, result.small ? 1 : 2).forEach((clip, i) => {
        box.append(
          renderClippingCard(clip, {
            small: Boolean(result.small) || i > 0,
            onSave: saved.has(clip.url)
              ? null
              : (value) => request("pinkie.learning.desk.clippings.save", { clip: value }),
          }),
        );
      });
      slot.replaceChildren(box);
      fitHandbookLayout(slot.closest<HTMLElement>(".view"));
    } catch {
      // Optional clippings block.
    }
  }

  async function mountTonight(
    slot: HTMLElement,
    request: HandbookContext["request"],
  ): Promise<void> {
    try {
      const [{ receipts = [] }, { memos = [] }] = await Promise.all([
        request<{ receipts?: HandbookReceipt[] }>("pinkie.learning.ref.receipts", { recent: true }),
        request<{ memos?: HandbookMemo[] }>("pinkie.learning.ref.memos", {}),
      ]);
      const today = beijingDay();
      const list = receipts
        .filter((r) => !r.undone && r.action === "collect" && beijingDay(r.at) === today)
        .slice(0, 4);
      if (!slot.isConnected || (!list.length && !memos.length)) {
        return;
      }
      const k = deps.kit;
      const box = createEl("section", "pk-tonight-list");
      box.setAttribute("aria-label", "今晚收的");
      box.append(createEl("h4", "", "今晚收的"));
      const ul = createEl("ul");
      for (const r of list) {
        const li = createEl("li");
        li.append(
          k.stamp(r.targetLabel?.replace("本", "") || "收", {
            size: "sm",
            tone: r.by === "biqi" ? "pink" : "ink",
          }),
          createEl("span", "", r.title || r.text || ""),
        );
        if (r.origin?.messageId) {
          li.append(
            k.button(
              "出处",
              () => {
                deps.revealOrigin?.(r.origin!);
              },
              { kind: "link" },
            ),
          );
        }
        ul.append(li);
      }
      if (memos.length) {
        const li = createEl("li");
        li.append(
          k.stamp("便签", { size: "sm", tone: "ink" }),
          createEl("span", "", `昨天留给今天：${memos.map((m) => m.text).join("；")}`),
        );
        ul.append(li);
      }
      box.append(ul);
      slot.replaceChildren(box);
      fitHandbookLayout(slot.closest<HTMLElement>(".view"));
    } catch {
      // Optional tonight list.
    }
  }

  function mountAskChip(host: HTMLElement, data: HandbookTodayData): void {
    const ask = host.querySelector<HTMLFormElement>("form.ask");
    const ref = pointRef(data.focus);
    if (!ask || !ref) {
      return;
    }
    const title = stripFocusTitlePrefix(data.focus?.title);
    const chip = deps.kit.refChip(
      { kind: "point", title },
      {
        onOpen: () => {
          const on = !armed.get(ask);
          armed.set(ask, on ? ref : "");
          chip.setAttribute("aria-pressed", String(on));
          ask.querySelector<HTMLInputElement>("input")?.focus();
        },
      },
    );
    chip.classList.add("pk-ask-ref");
    chip.setAttribute("aria-pressed", "false");
    chip.title = "按下：这条消息带上这个考点的真实记录";
    const row = createEl("div", "pk-ask-refs");
    row.append(createEl("small", "", "问碧琪时带上"), chip);
    ask.before(row);
  }

  function withRefs(text: string, form?: HTMLFormElement | null): string {
    const ref = form ? armed.get(form) : "";
    if (!ref || !String(text || "").trim()) {
      return text;
    }
    if (form) {
      armed.set(form, "");
      form.parentElement?.querySelector(".pk-ask-ref")?.setAttribute("aria-pressed", "false");
    }
    return formatRefToken(text, ref);
  }

  function decorateDrill(host: HTMLElement, data: HandbookTodayData, ctx: HandbookContext): void {
    const reward = deps.reward;
    if (!reward || !host.isConnected) {
      return;
    }
    const drill = data.drill || {};
    const streak = host.querySelector<HTMLElement>(".pk-streak");
    if (streak) {
      streak.replaceChildren();
      const row = createEl("div", "pk-today-reward");
      const seal = createEl("div");
      const jar = createEl("div");
      row.append(seal, jar);
      streak.append(row);
      const week = Array.isArray(drill.streak?.week)
        ? drill.streak.week
        : Array<boolean>(7).fill(false);
      const days = drill.streak?.current || data.streak?.current || 0;
      const leave: number[] = [];
      if (drill.streak?.leaveUsedYesterday || drill.leaveUsedYesterday) {
        leave.push((beijingWeekdayIndex() + 6) % 7);
      }
      const caption =
        drill.streak?.leaveUsedYesterday || drill.leaveUsedYesterday
          ? "昨天碧琪帮你请了假，连续还在"
          : days
            ? `连续 ${days} 天`
            : "";
      reward.stampStreak(seal, {
        days,
        week,
        weekKind: drill.streak?.weekKind,
        leave,
        caption,
      });
      reward.starJar(jar, {
        today: drill.jar?.today || 0,
        goal: drill.jar?.goal || 30,
      });
    }

    const left = host.querySelector<HTMLElement>(".h-left");
    if (left && !left.querySelector(".pk-drill-go")) {
      const go = deps.kit.button(
        "背一组",
        () =>
          deps.startDrill?.({
            source: "mixed",
            scope: { kind: "due" },
            returnTo: "today",
            task: "mixed",
          }),
        { kind: "go", withStar: true },
      );
      go.classList.add("pk-drill-go");
      go.setAttribute("aria-label", "背一组");
      const quiet = left.querySelector(".quiet");
      if (quiet) {
        quiet.before(go);
      } else {
        left.append(go);
      }
    }

    host.querySelectorAll<HTMLElement>(".q-row").forEach((row) => {
      const label = row.querySelector(".stroke")?.textContent || "";
      if (label !== "背单词" && label !== "笔记回顾") {
        return;
      }
      const clone = row.cloneNode(true) as HTMLElement;
      row.replaceWith(clone);
      clone.addEventListener("click", (event) => {
        event.preventDefault();
        const source = label === "背单词" ? "vocab" : "notes";
        deps.startDrill?.({
          source,
          scope: { kind: "due" },
          returnTo: "today",
          task: source,
        });
      });
    });

    const localState = ctx.local();
    const finished = localState.drillJustFinished as { task?: string; stars?: number } | undefined;
    if (!finished) {
      return;
    }
    localState.drillJustFinished = null;
    const row = [...host.querySelectorAll<HTMLElement>(".q-row")].find(
      (item) =>
        (finished.task === "vocab" && item.textContent?.includes("背单词")) ||
        (finished.task === "notes" && item.textContent?.includes("笔记回顾")),
    );
    const mark = row?.querySelector(".stroke");
    if (mark) {
      mark.classList.add("pk-hl");
      if (!ctx.motion?.reduced) {
        mark.classList.add("pk-anim");
      }
    }
    const from = row || host.querySelector<HTMLElement>(".pk-drill-go");
    const to = host.querySelector<HTMLElement>(".pk-jar-svg");
    if (from && to) {
      void reward.starsFly(from, to, Math.min(12, Math.max(1, (finished.stars || 0) | 0)));
    }
  }

  /**
   * Native today rebuild (#805): builds the handbook today structure from scratch
   * (.h-left, .bubble, .pk-streak, .q-row, .quiet, form.ask) and then runs mountToday on it.
   * Does not decorate or depend on any legacy today DOM.
   */
  function buildToday(host: HTMLElement, data: HandbookTodayData, ctx: HandbookContext): void {
    if (!host?.isConnected) {
      return;
    }
    host.replaceChildren();
    const k = deps.kit;
    const left = createEl("div", "h-left");
    const dateRow = createEl("div", "desk-date-row");
    dateRow.append(createEl("span", "date", beijingDay()));
    const focusTitle = stripFocusTitlePrefix(data.focus?.title) || "今日练习";
    const greet = createEl("h2", "greet", focusTitle);
    const bubble = createEl("div", "bubble");
    const streak = createEl("div", "pk-streak");
    const quiet = createEl("div", "quiet");
    const rows: Array<[string, string, () => void]> = [
      [
        "背单词",
        "到期词汇",
        () =>
          deps.startDrill?.({
            source: "vocab",
            scope: { kind: "due" },
            returnTo: "today",
            task: "vocab",
          }),
      ],
      [
        "笔记回顾",
        "到期笔记",
        () =>
          deps.startDrill?.({
            source: "notes",
            scope: { kind: "due" },
            returnTo: "today",
            task: "notes",
          }),
      ],
    ];
    for (const [label, hint, run] of rows) {
      const row = createEl("div", "q-row");
      row.setAttribute("role", "button");
      row.tabIndex = 0;
      const stroke = createEl("span", "stroke", label);
      row.append(stroke, createEl("em", "", hint), createEl("i", "", "→"));
      row.addEventListener("click", run);
      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          run();
        }
      });
      quiet.append(row);
    }
    const ask = createEl("form", "ask");
    const input = createEl("input");
    input.type = "text";
    input.placeholder = "问碧琪…";
    input.autocomplete = "off";
    const send = createEl("button", "send");
    send.type = "submit";
    send.setAttribute("aria-label", "发送");
    send.textContent = "↵";
    ask.append(input, send);
    ask.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = withRefs(input.value, ask);
      if (!text.trim()) {
        return;
      }
      input.value = "";
      ctx.desk?.ask?.(text);
    });
    const start = k.button("开始练习", () => ctx.desk?.startSet?.({}), { kind: "go" });
    left.append(dateRow, greet, bubble, streak, start, quiet, ask);
    host.append(left);
    mountToday(host, data, ctx);
  }

  function mountToday(host: HTMLElement, data: HandbookTodayData, ctx: HandbookContext): void {
    if (!host?.isConnected) {
      return;
    }
    ensureResizeListener();
    const request: HandbookContext["request"] = (method, params, timeout) =>
      ctx.request(method, params ?? {}, timeout);
    const left = host.querySelector<HTMLElement>(".h-left");
    const row = host.querySelector<HTMLElement>(".desk-date-row");
    const hero = data.almanac?.protagonist;
    host.classList.add("pk-ink");
    if (hero?.tape) {
      host.dataset.tape = hero.tape;
    }
    if (row && !row.querySelector(".pk-month-link")) {
      const link = deps.kit.button("本月 →", () => ctx.go("month"), { kind: "link" });
      link.classList.add("pk-month-link");
      row.append(
        link,
        deps.kit.button("剪报本", () => ctx.go("clippings"), { kind: "link" }),
      );
    }
    const ask = left?.querySelector("form.ask");
    if (left && ask) {
      const slots = ["pk-slot-tonight", "pk-slot-clips"].map((cls) => createEl("div", cls));
      for (const slot of slots) {
        left.insertBefore(slot, ask);
      }
      void mountTonight(slots[0], request);
      void mountClippings(slots[1], request);
    }
    mountAskChip(host, data);
    fitHost = host;
    fitHandbookLayout(host);
    void mountDaily(host, request);
    decorateDrill(host, data, ctx);
  }

  function mountMonth(host: HTMLElement, ctx: HandbookContext): void {
    const k = deps.kit;
    host.classList.add("pk-ink", "pk-month");
    let month = "";
    const render = async (): Promise<void> => {
      host.setAttribute("aria-busy", "true");
      let data: HandbookMonthData;
      try {
        data = await ctx.request<HandbookMonthData>(
          "pinkie.learning.desk.month",
          month ? { month } : {},
        );
      } catch (error) {
        if (host.isConnected) {
          host.replaceChildren(
            createEl("p", "desk-loading", error instanceof Error ? error.message : String(error)),
            k.button("重试", render, { kind: "link" }),
          );
        }
        return;
      }
      if (!host.isConnected) {
        return;
      }
      month = data.month;
      host.replaceChildren();
      host.setAttribute("aria-busy", "false");
      const [y, m] = data.month.split("-").map(Number);
      const head = createEl("header", "pk-month-head");
      const titles = createEl("div");
      titles.append(
        createEl("div", "pk-kicker", `看板 · 本月 · 学了 ${data.studiedDays} 天`),
        createEl("h2", "pk-title", `${y} 年 ${m} 月`),
      );
      const nav = createEl("div", "pk-month-nav");
      nav.append(
        k.button(
          "← 上个月",
          () => {
            month = data.prev;
            void render();
          },
          { kind: "link" },
        ),
        ...(data.month !== data.today.slice(0, 7)
          ? [
              k.button(
                "回到这个月",
                () => {
                  month = "";
                  void render();
                },
                { kind: "link" },
              ),
            ]
          : []),
        k.button(
          "下个月 →",
          () => {
            month = data.next;
            void render();
          },
          { kind: "link" },
        ),
        k.button("回今日", () => ctx.go("today"), { kind: "ink", size: "sm" }),
      );
      head.append(titles, nav);

      const grid = createEl("div", "pk-cal");
      grid.setAttribute("role", "grid");
      grid.setAttribute("aria-label", `${y} 年 ${m} 月月历`);
      for (const w of HANDBOOK_WEEK_LABELS) {
        grid.append(createEl("div", "pk-cal-wd", w));
      }
      if (data.days.length) {
        for (let i = 0; i < monthLeadingPadCount(data.days[0].weekday); i++) {
          grid.append(createEl("div", "pk-cal-pad"));
        }
      }
      for (const day of data.days) {
        const cell = createEl("div", "pk-cal-day");
        cell.setAttribute("role", "gridcell");
        if (day.today) {
          cell.dataset.today = "";
        }
        if (day.future) {
          cell.dataset.future = "";
        }
        if (day.off) {
          cell.dataset.off = "";
        }
        if (day.weekday === 0 || day.weekday === 6) {
          cell.dataset.weekend = "";
        }
        const num = createEl("b", "pk-cal-n", String(day.day));
        if (day.exams.length) {
          num.dataset.exam = "";
        }
        const top = createEl("div", "pk-cal-top");
        top.append(num, createEl("small", "pk-cal-lunar", day.lunar || ""));
        cell.append(top);
        const tags = collectMonthDayTags(day);
        if (tags.length) {
          cell.append(createEl("small", "pk-cal-tag", tags.slice(0, 2).join(" · ")));
        }
        if (day.studied) {
          const mark = createEl("div", "pk-cal-mark");
          const starsCount = Math.max(0, day.stars || 0);
          mark.append(
            k.stars(Array<string>(starsCount).fill("full"), {
              label: `学过，${starsCount} 颗星`,
            }),
          );
          if (day.minutes) {
            mark.append(createEl("small", "", `${day.minutes} 分`));
          }
          cell.append(mark);
        }
        if (day.milestone) {
          cell.dataset.milestone = "";
          cell.append(createEl("small", "pk-cal-milestone", day.milestone));
        }
        const label = [
          `${m} 月 ${day.day} 日`,
          day.lunar || "",
          ...tags,
          day.studied ? `学过 ${day.answered || 0} 题` : "",
          day.milestone || "",
        ]
          .filter(Boolean)
          .join("，");
        cell.setAttribute("aria-label", label);
        cell.title = label;
        grid.append(cell);
      }
      const legend = createEl("div", "pk-cal-legend");
      legend.append(
        createEl("span", "", "星星越多，那天学得越扎实"),
        createEl("span", "pk-cal-key-exam", "圈出来的是考试日"),
        createEl("span", "", "铅笔小字是农历、节气、节日"),
      );
      host.append(head, grid, legend);
    };
    void render();
  }

  function mountClippingsView(host: HTMLElement, ctx: HandbookContext): { unmount: () => void } {
    host.classList.add("pk-clippings");
    let alive = true;
    const load = async () => {
      host.replaceChildren(createEl("p", "", "正在翻剪报本…"));
      try {
        const { clips = [] } = await ctx.request<{ clips?: HandbookClipping[] }>(
          "pinkie.learning.desk.clippings.saved",
        );
        if (!alive || !host.isConnected) {
          return;
        }
        const header = createEl("header", "pk-month-head");
        header.append(
          createEl("h2", "pk-title", "剪报本"),
          deps.kit.button("回今日", () => ctx.go("today"), { kind: "link" }),
        );
        host.replaceChildren(header);
        if (!clips.length) {
          host.append(createEl("p", "pk-note", "喜欢的报道收进来以后，会一直留在这里。"));
        }
        for (const clip of clips) {
          const article = renderClippingCard(clip);
          const remove = deps.kit.button(
            "取消收藏",
            async () => {
              await ctx.request("pinkie.learning.desk.clippings.unsave", { url: clip.url });
              await load();
            },
            { kind: "link" },
          );
          article.append(remove);
          host.append(article);
        }
      } catch (error) {
        if (alive) {
          host.replaceChildren(
            createEl("p", "", error instanceof Error ? error.message : String(error)),
            deps.kit.button("重试", load, { kind: "link" }),
          );
        }
      }
    };
    void load();
    return {
      unmount() {
        alive = false;
      },
    };
  }

  function mountEntryView(host: HTMLElement, ctx: HandbookContext): { unmount: () => void } {
    let alive = true;
    const ref = String(ctx.local().entryRef || "");
    host.classList.add("pk-entry");
    host.append(createEl("p", "", "正在翻到这条记录…"));
    void ctx
      .request<{ cards?: HandbookEntryCard[] }>("pinkie.learning.ref.resolve", {
        refs: [ref],
        details: true,
      })
      .then((result) => {
        if (!alive || !host.isConnected) {
          return;
        }
        const card = result.cards?.[0];
        if (!card?.ok) {
          throw new Error(card?.error || "这条记录已经不在了");
        }
        const heading = createEl("header", "pk-month-head");
        heading.append(
          createEl("h2", "pk-title", card.title),
          deps.kit.button("回今日", () => ctx.go("today"), { kind: "link" }),
        );
        const body = createEl("div", "pk-entry-body", card.detail || card.subtitle || "");
        const actions = createEl("footer", "pk-entry-actions");
        actions.append(deps.kit.button("问碧琪", () => ctx.desk?.askRef?.(ref, card.title)));
        if (card.origin) {
          actions.append(
            deps.kit.button("回到出处", () => deps.revealOrigin?.(card.origin!), { kind: "link" }),
          );
        }
        if (card.kind === "point") {
          const id = ref.slice(6);
          const cut = id.lastIndexOf(".");
          actions.append(
            deps.kit.button("学这一点", () =>
              deps.openLessonPoint?.(
                { k: id.slice(0, cut), i: Number(id.slice(cut + 1)) },
                ctx.pane,
              ),
            ),
          );
        }
        if (card.kind === "attempt" || card.kind === "wrong") {
          actions.append(
            deps.kit.button("独立重做", () =>
              deps.retryWrongAttempt?.(ref.slice(ref.indexOf(":") + 1)),
            ),
          );
        }
        if (card.kind === "set") {
          actions.append(
            deps.kit.button("再练一组", () => ctx.desk?.startSet?.({ chapter: card.chapter })),
          );
        }
        if (card.kind === "lesson" && card.point) {
          const p = card.point;
          actions.append(
            deps.kit.button("回到课程", () =>
              deps.openLessonPoint?.({ k: p.k || p.chapter, i: p.i ?? p.index ?? 0 }, ctx.pane),
            ),
          );
        }
        if (card.kind === "page" && card.bookId) {
          actions.append(
            deps.kit.button("打开这一页", () =>
              deps.openLibraryPage?.(card.bookId!, Number(card.location) || 1),
            ),
          );
        }
        if (card.kind === "mat") {
          actions.append(deps.kit.button("查找这份讲义", () => deps.openMaterials?.(ctx.pane)));
        }
        host.replaceChildren(
          heading,
          createEl("p", "pk-note", card.status || card.subtitle || ""),
          body,
          actions,
        );
      })
      .catch((error) => {
        if (alive) {
          host.replaceChildren(
            createEl("p", "", error instanceof Error ? error.message : String(error)),
          );
        }
      });
    return {
      unmount() {
        alive = false;
      },
    };
  }

  function dispose(): void {
    clearTimeout(fitTimer);
    fitTimer = undefined;
    fitHost = null;
    if (resizeBound && typeof window !== "undefined") {
      window.removeEventListener("resize", onResize);
      resizeBound = false;
    }
  }

  return {
    mountToday,
    buildToday,
    withRefs,
    mountMonth,
    mountClippingsView,
    mountEntryView,
    renderClippingCard,
    dispose,
  };
}
