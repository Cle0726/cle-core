/**
 * K6 game-exam-review: full-paper review overlay (`openReview` with all/wrong
 * filters, answer-card jump map, Task 4 term-match inspector, per-item
 * on-demand `exam.explain` lectures) and score report view (`report`).
 *
 * Ported 1:1 from super-pinkie `ui/injections/laolao-game-exam-review.js`.
 */

export interface ExamReviewTermEntry {
  letter: string;
  text: string;
}

export interface ExamReviewTermSlot<T extends ExamReviewItem = ExamReviewItem> {
  it: T;
  idx: number;
  no: number | string | undefined;
}

export interface ExamReviewTermRow<T extends ExamReviewItem = ExamReviewItem> {
  no: number | string | undefined;
  slots: Array<ExamReviewTermSlot<T>>;
}

export interface ExamReviewWritingFormOptions {
  interactive?: boolean;
  readOnly?: boolean;
  value?: string;
}

export interface ExamReviewWritingFormHandle {
  node: HTMLElement;
  hasForm: boolean;
}

export interface ExamReviewGrade {
  score: number;
  max: number;
  reason?: string;
}

export interface ExamReviewItem {
  id: string;
  part: string;
  kind: string;
  no?: number;
  prompt?: string;
  base?: string;
  material?: string;
  options?: string[];
  alt?: number[];
  answer?: number | string;
  key?: string;
  given?: number | string | null;
  givenText?: string;
  why?: string;
  script?: string;
  reference?: string;
  subjective?: boolean;
  correct?: boolean;
  blank?: boolean;
  points?: number;
  grade?: ExamReviewGrade | null;
  lectures?: Record<string, string>;
}

interface IndexedReviewItem extends ExamReviewItem {
  sec: string;
  si: number;
  no: number;
}

export interface ExamReviewPartMeta {
  id: string;
  note?: string;
}

export interface ExamReviewSection {
  id: string;
  title: string;
  instructions?: string;
  parts?: ExamReviewPartMeta[];
  items: ExamReviewItem[];
}

export interface ExamSectionScoreSummary {
  id: string;
  score: number;
  max: number;
  crit?: boolean;
}

export interface ExamExplainedMissSummary {
  id?: string;
  no?: number;
  section?: string;
  blank?: boolean;
  stem?: string;
  yours?: string;
  standard: string;
  text?: string;
}

export interface ExamMarkerNoteSummary {
  score: number;
  standard?: string;
  reason?: string;
  source?: string;
}

export interface ExamResultSummary {
  title?: string;
  score: number;
  predicted?: number;
  summary?: { right: number; wrong: number; blank: number };
  sections?: ExamSectionScoreSummary[];
  explained?: ExamExplainedMissSummary[];
  notes?: Record<string, ExamMarkerNoteSummary>;
  review?: { text?: string };
  monstersSpawned?: unknown[];
}

export interface ExamReviewPayload {
  attemptId: string;
  title?: string;
  score: number;
  audio?: { url?: string } | null;
  sections: ExamReviewSection[];
  result?: ExamResultSummary | null;
}

export interface ExamReviewOpenArgs {
  review: ExamReviewPayload;
  filter?: "all" | "wrong";
  jumpId?: string | null;
  onReport?: () => void;
  onLeave?: () => void;
}

export interface ExamReviewHandle {
  close: () => void;
  escape: () => void;
}

export interface ExamReportCallbacks {
  onReview?: (opts: { filter?: "all" | "wrong"; jumpId?: string }) => void;
  onMap?: () => void;
  onHunt?: () => void;
  onAgain?: () => void;
}

export interface ExamReviewGameBridge {
  call: (method: string, params: Record<string, unknown>, timeout?: number) => Promise<unknown>;
}

export interface ExamReviewDeskBridge {
  motion?: { reduced?: boolean };
  openBuiltinModel?: () => void;
  pane?: () => { state?: { returnView?: string } } | null | undefined;
  backName?: (view: string) => string;
  go?: (view: string) => void;
}

export interface ExamReviewTtsBridge {
  stop: () => void;
}

export interface ExamReviewDeps {
  doc?: Document;
  G: () => ExamReviewGameBridge;
  desk: () => ExamReviewDeskBridge | null | undefined;
  root: () => HTMLElement | null | undefined;
  el: <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ) => HTMLElementTagNameMap[K];
  btn: (label: string, cls?: string, onClick?: () => void) => HTMLButtonElement;
  PART_ZH: Record<string, string>;
  ROMAN: readonly string[];
  LETTERS: string | readonly string[];
  fmtScore: (n: number) => string;
  latin: <T extends HTMLElement>(node: T, text: string) => T;
  parseTermList: (material: unknown) => ExamReviewTermEntry[];
  parseTermExamples: (material: unknown) => ExamReviewTermEntry[];
  groupTermRows: <T extends ExamReviewItem>(
    list: readonly T[],
    noOf?: Map<string, number | string> | null,
  ) => Array<ExamReviewTermRow<T>>;
  createWritingForm: (
    raw: unknown,
    options?: ExamReviewWritingFormOptions,
  ) => ExamReviewWritingFormHandle;
  makeRecordBar: (audio: HTMLAudioElement, subtitle?: string) => HTMLElement;
  tts: ExamReviewTtsBridge;
  renderLectureNode: (text: string, mode?: string) => HTMLElement;
  createAudio?: (url: string) => HTMLAudioElement;
}

export interface ExamReviewApi {
  openReview: (args: ExamReviewOpenArgs) => ExamReviewHandle | undefined;
  report: (
    host: HTMLElement,
    result: ExamResultSummary,
    callbacks: ExamReportCallbacks,
  ) => HTMLElement;
}

function itemStateOf(it: ExamReviewItem): "subj" | "right" | "blank" | "wrong" {
  if (it.subjective) {
    return "subj";
  }
  if (it.correct) {
    return "right";
  }
  if (it.blank) {
    return "blank";
  }
  return "wrong";
}

function objectiveStateOf(it: ExamReviewItem): "right" | "blank" | "wrong" {
  if (it.correct) {
    return "right";
  }
  if (it.blank) {
    return "blank";
  }
  return "wrong";
}

function objectiveBadgeLabel(it: ExamReviewItem): string {
  if (it.correct) {
    return "对";
  }
  if (it.blank) {
    return "未答";
  }
  return "错";
}

function partLabelOf(partId: string): string {
  if (/^(section|task)\b/i.test(partId)) {
    return partId.replace(/^(\w)/, (c) => c.toUpperCase());
  }
  if (/^T\d/.test(partId)) {
    return `Task ${partId.slice(1)}`;
  }
  return `Section ${partId}`;
}

function cachedLectureMode(it: ExamReviewItem): string | null {
  const lectures = it.lectures;
  if (!lectures) {
    return null;
  }
  const lastMode = Reflect.get(it, "_lastMode") as string | undefined;
  if (lastMode && lectures[lastMode]) {
    return lastMode;
  }
  if (lectures.full) {
    return "full";
  }
  if (lectures.read) {
    return "read";
  }
  return null;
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

export function createExamReview(deps: ExamReviewDeps): ExamReviewApi {
  const doc = deps.doc ?? document;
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
    renderLectureNode,
  } = deps;
  const makeAudio = deps.createAudio ?? ((url: string) => new Audio(url));

  function openReview({
    review,
    filter = "all",
    jumpId = null,
    onReport,
    onLeave,
  }: ExamReviewOpenArgs): ExamReviewHandle | undefined {
    const container = root();
    if (!container) {
      return undefined;
    }
    const r = container;
    const attemptId = review.attemptId;
    let onlyWrong = filter === "wrong";
    let closed = false;
    const items: IndexedReviewItem[] = [];
    review.sections.forEach((sec, si) => {
      sec.items.forEach((it) => {
        items.push({ ...it, sec: sec.id, si, no: it.no || items.length + 1 });
      });
    });
    const noOf = new Map<string, number>(items.map((it) => [it.id, it.no]));
    const isMiss = (it: ExamReviewItem): boolean => !it.subjective && !it.correct;
    const wrongTotal = items.filter(isMiss).length;
    const rightTotal = items.filter((it) => !it.subjective && Boolean(it.correct)).length;
    const blankTotal = items.filter((it) => !it.subjective && Boolean(it.blank)).length;
    const audio = review.audio?.url ? makeAudio(review.audio.url) : null;
    if (audio) {
      audio.preload = "metadata";
    }

    r.dataset.exam = "on";
    tts.stop();
    const hall = el("section", "pke-hall is-review");
    hall.setAttribute("role", "dialog");
    hall.setAttribute("aria-label", "整卷预览与解析");

    const top = el("header", "pke-top pke-rev-top");
    const idBox = el("div", "pke-top__id");
    idBox.append(
      el("small", "pkb-kicker", `REVIEW · ${fmtScore(review.score)} / 100 分`),
      el("b", "", review.title || "模拟卷"),
    );
    const tabs = el("nav", "pke-tabs");
    tabs.setAttribute("aria-label", "部分");
    const filterBox = el("div", "pke-rev-filter");
    const btnAll = btn("看整卷", "pke-rev-fbtn", () => {
      if (!onlyWrong) {
        return;
      }
      onlyWrong = false;
      syncFilter();
      show(cur);
    });
    const btnWrong = btn(`只看错题 (${wrongTotal})`, "pke-rev-fbtn", () => {
      if (onlyWrong) {
        return;
      }
      onlyWrong = true;
      syncFilter();
      const target = review.sections[cur]?.items.some(isMiss)
        ? cur
        : review.sections.findIndex((s) => s.items.some(isMiss));
      show(target >= 0 ? target : cur);
    });
    btnWrong.disabled = wrongTotal === 0;
    filterBox.append(btnAll, btnWrong);
    const toReport = btn("成绩总览", "pks-pull pke-nav", () => {
      close();
      onReport?.();
    });
    const quit = btn("退出", "pkb-link", () => {
      close();
      onLeave?.();
    });
    top.append(idBox, tabs, filterBox, toReport, quit);

    const body = el("div", "pke-body");
    const sheet = el("main", "pke-paper pke-rev-paper");
    const side = el("aside", "pke-card");
    body.append(sheet, side);
    hall.append(top, body);
    r.append(hall);

    let cur = 0;
    const tabBtns = review.sections.map((sec, i) => {
      const b = btn("", "pke-tab", () => show(i));
      const secScore = (review.result?.sections || []).find((s) => s.id === sec.id);
      const stat = secScore
        ? `${fmtScore(secScore.score)}/${fmtScore(secScore.max)}`
        : `${sec.items.length}`;
      b.append(
        el("small", "", `PART ${ROMAN[i] ?? i + 1}`),
        el("b", "", PART_ZH[sec.id] || sec.title),
        el("em", "pkg-num", stat),
      );
      tabs.append(b);
      return b;
    });

    const cardHead = el("div", "pke-card__head");
    cardHead.append(
      el("small", "pkb-kicker", "PAPER MAP · CLICK TO JUMP"),
      el("b", "", "整卷题卡"),
    );
    const cardStat = el(
      "div",
      "pke-card__stat pkg-num",
      `对 ${rightTotal} · 错 ${wrongTotal - blankTotal} · 未答 ${blankTotal}`,
    );
    const grid = el("div", "pke-grid");
    const cells = items.map((it) => {
      const stateCls = `is-${itemStateOf(it)}`;
      const c = btn(String(it.no), `pke-cell pkg-num ${stateCls}`, () => jumpTo(it.id));
      c.dataset.item = it.id;
      if (it.subjective) {
        c.title = `第 ${it.no} 题（主观题 ${fmtScore(it.grade?.score ?? 0)}/${fmtScore(it.points ?? 0)}）`;
      } else if (it.correct) {
        c.title = `第 ${it.no} 题（答对）`;
      } else if (it.blank) {
        c.title = `第 ${it.no} 题（未答）`;
      } else {
        c.title = `第 ${it.no} 题（答错）`;
      }
      grid.append(c);
      return c;
    });

    const legend = el("div", "pke-card__legend");
    for (const [cls, text] of [
      ["is-right", "对"],
      ["is-wrong", "错"],
      ["is-blank", "未答"],
      ["is-subj", "主观"],
    ] as const) {
      const sp = el("span");
      sp.append(el("i", cls), doc.createTextNode(text));
      legend.append(sp);
    }
    side.append(cardHead, cardStat, grid, legend);

    function syncFilter(): void {
      btnAll.setAttribute("aria-pressed", String(!onlyWrong));
      btnWrong.setAttribute("aria-pressed", String(onlyWrong));
    }

    function refreshCard(): void {
      items.forEach((it, idx) => {
        cells[idx]?.classList.toggle("is-here", it.si === cur);
      });
      tabBtns.forEach((b, idx) => b.setAttribute("aria-selected", String(idx === cur)));
    }

    function jumpTo(itemId: string): void {
      const target = items.find((x) => x.id === itemId);
      if (!target) {
        return;
      }
      if (onlyWrong && !isMiss(target)) {
        onlyWrong = false;
        syncFilter();
      }
      show(target.si);
      const schedule =
        typeof requestAnimationFrame === "function"
          ? requestAnimationFrame
          : (cb: () => void) => cb();
      schedule(() => {
        const node = sheet.querySelector(`[data-item="${target.id}"]`);
        if (node) {
          node.dispatchEvent(new CustomEvent("pke:focus-slot"));
          scrollSmooth(node, desk()?.motion?.reduced, "center");
          node.classList.remove("is-pulse");
          if (node instanceof HTMLElement) {
            void node.offsetWidth;
          }
          node.classList.add("is-pulse");
        }
      });
    }

    function attachExplainControls(
      it: ExamReviewItem,
      hostContainer: HTMLElement,
      isAlive: () => boolean,
    ): HTMLDivElement {
      const actRow = el("div", "pkp-row pke-rev-act");
      const explainBtn = btn("讲给我听", "pkb-link");
      explainBtn.title = "完整讲解：考点、秒杀、逐词带读、翻译、选项扫盲、搭配";
      const readBtn = btn("带读+搭配", "pkb-link pkp-read-btn");
      readBtn.title = "只看逐词带读、整句翻译，再补充 B 级高频固定搭配";
      const foldBtn = btn("收起讲解", "pkb-link pke-rev-fold");
      foldBtn.hidden = true;
      let notice: HTMLParagraphElement | null = null;
      let lectureEl: HTMLElement | null = null;
      const modeButtons = [
        {
          mode: "full",
          el: explainBtn,
          label: "讲给我听",
          retry: "再讲一次",
          busy: "碧琪在按标准答案讲…",
        },
        {
          mode: "read",
          el: readBtn,
          label: "带读+搭配",
          retry: "重试带读",
          busy: "碧琪在准备带读和搭配…",
        },
      ] as const;

      const resetLabels = (activeMode: string | null): void => {
        for (const item of modeButtons) {
          item.el.disabled = false;
          item.el.textContent = item.label;
          item.el.setAttribute("aria-pressed", activeMode === item.mode ? "true" : "false");
        }
        foldBtn.hidden = !activeMode;
      };

      const showLecture = (text: string, mode: string, { scroll = true } = {}): void => {
        lectureEl?.remove();
        lectureEl = renderLectureNode(text, mode);
        actRow.after(lectureEl);
        resetLabels(mode);
        if (scroll) {
          scrollSmooth(lectureEl, desk()?.motion?.reduced, "nearest");
        }
      };

      foldBtn.addEventListener("click", () => {
        lectureEl?.remove();
        lectureEl = null;
        Reflect.set(it, "_collapsed", true);
        resetLabels(null);
      });

      const askMode = async (item: (typeof modeButtons)[number]): Promise<void> => {
        notice?.remove();
        notice = null;
        Reflect.set(it, "_collapsed", false);
        for (const other of modeButtons) {
          other.el.disabled = true;
          other.el.textContent = other === item ? item.busy : other.label;
        }
        const failed = (message?: string): void => {
          if (!isAlive()) {
            return;
          }
          for (const other of modeButtons) {
            other.el.disabled = false;
            other.el.textContent = other === item ? item.retry : other.label;
          }
          notice = el("p", "pkp-fb__mon", message || "这次没有生成讲解，请检查内置模型后重试。");
          const switchModel = btn("切换模型", "pkb-link", () => desk()?.openBuiltinModel?.());
          notice.append(doc.createTextNode(" "), switchModel);
          actRow.after(notice);
        };
        try {
          const payload =
            item.mode === "read"
              ? { attemptId, itemId: it.id, mode: "read" }
              : { attemptId, itemId: it.id };
          const res = (await G().call("exam.explain", payload, 260000)) as {
            text?: string;
            error?: string;
          } | null;
          if (res?.text) {
            it.lectures = { ...it.lectures, [item.mode]: res.text };
            Reflect.set(it, "_lastMode", item.mode);
          }
          if (!isAlive()) {
            return;
          }
          if (res?.text) {
            showLecture(res.text, item.mode, { scroll: true });
            return;
          }
          failed(res?.error);
        } catch (error) {
          failed((error instanceof Error && error.message) || "讲解暂时没连上，请重试。");
        }
      };

      for (const item of modeButtons) {
        item.el.setAttribute("aria-pressed", "false");
        item.el.addEventListener("click", () => {
          void askMode(item);
        });
      }
      actRow.append(explainBtn, readBtn, foldBtn);
      hostContainer.append(actRow);

      if (!Reflect.get(it, "_collapsed")) {
        const mode = cachedLectureMode(it);
        if (mode && it.lectures?.[mode]) {
          showLecture(it.lectures[mode], mode, { scroll: false });
        }
      }
      return actRow;
    }

    function termMatchReviewView(
      allItems: ExamReviewItem[],
      visibleItems: ExamReviewItem[],
      material: string | undefined,
    ): HTMLDivElement {
      const terms = parseTermList(material);
      const termMap = new Map(terms.map((x) => [x.letter, x.text]));
      const examples = parseTermExamples(material).filter((x) => termMap.has(x.letter));
      const exMap = new Map(examples.map((x) => [x.letter, x.text]));
      const visibleIds = new Set(visibleItems.map((x) => x.id));
      const rows = groupTermRows(allItems, noOf);
      const wrongIdxs = allItems.map((it, idx) => (isMiss(it) ? idx : -1)).filter((x) => x >= 0);
      let inspectIdx = wrongIdxs.length > 0 ? wrongIdxs[0] : 0;

      const wrap = el("div", "pke-tm-rev-wrap");
      const board = el("div", "pke-tm is-review");

      const bank = el("div", "pke-tm-bank");
      const bankHead = el("div", "pke-tm-bank__head");
      const rangeText =
        terms.length > 0 ? `${terms[0].letter}–${terms[terms.length - 1].letter}` : "";
      const bankTitle = el("b", "", "英文术语表");
      if (rangeText) {
        bankTitle.append(el("span", "pke-tm-range pkg-num", rangeText));
      }
      const rightCount = allItems.filter((x) => x.correct).length;
      const bankStat = el("span", "pke-tm-stat", `对 ${rightCount} / ${allItems.length}`);
      bankHead.append(bankTitle, bankStat);
      const bankList = el("div", "pke-tm-bank__list");
      bank.append(bankHead, bankList);

      const right = el("div", "pke-tm-right");
      const tip = el(
        "p",
        "pke-tm-tip",
        "点击任意中文词可对照左侧英文，并在下方查看官方答案或按需点「讲给我听」/「带读+搭配」。",
      );
      const table = el("div", "pke-tm-sheet");
      const inspector = el("div", "pke-tm-inspector");
      right.append(tip, table);
      board.append(bank, right);
      wrap.append(board, inspector);

      const ansByLetter = new Map<string, Array<{ it: ExamReviewItem; idx: number }>>();
      allItems.forEach((it, idx) => {
        const a = String(it.answer || it.key || "")
          .trim()
          .toUpperCase();
        if (a) {
          const bucket = ansByLetter.get(a) ?? [];
          bucket.push({ it, idx });
          ansByLetter.set(a, bucket);
        }
      });

      const termBtns = new Map<string, HTMLButtonElement>();
      const exNodes = new Map<string, HTMLButtonElement>();
      const slotNodes: Array<{ root: HTMLDivElement }> = [];
      let hoverLetter = "";
      let hoverSlotIdx = -1;

      const syncHover = (): void => {
        for (const [L, b] of termBtns) {
          let on = hoverLetter === L;
          if (!on && hoverSlotIdx >= 0) {
            const it = allItems[hoverSlotIdx];
            const ans = String(it.answer || it.key || "")
              .trim()
              .toUpperCase();
            const giv = it.given ? String(it.given).trim().toUpperCase() : "";
            on = ans === L || giv === L;
          }
          b.classList.toggle("is-hover-link", on);
        }
        for (const [L, node] of exNodes) {
          let on = hoverLetter === L;
          if (!on && hoverSlotIdx >= 0) {
            const it = allItems[hoverSlotIdx];
            const ans = String(it.answer || it.key || "")
              .trim()
              .toUpperCase();
            const giv = it.given ? String(it.given).trim().toUpperCase() : "";
            on = ans === L || giv === L;
          }
          node.classList.toggle("is-hover-link", on);
        }
        slotNodes.forEach((s, idx) => {
          let on = hoverSlotIdx === idx;
          if (!on && hoverLetter) {
            const it = allItems[idx];
            const ans = String(it.answer || it.key || "")
              .trim()
              .toUpperCase();
            const giv = it.given ? String(it.given).trim().toUpperCase() : "";
            on = ans === hoverLetter || giv === hoverLetter;
          }
          s.root.classList.toggle("is-hover-link", on);
        });
      };

      for (const L of terms) {
        const b = btn("", "pke-tm-term");
        b.dataset.letter = L.letter;
        const k = el("kbd", "pke-tm-term__key pkg-num", L.letter);
        const en = latin(el("span", "pke-tm-term__en", L.text), L.text);
        const tag = el("em", "pke-tm-term__tag");
        const hits = ansByLetter.get(L.letter) || [];
        const exText = exMap.get(L.letter) || "";
        if (hits.length > 0) {
          const first = hits[0];
          const no = noOf.get(first.it.id);
          const pre = no !== undefined ? `${no} ` : "";
          tag.textContent = `${pre}${first.it.prompt || ""}`;
          b.classList.add(hits.every((x) => x.it.correct) ? "is-graded-right" : "is-graded-wrong");
        } else if (exText) {
          b.classList.add("is-example");
          tag.textContent = `例 ${exText}`;
        } else {
          tag.hidden = true;
        }
        b.append(k, en, tag);
        b.addEventListener("click", () => {
          const hit =
            hits[0]?.idx ??
            allItems.findIndex(
              (x) =>
                String(x.given || "")
                  .trim()
                  .toUpperCase() === L.letter,
            );
          if (hit >= 0) {
            inspectIdx = hit;
            paintReview();
          }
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
          const state = objectiveStateOf(it);
          const slotEl = el("div", "pke-tm-slot");
          slotEl.dataset.item = it.id;
          slotEl.dataset.kind = it.kind;
          slotEl.dataset.state = state;
          slotEl.setAttribute("role", "button");
          slotEl.tabIndex = 0;
          if (onlyWrong && !visibleIds.has(it.id)) {
            slotEl.classList.add("is-muted");
          }
          const ansL = String(it.answer || it.key || "")
            .trim()
            .toUpperCase();
          const givL = it.given ? String(it.given).trim().toUpperCase() : "";
          let blankText = `✗ ${givL} → ${ansL}`;
          if (it.correct) {
            blankText = `✓ ${ansL}`;
          } else if (it.blank) {
            blankText = `未填 → ${ansL}`;
          }
          slotEl.append(
            el("span", "pke-tm-blank pkg-num", blankText),
            el("span", "pke-tm-zh", it.prompt || ""),
          );
          slotEl.classList.add(`is-${state}`);
          const selectSlot = () => {
            inspectIdx = idx;
            paintReview();
          };
          slotEl.addEventListener("click", selectSlot);
          slotEl.addEventListener("pke:focus-slot", selectSlot);
          slotEl.addEventListener("keydown", (event) => {
            if (event.key === " " || event.key === "Enter") {
              event.preventDefault();
              selectSlot();
            }
          });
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
          slotNodes[idx] = { root: slotEl };
        }
        rowEl.append(slotsWrap);
        table.append(rowEl);
      }

      function renderInspector(it: ExamReviewItem): void {
        inspector.replaceChildren();
        inspector.dataset.itemId = it.id;
        const fb = el("div", "pkp-fb pke-rev-fb pke-tm-rev-fb");
        fb.dataset.kind = it.correct ? "right" : "wrong";

        const topRow = el("div", "pke-tm-rev-head");
        topRow.append(
          el("b", "pke-tm-rev-title", `第 ${noOf.get(it.id) ?? ""} 题 · ${it.prompt || ""}`),
          el("span", `pke-badge is-${objectiveStateOf(it)}`, objectiveBadgeLabel(it)),
        );
        if (wrongIdxs.length > 1) {
          const nw = btn(`下一错题 (${wrongIdxs.length})`, "pkb-link pke-tm-nextwrong", () => {
            const pos = wrongIdxs.indexOf(inspectIdx);
            inspectIdx = wrongIdxs[(pos + 1) % wrongIdxs.length];
            paintReview();
          });
          topRow.append(nw);
        }
        fb.append(topRow);

        const ansL = String(it.answer || it.key || "")
          .trim()
          .toUpperCase();
        const ansEn = termMap.get(ansL);
        const givL = it.given ? String(it.given).trim().toUpperCase() : "";
        const givEn = termMap.get(givL);
        const k = el("p", "pkp-fb__key");
        k.append(
          el("small", "", "官方答案"),
          el("b", "", ansEn ? `${ansL} — ${ansEn}` : it.key || ansL),
        );
        if (!it.correct && !it.blank && givL) {
          k.append(
            el("span", "pke-rev-yours", `　·　你填了：${givEn ? `${givL} — ${givEn}` : givL}`),
          );
        }
        fb.append(k);
        if (it.why) {
          const w = el("p", "pkp-fb__why");
          w.append(el("small", "", "官方解析"), doc.createTextNode(it.why));
          fb.append(w);
        }

        attachExplainControls(
          it,
          fb,
          () => inspector.isConnected && inspector.dataset.itemId === it.id,
        );
        inspector.append(fb);
      }

      function paintReview(): void {
        const curIt = allItems[inspectIdx] || allItems[0];
        if (!curIt) {
          return;
        }
        const ansL = String(curIt.answer || curIt.key || "")
          .trim()
          .toUpperCase();
        const givL = !curIt.correct && curIt.given ? String(curIt.given).trim().toUpperCase() : "";
        for (const [L, b] of termBtns) {
          b.classList.toggle("is-linked", L === ansL);
          b.classList.toggle("is-linked-wrong", Boolean(givL) && L === givL);
        }
        slotNodes.forEach((s, idx) => s.root.classList.toggle("is-inspect", idx === inspectIdx));
        renderInspector(curIt);
        syncHover();
      }

      paintReview();
      return wrap;
    }

    function reviewItemView(
      it: ExamReviewItem,
      partLetters: readonly string[] | null,
    ): HTMLElement {
      const box = el("article", "pke-item is-review-item");
      const state = itemStateOf(it);
      box.dataset.item = it.id;
      box.dataset.kind = it.kind;
      box.dataset.state = state;

      const noCol = el("div", "pke-item__side");
      noCol.append(el("span", "pke-item__no pkg-num", String(noOf.get(it.id) ?? "")));
      const badgeText = it.subjective
        ? `${fmtScore(it.grade?.score ?? 0)}/${fmtScore(it.points ?? 0)}`
        : objectiveBadgeLabel(it);
      noCol.append(el("span", `pke-badge is-${state}`, badgeText));

      const main = el("div", "pke-item__main");
      const prompt = String(it.prompt || "").replace(/^\(听录音选答案\)$/, "");
      let reviewWritingForm: ExamReviewWritingFormHandle | null = null;
      if (prompt) {
        if (it.kind === "writing") {
          reviewWritingForm = createWritingForm(prompt, {
            interactive: true,
            readOnly: true,
            value: it.blank ? "" : String(it.given || ""),
          });
          main.append(reviewWritingForm.node);
        } else {
          const p = latin(el("p", "pke-item__q"), prompt);
          p.textContent = prompt;
          if (it.base) {
            p.append(el("span", "pke-base", `（${it.base}）`));
          }
          main.append(p);
        }
      }

      if (it.options) {
        const ol = el("div", "pke-opts is-review");
        const givenIdx =
          it.given !== null &&
          it.given !== undefined &&
          it.given !== "" &&
          Number.isInteger(Number(it.given))
            ? Number(it.given)
            : -1;
        const altSet = new Set(Array.isArray(it.alt) ? it.alt : []);
        it.options.forEach((optText, k) => {
          const row = el("div", "pke-opt is-static");
          const isAns = k === it.answer || altSet.has(k);
          const isPicked = k === givenIdx;
          if (isAns) {
            row.classList.add("is-answer");
          }
          if (isPicked && !isAns) {
            row.classList.add("is-wrong");
          }
          if (isPicked) {
            row.classList.add("is-picked");
          }
          row.append(
            el("i", "", LETTERS[k] || String(k + 1)),
            latin(el("span", "", optText), optText),
          );
          if (isAns) {
            row.append(el("em", "pke-opt__tag is-ans", isPicked ? "你的选择 · 正确" : "正确答案"));
          } else if (isPicked) {
            row.append(el("em", "pke-opt__tag is-bad", "你的选择"));
          }
          ol.append(row);
        });
        main.append(ol);
      } else if (it.kind === "term-match") {
        const row = el("div", "pke-letters is-review");
        const givenL = it.given ? String(it.given).trim().toUpperCase() : "";
        for (const L of partLetters || [...LETTERS]) {
          const b = el("span", "pke-letter is-static", L);
          if (L === it.answer) {
            b.classList.add("is-answer");
          }
          if (L === givenL && L !== it.answer) {
            b.classList.add("is-wrong");
          }
          if (L === givenL) {
            b.classList.add("is-picked");
          }
          row.append(b);
        }
        main.append(row);
      } else if (it.kind === "writing" && reviewWritingForm?.hasForm) {
        // Writing form slots already render the read-only answers inline.
      } else {
        const mine = el("div", "pke-rev-mine");
        mine.append(
          el("small", "", "你的作答"),
          el("p", it.blank ? "is-empty" : "", it.blank ? "（未作答）" : String(it.given ?? "")),
        );
        main.append(mine);
      }

      const fb = el("div", "pkp-fb pke-rev-fb");
      fb.dataset.kind = it.subjective || it.correct ? "right" : "wrong";
      if (it.subjective && it.grade) {
        const gHead = el("p", "pkp-fb__key");
        gHead.append(
          el("small", "", "阅卷得分"),
          el("b", "pkg-num", `${fmtScore(it.grade.score)} / ${fmtScore(it.grade.max)} 分`),
        );
        fb.append(gHead);
        if (it.grade.reason) {
          const gr = el("p", "pkp-fb__why");
          gr.append(el("small", "", "评分理由"), doc.createTextNode(it.grade.reason));
          fb.append(gr);
        }
        if (it.reference) {
          const ref = el("details", "pkp-fb__ref");
          ref.open = true;
          ref.append(el("summary", "", "参考答案 / 范文"), el("p", "", it.reference));
          fb.append(ref);
        }
      } else {
        const k = el("p", "pkp-fb__key");
        k.append(el("small", "", "官方答案"), el("b", "", it.key || ""));
        if (!it.correct && !it.blank && it.givenText) {
          k.append(el("span", "pke-rev-yours", `　·　你填了：${it.givenText}`));
        }
        fb.append(k);
        if (it.why) {
          const w = el("p", "pkp-fb__why");
          w.append(el("small", "", "官方解析"), doc.createTextNode(it.why));
          fb.append(w);
        }
        if (it.script) {
          const s = el("p", "pkp-fb__why");
          s.append(el("small", "", "录音原文"), doc.createTextNode(it.script));
          fb.append(s);
        }
      }

      attachExplainControls(it, fb, () => fb.isConnected);
      main.append(fb);
      box.append(noCol, main);
      return box;
    }

    function show(i: number): void {
      cur = i;
      tts.stop();
      sheet.replaceChildren();
      sheet.scrollTop = 0;
      const sec = review.sections[i];
      if (!sec) {
        return;
      }
      const secScore = (review.result?.sections || []).find((s) => s.id === sec.id);
      const secRight = sec.items.filter((it) => !it.subjective && Boolean(it.correct)).length;
      const secMiss = sec.items.filter(isMiss).length;
      const head = el("header", "pke-sec");
      const objectiveStat = sec.items.some((x) => !x.subjective)
        ? `（对 ${secRight} · 错/未答 ${secMiss}）`
        : "";
      const subText = secScore
        ? `${PART_ZH[sec.id] || ""} · 得 ${fmtScore(secScore.score)} / ${fmtScore(secScore.max)} 分${objectiveStat}`
        : `${PART_ZH[sec.id] || ""}`;
      head.append(
        el("small", "pkb-kicker", `PART ${ROMAN[i] ?? i + 1} · REVIEW`),
        el("h2", "", sec.title.replace(/^Part [IVX]+\s*/, "")),
        el("p", "pke-sec__zh", subText),
      );
      sheet.append(head);

      if (audio && sec.id === "listening") {
        sheet.append(makeRecordBar(audio, "听力原录音 · 边听边对照原文"));
      }

      const notes = String(sec.instructions || "").split("；");
      const parts: Array<{ id: string; items: ExamReviewItem[] }> = [];
      for (const it of sec.items) {
        let p = parts.find((x) => x.id === it.part);
        if (!p) {
          p = { id: it.part, items: [] };
          parts.push(p);
        }
        p.items.push(it);
      }

      let shownCount = 0;
      parts.forEach((p, pi) => {
        const visible = onlyWrong ? p.items.filter(isMiss) : p.items;
        if (visible.length === 0) {
          return;
        }
        shownCount += visible.length;
        const g = el("section", "pke-part");
        const ph = el("div", "pke-part__head");
        const note = (sec.parts || []).find((x) => x.id === p.id)?.note ?? notes[pi] ?? "";
        ph.append(el("b", "pkg-num", partLabelOf(p.id)), el("span", "", note));
        g.append(ph);
        const first = p.items[0];
        if (first.kind === "term-match") {
          g.append(termMatchReviewView(p.items, visible, first.material));
        } else {
          if (first.material) {
            const m = el("div", "pke-material");
            m.textContent = first.material;
            latin(m, first.material);
            g.append(m);
          }
          for (const it of visible) {
            g.append(reviewItemView(it, null));
          }
        }
        sheet.append(g);
      });

      if (shownCount === 0) {
        const empty = el(
          "p",
          "pke-notice",
          onlyWrong
            ? "这一部分没有错题，全部答对啦。可以切到「看整卷」浏览全部题目，或点其他部分。"
            : "本套卷暂无该部分题目。",
        );
        sheet.append(empty);
      }

      const foot = el("footer", "pke-foot");
      if (i > 0) {
        foot.append(btn(`← PART ${ROMAN[i - 1] ?? i}`, "pks-pull pke-nav", () => show(i - 1)));
      }
      foot.append(el("span"));
      if (i < review.sections.length - 1) {
        foot.append(btn(`PART ${ROMAN[i + 1] ?? i + 2} →`, "pks-pull pke-nav", () => show(i + 1)));
      } else {
        foot.append(
          btn("回成绩总览", "pkg-btn", () => {
            close();
            onReport?.();
          }),
        );
      }
      sheet.append(foot);
      refreshCard();
    }

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.stopPropagation();
        if (!event.defaultPrevented) {
          event.preventDefault();
          close();
          onReport?.();
        }
      }
    };
    hall.addEventListener("keydown", onKey, true);

    function close(): void {
      if (closed) {
        return;
      }
      closed = true;
      tts.stop();
      try {
        audio?.pause();
      } catch {
        // Ignore audio pause errors during teardown.
      }
      hall.remove();
      delete r.dataset.exam;
    }

    syncFilter();
    if (jumpId) {
      jumpTo(jumpId);
    } else {
      const startIdx = onlyWrong
        ? review.sections.findIndex((s) => s.items.some(isMiss))
        : review.sections.findIndex((s) => s.items.length > 0);
      show(Math.max(startIdx, 0));
    }
    sheet.tabIndex = -1;
    sheet.focus({ preventScroll: true });
    return {
      close,
      escape: () => {
        close();
        onReport?.();
      },
    };
  }

  function report(
    host: HTMLElement,
    result: ExamResultSummary,
    { onReview, onMap, onHunt, onAgain }: ExamReportCallbacks,
  ): HTMLElement {
    const box = el("section", "pke-report");
    const head = el("div", "pke-report__head");
    const big = el("div", "pke-score");
    big.append(
      el("small", "pkb-kicker", result.title ? `SCORE · ${result.title}` : "SCORE"),
      el("b", "pkg-num", fmtScore(result.score)),
      el("span", "pkg-num", "/ 100"),
    );
    let verdict = `离及格线还差 ${fmtScore(60 - result.score)} 分`;
    if (result.score >= 70) {
      verdict = "稳过线以上";
    } else if (result.score >= 60) {
      verdict = "过了及格线，离稳过线还差一点";
    }
    const line = el("div", "pke-line");
    const bar = el("div", "pke-line__bar");
    const fill = el("i");
    fill.style.transform = `scaleX(${Math.min(100, result.score) / 100})`;
    bar.append(fill);
    for (const [v, label] of [
      [60, "及格 60"],
      [70, "稳过 70"],
    ] as const) {
      const m = el("span", "pke-line__mark");
      m.style.left = `${v}%`;
      m.append(el("em", "pkg-num", label));
      bar.append(m);
    }
    const sum = result.summary;
    const sumText = sum ? ` · 客观题 对 ${sum.right} / 错 ${sum.wrong} / 未答 ${sum.blank}` : "";
    line.append(
      bar,
      el("p", "", `${verdict} · 预估分 ${fmtScore(result.predicted ?? result.score)}${sumText}`),
    );
    head.append(big, line);
    box.append(head);

    const misses = result.explained || [];
    if (onReview) {
      const quick = el("div", "pke-report__quick");
      quick.append(
        btn("预览整卷 & 挑题解析", "pkg-btn pke-rev-launch", () => onReview({ filter: "all" })),
        ...(misses.length > 0
          ? [
              btn(`只看错题解析（${misses.length} 题）`, "pks-pull pke-nav", () =>
                onReview({ filter: "wrong" }),
              ),
            ]
          : []),
        el(
          "span",
          "pke-report__hint",
          "全部标准答案和官方解析已就绪，进整卷后想听哪题再点「讲给我听」或「带读+搭配」。",
        ),
      );
      box.append(quick);
    }

    const rows = el("div", "pke-rows");
    (result.sections || []).forEach((s, i) => {
      const r = el("div", "pke-row");
      const b = el("div", "pke-row__bar");
      const f = el("i");
      f.style.transform = `scaleX(${s.max ? s.score / s.max : 0})`;
      b.append(f);
      r.append(
        el("small", "pkb-kicker", `PART ${ROMAN[i] ?? i + 1}`),
        el("b", "", PART_ZH[s.id] || s.id),
        b,
        el("em", "pkg-num", `${fmtScore(s.score)} / ${fmtScore(s.max)}`),
      );
      if (s.crit) {
        r.dataset.crit = "1";
      }
      rows.append(r);
    });
    box.append(rows);

    const notes = Object.entries(result.notes || {});
    if (misses.length > 0) {
      const block = el("div", "pke-misses");
      block.append(
        el(
          "small",
          "pkb-kicker",
          `ANSWER KEY · 错题与未答（${misses.length} 题，点任意一题直接进卷精讲）`,
        ),
      );
      for (const m of misses) {
        const it = el("article", "pke-miss");
        const topRow = el("div", "pke-miss__top");
        const prefix = m.no ? `第 ${m.no} 题` : (m.section && PART_ZH[m.section]) || "这题";
        topRow.append(el("b", "", `${prefix}${m.blank ? " · 未答" : ""}`));
        if (onReview && m.id) {
          const jumpId = m.id;
          topRow.append(
            btn("进卷看解析 →", "pkb-link pke-miss__go", () => onReview({ filter: "all", jumpId })),
          );
        }
        it.append(topRow);
        if (m.stem) {
          it.append(el("p", "", m.stem));
        }
        if (m.yours) {
          it.append(el("p", "", `你的答案：${m.yours}`));
        }
        it.append(el("p", "pke-miss__key", `标准答案：${m.standard}`));
        if (m.text) {
          it.append(el("p", "pke-miss__why", m.text));
        }
        block.append(it);
      }
      box.append(block);
    }

    if (notes.length > 0) {
      const n = el("div", "pke-notes");
      n.append(el("small", "pkb-kicker", "MARKER’S NOTES"));
      for (const [id, v] of notes) {
        const it = el("div", "pke-note");
        it.append(
          el("b", "", id.startsWith("writing") ? "作文" : "翻译段落"),
          el("em", "pkg-num", `${fmtScore(v.score)} 分`),
        );
        if (v.standard) {
          it.append(el("p", "pke-miss__key", `参考答案：${v.standard}`));
        }
        it.append(el("p", "", v.reason || ""));
        if (v.source === "local") {
          it.append(el("small", "", "可在整卷预览中对照参考答案，或点击「讲给我听」细看"));
        }
        n.append(it);
      }
      box.append(n);
    }

    if (result.review?.text) {
      const rv = el("blockquote", "pke-review");
      rv.append(el("p", "", result.review.text), el("cite", "", "— 碧琪"));
      box.append(rv);
    }

    const act = el("div", "pke-report__act");
    const mons = (result.monstersSpawned || []).length;
    const rawReturn = desk()?.pane?.()?.state?.returnView;
    const backView = rawReturn && rawReturn !== "gameexam" ? rawReturn : "today";
    const backName = desk()?.backName?.(backView) || "返回";
    if (onReview) {
      act.append(btn("预览整卷 & 挑题解析", "pkg-btn", () => onReview({ filter: "all" })));
    }
    if (mons > 0) {
      act.append(
        el("span", "pke-mons", `${mons} 道错题变成了错题怪，回到了地图上`),
        btn("去地图看看", "pks-pull pke-nav", onMap),
        btn("去讨伐", "pks-pull pke-nav", onHunt),
      );
    }
    act.append(
      btn("回考场选卷", "pkb-link", onAgain),
      btn(backName, "pkb-link", () => desk()?.go?.(backView)),
    );
    box.append(act);
    host.append(box);
    return box;
  }

  return { openReview, report };
}
