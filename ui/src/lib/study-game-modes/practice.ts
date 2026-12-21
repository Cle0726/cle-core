// Ported from super-pinkie/ui/injections/laolao-game-practice.js (K6-22b).
// Practice question bank home (gamepractice) and v4 battle-stage practice set (gamepracset).

import { BATTLE_ULT_TITLES, computeGaugeFraction, ultThreshold } from "./battle.ts";
import type { ExamAudioLike } from "./exam.ts";
import { createStudyLecture } from "./game-lecture.ts";
import { createPracticeSession, type PracticeOverviewLike } from "./practice-session.ts";
import type {
  StudyDeskViewContext,
  StudyGameAward,
  StudyLoadoutApi,
  StudyModeBaseDeps,
  StudyStageHost,
  StudyStageWave,
  StudyStorageLike,
  StudyViewRuntime,
} from "./types.ts";

export const PRACTICE_QKIND: Record<string, string> = {
  choice: "词汇语法 · 选择",
  "word-form": "词汇语法 · 词形",
  "passage-choice": "阅读 · 短文选择",
  "practical-fill": "阅读 · 填空",
  "passage-short": "阅读 · 简答",
  "term-match": "阅读 · 术语配对",
  "translate-choice": "翻译 · 选择",
  "translate-passage": "翻译 · 段落",
  writing: "写作",
  "listen-response": "听力 · 问句应答",
  "listen-dialogue": "听力 · 短对话",
  "listen-conversation": "听力 · 对话理解",
  "listen-dictation": "听力 · 短文填空",
};

export const PRACTICE_TEXT_KINDS = new Set<string>([
  "word-form",
  "practical-fill",
  "passage-short",
  "listen-dictation",
]);

export const PRACTICE_BIG_KINDS = new Set<string>(["translate-passage", "writing"]);

export const PRACTICE_DIFFICULTY: Record<string, number> = {
  易: 1,
  中: 2,
  难: 3,
};

export const PRACTICE_AREA_FOE: Record<string, string> = {
  vocab: "block-golem",
  grammar: "ink-slime",
  reading: "bookworm",
  translation: "lost-crane",
  writing: "inkpot-imp",
  listening: "echo-bat",
};

export const PRACTICE_RANK_TITLE: Record<string, string> = {
  S: "一题不错",
  A: "打得漂亮",
  B: "稳稳过关",
  C: "这组有点硬",
  D: "这一组打输了",
};

const SKILL_ICON_MAP: Record<string, string> = {
  eliminate: "lens",
  heal: "heart",
  shield: "shield",
  double: "twin",
};

export interface PracticePointSummary {
  id: string;
  name?: string;
  groupName?: string;
  area?: string;
  total: number;
  done: number;
  acc?: number | null;
}

export interface PracticeKindSummary {
  id: string;
  name: string;
  note?: string;
  total: number;
  done: number;
}

export interface PracticeReservedPaper {
  paperId: string;
  title: string;
  locked?: boolean;
}

export interface PracticeOverviewResponse extends PracticeOverviewLike {
  total: number;
  papers?: number;
  wrong?: number;
  random?: { total?: number; done?: number };
  areas?: Array<{ id: string; name: string }>;
  points?: PracticePointSummary[];
  kinds?: PracticeKindSummary[];
  reserved?: PracticeReservedPaper[];
  tagging?: { state?: string; untagged?: number };
  unclassified?: number;
}

export interface PracticeSetItem {
  itemId: string;
  qkind: string;
  prompt?: string;
  stem?: string;
  base?: string;
  point?: string;
  difficulty?: string;
  paper?: string;
  no?: number;
  options?: string[];
  material?: string;
}

export interface PracticeBattleState {
  hp?: { current?: number; max?: number; down?: boolean };
  skill?: {
    kind?: string;
    name?: string;
    text?: string;
    ready?: boolean;
    cooldown?: number;
    maxCooldown?: number;
  };
  removed?: Record<string, number[]>;
  guarded?: boolean;
  down?: boolean;
  failed?: boolean;
  used?: { kind?: string };
  [key: string]: unknown;
}

export interface PracticeAnswerRecord {
  correct: boolean;
  answer?: number;
  key?: string;
  why?: string;
  script?: string;
  combo?: number;
  grade?: { score: number; max: number; reason?: string; reference?: string };
  monster?: { name: string };
  awards?: StudyGameAward[];
  battle?: PracticeBattleState;
}

export interface PracticeSetData {
  updatedAt?: number;
  drafts?: Record<string, string | number>;
  cursor?: number;
  audioTime?: number;
  setId: string;
  empty?: boolean;
  why?: string;
  mode?: string;
  title?: string;
  items: PracticeSetItem[];
  materials?: Record<string, string>;
  answered?: Record<string, PracticeAnswerRecord>;
  finished?: boolean;
  battle?: PracticeBattleState | null;
  audio?: { url?: string };
}

export interface PracticeFinishResponse {
  scored?: number;
  correct: number;
  maxCombo?: number;
  failed?: boolean;
  awards?: StudyGameAward[];
}

export interface PracticeRecommendation {
  kick: "WEAK POINT" | "REMATCH" | "NEW GROUND" | "RANDOM";
  name: string;
  why: string;
  params: Record<string, unknown>;
}

export interface PracticeModeDeps extends StudyModeBaseDeps {
  stage?: StudyStageHost | null;
  loadout?: StudyLoadoutApi | null;
  sessionStorage?: StudyStorageLike | null;
  audioFactory?: (url: string) => ExamAudioLike;
  createRequestId?: () => string;
  now?: () => number;
  perfNow?: () => number;
  random?: () => number;
  scheduleTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  raf?: (fn: () => void) => number;
}

export function formatPracticePct(v: number | null | undefined): string {
  return v === null || v === undefined ? "—" : `${v}%`;
}

export function letterChoices(material: string): Array<{ letter: string; text: string }> {
  const out: Array<{ letter: string; text: string }> = [];
  for (const line of String(material).split(/\n+/)) {
    const m = /^\s*([A-Z])\s*[—\-–:：.)）]\s*(.+)$/.exec(line);
    if (m && !out.some((x) => x.letter === m[1])) {
      out.push({ letter: m[1], text: m[2].trim() });
    }
  }
  return out;
}

export function isNamedPoint(point: PracticePointSummary): boolean {
  return Boolean(point.name && point.name !== "未分类");
}

export function classifyPointState(point: PracticePointSummary): "weak" | "new" | "clear" | "open" {
  const weak = point.done >= 3 && point.acc !== null && point.acc !== undefined && point.acc < 60;
  if (weak) {
    return "weak";
  }
  if (!point.done) {
    return "new";
  }
  if (
    point.acc !== null &&
    point.acc !== undefined &&
    point.acc >= 85 &&
    point.done >= Math.min(point.total, 8)
  ) {
    return "clear";
  }
  return "open";
}

export function computePracticeRecommendation(
  ov: PracticeOverviewResponse,
): PracticeRecommendation {
  const points = ov.points || [];
  const weakest =
    points.find(
      (p) => isNamedPoint(p) && p.done >= 3 && p.acc !== null && p.acc !== undefined && p.acc < 60,
    ) || null;
  if (weakest) {
    return {
      kick: "WEAK POINT",
      name: weakest.name || "",
      why: `做过 ${weakest.done} 道，正确率 ${weakest.acc ?? 0}%，先把它补上`,
      params: { mode: "point", point: weakest.id, count: 10 },
    };
  }
  if ((ov.wrong || 0) >= 5) {
    return {
      kick: "REMATCH",
      name: "错题讨伐",
      why: `有 ${ov.wrong} 道做错的真题等着你`,
      params: { mode: "wrong", count: 10 },
    };
  }
  const fresh = points.find((p) => isNamedPoint(p) && !p.done && p.total >= 5) || null;
  if (fresh) {
    return {
      kick: "NEW GROUND",
      name: fresh.name || "",
      why: `${fresh.total} 道题一道都还没碰过`,
      params: { mode: "point", point: fresh.id, count: 10 },
    };
  }
  return {
    kick: "RANDOM",
    name: "随机遭遇",
    why: "词汇、词形、翻译混着来",
    params: { mode: "random", count: 10 },
  };
}

export function computePracticeRank(opts: {
  scored: number;
  correct: number;
  lost: boolean;
}): "S" | "A" | "B" | "C" | "D" {
  if (opts.lost) {
    return "D";
  }
  const acc = opts.scored ? opts.correct / opts.scored : 0;
  if (opts.scored && opts.correct === opts.scored) {
    return "S";
  }
  if (acc >= 0.8) {
    return "A";
  }
  if (acc >= 0.6) {
    return "B";
  }
  return "C";
}

export function computePracticeSplitKey(item: PracticeSetItem): string | null {
  if (item.qkind === "term-match") {
    return null;
  }
  if (item.material && !item.qkind.startsWith("listen")) {
    return item.material;
  }
  if (item.qkind === "listen-dictation" && item.material) {
    return item.material;
  }
  return null;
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

function showDialogModal(dialog: HTMLDialogElement): void {
  if (typeof dialog.showModal === "function") {
    dialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
}

function closeDialogModal(dialog: HTMLDialogElement, returnValue: string): void {
  if (typeof dialog.close === "function") {
    dialog.close(returnValue);
  } else {
    dialog.returnValue = returnValue;
    dialog.removeAttribute("open");
    dialog.dispatchEvent(new Event("close"));
  }
}

export function createPracticeMode(deps: PracticeModeDeps = {}) {
  const doc = () => deps.document ?? document;
  const now = deps.now ?? Date.now;
  const perfNow = deps.perfNow ?? (() => performance.now());
  const random = deps.random ?? Math.random;
  const schedule = deps.scheduleTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const raf =
    deps.raf ??
    ((fn) =>
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame(fn)
        : Number(schedule(fn, 0)));

  const rid =
    deps.createRequestId ??
    (() =>
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${now()}${random()}`);

  const getSessionStorage = (): StudyStorageLike | null => {
    if (deps.sessionStorage !== undefined) {
      return deps.sessionStorage;
    }
    try {
      return typeof sessionStorage !== "undefined" ? sessionStorage : null;
    } catch {
      return null;
    }
  };

  const sessions = () =>
    createPracticeSession({
      doc: doc(),
      getGame: () => deps.game,
      getDesk: () => deps.desk,
      sessionStorage: getSessionStorage,
      now,
    });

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

  const btn = (cls?: string, text?: string): HTMLButtonElement => {
    const b = el("button", cls, text);
    b.type = "button";
    return b;
  };

  const backName = (v: string): string => deps.desk?.backName?.(v) || "返回";

  const makeAudio = (url: string): ExamAudioLike | null => {
    if (deps.audioFactory) {
      return deps.audioFactory(url);
    }
    if (typeof Audio !== "undefined") {
      return new Audio(url) as unknown as ExamAudioLike;
    }
    return null;
  };

  function recordBar(audio: ExamAudioLike): HTMLDivElement {
    const mmss = (seconds: number) => {
      const s = Math.max(0, Math.floor(seconds));
      return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    };
    const bar = el("div", "pke-record pkp-record");
    const b = btn("pke-play");
    const meta = el("div", "pke-record__meta");
    meta.append(el("small", "pkg-kicker", "ORIGINAL AUDIO"), el("b", "", "原录音"));
    const track = el("div", "pke-record__track");
    track.tabIndex = 0;
    track.setAttribute("role", "slider");
    track.setAttribute("aria-label", "录音进度");
    track.setAttribute("aria-valuemin", "0");
    const fill = el("i", "pke-record__fill");
    track.append(el("i", "pke-record__rail"), fill);
    const time = el("span", "pke-record__time pkg-num", "00:00 / --:--");
    const icon = () => {
      b.innerHTML = audio.paused
        ? '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 5v14l12-7z" fill="currentColor"/></svg>'
        : '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>';
      b.setAttribute("aria-label", audio.paused ? "播放原录音" : "暂停");
    };
    const duration = () => {
      const d = audio.duration;
      return !bar.dataset.err && Number.isFinite(d) && d > 0 ? d : 0;
    };
    const position = (d: number) =>
      Number.isFinite(audio.currentTime) ? Math.max(0, Math.min(d, audio.currentTime)) : 0;
    const paintProgress = () => {
      const d = duration();
      const current = position(d);
      const elapsed = Number.isFinite(audio.currentTime)
        ? mmss(d ? current : audio.currentTime)
        : "--:--";
      if (!bar.dataset.err) {
        time.textContent = `${elapsed} / ${d ? mmss(d) : "--:--"}`;
      }
      track.setAttribute("aria-disabled", String(!d));
      track.setAttribute("aria-valuemax", String(d));
      track.setAttribute("aria-valuenow", String(current));
      track.setAttribute("aria-valuetext", time.textContent ?? "");
      fill.style.transform = `scaleX(${d ? current / d : 0})`;
    };
    const paint = () => {
      paintProgress();
      bar.dataset.on = audio.paused ? "" : "1";
      icon();
    };
    b.addEventListener("click", () => {
      if (audio.paused) {
        void audio.play().catch(() => {
          if (!bar.dataset.err) {
            time.textContent = "录音放不了，请检查声音输出";
            track.setAttribute("aria-valuetext", time.textContent);
          }
        });
      } else {
        audio.pause();
      }
    });
    const seek = (seconds: number, d: number) => {
      if (!d || !Number.isFinite(seconds)) {
        return false;
      }
      audio.currentTime = Math.max(0, Math.min(d, seconds));
      paintProgress();
      return true;
    };
    const seekAt = (x: number) => {
      const r = track.getBoundingClientRect();
      const d = duration();
      return r.width > 0 && seek(((x - r.left) / r.width) * d, d);
    };
    track.addEventListener("pointerdown", (e) => {
      if (seekAt(e.clientX)) {
        track.setPointerCapture?.(e.pointerId);
      }
    });
    track.addEventListener("pointermove", (e) => {
      if (e.buttons) {
        seekAt(e.clientX);
      }
    });
    track.addEventListener("keydown", (e) => {
      if (e.defaultPrevented || e.isComposing) {
        return;
      }
      const d = duration();
      if (!d || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) {
        return;
      }
      let next: number;
      if (e.key === "Home" || e.key === "End") {
        next = e.key === "Home" ? 0 : d;
      } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
        next = position(d) + 5;
      } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
        next = position(d) - 5;
      } else {
        return;
      }
      e.preventDefault();
      seek(next, d);
    });
    for (const ev of ["timeupdate", "play", "pause", "loadedmetadata", "durationchange", "ended"]) {
      audio.addEventListener(ev, () => {
        if (bar.isConnected) {
          if (ev === "loadedmetadata") {
            delete bar.dataset.err;
          }
          paint();
        }
      });
    }
    audio.addEventListener("error", () => {
      if (bar.isConnected) {
        time.textContent = "录音没加载上（重开这一组会重新取）";
        bar.dataset.err = "1";
        paintProgress();
      }
    });
    paint();
    bar.append(b, meta, track, time);
    return bar;
  }

  async function openSet(params: Record<string, unknown>): Promise<PracticeSetData | null> {
    const g = deps.game;
    if (!g) {
      return null;
    }
    const ready = Promise.all([g.manifest(), g.forms()]).catch(() => {});
    const r = await g.call<PracticeSetData>(
      "practice.start",
      { ...params, requestId: rid() },
      60000,
    );
    if (r?.empty || !r?.setId) {
      g.toast(r?.why || "这一类题现在没有可做的");
      return null;
    }
    await ready;
    const pane = deps.desk?.pane?.();
    if (pane?.state) {
      pane.state.practiceSet = r;
      pane.state.practiceParams = params;
    }
    deps.desk?.go("gamepracset");
    return r;
  }

  async function startPoint(
    point: string,
    opts: { nodeId?: string; from?: HTMLButtonElement | null } = {},
  ): Promise<PracticeSetData | null> {
    const { nodeId = "", from } = opts;
    if (from) {
      from.disabled = true;
    }
    try {
      return await openSet({ mode: "point", point, count: 8, nodeId });
    } catch (e) {
      deps.game?.toast(errorMessage(e, "没打开"));
      return null;
    } finally {
      if (from) {
        from.disabled = false;
      }
    }
  }

  async function mountHome(
    host: HTMLElement,
    ctx: StudyDeskViewContext = {},
  ): Promise<StudyViewRuntime | void> {
    const g = deps.game;
    host.classList.add("pkp-home");
    const head = el("header", "pkb-page__head");
    const back = btn("pkb-x", "×");
    const backAria = g?.backLabel?.() || "回营地";
    back.setAttribute("aria-label", backAria);
    back.title = backAria;
    back.addEventListener("click", () => {
      if (g?.goBack) {
        g.goBack();
      } else {
        deps.desk?.go("today");
      }
    });
    const t = el("div");
    t.append(el("small", "pkb-kicker", "DRILL · 真题题库"), el("h2", "", "刷题"));
    const hudHost = el("div", "pkb-page__hud");
    head.append(back, t, hudHost);
    host.append(head);

    if (g) {
      try {
        await g.manifest();
        await g.forms();
        await g.state();
        g.hud(hudHost, { compact: true });
      } catch {
        // HUD is optional
      }
    }

    const body = el("div", "pkp-body");
    host.append(body);
    body.append(el("p", "pkg-empty", "正在翻题库…"));
    if (!g) {
      body.replaceChildren(el("p", "pkg-empty", "题库没打开"));
      return;
    }

    let ov: PracticeOverviewResponse;
    try {
      ov = await g.call<PracticeOverviewResponse>("practice.overview", {}, 30000);
    } catch (e) {
      body.replaceChildren(el("p", "pkg-empty", errorMessage(e, "题库没打开")));
      return;
    }
    if (!host.isConnected) {
      return;
    }
    body.replaceChildren();

    const local = ctx.local?.() || {};
    const markBusy = (b: HTMLButtonElement) => {
      b.disabled = true;
      b.dataset.busy = "1";
    };
    const markFree = (b: HTMLButtonElement) => {
      b.disabled = false;
      delete b.dataset.busy;
    };
    const go = async (b: HTMLButtonElement, params: Record<string, unknown>) => {
      markBusy(b);
      try {
        await openSet(params);
      } catch (e) {
        g.toast(errorMessage(e, "没打开"));
      } finally {
        if (b.isConnected) {
          markFree(b);
        }
      }
    };

    if (!ov.total) {
      const empty = el("section", "pkp-empty");
      empty.append(
        el("h3", "", "题库还是空的"),
        el("p", "", "插上放真题的 U 盘、开着 App，碧琪会把每套卷拆好放进考场，题库跟着就有了。"),
      );
      body.append(empty);
      return;
    }

    const S = deps.stage;
    const papers = ov.papers || 0;
    const locked = (ov.reserved || []).filter((r) => r.locked);
    const st = g.snapshot?.() || (await g.state().catch(() => null)) || {};
    const form = g.equippedForm?.() || null;
    const setsToday = st.today?.jar?.sets || 0;
    const goal = st.today?.jar?.goal || 2;
    const rec = computePracticeRecommendation(ov);

    const hero = el("section", "pkp-hero");
    hero.setAttribute("aria-label", "今日战况");
    const pal = form?.palette || ["#F7A8C8", "#DB1F74", "#FFE36E"];
    hero.style.setProperty("--a", pal[0]);
    hero.style.setProperty("--b", pal[1]);
    hero.style.setProperty("--c", pal[2]);
    const hbg = el("i", "pkp-hero__bg");
    const plate =
      (form && g.art?.(`form/${form.id}/plate`)) ||
      g.art?.("battle/world") ||
      g.art?.("battle/training");
    if (plate) {
      hbg.style.backgroundImage = `url("${plate}")`;
    }
    const hfig = el("img", "pkp-hero__fig");
    hfig.alt = "";
    hfig.draggable = false;
    const psrc = form && (g.art?.(`form/${form.id}/portrait`) || g.portrait?.(form.id));
    if (psrc) {
      hfig.src = psrc;
    } else {
      hfig.hidden = true;
    }

    const htxt = el("div", "pkp-hero__txt");
    const jar = el("div", "pkp-hero__jar");
    jar.setAttribute("role", "img");
    jar.setAttribute("aria-label", `今天打了 ${setsToday} / ${goal} 组`);
    for (let k = 0; k < Math.max(goal, setsToday); k++) {
      const pip = el("i", "pkp-pip");
      if (k < setsToday) {
        pip.dataset.on = "1";
      }
      if (k >= goal) {
        pip.dataset.extra = "1";
      }
      pip.innerHTML =
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.600l2.900 5.900 6.500.9-4.700 4.600 1.100 6.500L12 17.400l-5.800 3.100 1.100-6.500L2.600 9.400l6.500-.9z"/></svg>';
      jar.append(pip);
    }
    jar.append(
      el(
        "span",
        "",
        setsToday >= goal ? `今天 ${setsToday} 组，目标达成` : `今天 ${setsToday} / ${goal} 组`,
      ),
    );

    const h1 = el("h3", "", rec.name);
    const kick = el("small", "", `NEXT BATTLE · ${rec.kick}`);
    const why = el("p", "", `${rec.why}。`);
    const sortie = S ? S.actionButton("出击", { hint: "" }) : btn("pk-btn", "出击");
    sortie.classList.add("pkp-sortie");
    sortie.dataset.q = "sortie";
    sortie.addEventListener("click", () => {
      S?.sfx("ui-go");
      void go(sortie, rec.params);
    });
    const rules = el("ul", "pkp-hero__rules");
    const addRule = (ico: string, text: string) => {
      const li = el("li");
      if (S) {
        li.append(S.icon(ico));
      }
      li.append(doc().createTextNode(text));
      rules.append(li);
    };
    addRule("heart", "3 颗心，答错掉 1 颗，连对 5 题回 1 颗");
    if (form?.skill) {
      addRule(
        SKILL_ICON_MAP[form.skill.kind] || "spark",
        `${form.name} · ${form.skill.name}：${form.skill.text}`,
      );
    }
    htxt.append(jar, kick, h1, why, sortie, rules);

    const hstat = el("div", "pkp-hero__stat");
    const addStat = (n: number, label: string) => {
      const d = el("div");
      d.append(el("b", "pkg-num", String(n)), el("small", "", label));
      hstat.append(d);
    };
    addStat(papers, "套真题");
    addStat(ov.total, "道题");
    addStat(ov.random?.done ?? 0, "已做");
    if (ov.wrong) {
      addStat(ov.wrong, "错题");
    }
    hero.append(hbg, el("i", "pkp-hero__veil"), hfig, htxt, hstat);
    body.append(hero);
    if (locked.length) {
      body.append(
        el(
          "p",
          "pkp-lede",
          `答案和解析都是官方的。最新 ${locked.length} 套留给整套模考，不进随机。`,
        ),
      );
    }

    sessions().home({ body, go, ov, g });
    const quick = el("nav", "pkp-quick");
    quick.setAttribute("aria-label", "刷题方式");
    const addQuickCard = (
      id: string,
      en: string,
      zh: string,
      sub: string,
      run: (b: HTMLButtonElement) => void,
      opts: { hot?: boolean; off?: boolean; scene?: string; foe?: string } = {},
    ) => {
      const { hot = false, off = false, scene = "training", foe = "" } = opts;
      const b = btn("pkp-qcard");
      b.dataset.q = id;
      if (hot) {
        b.dataset.hot = "1";
      }
      const bg = el("i", "pkp-qcard__bg");
      const url = g.art?.(`battle/${scene}`);
      if (url) {
        bg.style.backgroundImage = `url("${url}")`;
      }
      b.append(bg, el("i", "pkp-qcard__veil"));
      const fsrc = foe ? g.art?.(`monster/${foe}`) : null;
      if (fsrc) {
        const im = el("img", "pkp-qcard__foe");
        im.alt = "";
        im.draggable = false;
        im.loading = "lazy";
        im.src = fsrc;
        b.append(im);
      }
      b.append(el("small", "", en), el("b", "", zh), el("em", "", sub), el("i", "pkp-qcard__rule"));
      if (off) {
        b.disabled = true;
        b.dataset.off = "1";
      } else {
        b.addEventListener("click", () => {
          S?.sfx("ui-go");
          run(b);
        });
        b.addEventListener("pointerenter", () => S?.sfx("ui-hover"));
      }
      quick.append(b);
    };

    const r = ov.random || {};
    addQuickCard(
      "random",
      "RANDOM",
      "随机 10 题",
      r.total ? `词汇 · 词形 · 翻译单题 · 已做 ${r.done ?? 0}/${r.total}` : "单题池是空的",
      (b) => {
        void go(b, { mode: "random", count: 10 });
      },
      { hot: true, off: !r.total, scene: "training", foe: "fog-puff" },
    );
    addQuickCard(
      "wrong",
      "RETRY",
      "错题重刷",
      ov.wrong ? `${ov.wrong} 道做错的真题原题` : "刷题里还没有做错的题",
      (b) => {
        void go(b, { mode: "wrong", count: 10 });
      },
      { off: !ov.wrong, scene: "boss", foe: "sticky-ghost" },
    );
    const lis = (ov.kinds || []).find((k) => k.id === "listening");
    addQuickCard(
      "listening",
      "LISTENING",
      "听力 Part I",
      lis?.total ? "随机一套 · 放原录音" : "没有听力题",
      (b) => {
        void go(b, { mode: "listening" });
      },
      { off: !lis?.total, scene: "listening", foe: "echo-bat" },
    );
    addQuickCard(
      "year",
      "BY YEAR",
      "按年份整套",
      "进考场，按年份选整卷",
      () => deps.desk?.go("gameexam"),
      { scene: "exam", foe: "elite-tome-owl" },
    );
    body.append(quick);

    const pts = el("section", "pkp-points");
    const ph = el("header", "pkg-sec");
    ph.append(
      el("small", "pkg-kicker", "BY TOPIC"),
      el("h3", "", "按考点"),
      el("span", "pkg-sec__meta", "弱项排前 · 10 题一组"),
    );
    pts.append(ph);

    const seg = el("div", "pkg-seg");
    seg.setAttribute("role", "tablist");
    const areas = [
      { id: "all", name: "全部" },
      ...(ov.areas || []).filter((a) => a.id !== "listening"),
    ];
    let area =
      typeof local.practiceArea === "string" && areas.some((a) => a.id === local.practiceArea)
        ? local.practiceArea
        : "all";
    const list = el("div", "pkp-plist");
    const stateLabel: Record<string, string> = {
      weak: "先补这个",
      new: "没碰过",
      clear: "已拿下",
      open: "练",
    };

    const paintPoints = () => {
      list.replaceChildren();
      const rows = (ov.points || []).filter((p) => area === "all" || p.area === area);
      if (!rows.length) {
        list.append(el("p", "pkg-empty", "这一类还没有标好考点的题。"));
      }
      rows.forEach((p, n) => {
        const row = btn("pkp-prow");
        row.dataset.point = p.id;
        row.style.setProperty("--n", String(Math.min(n, 14)));
        const state = classifyPointState(p);
        row.dataset.state = state;
        if (state === "weak") {
          row.dataset.weak = "1";
        }
        const ring = el("span", "pkp-ring");
        const acc = p.acc ?? 0;
        ring.innerHTML = `<svg viewBox="0 0 44 44" aria-hidden="true"><circle class="t" cx="22" cy="22" r="19"/><circle class="v" cx="22" cy="22" r="19" pathLength="100" stroke-dasharray="${acc} 100"/></svg>`;
        const fsrc = g.art?.(`monster/${(p.area && PRACTICE_AREA_FOE[p.area]) || "fog-puff"}`);
        if (fsrc) {
          const im = el("img");
          im.alt = "";
          im.loading = "lazy";
          im.draggable = false;
          im.src = fsrc;
          ring.append(im);
        }
        const name = el("span", "pkp-prow__name");
        const untagged = !isNamedPoint(p);
        name.append(
          el("b", "", untagged ? p.groupName || "" : p.name || ""),
          el("small", "", untagged ? "考点还没标 · 混着练" : p.groupName || ""),
        );
        if (untagged) {
          row.dataset.untagged = "1";
        }
        const nums = el("span", "pkp-prow__nums");
        nums.append(
          el("b", "pkg-num", formatPracticePct(p.acc)),
          el("small", "pkg-num", `${p.done} / ${p.total}`),
        );
        const tag = el("span", "pkp-prow__go", stateLabel[state]);
        row.append(ring, name, nums, tag);
        row.setAttribute(
          "aria-label",
          `${p.groupName || ""} ${p.name || ""}：${p.total} 题，做过 ${p.done}，正确率 ${formatPracticePct(p.acc)}`,
        );
        row.addEventListener("click", () => {
          S?.sfx("ui-go");
          void go(row, { mode: "point", point: p.id, count: 10 });
        });
        row.addEventListener("pointerenter", () => S?.sfx("ui-hover"));
        list.append(row);
      });
    };

    for (const a of areas) {
      const b = btn("", a.name);
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(a.id === area));
      b.addEventListener("click", () => {
        area = a.id;
        local.practiceArea = a.id;
        for (const x of seg.querySelectorAll("button")) {
          x.setAttribute("aria-selected", String(x === b));
        }
        paintPoints();
      });
      seg.append(b);
    }
    const listen = btn("", "听力");
    listen.disabled = true;
    listen.dataset.off = "1";
    listen.title = "先按套练 Part I，单题随机准备中";
    listen.setAttribute("aria-disabled", "true");
    seg.append(listen);
    const listenNote = el("p", "pkp-listenote", "先按套练 Part I，单题随机准备中");
    pts.append(seg, listenNote, list);
    paintPoints();

    const kinds = el("section", "pkp-kinds");
    const kh = el("header", "pkg-sec");
    kh.append(el("small", "pkg-kicker", "BY TYPE"), el("h3", "", "按题型"));
    kinds.append(kh);
    for (const k of (ov.kinds || []).filter((x) => x.id !== "listening")) {
      const b = btn("pkp-kind");
      b.dataset.kind = k.id;
      const txt = el("span", "pkp-kind__t");
      txt.append(el("b", "", k.name), el("small", "", k.note || ""));
      b.append(txt, el("span", "pkp-kind__n pkg-num", k.total ? `${k.done}/${k.total}` : "—"));
      if (!k.total) {
        b.disabled = true;
      } else {
        b.addEventListener("click", () => {
          void go(b, { mode: "kind", kind: k.id, count: 10 });
        });
      }
      kinds.append(b);
    }

    if ((ov.reserved || []).length) {
      const res = el("div", "pkp-reserved");
      res.append(
        el("small", "pkg-kicker", "RESERVED"),
        el("p", "", "最新几套真题留给考场整套模考；考过或手动解锁后进题库。"),
      );
      for (const p of ov.reserved || []) {
        const row = el("div", "pkp-res");
        row.append(el("span", "", p.title));
        if (p.locked) {
          const u = btn("pkb-link", "解锁");
          u.addEventListener("click", () => {
            u.disabled = true;
            void g
              .call("practice.unlock", { paperId: p.paperId })
              .then(() => {
                deps.desk?.go("gamepractice");
              })
              .catch((e: unknown) => {
                u.disabled = false;
                g.toast(errorMessage(e, "没解锁"));
              });
          });
          row.append(u);
        } else {
          row.append(el("em", "", "已进题库"));
        }
        res.append(row);
      }
      kinds.append(res);
    }

    const tg = ov.tagging || {};
    if (tg.untagged) {
      kinds.append(
        el(
          "p",
          "pkp-tagnote",
          tg.state === "tagging"
            ? `碧琪在给新题标考点（${tg.untagged} 道）…`
            : `${tg.untagged} 道新题还没标考点，碧琪在线时会补上。`,
        ),
      );
    }
    if (ov.unclassified) {
      kinds.append(el("p", "pkp-tagnote", `${ov.unclassified} 道题考点没标出来，在「未分类」里。`));
    }

    const grid = el("div", "pkp-grid");
    grid.append(pts, kinds);
    body.append(grid);
    return { unmount() {} };
  }

  function mountSet(host: HTMLElement, ctx: StudyDeskViewContext = {}): StudyViewRuntime {
    const g = deps.game;
    const S = deps.stage;
    const local = ctx.local?.() || {};
    const data = local.practiceSet as PracticeSetData | undefined;
    host.classList.add("pkq", "pkp-set");

    const backTo = (): string => {
      const v = typeof local.returnView === "string" ? local.returnView : "";
      return v && v !== "gamepracset" ? v : "gamepractice";
    };
    const leaveNow = () => {
      if (ctx.go) {
        ctx.go(backTo());
      } else {
        deps.desk?.go(backTo());
      }
    };

    if (!S || !g) {
      host.append(el("p", "pkq-wait", "刷题舞台未就绪"));
      return { unmount() {} };
    }

    if (!data && ctx.local) {
      return sessions().resume(
        host,
        local,
        () => mountSet(host, { ...ctx, local: () => local }),
        leaveNow,
      );
    }
    const items = data?.items || [];
    const tight =
      items.some(
        (it) => Boolean(computePracticeSplitKey(it)) || PRACTICE_BIG_KINDS.has(it.qkind),
      ) || data?.mode === "listening";
    const form = g.equippedForm();
    const stage = S.create({
      form,
      scene: S.sceneOf(items[0]),
      compact: tight,
      total: items.length,
    });
    const back = S.closeButton(`退出刷题，${backName(backTo())}`);
    stage.top.prepend(back);
    stage.setTitle(
      data?.mode === "listening" ? "DRILL · 听力" : "DRILL · 真题",
      data?.title || "刷题",
    );
    host.append(stage.root);

    if (!items.length || !data) {
      const bodyEmpty = el("div", "pkq-body");
      const card = el("div", "pkq-card");
      card.append(
        el("h3", "pkq-stem is-zh", "这组题不在了"),
        el("p", "pkq-result__line", "回题库再开一组。"),
      );
      const b = S.actionButton(backName(backTo()), { kind: "next" });
      b.addEventListener("click", leaveNow);
      const bar = el("div", "pkq-bar");
      bar.append(el("span"), b);
      card.append(bar);
      bodyEmpty.append(card);
      host.append(bodyEmpty);
      back.addEventListener("click", leaveNow);
      stage.setEnemy(null);
      return {
        unmount() {
          stage.destroy();
        },
      };
    }

    const answered: Record<string, PracticeAnswerRecord> = { ...data.answered };
    const session = sessions().session(data, answered);
    let i = items.findIndex((it) => !answered[it.itemId]);
    if (i < 0) {
      i = items.length;
    }
    let combo = 0;
    let maxCombo = 0;
    let busy = false;
    let alive = true;
    let finished = Boolean(data.finished);
    let asking = false;
    let stars = 0;
    let picked: { answer: number | string; el: HTMLButtonElement } | null = null;
    let waveNow = -1;
    let child: StudyViewRuntime | null = null;
    const t0 = now();

    const waves = S.waves(items);
    stage.setWaveMarks(waves);

    let battle: PracticeBattleState | null = data.battle || null;
    let shownMaterial: string | null | undefined;
    let matPane: HTMLElement | null = null;
    let qCol: HTMLElement | null = null;

    const paintBattle = (opts: Record<string, unknown> = {}) => {
      stage.setHearts(battle?.hp || null, opts);
      stage.setSkill(battle?.skill ? { ...battle.skill, text: form?.skill?.text } : null);
      stage.setBuffs(battle || {});
    };

    const applyRemoved = () => {
      const it = items[i];
      const out = it ? battle?.removed?.[it.itemId] : undefined;
      if (!out || !qCol) {
        return;
      }
      const opts = [...qCol.querySelectorAll<HTMLButtonElement>(".pkq-opt")];
      opts.forEach((b, k) => {
        if (out.includes(k) && !b.classList.contains("is-out")) {
          b.classList.add("is-out", "is-out-now");
          b.disabled = true;
          b.setAttribute("aria-disabled", "true");
          if (picked?.el === b) {
            picked = null;
            b.classList.remove("is-on");
            qCol?.querySelector(".pkq-fire")?.setAttribute("aria-disabled", "true");
          }
        }
      });
    };

    const live = el("div", "pk-sr");
    live.setAttribute("aria-live", "polite");

    async function useSkill() {
      const it = items[i];
      if (
        !it ||
        busy ||
        !battle?.skill?.ready ||
        finished ||
        qCol?.querySelector(".pkq-fb, .pkq-down")
      ) {
        return;
      }
      const key = stage.skillButton;
      key.dataset.busy = "1";
      try {
        const r = await g!.call<PracticeBattleState>(
          "practice.skill",
          { setId: data!.setId, itemId: it.itemId },
          15000,
        );
        if (!alive) {
          return;
        }
        battle = { ...battle, ...r };
        stage.castSkill(battle.skill);
        paintBattle();
        if (r.used?.kind === "eliminate") {
          applyRemoved();
        }
        live.textContent = `放了技能：${battle.skill?.name || ""}`;
      } catch (e) {
        g!.toast(errorMessage(e, "技能没放出来"));
      } finally {
        delete key.dataset.busy;
      }
    }

    stage.setSkill(null, {
      onUse: () => {
        void useSkill();
      },
    });
    paintBattle({ instant: true });

    const waveOf = (idx: number): StudyStageWave =>
      waves.find((w) => idx >= w.from && idx < w.from + w.size) || waves[waves.length - 1];
    const waveRight = (w: StudyStageWave): number =>
      items.slice(w.from, w.from + w.size).filter((it) => answered[it.itemId]?.correct).length;
    const threshold = ultThreshold(form);

    const paintPips = () =>
      stage.setProgress(
        items.map((it) =>
          answered[it.itemId] ? (answered[it.itemId].correct ? "right" : "wrong") : undefined,
        ),
        i,
      );
    const paintGauge = () => {
      const { ratio, full } = computeGaugeFraction(combo, threshold);
      stage.setGauge(ratio, { full });
    };

    let audio: ExamAudioLike | null = null;
    if (data.audio?.url) {
      audio = makeAudio(data.audio.url);
      if (audio) {
        audio.preload = "metadata";
        host.append(
          typeof HTMLAudioElement !== "undefined" && audio instanceof HTMLAudioElement
            ? session.audioBar(audio)
            : recordBar(audio),
        );
      }
    } else if (data.mode === "listening") {
      host.append(el("p", "pkp-warn", "本机没有这套的原录音，只能看题。"));
    }

    const body = el("div", "pkq-body");
    host.append(body, live);

    const askLeave = () => {
      const doneCount = Object.keys(answered).length;
      if (finished || (!doneCount && !session.hasDraft())) {
        leaveNow();
        return;
      }
      if (asking) {
        return;
      }
      asking = true;
      const dialog = el("dialog", "lesson-dialog pk-drill-ask");
      dialog.setAttribute("aria-label", "退出刷题");
      dialog.append(
        el(
          "p",
          "",
          `这组做到第 ${Math.min(i + 1, items.length)} / ${items.length} 题。做过的都记下了（星星已经发了），剩下的下次再抽。`,
        ),
      );
      const row = el("div", "pk-done-actions");
      const stay = btn("pk-btn", "接着做");
      stay.dataset.kind = "go";
      stay.addEventListener("click", () => closeDialogModal(dialog, "stay"));
      const quit = btn("pk-link", `先放着，${backName(backTo())}`);
      quit.addEventListener("click", () => closeDialogModal(dialog, "leave"));
      row.append(stay, quit);
      dialog.append(row);
      host.append(dialog);
      showDialogModal(dialog);
      stay.focus();
      dialog.addEventListener(
        "close",
        () => {
          asking = false;
          const leave = dialog.returnValue === "leave";
          dialog.remove();
          if (leave) {
            leaveNow();
          }
        },
        { once: true },
      );
    };
    back.addEventListener("click", askLeave);

    function layout(it: PracticeSetItem) {
      const key = computePracticeSplitKey(it);
      if (key === shownMaterial && qCol?.isConnected) {
        return;
      }
      shownMaterial = key;
      body.replaceChildren();
      body.classList.toggle("is-split", Boolean(key));
      if (key) {
        matPane = el("article", "pkq-material");
        const k = el(
          "small",
          "",
          it.qkind === "listen-dictation" ? "PASSAGE · 听写原文" : "PASSAGE · 原文",
        );
        k.prepend(S!.icon("book"));
        const text = el("div", "pkq-material__text");
        text.textContent = data!.materials?.[key] || "";
        matPane.append(k, text);
        body.append(matPane);
      } else {
        matPane = null;
      }
      qCol = el("section", "pkq-card");
      body.append(qCol);
    }

    function enterWave(w: StudyStageWave, first: boolean) {
      waveNow = w.index;
      stage.setScene(w.scene);
      stage.setEnemy(
        {
          species: w.species,
          name: w.name,
          level: w.level,
          elite: w.elite,
          hp: w.size,
          left: w.size - waveRight(w),
        },
        { instant: first && S!.reduced() },
      );
      if (first) {
        stage.intro();
        stage.banner(
          waves.length > 1 ? `ENCOUNTER · 1 / ${waves.length}` : "ENCOUNTER",
          w.name,
          1200,
        );
      } else {
        stage.banner(
          w.elite
            ? `ELITE · ${w.index + 1} / ${waves.length}`
            : `WAVE · ${w.index + 1} / ${waves.length}`,
          w.name,
          1000,
        );
      }
    }

    function stemNode(it: PracticeSetItem, prompt: string): HTMLElement {
      const stem = el("h3", "pkq-stem");
      if (prompt.length > 110 || PRACTICE_BIG_KINDS.has(it.qkind)) {
        stem.classList.add("is-long");
      }
      if (/[\u4E00-\u9FFF]/.test(prompt.slice(0, 12))) {
        stem.classList.add("is-zh");
      }
      const parts = prompt.split(/_{3,}/);
      parts.forEach((p, k) => {
        if (k) {
          stem.append(el("span", "pkq-blank"));
        }
        stem.append(doc().createTextNode(p));
      });
      if (it.base) {
        stem.append(el("span", "pkq-base", `（${it.base}）`));
      }
      return stem;
    }

    const fieldLine = (): Node => {
      const t = doc().createElement("template");
      t.innerHTML =
        '<svg class="pkq-field__line" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><path d="M0 2h100" pathLength="1"/></svg>';
      return t.content.firstChild ?? doc().createElement("span");
    };

    const formatElapsed = (ms: number): string => {
      const s = Math.max(0, Math.round(ms / 1000));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    };

    function countTo(
      node: HTMLElement,
      to: number,
      opts: { ms?: number; after?: HTMLElement | null } = {},
    ) {
      const { ms = 700, after = null } = opts;
      const paint = (v: number) => {
        node.textContent = String(v);
        if (after) {
          node.append(after);
        }
      };
      if (S!.reduced() || !(to > 0)) {
        paint(to);
        return;
      }
      const start = perfNow();
      let lastTick = -1;
      const step = () => {
        if (!node.isConnected) {
          return;
        }
        const k = Math.min(1, (perfNow() - start) / ms);
        paint(Math.round(to * (1 - (1 - k) ** 3)));
        const tick = Math.floor(k * 8);
        if (tick !== lastTick) {
          lastTick = tick;
          S!.sfx("tally", { n: tick });
        }
        if (k < 1) {
          raf(step);
        }
      };
      step();
    }

    function mountAgain() {
      alive = false;
      try {
        audio?.pause();
      } catch {
        // Ignore audio error
      }
      session.stop();
      stage.destroy();
      host.replaceChildren();
      host.classList.remove("pkq", "pkp-set");
      child = mountSet(host, ctx);
    }

    async function ult(n: number) {
      const engine = deps.fx;
      if (!engine?.cinematic || !form) {
        return;
      }
      const u = deps.loadout?.ultOf(form) ?? {
        preset: form.ult || "burst",
        palette: form.palette,
      };
      try {
        await engine.cinematic(u.preset, {
          text: BATTLE_ULT_TITLES[u.preset] || "大招",
          sub: `${n} COMBO · ${form.name}`,
          kicker: form.name,
          art: g!.ultArt(form.id) || g!.portrait(form.id),
          palette: u.palette,
          particle: form.particle,
          form: g!.fxForm(form),
        });
      } catch {
        // Cinematic skipped or WebGL unavailable
      }
    }

    async function finish() {
      if (!alive) {
        return;
      }
      finished = true;
      try {
        audio?.pause();
      } catch {
        // Ignore audio error
      }
      shownMaterial = undefined;
      body.classList.remove("is-split");
      body.replaceChildren();
      qCol = el("section", "pkq-card");
      body.append(qCol);
      qCol.append(el("p", "pkq-wait", "结算中…"));

      let r: PracticeFinishResponse;
      try {
        r = await g!.call<PracticeFinishResponse>("practice.finish", { setId: data!.setId });
        session.stop(true);
      } catch (e) {
        qCol.replaceChildren(el("p", "pkq-wait", errorMessage(e, "结算失败，再点一次")));
        const retry = S!.ghostButton("再结算一次");
        retry.addEventListener("click", () => {
          void finish();
        });
        qCol.append(retry);
        return;
      }
      if (!alive) {
        return;
      }

      const scored = r.scored || 0;
      const acc = scored ? r.correct / scored : 0;
      const lost = Boolean(r.failed) || Boolean(battle?.hp?.down);
      const rank = computePracticeRank({ scored, correct: r.correct, lost });
      const got = (r.awards || [])
        .filter((a) => a.kind === "stars")
        .reduce((n, a) => n + (Number(a.amount) || 0), 0);
      stars += got;

      stage.setEnemy(null);
      stage.setSkill(null);
      stage.setBuffs({});
      if (!lost) {
        stage.victory(rank !== "C");
      }
      stage.setProgress(
        items.map((it) => (answered[it.itemId]?.correct ? "right" : "wrong")),
        items.length,
      );

      const card = el("div", "pkq-result");
      card.dataset.rank = rank;
      card.dataset.passed = String(acc >= 0.6);
      const badge = S!.rankBadge(rank);
      const main = el("div", "pkq-result__main");
      main.append(
        el("small", "", lost ? "DEFEATED" : rank === "S" ? "PERFECT CLEAR" : "STAGE CLEAR"),
        el("h3", "", PRACTICE_RANK_TITLE[rank]),
      );

      const stats = el("div", "pkq-stats");
      const addStat = (label: string, tone?: string) => {
        const s = el("div", "pkq-stat");
        if (tone) {
          s.dataset.tone = tone;
        }
        const b = el("b", "", "0");
        s.append(el("small", "", label), b);
        stats.append(s);
        return b;
      };
      const sRight = addStat("答对");
      const sCombo = addStat("最高连击");
      const sTime = addStat("用时");
      const sStar = addStat("星星", "gold");
      main.append(stats);

      const foes = el("div", "pkq-foes");
      for (const w of waves) {
        if (
          lost &&
          !items.slice(w.from, w.from + w.size).some((it) => Boolean(answered[it.itemId]))
        ) {
          continue;
        }
        const down = waveRight(w) === w.size;
        const c = el("span", "pkq-foechip");
        c.dataset.s = down ? "down" : "fled";
        const src = g!.art(`monster/${w.species}`);
        if (src) {
          const im = el("img");
          im.alt = "";
          im.src = src;
          c.append(im);
        }
        c.append(doc().createTextNode(w.speciesName), el("em", "", down ? "击破" : "溜了"));
        foes.append(c);
      }
      main.append(foes);

      main.append(
        el(
          "p",
          "pkq-result__line",
          lost
            ? "答对的题星星照拿，只是没有「做完一组」的奖励，也不算今天的组数。错题都在下面，看完再来一组。"
            : scored > r.correct
              ? "溜走的怪带着你的错题，过几天会回来；也能在「错题重刷」里再做原题。"
              : (r.maxCombo || 0) >= 5
                ? `全程没断，最高连击 ${r.maxCombo}。`
                : "题库里还有很多，换个考点试试。",
        ),
      );

      const act = el("div", "pkq-result__act");
      const home = backTo();
      const again = S!.actionButton(lost ? "再战一组" : "再来一组", { hint: "Enter" });
      again.classList.add("pkq-again");
      again.addEventListener("click", () => {
        if (again.dataset.busy) {
          return;
        }
        again.dataset.busy = "1";
        S!.sfx("ui-go");
        void (async () => {
          try {
            const pane = deps.desk?.pane?.();
            const params = (pane?.state?.practiceParams as Record<string, unknown> | undefined) || {
              mode: "random",
            };
            const nx = await g!.call<PracticeSetData>(
              "practice.start",
              { ...params, requestId: rid() },
              60000,
            );
            if (nx?.empty || !nx?.setId) {
              g!.toast(nx?.why || "这一类题现在没有可做的");
              delete again.dataset.busy;
              return;
            }
            if (pane?.state) {
              pane.state.practiceSet = nx;
            }
            mountAgain();
          } catch (e) {
            delete again.dataset.busy;
            g!.toast(errorMessage(e, "没打开"));
          }
        })();
      });

      const out = S!.ghostButton(backName(home));
      out.addEventListener("click", leaveNow);
      act.append(again, out);
      if (home !== "gamepractice") {
        const lib = S!.ghostButton("回题库");
        lib.addEventListener("click", () => deps.desk?.go("gamepractice"));
        act.append(lib);
      }
      card.append(badge, main, act);

      const missed = items
        .map((it, k) => ({ it, k, r: answered[it.itemId] }))
        .filter((x) => Boolean(x.r && !x.r.correct && x.r.key));
      if (missed.length) {
        const rev = el("div", "pkq-review");
        rev.append(el("small", "", `REVIEW · 这组错了 ${missed.length} 道`));
        missed.slice(0, 6).forEach((x, n) => {
          const row = el("div", "pkq-review__row");
          row.style.animationDelay = `${0.3 + n * 0.06}s`;
          row.append(
            el("i", "", String(x.k + 1).padStart(2, "0")),
            el(
              "span",
              "",
              (x.it.prompt || PRACTICE_QKIND[x.it.qkind] || "").replace(/_{3,}/g, "____"),
            ),
            el("b", "", x.r.key || ""),
          );
          row.title = x.it.prompt || "";
          rev.append(row);
        });
        card.append(rev);
      }

      qCol.replaceChildren(card);
      again.focus({ preventScroll: true });
      schedule(() => S!.sfx("rank", { rank }), S!.reduced() ? 0 : 260);
      schedule(
        () => {
          if (alive && card.isConnected && !lost) {
            void deps.loadout?.result(card, { rank });
          }
        },
        S!.reduced() ? 0 : 420,
      );

      countTo(sRight, r.correct, { after: el("em", "", `/ ${scored}`) });
      countTo(sCombo, Math.max(r.maxCombo || 0, maxCombo));
      sTime.textContent = formatElapsed(now() - t0);
      countTo(sStar, stars, { ms: 900 });
      if (got) {
        stage.addGain(got);
      }
      if (r.awards?.length) {
        schedule(() => {
          void g!.play(r.awards!, { from: badge });
        }, 500);
      } else {
        void g!.pending?.();
      }
    }

    function downCard() {
      stage.knockdown();
      const missed = items
        .map((it, k) => ({ it, k, r: answered[it.itemId] }))
        .filter((x) => Boolean(x.r && !x.r.correct));
      const card = el("div", "pkq-down");
      const head = el("div", "pkq-down__head");
      const seal = el("span", "pkq-down__seal");
      {
        const tmpl = doc().createElement("template");
        tmpl.innerHTML =
          '<svg viewBox="0 0 24 22" aria-hidden="true"><path d="M12 20.500S2.500 14.800 2.500 8.300A5 5 0 0 1 12 6a5 5 0 0 1 9.500 2.300c0 6.500-9.500 12.200-9.500 12.200z"/><path class="crack" d="M12 6.500l-2 4 3.500 2.500-2 4.500" pathLength="1"/></svg>';
        if (tmpl.content.firstChild) {
          seal.append(tmpl.content.firstChild);
        }
      }
      const ht = el("div");
      ht.append(el("small", "", "KNOCKED DOWN"), el("h3", "", "碧琪被打倒了"));
      head.append(seal, ht);
      card.append(
        head,
        el(
          "p",
          "",
          `三颗心都掉了。把这 ${missed.length} 道错题的答案逐条翻开看一遍，她就能站起来接着打——一组只有这一次。`,
        ),
      );
      const list = el("div", "pkq-down__list");
      const up = S!.actionButton("站起来", { kind: "next" });
      up.setAttribute("aria-disabled", "true");
      const check = () => {
        const ok = [...list.children].every((rowEl) => (rowEl as HTMLElement).dataset.seen === "1");
        up.setAttribute("aria-disabled", String(!ok));
        if (ok && !S!.reduced()) {
          up.classList.remove("is-ready-pop");
          void up.offsetWidth;
          up.classList.add("is-ready-pop");
        }
      };

      for (const x of missed) {
        const row = btn("pkq-down__row");
        const txt = el(
          "span",
          "",
          (x.it.prompt || PRACTICE_QKIND[x.it.qkind] || "").replace(/_{3,}/g, "____").slice(0, 220),
        );
        txt.append(el("b", "", `官方答案：${x.r.key || ""}`));
        if (x.r.why) {
          txt.append(el("em", "", x.r.why));
        }
        const badge = el("u", "", "翻开");
        row.append(el("i", "", String(x.k + 1).padStart(2, "0")), txt, badge);
        row.addEventListener("click", () => {
          if (row.dataset.seen === "1") {
            return;
          }
          row.dataset.seen = "1";
          badge.textContent = "看过了";
          S!.sfx("ui-pick");
          check();
        });
        list.append(row);
      }

      const act = el("div", "pkq-down__act");
      const quit = S!.ghostButton("不打了，结算");
      up.addEventListener("click", () => {
        if (up.getAttribute("aria-disabled") === "true" || up.dataset.busy) {
          return;
        }
        up.dataset.busy = "1";
        void (async () => {
          try {
            const r = await g!.call<PracticeBattleState>(
              "practice.revive",
              { setId: data!.setId },
              15000,
            );
            if (!alive) {
              return;
            }
            battle = { ...battle, ...r };
            stage.rise();
            paintBattle();
            S!.sfx("ui-next");
            i++;
            show();
          } catch (e) {
            delete up.dataset.busy;
            g!.toast(errorMessage(e, "没站起来，再点一次"));
          }
        })();
      });
      quit.addEventListener("click", () => {
        S!.sfx("ui-next");
        void finish();
      });
      act.append(up, quit);
      card.append(list, act);
      qCol?.querySelector(".pkq-bar")?.remove();
      qCol?.append(card);
      check();
      const firstFocus = (list.firstChild as HTMLElement | null) || up;
      firstFocus.focus?.({ preventScroll: true });
      card.scrollIntoView?.({ block: "nearest", behavior: S!.reduced() ? "auto" : "smooth" });
      live.textContent = "碧琪被打倒了，把错题看一遍就能站起来";
    }

    function feedback(it: PracticeSetItem, r: PracticeAnswerRecord, got: number) {
      const box = el("div", "pkq-fb");
      box.dataset.kind = r.correct ? "right" : "wrong";
      const headline = r.grade
        ? `${r.grade.score} / ${r.grade.max} 分`
        : r.correct
          ? "命中"
          : "被它躲开了";
      const h = el("div", "pkq-fb__head");
      const seal = el("span", "pkq-fb__seal");
      seal.append(S!.icon(r.correct ? "check" : "cross"));
      h.append(
        seal,
        el("b", "", headline),
        el("small", "", r.correct ? (combo > 1 ? `HIT · ${combo} COMBO` : "HIT") : "MISS"),
      );
      if (got) {
        const p = el("span", "pkq-fb__plus");
        p.append(S!.icon("star"), doc().createTextNode(`+${got}`));
        h.append(p);
      }
      box.append(h);

      const rowOf = (label: string, node: Node) => {
        const p = el("p", "pkq-fb__row");
        p.append(el("small", "", label), node);
        return p;
      };
      if (r.grade?.reason) {
        box.append(rowOf("碧琪评语", el("span", "", r.grade.reason)));
      }
      if (!r.grade) {
        box.append(rowOf("官方答案", el("b", "", r.key || "")));
      }
      if (r.why) {
        box.append(rowOf("官方解析", el("span", "", r.why)));
      }
      if (r.script) {
        box.append(rowOf("录音原文", el("span", "", r.script)));
      }
      if (r.grade?.reference) {
        const ref = el("details");
        ref.append(el("summary", "", "看官方参考答案"), el("p", "", r.grade.reference));
        box.append(ref);
      }
      if (r.monster) {
        box.append(
          el(
            "p",
            "pkq-fb__note",
            `这题变成了错题怪「${r.monster.name}」，过几天回来，讨伐时出变体题。`,
          ),
        );
      }

      const row = el("div", "pkq-fb__act");
      const next = S!.actionButton(i + 1 < items.length ? "下一题" : "结算", {
        kind: "next",
        hint: "Enter",
      });
      next.classList.add("pkq-next");
      next.addEventListener("click", () => {
        S!.sfx("ui-next");
        i++;
        show();
      });

      const lecture = createStudyLecture({ doc: doc() });
      row.append(
        next,
        ...lecture.makeExplanation({
          box,
          row,
          makeButton: (label) => S!.ghostButton(label),
          base: { setId: data!.setId, itemId: it.itemId },
          request: (payload) => g!.call("practice.explain", payload, 260000),
          openModel: () => deps.desk?.openBuiltinModel?.(),
        }),
      );
      box.append(row);
      qCol?.append(box);
      next.focus({ preventScroll: true });
      box.scrollIntoView?.({ block: "nearest", behavior: S!.reduced() ? "auto" : "smooth" });
    }

    async function submit(
      answer: number | string,
      b: HTMLButtonElement | null,
      opts: { essay?: boolean; field?: HTMLElement | null } = {},
    ) {
      const { essay = false, field = null } = opts;
      if (busy || !alive || !qCol) {
        return;
      }
      busy = true;
      const it = items[i];
      const w = waveOf(i);
      const controls = [
        ...qCol.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLTextAreaElement>(
          "button, input, textarea",
        ),
      ];
      for (const x of controls) {
        x.disabled = true;
      }
      const fire = qCol.querySelector<HTMLButtonElement>(".pkq-fire");
      if (fire) {
        fire.dataset.busy = "1";
      }
      S!.sfx("ui-go");
      b?.classList.add("is-lock");
      const waitNote = essay ? el("p", "pkq-wait", "碧琪在按考场细则阅卷…") : null;
      if (waitNote) {
        qCol.querySelector(".pkq-bar")?.before(waitNote);
      }

      let r: PracticeAnswerRecord;
      try {
        r = await g!.call<PracticeAnswerRecord>(
          "practice.answer",
          { setId: data!.setId, itemId: it.itemId, answer },
          essay ? 90000 : 20000,
        );
      } catch (e) {
        for (const x of controls) {
          x.disabled = false;
        }
        b?.classList.remove("is-lock");
        if (fire) {
          delete fire.dataset.busy;
        }
        waitNote?.remove();
        busy = false;
        const msg = errorMessage(e, "没记上，再交一次");
        live.textContent = msg;
        g!.toast(msg);
        return;
      }
      if (!alive) {
        return;
      }
      waitNote?.remove();
      b?.classList.remove("is-lock");
      session.answeredItem(it, r);

      const list = qCol.querySelector(".pkq-opts");
      list?.classList.add("is-done");
      if (list) {
        const all = [...list.querySelectorAll<HTMLButtonElement>(".pkq-opt")];
        const keyEl =
          it.options && r.answer !== undefined
            ? all[r.answer]
            : all.find((x) => x.dataset.key === r.key);
        keyEl?.classList.add("is-answer");
        b?.classList.remove("is-on");
        if (!r.correct) {
          b?.classList.add("is-wrong");
        }
      }
      if (field) {
        field.dataset.s = r.correct ? "right" : "wrong";
      }
      combo = r.combo || 0;
      maxCombo = Math.max(maxCombo, combo);
      const isWaveLast = i === w.from + w.size - 1;
      if (r.correct) {
        const crit = combo > 0 && combo % 5 === 0;
        stage.strike({
          crit,
          damage: Math.round((96 + combo * 6) * (crit ? 1.8 : 1) + random() * 9),
          kill: isWaveLast && waveRight(w) === w.size,
        });
      } else if (r.battle?.guarded) {
        stage.guarded();
      } else {
        stage.counter();
      }
      if (r.battle) {
        battle = { ...battle, ...r.battle };
        paintBattle();
      }
      if (isWaveLast && waveRight(w) < w.size) {
        const foeNow = stage.enemy;
        schedule(
          () => {
            if (alive && stage.enemy === foeNow) {
              stage.flee(w.size - waveRight(w));
            }
          },
          S!.reduced() ? 0 : 620,
        );
      }
      stage.setCombo(combo);
      paintGauge();
      paintPips();
      if (r.correct && combo > 0 && combo % threshold === 0) {
        void ult(combo);
      }
      const got = (r.awards || [])
        .filter((a) => a.kind === "stars")
        .reduce((n, a) => n + (Number(a.amount) || 0), 0);
      if (got) {
        stars += got;
        stage.addGain(got);
      }
      if (r.awards?.length) {
        void g!.play(r.awards, { from: stage.foe });
      }
      qCol.querySelector(".pkq-bar")?.remove();
      feedback(it, r, got);
      live.textContent = r.correct ? "答对了" : "没答对";

      if (r.battle?.down || r.battle?.failed) {
        const nextBtn = qCol.querySelector<HTMLButtonElement>(".pkq-fb .pkq-next");
        if (nextBtn) {
          const textNode = nextBtn.querySelector(".pkq-act__text");
          if (textNode) {
            textNode.textContent = r.battle.failed ? "结算" : "看看哪里错了";
          }
          const fresh = nextBtn.cloneNode(true) as HTMLButtonElement;
          nextBtn.replaceWith(fresh);
          const isFailed = Boolean(r.battle.failed);
          fresh.addEventListener("click", () => {
            S!.sfx("ui-next");
            if (isFailed) {
              stage.knockdown();
              void finish();
            } else {
              qCol?.querySelector(".pkq-fb")?.remove();
              qCol?.querySelector(".pkq-opts")?.remove();
              downCard();
            }
          });
          fresh.focus({ preventScroll: true });
        }
        if (r.battle.failed) {
          stage.knockdown();
        }
      }
    }

    function choose(
      answer: number | string,
      b: HTMLButtonElement,
      list: HTMLElement,
      fire: HTMLButtonElement,
    ) {
      if (busy) {
        return;
      }
      if (picked?.el === b) {
        void submit(answer, b);
        return;
      }
      picked = { answer, el: b };
      session.write(items[i], answer);
      S!.sfx("ui-pick");
      for (const n of list.querySelectorAll(".pkq-opt")) {
        n.classList.toggle("is-on", n === b);
        n.setAttribute("aria-pressed", String(n === b));
      }
      if (fire.getAttribute("aria-disabled") === "true") {
        fire.setAttribute("aria-disabled", "false");
        if (!S!.reduced()) {
          fire.classList.remove("is-ready-pop");
          void fire.offsetWidth;
          fire.classList.add("is-ready-pop");
        }
      }
    }

    function show() {
      const it = items[i];
      if (!it) {
        void finish();
        return;
      }
      session.position(i);
      const w = waveOf(i);
      if (w && w.index !== waveNow) {
        enterWave(w, waveNow < 0);
      }
      paintPips();
      paintGauge();
      layout(it);
      if (!qCol) {
        return;
      }
      qCol.replaceChildren();
      busy = false;
      picked = null;
      if (!S!.reduced()) {
        qCol.classList.remove("is-in");
        void qCol.offsetWidth;
        qCol.classList.add("is-in");
      }

      const meta = el("div", "pkq-meta");
      meta.append(
        el(
          "span",
          "pkq-chip is-no",
          `${String(i + 1).padStart(2, "0")} / ${String(items.length).padStart(2, "0")}`,
        ),
        el("span", "pkq-chip", PRACTICE_QKIND[it.qkind] || "真题"),
      );
      if (it.point && it.point !== "未分类") {
        meta.append(el("span", "pkq-chip is-point", it.point));
      }
      const diffLevel = it.difficulty ? PRACTICE_DIFFICULTY[it.difficulty] : 0;
      if (diffLevel) {
        const c = el("span", "pkq-chip", `难度 ${it.difficulty}`);
        const dots = el("span", "pkq-dots");
        for (let k = 1; k <= 3; k++) {
          const d = el("i");
          if (k <= diffLevel) {
            d.dataset.on = "1";
          }
          dots.append(d);
        }
        c.append(dots);
        meta.append(c);
      }
      meta.append(
        el("span", "pkq-src", `${it.paper || ""}${it.no ? ` · 原卷第 ${it.no} 题` : ""}`),
      );

      const prompt =
        it.qkind === "listen-response"
          ? "听问句，选最佳应答"
          : it.qkind === "listen-dialogue"
            ? "听对话，回答问题"
            : it.qkind === "listen-conversation"
              ? "听长对话 / 短文，回答问题"
              : it.prompt || it.stem || "";
      qCol.append(meta, stemNode(it, prompt));

      const fire = S!.actionButton("出手", { hint: "Enter" });
      fire.classList.add("pkq-fire");
      fire.setAttribute("aria-disabled", "true");
      const bar = el("div", "pkq-bar");
      const keys = el("div", "pkq-keys");
      bar.append(keys, fire);
      const appendHint = (...parts: Array<string | Node>) => {
        for (const p of parts) {
          keys.append(typeof p === "string" ? doc().createTextNode(p) : p);
        }
      };
      const kbd = (text: string) => el("kbd", "", text);

      if (it.options || it.qkind === "term-match") {
        const opts: Array<{ answer: number | string; key: string; text: string }> = it.options
          ? it.options.map((o, k) => ({
              answer: k,
              key: "ABCDEFGH"[k] || String(k + 1),
              text: o,
            }))
          : letterChoices((it.material && data!.materials?.[it.material]) || "").map((L) => ({
              answer: L.letter,
              key: L.letter,
              text: L.text,
            }));
        const list = el("div", "pkq-opts");
        list.setAttribute("role", "group");
        list.setAttribute("aria-label", "选项");
        if (it.qkind === "term-match") {
          list.classList.add("is-letters");
        } else if (opts.some((o) => o.text.length > 34)) {
          list.classList.add("is-list");
        }
        for (const o of opts) {
          const b = S!.optionButton(o.key, o.text);
          b.addEventListener("click", () => choose(o.answer, b, list, fire));
          list.append(b);
          if (session.drafts[it.itemId] === o.answer) {
            picked = { answer: o.answer, el: b };
            b.classList.add("is-on");
            b.setAttribute("aria-pressed", "true");
            fire.setAttribute("aria-disabled", "false");
          }
        }
        qCol.append(list);
        if (it.qkind === "term-match") {
          sessions().terms({
            it,
            data: data!,
            list,
            qCol,
            state: session,
            answered,
            fire,
            clear: () => {
              picked = null;
            },
          });
        }
        fire.addEventListener("click", () => {
          if (!picked || busy || fire.getAttribute("aria-disabled") === "true") {
            return;
          }
          void submit(picked.answer, picked.el);
        });
        if (it.options && opts.length) {
          appendHint(
            kbd("1"),
            "–",
            kbd(String(opts.length)),
            " 或 ",
            kbd("A"),
            "–",
            kbd(opts[opts.length - 1].key),
            " 选 · 再按一次或 ",
            kbd("Enter"),
            " 出手",
          );
        } else {
          appendHint("点一项，选错了可以改 · ", kbd("Enter"), " 出手");
        }
      } else if (PRACTICE_BIG_KINDS.has(it.qkind)) {
        const ta = el("textarea", "pkq-essay");
        ta.rows = it.qkind === "writing" ? 11 : 7;
        ta.placeholder =
          it.qkind === "writing"
            ? "在这里写作文（80–100 词）。写完交给碧琪阅卷。"
            : "在这里写中文译文。";
        ta.setAttribute("aria-label", "你的作答");
        session.bind(ta, it, fire);
        const updateReady = () => fire.setAttribute("aria-disabled", String(!ta.value.trim()));
        ta.addEventListener("input", updateReady);
        updateReady();
        fire.addEventListener("click", () => {
          if (busy || !ta.value.trim()) {
            ta.focus();
            return;
          }
          void submit(ta.value, fire, { essay: true });
        });
        qCol.append(ta);
        appendHint(
          it.qkind === "writing" ? "按考场五档细则判分，约半分钟" : "按准确 8 + 通顺 4 判分",
        );
      } else {
        const fillForm = el("form", "pkq-fill");
        const field = el("div", "pkq-field");
        const input = el("input", "pkq-input");
        input.autocomplete = "off";
        input.spellcheck = false;
        input.autocapitalize = "off";
        input.placeholder = it.qkind === "word-form" ? "填词的正确形式" : "填答案（1–3 个词）";
        input.setAttribute("aria-label", "你的答案");
        field.append(input, fieldLine());
        fillForm.append(field);
        qCol.append(fillForm);
        session.bind(input, it, fire);
        input.addEventListener("input", () => {
          const ok = Boolean(input.value.trim());
          if (ok && fire.getAttribute("aria-disabled") === "true") {
            S!.sfx("ui-pick");
          }
          fire.setAttribute("aria-disabled", String(!ok));
        });
        const goSubmit = () => {
          if (busy) {
            return;
          }
          if (!input.value.trim()) {
            input.focus();
            return;
          }
          void submit(input.value, fire, { field });
        };
        fillForm.addEventListener("submit", (e) => {
          e.preventDefault();
          goSubmit();
        });
        fire.addEventListener("click", goSubmit);
        appendHint(kbd("Enter"), " 出手 · 不分大小写");
        schedule(() => {
          if (alive && input.isConnected) {
            input.focus({ preventScroll: true });
          }
        }, 60);
      }

      qCol.append(bar);
      qCol.scrollTop = 0;
      if (!matPane) {
        body.scrollTop = 0;
      }
      applyRemoved();
    }

    show();

    return {
      unmount() {
        alive = false;
        session.stop();
        stage.destroy();
        try {
          audio?.pause();
        } catch {
          // Ignore audio error
        }
        child?.unmount?.();
      },
      keydown(event: KeyboardEvent) {
        if (child) {
          child.keydown?.(event);
          return;
        }
        if (event.metaKey || event.ctrlKey || event.altKey) {
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          askLeave();
          return;
        }
        if (host.querySelector("dialog[open]")) {
          return;
        }
        const target = event.target instanceof Element ? event.target : null;
        const tag = target?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") {
          return;
        }
        const key = String(event.key || "").toLowerCase();
        const choices = [
          ...(qCol?.querySelectorAll<HTMLButtonElement>(".pkq-opt:not(:disabled)") || []),
        ];
        if (choices.length && !qCol?.querySelector(".pkq-fb")) {
          const byKey = choices.findIndex((c) => c.dataset.key?.toLowerCase() === key);
          const idx = /^[1-9]$/.test(key) ? Number(key) - 1 : byKey;
          if (idx >= 0 && idx < choices.length) {
            event.preventDefault();
            choices[idx].click();
            return;
          }
        }
        if (key === "q" && battle?.skill?.ready) {
          event.preventDefault();
          stage.skillButton.click();
          return;
        }
        if (event.key === "Enter") {
          if (target?.closest("button:not(.pkq-opt),.pkq-act")) {
            return;
          }
          const next = qCol?.querySelector<HTMLButtonElement>(
            ".pkq-fb .pkq-next, .pkq-result .pkq-again",
          );
          const fire = qCol?.querySelector<HTMLButtonElement>('.pkq-fire[aria-disabled="false"]');
          const actionBtn = next || fire;
          if (actionBtn) {
            event.preventDefault();
            actionBtn.click();
          }
        }
      },
    };
  }

  function register(): boolean {
    const d = deps.desk;
    if (!d?.registerView) {
      return false;
    }
    d.registerView("gamepractice", {
      title: "刷题",
      wide: true,
      mount: (h, c) => mountHome(h, c),
    });
    d.registerView("gamepracset", {
      title: "刷题",
      wide: true,
      mount: (h, c) => mountSet(h, c),
      keydown: (e, ctx) => ctx.pane?.runtime?.keydown?.(e),
    });
    return true;
  }

  return {
    openSet,
    startPoint,
    letterChoices,
    recordBar,
    mountHome,
    mountSet,
    register,
  };
}
