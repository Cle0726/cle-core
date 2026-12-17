/**
 * K6 game-lecture: Study Desk model explanation renderer (6-section template
 * with legacy slash-gloss fallback), lecture font-size control, and feedback
 * card explanation trigger controller.
 *
 * Ported 1:1 from super-pinkie `ui/injections/laolao-game-lecture.js`.
 * Self-contained: does not depend on question banks, exams, or gateway.
 */

export const LECTURE_SIZE_KEY = "pinkie-lecture-size";

const GLOSS =
  /([A-Za-z][A-Za-z0-9'’.-]*)\s*([\u4e00-\u9fff][^（(\n/／]{0,24}?)\s*[（(]([^）)\n]{1,40})[）)]/g;
const WORD_ROW =
  /^((?:[A-Za-z][A-Za-z0-9'’.-]*|\d+(?:[.,-]\d+)*(?:st|nd|rd|th|%|km|m)?))\s+([\u4e00-\u9fff][^\s]*)\s+(.+)$/;
const PHRASE_ROW =
  /^([A-Za-z][A-Za-z0-9'’.-]*(?:\s+[A-Za-z0-9'’.-]+)*)\s+([\u4e00-\u9fff][^\s]*)\s+(.+)$/;
const MEMO_SPLIT =
  /\s*[|｜]\s*(?:(?:谐音|画面|拆词|词根|场景)?(?:快速)?(?:记忆|联想|速记|巧记|记)(?:法)?)\s*[:：]?\s*|\s*[|｜]\s+/;
const MEMO_LINE =
  /^(?:↳|->|→)?\s*(?:(?:谐音|画面|拆词|词根|场景)?(?:快速)?(?:记忆|联想|速记|巧记|记)(?:法)?)\s*[:：]\s*(.+)$/;
const TAUTOLOGY_MEMO =
  /^[A-Za-z][A-Za-z\s-]{0,20}(?:就是|指|是|＝|=)\s*["“”']?[\u4e00-\u9fff]{1,5}["“”']?$/;
const SEC_HEAD =
  /^(先看选项识考点|回题干秒杀|审题与扣分点|审题与格式要件|逐词带读|全文逐词带读|范文逐词带读|一块块大白话|逐句精讲与拆译|逐句拆译|范文逐句拆译|四个选项逐词扫|选项逐词扫|送分搭配|核心高频搭配|写作万能模板与搭配|B级固定搭配扩展|B级搭配扩展|固定搭配扩展|扩展搭配)(?:\s*[（(][^）)\n]{1,30}[）)])?\s*[:：]?$/;
const SENT_HEAD = /^(第\s*\d+\s*句(?:\s*[:：].*)?|Sentence\s*\d+(?:\s*[:：].*)?)$/i;
const REF_LINE = /^(完整官方译文|完整官方范文|官方参考译文|官方参考范文)\s*[:：]\s*(.+)$/;
const PIT_LINE = /^(?:⚠️\s*)?(避坑|注意|易错点?)\s*[:：]\s*(.+)$/;
const PIN_LINE = /^(?:⚠️\s*)?一句话钉牢\s*[:：]?\s*(.*)$/;

type SectionKind = "words" | "opts" | "chunks" | "prose";

interface ParsedSection {
  title: string;
  kind: SectionKind;
  lines: string[];
}

interface ParsedLecture {
  intro: string;
  sections: ParsedSection[];
  pin: string;
}

interface GlossChunk {
  en: string;
  zh: string;
  py: string;
  index: number;
  end: number;
}

interface GlossGroup {
  start: number;
  end: number;
  chunks: GlossChunk[];
}

export interface LectureControlsStateLike {
  root?: HTMLElement | null;
}

export interface LectureControlsArgs {
  state: LectureControlsStateLike;
  el: <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ) => HTMLElementTagNameMap[K];
  button: (label: string, onClick: () => void, cls?: string) => HTMLButtonElement;
}

export interface LectureControlsApi {
  lectureSize: () => number;
  applyLectureSize: (px: number | string | null | undefined) => number;
  lectureSizeControl: () => HTMLElement;
}

export interface LectureExplainResponse {
  text?: string;
  error?: string;
}

export interface LectureExplanationArgs {
  box: Element;
  row: Element;
  makeButton: (label: string) => HTMLButtonElement;
  request: (payload: Record<string, unknown>) => Promise<LectureExplainResponse | null | undefined>;
  base: Record<string, unknown>;
  openModel: () => void;
}

export interface StudyLectureApi {
  lectureNode: (text: string) => HTMLDivElement;
  makeControls: (args: LectureControlsArgs) => LectureControlsApi;
  makeExplanation: (args: LectureExplanationArgs) => HTMLButtonElement[];
}

export interface StudyLectureOptions {
  doc?: Document;
  storage?: () => Storage | null;
}

function splitMemo(text: string): [string, string] {
  const m = String(text || "").match(MEMO_SPLIT);
  if (!m || m.index === undefined) {
    return [String(text || "").trim(), ""];
  }
  return [text.slice(0, m.index).trim(), text.slice(m.index + m[0].length).trim()];
}

function cleanHead(line: string): string {
  return String(line || "")
    .replace(/^[#*\s]+/, "")
    .replace(/[*]+$/g, "")
    .trim();
}

function syllable(raw: string): string {
  return String(raw || "")
    .trim()
    .split(/[\s·・]+/)
    .filter(Boolean)
    .join("·");
}

function dropCue(text: string): string {
  return String(text || "")
    .replace(/(?:^|\n)\s*带读\s*[:：]\s*(?=\n|$)/g, "\n")
    .replace(/带读\s*[:：]\s*$/g, "")
    .trim();
}

function stripWholeCue(text: string): string {
  return String(text || "")
    .replace(/^(?:整句(?:通译|翻译|译文)?|中文(?:翻译|译文)?|译文|翻译)\s*[:：]\s*/, "")
    .trim();
}

function sectionKindForTitle(title: string): SectionKind {
  if (/逐词带读/.test(title)) {
    return "words";
  }
  if (/选项逐词扫/.test(title)) {
    return "opts";
  }
  if (/一块块大白话|逐句/.test(title)) {
    return "chunks";
  }
  return "prose";
}

function parseStructured(src: string): ParsedLecture | null {
  const rawLines = src.split(/\n/);
  const intro: string[] = [];
  const sections: ParsedSection[] = [];
  const pin: string[] = [];
  let cur: ParsedSection | null = null;
  let inPin = false;
  for (const raw of rawLines) {
    const line = raw.trim();
    const head = cleanHead(line);
    const hm = head.match(SEC_HEAD);
    if (hm) {
      inPin = false;
      const title = hm[1];
      cur = { title, kind: sectionKindForTitle(title), lines: [] };
      sections.push(cur);
      continue;
    }
    const pm = head.match(PIN_LINE);
    if (pm) {
      inPin = true;
      if (pm[1].trim()) {
        pin.push(pm[1].trim());
      }
      continue;
    }
    if (inPin) {
      if (line) {
        pin.push(line);
      }
    } else if (cur) {
      cur.lines.push(line);
    } else {
      intro.push(line);
    }
  }
  if (sections.length === 0) {
    return null;
  }
  return {
    intro: intro.join("\n").trim(),
    sections,
    pin: pin.join("\n").trim(),
  };
}

function glossRun(src: string): GlossGroup | null {
  const cue = src.match(/(?:^|\n)\s*带读\s*[:：]\s*/);
  const offset = cue && cue.index !== undefined ? cue.index + cue[0].length : 0;
  const sub = src.slice(offset);
  const hits: GlossChunk[] = [];
  for (const m of sub.matchAll(GLOSS)) {
    const idx = m.index ?? 0;
    hits.push({
      en: m[1].trim(),
      zh: m[2].trim(),
      py: syllable(m[3]),
      index: offset + idx,
      end: offset + idx + m[0].length,
    });
  }
  const groups: GlossGroup[] = [];
  for (const hit of hits) {
    const prev = groups[groups.length - 1];
    const between = prev ? src.slice(prev.end, hit.index) : "";
    if (prev && /[/／]/.test(between) && /^[\s/／,，.。;；]+$/.test(between)) {
      prev.chunks.push(hit);
      prev.end = hit.end;
    } else {
      groups.push({ start: hit.index, end: hit.end, chunks: [hit] });
    }
  }
  return groups.find((g) => g.chunks.length >= 2) || null;
}

function isWholeLine(text: string): boolean {
  const cleanText = stripWholeCue(text);
  return (
    (cleanText.match(/[\u4e00-\u9fff]/g) || []).length >= 5 &&
    (cleanText.match(/[A-Za-z]/g) || []).length <= 6
  );
}

export function normalizeLectureSize(px: unknown): number {
  const n = Number(px);
  if (px !== null && px !== undefined && px !== "" && Number.isFinite(n)) {
    return Math.min(48, Math.max(18, Math.round(n / 2) * 2));
  }
  return 26;
}

interface ExplanationModeEntry {
  id: "full" | "read";
  label: string;
  retry: string;
  loading: string;
  button: HTMLButtonElement;
}

function buttonLabelFor(
  item: ExplanationModeEntry,
  leader: ExplanationModeEntry | undefined,
  pending: boolean,
  failure: boolean,
): string {
  if (leader !== item) {
    return item.label;
  }
  if (failure) {
    return item.retry;
  }
  if (pending) {
    return item.loading;
  }
  return item.label;
}

export function createStudyLecture(options: StudyLectureOptions = {}): StudyLectureApi {
  const doc = options.doc ?? document;
  const getStorage =
    options.storage ??
    (() => {
      try {
        return typeof localStorage === "undefined" ? null : localStorage;
      } catch {
        return null;
      }
    });

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };

  const appendMemo = (row: HTMLElement | null, memo: string): void => {
    const cleanMemo = String(memo || "")
      .replace(/^(?:(?:快速)?记忆法?|速记|巧记|记)\s*[:：]\s*/, "")
      .trim();
    if (!cleanMemo || !row || TAUTOLOGY_MEMO.test(cleanMemo)) {
      return;
    }
    row.classList.add("has-memo");
    const note = el("span", "pkp-memo");
    note.append(el("em", "pkp-memo__tag", "记"), doc.createTextNode(cleanMemo));
    row.append(note);
  };

  const appendLines = (node: HTMLElement, text: string): number => {
    const lines = String(text || "")
      .split(/\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    lines.forEach((line, idx) => {
      if (idx > 0) {
        node.append(doc.createElement("br"));
      }
      node.append(doc.createTextNode(line));
    });
    return lines.length;
  };

  function lectureNode(text: string): HTMLDivElement {
    const src = String(text || "")
      .replace(/\r\n/g, "\n")
      .trim();
    const box = el("div", "pkp-fb__lecture pkp-lecture");
    const structured = parseStructured(src);
    if (structured) {
      if (structured.intro) {
        const introLines = structured.intro
          .split(/\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        const leadLines: string[] = [];
        for (const line of introLines) {
          const rm = line.match(REF_LINE);
          if (rm) {
            if (leadLines.length > 0) {
              const lead = el("p", "pkp-lead pkp-say");
              appendLines(lead, leadLines.join("\n"));
              box.append(lead);
              leadLines.length = 0;
            }
            const refBox = el("div", "pkp-refbox");
            refBox.append(el("small", "", rm[1]), el("p", "pkp-p", rm[2].trim()));
            box.append(refBox);
          } else {
            leadLines.push(line);
          }
        }
        if (leadLines.length > 0) {
          const lead = el("p", "pkp-lead pkp-say");
          appendLines(lead, leadLines.join("\n"));
          box.append(lead);
        }
      }
      for (const sec of structured.sections) {
        const wrap = el("section", "pkp-sec");
        wrap.dataset.kind = sec.kind;
        wrap.append(el("h4", "pkp-sec__title", sec.title));
        const body = sec.lines.join("\n").trim();
        if (!body) {
          continue;
        }
        if (sec.kind === "words" || sec.kind === "opts") {
          const list = el("div", "pkp-wlist");
          const rowRe = sec.kind === "words" ? WORD_ROW : PHRASE_ROW;
          let lastRow: HTMLDivElement | null = null;
          for (const line of sec.lines.filter(Boolean)) {
            if (SENT_HEAD.test(cleanHead(line))) {
              list.append(el("h5", "pkp-sent-head", cleanHead(line)));
              lastRow = null;
              continue;
            }
            const ml = line.match(MEMO_LINE);
            if (ml && lastRow) {
              appendMemo(lastRow, ml[1]);
              continue;
            }
            const hit = line.includes("✅");
            const [core, memo] = splitMemo(line.replace(/✅/g, "").trim());
            const wm = core.match(rowRe);
            if (wm) {
              const row = el("div", "pkp-wrow");
              if (hit) {
                row.classList.add("is-hit");
              }
              row.append(
                el("b", "pkp-en", wm[1].trim()),
                el("span", "pkp-py", wm[2].trim()),
                el("span", "pkp-zh", wm[3].trim() + (hit ? " ✅" : "")),
              );
              appendMemo(row, memo);
              list.append(row);
              lastRow = row;
            } else {
              list.append(el("p", "pkp-p", line));
              lastRow = null;
            }
          }
          wrap.append(list);
        } else if (sec.kind === "chunks") {
          let blist: HTMLDivElement | null = null;
          const ensureBlist = (): HTMLDivElement => {
            if (!blist) {
              blist = el("div", "pkp-blist");
              wrap.append(blist);
            }
            return blist;
          };
          for (const line of sec.lines.filter(Boolean)) {
            if (SENT_HEAD.test(cleanHead(line))) {
              blist = null;
              wrap.append(el("h5", "pkp-sent-head", cleanHead(line)));
              continue;
            }
            if (/^(?:整句(?:通译|翻译|译文)?|中文(?:翻译|译文)?)\s*[:：]/.test(line)) {
              blist = null;
              const whole = el("p", "pkp-whole");
              whole.append(el("small", "", "整句"), doc.createTextNode(stripWholeCue(line)));
              wrap.append(whole);
              continue;
            }
            const pit = line.match(PIT_LINE);
            if (pit) {
              blist = null;
              const note = el("p", "pkp-pit");
              note.append(el("small", "", pit[1]), doc.createTextNode(pit[2].trim()));
              wrap.append(note);
              continue;
            }
            const bm = line.match(/^(.+?)\s*(?:→|->)\s*(.+)$/);
            if (bm) {
              const row = el("div", "pkp-bline");
              row.append(
                el("b", "pkp-en", bm[1].trim()),
                el("span", "pkp-arr", "→"),
                el("span", "pkp-zh", bm[2].trim()),
              );
              ensureBlist().append(row);
            } else {
              ensureBlist().append(el("p", "pkp-p", line));
            }
          }
        } else {
          for (const para of body
            .split(/\n{2,}/)
            .map((s) => s.trim())
            .filter(Boolean)) {
            const p = el("p", "pkp-p");
            appendLines(p, para);
            wrap.append(p);
          }
        }
        box.append(wrap);
      }
      if (structured.pin) {
        const pin = el("div", "pkp-pin");
        pin.append(el("small", "", "一句话钉牢"));
        const p = el("p", "pkp-p");
        appendLines(p, structured.pin);
        pin.append(p);
        box.append(pin);
      }
      return box;
    }

    const addProse = (chunk: string): void => {
      for (const block of dropCue(chunk)
        .split(/\n{2,}/)
        .map((s) => s.trim())
        .filter(Boolean)) {
        const p = el("p", "pkp-say");
        if (appendLines(p, block) > 0) {
          box.append(p);
        }
      }
    };

    const run = glossRun(src);
    if (!run) {
      const glosses = src.match(/[（(][^）)\n]{1,40}[）)]/g) || [];
      addProse(glosses.length >= 2 && /[/／]/.test(src) ? src.replace(/\s*[/／]\s*/g, "\n") : src);
      if (box.childNodes.length === 0) {
        box.append(el("p", "pkp-say", src));
      }
      return box;
    }

    addProse(src.slice(0, run.start));
    const read = el("div", "pkp-read");
    read.append(el("small", "", "带读"));
    const list = el("div", "pkp-wlist");
    for (const chunk of run.chunks) {
      const row = el("div", "pkp-wrow");
      row.append(
        el("b", "pkp-en", chunk.en),
        el("span", "pkp-py", chunk.py),
        el("span", "pkp-zh", chunk.zh),
      );
      list.append(row);
    }
    read.append(list);
    box.append(read);
    const rest = src.slice(run.end).replace(/^[\s,，.。;；！!？?]+/, "");
    const tails = dropCue(rest)
      .split(/\n{2,}/)
      .map((s) => s.trim())
      .filter(Boolean);
    tails.forEach((para, idx) => {
      const lines = para
        .split(/\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (
        idx === tails.length - 1 &&
        lines.length === 1 &&
        (/^(?:整句|中文|译文|翻译)/.test(lines[0]) || isWholeLine(lines[0]))
      ) {
        const whole = el("p", "pkp-whole");
        whole.append(el("small", "", "整句"), doc.createTextNode(stripWholeCue(lines[0])));
        box.append(whole);
      } else {
        const p = el("p", "pkp-say");
        appendLines(p, para);
        box.append(p);
      }
    });
    return box;
  }

  let size = 26;
  try {
    size = normalizeLectureSize(getStorage()?.getItem(LECTURE_SIZE_KEY));
  } catch {
    // Allow temporary session adjustments when storage is unavailable.
  }

  function makeControls({
    state,
    el: createNode,
    button,
  }: LectureControlsArgs): LectureControlsApi {
    const lectureSize = (): number => size;
    const applyLectureSize = (px: number | string | null | undefined): number => {
      size = normalizeLectureSize(px);
      state.root?.style.setProperty("--pkp-lecture", `${size}px`);
      try {
        getStorage()?.setItem(LECTURE_SIZE_KEY, String(size));
      } catch {
        // Session-only adjustment when storage quota is unavailable.
      }
      return size;
    };

    function lectureSizeControl(): HTMLElement {
      const box = createNode("section", "desk-lecture-size");
      const copy = createNode("div", "desk-lecture-size-copy");
      copy.append(
        createNode("span", "desk-model-label", "讲解字号"),
        createNode("p", "", "答题卡上的讲解。点「小」「大」或拖动，马上生效，下次还在。"),
      );
      const controls = createNode("div", "desk-lecture-size-controls");
      const slider = createNode("input");
      slider.type = "range";
      slider.min = "18";
      slider.max = "48";
      slider.step = "2";
      slider.value = String(lectureSize());
      slider.setAttribute("aria-label", "讲解字号");
      const value = createNode("b", "desk-lecture-size-value", slider.value);
      const preview = createNode("p", "desk-lecture-size-preview");
      preview.append(
        createNode("b", "", "When"),
        createNode("span", "", "温"),
        createNode("span", "", "当……时"),
      );
      const paint = (nextSize: number): void => {
        value.textContent = String(nextSize);
        slider.value = String(nextSize);
        preview.style.fontSize = `${nextSize}px`;
      };
      const set = (next: number | string): void => {
        paint(applyLectureSize(next));
      };
      const down = button("小", () => set(Number(slider.value) - 2), "desk-lecture-size-step");
      const up = button("大", () => set(Number(slider.value) + 2), "desk-lecture-size-step");
      down.setAttribute("aria-label", "讲解字号减小");
      up.setAttribute("aria-label", "讲解字号增大");
      slider.addEventListener("input", () => set(slider.value));
      controls.append(down, slider, up, value);
      box.append(copy, controls, preview);
      paint(applyLectureSize(lectureSize()));
      return box;
    }

    return { lectureSize, applyLectureSize, lectureSizeControl };
  }

  // Unlike review/persistence, this controller only owns a connected feedback card.
  function makeExplanation({
    box,
    row,
    makeButton,
    request,
    base,
    openModel,
  }: LectureExplanationArgs): HTMLButtonElement[] {
    const modes: ExplanationModeEntry[] = [
      {
        id: "full",
        label: "讲给我听",
        retry: "再讲一次",
        loading: "碧琪在按标准答案讲…",
        button: makeButton("讲给我听"),
      },
      {
        id: "read",
        label: "带读+搭配",
        retry: "重试带读",
        loading: "碧琪在准备带读和搭配…",
        button: makeButton("带读+搭配"),
      },
    ];
    const lectures = new Map<string, string>();
    let notice: HTMLParagraphElement | undefined;
    let current: HTMLDivElement | undefined;
    let active: string | undefined;
    let pending = false;

    function paintButtons(leader?: ExplanationModeEntry, failure = false): void {
      for (const item of modes) {
        item.button.disabled = pending;
        const labelEl = item.button.querySelector("span");
        if (labelEl) {
          labelEl.textContent = buttonLabelFor(item, leader, pending, failure);
        }
        item.button.setAttribute("aria-pressed", String(active === item.id));
      }
    }

    function renderLecture(text: string, mode: string): void {
      current?.remove();
      current = lectureNode(text);
      active = mode;
      current.dataset.mode = mode;
      row.before(current);
    }

    async function askMode(item: ExplanationModeEntry): Promise<void> {
      if (pending) {
        return;
      }
      notice?.remove();
      const cached = lectures.get(item.id);
      if (cached !== undefined) {
        renderLecture(cached, item.id);
        paintButtons();
        return;
      }
      pending = true;
      paintButtons(item);
      let message: string | undefined;
      try {
        const payload = { ...base, ...(item.id === "read" ? { mode: "read" } : {}) };
        const res = await request(payload);
        if (!box.isConnected) {
          return;
        }
        if (res?.text) {
          lectures.set(item.id, res.text);
          renderLecture(res.text, item.id);
        } else {
          message = res?.error || "这次没有生成讲解，请检查内置模型后重试。";
        }
      } catch (error) {
        message = (error instanceof Error && error.message) || "讲解暂时没连上，请重试。";
      } finally {
        pending = false;
      }
      if (!box.isConnected) {
        return;
      }
      paintButtons(item, Boolean(message));
      if (message) {
        notice = el("p", "pkq-fb__note", message);
        const switchModel = makeButton("切换模型");
        switchModel.addEventListener("click", openModel);
        notice.append(doc.createTextNode(" "), switchModel);
        row.before(notice);
      }
    }

    for (const item of modes) {
      item.button.addEventListener("click", () => {
        void askMode(item);
      });
    }
    paintButtons();
    return modes.map((item) => item.button);
  }

  return Object.freeze({ lectureNode, makeControls, makeExplanation });
}
