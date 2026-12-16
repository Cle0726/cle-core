/**
 * Study desk reward layer: Web Audio sound synthesis, red-pen feedback sheet,
 * combo badges, flying stars, streak seal stamps, star jar, completion screen,
 * sticker reactions, and progress ink bar.
 * Migrated from legacy `laolao-desk-reward.js` into native `cle-core` TypeScript.
 * Zero global `window.__*` mutations, zero `MutationObserver`, zero module-load side effects.
 */

export const REWARD_SVG_NS = "http://www.w3.org/2000/svg";
export const REWARD_SOUND_KEY = "pinkie.study.sound.v1";
export const REWARD_STAR_PATH =
  "M12 2.8l2.75 5.7 6.15.75-4.55 4.25 1.2 6.15L12 16.6l-5.55 3.05 1.2-6.15L3.1 9.25l6.15-.75z";

export const REWARD_STICKER_SLOTS = {
  cheer: "correct",
  oops: "wrong-eraser",
  combo: "streak3",
  focus: "thinking-pencil",
  finish: "done-stamp",
  jar: "done-stamp",
  leave: "asleep",
  quiet: "exam-day",
} as const;

export type RewardStickerSlot = keyof typeof REWARD_STICKER_SLOTS;

export const REWARD_RIGHT_LINES: readonly string[] = [
  "稳。",
  "这个记住了。",
  "一下就想起来了。",
  "对，就是它。",
  "漂亮。",
  "记得很牢嘛。",
];

export const REWARD_WRONG_LINES: readonly string[] = [
  "没关系，再看一眼。",
  "这个容易混，正常。",
  "记一下荧光笔那几个字。",
  "下次就对了。",
];

export interface SoundPrefs {
  on: boolean;
  volume: "low" | "mid";
}

export type SoundName = "tick" | "right" | "wrong" | "combo" | "stamp" | "finish" | "pop";

export interface SoundOptions {
  bell?: boolean;
}

export interface GsapTweenLike {
  progress?: (value: number) => void;
  kill?: () => void;
  isActive?: () => boolean;
}

export interface GsapLike {
  to: (target: unknown, vars: Record<string, unknown>) => GsapTweenLike;
  fromTo: (
    target: unknown,
    from: Record<string, unknown>,
    vars: Record<string, unknown>,
  ) => GsapTweenLike;
  set: (target: unknown, vars: Record<string, unknown>) => void;
  ticker?: { sleep: () => void };
  globalTimeline?: {
    getChildren: (nested?: boolean, tweens?: boolean, timelines?: boolean) => GsapTweenLike[];
  };
}

export interface RewardMotionAdapter {
  reduced?: boolean;
  gsap?: GsapLike | null;
  splitIn?: (node: Element | null, opts?: Record<string, unknown>) => unknown;
  drawIn?: (path: SVGPathElement, opts?: Record<string, unknown>) => unknown;
  confettiAt?: (node: Element | null, size?: "small" | "large") => unknown;
}

export interface RewardFeedbackOptions {
  kind?: "right" | "wrong" | "partial";
  title?: string;
  line?: string;
  answerHtml?: string;
  missing?: string[];
  again?: boolean;
  silent?: boolean;
  onContinue?: () => unknown;
}

export interface RewardFeedbackHandle {
  close: () => Promise<void>;
  sheet: HTMLDivElement;
}

export interface RewardStreakSpec {
  days?: number;
  week?: boolean[];
  weekKind?: Array<"stamped" | "leave" | "future" | "open" | string>;
  leave?: Array<boolean | number>;
  caption?: string;
  pending?: boolean;
}

export interface RewardStreakHandle {
  el: HTMLElement;
  seal: HTMLDivElement;
  stamp: () => Promise<unknown>;
}

export interface RewardStarJarSpec {
  unit?: "sets" | "stars";
  goal?: number;
  today?: number;
}

export interface RewardStarJarHandle {
  el: HTMLElement;
  svg: SVGSVGElement;
  readonly today: number;
  goal: number;
  paint: (animate: boolean) => Promise<void>;
  add: (n?: number) => Promise<void>;
  set: (n?: number) => Promise<void>;
  bump: () => Promise<void>;
  full: () => Promise<void>;
}

export interface RewardSummary {
  failed?: boolean;
  quiet?: boolean;
  stars?: number;
  accuracy?: number;
  ms?: number;
  maxCombo?: number;
  firstFinishToday?: boolean;
  backLabel?: string;
  week?: boolean[];
  leave?: Array<boolean | number>;
  streak?: {
    current?: number;
    best?: number;
    stampedToday?: boolean;
    leaveUsedYesterday?: boolean;
    week?: boolean[];
    weekKind?: string[];
    leave?: Array<boolean | number>;
  };
  jar?: {
    today?: number;
    goal?: number;
    unit?: "sets" | "stars";
    filledNow?: boolean;
  };
  nextSuggestion?: unknown;
}

export interface RewardCompleteOptions {
  /** Set false on the dedicated result page to show only labels, state and actions. */
  showCommentary?: boolean;
  cheer?: Promise<string | { line?: string } | null> | string | { line?: string } | null;
  requireSuggestion?: boolean;
  onAgain?: () => void;
  onBack?: () => void;
  onRetry?: () => Promise<boolean> | boolean;
}

export interface RewardCompleteHandle {
  close: () => void;
  screen: HTMLElement;
  jar: RewardStarJarHandle | null;
  streak: RewardStreakHandle | null;
}

export interface RewardLines {
  pick: (kind?: "right" | "wrong") => string;
  combo: (n: number) => string;
  title: (summary?: RewardSummary) => string;
  event: (summary?: RewardSummary) => string;
  local: (summary?: RewardSummary) => string;
  failed: string;
  exit: (n: number) => string;
  pending: (n: number) => string;
  rightTitle: string;
  wrongTitle: string;
  partialTitle: string;
  again: string;
  judging: string;
}

export interface RewardControllerDeps {
  getMotion?: (node?: Element | null) => RewardMotionAdapter;
  getStickerSrc?: (name: string) => string;
  storage?: Pick<Storage, "getItem"> | null;
}

export interface RewardController {
  soundKey: string;
  slots: typeof REWARD_STICKER_SLOTS;
  soundPrefs: () => SoundPrefs;
  sound: (name: SoundName, opts?: SoundOptions) => void;
  armAudio: () => void;
  attachLifecycle: () => () => void;
  lines: RewardLines;
  feedbackSheet: (host: HTMLElement, opts?: RewardFeedbackOptions) => RewardFeedbackHandle;
  comboBadge: (host: HTMLElement, n: number) => HTMLDivElement;
  starsFly: (
    fromEl: HTMLElement | null,
    toEl: Element | null,
    n: number,
    opts?: { sound?: boolean },
  ) => Promise<void>;
  stampStreak: (host: HTMLElement, spec?: RewardStreakSpec) => RewardStreakHandle;
  starJar: (host: HTMLElement, spec?: RewardStarJarSpec) => RewardStarJarHandle;
  completeScreen: (
    host: HTMLElement,
    summary?: RewardSummary,
    opts?: RewardCompleteOptions,
  ) => RewardCompleteHandle;
  sticker: (host: HTMLElement, slot?: RewardStickerSlot | string) => Promise<void>;
  paintProgress: (track: HTMLElement | null, ratio: number) => Promise<void>;
  clock: (ms: number) => string;
  suspend: () => void;
  stop: () => void;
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
  if (text != null) {
    n.textContent = text;
  }
  return n;
}

export function readSoundPrefs(storage?: Pick<Storage, "getItem"> | null): SoundPrefs {
  try {
    const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    const raw = JSON.parse(store?.getItem(REWARD_SOUND_KEY) || "") as {
      on?: boolean;
      volume?: string;
    };
    if (raw && typeof raw === "object") {
      return { on: raw.on !== false, volume: raw.volume === "mid" ? "mid" : "low" };
    }
  } catch {
    // Default to sound on at low volume.
  }
  return { on: true, volume: "low" };
}

export function formatClock(ms: number): string {
  const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function comboLine(n: number): string {
  if (n === 3) {
    return "连对 3 个！";
  }
  if (n === 5) {
    return "5 个了，手感来了";
  }
  if (n === 10) {
    return "10 连对！碧琪要给你鼓掌了";
  }
  if (n > 0 && n % 5 === 0) {
    return `${n} 连对，停不下来了吧`;
  }
  return "";
}

export function titleForSummary(summary: RewardSummary = {}): string {
  if (summary.failed) {
    return "这一页背完啦";
  }
  return summary.quiet ? "这一页背完了" : "这一页背完啦";
}

export function eventLineForSummary(summary: RewardSummary = {}): string {
  if (summary.failed) {
    return "";
  }
  const days = (summary.streak?.current || 0) | 0;
  const out: string[] = [];
  if (summary.jar?.filledNow) {
    out.push(summary.jar?.unit === "sets" ? "今天的两组背完了" : "今天的星星罐装满了");
  }
  if (summary.streak?.leaveUsedYesterday) {
    out.push("昨天用了一张请假条，连续还在");
  } else if (summary.firstFinishToday && days === 1) {
    out.push("今天从第 1 天盖起");
  }
  return out.join(" · ");
}

export function localLineForSummary(summary: RewardSummary = {}): string {
  const accuracy = Number(summary.accuracy) || 0;
  if (summary.quiet) {
    return "稳住节奏，今晚早点睡";
  }
  if (accuracy === 1) {
    return "一道没错，记得很牢";
  }
  if (accuracy >= 0.8) {
    return "大部分都记住了，错的下组先看";
  }
  return "错的那几道，下一组先看它们";
}

export function resolveLeaveSet(leave?: Array<boolean | number>): Set<number> {
  const set = new Set<number>();
  if (Array.isArray(leave)) {
    leave.forEach((v, i) => {
      if (v === true) {
        set.add(i);
      } else if (typeof v === "number") {
        set.add(v);
      }
    });
  }
  return set;
}

export function beijingWeekdayIndexReward(at = Date.now()): number {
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

export function createRewardController(deps: RewardControllerDeps = {}): RewardController {
  const live = new Set<GsapTweenLike>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let sleepId: ReturnType<typeof setTimeout> | undefined;
  let audio: AudioContext | null = null;
  let master: GainNode | null = null;
  let gesture = false;
  let popsLeft = 0;
  let jarSeq = 0;
  const voices: Array<{ gain: GainNode; stop: () => void }> = [];
  const lastPick: Record<string, string> = {};
  let noise: AudioBuffer | null = null;

  const later = (fn: () => void, ms: number): ReturnType<typeof setTimeout> => {
    const id = setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
    return id;
  };

  const clearTimers = () => {
    for (const id of timers) {
      clearTimeout(id);
    }
    timers.clear();
    clearTimeout(sleepId);
    sleepId = undefined;
  };

  const soundPrefs = () => readSoundPrefs(deps.storage);

  const motionOf = (node?: Element | null): RewardMotionAdapter =>
    deps.getMotion?.(node) || { reduced: false, gsap: null };

  const gsapOf = (motion: RewardMotionAdapter): GsapLike | null => motion.gsap || null;

  function scheduleSleep(gsap: GsapLike | null): void {
    if (!gsap?.ticker) {
      return;
    }
    clearTimeout(sleepId);
    sleepId = setTimeout(() => {
      sleepId = undefined;
      const kids = gsap.globalTimeline?.getChildren(true, true, true) || [];
      if (!kids.some((t) => t.isActive?.())) {
        gsap.ticker?.sleep();
      }
    }, 320);
  }

  function tween(
    gsap: GsapLike | null,
    target: unknown,
    vars: Record<string, unknown>,
  ): Promise<void> {
    if (!gsap || target == null) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const ref: { obj?: GsapTweenLike } = {};
      let settled = false;
      const done = () => {
        if (settled) {
          return;
        }
        settled = true;
        if (ref.obj) {
          live.delete(ref.obj);
        }
        scheduleSleep(gsap);
        resolve();
      };
      const update = vars.onUpdate as ((this: unknown) => void) | undefined;
      const complete = vars.onComplete as (() => void) | undefined;
      ref.obj = gsap.to(target, {
        ...vars,
        onUpdate(this: unknown) {
          update?.call(this);
        },
        onComplete() {
          complete?.();
          done();
        },
        onInterrupt: done,
      });
      live.add(ref.obj);
    });
  }

  function tweenFrom(
    gsap: GsapLike | null,
    target: unknown,
    from: Record<string, unknown>,
    vars: Record<string, unknown>,
  ): Promise<void> {
    if (!gsap || target == null) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const ref: { obj?: GsapTweenLike } = {};
      let settled = false;
      const done = () => {
        if (settled) {
          return;
        }
        settled = true;
        if (ref.obj) {
          live.delete(ref.obj);
        }
        scheduleSleep(gsap);
        resolve();
      };
      const update = vars.onUpdate as ((this: unknown) => void) | undefined;
      const complete = vars.onComplete as (() => void) | undefined;
      ref.obj = gsap.fromTo(target, from, {
        ...vars,
        onUpdate(this: unknown) {
          update?.call(this);
        },
        onComplete() {
          complete?.();
          done();
        },
        onInterrupt: done,
      });
      live.add(ref.obj);
    });
  }

  function fade(
    node: HTMLElement | Element | null,
    from: number,
    to: number,
    ms = 120,
  ): Promise<void> {
    if (!node) {
      return Promise.resolve();
    }
    const styled = node as HTMLElement;
    if (typeof styled.animate !== "function") {
      if (styled.style) {
        styled.style.opacity = String(to);
      }
      return Promise.resolve();
    }
    const anim = styled.animate([{ opacity: from }, { opacity: to }], {
      duration: ms,
      easing: "ease-out",
      fill: "forwards",
    });
    return anim.finished
      .catch(() => {})
      .then(() => {
        if (styled.isConnected && styled.style) {
          styled.style.opacity = String(to);
        }
        anim.cancel();
      });
  }

  const deskRoot = (node: Element | null): HTMLElement | null =>
    (node?.closest?.("#pinkie-study-desk") as HTMLElement | null) || (node as HTMLElement | null);

  function point(
    node: Element,
    root: HTMLElement,
  ): { x: number; y: number; sx: number; sy: number } {
    const a = node.getBoundingClientRect();
    const b = root.getBoundingClientRect();
    const sx = b.width / (root.offsetWidth || b.width) || 1;
    const sy = b.height / (root.offsetHeight || b.height) || 1;
    return {
      x: (a.left - b.left) / sx + a.width / sx / 2,
      y: (a.top - b.top) / sy + a.height / sy / 2,
      sx,
      sy,
    };
  }

  function starNode(): SVGSVGElement {
    const svg = document.createElementNS(REWARD_SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "pk-fly-star");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(REWARD_SVG_NS, "path");
    path.setAttribute("d", REWARD_STAR_PATH);
    path.setAttribute("fill", "#E5488F");
    svg.append(path);
    return svg;
  }

  function killMotion(): void {
    for (const t of live) {
      try {
        t.progress?.(1);
      } catch {
        // Already finished.
      }
      t.kill?.();
    }
    live.clear();
    document.querySelectorAll(".pk-fly-layer").forEach((n) => n.remove());
    clearTimers();
    motionOf(null).gsap?.ticker?.sleep();
  }

  function suspendAudio(): void {
    for (const v of voices.splice(0)) {
      v.stop();
    }
    if (audio && audio.state === "running") {
      audio.suspend().catch(() => {});
    }
  }

  function ensureAudio(): AudioContext | null {
    if (audio) {
      return audio;
    }
    const win = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const AC = win.AudioContext || win.webkitAudioContext;
    if (!AC) {
      return null;
    }
    audio = new AC();
    master = audio.createGain();
    master.gain.value = soundPrefs().volume === "mid" ? 0.32 : 0.18;
    master.connect(audio.destination);
    return audio;
  }

  function armAudio(): void {
    gesture = true;
    const ctx = ensureAudio();
    if (ctx && ctx.state === "suspended" && !document.hidden) {
      ctx.resume().catch(() => {});
    }
  }

  function noiseBuffer(ctx: AudioContext): AudioBuffer {
    if (noise) {
      return noise;
    }
    const len = Math.max(1, Math.floor(ctx.sampleRate * 0.05));
    noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return noise;
  }

  function env(gain: GainNode, peak: number, hold: number, release: number): void {
    const t = gain.context.currentTime;
    const level = Math.max(0.0001, peak);
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(level, t + 0.004);
    gain.gain.setValueAtTime(level, t + 0.004 + Math.max(0, hold));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.004 + Math.max(0, hold) + release);
  }

  function beginVoice(ms: number): { ctx: AudioContext; gain: GainNode; t: number } | null {
    const prefs = soundPrefs();
    if (!prefs.on || !gesture || document.hidden || (document.hasFocus && !document.hasFocus())) {
      return null;
    }
    const ctx = ensureAudio();
    if (!ctx || !master) {
      return null;
    }
    master.gain.value = prefs.volume === "mid" ? 0.32 : 0.18;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    while (voices.length >= 3) {
      voices.shift()?.stop();
    }
    const gain = ctx.createGain();
    gain.connect(master);
    const voice = {
      gain,
      stop() {
        try {
          gain.disconnect();
        } catch {
          // Already disconnected.
        }
        const i = voices.indexOf(voice);
        if (i >= 0) {
          voices.splice(i, 1);
        }
      },
    };
    voices.push(voice);
    later(() => voice.stop(), ms);
    return { ctx, gain, t: ctx.currentTime };
  }

  function osc(
    ctx: AudioContext,
    type: OscillatorType,
    freq: number,
    when: number,
    dur: number,
    dest: AudioNode,
    level = 1,
  ): OscillatorNode {
    const node = ctx.createOscillator();
    const g = ctx.createGain();
    node.type = type;
    node.frequency.setValueAtTime(freq, when);
    g.gain.value = level;
    node.connect(g);
    g.connect(dest);
    node.start(when);
    node.stop(when + dur);
    return node;
  }

  function sound(name: SoundName, opts: SoundOptions = {}): void {
    if (name === "tick") {
      const v = beginVoice(90);
      if (!v) {
        return;
      }
      env(v.gain, 0.5, 0.008, 0.03);
      osc(v.ctx, "triangle", 1800, v.t, 0.04, v.gain);
    } else if (name === "right") {
      const v = beginVoice(420);
      if (!v) {
        return;
      }
      env(v.gain, 1, 0.2, 0.16);
      [1319, 1760].forEach((freq, i) => {
        const when = v.t + i * 0.13;
        osc(v.ctx, "sine", freq, when, 0.07, v.gain, 0.82);
        osc(v.ctx, "triangle", freq, when, 0.07, v.gain, 0.18);
      });
    } else if (name === "wrong") {
      const v = beginVoice(300);
      if (!v) {
        return;
      }
      env(v.gain, 0.6, 0.18, 0.1);
      const node = v.ctx.createOscillator();
      node.type = "sine";
      node.frequency.setValueAtTime(196, v.t);
      node.frequency.linearRampToValueAtTime(165, v.t + 0.18);
      const lp = v.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 900;
      node.connect(lp);
      lp.connect(v.gain);
      node.start(v.t);
      node.stop(v.t + 0.2);
    } else if (name === "combo") {
      const v = beginVoice(520);
      if (!v) {
        return;
      }
      env(v.gain, 0.85, 0.22, 0.22);
      [1047, 1319, 1568, 2093].forEach((freq, i) =>
        osc(v.ctx, "triangle", freq, v.t + i * 0.055, 0.055, v.gain),
      );
    } else if (name === "stamp") {
      const v = beginVoice(240);
      if (!v) {
        return;
      }
      env(v.gain, 0.9, 0.12, 0.08);
      const node = v.ctx.createOscillator();
      node.type = "sine";
      node.frequency.setValueAtTime(90, v.t);
      node.frequency.exponentialRampToValueAtTime(50, v.t + 0.12);
      node.connect(v.gain);
      node.start(v.t);
      node.stop(v.t + 0.13);
      const src = v.ctx.createBufferSource();
      src.buffer = noiseBuffer(v.ctx);
      const bp = v.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 1200;
      bp.Q.value = 0.8;
      const g = v.ctx.createGain();
      g.gain.value = 0.4;
      src.connect(bp);
      bp.connect(g);
      g.connect(v.gain);
      src.start(v.t);
      src.stop(v.t + 0.03);
    } else if (name === "finish") {
      const v = beginVoice(1200);
      if (!v) {
        return;
      }
      env(v.gain, 0.72, 0.45, 0.6);
      for (const freq of [523.25, 659.25, 783.99]) {
        osc(v.ctx, "sine", freq, v.t, 0.45, v.gain, 0.34);
      }
      osc(v.ctx, "triangle", 1046.5, v.t, 0.45, v.gain, 0.28);
      if (!opts.bell) {
        return;
      }
      const node = v.ctx.createOscillator();
      const g = v.ctx.createGain();
      node.type = "sine";
      node.frequency.value = 2093;
      g.gain.setValueAtTime(0.0001, v.t);
      g.gain.exponentialRampToValueAtTime(0.28, v.t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, v.t + 0.7);
      node.connect(g);
      g.connect(v.gain);
      node.start(v.t + 0.05);
      node.stop(v.t + 0.75);
    } else if (name === "pop") {
      if (popsLeft <= 0) {
        return;
      }
      popsLeft -= 1;
      const v = beginVoice(80);
      if (!v) {
        return;
      }
      env(v.gain, 0.25, 0.008, 0.02);
      const node = v.ctx.createOscillator();
      node.type = "sine";
      node.frequency.setValueAtTime(2400, v.t);
      node.frequency.linearRampToValueAtTime(3200, v.t + 0.025);
      node.connect(v.gain);
      node.start(v.t);
      node.stop(v.t + 0.03);
    }
  }

  function pick(kind: "right" | "wrong" = "right"): string {
    const list = kind === "wrong" ? REWARD_WRONG_LINES : REWARD_RIGHT_LINES;
    let i = Math.floor(Math.random() * list.length);
    if (list.length > 1 && list[i] === lastPick[kind]) {
      i = (i + 1) % list.length;
    }
    lastPick[kind] = list[i];
    return list[i];
  }

  const lines: RewardLines = {
    pick,
    combo: comboLine,
    title: titleForSummary,
    event: eventLineForSummary,
    local: localLineForSummary,
    failed: "结算没记上，星星已经记了",
    exit: (n) => `还差 ${n} 题就盖章了，先放着？`,
    pending: (n) => `碧琪还在给 ${n} 张卡出题，这组先用翻卡和配对`,
    rightTitle: "对啦！",
    wrongTitle: "差一点",
    partialTitle: "差一点点",
    again: "这题等会儿再来一次",
    judging: "碧琪在看…",
  };

  function drawCheck(path: SVGPathElement | null, motion: RewardMotionAdapter): void {
    if (!path) {
      return;
    }
    if (motion.reduced) {
      path.style.opacity = "1";
      return;
    }
    if (motion.drawIn?.(path, { duration: 0.3, ease: "power2.out" })) {
      return;
    }
    const len = typeof path.getTotalLength === "function" ? path.getTotalLength() : 64;
    path.style.strokeDasharray = String(len);
    path.style.strokeDashoffset = String(len);
    const gsap = gsapOf(motion);
    if (gsap) {
      void tween(gsap, path, { strokeDashoffset: 0, duration: 0.3, ease: "power2.out" });
    } else {
      path.style.strokeDashoffset = "0";
    }
  }

  function feedbackSheet(
    host: HTMLElement,
    opts: RewardFeedbackOptions = {},
  ): RewardFeedbackHandle {
    const motion = motionOf(host);
    const kind = opts.kind || "right";
    let sheetHost = host.querySelector<HTMLDivElement>(":scope > .pk-sheet-host");
    if (!sheetHost) {
      sheetHost = createEl("div", "pk-sheet-host");
      host.append(sheetHost);
    }
    sheetHost.replaceChildren();
    const sheet = createEl("div", "pk-sheet");
    sheet.dataset.kind = kind;
    sheet.setAttribute("role", "status");
    sheet.setAttribute("aria-live", "polite");

    const mark = createEl("div", "pk-sheet-mark");
    const svg = document.createElementNS(REWARD_SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 48 48");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(REWARD_SVG_NS, "path");
    path.setAttribute("d", "M12 25l8 8 16-18");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "3.2");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    if (kind === "wrong") {
      svg.innerHTML =
        '<g transform="rotate(-32 24 24)"><rect x="8" y="16" width="32" height="15" rx="3.5" class="pk-eraser-body"/>' +
        '<path d="M24 16v15" class="pk-eraser-band"/><rect x="24" y="16" width="16" height="15" rx="0" class="pk-eraser-sleeve"/></g>' +
        '<circle cx="10" cy="38" r="1.8" class="pk-eraser-crumb"/><circle cx="16" cy="41" r="1.3" class="pk-eraser-crumb"/>';
      mark.dataset.mark = "eraser";
    } else {
      svg.append(path);
    }
    mark.append(svg);

    const copy = createEl("div", "pk-sheet-copy");
    const title =
      opts.title ||
      (kind === "wrong"
        ? lines.wrongTitle
        : kind === "partial"
          ? lines.partialTitle
          : lines.rightTitle);
    const line =
      opts.line || (kind === "wrong" ? pick("wrong") : kind === "partial" ? "" : pick("right"));
    copy.append(createEl("strong", "pk-sheet-title", title));
    if (line) {
      copy.append(createEl("p", "pk-sheet-line", line));
    }
    if (opts.answerHtml) {
      const ans = createEl("div", "pk-sheet-answer");
      ans.innerHTML = opts.answerHtml;
      copy.append(ans);
    }
    if (opts.missing?.length) {
      copy.append(createEl("p", "pk-sheet-missing", `还差：${opts.missing.join("、")}`));
    }
    if (kind === "wrong" && opts.again !== false) {
      copy.append(createEl("p", "pk-sheet-again", lines.again));
    }

    const btn = createEl("button", "pk-btn", "继续");
    btn.type = "button";
    btn.dataset.kind = "go";
    btn.setAttribute("aria-label", "继续");
    sheet.append(mark, copy, btn);
    sheetHost.append(sheet);
    sheetHost.hidden = false;

    if (!opts.silent) {
      sound(kind === "wrong" ? "wrong" : "right");
    }
    if (motion.reduced) {
      void fade(sheet, 0, 1, 120);
    } else {
      const gsap = gsapOf(motion);
      if (gsap) {
        void tweenFrom(
          gsap,
          sheet,
          { y: 10, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.26, ease: "expo.out" },
        );
      } else {
        sheet.style.transform = "none";
      }
      if (kind === "right") {
        drawCheck(path, motion);
      }
    }

    let shut = false;
    const close = (): Promise<void> => {
      if (shut) {
        return Promise.resolve();
      }
      shut = true;
      btn.disabled = true;
      const remove = () => {
        sheet.remove();
        if (sheetHost && !sheetHost.childElementCount) {
          sheetHost.hidden = true;
        }
      };
      if (motion.reduced || !gsapOf(motion)) {
        return fade(sheet, 1, 0, 120).then(remove);
      }
      return tween(gsapOf(motion), sheet, { opacity: 0, duration: 0.12, ease: "power2.in" }).then(
        remove,
      );
    };
    btn.addEventListener("click", () => {
      void Promise.resolve(opts.onContinue?.()).then(close);
    });
    later(() => {
      if (!shut && btn.isConnected) {
        btn.focus();
      }
    }, 20);
    return { close, sheet };
  }

  function burst(origin: Element | null, motion: RewardMotionAdapter): void {
    const root = deskRoot(origin);
    if (!root || !origin) {
      return;
    }
    const layer = createEl("div", "pk-fly-layer");
    root.append(layer);
    const here = point(origin, root);
    const jobs: Array<Promise<void>> = [];
    for (let i = 0; i < 6; i++) {
      const star = starNode();
      star.style.left = `${here.x}px`;
      star.style.top = `${here.y}px`;
      layer.append(star);
      const ang = -Math.PI * 0.95 + i * 0.32;
      const dist = 26 + (i % 3) * 12;
      const dx = Math.cos(ang) * dist;
      const dy = Math.sin(ang) * dist;
      if (motion.reduced || !gsapOf(motion)) {
        jobs.push(fade(star, 0, 1, 120).then(() => fade(star, 1, 0, 120)));
      } else {
        const state = { t: 0 };
        jobs.push(
          tween(gsapOf(motion), state, {
            t: 1,
            duration: 0.42,
            ease: "power2.out",
            onUpdate() {
              const t = state.t;
              star.style.transform = `translate(${dx * t}px, ${dy * t}px) scale(${0.6 + 0.5 * (1 - t)})`;
              star.style.opacity = String(t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1);
            },
          }),
        );
      }
    }
    void Promise.all(jobs).then(() => layer.remove());
  }

  function comboBadge(host: HTMLElement, n: number): HTMLDivElement {
    const motion = motionOf(host);
    const count = Math.max(0, n | 0);
    let badge = host.querySelector<HTMLDivElement>(":scope > .pk-combo, .pk-combo");
    if (!badge) {
      badge = createEl("div", "pk-combo");
      badge.setAttribute("aria-live", "polite");
      host.append(badge);
    }
    if (!badge.querySelector("b")) {
      badge.append(createEl("b", "", "0"), createEl("span", "", "连对"));
    }
    const num = badge.querySelector<HTMLElement>("b")!;
    const prev = Number(badge.dataset.n || 0);
    badge.dataset.n = String(count);
    badge.dataset.on = count ? "1" : "0";
    badge.setAttribute("aria-label", count ? `连对 ${count}` : "连对从头数");
    if (count === prev) {
      return badge;
    }
    num.textContent = String(count);
    if (motion.reduced || !gsapOf(motion)) {
      num.style.opacity = count ? "1" : "0.4";
    } else if (!count) {
      void tween(gsapOf(motion), num, { opacity: 0.35, duration: 0.2 });
    } else {
      void tweenFrom(
        gsapOf(motion),
        num,
        { y: 8, scale: 1.18, opacity: 0.4 },
        { y: 0, scale: 1, opacity: 1, duration: 0.2, ease: "power2.out" },
      );
    }
    const text = comboLine(count);
    let note = host.querySelector<HTMLParagraphElement>(":scope > .pk-margin-line");
    if (!text) {
      if (note) {
        void fade(note, 1, 0, motion.reduced ? 120 : 180).then(() => note?.remove());
      }
      return badge;
    }
    if (!note) {
      note = createEl("p", "pk-margin-line");
      host.append(note);
    }
    const token = `${count}:${Date.now()}`;
    note.dataset.token = token;
    note.textContent = text;
    void fade(note, 0, 1, motion.reduced ? 120 : 160);
    const capturedNote = note;
    later(() => {
      if (capturedNote.isConnected && capturedNote.dataset.token === token) {
        void fade(capturedNote, 1, 0, 180).then(() => capturedNote.remove());
      }
    }, 2400);
    if (count === 3 || count === 5 || count === 10) {
      sound("combo");
      if (!motion.reduced) {
        burst(host.querySelector(".pk-drill-nib") || badge, motion);
      }
    }
    return badge;
  }

  function starsFly(
    fromEl: HTMLElement | null,
    toEl: Element | null,
    n: number,
    opts: { sound?: boolean } = {},
  ): Promise<void> {
    const count = Math.max(0, Math.min(12, n | 0));
    if (!fromEl || !toEl || !count) {
      return Promise.resolve();
    }
    const motion = motionOf(fromEl);
    const root = deskRoot(fromEl);
    if (!root) {
      return Promise.resolve();
    }
    if (opts.sound !== false) {
      popsLeft = Math.min(6, count);
    }
    if (motion.reduced || !gsapOf(motion)) {
      if (opts.sound !== false) {
        for (let i = 0; i < Math.min(6, count); i++) {
          sound("pop");
        }
      }
      return fade(toEl, 0.55, 1, 120);
    }
    const layer = createEl("div", "pk-fly-layer");
    root.append(layer);
    const a = point(fromEl, root);
    const b = point(toEl, root);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const jobs: Array<Promise<void>> = [];
    for (let i = 0; i < count; i++) {
      const star = starNode();
      star.style.left = `${a.x}px`;
      star.style.top = `${a.y}px`;
      star.style.opacity = "0";
      layer.append(star);
      const drift = (i - (count - 1) / 2) * 10;
      const state = { t: 0 };
      jobs.push(
        tween(gsapOf(motion), state, {
          t: 1,
          duration: 0.6,
          delay: i * 0.04,
          ease: "none",
          onStart() {
            if (opts.sound !== false) {
              sound("pop");
            }
          },
          onUpdate() {
            const t = state.t;
            const lift = Math.sin(Math.PI * t) * -72;
            star.style.opacity = String(t < 0.08 ? t / 0.08 : t > 0.86 ? (1 - t) / 0.14 : 1);
            star.style.transform = `translate(${dx * t + drift * (1 - t)}px, ${dy * t + lift}px) scale(${0.7 + 0.35 * Math.sin(Math.PI * t)})`;
          },
        }),
      );
    }
    return Promise.all(jobs).then(() => layer.remove());
  }

  function stampStreak(host: HTMLElement, spec: RewardStreakSpec = {}): RewardStreakHandle {
    const days = Math.max(0, (spec.days || 0) | 0);
    let week = Array.isArray(spec.week) ? spec.week.slice() : Array<boolean>(7).fill(false);
    let leaves = resolveLeaveSet(spec.leave);
    const future = new Set<number>();
    if (Array.isArray(spec.weekKind) && spec.weekKind.length) {
      week = spec.weekKind.map((kind) => kind === "stamped" || kind === "leave");
      leaves = new Set<number>();
      spec.weekKind.forEach((kind, i) => {
        if (kind === "leave") {
          leaves.add(i);
        }
        if (kind === "future") {
          future.add(i);
        }
      });
    }
    host.classList.add("pk-streak-block");
    host.replaceChildren();
    const seal = createEl("div", "pk-seal");
    seal.setAttribute("role", "img");
    seal.setAttribute("aria-label", `连续 ${days} 天`);
    seal.append(createEl("b", "", String(days)), createEl("small", "", "天"));

    const row = createEl("div", "pk-week");
    const names = ["一", "二", "三", "四", "五", "六", "日"];
    names.forEach((name, i) => {
      const cell = createEl("span", "pk-week-cell");
      cell.setAttribute("role", "img");
      cell.append(createEl("i", "", name));
      if (future.has(i)) {
        cell.dataset.state = "future";
        cell.setAttribute("aria-label", `周${name} 还没到`);
      } else if (leaves.has(i)) {
        cell.dataset.state = "leave";
        cell.setAttribute("aria-label", `周${name} 请假`);
      } else if (week[i]) {
        cell.dataset.state = "stamped";
        cell.setAttribute("aria-label", `周${name} 已盖章`);
      } else {
        cell.dataset.state = "open";
        cell.setAttribute("aria-label", `周${name} 还没盖`);
      }
      row.append(cell);
    });

    const press = createEl("i", "pk-seal-press");
    press.setAttribute("aria-hidden", "true");
    const sealWrap = createEl("div", "pk-seal-wrap");
    sealWrap.append(press, seal);
    const side = createEl("div", "pk-streak-side");
    side.append(row);
    if (spec.caption) {
      side.append(createEl("p", "pk-seal-cap", spec.caption));
    }
    host.append(sealWrap, side);
    if (spec.pending) {
      seal.style.opacity = "0";
    }
    return {
      el: host,
      seal,
      stamp() {
        const motion = motionOf(host);
        sound("stamp");
        const gsap = gsapOf(motion);
        if (motion.reduced || !gsap) {
          press.style.opacity = "0";
          return fade(seal, 0, 1, 120);
        }
        gsap.set(seal, { scale: 1.6, rotate: -14, opacity: 0, transformOrigin: "50% 50%" });
        gsap.set(press, { scale: 0.86, opacity: 0, transformOrigin: "50% 50%" });
        const down = tween(gsap, seal, {
          keyframes: [
            { scale: 0.9, rotate: -4, opacity: 1, duration: 0.16, ease: "power3.in" },
            { scale: 1, rotate: -6, duration: 0.2, ease: "back.out(3)" },
          ],
        });
        const ring = tween(gsap, press, {
          keyframes: [
            { opacity: 0, duration: 0.15 },
            { scale: 1.18, opacity: 0.5, duration: 0.08, ease: "power2.out" },
            { scale: 1.32, opacity: 0, duration: 0.5, ease: "power2.out" },
          ],
        });
        return Promise.all([down, ring]);
      },
    };
  }

  function starJar(host: HTMLElement, spec: RewardStarJarSpec = {}): RewardStarJarHandle {
    const unit = spec.unit || "sets";
    const goal = Math.max(1, (spec.goal || 0) | 0 || (unit === "sets" ? 2 : 30));
    let today = Math.max(0, (spec.today || 0) | 0);
    const id = `pk-jar-clip-${++jarSeq}`;
    host.classList.add("pk-jar");
    const fig = createEl("figure", "pk-jar");
    const svg = document.createElementNS(REWARD_SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 80 104");
    svg.setAttribute("class", "pk-jar-svg");
    svg.setAttribute("role", "img");
    svg.innerHTML = `<path class="pk-jar-lid" d="M16 4h48a4 4 0 0 1 4 4v6H12V8a4 4 0 0 1 4-4z"/>
      <path class="pk-jar-glass" d="M26 14h28v8H26z"/>
      <path class="pk-jar-glass" d="M16 24h48v48a12 12 0 0 1-12 12H28a12 12 0 0 1-12-12V24z"/>
      <defs><clipPath id="${id}"><path d="M20 28h40v42a8 8 0 0 1-8 8H28a8 8 0 0 1-8-8V28z"/></clipPath></defs>
      <g clip-path="url(#${id})">
        <rect class="pk-jar-water" x="20" y="28" width="40" height="50"/>
      </g>
      <path class="pk-jar-glass" d="M32 26c1 7 1 11 0 16M48 26c-1 7-1 11 0 16"/>`;
    const cap = createEl("figcaption", "", "");
    const capNow = createEl("b", "", String(today));
    const capRest = document.createTextNode("");
    cap.append(capNow, capRest);
    fig.append(svg, cap);
    host.replaceChildren(fig);
    const level = svg.querySelector<SVGRectElement>(".pk-jar-water")!;
    level.style.transformBox = "fill-box";
    level.style.transformOrigin = "50% 100%";

    const ratioOf = (value: number) => Math.max(0, Math.min(1, value / goal));
    const writeCap = (n: number) => {
      const v = Math.max(0, Math.round(n));
      fig.classList.toggle("is-full", v >= goal);
      if (unit === "sets" && v >= goal) {
        capNow.textContent = "完成";
        capRest.textContent = v > goal ? ` · 今天 ${v} 组` : "";
        svg.setAttribute("aria-label", `今天的学习完成了，背了 ${v} 组`);
      } else if (unit === "sets") {
        capNow.textContent = String(v);
        capRest.textContent = ` / ${goal} 组`;
        svg.setAttribute("aria-label", `今天 ${v} / ${goal} 组`);
      } else {
        capNow.textContent = String(v);
        capRest.textContent = ` / ${goal}`;
        svg.setAttribute("aria-label", `星星罐 ${v} / ${goal}`);
      }
    };
    const setLevel = (ratio: number) => {
      level.style.transform = `scaleY(${Math.max(0.001, ratio)})`;
    };
    let shown = ratioOf(today);
    let shownCount = today;
    setLevel(shown);
    writeCap(today);

    const paint = (animate: boolean): Promise<void> => {
      const target = ratioOf(today);
      const motion = motionOf(host);
      const gsap = gsapOf(motion);
      if (!animate || motion.reduced || !gsap) {
        shown = target;
        shownCount = today;
        setLevel(target);
        writeCap(today);
        return Promise.resolve();
      }
      const from = shown;
      const value = { t: 0 };
      const start = shownCount;
      const end = today;
      return tween(gsap, value, {
        t: 1,
        duration: 0.55,
        ease: "power2.out",
        onUpdate() {
          shown = from + (target - from) * value.t;
          shownCount = start + (end - start) * value.t;
          setLevel(shown);
          writeCap(shownCount);
        },
      }).then(() => {
        shown = target;
        shownCount = end;
        setLevel(target);
        writeCap(end);
      });
    };

    return {
      el: host,
      svg,
      get today() {
        return today;
      },
      goal,
      paint,
      add(n = 1) {
        today = Math.max(0, today + Math.round(n) || 0);
        return paint(true);
      },
      set(n = 0) {
        today = Math.max(0, n | 0);
        return paint(false);
      },
      bump() {
        const motion = motionOf(host);
        const gsap = gsapOf(motion);
        if (motion.reduced || !gsap) {
          return Promise.resolve();
        }
        return tween(gsap, svg, {
          keyframes: [
            { scale: 1.08, duration: 0.07 },
            { scale: 1, duration: 0.14 },
          ],
          transformOrigin: "50% 90%",
        });
      },
      full() {
        const motion = motionOf(host);
        const gsap = gsapOf(motion);
        if (motion.reduced || !gsap) {
          return fade(svg, 0.7, 1, 120);
        }
        return tween(gsap, svg, {
          keyframes: [
            { rotate: -5, duration: 0.08 },
            { rotate: 4.5, duration: 0.08 },
            { rotate: -2.5, duration: 0.08 },
            { rotate: 0, duration: 0.1 },
          ],
          transformOrigin: "50% 80%",
        });
      },
    };
  }

  function roll(
    node: HTMLElement,
    to: number,
    format: (n: number) => string,
    motion: RewardMotionAdapter,
  ): Promise<void> {
    const gsap = gsapOf(motion);
    if (motion.reduced || !gsap) {
      node.textContent = format(to);
      return Promise.resolve();
    }
    const value = { n: 0 };
    return tween(gsap, value, {
      n: to,
      duration: 0.9,
      ease: "power3.out",
      onUpdate() {
        if (node.isConnected) {
          node.textContent = format(value.n);
        }
      },
    }).then(() => {
      if (node.isConnected) {
        node.textContent = format(to);
      }
    });
  }

  function stickNote(note: HTMLElement, i: number, motion: RewardMotionAdapter): Promise<void> {
    const gsap = gsapOf(motion);
    if (motion.reduced || !gsap) {
      return fade(note, 0, 1, 120);
    }
    return tweenFrom(
      gsap,
      note,
      { y: 14, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.42, delay: 0.08 + i * 0.09, ease: "power3.out" },
    );
  }

  function weekOf(summary: RewardSummary): boolean[] {
    if (Array.isArray(summary.streak?.week)) {
      return summary.streak.week.slice();
    }
    if (Array.isArray(summary.week)) {
      return summary.week.slice();
    }
    const week = Array<boolean>(7).fill(false);
    if (summary.firstFinishToday || summary.streak?.stampedToday) {
      week[beijingWeekdayIndexReward()] = true;
    }
    return week;
  }

  function leaveOf(summary: RewardSummary): Array<boolean | number> {
    if (Array.isArray(summary.streak?.leave)) {
      return summary.streak.leave;
    }
    if (Array.isArray(summary.leave)) {
      return summary.leave;
    }
    if (!summary.streak?.leaveUsedYesterday) {
      return [];
    }
    return [(beijingWeekdayIndexReward() + 6) % 7];
  }

  function sticker(host: HTMLElement, slot: RewardStickerSlot | string = "focus"): Promise<void> {
    const slotKey = (slot in REWARD_STICKER_SLOTS ? slot : "focus") as RewardStickerSlot;
    const name = REWARD_STICKER_SLOTS[slotKey];
    const src = deps.getStickerSrc?.(name) || "";
    let img = host.querySelector<HTMLImageElement>("img.pk-react");
    // No image to show: leave the slot empty. A sized <img> without src paints as an empty
    // outlined box in Chromium.
    if (!src) {
      img?.remove();
      return Promise.resolve();
    }
    if (!img) {
      img = createEl("img", "pk-sticker pk-react");
      img.alt = "";
      img.width = 112;
      img.height = 112;
      img.decoding = "async";
      img.setAttribute("aria-hidden", "true");
      host.append(img);
    }
    img.src = src;
    img.dataset.slot = slot || "focus";
    const motion = motionOf(host);
    const gsap = gsapOf(motion);
    if (motion.reduced || !gsap) {
      return fade(img, 0.35, 1, 120);
    }
    return tweenFrom(
      gsap,
      img,
      { scaleX: 1.08, scaleY: 0.86 },
      { scaleX: 1, scaleY: 1, duration: 0.35, ease: "back.out(1.7)", transformOrigin: "50% 100%" },
    );
  }

  function completeScreen(
    host: HTMLElement,
    summary: RewardSummary = {},
    opts: RewardCompleteOptions = {},
  ): RewardCompleteHandle {
    const motion = motionOf(host);
    const failed = Boolean(summary.failed);
    const screen = createEl("section", "pk-done");
    screen.dataset.state = failed ? "failed" : summary.quiet ? "quiet" : "ok";
    screen.setAttribute("aria-label", titleForSummary(summary));

    const stickerHost = createEl("div", "pk-done-sticker pk-react-host");
    const heading = createEl("h2", "pk-done-title", titleForSummary(summary));
    const event = createEl("p", "pk-done-event", failed ? "" : eventLineForSummary(summary));
    event.hidden = !event.textContent;

    const board = createEl("div", "pk-done-board");
    const stats = createEl("div", "pk-done-stats");
    const earned = Math.max(0, (summary.stars || 0) | 0);
    const accuracy = Math.round((Number(summary.accuracy) || 0) * 100);
    const specs: Array<[string, number, (n: number) => string, string]> = [
      ["星星", earned, (n) => `+${Math.round(n)}`, "star"],
      ["正确", accuracy, (n) => `${Math.round(n)}%`, "right"],
      [
        "用时",
        Math.max(0, Math.round((Number(summary.ms) || 0) / 1000)),
        (n) => formatClock(n * 1000),
        "time",
      ],
    ];
    const cards = specs.map(([label, value, format, tone]) => {
      const note = createEl("div", "pk-stick");
      note.dataset.tone = tone;
      const num = createEl("b", "", motion.reduced ? format(value) : format(0));
      note.append(createEl("small", "", label), num);
      stats.append(note);
      return { note, num, value, format };
    });
    board.append(stats);

    let jar: RewardStarJarHandle | null = null;
    let streak: RewardStreakHandle | null = null;
    const streakHost = createEl("div", "pk-done-streak");
    if (!failed) {
      const jarHost = createEl("div", "pk-done-jar");
      const after = Math.max(0, (summary.jar?.today || 0) | 0);
      const sets = summary.jar?.unit === "sets" || summary.jar?.unit == null;
      const goal = summary.jar?.goal || (sets ? 2 : 30);
      const gained = sets ? 1 : earned;
      jar = starJar(jarHost, {
        today: Math.max(0, after - gained),
        goal,
        unit: sets ? "sets" : "stars",
      });
      board.append(jarHost);
      const days = (summary.streak?.current || 0) | 0;
      const caption = summary.firstFinishToday
        ? `连续 ${days} 天`
        : summary.streak?.stampedToday
          ? "今天的章已经盖了"
          : "";
      streak = stampStreak(streakHost, {
        days,
        week: weekOf(summary),
        weekKind: summary.streak?.weekKind,
        leave: leaveOf(summary),
        caption,
        pending: Boolean(summary.firstFinishToday),
      });
    } else {
      streakHost.hidden = true;
    }

    const line = createEl("p", "pk-done-line", failed ? "" : localLineForSummary(summary));
    line.hidden = failed;
    const failNote = createEl("div", "pk-done-failed");
    failNote.hidden = !failed;

    const actions = createEl("div", "pk-done-actions");
    const again = createEl("button", "pk-btn", "再背一组");
    again.type = "button";
    again.dataset.kind = "go";
    again.setAttribute("aria-label", "再背一组");
    again.hidden =
      failed ||
      !opts.onAgain ||
      summary.nextSuggestion === null ||
      (summary.nextSuggestion === undefined && Boolean(opts.requireSuggestion));

    const retry = createEl("button", "pk-btn", "再试一次");
    retry.type = "button";
    retry.dataset.kind = "go";
    retry.setAttribute("aria-label", "再试一次");
    if (failed) {
      failNote.append(createEl("p", "", lines.failed));
      actions.append(retry);
    }
    const back = createEl("button", "pk-link", summary.backLabel || "回笔记本");
    back.type = "button";
    back.setAttribute("aria-label", back.textContent || "回笔记本");
    actions.append(again, back);
    screen.append(stickerHost, heading);
    if (opts.showCommentary !== false) {
      screen.append(event);
    }
    screen.append(board, streakHost);
    if (opts.showCommentary !== false) {
      screen.append(line);
    }
    screen.append(failNote, actions);
    host.append(screen);

    const active = document.activeElement;
    if (!active || active === document.body || host.contains(active) || !active.isConnected) {
      screen.tabIndex = -1;
      screen.focus({ preventScroll: true });
    }
    void sticker(
      stickerHost,
      failed ? "focus" : summary.quiet ? "quiet" : summary.jar?.filledNow ? "jar" : "finish",
    );
    if (!motion.reduced) {
      motion.splitIn?.(heading, { duration: 0.35, stagger: 0.02 });
    } else {
      void fade(heading, 0, 1, 120);
    }
    const rolls = cards.map((card, i) => {
      void stickNote(card.note, i, motion);
      return roll(card.num, card.value, card.format, motion);
    });
    const settle = () => {
      if (screen.isConnected) {
        screen.dataset.settled = "1";
      }
    };
    if (failed) {
      void Promise.all(rolls).then(settle);
    } else {
      later(
        () => {
          if (!screen.isConnected || !jar) {
            return;
          }
          const capturedJar = jar;
          const flying =
            earned > 0
              ? starsFly(cards[0].note, capturedJar.svg, Math.min(12, earned), { sound: true })
              : Promise.resolve();
          void flying
            .then(() => {
              if (!screen.isConnected) {
                return;
              }
              return Promise.all([
                capturedJar.add(summary.jar?.unit === "stars" ? earned : 1),
                capturedJar.bump(),
              ]);
            })
            .then(() => {
              if (!screen.isConnected) {
                return;
              }
              const jobs: Array<Promise<unknown>> = [];
              if (summary.firstFinishToday && streak) {
                jobs.push(streak.stamp());
              }
              if (summary.jar?.filledNow) {
                sound("finish", { bell: true });
                jobs.push(capturedJar.full());
                if (!summary.quiet && !motion.reduced) {
                  motion.confettiAt?.(screen, "large");
                }
              } else {
                sound("finish");
              }
              return Promise.all([...jobs, ...rolls]);
            })
            .then(settle, settle);
        },
        motion.reduced ? 140 : 380,
      );
    }

    const cheer = failed || opts.showCommentary === false ? null : opts.cheer;
    if (cheer) {
      void Promise.race([
        Promise.resolve(cheer).then((v) =>
          v && typeof v === "object" ? v.line || "" : String(v || ""),
        ),
        new Promise<string>((resolve) => {
          later(() => resolve(""), 18_000);
        }),
      ])
        .then((text) => {
          if (
            !text ||
            text === line.textContent ||
            text === event.textContent ||
            text === heading.textContent ||
            !line.isConnected
          ) {
            return;
          }
          return fade(line, 1, 0, 120).then(() => {
            line.textContent = text;
            return fade(line, 0, 1, 120);
          });
        })
        .catch(() => {});
    }

    let closed = false;
    const close = () => {
      if (closed) {
        return;
      }
      closed = true;
      screen.remove();
    };
    again.addEventListener("click", () => {
      close();
      opts.onAgain?.();
    });
    back.addEventListener("click", () => {
      close();
      opts.onBack?.();
    });
    retry.addEventListener("click", async () => {
      if (retry.disabled) {
        return;
      }
      retry.disabled = true;
      retry.textContent = "正在记…";
      try {
        const ok = await opts.onRetry?.();
        if (ok) {
          close();
          return;
        }
      } catch {
        // Retry failed.
      }
      retry.disabled = false;
      retry.textContent = "再试一次";
    });
    return { close, screen, jar, streak };
  }

  function paintProgress(track: HTMLElement | null, ratio: number): Promise<void> {
    if (!track) {
      return Promise.resolve();
    }
    const ink = track.querySelector<HTMLElement>(".pk-drill-ink");
    const nib = track.querySelector<HTMLElement>(".pk-drill-nib");
    const next = Math.max(0, Math.min(1, Number(ratio) || 0));
    const max = Number(track.getAttribute("aria-valuemax")) || 1;
    track.setAttribute("aria-valuenow", String(Math.round(next * max)));
    const width = track.clientWidth || 0;
    const motion = motionOf(track);
    const gsap = gsapOf(motion);
    if (motion.reduced || !gsap) {
      if (ink) {
        ink.style.transform = `scaleX(${next})`;
      }
      if (nib) {
        nib.style.transform = `translateX(${next * Math.max(0, width - 10)}px)`;
      }
      return Promise.resolve();
    }
    const jobs: Array<Promise<void>> = [];
    if (ink) {
      jobs.push(
        tween(gsap, ink, {
          scaleX: next,
          duration: 0.4,
          ease: "power2.out",
          transformOrigin: "left center",
        }),
      );
    }
    if (nib) {
      jobs.push(
        tween(gsap, nib, {
          x: next * Math.max(0, width - 10),
          duration: 0.4,
          ease: "power2.out",
        }),
      );
    }
    return Promise.all(jobs).then(() => {});
  }

  function attachLifecycle(): () => void {
    const onHide = () => {
      if (document.hidden) {
        killMotion();
        suspendAudio();
      }
    };
    const onUnmount = () => {
      killMotion();
      suspendAudio();
    };
    document.addEventListener("pointerdown", armAudio, true);
    document.addEventListener("keydown", armAudio, true);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pinkie:study-desk-unmount", onUnmount);
    return () => {
      document.removeEventListener("pointerdown", armAudio, true);
      document.removeEventListener("keydown", armAudio, true);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pinkie:study-desk-unmount", onUnmount);
    };
  }

  function stop(): void {
    killMotion();
    suspendAudio();
  }

  return {
    soundKey: REWARD_SOUND_KEY,
    slots: REWARD_STICKER_SLOTS,
    soundPrefs,
    sound,
    armAudio,
    attachLifecycle,
    lines,
    feedbackSheet,
    comboBadge,
    starsFly,
    stampStreak,
    starJar,
    completeScreen,
    sticker,
    paintProgress,
    clock: formatClock,
    suspend: suspendAudio,
    stop,
    dispose: stop,
  };
}
