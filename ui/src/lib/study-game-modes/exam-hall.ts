/**
 * K6 game-exam-hall: timed exam taking overlay (`openHall` with per-part
 * navigation, answer sheet card, Task 4 two-column term matching, interactive
 * writing form, sleep-safe countdown timer, pause/leave/time-up/submit modals,
 * and serialized local + RPC draft persistence).
 *
 * Ported 1:1 from super-pinkie `ui/injections/laolao-game-exam-hall.js`.
 * Zero `innerHTML`, zero new globals.
 */

const SVG_NS = "http://www.w3.org/2000/svg";

export interface ExamHallTermEntry {
  letter: string;
  text: string;
}

export interface ExamHallItem {
  id: string;
  part: string;
  kind: string;
  no?: number;
  points: number;
  prompt?: string;
  base?: string;
  material?: string;
  options?: string[];
  tts?: unknown;
}

interface IndexedHallItem extends ExamHallItem {
  sec: string;
  si: number;
  no: number;
}

export interface ExamHallTermSlot<T extends ExamHallItem = ExamHallItem> {
  it: T;
  idx: number;
  no: number | string | undefined;
}

export interface ExamHallTermRow<T extends ExamHallItem = ExamHallItem> {
  no: number | string | undefined;
  slots: Array<ExamHallTermSlot<T>>;
}

export interface ExamHallWritingFormOptions {
  interactive?: boolean;
  readOnly?: boolean;
  value?: string;
  onChange?: (val: string) => void;
}

export interface ExamHallWritingFormHandle {
  node: HTMLElement;
  hasForm: boolean;
}

export interface ExamHallPartMeta {
  id: string;
  note?: string;
}

export interface ExamHallSection {
  id: string;
  title: string;
  timeMin?: number;
  instructions?: string;
  parts?: ExamHallPartMeta[];
  items: ExamHallItem[];
}

export interface ExamHallPaper {
  kind?: string;
  sections: ExamHallSection[];
}

export interface ExamHallMetaSnapshot {
  answers?: Record<string, string | number>;
  flags?: string[];
  crossed?: Record<string, string[]>;
  audioTime?: number;
  cur?: number;
  remainingMs?: number;
  overtime?: boolean;
  paused?: boolean;
  at?: number;
}

export interface ExamHallStartPayload {
  attemptId: string;
  title?: string;
  resumed?: boolean;
  paper: ExamHallPaper;
  answers?: Record<string, string | number>;
  meta?: ExamHallMetaSnapshot | null;
  savedAt?: number;
  durationMs?: number;
  remainingMs?: number;
  endsAt?: number;
  overtime?: boolean;
  audio?: { url?: string } | null;
}

export interface ExamHallOpenArgs {
  start: ExamHallStartPayload;
  onDone?: (attemptId: string, timeUp: boolean) => void;
  onLeave?: () => void;
}

export interface ExamHallHandle {
  close: (opts?: { silent?: boolean }) => void;
  escape: () => void;
}

export interface ExamHallGameBridge {
  call: (method: string, params: Record<string, unknown>, timeout?: number) => Promise<unknown>;
}

export interface ExamHallDeskBridge {
  motion?: { reduced?: boolean };
}

export interface ExamHallTtsBridge {
  cancelled?: boolean;
  stop: () => void;
  play: (spec: unknown, onRep: (rep: number) => void) => Promise<boolean>;
}

export interface ExamHallStoreBridge {
  get: (key: string) => ExamHallMetaSnapshot | null;
  set: (key: string, value: unknown) => void;
  del: (key: string) => void;
}

export interface ExamHallDeps {
  doc?: Document;
  win?: Window;
  now?: () => number;
  G: () => ExamHallGameBridge;
  desk: () => ExamHallDeskBridge | null | undefined;
  root: () => HTMLElement | null | undefined;
  el: <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ) => HTMLElementTagNameMap[K];
  btn: (label: string, cls?: string, onClick?: (event: MouseEvent) => void) => HTMLButtonElement;
  PART_ZH: Record<string, string>;
  ROMAN: readonly string[];
  LETTERS: string | readonly string[];
  fmtScore: (n: number) => string;
  latin: <T extends HTMLElement>(node: T, text: string) => T;
  parseTermList: (material: unknown) => ExamHallTermEntry[];
  parseTermExamples: (material: unknown) => ExamHallTermEntry[];
  groupTermRows: <T extends ExamHallItem>(
    list: readonly T[],
    noOf?: Map<string, number | string> | null,
  ) => Array<ExamHallTermRow<T>>;
  createWritingForm: (
    raw: unknown,
    options?: ExamHallWritingFormOptions,
  ) => ExamHallWritingFormHandle;
  makeRecordBar: (audio: HTMLAudioElement) => HTMLElement;
  tts: ExamHallTtsBridge;
  store: ExamHallStoreBridge;
  mmss: (ms: number) => string;
  clock: (timestamp: number) => string;
  startTimers: (callbacks: { autoSave: () => void; tick: () => void }) => () => void;
  createAudio?: (url: string) => HTMLAudioElement;
}

export type ExamHallOpenFn = (args: ExamHallOpenArgs) => ExamHallHandle | undefined;

function partLabelOf(partId: string): string {
  if (/^(section|task)\b/i.test(partId)) {
    return partId.replace(/^(\w)/, (c) => c.toUpperCase());
  }
  if (/^T\d/.test(partId)) {
    return `Task ${partId.slice(1)}`;
  }
  return `Section ${partId}`;
}

function createPlaySvg(doc: Document): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M7 5v14l12-7z");
  path.setAttribute("fill", "currentColor");
  svg.append(path);
  return svg;
}

function createFlagSvg(doc: Document, size: number): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M3.5 14V2.5h8l-1.6 3 1.6 3h-8");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.3");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

function scrollSmooth(
  node: Element,
  reduced: boolean | undefined,
  block: ScrollLogicalPosition,
): void {
  if (typeof node.scrollIntoView === "function") {
    node.scrollIntoView({ block, behavior: reduced ? "auto" : "smooth" });
  }
}

export function createExamHall(deps: ExamHallDeps): ExamHallOpenFn {
  const doc = deps.doc ?? document;
  const win = deps.win ?? window;
  const getNow = deps.now ?? (() => Date.now());
  const {
    G,
    desk,
    root,
    el,
    btn,
    PART_ZH,
    ROMAN,
    LETTERS,
    fmtScore,
    latin,
    parseTermList,
    parseTermExamples,
    groupTermRows,
    createWritingForm,
    makeRecordBar,
    tts,
    store,
    mmss,
    clock,
    startTimers,
  } = deps;
  const makeAudio = deps.createAudio ?? ((url: string) => new Audio(url));

  function openHall({ start, onDone, onLeave }: ExamHallOpenArgs): ExamHallHandle | undefined {
    const container = root();
    if (!container) {
      return undefined;
    }
    const r = container;
    const paper = start.paper;
    const attemptId = start.attemptId;
    const draftKey = `pinkie.exam.draft.${attemptId}`;
    const localDraft = store.get(draftKey) || null;
    const serverMeta: ExamHallMetaSnapshot =
      start.meta && typeof start.meta === "object" ? start.meta : {};

    // Server replace saves the entire answer map; never merge snapshots field-by-field.
    const useLocalAnswers = Boolean(
      localDraft?.answers && (localDraft.at || 0) > (start.savedAt || 0),
    );
    const answers: Record<string, string | number> = {
      ...(useLocalAnswers ? localDraft?.answers : start.answers),
    };
    const metaSnapshot: ExamHallMetaSnapshot =
      useLocalAnswers && localDraft ? localDraft : serverMeta;
    const flags = new Set<string>(metaSnapshot.flags || []);
    const crossedByPart = new Map<string, Set<string>>();
    const initCrossed = metaSnapshot.crossed || {};
    for (const [k, arr] of Object.entries(initCrossed)) {
      if (Array.isArray(arr) && arr.length > 0) {
        crossedByPart.set(k, new Set(arr));
      }
    }
    let audioTime = Math.max(0, Number(metaSnapshot.audioTime) || 0);
    const savedCur =
      typeof metaSnapshot.cur === "number" && Number.isInteger(metaSnapshot.cur)
        ? metaSnapshot.cur
        : null;
    const durationMs =
      typeof start.durationMs === "number" &&
      Number.isFinite(start.durationMs) &&
      start.durationMs > 0
        ? start.durationMs
        : 120 * 60_000;
    const serverRemainingMs =
      typeof start.remainingMs === "number" && Number.isFinite(start.remainingMs)
        ? Math.max(0, start.remainingMs)
        : Math.max(0, (start.endsAt || 0) - getNow());
    const useLocalTimer = Boolean(
      localDraft &&
      typeof localDraft.remainingMs === "number" &&
      Number.isFinite(localDraft.remainingMs) &&
      (localDraft.at || 0) > (start.savedAt || 0),
    );
    let remainingMs =
      useLocalTimer && localDraft?.remainingMs !== undefined
        ? Math.max(0, Math.min(localDraft.remainingMs, Math.max(durationMs, 4 * 3_600_000)))
        : serverRemainingMs;
    let overtime = Boolean(start.overtime || (useLocalTimer && localDraft?.overtime));
    let paused = false;
    let timeUpPrompted = false;
    let leavingNow = false;
    let submitting = false;
    let pauseModal: HTMLDivElement | null = null;
    let lastTickAt = getNow();
    let dirty = useLocalAnswers;
    let savedAt = start.savedAt || 0;
    let closed = false;
    let pendingSave: Promise<boolean> | null = null;

    const items: IndexedHallItem[] = [];
    paper.sections.forEach((sec, si) => {
      sec.items.forEach((it) => {
        items.push({ ...it, sec: sec.id, si, no: it.no || items.length + 1 });
      });
    });
    const noOf = new Map<string, number>(items.map((it) => [it.id, it.no]));
    const realPaper = paper.kind === "real" || paper.kind === "mock";
    const audio = realPaper && start.audio?.url ? makeAudio(start.audio.url) : null;
    let cur = 0;

    const crossedObj = (): Record<string, string[]> => {
      const out: Record<string, string[]> = {};
      for (const [k, set] of crossedByPart) {
        if (set.size > 0) {
          out[k] = [...set];
        }
      }
      return out;
    };

    const saveLocalDraft = (extra: { paused?: boolean } = {}): void => {
      if (audio && Number.isFinite(audio.currentTime) && audio.currentTime > 0) {
        audioTime = Math.round(audio.currentTime * 10) / 10;
      }
      store.set(draftKey, {
        answers,
        flags: [...flags],
        cur,
        crossed: crossedObj(),
        audioTime,
        remainingMs: Math.round(remainingMs),
        overtime,
        paused: typeof extra.paused === "boolean" ? extra.paused : paused,
        at: getNow(),
      });
    };

    if (audio) {
      audio.preload = "metadata";
      let restoredAudio = false;
      audio.addEventListener("loadedmetadata", () => {
        if (
          !restoredAudio &&
          audioTime > 1 &&
          Number.isFinite(audio.duration) &&
          audioTime < audio.duration - 1
        ) {
          restoredAudio = true;
          try {
            audio.currentTime = audioTime;
          } catch {
            // Ignore seek failure before media is ready.
          }
        }
      });
      let lastAudioTick = 0;
      audio.addEventListener("timeupdate", () => {
        const nowMs = getNow();
        if (nowMs - lastAudioTick >= 3000) {
          lastAudioTick = nowMs;
          audioTime = Math.round(audio.currentTime * 10) / 10;
          dirty = true;
          saveLocalDraft();
        }
      });
      audio.addEventListener("pause", () => {
        audioTime = Math.round((audio.currentTime || 0) * 10) / 10;
        dirty = true;
        saveLocalDraft();
      });
    }

    r.dataset.exam = "on";
    tts.stop();
    const hall = el("section", "pke-hall");
    hall.setAttribute("role", "dialog");
    hall.setAttribute("aria-label", "考场");

    const top = el("header", "pke-top");
    const id = el("div", "pke-top__id");
    let paperKindTag = "";
    if (realPaper) {
      paperKindTag = paper.kind === "mock" ? "MOCK · " : "PAST PAPER · ";
    }
    id.append(
      el(
        "small",
        "pkb-kicker",
        `PRETCO-B · ${paperKindTag}${start.resumed ? "RESUMED" : "IN SESSION"}`,
      ),
      el("b", "", start.title || "英语 B 级 · 仿真卷"),
    );
    const tabs = el("nav", "pke-tabs");
    tabs.setAttribute("aria-label", "部分");
    const timer = el("div", "pke-timer");
    const tKicker = el("small", "pkb-kicker", "REMAINING");
    const tVal = el("b", "pkg-num", "--:--");
    timer.append(tKicker, tVal);
    const save = el(
      "div",
      "pke-save",
      start.resumed ? "已恢复上次进度与剩余时间" : "自动保存 · 每 15 秒",
    );
    const pauseBtn = btn("暂停", "pkb-link pke-pause-btn", () =>
      paused ? resumeExam() : pauseExam(),
    );
    const leave = btn("暂离", "pkb-link", () => askLeave());
    const submit = btn("交卷", "pkg-btn pke-submit", () => askSubmit());
    top.append(id, tabs, timer, save, pauseBtn, leave, submit);

    const body = el("div", "pke-body");
    const sheet = el("main", "pke-paper");
    const side = el("aside", "pke-card");
    body.append(sheet, side);
    hall.append(top, body);
    r.append(hall);

    const tabBtns = paper.sections.map((sec, i) => {
      const b = btn("", "pke-tab", () => show(i));
      b.append(
        el("small", "", `PART ${ROMAN[i] ?? i + 1}`),
        el("b", "", PART_ZH[sec.id] || sec.title),
        el("em", "pkg-num", ""),
      );
      tabs.append(b);
      return b;
    });

    const cardHead = el("div", "pke-card__head");
    cardHead.append(el("small", "pkb-kicker", "ANSWER SHEET"), el("b", "", "答题卡"));
    const cardStat = el("div", "pke-card__stat");
    const grid = el("div", "pke-grid");
    const cells = items.map((it) => {
      const c = btn(String(it.no), "pke-cell pkg-num", () => {
        show(it.si);
        const schedule =
          typeof requestAnimationFrame === "function"
            ? requestAnimationFrame
            : (cb: () => void) => cb();
        schedule(() => {
          const target = sheet.querySelector(`[data-item="${it.id}"]`);
          if (target) {
            if (typeof target.scrollIntoView === "function") {
              target.scrollIntoView({ block: "center" });
            }
            target.dispatchEvent(new CustomEvent("pke:focus-slot"));
          }
        });
      });
      c.dataset.item = it.id;
      grid.append(c);
      return c;
    });

    const legend = el("div", "pke-card__legend");
    for (const [cls, text] of [
      ["is-done", "已答"],
      ["is-flag", "待检查"],
      ["", "未答"],
    ] as const) {
      const sp = el("span");
      sp.append(el("i", cls), doc.createTextNode(text));
      legend.append(sp);
    }
    side.append(cardHead, cardStat, grid, legend);

    const answered = (it: ExamHallItem): boolean =>
      answers[it.id] !== null && answers[it.id] !== undefined && answers[it.id] !== "";

    function refreshCard(): void {
      for (const [i, it] of items.entries()) {
        const cell = cells[i];
        if (!cell) {
          continue;
        }
        cell.classList.toggle("is-done", answered(it));
        cell.classList.toggle("is-flag", flags.has(it.id));
        cell.classList.toggle("is-here", it.si === cur);
      }
      paper.sections.forEach((sec, i) => {
        const n = sec.items.filter(answered).length;
        const em = tabBtns[i]?.querySelector("em");
        if (em) {
          em.textContent = sec.items.length > 0 ? `${n}/${sec.items.length}` : "—";
        }
        tabBtns[i]?.setAttribute("aria-selected", String(i === cur));
      });
      const n = items.filter(answered).length;
      cardStat.textContent = `已答 ${n} / ${items.length}　待检查 ${flags.size}`;
    }

    function setAnswer(it: ExamHallItem, value: string | number | null | undefined): void {
      if (value === "" || value === null || value === undefined) {
        delete answers[it.id];
      } else {
        answers[it.id] = value;
      }
      dirty = true;
      saveLocalDraft();
      refreshCard();
    }

    function listenBar(spec: unknown, label: string): HTMLDivElement {
      const bar = el("div", "pke-listen");
      let plays = 0;
      const b = btn("", "pke-play");
      b.setAttribute("aria-label", `播放${label}`);
      b.append(createPlaySvg(doc));
      const t = el("span", "", `${label} · 点播放`);
      b.addEventListener("click", async () => {
        if (bar.dataset.on) {
          tts.cancelled = true;
          tts.stop();
          delete bar.dataset.on;
          t.textContent = `${label} · 已播 ${plays} 次`;
          return;
        }
        sheet.querySelectorAll<HTMLElement>(".pke-listen[data-on]").forEach((x) => {
          delete x.dataset.on;
        });
        bar.dataset.on = "1";
        plays++;
        const ok = await tts.play(spec, (rep) => {
          t.textContent = `${label} · 第 ${rep + 1} 遍`;
        });
        delete bar.dataset.on;
        t.textContent = ok ? `${label} · 已播 ${plays} 次` : "这台电脑没有英文朗读声音";
      });
      bar.append(b, t);
      return bar;
    }

    function termMatchHallView(
      partItems: ExamHallItem[],
      material: string | undefined,
    ): HTMLDivElement {
      const terms = parseTermList(material);
      const termMap = new Map(terms.map((x) => [x.letter, x.text]));
      const examples = parseTermExamples(material).filter((x) => termMap.has(x.letter));
      const exMap = new Map(examples.map((x) => [x.letter, x.text]));
      const validLetters = new Set(terms.map((x) => x.letter));
      const rows = groupTermRows(partItems, noOf);
      const stepV = rows.some((row) => row.slots.length > 1) ? 2 : 1;
      const crossKey = partItems[0]?.id || "t4";
      const crossed = crossedByPart.get(crossKey) ?? new Set<string>();
      crossedByPart.set(crossKey, crossed);

      let activeIdx = partItems.findIndex((it) => !answered(it));
      if (activeIdx < 0) {
        activeIdx = 0;
      }

      const board = el("div", "pke-tm");
      const bank = el("div", "pke-tm-bank");
      const bankHead = el("div", "pke-tm-bank__head");
      const rangeText =
        terms.length > 0 ? `${terms[0].letter}–${terms[terms.length - 1].letter}` : "";
      const bankTitle = el("b", "", "英文术语表");
      if (rangeText) {
        bankTitle.append(el("span", "pke-tm-range pkg-num", rangeText));
      }
      const bankStat = el("span", "pke-tm-stat");
      bankHead.append(bankTitle, bankStat);
      const bankList = el("div", "pke-tm-bank__list");
      bank.append(bankHead, bankList);

      const right = el("div", "pke-tm-right");
      const tip = el(
        "p",
        "pke-tm-tip",
        "试卷原版排布：点任意括号后点左侧英文或直接按字母键填入，可先易后难；已选字母自动灰显排除（右键英文可划掉干扰项）。",
      );
      const table = el("div", "pke-tm-sheet");
      const foot = el("div", "pke-tm-foot");
      const footStat = el("span", "pke-tm-foot__stat");
      const ptsInfo = partItems[0]?.points
        ? el(
            "small",
            "pke-pts pkg-num",
            `每空 ${fmtScore(partItems[0].points)} 分 · 共 ${fmtScore(
              partItems.reduce((n, x) => n + x.points, 0),
            )} 分`,
          )
        : null;
      const clearAll = btn("清空本大题", "pkb-link pke-tm-clearall", () => {
        for (const it of partItems) {
          setAnswer(it, null);
        }
        activeIdx = 0;
        paint();
      });
      foot.append(footStat);
      if (ptsInfo) {
        foot.append(ptsInfo);
      }
      foot.append(clearAll);
      right.append(tip, table, foot);
      board.append(bank, right);

      const termBtns = new Map<string, HTMLButtonElement>();
      const exNodes = new Map<string, HTMLButtonElement>();
      const slotNodes: Array<{
        root: HTMLDivElement;
        blank: HTMLSpanElement;
        dup: HTMLElement;
        clear: HTMLButtonElement;
        flag: HTMLButtonElement;
      }> = [];
      let hoverLetter = "";
      let hoverSlotIdx = -1;

      const syncHover = (): void => {
        for (const [L, b] of termBtns) {
          let on = hoverLetter === L;
          if (!on && hoverSlotIdx >= 0) {
            on = answers[partItems[hoverSlotIdx].id] === L;
          }
          b.classList.toggle("is-hover-link", on);
        }
        for (const [L, node] of exNodes) {
          let on = hoverLetter === L;
          if (!on && hoverSlotIdx >= 0) {
            on = answers[partItems[hoverSlotIdx].id] === L;
          }
          node.classList.toggle("is-hover-link", on);
        }
        slotNodes.forEach((s, idx) => {
          let on = hoverSlotIdx === idx;
          if (!on && hoverLetter) {
            on = answers[partItems[idx].id] === hoverLetter;
          }
          s.root.classList.toggle("is-hover-link", on);
        });
      };

      const pickNextEmpty = (fromIdx: number): number => {
        for (let step = 1; step <= partItems.length; step++) {
          const cand = (fromIdx + step) % partItems.length;
          if (!answered(partItems[cand])) {
            return cand;
          }
        }
        return fromIdx;
      };

      const assignLetter = (letter: string, { advance = true, toggle = false } = {}): void => {
        const it = partItems[activeIdx];
        if (!it) {
          return;
        }
        if (toggle && answers[it.id] === letter) {
          setAnswer(it, null);
        } else {
          setAnswer(it, letter);
          crossed.delete(letter);
          if (advance) {
            activeIdx = pickNextEmpty(activeIdx);
          }
        }
        paint();
        slotNodes[activeIdx]?.root.focus({ preventScroll: true });
      };

      for (const L of terms) {
        const b = btn("", "pke-tm-term");
        b.dataset.letter = L.letter;
        const k = el("kbd", "pke-tm-term__key pkg-num", L.letter);
        const en = latin(el("span", "pke-tm-term__en", L.text), L.text);
        const tag = el("em", "pke-tm-term__tag");
        tag.hidden = true;
        b.append(k, en, tag);
        b.addEventListener("click", () => assignLetter(L.letter, { advance: true, toggle: true }));
        b.addEventListener("contextmenu", (event) => {
          event.preventDefault();
          if (crossed.has(L.letter)) {
            crossed.delete(L.letter);
          } else {
            crossed.add(L.letter);
          }
          dirty = true;
          saveLocalDraft();
          paint();
        });
        b.addEventListener("mouseenter", () => {
          hoverLetter = L.letter;
          hoverSlotIdx = -1;
          syncHover();
        });
        b.addEventListener("mouseleave", () => {
          hoverLetter = "";
          hoverSlotIdx = -1;
          syncHover();
        });
        bankList.append(b);
        termBtns.set(L.letter, b);
      }

      if (examples.length > 0) {
        const exRow = el("div", "pke-tm-row pke-tm-exrow");
        exRow.append(el("span", "pke-tm-no pke-tm-exlabel", "示例"));
        const exWrap = el("div", "pke-tm-slots pke-tm-exslots");
        for (const ex of examples) {
          const chip = btn("", "pke-tm-ex");
          chip.dataset.letter = ex.letter;
          const mapped = termMap.get(ex.letter);
          chip.title = mapped ? `原卷示例：${ex.letter} — ${mapped}（点击对照左侧）` : "原卷示例";
          chip.append(
            el("span", "pke-tm-blank pkg-num", `（ ${ex.letter} ）`),
            el("span", "pke-tm-zh", ex.text),
          );
          chip.addEventListener("mouseenter", () => {
            hoverLetter = ex.letter;
            hoverSlotIdx = -1;
            syncHover();
          });
          chip.addEventListener("mouseleave", () => {
            hoverLetter = "";
            hoverSlotIdx = -1;
            syncHover();
          });
          chip.addEventListener("click", () => {
            hoverLetter = ex.letter;
            hoverSlotIdx = -1;
            syncHover();
            const targetBtn = termBtns.get(ex.letter);
            if (targetBtn) {
              scrollSmooth(targetBtn, desk()?.motion?.reduced, "nearest");
            }
          });
          exWrap.append(chip);
          exNodes.set(ex.letter, chip);
        }
        exRow.append(exWrap);
        table.append(exRow);
      }

      for (const row of rows) {
        const rowEl = el("div", `pke-tm-row${row.slots.length === 1 ? " is-single" : ""}`);
        rowEl.append(el("span", "pke-tm-no pkg-num", String(row.no ?? "")));
        const slotsWrap = el("div", "pke-tm-slots");
        for (const s of row.slots) {
          const it = s.it;
          const idx = s.idx;
          const slotEl = el("div", "pke-tm-slot");
          slotEl.dataset.item = it.id;
          slotEl.dataset.kind = it.kind;
          slotEl.setAttribute("role", "button");
          slotEl.tabIndex = 0;
          const blankEl = el("span", "pke-tm-blank pkg-num");
          const zhEl = el("span", "pke-tm-zh", it.prompt || "");
          const dupEl = el("em", "pke-tm-dup", "重复");
          dupEl.hidden = true;
          const clearBtn = btn("×", "pke-tm-clear", (event) => {
            event.stopPropagation();
            setAnswer(it, null);
            activeIdx = idx;
            paint();
            slotEl.focus({ preventScroll: true });
          });
          clearBtn.setAttribute("aria-label", `清除 ${it.prompt || ""}`);
          clearBtn.title = "清除这一空";
          clearBtn.hidden = true;
          const flag = btn("", "pke-flag pke-tm-flag", (event) => {
            event.stopPropagation();
            if (flags.has(it.id)) {
              flags.delete(it.id);
            } else {
              flags.add(it.id);
            }
            flag.setAttribute("aria-pressed", String(flags.has(it.id)));
            dirty = true;
            saveLocalDraft();
            refreshCard();
          });
          flag.setAttribute("aria-pressed", String(flags.has(it.id)));
          flag.setAttribute("aria-label", "标记待检查");
          flag.title = "标记待检查";
          flag.append(createFlagSvg(doc, 12));
          slotEl.append(blankEl, zhEl, dupEl, clearBtn, flag);
          const activate = () => {
            activeIdx = idx;
            paint();
            slotEl.focus({ preventScroll: true });
          };
          slotEl.addEventListener("click", activate);
          slotEl.addEventListener("pke:focus-slot", activate);
          slotEl.addEventListener("mouseenter", () => {
            hoverLetter = "";
            hoverSlotIdx = idx;
            syncHover();
          });
          slotEl.addEventListener("mouseleave", () => {
            hoverLetter = "";
            hoverSlotIdx = -1;
            syncHover();
          });
          slotsWrap.append(slotEl);
          slotNodes[idx] = { root: slotEl, blank: blankEl, dup: dupEl, clear: clearBtn, flag };
        }
        rowEl.append(slotsWrap);
        table.append(rowEl);
      }

      board.addEventListener("keydown", (event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) {
          return;
        }
        const k = String(event.key || "");
        const code = String(event.code || "");
        let upper = "";
        if (/^[a-z]$/i.test(k)) {
          upper = k.toUpperCase();
        } else if (/^Key([A-Z])$/.test(code)) {
          upper = code.slice(3);
        }
        if (upper && validLetters.has(upper)) {
          event.preventDefault();
          assignLetter(upper, { advance: true });
          return;
        }
        if (k === "Backspace" || k === "Delete") {
          event.preventDefault();
          const curIt = partItems[activeIdx];
          if (curIt && answers[curIt.id]) {
            setAnswer(curIt, null);
          } else {
            activeIdx = (activeIdx - 1 + partItems.length) % partItems.length;
          }
          paint();
          slotNodes[activeIdx]?.root.focus({ preventScroll: true });
          return;
        }
        const deltas: Record<string, number> = {
          ArrowRight: 1,
          ArrowLeft: -1,
          ArrowDown: stepV,
          ArrowUp: -stepV,
        };
        const delta = deltas[k];
        if (delta !== undefined) {
          event.preventDefault();
          activeIdx = (activeIdx + delta + partItems.length) % partItems.length;
          paint();
          slotNodes[activeIdx]?.root.focus({ preventScroll: true });
        }
      });

      function paint(): void {
        const usage = new Map<string, Array<{ it: ExamHallItem; idx: number }>>();
        let filled = 0;
        partItems.forEach((it, idx) => {
          const val = answers[it.id] ? String(answers[it.id]).trim().toUpperCase() : "";
          if (val) {
            filled++;
            const bucket = usage.get(val) ?? [];
            bucket.push({ it, idx });
            usage.set(val, bucket);
          }
        });
        const activeId = partItems[activeIdx]?.id;
        const activeVal =
          activeId && answers[activeId] ? String(answers[activeId]).trim().toUpperCase() : "";
        let usedCount = 0;
        let exampleOnlyCount = 0;
        for (const L of terms) {
          const b = termBtns.get(L.letter);
          if (!b) {
            continue;
          }
          const list = usage.get(L.letter) || [];
          const used = list.length > 0;
          const exText = exMap.get(L.letter) || "";
          const isEx = Boolean(exText);
          if (used) {
            usedCount++;
          } else if (isEx) {
            exampleOnlyCount++;
          }
          const tag = b.querySelector<HTMLElement>(".pke-tm-term__tag");
          b.classList.toggle("is-used", used);
          b.classList.toggle("is-example", !used && isEx);
          b.classList.toggle("is-dup", list.length > 1 || (used && isEx));
          b.classList.toggle("is-crossed", !used && !isEx && crossed.has(L.letter));
          b.classList.toggle("is-linked", Boolean(activeVal) && activeVal === L.letter);
          if (tag) {
            if (used) {
              const first = list[0];
              const no = noOf.get(first.it.id);
              const pre = no !== undefined ? `${no} ` : "";
              if (list.length > 1) {
                tag.textContent = `${pre}${first.it.prompt ?? ""} 等${list.length}处`;
              } else if (isEx) {
                tag.textContent = `示例冲突 · ${pre}${first.it.prompt ?? ""}`;
              } else {
                tag.textContent = `${pre}${first.it.prompt ?? ""}`;
              }
              tag.hidden = false;
            } else if (isEx) {
              tag.textContent = `例 ${exText}`;
              tag.hidden = false;
            } else if (crossed.has(L.letter)) {
              tag.textContent = "已排除";
              tag.hidden = false;
            } else {
              tag.textContent = "";
              tag.hidden = true;
            }
          }
        }
        const remainTerms = Math.max(0, terms.length - usedCount - exampleOnlyCount);
        bankStat.textContent =
          examples.length > 0
            ? `已配 ${usedCount} · 示例 ${examples.length} · 剩 ${remainTerms} 项`
            : `已用 ${usedCount} · 剩 ${remainTerms} 项`;

        let hasDup = false;
        let hasExConflict = false;
        partItems.forEach((it, idx) => {
          const node = slotNodes[idx];
          if (!node) {
            return;
          }
          const val = answers[it.id] ? String(answers[it.id]).trim().toUpperCase() : "";
          const dup = Boolean(val) && (usage.get(val)?.length || 0) > 1;
          const exHit = Boolean(val) && exMap.has(val);
          if (dup) {
            hasDup = true;
          }
          if (exHit) {
            hasExConflict = true;
          }
          node.root.classList.toggle("is-active", idx === activeIdx);
          node.root.classList.toggle("is-filled", Boolean(val));
          node.root.classList.toggle("is-dup", dup || exHit);
          node.blank.textContent = val ? `（ ${val} ）` : "（　）";
          node.dup.textContent = exHit ? "示例" : "重复";
          node.dup.hidden = !(dup || exHit);
          node.clear.hidden = !val;
        });
        let warnMsg = "";
        if (hasDup) {
          warnMsg = " · 有重复字母，请检查";
        } else if (hasExConflict) {
          warnMsg = " · 选到了原卷示例项，请确认";
        }
        footStat.textContent = `已配 ${filled} / ${partItems.length}${warnMsg}`;
        footStat.classList.toggle("is-warn", hasDup || hasExConflict);
        clearAll.hidden = filled === 0;
        syncHover();
      }

      paint();
      return board;
    }

    function itemView(it: ExamHallItem, partLetters: readonly string[] | null): HTMLElement {
      const box = el("article", "pke-item");
      box.dataset.item = it.id;
      box.dataset.kind = it.kind;
      const no = el("span", "pke-item__no pkg-num", String(noOf.get(it.id) ?? ""));
      const flag = btn("", "pke-flag", () => {
        if (flags.has(it.id)) {
          flags.delete(it.id);
        } else {
          flags.add(it.id);
        }
        flag.setAttribute("aria-pressed", String(flags.has(it.id)));
        dirty = true;
        saveLocalDraft();
        refreshCard();
      });
      flag.setAttribute("aria-pressed", String(flags.has(it.id)));
      flag.setAttribute("aria-label", "标记待检查");
      flag.title = "标记待检查";
      flag.append(createFlagSvg(doc, 13));

      const main = el("div", "pke-item__main");
      if (it.tts && it.kind !== "listen-dictation") {
        main.append(listenBar(it.tts, it.kind === "listen-dialogue" ? "对话" : "问话"));
      }
      const prompt = String(it.prompt || "").replace(/^\(听录音选答案\)$/, "");
      let writingForm: ExamHallWritingFormHandle | null = null;
      if (prompt) {
        if (it.kind === "writing") {
          writingForm = createWritingForm(prompt, {
            interactive: true,
            readOnly: false,
            value: String(answers[it.id] || ""),
            onChange: (val) => setAnswer(it, val),
          });
          main.append(writingForm.node);
        } else {
          const p = latin(el("p", "pke-item__q"), prompt);
          p.textContent = prompt;
          if (it.base) {
            p.append(el("span", "pke-base", `（${it.base}）`));
          }
          main.append(p);
        }
      }
      main.append(el("small", "pke-pts pkg-num", `${fmtScore(it.points)} 分`));

      if (it.options) {
        const ol = el("div", "pke-opts");
        ol.setAttribute("role", "radiogroup");
        it.options.forEach((optText, k) => {
          const b = btn("", "pke-opt");
          b.setAttribute("role", "radio");
          b.setAttribute("aria-checked", String(answers[it.id] === k));
          b.append(
            el("i", "", LETTERS[k] || String(k + 1)),
            latin(el("span", "", optText), optText),
          );
          b.addEventListener("click", () => {
            const on = answers[it.id] === k;
            setAnswer(it, on ? null : k);
            ol.querySelectorAll(".pke-opt").forEach((x, j) => {
              x.setAttribute("aria-checked", String(!on && j === k));
            });
          });
          ol.append(b);
        });
        main.append(ol);
      } else if (it.kind === "term-match") {
        const row = el("div", "pke-letters");
        for (const L of partLetters || [...LETTERS]) {
          const b = btn(L, "pke-letter", () => {
            const on = answers[it.id] === L;
            setAnswer(it, on ? null : L);
            row.querySelectorAll(".pke-letter").forEach((x) => {
              x.setAttribute("aria-pressed", String(!on && x.textContent === L));
            });
          });
          b.setAttribute("aria-pressed", String(answers[it.id] === L));
          row.append(b);
        }
        main.append(row);
      } else if (it.kind === "writing" && writingForm?.hasForm) {
        // Writing form slots already render inputs inline.
      } else if (it.kind === "translate-passage" || it.kind === "writing") {
        const ta = el("textarea", "pke-write");
        ta.rows = it.kind === "writing" ? 12 : 8;
        ta.value = String(answers[it.id] || "");
        ta.placeholder = it.kind === "writing" ? "在这里写（80–100 词，支持换行）" : "在这里写译文";
        const cnt = el("small", "pke-count pkg-num");
        const upd = () => {
          const v = ta.value.trim();
          cnt.textContent =
            it.kind === "writing"
              ? `${v ? v.split(/\s+/).length : 0} 词`
              : `${v.replace(/\s/g, "").length} 字`;
        };
        ta.addEventListener("input", () => {
          setAnswer(it, ta.value);
          upd();
        });
        upd();
        main.append(ta, cnt);
      } else {
        const inp = el("input", "pke-fill");
        inp.type = "text";
        inp.autocomplete = "off";
        inp.spellcheck = false;
        inp.value = String(answers[it.id] || "");
        inp.placeholder = it.kind === "word-form" ? "正确形式" : "答案（1–3 词）";
        inp.addEventListener("input", () => setAnswer(it, inp.value.trim()));
        main.append(inp);
      }
      box.append(no, main, flag);
      return box;
    }

    function show(i: number): void {
      const changed = cur !== i;
      cur = i;
      tts.stop();
      sheet.replaceChildren();
      sheet.scrollTop = 0;
      if (changed) {
        dirty = true;
        saveLocalDraft();
      }
      const sec = paper.sections[i];
      if (!sec) {
        return;
      }
      const secPts = sec.items.reduce((n, it) => n + it.points, 0);
      const head = el("header", "pke-sec");
      head.append(
        el("small", "pkb-kicker", `PART ${ROMAN[i] ?? i + 1} · ${sec.timeMin ?? 0} MIN`),
        el("h2", "", sec.title.replace(/^Part [IVX]+\s*/, "")),
        el("p", "pke-sec__zh", `${PART_ZH[sec.id] || ""} · ${fmtScore(secPts)} 分`),
      );
      sheet.append(head);

      const notes = String(sec.instructions || "").split("；");
      const parts: Array<{ id: string; items: ExamHallItem[] }> = [];
      for (const it of sec.items) {
        let p = parts.find((x) => x.id === it.part);
        if (!p) {
          p = { id: it.part, items: [] };
          parts.push(p);
        }
        p.items.push(it);
      }

      if (audio && sec.id === "listening") {
        sheet.append(makeRecordBar(audio));
      } else if (realPaper && sec.id === "listening" && sec.items.length > 0) {
        sheet.append(
          el(
            "p",
            "pke-notice",
            "本套卷本机暂未导入原录音，可直接跳到下一部分；交卷后进「预览整卷」可看全部听力原文和答案。",
          ),
        );
      }
      if (parts.length === 0) {
        sheet.append(
          el(
            "p",
            "pke-notice",
            sec.instructions || "本套卷暂未收录这一部分，直接切到下一部分作答即可。",
          ),
        );
      }

      parts.forEach((p, pi) => {
        const g = el("section", "pke-part");
        const ph = el("div", "pke-part__head");
        const note = (sec.parts || []).find((x) => x.id === p.id)?.note ?? notes[pi] ?? "";
        ph.append(el("b", "pkg-num", partLabelOf(p.id)), el("span", "", note));
        g.append(ph);
        const first = p.items[0];
        if (first.kind === "term-match") {
          g.append(termMatchHallView(p.items, first.material));
        } else {
          if (first.kind === "listen-dictation" && first.tts) {
            g.append(listenBar(first.tts, "短文（读三遍）"));
          }
          if (first.material) {
            const m = el("div", "pke-material");
            m.textContent = first.material;
            latin(m, first.material);
            g.append(m);
          }
          for (const it of p.items) {
            g.append(itemView(it, null));
          }
        }
        sheet.append(g);
      });

      const foot = el("footer", "pke-foot");
      if (i > 0) {
        foot.append(btn(`← PART ${ROMAN[i - 1] ?? i}`, "pks-pull pke-nav", () => show(i - 1)));
      }
      foot.append(el("span"));
      if (i < paper.sections.length - 1) {
        foot.append(btn(`PART ${ROMAN[i + 1] ?? i + 2} →`, "pks-pull pke-nav", () => show(i + 1)));
      } else {
        foot.append(btn("检查完了，交卷", "pkg-btn", () => askSubmit()));
      }
      sheet.append(foot);
      refreshCard();
    }

    function renderTimer(): void {
      if (overtime) {
        tKicker.textContent = paused ? "PAUSED · OVERTIME" : "OVERTIME";
        tVal.textContent = "不限时";
        timer.dataset.low = "";
        timer.dataset.overtime = "1";
      } else {
        tKicker.textContent = paused ? "PAUSED" : "REMAINING";
        tVal.textContent = mmss(remainingMs);
        timer.dataset.low = !paused && remainingMs < 5 * 60_000 ? "1" : "";
        timer.dataset.overtime = "";
      }
      timer.dataset.paused = paused ? "1" : "";
      pauseBtn.textContent = paused ? "继续" : "暂停";
    }

    async function flush({
      force = false,
      pausedFlag = undefined,
      quiet = false,
    }: { force?: boolean; pausedFlag?: boolean; quiet?: boolean } = {}): Promise<boolean> {
      if (closed && !force) {
        return true;
      }
      if (!dirty && !force) {
        return true;
      }
      if (typeof pausedFlag === "boolean") {
        paused = pausedFlag;
      }
      const runSave = async (): Promise<boolean> => {
        if (closed && !force) {
          return true;
        }
        if (!dirty && !force) {
          return true;
        }
        const snap = { ...answers };
        dirty = false;
        const wantPaused = paused;
        saveLocalDraft({ paused: wantPaused });
        const meta = { cur, flags: [...flags], crossed: crossedObj(), audioTime };
        const payload = {
          attemptId,
          answers: snap,
          replace: true,
          meta,
          remainingMs: Math.round(remainingMs),
          overtime,
          paused: wantPaused,
        };
        try {
          const res = (await G().call("exam.save", payload)) as { savedAt?: number } | null;
          if (typeof res?.savedAt !== "number" || !Number.isFinite(res.savedAt)) {
            throw new Error("没有收到保存回执");
          }
          savedAt = res.savedAt;
          if (!quiet && save.isConnected) {
            save.textContent = wantPaused
              ? `已暂停并保存 ${clock(savedAt)}`
              : `已保存 ${clock(savedAt)}`;
            save.removeAttribute("data-err");
          }
          return true;
        } catch {
          dirty = true;
          if (!quiet && save.isConnected) {
            save.textContent = "没存上，答案先留在这台电脑里";
            save.dataset.err = "1";
          }
          return false;
        }
      };
      const prev = pendingSave || Promise.resolve(true);
      const job = prev.catch(() => false).then(runSave);
      pendingSave = job;
      return job;
    }

    const autoSave = (): void => {
      if (closed || paused) {
        return;
      }
      if (dirty || getNow() - savedAt >= 30_000) {
        void flush({ force: true });
      }
    };

    const tick = (): void => {
      if (closed) {
        return;
      }
      const nowMs = getNow();
      const rawDt = Math.max(0, nowMs - lastTickAt);
      lastTickAt = nowMs;
      if (paused || overtime) {
        renderTimer();
        return;
      }
      // Pause automatically if system sleep/backgrounding stalled the timer > 15s.
      if (rawDt > 15_000) {
        pauseExam("检测到页面离开或电脑休眠，已自动暂停倒计时并保存进度。");
        return;
      }
      remainingMs = Math.max(0, remainingMs - rawDt);
      renderTimer();
      if (remainingMs <= 0 && !timeUpPrompted) {
        askTimeUp({ onEntry: false });
      }
    };

    const stopTimers = startTimers({ autoSave, tick });

    const onHide = (): void => {
      if (!doc.hidden || closed || submitting) {
        return;
      }
      saveLocalDraft();
      void flush({ force: true, quiet: true });
    };

    const onPageHide = (): void => {
      if (closed || submitting) {
        return;
      }
      paused = true;
      saveLocalDraft({ paused: true });
      void flush({ force: true, pausedFlag: true, quiet: true });
    };

    doc.addEventListener("visibilitychange", onHide);
    win.addEventListener?.("pagehide", onPageHide);

    const escape = (): void => {
      const m = hall.querySelector(".pke-modal");
      if (!m) {
        return;
      }
      if (m.classList.contains("pke-pause-ov")) {
        resumeExam();
        return;
      }
      m.querySelector<HTMLElement>(".pke-modal__cancel, .pke-nav")?.click();
    };

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.stopPropagation();
        if (!event.defaultPrevented) {
          event.preventDefault();
          escape();
        }
      }
    };
    hall.addEventListener("keydown", onKey, true);

    function teardown(): void {
      if (closed) {
        return;
      }
      closed = true;
      tts.stop();
      try {
        audio?.pause();
      } catch {
        // Ignore audio teardown errors.
      }
      stopTimers();
      doc.removeEventListener("visibilitychange", onHide);
      win.removeEventListener?.("pagehide", onPageHide);
      hall.remove();
      delete r.dataset.exam;
    }

    function close(leaving: boolean, { silent = false }: { silent?: boolean } = {}): void {
      if (closed) {
        return;
      }
      if (leaving) {
        paused = true;
        saveLocalDraft({ paused: true });
        const doneSave = flush({ force: true, pausedFlag: true, quiet: true });
        teardown();
        if (!silent) {
          void doneSave.finally(() => onLeave?.());
        }
        return;
      }
      teardown();
    }

    async function leaveAndSave(triggerBtn?: HTMLButtonElement): Promise<void> {
      if (leavingNow || closed) {
        return;
      }
      leavingNow = true;
      paused = true;
      lastTickAt = getNow();
      tts.stop();
      try {
        audio?.pause();
      } catch {
        // Ignore audio pause errors.
      }
      renderTimer();
      if (triggerBtn) {
        triggerBtn.disabled = true;
        triggerBtn.textContent = "保存中…";
      }
      saveLocalDraft({ paused: true });
      const ok = await flush({ force: true, pausedFlag: true });
      if (!ok || dirty) {
        leavingNow = false;
        if (triggerBtn) {
          triggerBtn.disabled = false;
          triggerBtn.textContent = "保存未完成，重试离开";
        }
        return;
      }
      teardown();
      onLeave?.();
    }

    async function abandonAndLeave(triggerBtn?: HTMLButtonElement): Promise<void> {
      if (leavingNow || closed) {
        return;
      }
      leavingNow = true;
      paused = true;
      tts.stop();
      try {
        audio?.pause();
      } catch {
        // Ignore audio pause errors.
      }
      if (triggerBtn) {
        triggerBtn.disabled = true;
        triggerBtn.textContent = "放弃中…";
      }
      try {
        await G().call("exam.abandon", { attemptId });
      } catch (error) {
        leavingNow = false;
        if (triggerBtn) {
          triggerBtn.disabled = false;
          triggerBtn.textContent = "放弃本次";
        }
        save.textContent = (error instanceof Error && error.message) || "放弃失败，请重试";
        save.dataset.err = "1";
        return;
      }
      store.del(draftKey);
      teardown();
      onLeave?.();
    }

    function pauseExam(reason = ""): void {
      if (closed || submitting || leavingNow) {
        return;
      }
      if (paused && pauseModal?.isConnected) {
        return;
      }
      paused = true;
      lastTickAt = getNow();
      tts.stop();
      try {
        audio?.pause();
      } catch {
        // Ignore audio pause errors.
      }
      renderTimer();
      saveLocalDraft({ paused: true });
      pauseModal?.remove();
      const m = el("div", "pke-modal pke-pause-ov");
      const c = el("div", "pke-modal__card");
      const doneCount = items.filter(answered).length;
      const status = el(
        "p",
        "pke-modal__meta pkg-num",
        `已答 ${doneCount} / ${items.length} 题 · 剩余 ${overtime ? "不限时" : mmss(remainingMs)} · 正在同步保存…`,
      );
      c.append(
        el("h3", "", "考试已暂停"),
        el(
          "p",
          "",
          reason ||
            "倒计时已冻结，暂停或离开期间不会扣时间。已答题目、标记、排除项、当前部分和听力播放进度均已保存。",
        ),
        status,
      );
      const row = el("div", "pke-modal__act");
      const leaveBtn = btn("离开考场", "pks-pull pke-nav", () => {
        void leaveAndSave(leaveBtn);
      });
      const contBtn = btn("继续考试", "pkg-btn", () => resumeExam());
      row.append(leaveBtn, contBtn);
      c.append(row);
      m.append(c);
      hall.append(m);
      pauseModal = m;
      contBtn.focus();
      void flush({ force: true, pausedFlag: true }).then((ok) => {
        if (!status.isConnected) {
          return;
        }
        status.textContent = `已答 ${doneCount} / ${items.length} 题 · 剩余 ${
          overtime ? "不限时" : mmss(remainingMs)
        } · ${ok ? `已保存 ${clock(savedAt || getNow())}` : "已暂存到本机草稿"}`;
      });
    }

    function resumeExam(): void {
      if (closed || submitting || leavingNow) {
        return;
      }
      pauseModal?.remove();
      pauseModal = null;
      paused = false;
      lastTickAt = getNow();
      renderTimer();
      saveLocalDraft({ paused: false });
      void flush({ force: true, pausedFlag: false });
      sheet.focus({ preventScroll: true });
    }

    function confirmBox(
      title: string,
      text: string,
      okLabel: string,
      onOk: () => void,
      extra?: HTMLElement,
    ): void {
      const m = el("div", "pke-modal");
      const c = el("div", "pke-modal__card");
      c.append(el("h3", "", title), el("p", "", text));
      if (extra) {
        c.append(extra);
      }
      const back = doc.activeElement as HTMLElement | null;
      const row = el("div", "pke-modal__act");
      const cancelBtn = btn("再看看", "pks-pull pke-nav pke-modal__cancel", () => {
        m.remove();
        if (back?.isConnected && typeof back.focus === "function") {
          back.focus({ preventScroll: true });
        }
      });
      const confirmBtn = btn(okLabel, "pkg-btn", () => {
        m.remove();
        onOk();
      });
      row.append(cancelBtn, confirmBtn);
      c.append(row);
      m.append(c);
      hall.append(m);
      confirmBtn.focus();
    }

    function askLeave(): void {
      if (closed || submitting || leavingNow) {
        return;
      }
      hall.querySelector(".pke-modal")?.remove();
      const doneCount = items.filter(answered).length;
      const m = el("div", "pke-modal");
      const c = el("div", "pke-modal__card");
      const back = doc.activeElement as HTMLElement | null;
      c.append(
        el("h3", "", "暂停并离开考场？"),
        el(
          "p",
          "",
          "倒计时会立即暂停并保存。已答题目、标记、排除项、当前位置、听力进度与剩余时间都会保留，回来点「接着考」即可无缝继续。",
        ),
        el(
          "p",
          "pke-modal__meta pkg-num",
          `已答 ${doneCount} / ${items.length} 题 · 待检查 ${flags.size} 题 · 剩余 ${
            overtime ? "不限时" : mmss(remainingMs)
          }`,
        ),
      );
      const row = el("div", "pke-modal__act");
      const dropBtn = btn("放弃本次", "pkb-link pke-danger", () => {
        m.remove();
        if (doneCount > 0) {
          confirmBox(
            "确认放弃本次作答？",
            `当前已答 ${doneCount} 题，放弃后会清空这份草稿，不会记入成绩，也不会生成错题怪。`,
            "确认放弃",
            () => {
              void abandonAndLeave();
            },
          );
        } else {
          void abandonAndLeave();
        }
      });
      const cancelBtn = btn("继续答题", "pks-pull pke-nav pke-modal__cancel", () => {
        if (leavingNow) {
          return;
        }
        m.remove();
        if (paused) {
          resumeExam();
        }
        if (back?.isConnected && typeof back.focus === "function") {
          back.focus({ preventScroll: true });
        }
      });
      const okBtn = btn("保存并暂停离开", "pkg-btn", () => {
        void leaveAndSave(okBtn);
      });
      row.append(dropBtn, cancelBtn, okBtn);
      c.append(row);
      m.append(c);
      hall.append(m);
      okBtn.focus();
    }

    function askTimeUp({ onEntry = false }: { onEntry?: boolean } = {}): void {
      if (closed || submitting || leavingNow) {
        return;
      }
      paused = true;
      timeUpPrompted = true;
      lastTickAt = getNow();
      tts.stop();
      try {
        audio?.pause();
      } catch {
        // Ignore audio pause errors.
      }
      renderTimer();
      void flush({ force: true, pausedFlag: true });
      hall.querySelector(".pke-modal")?.remove();
      const doneCount = items.filter(answered).length;
      const m = el("div", "pke-modal pke-timeup");
      const c = el("div", "pke-modal__card");
      c.append(
        el("h3", "", onEntry ? "上次倒计时已到 00:00" : "考试时间到"),
        el(
          "p",
          "",
          onEntry
            ? "没有直接帮你结算。你可以加时继续做、切换成不限时作答，或者现在交卷出分。"
            : "倒计时已结束，答案已自动保存。你可以现在交卷出分，也可以加时把剩下的题做完。",
        ),
        el(
          "p",
          "pke-modal__meta pkg-num",
          `已答 ${doneCount} / ${items.length} 题 · 未答 ${items.length - doneCount} 题 · 待检查 ${flags.size} 题`,
        ),
      );
      const row = el("div", "pke-modal__act");
      if (onEntry && doneCount === 0) {
        const dropBtn = btn("放弃草稿", "pkb-link pke-danger", () => {
          void abandonAndLeave(dropBtn);
        });
        row.append(dropBtn);
      }
      const unlimBtn = btn("不限时继续", "pkb-link", () => {
        m.remove();
        overtime = true;
        paused = false;
        timeUpPrompted = false;
        lastTickAt = getNow();
        renderTimer();
        void flush({ force: true, pausedFlag: false });
      });
      const extBtn = btn("加时 15 分钟", "pks-pull pke-nav", () => {
        m.remove();
        remainingMs += 15 * 60_000;
        paused = false;
        timeUpPrompted = false;
        lastTickAt = getNow();
        renderTimer();
        void flush({ force: true, pausedFlag: false });
      });
      const subBtn = btn("立即交卷", "pkg-btn", () => {
        m.remove();
        void doSubmit(true);
      });
      row.append(unlimBtn, extBtn, subBtn);
      c.append(row);
      m.append(c);
      hall.append(m);
      (onEntry ? extBtn : subBtn).focus();
    }

    function askSubmit(): void {
      const blank = items.filter((it) => !answered(it)).length;
      const ex = el(
        "p",
        "pke-modal__meta pkg-num",
        `已答 ${items.length - blank} / ${items.length} · 未答 ${blank} 题 · 待检查 ${flags.size} 题 · 剩余 ${
          overtime ? "不限时" : mmss(remainingMs)
        }`,
      );
      confirmBox(
        "交卷？",
        "交卷后立即出标准答案与对错，可以预览整卷并自由挑选任意一题点击「讲给我听」或「带读+搭配」。",
        "交卷",
        () => {
          void doSubmit(false);
        },
        ex,
      );
    }

    async function doSubmit(timeUp: boolean): Promise<void> {
      if (submitting || closed) {
        return;
      }
      submitting = true;
      paused = true;
      tts.stop();
      try {
        audio?.pause();
      } catch {
        // Ignore audio pause errors.
      }
      sheet.inert = true;
      try {
        const ok = await flush({ force: true, pausedFlag: true, quiet: true });
        if (!ok || dirty) {
          throw new Error("答案没存上，尚未交卷，请重试");
        }
        const result = (await G().call("exam.submit", { attemptId })) as {
          attemptId?: string;
        } | null;
        if (result?.attemptId !== attemptId) {
          throw new Error("未收到本次交卷回执");
        }
      } catch (error) {
        sheet.inert = false;
        submitting = false;
        paused = false;
        lastTickAt = getNow();
        save.textContent = (error instanceof Error && error.message) || "交卷失败，再点一次";
        save.dataset.err = "1";
        if (!closed && timeUp) {
          askTimeUp();
        }
        return;
      }
      store.del(draftKey);
      store.set("pinkie.exam.last", { attemptId, at: getNow(), seen: false });
      close(false);
      onDone?.(attemptId, timeUp);
    }

    const firstNonEmpty = paper.sections.findIndex((s) => s.items.length > 0);
    const startSec =
      savedCur !== null && paper.sections[savedCur]?.items?.length
        ? savedCur
        : Math.max(firstNonEmpty, 0);
    show(startSec);
    renderTimer();
    if (!overtime && remainingMs <= 0) {
      askTimeUp({ onEntry: true });
    }
    sheet.tabIndex = -1;
    sheet.focus({ preventScroll: true });
    return {
      close: (opts = {}) => close(true, opts),
      escape,
    };
  }

  return openHall;
}
