// Ported from super-pinkie/ui/injections/laolao-game-exam.js (K6-22b).
// Quiet full-screen exam hall (timer, autosave, draft, audio/TTS, submit), Babel Beast settlement,
// score report, and exam lobby.

import { createExamForms } from "./exam-forms.ts";
import { createExamHall, type ExamHallStartPayload } from "./exam-hall.ts";
import { createExamReview, type ExamReviewPayload } from "./exam-review.ts";
import { createStudyLecture } from "./game-lecture.ts";
import type {
  StudyGameAward,
  StudyModeBaseDeps,
  StudyStorageLike,
  StudyViewRuntime,
} from "./types.ts";

export const EXAM_ID = "pretco-b";

export const EXAM_PART_ZH: Record<string, string> = {
  listening: "听力",
  vocab: "词汇与结构",
  reading: "阅读",
  translation: "翻译",
  writing: "写作",
};

export const EXAM_ROMAN: readonly string[] = ["I", "II", "III", "IV", "V"];
export const EXAM_LETTERS = "ABCDEFGHIJ";

const FEMALE_VOICE_PREFS: readonly string[] = [
  "Samantha",
  "Ava",
  "Allison",
  "Susan",
  "Zoe",
  "Microsoft Aria",
  "Microsoft Jenny",
  "Google US English",
  "Karen",
  "Serena",
];

const MALE_VOICE_PREFS: readonly string[] = [
  "Alex",
  "Tom",
  "Evan",
  "Nathan",
  "Daniel",
  "Microsoft Guy",
  "Microsoft Davis",
  "Aaron",
  "Fred",
];

export interface ExamTtsSpec {
  text?: string;
  repeat?: number;
}

export interface ExamTtsVoiceLike {
  name: string;
  lang: string;
}

export interface ExamSpeechSynthesisLike {
  getVoices: () => ExamTtsVoiceLike[];
  cancel: () => void;
  speak: (utterance: ExamSpeechUtteranceLike) => void;
}

export interface ExamSpeechUtteranceLike {
  text: string;
  lang: string;
  rate: number;
  voice: ExamTtsVoiceLike | null;
  addEventListener: (event: "end" | "error", listener: () => void) => void;
}

export interface ExamTtsController {
  voices: () => ExamTtsVoiceLike[];
  pick: (gender: "f" | "m") => ExamTtsVoiceLike | null;
  stop: () => void;
  cancel: () => void;
  say: (text: string, voice: ExamTtsVoiceLike | null) => Promise<void>;
  play: (
    spec: ExamTtsSpec | null | undefined,
    onLine?: (repeatIndex: number) => void,
  ) => Promise<boolean>;
}

export interface ExamItem {
  id: string;
  part: string;
  kind: string;
  no?: number;
  points: number;
  prompt?: string;
  base?: string;
  options?: string[];
  material?: string;
  tts?: ExamTtsSpec;
}

export interface ExamSection {
  id: string;
  title: string;
  timeMin: number;
  instructions?: string;
  parts?: Array<{ id: string; note?: string }>;
  items: ExamItem[];
}

export interface ExamPaper {
  kind?: "real" | "mock" | "sim" | string;
  sections: ExamSection[];
}

export interface ExamStartPayload extends ExamHallStartPayload {
  attemptId: string;
  title?: string;
  resumed?: boolean;
  savedAt?: number;
  endsAt: number;
  answers?: Record<string, string | number>;
  paper: ExamPaper;
  audio?: { url?: string };
}

export interface ExamBossState {
  phase?: string;
  name?: string;
  hpPercent?: number;
  daysLeft?: number;
  gap?: number;
  bestPredicted?: number;
  examDate?: string;
}

export interface ExamPaperSummary {
  paperId: string;
  title: string;
  kind?: string;
  year?: number;
  month?: number;
  attempts?: number;
  best?: number | null;
  open?: boolean;
  openAttemptId?: string;
  openDone?: number;
  openRemainingMs?: number;
  openOvertime?: boolean;
  openSavedAt?: number;
  items?: number;
  lastAttemptId?: string;
  audio?: boolean;
  status?: "ready" | "generating" | "failed" | string;
  createdAt?: string | number;
}

export interface ExamRealStatus {
  state?: string;
  found?: number;
  ready?: number;
  preparing?: string;
  mounted?: boolean;
}

export interface ExamFormatInfo {
  sections?: Array<{
    id: string;
    title: string;
    points: number;
    timeMin: number;
    parts: Array<{ note: string }>;
  }>;
}

export interface ExamPapersResponse {
  papers: ExamPaperSummary[];
  real?: ExamPaperSummary[];
  realStatus?: ExamRealStatus;
  format?: ExamFormatInfo | null;
}

export interface ExamSectionResult {
  id: string;
  score: number;
  max: number;
  crit?: boolean;
}

export interface ExamExplainedMiss {
  no?: number;
  section?: string;
  stem?: string;
  yours?: string;
  standard: string;
  text?: string;
}

export interface ExamMarkerNote {
  score: number;
  standard?: string;
  reason?: string;
  source?: string;
}

export interface ExamResultPayload {
  status?: "done" | "open" | "grading" | string;
  score: number;
  predicted?: number;
  bossBefore?: { hpPercent?: number; phase?: string };
  bossAfter?: { hpPercent?: number; phase?: string };
  sections?: ExamSectionResult[];
  explained?: ExamExplainedMiss[];
  notes?: Record<string, ExamMarkerNote>;
  review?: { text?: string };
  monstersSpawned?: unknown[];
  awards?: StudyGameAward[];
}

export interface ExamRealScoreResponse {
  passed?: boolean;
  score: number;
  awards?: StudyGameAward[];
}

export interface ExamHallHandle {
  close: () => void;
  escape: () => void;
}

export interface ExamPageRuntime extends StudyViewRuntime {
  lobby: () => Promise<void>;
  begin: (paper: ExamPaperSummary, btnEl?: HTMLButtonElement | null) => Promise<void>;
  showResult: (attemptId: string, opts: { replay: boolean }) => Promise<void>;
  getHall: () => ExamHallHandle | null;
}

export interface ExamAudioLike {
  paused: boolean;
  duration: number;
  currentTime: number;
  preload: string;
  play: () => Promise<void>;
  pause: () => void;
  addEventListener: (event: string, listener: () => void) => void;
}

export interface ExamModeDeps extends StudyModeBaseDeps {
  storage?: StudyStorageLike | null;
  tts?: ExamTtsController | null;
  audioFactory?: (url: string) => ExamAudioLike;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  scheduleTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (id: ReturnType<typeof setTimeout>) => void;
  scheduleInterval?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (id: ReturnType<typeof setInterval>) => void;
  raf?: (fn: () => void) => number;
}

export function formatExamMmss(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function formatExamScore(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

export function formatExamVerdict(score: number): string {
  if (score >= 70) {
    return "稳过线以上";
  }
  if (score >= 60) {
    return "过了及格线，离稳过线还差一点";
  }
  return `离及格线还差 ${formatExamScore(60 - score)} 分`;
}

export function isPureLatinText(text: unknown): boolean {
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    const allowed =
      code <= 0x7f ||
      (code >= 0x2018 && code <= 0x201d) ||
      code === 0x2013 ||
      code === 0x2014 ||
      code === 0x2026;
    if (!allowed) {
      return false;
    }
  }
  return true;
}

export function splitTtsDialogueLines(text: string): Array<{ gender: "f" | "m"; text: string }> {
  return String(text || "")
    .split(/\n|(?=\b[WM]\s*[:：])/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((line) => ({
      gender: /^M\s*[:：]/.test(line) ? "m" : "f",
      text: line.replace(/^[WM]\s*[:：]\s*/, ""),
    }));
}

export function createExamTts(
  opts: {
    speech?: ExamSpeechSynthesisLike | null;
    createUtterance?: (text: string) => ExamSpeechUtteranceLike;
    wait?: (ms: number) => Promise<void>;
    scheduleTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  } = {},
): ExamTtsController {
  const getSpeech = (): ExamSpeechSynthesisLike | null => {
    if (opts.speech !== undefined) {
      return opts.speech;
    }
    if (typeof globalThis !== "undefined" && "speechSynthesis" in globalThis) {
      return globalThis.speechSynthesis as unknown as ExamSpeechSynthesisLike;
    }
    return null;
  };

  const makeUtterance = (text: string): ExamSpeechUtteranceLike | null => {
    if (opts.createUtterance) {
      return opts.createUtterance(text);
    }
    if (typeof SpeechSynthesisUtterance !== "undefined") {
      return new SpeechSynthesisUtterance(text) as unknown as ExamSpeechUtteranceLike;
    }
    return null;
  };

  const schedule = opts.scheduleTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const wait =
    opts.wait ??
    ((ms) =>
      new Promise<void>((r) => {
        schedule(r, ms);
      }));
  let cancelled = false;

  function voices(): ExamTtsVoiceLike[] {
    try {
      const sp = getSpeech();
      return sp ? sp.getVoices().filter((v) => /^en[-_]/i.test(v.lang)) : [];
    } catch {
      return [];
    }
  }

  function pick(gender: "f" | "m"): ExamTtsVoiceLike | null {
    const vs = voices();
    if (!vs.length) {
      return null;
    }
    const pref = gender === "m" ? MALE_VOICE_PREFS : FEMALE_VOICE_PREFS;
    for (const name of pref) {
      const found =
        vs.find((x) => x.name.includes(name) && /premium|enhanced/i.test(x.name)) ||
        vs.find((x) => x.name.includes(name));
      if (found) {
        return found;
      }
    }
    return vs.find((v) => /en-US/i.test(v.lang)) || vs[0];
  }

  function stop(): void {
    try {
      getSpeech()?.cancel();
    } catch {
      // Ignore speech cancellation error
    }
  }

  function cancel(): void {
    cancelled = true;
    stop();
  }

  function say(text: string, voice: ExamTtsVoiceLike | null): Promise<void> {
    return new Promise((res) => {
      try {
        const sp = getSpeech();
        const u = makeUtterance(text);
        if (!sp || !u) {
          res();
          return;
        }
        let settled = false;
        const done = () => {
          if (!settled) {
            settled = true;
            res();
          }
        };
        u.lang = "en-US";
        u.rate = 0.9;
        if (voice) {
          u.voice = voice;
        }
        u.addEventListener("end", done);
        u.addEventListener("error", done);
        sp.speak(u);
        schedule(done, 4000 + text.length * 120);
      } catch {
        res();
      }
    });
  }

  async function play(
    spec: ExamTtsSpec | null | undefined,
    onLine?: (repeatIndex: number) => void,
  ): Promise<boolean> {
    stop();
    cancelled = false;
    const text = String(spec?.text || "");
    if (!text || !getSpeech()) {
      return false;
    }
    const lines = splitTtsDialogueLines(text);
    const female = pick("f");
    const male = pick("m");
    const repeats = spec?.repeat || 1;
    for (let r = 0; r < repeats; r++) {
      if (r > 0) {
        await wait(1600);
      }
      for (const line of lines) {
        const who = line.gender === "m" ? male : female;
        onLine?.(r);
        await say(line.text, who);
        if (cancelled) {
          cancelled = false;
          return true;
        }
      }
    }
    return true;
  }

  return { voices, pick, stop, cancel, say, play };
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "object" && err !== null && "message" in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg) {
      return msg;
    }
  }
  return fallback;
}

export function createExamMode(deps: ExamModeDeps = {}) {
  const doc = () => deps.document ?? document;
  const now = deps.now ?? Date.now;
  const schedule = deps.scheduleTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const cancelTimer = deps.clearTimer ?? ((id) => clearTimeout(id));
  const scheduleInt = deps.scheduleInterval ?? ((fn, ms) => setInterval(fn, ms));
  const cancelInt = deps.clearIntervalFn ?? ((id) => clearInterval(id));
  const wait =
    deps.wait ??
    ((ms) =>
      new Promise<void>((r) => {
        schedule(r, ms);
      }));
  const raf =
    deps.raf ??
    ((fn) =>
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame(fn)
        : Number(schedule(fn, 0)));
  const tts = deps.tts ?? createExamTts({ wait, scheduleTimer: schedule });

  const getStorage = (): StudyStorageLike | null => {
    if (deps.storage !== undefined) {
      return deps.storage;
    }
    try {
      return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
      return null;
    }
  };

  const store = {
    get<T>(k: string): T | null {
      try {
        const raw = getStorage()?.getItem(k);
        return raw ? (JSON.parse(raw) as T) : null;
      } catch {
        return null;
      }
    },
    set(k: string, v: unknown): void {
      try {
        getStorage()?.setItem(k, JSON.stringify(v));
      } catch {
        // Private browsing or quota full
      }
    },
    del(k: string): void {
      try {
        getStorage()?.removeItem(k);
      } catch {
        // Ignore storage error
      }
    },
  };

  const getRoot = (): HTMLElement | null =>
    deps.desk?.rootElement?.() ?? doc().getElementById("pinkie-study-desk");

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc().createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };

  const btn = (
    label: string,
    cls?: string,
    onClick?: (event: MouseEvent) => void,
  ): HTMLButtonElement => {
    const b = el("button", cls, label);
    b.type = "button";
    if (onClick) {
      b.addEventListener("click", onClick);
    }
    return b;
  };

  const formatClock = (t: number): string =>
    new Date(t).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });

  const makeAudio = (url: string): ExamAudioLike | null => {
    if (deps.audioFactory) {
      return deps.audioFactory(url);
    }
    if (typeof Audio !== "undefined") {
      return new Audio(url) as unknown as ExamAudioLike;
    }
    return null;
  };

  function recordBar(
    aud: ExamAudioLike,
    subtitle = "听力原录音 · 和考场里放的一样",
  ): HTMLDivElement {
    const bar = el("div", "pke-record");
    bar.dataset.on = aud.paused ? "" : "1";
    const b = btn("", "pke-play");
    b.setAttribute("aria-label", "播放原录音");
    const icon = () => {
      b.innerHTML = aud.paused
        ? '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 5v14l12-7z" fill="currentColor"/></svg>'
        : '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>';
      b.setAttribute("aria-label", aud.paused ? "播放原录音" : "暂停");
    };
    const meta = el("div", "pke-record__meta");
    meta.append(el("small", "pkb-kicker", "ORIGINAL RECORDING"), el("b", "", subtitle));
    const track = el("div", "pke-record__track");
    const fill = el("i");
    track.append(fill);
    track.setAttribute("role", "slider");
    track.setAttribute("aria-label", "录音进度");
    track.tabIndex = 0;
    const time = el("span", "pke-record__time pkg-num", "00:00 / --:--");
    const paint = () => {
      const d = aud.duration;
      fill.style.transform = `scaleX(${Number.isFinite(d) && d > 0 ? aud.currentTime / d : 0})`;
      time.textContent = `${formatExamMmss(aud.currentTime * 1000)} / ${Number.isFinite(d) ? formatExamMmss(d * 1000) : "--:--"}`;
      track.setAttribute("aria-valuenow", String(Math.round(aud.currentTime)));
      bar.dataset.on = aud.paused ? "" : "1";
      icon();
    };
    b.addEventListener("click", () => {
      if (aud.paused) {
        void aud.play().catch(() => {
          time.textContent = "录音放不了，请检查声音输出";
        });
      } else {
        aud.pause();
      }
    });
    const seek = (x: number) => {
      const rect = track.getBoundingClientRect();
      if (Number.isFinite(aud.duration) && rect.width > 0) {
        aud.currentTime = Math.max(0, Math.min(1, (x - rect.left) / rect.width)) * aud.duration;
      }
    };
    track.addEventListener("pointerdown", (e) => {
      seek(e.clientX);
      track.setPointerCapture?.(e.pointerId);
      const mv = (ev: PointerEvent) => seek(ev.clientX);
      track.addEventListener("pointermove", mv);
      track.addEventListener("pointerup", () => track.removeEventListener("pointermove", mv), {
        once: true,
      });
    });
    track.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        aud.currentTime = Math.max(0, aud.currentTime + (e.key === "ArrowRight" ? 5 : -5));
      }
    });
    for (const ev of ["timeupdate", "play", "pause", "loadedmetadata", "ended"]) {
      aud.addEventListener(ev, () => {
        if (bar.isConnected) {
          paint();
        }
      });
    }
    aud.addEventListener("error", () => {
      if (bar.isConnected) {
        time.textContent = "录音没加载上（重开考场会重新取）";
        bar.dataset.err = "1";
      }
    });
    paint();
    bar.append(b, meta, track, time);
    return bar;
  }

  function examViews() {
    const game = deps.game;
    if (!game) {
      throw new Error("考场打不开");
    }
    const common = {
      doc: doc(),
      G: () => game,
      desk: () => deps.desk,
      root: getRoot,
      el,
      btn,
      PART_ZH: EXAM_PART_ZH,
      ROMAN: EXAM_ROMAN,
      LETTERS: EXAM_LETTERS,
      fmtScore: formatExamScore,
      latin: <T extends HTMLElement>(node: T, text: string) => {
        if (isPureLatinText(text)) {
          node.lang = "en";
        }
        return node;
      },
      makeRecordBar: recordBar,
      ...createExamForms({ doc: doc(), el, btn, LETTERS: EXAM_LETTERS }),
    };
    const open = createExamHall({
      ...common,
      now,
      store,
      mmss: formatExamMmss,
      clock: formatClock,
      tts: {
        stop: tts.stop,
        play: (spec, onLine) => tts.play(spec && typeof spec === "object" ? spec : null, onLine),
      },
      startTimers({ autoSave, tick }) {
        const saveId = scheduleInt(autoSave, 15000);
        const tickId = scheduleInt(tick, 1000);
        return () => {
          cancelInt(saveId);
          cancelInt(tickId);
        };
      },
    });
    const review = createExamReview({
      ...common,
      tts,
      renderLectureNode: createStudyLecture({ doc: doc() }).lectureNode,
    });
    return { open, ...review };
  }

  function openHall(opts: {
    start: ExamStartPayload;
    onDone?: (attemptId: string, timeUp: boolean) => void;
    onLeave?: () => void;
  }): ExamHallHandle | undefined {
    // Current servers track active time, including an explicit zero on resume.
    // Older servers supply only an absolute deadline and expect incremental answer patches.
    if (typeof opts.start.remainingMs === "number" || typeof opts.start.durationMs === "number") {
      return examViews().open(opts);
    }
    const { start, onDone, onLeave } = opts;
    const r = getRoot();
    if (!r) {
      return undefined;
    }
    const paper = start.paper;
    const attemptId = start.attemptId;
    const draftKey = `pinkie.exam.draft.${attemptId}`;
    type AnswerPatch = Record<string, string | number | null>;
    type Draft = {
      answers?: Record<string, string | number>;
      pending?: AnswerPatch;
      flags?: string[];
      at?: number;
    };
    const savedDraft = store.get<Draft>(draftKey);
    // exam.save merges by key. Only legacy drafts need a timestamp comparison:
    // a newer server save on another question cannot acknowledge our pending edits.
    const newer = (savedDraft?.at ?? 0) > (start.savedAt ?? 0);
    const pending: AnswerPatch = {
      ...(savedDraft?.pending ?? (newer ? savedDraft?.answers : {})),
    };
    const answers = { ...start.answers };
    for (const [key, value] of Object.entries(pending)) {
      if (value === null) {
        delete answers[key];
      } else {
        answers[key] = value;
      }
    }
    const flags = new Set<string>(savedDraft?.flags || []);
    let dirty = Object.keys(pending).length > 0;
    let saving = false;
    let closed = false;

    interface FlatExamItem extends ExamItem {
      sec: string;
      si: number;
      no: number;
    }
    const items: FlatExamItem[] = [];
    paper.sections.forEach((sec, si) => {
      for (const it of sec.items) {
        items.push({ ...it, sec: sec.id, si, no: it.no || items.length + 1 });
      }
    });
    const noOf = new Map<string, number>(items.map((it) => [it.id, it.no]));
    const realPaper = paper.kind === "real" || paper.kind === "mock";
    const audio = realPaper && start.audio?.url ? makeAudio(start.audio.url) : null;
    if (audio) {
      audio.preload = "metadata";
    }

    const latin = <T extends HTMLElement>(node: T, text?: string): T => {
      if (isPureLatinText(text)) {
        node.lang = "en";
      }
      return node;
    };

    // Quiet exam mode: zero FX, zero HUD, stop any prior TTS.
    r.dataset.exam = "on";
    tts.stop();

    const hall = el("section", "pke-hall");
    hall.setAttribute("role", "dialog");
    hall.setAttribute("aria-label", "考场");

    const top = el("header", "pke-top");
    const idBox = el("div", "pke-top__id");
    idBox.append(
      el(
        "small",
        "pkb-kicker",
        `PRETCO-B · ${realPaper ? (paper.kind === "mock" ? "MOCK · " : "PAST PAPER · ") : ""}${start.resumed ? "RESUMED" : "IN SESSION"}`,
      ),
      el("b", "", start.title || "英语 B 级 · 仿真卷"),
    );
    const tabs = el("nav", "pke-tabs");
    tabs.setAttribute("aria-label", "部分");
    const timer = el("div", "pke-timer");
    const tVal = el("b", "pkg-num", "--:--");
    timer.append(el("small", "pkb-kicker", "REMAINING"), tVal);
    const save = el("div", "pke-save", start.resumed ? "已恢复上次的答案" : "自动保存 · 每 15 秒");

    const leave = btn("暂离", "pkb-link", () =>
      confirmBox("暂时离开考场？", "倒计时不会停。答案已经保存，回来点「接着考」。", "离开", () =>
        close(true),
      ),
    );
    const submit = btn("交卷", "pkg-btn pke-submit", () => askSubmit());
    top.append(idBox, tabs, timer, save, leave, submit);

    const body = el("div", "pke-body");
    const sheet = el("main", "pke-paper");
    const side = el("aside", "pke-card");
    body.append(sheet, side);
    hall.append(top, body);
    r.append(hall);

    let cur = 0;
    const tabBtns = paper.sections.map((sec, i) => {
      const b = btn("", "pke-tab", () => show(i));
      b.append(
        el("small", "", `PART ${EXAM_ROMAN[i] || String(i + 1)}`),
        el("b", "", EXAM_PART_ZH[sec.id] || sec.title),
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
        raf(() => {
          sheet.querySelector(`[data-item="${it.id}"]`)?.scrollIntoView?.({ block: "center" });
        });
      });
      c.dataset.item = it.id;
      grid.append(c);
      return c;
    });
    const legend = el("div", "pke-card__legend");
    legend.innerHTML =
      '<span><i class="is-done"></i>已答</span><span><i class="is-flag"></i>待检查</span><span><i></i>未答</span>';
    side.append(cardHead, cardStat, grid, legend);

    const answered = (it: ExamItem): boolean =>
      answers[it.id] !== undefined && answers[it.id] !== null && answers[it.id] !== "";

    function refreshCard() {
      for (const [i, it] of items.entries()) {
        cells[i].classList.toggle("is-done", answered(it));
        cells[i].classList.toggle("is-flag", flags.has(it.id));
        cells[i].classList.toggle("is-here", it.si === cur);
      }
      paper.sections.forEach((sec, i) => {
        const n = sec.items.filter(answered).length;
        const em = tabBtns[i].querySelector("em");
        if (em) {
          em.textContent = `${n}/${sec.items.length}`;
        }
        tabBtns[i].setAttribute("aria-selected", String(i === cur));
      });
      const n = items.filter(answered).length;
      cardStat.textContent = `已答 ${n} / ${items.length}　待检查 ${flags.size}`;
    }

    function setAnswer(it: ExamItem, v: string | number | null) {
      if (v === "" || v === null) {
        delete answers[it.id];
      } else {
        answers[it.id] = v;
      }
      pending[it.id] = answers[it.id] ?? null;
      dirty = true;
      store.set(draftKey, { answers, pending, flags: [...flags], at: now() });
      refreshCard();
    }

    function listenBar(spec: ExamTtsSpec, label: string): HTMLDivElement {
      const bar = el("div", "pke-listen");
      let plays = 0;
      const b = btn("", "pke-play");
      b.setAttribute("aria-label", `播放${label}`);
      b.innerHTML =
        '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 5v14l12-7z" fill="currentColor"/></svg>';
      const t = el("span", "", `${label} · 点播放`);
      b.addEventListener("click", () => {
        if (bar.dataset.on) {
          tts.cancel();
          delete bar.dataset.on;
          t.textContent = `${label} · 已播 ${plays} 次`;
          return;
        }
        for (const x of sheet.querySelectorAll<HTMLElement>(".pke-listen[data-on]")) {
          delete x.dataset.on;
        }
        bar.dataset.on = "1";
        plays++;
        void tts
          .play(spec, (rep) => {
            t.textContent = `${label} · 第 ${rep + 1} 遍`;
          })
          .then((ok) => {
            delete bar.dataset.on;
            t.textContent = ok ? `${label} · 已播 ${plays} 次` : "这台电脑没有英文朗读声音";
          });
      });
      bar.append(b, t);
      return bar;
    }

    function itemView(it: ExamItem): HTMLElement {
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
        store.set(draftKey, { answers, pending, flags: [...flags], at: now() });
        refreshCard();
      });
      flag.setAttribute("aria-pressed", String(flags.has(it.id)));
      flag.setAttribute("aria-label", "标记待检查");
      flag.title = "标记待检查";
      flag.innerHTML =
        '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3.5 14V2.5h8l-1.6 3 1.6 3h-8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';

      const main = el("div", "pke-item__main");
      if (it.tts && it.kind !== "listen-dictation") {
        main.append(listenBar(it.tts, it.kind === "listen-dialogue" ? "对话" : "问话"));
      }
      const prompt = String(it.prompt || "").replace(/^\(听录音选答案\)$/, "");
      if (prompt) {
        const p = latin(el("p", "pke-item__q"), prompt);
        p.textContent = prompt;
        if (it.base) {
          p.append(el("span", "pke-base", `（${it.base}）`));
        }
        main.append(p);
      }
      main.append(el("small", "pke-pts pkg-num", `${formatExamScore(it.points)} 分`));

      if (it.options) {
        const ol = el("div", "pke-opts");
        ol.setAttribute("role", "radiogroup");
        it.options.forEach((o, k) => {
          const b = btn("", "pke-opt");
          b.setAttribute("role", "radio");
          b.setAttribute("aria-checked", String(answers[it.id] === k));
          b.append(el("i", "", EXAM_LETTERS[k] || String(k + 1)), latin(el("span", "", o), o));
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
        for (const letter of EXAM_LETTERS) {
          const b = btn(letter, "pke-letter", () => {
            const on = answers[it.id] === letter;
            setAnswer(it, on ? null : letter);
            for (const x of row.querySelectorAll(".pke-letter")) {
              x.setAttribute("aria-pressed", String(!on && x.textContent === letter));
            }
          });
          b.setAttribute("aria-pressed", String(answers[it.id] === letter));
          row.append(b);
        }
        main.append(row);
      } else if (it.kind === "translate-passage" || it.kind === "writing") {
        const ta = el("textarea", "pke-write");
        ta.rows = it.kind === "writing" ? 12 : 8;
        ta.value = String(answers[it.id] || "");
        ta.placeholder = it.kind === "writing" ? "在这里写（80–100 词）" : "在这里写译文";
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

    function show(i: number) {
      cur = i;
      tts.stop();
      sheet.replaceChildren();
      sheet.scrollTop = 0;
      const sec = paper.sections[i];
      if (!sec) {
        return;
      }
      const head = el("header", "pke-sec");
      head.append(
        el("small", "pkb-kicker", `PART ${EXAM_ROMAN[i] || String(i + 1)} · ${sec.timeMin} MIN`),
        el("h2", "", sec.title.replace(/^Part [IVX]+\s*/, "")),
        el(
          "p",
          "pke-sec__zh",
          `${EXAM_PART_ZH[sec.id] || ""} · ${sec.items.reduce((n, it) => n + it.points, 0)} 分`,
        ),
      );
      sheet.append(head);

      const notes = String(sec.instructions || "").split("；");
      const parts: Array<{ id: string; items: ExamItem[] }> = [];
      for (const it of sec.items) {
        let p = parts.find((x) => x.id === it.part);
        if (!p) {
          p = { id: it.part, items: [] };
          parts.push(p);
        }
        p.items.push(it);
      }
      if (audio && sec.id === "listening") {
        sheet.append(recordBar(audio));
      }
      parts.forEach((p, pi) => {
        const gEl = el("section", "pke-part");
        const ph = el("div", "pke-part__head");
        const note = (sec.parts || []).find((x) => x.id === p.id)?.note ?? notes[pi] ?? "";
        const label = /^(section|task)\b/i.test(p.id)
          ? p.id.replace(/^(\w)/, (c) => c.toUpperCase())
          : /^T\d/.test(p.id)
            ? `Task ${p.id.slice(1)}`
            : `Section ${p.id}`;
        ph.append(el("b", "pkg-num", label), el("span", "", note));
        gEl.append(ph);
        const first = p.items[0];
        if (first?.kind === "listen-dictation" && first.tts) {
          gEl.append(listenBar(first.tts, "短文（读三遍）"));
        }
        if (first?.material) {
          const m = el("div", "pke-material");
          if (first.kind === "term-match") {
            m.classList.add("is-terms");
            for (const line of first.material.split("\n").filter(Boolean)) {
              m.append(latin(el("div", "", line), line));
            }
          } else {
            m.textContent = first.material;
            latin(m, first.material);
          }
          gEl.append(m);
        }
        for (const it of p.items) {
          gEl.append(itemView(it));
        }
        sheet.append(gEl);
      });

      const foot = el("footer", "pke-foot");
      if (i > 0) {
        foot.append(btn(`← PART ${EXAM_ROMAN[i - 1]}`, "pks-pull pke-nav", () => show(i - 1)));
      }
      foot.append(el("span"));
      if (i < paper.sections.length - 1) {
        foot.append(btn(`PART ${EXAM_ROMAN[i + 1]} →`, "pks-pull pke-nav", () => show(i + 1)));
      } else {
        foot.append(btn("检查完了，交卷", "pkg-btn", () => askSubmit()));
      }
      sheet.append(foot);
      refreshCard();
    }

    async function flush(): Promise<void> {
      if (!dirty || saving || closed || !deps.game) {
        return;
      }
      saving = true;
      const snap = { ...pending };
      dirty = false;
      try {
        const res = await deps.game.call<{ savedAt?: number }>("exam.save", {
          attemptId,
          answers: snap,
        });
        if (typeof res?.savedAt !== "number" || !Number.isFinite(res.savedAt)) {
          throw new Error("没有收到保存回执");
        }
        // Re-read before acknowledging: the user may have edited or reopened the draft.
        const latest = store.get<Draft>(draftKey);
        for (const [key, value] of Object.entries(snap)) {
          if (pending[key] === value) {
            delete pending[key];
          }
          if (latest?.pending?.[key] === value) {
            delete latest.pending[key];
          }
        }
        if (latest?.pending) {
          store.set(draftKey, latest);
        }
        save.textContent = `已保存 ${formatClock(res.savedAt)}`;
        save.removeAttribute("data-err");
      } catch {
        dirty = true;
        save.textContent = "没存上，答案先留在这台电脑里";
        save.dataset.err = "1";
      }
      saving = false;
    }

    function confirmBox(
      titleText: string,
      bodyText: string,
      okLabel: string,
      onOk: () => void,
      extra?: HTMLElement,
    ) {
      const m = el("div", "pke-modal");
      const c = el("div", "pke-modal__card");
      c.append(el("h3", "", titleText), el("p", "", bodyText));
      if (extra) {
        c.append(extra);
      }
      const prevActive = doc().activeElement instanceof HTMLElement ? doc().activeElement : null;
      const row = el("div", "pke-modal__act");
      const cancelBtn = btn("再看看", "pks-pull pke-nav", () => {
        m.remove();
        if (prevActive instanceof HTMLElement && prevActive.isConnected) {
          prevActive.focus({ preventScroll: true });
        }
      });
      const okBtn = btn(okLabel, "pkg-btn", () => {
        m.remove();
        onOk();
      });
      row.append(cancelBtn, okBtn);
      c.append(row);
      m.append(c);
      hall.append(m);
      okBtn.focus();
    }

    function askSubmit() {
      const blank = items.filter((it) => !answered(it)).length;
      const ex = el(
        "p",
        "pke-modal__meta pkg-num",
        `未答 ${blank} 题 · 待检查 ${flags.size} 题 · 剩余 ${formatExamMmss(start.endsAt - now())}`,
      );
      confirmBox(
        "交卷？",
        "交了就不能再改。客观题马上判，翻译和作文碧琪按评分细则逐条看。",
        "交卷",
        () => {
          void doSubmit(false);
        },
        ex,
      );
    }

    let submitting = false;
    let verifySubmission = false;
    const saveTimer = scheduleInt(() => {
      void flush();
    }, 15000);

    const tick = () => {
      const left = start.endsAt - now();
      tVal.textContent = formatExamMmss(left);
      timer.dataset.low = left < 5 * 60000 ? "1" : "";
      if (left <= 0 && !closed) {
        // A pending autosave can predate the final edit. Let it settle before the last flush.
        body.inert = true;
        cancelInt(saveTimer);
        if (saving || submitting) {
          return;
        }
        cancelInt(tickTimer);
        void doSubmit(true);
      }
    };
    const tickTimer = scheduleInt(tick, 1000);
    tick();

    const onHide = () => {
      if (doc().hidden) {
        void flush();
      }
    };
    doc().addEventListener("visibilitychange", onHide);

    const escape = () => {
      const modal = hall.querySelector(".pke-modal");
      modal?.querySelector<HTMLButtonElement>(".pke-nav")?.click();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        if (!e.defaultPrevented) {
          e.preventDefault();
          escape();
        }
      }
    };
    hall.addEventListener("keydown", onKey, true);

    function close(leaving: boolean) {
      if (closed) {
        return;
      }
      closed = true;
      tts.stop();
      try {
        audio?.pause();
      } catch {
        // Ignore audio pause error
      }
      cancelInt(saveTimer);
      cancelInt(tickTimer);
      doc().removeEventListener("visibilitychange", onHide);
      hall.remove();
      delete r!.dataset.exam;
      if (leaving) {
        dirty = true;
        closed = false;
        void flush().finally(() => {
          closed = true;
        });
        onLeave?.();
      }
    }

    async function doSubmit(timeUp: boolean) {
      if (closed || submitting || !deps.game) {
        return;
      }
      if (saving) {
        save.textContent = "正在保存，请稍后再交卷";
        return;
      }
      submitting = true;
      const expired = () => timeUp || now() >= start.endsAt;
      try {
        if (!verifySubmission) {
          dirty = true;
          await flush();
          // A failed save or an edit during the request leaves a newer local draft.
          if (dirty || closed || !hall.parentNode) {
            if (!closed && !save.dataset.err) {
              save.textContent = "答案有变动，请重新交卷";
            }
            return;
          }
          try {
            const receipt = await deps.game.call<{ attemptId?: string }>("exam.submit", {
              attemptId,
            });
            verifySubmission = expired() && receipt?.attemptId !== attemptId;
          } catch (e) {
            if (!expired()) {
              throw e;
            }
            verifySubmission = true;
          }
        }
        if (verifySubmission) {
          // A lost reply may mean the server already closed this attempt. Read before retrying:
          // exam.save rejects submitted attempts, and a timeout must not discard an open draft.
          const result = await deps.game.call<{ attemptId?: string; status?: string }>(
            "exam.result",
            { attemptId },
          );
          if (result?.attemptId != null && result.attemptId !== attemptId) {
            throw new Error("未确认交卷，请重试");
          }
          if (result?.status === "open") {
            verifySubmission = false;
            throw new Error("尚未交卷，请重试");
          }
          if (
            result?.status !== "grading" &&
            !(result?.status === "done" && result.attemptId === attemptId)
          ) {
            throw new Error("未确认交卷，请重试");
          }
        }
      } catch (e) {
        save.textContent = errorMessage(e, "交卷失败，再点一次");
        save.dataset.err = "1";
        return;
      } finally {
        submitting = false;
      }
      if (closed || !hall.parentNode) {
        return;
      }
      store.del(draftKey);
      store.set("pinkie.exam.last", { attemptId, at: now(), seen: false });
      close(false);
      onDone?.(attemptId, timeUp);
    }

    show(0);
    sheet.tabIndex = -1;
    sheet.focus({ preventScroll: true });
    return { close: () => close(true), escape };
  }

  async function bossSettle(host: HTMLElement, result: ExamResultPayload): Promise<void> {
    const g = deps.game;
    const engine = deps.fx;
    const form = g?.equippedForm?.();
    const before = result.bossBefore?.hpPercent ?? 100;
    const after = result.bossAfter?.hpPercent ?? before;
    const broken = result.bossAfter?.phase === "broken" && result.bossBefore?.phase !== "broken";

    const ov = el("div", "pke-boss");
    ov.dataset.broken = broken ? "1" : "";
    const art = el("img", "pke-boss__art");
    art.alt = "巴别兽";
    art.src = g?.art("boss/babel/full") || g?.art("boss/babel/portrait") || "";
    const plate = el("div", "pke-boss__plate");
    const name = el("div", "pke-boss__name");
    name.append(el("small", "pkb-kicker", "BOSS · THE BABEL BEAST"), el("b", "", "巴别兽"));
    const hp = el("div", "pke-hp");
    const hpFill = el("i");
    const hpGhost = el("u");
    hp.append(hpGhost, hpFill);
    const hpVal = el("span", "pkg-num", `${Math.round(before)}%`);
    plate.append(name, hp, hpVal);
    const log = el("div", "pke-boss__log");
    const skip = btn("跳过", "pkb-link pke-boss__skip");
    ov.append(art, plate, log, skip);
    host.append(ov);

    const setHp = (v: number) => {
      const clamped = Math.max(0, v);
      hpFill.style.transform = `scaleX(${clamped / 100})`;
      hpVal.textContent = `${Math.round(clamped)}%`;
    };
    setHp(before);
    hpGhost.style.transform = `scaleX(${before / 100})`;

    let skipped = false;
    const isSkipped = () => skipped;
    skip.addEventListener("click", () => {
      skipped = true;
    });
    const pause = async (ms: number) => {
      const t0 = now();
      while (!isSkipped() && now() - t0 < ms) {
        await wait(40);
      }
    };

    await wait(60);
    ov.classList.add("is-in");
    await pause(900);

    const secs = result.sections || [];
    const total = secs.reduce((n, s) => n + s.score, 0) || 1;
    for (const [i, s] of secs.entries()) {
      if (isSkipped()) {
        break;
      }
      const row = el("div", "pke-strike");
      row.append(
        el("small", "pkb-kicker", `PART ${EXAM_ROMAN[i] || String(i + 1)}`),
        el("b", "", EXAM_PART_ZH[s.id] || s.id),
        el("em", "pkg-num", `${formatExamScore(s.score)} / ${s.max}`),
      );
      if (s.crit) {
        row.append(el("strong", "", "CRITICAL"));
      }
      log.append(row);
      try {
        engine?.hit?.(form?.hit || "sparkle", art, {
          crit: s.crit,
          palette: form?.palette,
          form: g?.fxForm?.(form),
        });
      } catch {
        // Numbers still display without FX engine
      }
      try {
        if (
          !doc().documentElement.hasAttribute("data-pinkie-reduce-motion") &&
          typeof art.animate === "function"
        ) {
          art.animate(
            [
              {
                transform: "translate(-50%,-50%) scale(1)",
                filter: "drop-shadow(0 40px 60px rgba(0,0,0,.6))",
              },
              {
                transform: `translate(calc(-50% + ${s.crit ? 22 : 12}px),-50%) scale(.985)`,
                filter: "drop-shadow(0 40px 60px rgba(0,0,0,.6)) brightness(1.6) saturate(.6)",
                offset: 0.12,
              },
              {
                transform: "translate(-50%,-50%) scale(1)",
                filter: "drop-shadow(0 40px 60px rgba(0,0,0,.6))",
              },
            ],
            { duration: s.crit ? 520 : 380, easing: "cubic-bezier(.16,1,.3,1)" },
          );
        }
      } catch {
        // Ignore Web Animations error
      }
      const dmg = el(
        "div",
        `pke-dmg pkg-num${s.crit ? " is-crit" : ""}`,
        `−${formatExamScore(s.score)}`,
      );
      dmg.style.left = `${46 + (i % 2 ? 9 : -7) + i * 2}%`;
      ov.append(dmg);
      const cumScore = secs.slice(0, i + 1).reduce((n, x) => n + x.score, 0);
      const hpNow = before - (before - after) * (cumScore / total);
      setHp(hpNow);
      schedule(() => {
        hpGhost.style.transform = `scaleX(${Math.max(0, hpNow) / 100})`;
      }, 520);
      await pause(s.crit ? 1150 : 820);
    }

    setHp(after);
    hpGhost.style.transform = `scaleX(${Math.max(0, after) / 100})`;
    if (broken && !skipped) {
      art.src = g?.art("boss/babel/broken") || art.src;
      try {
        await engine?.cinematic?.("beam", {
          text: "破防",
          sub: "THE BABEL BEAST IS BROKEN",
          kicker: "巴别兽",
          art: g?.art("boss/babel/broken"),
          palette: ["#FFE9B0", "#C99A3E", "#FFF6DC"],
          particle: "gold",
          form: g?.fxForm?.(form),
        });
      } catch {
        // Cinematic skipped or unavailable
      }
    } else {
      await pause(700);
    }
    ov.classList.add("is-out");
    await wait(420);
    ov.remove();
    try {
      await g?.play?.(result.awards || []);
    } catch {
      // Ignore award playback error
    }
  }

  function report(
    host: HTMLElement,
    result: ExamResultPayload,
    actions: { onMap?: () => void; onHunt?: () => void; onAgain?: () => void } = {},
  ): HTMLElement {
    const { onMap, onHunt, onAgain } = actions;
    const box = el("section", "pke-report");
    const head = el("div", "pke-report__head");
    const big = el("div", "pke-score");
    big.append(
      el("small", "pkb-kicker", "SCORE"),
      el("b", "pkg-num", formatExamScore(result.score)),
      el("span", "pkg-num", "/ 100"),
    );

    const verdict = formatExamVerdict(result.score);
    const line = el("div", "pke-line");
    const bar = el("div", "pke-line__bar");
    const fill = el("i");
    fill.style.transform = `scaleX(${Math.min(100, result.score) / 100})`;
    bar.append(fill);
    const marks: ReadonlyArray<readonly [number, string]> = [
      [60, "及格 60"],
      [70, "稳过 70"],
    ];
    for (const [v, label] of marks) {
      const m = el("span", "pke-line__mark");
      m.style.left = `${v}%`;
      m.append(el("em", "pkg-num", label));
      bar.append(m);
    }
    line.append(
      bar,
      el("p", "", `${verdict} · 预估分 ${formatExamScore(result.predicted ?? result.score)}`),
    );
    head.append(big, line);
    box.append(head);

    const rows = el("div", "pke-rows");
    (result.sections || []).forEach((s, i) => {
      const r = el("div", "pke-row");
      const b = el("div", "pke-row__bar");
      const f = el("i");
      f.style.transform = `scaleX(${s.max ? s.score / s.max : 0})`;
      b.append(f);
      r.append(
        el("small", "pkb-kicker", `PART ${EXAM_ROMAN[i] || String(i + 1)}`),
        el("b", "", EXAM_PART_ZH[s.id] || s.id),
        b,
        el("em", "pkg-num", `${formatExamScore(s.score)} / ${s.max}`),
      );
      if (s.crit) {
        r.dataset.crit = "1";
      }
      rows.append(r);
    });
    box.append(rows);

    const misses = result.explained || [];
    if (misses.length) {
      const block = el("div", "pke-misses");
      block.append(el("small", "pkb-kicker", "THE ONES THAT SLIPPED"));
      for (const m of misses) {
        const it = el("article", "pke-miss");
        it.append(
          el("b", "", m.no ? `第 ${m.no} 题` : (m.section && EXAM_PART_ZH[m.section]) || "这题"),
        );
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

    const notes = Object.entries(result.notes || {});
    if (notes.length) {
      const n = el("div", "pke-notes");
      n.append(el("small", "pkb-kicker", "MARKER’S NOTES"));
      for (const [id, v] of notes) {
        const it = el("div", "pke-note");
        it.append(
          el("b", "", id.startsWith("writing") ? "作文" : "翻译段落"),
          el("em", "pkg-num", `${v.score} 分`),
        );
        if (v.standard) {
          it.append(el("p", "pke-miss__key", `标准答案：${v.standard}`));
        }
        it.append(el("p", "", v.reason || ""));
        if (v.source === "local") {
          it.append(el("small", "", "碧琪稍后会再细看一遍"));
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
    const rawBack = deps.desk?.pane?.()?.state?.returnView;
    const backView = typeof rawBack === "string" && rawBack !== "gameexam" ? rawBack : "today";
    const backName = deps.desk?.backName?.(backView) || "返回";
    if (mons) {
      act.append(
        el("span", "pke-mons", `${mons} 道错题变成了错题怪，回到了地图上`),
        btn("去地图看看", "pkg-btn", onMap),
        btn("去讨伐", "pks-pull pke-nav", onHunt),
      );
    }
    act.append(
      btn("再考一份", mons ? "pkb-link" : "pkg-btn", onAgain),
      btn(backName, mons ? "pkb-link" : "pks-pull pke-nav", () => deps.desk?.go(backView)),
    );
    box.append(act);
    host.append(box);
    return box;
  }

  async function mountExam(host: HTMLElement): Promise<ExamPageRuntime> {
    host.classList.add("pke-page");
    const g = deps.game;
    let alive = true;
    const isAlive = () => alive;
    let pollT: ReturnType<typeof setTimeout> | null = null;
    let hall: ExamHallHandle | null = null;

    const clearPoll = () => {
      if (pollT !== null) {
        cancelTimer(pollT);
        pollT = null;
      }
    };

    const head = el("header", "pkb-page__head pks-head");
    const x = btn("×", "pkb-x", () => {
      if (g?.goBack) {
        g.goBack();
      } else {
        deps.desk?.go("today");
      }
    });
    const backAria = g?.backLabel?.() || "回营地";
    x.setAttribute("aria-label", backAria);
    x.title = backAria;
    const titleBox = el("div");
    titleBox.append(el("small", "pkb-kicker", "EXAMINATION HALL · PRETCO-B"), el("h2", "", "考场"));
    const hudBox = el("div", "pkb-page__hud");
    head.append(x, titleBox, hudBox);
    host.append(head);

    const main = el("div", "pke-lobby");
    host.append(main);

    if (g) {
      try {
        await Promise.all([g.manifest(), g.forms(), g.state()]);
        g.hud(hudBox, { compact: true });
      } catch {
        // HUD is optional
      }
    }

    async function finale(res: ExamRealScoreResponse) {
      try {
        await deps.fx?.cinematic?.(res.passed ? "curtain" : "ink", {
          text: res.passed ? "上岸" : "辛苦了",
          sub: `PRETCO-B · ${res.score}`,
          kicker: "碧琪",
          art: g?.ultArt?.("graduate") || g?.portrait?.("graduate"),
          palette: ["#FBE3C0", "#C99A3E", "#FFFFFF"],
          particle: "gold",
        });
      } catch {
        // Ignore cinematic error
      }
      try {
        await g?.play?.(res.awards || []);
      } catch {
        // Ignore award error
      }
      await lobby();
    }

    async function openPaperReview(
      attemptId: string,
      opts: { filter?: "all" | "wrong"; jumpId?: string } = {},
    ) {
      if (!g || hall) {
        return;
      }
      try {
        const review = await g.call<ExamReviewPayload & { status: string }>("exam.review", {
          attemptId,
        });
        if (!alive || hall) {
          return;
        }
        if (review.status !== "done") {
          await showResult(attemptId, { replay: false });
          return;
        }
        clearPoll();
        hall =
          examViews().openReview({
            review,
            ...opts,
            onReport: () => {
              hall = null;
              void showResult(attemptId, { replay: false });
            },
            onLeave: () => {
              hall = null;
              void lobby();
            },
          }) ?? null;
      } catch (error) {
        g.toast(errorMessage(error, "整卷打不开"));
      }
    }

    async function showResult(attemptId: string, opts: { replay: boolean }) {
      clearPoll();
      main.replaceChildren();
      main.classList.add("is-report");
      if (!main.contains(doc().activeElement)) {
        main.tabIndex = -1;
        main.focus({ preventScroll: true });
      }
      const waitBox = el("div", "pke-grading");
      const statusP = el("p", "", "客观题已经判完，碧琪在按评分细则看翻译和作文。");
      waitBox.append(
        el("small", "pkb-kicker", "GRADING"),
        el("h3", "", "阅卷中"),
        statusP,
        el("i", "pke-grading__rule"),
      );
      const rawBack = deps.desk?.pane?.()?.state?.returnView;
      const backView = typeof rawBack === "string" && rawBack !== "gameexam" ? rawBack : "today";
      waitBox.append(
        btn(`先${deps.desk?.backName?.(backView) || "返回"}`, "pkb-link", () =>
          deps.desk?.go(backView),
        ),
      );
      main.append(waitBox);
      if (!g) {
        statusP.textContent = "成绩取不到";
        return;
      }

      let res: ExamResultPayload | null = null;
      const t0 = now();
      while (isAlive()) {
        try {
          res = await g.call<ExamResultPayload>("exam.result", { attemptId });
        } catch (e) {
          statusP.textContent = errorMessage(e, "成绩取不到");
          return;
        }
        if (res.status === "done" || res.status === "open") {
          break;
        }
        await wait(now() - t0 < 20000 ? 1500 : 4000);
      }
      if (!alive || !res || res.status !== "done") {
        if (res?.status === "open") {
          await lobby();
        }
        return;
      }
      main.replaceChildren();
      const last = store.get<{ attemptId?: string; at?: number; seen?: boolean }>(
        "pinkie.exam.last",
      );
      if (opts.replay) {
        await bossSettle(getRoot() || host, res);
        if (last?.attemptId === attemptId) {
          store.set("pinkie.exam.last", { ...last, seen: true });
        }
      }
      if (!alive) {
        return;
      }
      examViews().report(main, res, {
        onReview: (reviewOpts) => {
          void openPaperReview(attemptId, reviewOpts);
        },
        onMap: () => deps.desk?.go("gamemap"),
        onHunt: () => deps.desk?.go("gamehunt"),
        onAgain: () => {
          void lobby();
        },
      });
      try {
        await g.refresh?.();
      } catch {
        // Ignore refresh error
      }
    }

    // 大厅弹层挂在学习台根上。退出时只收这一层，不把 Escape 交给学习台的返回栈。
    let overlay: { node: HTMLElement; opener: HTMLButtonElement | null } | null = null;
    function dismiss(restore = false, expected: HTMLElement | undefined = overlay?.node) {
      // 放弃草稿的请求若迟到，不关闭之后打开的另一张弹层。
      if (!overlay || overlay.node !== expected) {
        return;
      }
      const { node, opener } = overlay;
      const hadFocus = node.contains(doc().activeElement);
      overlay = null;
      node.remove();
      if (restore && hadFocus && opener?.isConnected && !opener.disabled) {
        opener.focus({ preventScroll: true });
      }
    }

    function modal(
      opener: HTMLButtonElement | null,
      title: string,
      detail: string,
      buttons: HTMLButtonElement[],
      initial: HTMLButtonElement | undefined = buttons.at(-1),
    ): HTMLElement {
      dismiss();
      const panel = el("div", "pke-modal pke-lobby-modal");
      const card = el("div", "pke-modal__card");
      const actions = el("div", "pke-modal__act");
      actions.append(...buttons);
      card.append(el("h3", "", title), el("p", "", detail), actions);
      panel.append(card);
      overlay = { node: panel, opener };
      panel.addEventListener("click", (event) => {
        if (event.target === panel) {
          dismiss(true);
        }
      });
      (getRoot() ?? host).append(panel);
      initial?.focus();
      return panel;
    }

    function progress(p: ExamPaperSummary) {
      const count = p.openDone
        ? `已答 ${p.openDone}${p.items ? " / " + p.items : ""} 题`
        : "已开考（尚未答题）";
      const time = p.openOvertime ? "不限时" : "剩余 " + formatExamMmss(p.openRemainingMs ?? 0);
      return [count, time, ...(p.openSavedAt ? ["保存于 " + formatClock(p.openSavedAt)] : [])].join(
        " · ",
      );
    }

    function abandon(p: ExamPaperSummary, trigger: HTMLButtonElement) {
      const attemptId = p.openAttemptId;
      if (!g || !attemptId) {
        return;
      }
      const cancel = btn("再看看", "pks-pull pke-nav", () => dismiss(true));
      const confirm = btn("确认放弃", "pkg-btn", async () => {
        trigger.disabled = confirm.disabled = true;
        confirm.textContent = "放弃中…";
        try {
          await g.call("exam.abandon", { attemptId });
          store.del(`pinkie.exam.draft.${attemptId}`);
          if (alive) {
            dismiss(false, panel);
            await lobby();
          }
        } catch (error) {
          g.toast(errorMessage(error, "放弃失败"));
          confirm.disabled = false;
          confirm.textContent = "确认放弃";
          trigger.disabled = false;
        }
      });
      const panel = modal(
        trigger,
        "放弃这次未交卷的记录？",
        `${p.title}（${progress(p)}）。放弃后草稿会被清空，不会记入成绩，也不会生成错题怪。`,
        [cancel, confirm],
        cancel,
      );
    }

    function choose(p: ExamPaperSummary, trigger: HTMLButtonElement) {
      const last = p.lastAttemptId;
      if (!last) {
        void begin(p, trigger);
        return;
      }
      const hasDraft = Boolean(p.open && last);
      const best = p.best == null ? "" : `（最高 ${formatExamScore(p.best)} 分）`;
      const time = p.openOvertime ? "不限时" : "剩余 " + formatExamMmss(p.openRemainingMs ?? 0);
      const copy = hasDraft
        ? `这套卷有未交卷的进度（已答 ${p.openDone || 0} 题 · ${time}），之前也交过卷${best}。要接着考，还是回看上次整卷解析？`
        : `这套卷考过 ${p.attempts} 次${best}。要回看上次的整卷答案与解析，还是重新开考？`;
      const actions = [btn("取消", "pkb-link", () => dismiss(true))];
      if (hasDraft && p.openAttemptId) {
        actions.push(btn("放弃草稿", "pkb-link pke-danger", () => abandon(p, trigger)));
      }
      const start = btn(
        hasDraft ? "接着考" : "再考一次",
        hasDraft ? "pkg-btn" : "pks-pull pke-nav",
        () => {
          dismiss();
          void begin(p, trigger);
        },
      );
      const review = btn(
        hasDraft ? "看上次解析" : "预览整卷与解析",
        hasDraft ? "pks-pull pke-nav" : "pkg-btn",
        () => {
          dismiss();
          void openPaperReview(last, { filter: "all" });
        },
      );
      actions.push(...(hasDraft ? [review, start] : [start, review]));
      modal(trigger, p.title || "真题卷", copy, actions);
    }

    function resumeList(papers: ExamPaperSummary[]) {
      const open = papers.filter((p) => p.open && p.status !== "generating");
      if (!open.length) {
        return;
      }
      const banner = el("section", "pke-resume");
      const rows = el("div", "pke-resume__list");
      for (const p of open) {
        const item = el("div", "pke-resume__item");
        const text = el("div", "pke-resume__txt");
        text.append(el("b", "", p.title || p.paperId), el("span", "pkg-num", progress(p)));
        const actions = el("div", "pke-resume__act");
        if (p.openAttemptId) {
          const drop = btn("放弃", "pkb-link pke-danger", () => abandon(p, drop));
          actions.append(drop);
        }
        const resume = btn("接着考", "pkg-btn", () => {
          void begin(p, resume);
        });
        actions.append(resume);
        item.append(text, actions);
        rows.append(item);
      }
      banner.append(el("small", "pkb-kicker", "IN PROGRESS · 未交卷（离开时已暂停计时）"), rows);
      main.append(banner);
    }

    async function begin(p: ExamPaperSummary, b?: HTMLButtonElement | null) {
      if (!g) {
        return;
      }
      if (b) {
        b.disabled = true;
      }
      let start: ExamStartPayload;
      try {
        start = await g.call<ExamStartPayload>("exam.start", { paperId: p.paperId });
      } catch (e) {
        g.toast(errorMessage(e, "开不了考"));
        if (b) {
          b.disabled = false;
        }
        return;
      }
      if (!alive || hall) {
        return;
      }
      start.title = p.title;
      clearPoll();
      hall =
        openHall({
          start,
          onLeave: () => {
            hall = null;
            void lobby();
          },
          onDone: (attemptId) => {
            hall = null;
            void showResult(attemptId, { replay: true });
          },
        }) ?? null;
    }

    async function lobby() {
      clearPoll();
      main.replaceChildren();
      main.classList.remove("is-report");
      if (!g) {
        main.append(el("p", "pkb-empty", "考场打不开"));
        return;
      }
      let boss: ExamBossState;
      let list: ExamPapersResponse;
      try {
        [boss, list] = await Promise.all([
          g.call<ExamBossState>("boss.state", { exam: EXAM_ID }),
          g.call<ExamPapersResponse>("exam.papers", { exam: EXAM_ID }),
        ]);
      } catch (e) {
        main.append(el("p", "pkb-empty", errorMessage(e, "考场打不开")));
        return;
      }
      if (!alive) {
        return;
      }

      // Babel Beast card
      const bp = el("section", "pke-bosscard");
      bp.dataset.phase = boss.phase || "normal";
      const img = el("img", "pke-bosscard__art");
      img.alt = "";
      img.src =
        g.art(
          boss.phase === "broken" || boss.phase === "done"
            ? "boss/babel/broken"
            : "boss/babel/portrait",
        ) || "";
      const info = el("div", "pke-bosscard__info");
      const daysLeft = boss.daysLeft ?? 1;
      info.append(
        el(
          "small",
          "pkb-kicker",
          `BOSS · ${daysLeft > 0 ? `D−${daysLeft}` : daysLeft === 0 ? "EXAM DAY" : "AFTER"}`,
        ),
        el("h3", "", boss.name || "巴别兽"),
      );
      const hp = el("div", "pke-hp is-static");
      const hpBar = el("i");
      hpBar.style.transform = `scaleX(${(boss.hpPercent ?? 100) / 100})`;
      hp.append(hpBar);
      info.append(hp);
      const facts = el("dl", "pke-facts");
      const factRows: ReadonlyArray<readonly [string, string]> = [
        ["离稳过线", (boss.gap ?? 0) > 0 ? `${formatExamScore(boss.gap ?? 0)} 分` : "已经稳了"],
        ["预估分", boss.bestPredicted ? formatExamScore(boss.bestPredicted) : "—"],
        [
          "考试日",
          `${String(boss.examDate || "2026-12-13")
            .slice(5)
            .replace("-", " 月 ")} 日`,
        ],
      ];
      for (const [k, v] of factRows) {
        facts.append(el("dt", "", k), el("dd", "pkg-num", v));
      }
      info.append(
        facts,
        el(
          "p",
          "pke-bosscard__tip",
          boss.phase === "broken"
            ? "巴别兽已经破防。安心上考场。"
            : "每交一份卷，五个部分各打它一下；某部分拿到 90% 以上是暴击。",
        ),
      );
      bp.append(img, info);

      resumeList([...(list.real ?? []), ...list.papers]);

      // Paper shelves
      const pc = el("section", "pke-papers");
      const realCol = el("div", "pke-shelf pke-shelf--real");
      const simCol = el("div", "pke-shelf pke-shelf--sim");
      const rs = list.realStatus || {};
      const realList = list.real || [];
      realCol.append(
        el("small", "pkb-kicker", `PAST PAPERS · ${realList.length} SETS`),
        el("h3", "", "历年真题"),
      );
      const prep = el("p", "pke-prep pkg-num");
      const found = Math.max(rs.found || 0, realList.length);
      const readyCount = rs.ready || 0;
      prep.textContent =
        rs.state === "preparing"
          ? `U 盘里找到 ${found} 套卷，已备好 ${readyCount} 套 · 正在整理 ${rs.preparing || ""}`
          : found
            ? `U 盘里找到 ${found} 套卷，已备好 ${readyCount} 套${readyCount < found ? (rs.mounted ? " · 剩下的碧琪会接着整理" : " · 插上 U 盘碧琪接着整理") : ""}`
            : rs.mounted
              ? "U 盘插着，碧琪在找卷子…"
              : "插上放着 B 级真题的 U 盘，碧琪会把每一套整理成考场整卷。";
      if (found) {
        const bar = el("i", "pke-prep__bar");
        const f = el("u");
        f.style.transform = `scaleX(${Math.min(1, readyCount / found)})`;
        bar.append(f);
        prep.append(bar);
      }
      realCol.append(prep);

      const years = new Map<number, ExamPaperSummary[]>();
      const mocks: ExamPaperSummary[] = [];
      for (const p of realList) {
        if (p.kind === "mock") {
          mocks.push(p);
        } else {
          const y = p.year || 0;
          const arr = years.get(y);
          if (arr) {
            arr.push(p);
          } else {
            years.set(y, [p]);
          }
        }
      }

      const chip = (p: ExamPaperSummary) => {
        const c = btn("", "pke-chip");
        c.dataset.done = p.attempts ? "1" : "";
        c.title = `${p.title}${p.audio ? " · 原录音" : " · 本机没有录音"}`;
        c.append(
          el(
            "b",
            "pkg-num",
            p.kind === "mock"
              ? `0${p.title.replace(/\D/g, "")}`.slice(-2)
              : String(p.month || 0).padStart(2, "0"),
          ),
          el("small", "", p.kind === "mock" ? "模拟" : "月"),
          el(
            "em",
            "pkg-num",
            p.open
              ? "接着考"
              : p.best !== undefined && p.best !== null
                ? formatExamScore(p.best)
                : p.attempts
                  ? "已考"
                  : p.audio
                    ? ""
                    : "无录音",
          ),
        );
        c.addEventListener("click", () => {
          choose(p, c);
        });
        return c;
      };

      const ylist = el("div", "pke-years");
      for (const [y, ps] of [...years.entries()].toSorted((a, b) => b[0] - a[0])) {
        const row = el("div", "pke-year");
        row.append(el("b", "pkg-num", String(y)));
        const cs = el("div", "pke-chips");
        for (const p of ps.toSorted((a, b) => (a.month || 0) - (b.month || 0))) {
          cs.append(chip(p));
        }
        row.append(cs);
        ylist.append(row);
      }
      if (mocks.length) {
        const row = el("div", "pke-year is-mock");
        row.append(el("b", "", "模拟卷"));
        const cs = el("div", "pke-chips");
        for (const p of mocks) {
          cs.append(chip(p));
        }
        row.append(cs);
        ylist.append(row);
      }
      if (!years.size && !mocks.length) {
        ylist.append(el("p", "pkb-empty", "还没有整理好的真题。"));
      }
      realCol.append(ylist);

      if (rs.mounted && rs.state !== "preparing" && (readyCount < found || !found)) {
        const rescan = btn("再扫一遍 U 盘", "pkb-link");
        rescan.addEventListener("click", () => {
          rescan.disabled = true;
          void g
            .call("exam.realSync", {})
            .catch((e: unknown) => g.toast(errorMessage(e, "扫描失败")))
            .finally(() => {
              schedule(() => {
                if (alive && !hall) {
                  void lobby();
                }
              }, 1200);
            });
        });
        realCol.append(rescan);
      }

      simCol.append(el("small", "pkb-kicker", "SIMULATED · BY 碧琪"), el("h3", "", "仿真卷"));
      const ul = el("div", "pke-plist");
      const last = store.get<{ attemptId?: string; at?: number; seen?: boolean }>(
        "pinkie.exam.last",
      );
      if (!list.papers.length) {
        ul.append(
          el("p", "pkb-empty", "还没有仿真卷。点下面「出一份新卷」，碧琪按 B 级官方题型出整套。"),
        );
      }
      const hasReady = list.papers.some((p) => p.status === "ready");
      let failedShown = false;
      for (const p of list.papers) {
        if (p.status === "failed") {
          if (hasReady || failedShown) {
            continue;
          }
          failedShown = true;
        }
        const row = el("div", "pke-prow");
        row.dataset.status = p.status || "";
        const meta = el("div");
        const createdText = p.createdAt
          ? new Date(p.createdAt).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })
          : "";
        meta.append(
          el("b", "", p.title),
          el(
            "small",
            "pkg-num",
            p.status === "generating"
              ? "出卷中 · 大约几分钟"
              : p.status === "failed"
                ? "碧琪离线，这份没出成；联网后点「出一份新卷」"
                : `${createdText} · 考过 ${p.attempts || 0} 次${p.best !== undefined && p.best !== null ? ` · 最好 ${formatExamScore(p.best)}` : ""}`,
          ),
        );
        row.append(meta);
        if (p.status === "ready") {
          const openBtn = btn(
            p.attempts ? "再考 / 接着考" : "开考",
            p.attempts ? "pks-pull pke-nav" : "pkg-btn",
          );
          openBtn.addEventListener("click", () => {
            choose(p, openBtn);
          });
          row.append(openBtn);
        } else if (p.status === "generating") {
          row.append(el("span", "pke-spin", "出卷中"));
        }
        ul.append(row);
      }
      simCol.append(ul);

      const gen = btn("出一份新卷", "pkb-link");
      gen.addEventListener("click", () => {
        gen.disabled = true;
        void g
          .call("exam.generate", { exam: EXAM_ID })
          .catch((e: unknown) => g.toast(errorMessage(e, "出卷失败")))
          .finally(() => {
            void lobby();
          });
      });
      const prow = el("div", "pke-papers__act");
      prow.append(gen);
      if (last?.attemptId) {
        const lastAttemptId = last.attemptId;
        prow.append(
          btn("上一次的成绩", "pkb-link", () => {
            void showResult(lastAttemptId, { replay: !last.seen });
          }),
        );
      }
      simCol.append(prow);
      pc.append(realCol, simCol);

      // Format overview
      const fm = el("section", "pke-format");
      fm.append(el("small", "pkb-kicker", "FORMAT · 120 MIN · 100 PTS"));
      const tbl = el("div", "pke-ftable");
      (list.format?.sections || []).forEach((s, i) => {
        const r = el("div", "pke-frow");
        r.append(
          el("small", "pkg-num", EXAM_ROMAN[i] || String(i + 1)),
          el("b", "", EXAM_PART_ZH[s.id] || s.title),
          el("span", "", s.parts.map((p) => p.note.split("，")[0].split("（")[0]).join(" · ")),
          el("em", "pkg-num", `${s.points} 分 · ${s.timeMin}′`),
        );
        tbl.append(r);
      });
      fm.append(
        tbl,
        el(
          "p",
          "pke-format__tip",
          "考试中没有提示、碧琪不说话、没有特效。每 15 秒自动保存，关掉再开能接着考。",
        ),
      );

      // Real score submission
      const real = el("section", "pke-real");
      real.append(el("small", "pkb-kicker", "THE REAL ONE"), el("h3", "", "真实成绩"));
      if (boss.phase === "done") {
        real.append(el("p", "", "真实成绩已记录。"));
      } else if (daysLeft > 0) {
        real.append(el("p", "", `12 月 13 日考完，成绩出来以后填在这里。还有 ${daysLeft} 天。`));
      } else {
        const inp = el("input", "pke-fill pkg-num");
        inp.type = "number";
        inp.min = "0";
        inp.max = "100";
        inp.placeholder = "0–100";
        const go = btn("填好了", "pkg-btn");
        go.addEventListener("click", () => {
          const v = inp.valueAsNumber;
          if (!(v >= 0 && v <= 100)) {
            inp.focus();
            g.toast("请填写 0 到 100 之间的真实成绩");
            return;
          }
          go.disabled = true;
          void g
            .call<ExamRealScoreResponse>("boss.realScore", { exam: EXAM_ID, score: v })
            .then((res) => finale(res))
            .catch((e: unknown) => {
              g.toast(errorMessage(e, "提交失败"));
              go.disabled = false;
            });
        });
        const row = el("div", "pke-real__row");
        row.append(inp, go);
        real.append(el("p", "", "把成绩单上的总分填进来。"), row);
      }

      main.append(pc, bp, fm, real);
      if (
        list.papers.some((p) => p.status === "generating") ||
        list.realStatus?.state === "preparing"
      ) {
        pollT = schedule(() => {
          if (alive && !hall) {
            void lobby();
          }
        }, 8000);
      }
    }

    await lobby();
    return {
      lobby,
      begin,
      showResult,
      getHall: () => hall,
      unmount() {
        alive = false;
        clearPoll();
        dismiss();
        hall?.close();
        tts.stop();
      },
      keydown(e: KeyboardEvent) {
        if (e.key === "Escape" && overlay) {
          e.preventDefault();
          dismiss(true);
          return;
        }
        if (e.key === "Escape" && hall) {
          e.preventDefault();
          hall.escape();
        }
      },
    };
  }

  function register(): boolean {
    const d = deps.desk;
    if (!d?.registerView) {
      return false;
    }
    d.registerView("gameexam", {
      title: "考场",
      wide: true,
      mount: (h) => mountExam(h),
    });
    return true;
  }

  return {
    tts,
    openHall,
    bossSettle,
    report,
    mountExam,
    register,
  };
}
