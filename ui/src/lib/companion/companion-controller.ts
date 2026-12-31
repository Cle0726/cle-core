/**
 * K6-20 companion-controller: native TypeScript runtime controller for Pinkie
 * companion ("小碧琪"), ambient canvas, burst FX, focus timer, progress
 * narration, random quotes, clarify/explain/summary helpers, and model settings
 * dialog migrated from `laolao-companion.js` (Hotspot #27).
 *
 * Preserves all 8+ historical guards and fixes:
 * - Absolute buddy art path `/laolao-pinkie-buddy-${mode}-${state}.png`
 * - P4 Chinese-only user-facing error sanitization (`formatZhCompanionError`)
 * - B81 WebKit IME composition Enter guard (`isImeComposingKeyEvent`)
 * - Ambient `ResizeObserver` disconnect before canvas rebuild
 * - Ambient zero-size canvas draw & bake guards
 * - Metre-safe `liftHome` guard when bubble is absent or hidden
 * - Metre quiet-mode `suspend()` / `resume()` releasing WebGL rig & interval
 * - DPI-independent CSS-pixel menu viewport clamping (`computeBuddyMenuLayout`)
 * - Request ticket + originMode cancellation on async helpers & Escape
 * - Rest-mode, hidden-tab, reduced-motion, and mode-transition (15s failsafe) pauses
 *
 * Design invariants:
 * - Zero DOM mutation observers, zero legacy global namespace writes, zero module-load side effects.
 * - Full dependency injection for storage, RPC, tuning, rest, immersion, rig, and timers.
 * - Clean `destroy()` with zero leaked listeners, intervals, timeouts, rAFs, or observers.
 */

import {
  attachBuddyRig,
  createBuddyRigImageCache,
  type BuddyRigHandle,
  type BuddyRigImageCache,
  type BuddyRigMood,
} from "./buddy-rig.ts";
import {
  COMPANION_MODES,
  isCompanionMode,
  isImeComposingKeyEvent,
  type CompanionMode,
  type StartupHomeMode,
} from "./startup-home-data.ts";

export type CompanionState = BuddyRigMood;

export const COMPANION_STATES: readonly CompanionState[] = Object.freeze([
  "rest",
  "typing",
  "working",
  "happy",
  "sleepy",
]);

export const COMPANION_PREF_KEY = "pinkie-buddy-prefs-v1";
export const COMPANION_QUOTES_SEEN_KEY = "pinkie-buddy-quotes-seen-v1";
export const COMPANION_QUOTES_QUEUE_KEY = "pinkie-buddy-quotes-queue-v1";
export const COMPANION_SLEEPY_AFTER_MS = 10 * 60_000;
export const COMPANION_FOCUS_MINUTES = 25;

export type CompanionPrefs = {
  ambient: boolean;
  narrate: boolean;
  quotes: boolean;
};

export const DEFAULT_COMPANION_PREFS: Readonly<CompanionPrefs> = Object.freeze({
  ambient: true,
  narrate: false,
  quotes: true,
});

export const COMPANION_MODE_LABELS: Readonly<Record<CompanionMode, string>> = Object.freeze({
  chat: "聊天",
  project: "项目",
  thinking: "想法",
  learning: "学习",
  unrestricted: "自由",
});

export const COMPANION_DEMO_QUOTES: readonly string[] = Object.freeze([
  "你不是太慢，你只是还没停。",
  "怕，就带着怕去做。",
  "没人看见的时候，才是你变强的时候。",
  "今天的累，是明天的底气。",
]);

export const COMPANION_STARTERS: Readonly<
  Record<Exclude<CompanionMode, "unrestricted">, ReadonlyArray<readonly [string, string]>>
> = Object.freeze({
  project: Object.freeze([
    ["做个小工具或网页", "我想做一个"] as const,
    ["有个报错要修", "运行的时候出错了："] as const,
    ["改改现有的东西", "这个我想改成"] as const,
    ["搞懂一个新东西", "这个是干嘛的："] as const,
  ]),
  thinking: Object.freeze([
    ["想个点子", "我想给……想个点子："] as const,
    ["做个设计", "帮我设计一个"] as const,
    ["起个名字", "帮我起个名字，用在"] as const,
    ["做个视频或 PPT", "我想做一个……的视频"] as const,
  ]),
  chat: Object.freeze([
    ["帮我办件事", "帮我"] as const,
    ["帮我查一下", "帮我查一下"] as const,
    ["帮我写点东西", "帮我写一段"] as const,
    ["随便聊聊", "我今天"] as const,
  ]),
  learning: Object.freeze([
    ["这题不会", "这道题我不会："] as const,
    ["讲个知识点", "给我讲讲"] as const,
    ["帮我出几道题", "给我出几道关于……的题"] as const,
    ["帮我排个计划", "帮我排一下复习计划"] as const,
  ]),
});

export const COMPANION_ICONS = Object.freeze({
  explain:
    '<svg viewBox="0 0 24 24"><path class="draw" d="M9 18h6M10 21h4"/><path class="draw" d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3Z"/><path class="ray" d="M12 0.6v1.2M20.6 4l-.9.9M23 12h-1.2M3.4 4l.9.9M1 12h1.2"/></svg>',
  summary:
    '<svg viewBox="0 0 24 24"><path class="l1" d="M4 6h16"/><path class="l2" d="M4 11h12"/><path class="l3" d="M4 16h8"/><path class="draw" d="m16 15 2.5 2.5L22 13"/></svg>',
  clarify:
    '<svg viewBox="0 0 24 24"><path class="draw" d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m14 8 3 3"/><path class="spark" d="M19 15.5v3M17.5 17h3"/></svg>',
  focus:
    '<svg viewBox="0 0 24 24"><circle class="draw" cx="12" cy="13.5" r="7.5"/><path class="hand" d="M12 13.5V9.5"/><path d="M10 2.5h4M12 2.5V6"/></svg>',
  ambient:
    '<svg viewBox="0 0 24 24"><path class="draw" d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/><path class="spark" d="M17 3v3M15.5 4.5h3"/></svg>',
  narrate:
    '<svg viewBox="0 0 24 24"><path class="draw" d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2"/></svg>',
  quote:
    '<svg viewBox="0 0 24 24"><path class="draw" d="M5 6h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-8l-4 3v-3H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"/><path class="l1" d="M8 10.5h8"/><path class="l2" d="M8 13.5h5"/></svg>',
  power:
    '<svg viewBox="0 0 24 24"><path class="draw" d="M13 2 5 13.5h6L10 22l9-12h-6.5L13 2Z"/></svg>',
  settings:
    '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></svg>',
});

export type CompanionIconKey = keyof typeof COMPANION_ICONS;

export type CompanionStorage = Pick<Storage, "getItem" | "setItem">;

export type CompanionRpcFn = (
  method: string,
  params?: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<unknown>;

export type CompanionTuningProvider = {
  num?(key: string, fallback: number): number;
  pixelRatio?(cap: number): number;
  get?(key: string, fallback: string): string;
};

export type CompanionRestProvider = {
  isResting?(): boolean;
  isAway?(): boolean;
};

export type CompanionImmersionProvider = {
  readonly pointer?: { readonly x: number; readonly y: number; readonly t: number } | null;
  readonly energy?: number;
  floatMark?(x: number, y: number, kind: string): void;
};

export type BuddyMenuAnchorRect = {
  readonly top: number;
  readonly bottom: number;
  readonly right: number;
  readonly left?: number;
};

export type BuddyMenuViewport = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

export type BuddyMenuLayout = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly maxHeight: number;
  readonly placement: "above" | "below";
};

export type ClarifyQuestion = {
  readonly q: string;
  readonly options: readonly string[];
  readonly recommended: number;
};

export type ClarifyResult = {
  readonly understood: string;
  readonly ready: boolean;
  readonly questions: readonly ClarifyQuestion[];
  readonly defaults: readonly string[];
};

export type CompanionSayOptions = {
  readonly sticky?: boolean;
  readonly ms?: number;
  readonly close?: boolean;
};

export type CompanionFocusState = {
  readonly start: number;
  readonly end: number;
};

export type CompanionSelectionContext = {
  readonly text: string;
  readonly library?: boolean;
  readonly desk?: boolean;
};

export type CompanionSelectionActionDescriptor = {
  readonly id: "ask";
  readonly order: number;
  when(context: CompanionSelectionContext): boolean;
  create(): HTMLButtonElement;
  run(context: CompanionSelectionContext): void;
};

export interface CompanionControllerOptions {
  readonly document?: Document;
  readonly window?: Window;
  readonly storage?: CompanionStorage | null;
  readonly getMode?: () => StartupHomeMode;
  readonly getSessionKey?: () => string;
  readonly getProjects?: () => Record<string, string[]>;
  readonly gwRequest?: CompanionRpcFn | null;
  readonly tuning?: CompanionTuningProvider | null;
  readonly rest?: CompanionRestProvider | null;
  readonly immersion?: CompanionImmersionProvider | null;
  readonly power?: { open(): void } | null;
  readonly askLibrarySelection?: ((context: CompanionSelectionContext) => Promise<void>) | null;
  // undefined: the cross-platform bridge has not arrived; null: it declined.
  readonly rigFactory?: ((figure: HTMLButtonElement) => BuddyRigHandle | null | undefined) | null;
  readonly rigWarmer?: ((srcs: readonly string[]) => void) | null;
  readonly isReducedMotion?: () => boolean;
  readonly preview?: boolean;
  readonly now?: () => number;
  readonly perfNow?: () => number;
  readonly random?: () => number;
  readonly loopIntervalMs?: number;
  readonly sleepyAfterMs?: number;
  readonly focusMinutes?: number;
  readonly logger?: {
    warn?(message: string, error?: unknown): void;
    error?(message: string, error?: unknown): void;
  };
}

export interface CompanionController {
  start(): void;
  mount(): void;
  beat(): void;
  suspend(): void;
  resume(): void;
  destroy(): void;
  getState(): CompanionState;
  setState(next: CompanionState): void;
  getMode(): CompanionMode;
  getPrefs(): Readonly<CompanionPrefs>;
  setPref<K extends keyof CompanionPrefs>(key: K, value: CompanionPrefs[K]): void;
  getFocusState(): CompanionFocusState | null;
  getRig(): BuddyRigHandle | null;
  isSuspended(): boolean;
  say(text: string, options?: CompanionSayOptions): void;
  sayHtml(html: string, options?: CompanionSayOptions): void;
  hideBubble(): void;
  toggleMenu(focusFirst?: boolean): void;
  hideMenu(): void;
  openSettings(): Promise<void>;
  explain(term: string): Promise<void>;
  explainFlow(): void;
  summaryFlow(): Promise<void>;
  clarifyFlow(): Promise<void>;
  legacyClarifyFlow(): Promise<void>;
  startFocus(): void;
  stopFocus(done?: boolean): void;
  narrate(): void;
  burst(kind: "send" | "done"): void;
  onSend(): void;
  liftHome(): number;
  readonly ambient: {
    sync(): void;
    stop(): void;
    isRunning(): boolean;
  };
  readonly quotes: {
    tick(now?: number): void;
    reschedule(): void;
    showSoon(): void;
    speak(): boolean;
  };
  createAskSelectionAction(): CompanionSelectionActionDescriptor;
}

const CLOSE_SVG = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const NEXT_QUOTE_SVG =
  '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>';
const THINKING_DOTS_HTML = '<span class="pinkie-buddy__dots"><i></i><i></i><i></i></span>';
const QUOTE_STAR_SVG =
  '<svg viewBox="0 0 24 24"><path d="M12 2.8l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.6l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8Z"/></svg>';
const QUOTE_SPARK_SVG =
  '<svg viewBox="0 0 24 24"><path d="M12 1.5c.6 5.2 3.3 7.9 8.5 8.5-5.2.6-7.9 3.3-8.5 8.5-.6-5.2-3.3-7.9-8.5-8.5 5.2-.6 7.9-3.3 8.5-8.5Z"/></svg>';

const QUOTE_DECO: Readonly<Record<CompanionMode, string>> = Object.freeze({
  chat: '<i class="pq__dot"></i><i class="pq__dot"></i><i class="pq__dot"></i>',
  project:
    '<span class="pq__label">今日便签</span><svg class="pq__check" viewBox="0 0 24 24"><path d="M5 12.5l4.2 4.2L19 7"/></svg>',
  thinking: `<i class="pq__spark">${QUOTE_SPARK_SVG}</i><i class="pq__spark">${QUOTE_SPARK_SVG}</i><i class="pq__spark">${QUOTE_SPARK_SVG}</i>`,
  learning: `<i class="pq__sticker">${QUOTE_STAR_SVG}</i>`,
  unrestricted: `<i class="pq__star">${QUOTE_STAR_SVG}</i><i class="pq__star">${QUOTE_STAR_SVG}</i><i class="pq__star">${QUOTE_STAR_SVG}</i>`,
});

const PLAIN_PROCESS_RULES: ReadonlyArray<readonly [RegExp, string]> = Object.freeze([
  [/list files|\bls\b|find files|查看目录/i, "在翻文件夹"],
  [/读取文件|\bread\b|show .*\.(md|txt|json)/i, "在读一份文件"],
  [/写入文件|\bwrite\b|编辑文件|\bedit\b|apply_patch/i, "在改文件"],
  [/web_search|搜索/i, "在网上查资料"],
  [/web_fetch|读取网页|browser|浏览器/i, "在看网页"],
  [/ffmpeg|视频|剪辑|渲染/i, "在处理视频"],
  [/\btest\b|测试|pytest/i, "在跑测试"],
  [/\bgit\b/i, "在看改动记录"],
  [/npm|pip|brew|install|安装/i, "在装工具"],
  [/exec|执行命令/i, "在电脑上执行命令"],
]);

const BURST_PALETTE: Readonly<Record<CompanionMode, readonly string[]>> = Object.freeze({
  chat: ["#ff8fbf", "#ffd36e", "#8fd3ff", "#c9a7ff"],
  project: ["#59b7b4", "#a8e0dc", "#ffd9a0", "#7fa8d6"],
  thinking: ["#c8a8ff", "#fff3b0", "#ffd1f0", "#a9c8ff"],
  learning: ["#ffd27a", "#ffb2c8", "#b9a7ff", "#ffe7b8"],
  unrestricted: ["#ff5f9e", "#ffb84d", "#ffe45c", "#5fd38d", "#59b6ff", "#a77bff"],
});

const BURST_SHAPE: Readonly<Record<CompanionMode, "balloon" | "spark" | "star" | "ribbon">> =
  Object.freeze({
    chat: "balloon",
    project: "spark",
    thinking: "star",
    learning: "star",
    unrestricted: "ribbon",
  });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Absolute path so `/settings/...` subpaths never 404 (fix 11657008).
 */
export function companionArtPath(mode: CompanionMode, state: CompanionState): string {
  return `/laolao-pinkie-buddy-${mode}-${state}.png`;
}

export function escapeCompanionHtml(value: string): string {
  return String(value).replace(/[&<>"]/g, (ch) => {
    switch (ch) {
      case "&": {
        return "&amp;";
      }
      case "<": {
        return "&lt;";
      }
      case ">": {
        return "&gt;";
      }
      case '"': {
        return "&quot;";
      }
      default: {
        return ch;
      }
    }
  });
}

/**
 * P4 error sanitization: English messages, stack traces, and JSON payloads are
 * logged for diagnostics and replaced by a friendly Chinese fallback in UI.
 */
export function formatZhCompanionError(
  error: unknown,
  fallback: string,
  warn: (message: string, err?: unknown) => void = (msg, err) => console.warn(msg, err),
): string {
  const message =
    error instanceof Error
      ? error.message
      : isRecord(error) && typeof error.message === "string"
        ? error.message
        : String(error ?? "");
  warn("[pinkie-buddy]", error);
  if (/[㐀-鿿]/.test(message) && !/[A-Za-z]{3,}\s+[A-Za-z]{3,}|\n\s+at\s|[{}]/.test(message)) {
    return message;
  }
  return fallback;
}

export function loadCompanionPrefs(storage: CompanionStorage | null | undefined): CompanionPrefs {
  if (!storage) {
    return { ...DEFAULT_COMPANION_PREFS };
  }
  try {
    const raw = storage.getItem(COMPANION_PREF_KEY);
    if (!raw) {
      return { ...DEFAULT_COMPANION_PREFS };
    }
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return { ...DEFAULT_COMPANION_PREFS };
    }
    return {
      ambient:
        typeof parsed.ambient === "boolean" ? parsed.ambient : DEFAULT_COMPANION_PREFS.ambient,
      narrate:
        typeof parsed.narrate === "boolean" ? parsed.narrate : DEFAULT_COMPANION_PREFS.narrate,
      quotes: typeof parsed.quotes === "boolean" ? parsed.quotes : DEFAULT_COMPANION_PREFS.quotes,
    };
  } catch {
    return { ...DEFAULT_COMPANION_PREFS };
  }
}

export function saveCompanionPrefs(
  storage: CompanionStorage | null | undefined,
  prefs: Readonly<CompanionPrefs>,
): boolean {
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(COMPANION_PREF_KEY, JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}

/**
 * CSS-pixel viewport clamping for the companion popover menu (DPI-independent).
 */
export function computeBuddyMenuLayout(
  anchor: BuddyMenuAnchorRect,
  size: { readonly width: number; readonly height: number },
  viewport: BuddyMenuViewport,
  headerBottom = 0,
): BuddyMenuLayout {
  const gap = 10;
  const pad = 12;
  const leftEdge = viewport.left + pad;
  const rightEdge = viewport.left + viewport.width - pad;
  const bottomEdge = viewport.top + viewport.height - pad;
  const topEdge = Math.min(bottomEdge, Math.max(viewport.top + pad, headerBottom + 8));
  const width = Math.max(0, Math.min(size.width, rightEdge - leftEdge));
  const above = Math.max(0, anchor.top - gap - topEdge);
  const below = Math.max(0, bottomEdge - anchor.bottom - gap);
  const placement: "above" | "below" = size.height <= above || above >= below ? "above" : "below";
  const maxHeight = Math.max(0, Math.min(bottomEdge - topEdge, Math.max(above, below, 144)));
  const height = Math.min(size.height, maxHeight);
  const left = Math.max(leftEdge, Math.min(anchor.right - width - 8, rightEdge - width));
  const preferredTop = placement === "above" ? anchor.top - gap - height : anchor.bottom + gap;
  const top = Math.max(topEdge, Math.min(preferredTop, bottomEdge - height));
  return { left, top, width, maxHeight, placement };
}

export function computeHomeLift(params: {
  readonly startupHomeActive: boolean;
  readonly bubbleShown: boolean;
  readonly currentLift: number;
  readonly bubbleRect: {
    readonly width: number;
    readonly left: number;
    readonly right: number;
    readonly top: number;
  } | null;
  readonly welcomeRect: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  } | null;
  readonly homeRect: { readonly top: number } | null;
}): number {
  if (
    !params.startupHomeActive ||
    !params.bubbleShown ||
    !params.bubbleRect ||
    !params.welcomeRect
  ) {
    return 0;
  }
  const b = params.bubbleRect;
  const w = params.welcomeRect;
  const bottom = w.bottom + params.currentLift;
  if (b.width > 0 && b.left < w.right && b.right > w.left && b.top - 8 < bottom) {
    let lift = Math.ceil(bottom - b.top + 8);
    if (params.homeRect) {
      lift = Math.min(
        lift,
        Math.max(0, Math.floor(w.top + params.currentLift - params.homeRect.top)),
      );
    }
    return lift;
  }
  return 0;
}

export function translateProcessNarration(raw: string): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  const hit = PLAIN_PROCESS_RULES.find(([re]) => re.test(normalized));
  return `碧琪${hit ? hit[1] : "在忙一个小步骤"}`;
}

export function pickCompanionTerms(group: Element | null): string[] {
  if (!group) {
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: string) => {
    const cleaned = raw.trim().replace(/[，。：:；;,.]+$/, "");
    const lower = cleaned.toLowerCase();
    if (cleaned.length < 2 || cleaned.length > 24 || seen.has(lower)) {
      return;
    }
    seen.add(lower);
    out.push(cleaned);
  };
  group.querySelectorAll(".chat-text code").forEach((node) => {
    const t = node.textContent ?? "";
    if (t.split(/\s+/).length <= 3) {
      add(t);
    }
  });
  const text = Array.from(group.querySelectorAll(".chat-text"))
    .map((node) => node.textContent ?? "")
    .join(" ");
  const matches =
    text.match(
      /\b[A-Z][A-Za-z0-9.+#-]{1,}(?:\s[A-Z][A-Za-z0-9.+#-]+)?\b|\b[a-z]+(?:[-_.][a-z0-9]+)+\b/g,
    ) ?? [];
  for (const match of matches) {
    add(match);
  }
  return out.slice(0, 6);
}

export function demoClarifyResult(text: string): ClarifyResult {
  if (/按钮|改成|标题/.test(text)) {
    return {
      understood: `${text.replace(/[吧呀啊。！!]+$/, "")}。`,
      ready: true,
      questions: [],
      defaults: ["改完截图给你看", "手机宽度也检查一遍"],
    };
  }
  return {
    understood: "做一个记账的小东西，平时记花销、看看钱花在哪。",
    ready: false,
    questions: [
      { q: "给谁用？", options: ["只有我", "全家一起记"], recommended: 0 },
      { q: "平时在哪记得多？", options: ["电脑", "手机"], recommended: 1 },
    ],
    defaults: ["打开就能用的网页", "数据存在本机", "带本月花销图"],
  };
}

export function buildClarifyMessage(
  draft: string,
  clarify: ClarifyResult,
  picks: readonly number[],
): string {
  if (clarify.ready || clarify.questions.length === 0) {
    return draft;
  }
  const summary = clarify.questions
    .map((q, qi) => q.options[picks[qi] ?? q.recommended] ?? q.options[0] ?? "")
    .join("；");
  return `${draft}\n我的选择：${summary}。其余你按推荐来。`;
}

function roundTenth(n: number): number {
  return Math.round(n * 10) / 10;
}

export function buildRoundTailPath(
  w: number,
  h: number,
  r: number,
  tail: { readonly x: number; readonly tw: number; readonly tx: number; readonly ty: number },
): string {
  const { x, tw, tx, ty } = tail;
  return (
    `M${r},0H${w - r}A${r},${r} 0 0 1 ${w},${r}V${h - r}A${r},${r} 0 0 1 ${w - r},${h}` +
    `H${x + tw / 2}Q${x + tw / 2 - 2},${roundTenth(h + (ty - h) * 0.45)} ${tx},${ty}` +
    `Q${x - 2},${roundTenth(h + (ty - h) * 0.35)} ${x - tw / 2},${h}` +
    `H${r}A${r},${r} 0 0 1 0,${h - r}V${r}A${r},${r} 0 0 1 ${r},0Z`
  );
}

export function sampleRoundedRectPerimeter(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  step: number,
): Array<[number, number]> {
  const w = x1 - x0;
  const h = y1 - y0;
  const arc = (Math.PI * r) / 2;
  type LineSeg = readonly ["l", number, number, number, number, number];
  type ArcSeg = readonly ["a", number, number, number, number];
  const segs: ReadonlyArray<LineSeg | ArcSeg> = [
    ["l", x0 + r, y0, 1, 0, w - 2 * r],
    ["a", x1 - r, y0 + r, -Math.PI / 2, arc],
    ["l", x1, y0 + r, 0, 1, h - 2 * r],
    ["a", x1 - r, y1 - r, 0, arc],
    ["l", x1 - r, y1, -1, 0, w - 2 * r],
    ["a", x0 + r, y1 - r, Math.PI / 2, arc],
    ["l", x0, y1 - r, 0, -1, h - 2 * r],
    ["a", x0 + r, y0 + r, Math.PI, arc],
  ];
  const total = segs.reduce((sum, sg) => sum + (sg[0] === "l" ? sg[5] : sg[4]), 0);
  const n = Math.max(8, Math.round(total / step));
  const pts: Array<[number, number]> = [];
  for (let k = 0; k < n; k += 1) {
    let d = (k * total) / n;
    for (const sg of segs) {
      const len = sg[0] === "l" ? sg[5] : sg[4];
      if (d > len) {
        d -= len;
        continue;
      }
      if (sg[0] === "l") {
        pts.push([sg[1] + sg[3] * d, sg[2] + sg[4] * d]);
      } else {
        const theta = sg[3] + d / r;
        pts.push([sg[1] + r * Math.cos(theta), sg[2] + r * Math.sin(theta)]);
      }
      break;
    }
  }
  return pts;
}

export function renderQuoteSvgShape(
  mode: CompanionMode,
  w: number,
  h: number,
  id: string,
  tailX: number,
): string {
  const margin = 56;
  let bodySvg = "";
  switch (mode) {
    case "chat": {
      const r = Math.min(h / 2, 30);
      const gx = roundTenth(Math.min(22, w * 0.18));
      bodySvg =
        `<path class="pq__body" d="${buildRoundTailPath(w, h, r, { x: tailX, tw: 0, tx: tailX, ty: h })}" fill="url(#${id}g)"/>` +
        `<path class="pq__knot" d="M${tailX - 4},${h - 1}L${tailX},${h + 5}L${tailX + 4},${h - 1}Z"/>` +
        `<path class="pq__string" d="M${tailX},${h + 5}c2,3 -2,5 0,8"/>` +
        `<ellipse class="pq__gloss" cx="${gx}" cy="7" rx="${roundTenth(Math.min(10, w * 0.08))}" ry="3" transform="rotate(-12 ${gx} 7)"/>`;
      break;
    }
    case "project": {
      const path = buildRoundTailPath(w, h, 8, { x: tailX + 8, tw: 12, tx: tailX, ty: h + 10 });
      bodySvg =
        `<path class="pq__body" d="${path}" fill="url(#${id}g)"/>` +
        `<path class="pq__lines" d="${path}" fill="url(#${id}p)"/>` +
        `<rect class="pq__clip" x="${roundTenth(w / 2 - 16)}" y="-6" width="32" height="11" rx="4"/>` +
        `<rect class="pq__clip-hole" x="${roundTenth(w / 2 - 5)}" y="-3" width="10" height="3" rx="1.5"/>`;
      break;
    }
    case "thinking": {
      const pts = sampleRoundedRectPerimeter(6, 6, w - 6, h - 6, Math.min(22, h / 2 - 6), 30);
      let d = `M${roundTenth(pts[0]![0])},${roundTenth(pts[0]![1])}`;
      pts.forEach((pt, k) => {
        const q = pts[(k + 1) % pts.length]!;
        const rr = roundTenth(Math.hypot(q[0] - pt[0], q[1] - pt[1]) * 0.62);
        d += `A${rr},${rr} 0 0 1 ${roundTenth(q[0])},${roundTenth(q[1])}`;
      });
      bodySvg =
        `<path class="pq__body" d="${d}Z" fill="url(#${id}g)"/>` +
        `<circle class="pq__body pq__puff" cx="${tailX + 6}" cy="${h + 7}" r="4" fill="url(#${id}g)"/>` +
        `<circle class="pq__body pq__puff" cx="${tailX}" cy="${h + 15}" r="2.4" fill="url(#${id}g)"/>`;
      break;
    }
    case "learning": {
      let rings = "";
      for (let x = 26; x < w - 20; x += 22) {
        rings += `<circle class="pq__hole" cx="${x}" cy="9" r="2.6"/><path class="pq__ring" d="M${x - 4},10C${x - 6},-4 ${x + 6},-6 ${x + 3},9"/>`;
      }
      const path = buildRoundTailPath(w, h, 8, { x: tailX + 8, tw: 12, tx: tailX, ty: h + 10 });
      bodySvg =
        `<path class="pq__body" d="${path}" fill="url(#${id}g)"/>` +
        `<path class="pq__lines" d="${path}" fill="url(#${id}p)"/>${rings}`;
      break;
    }
    case "unrestricted": {
      const pts = sampleRoundedRectPerimeter(5, 5, w - 5, h - 5, Math.min(24, h / 2 - 5), 12);
      let d = "";
      let tipped = false;
      pts.forEach((pt, k) => {
        const prev = pts[(k + pts.length - 1) % pts.length]!;
        const next = pts[(k + 1) % pts.length]!;
        const dx = next[0] - prev[0];
        const dy = next[1] - prev[1];
        const len = Math.hypot(dx, dy) || 1;
        let x = pt[0];
        let y = pt[1];
        if (k % 2 === 0) {
          x += (dy / len) * 3;
          y -= (dx / len) * 3;
        }
        if (!tipped && y > h - 6 && x < tailX + 8 && x > tailX - 14) {
          x = tailX;
          y = h + 10;
          tipped = true;
        }
        d += `${k > 0 ? "L" : "M"}${roundTenth(x)},${roundTenth(y)}`;
      });
      bodySvg = `<path class="pq__body" d="${d}Z" fill="url(#${id}g)" style="stroke:url(#${id}r)"/>`;
      break;
    }
  }
  const patternBody =
    mode === "project"
      ? '<rect y="15" width="12" height="1" class="pq__rule"/>'
      : '<circle cx="6" cy="6" r=".8" class="pq__rule"/>';
  return (
    `<svg class="pq__shape" width="${w + margin * 2}" height="${h + margin * 2}" viewBox="${-margin} ${-margin} ${w + margin * 2} ${h + margin * 2}" aria-hidden="true"><defs>` +
    `<linearGradient id="${id}g" x1="0" y1="0" x2=".35" y2="1"><stop offset="0" style="stop-color:var(--pq-fill-a)"/><stop offset="1" style="stop-color:var(--pq-fill-b)"/></linearGradient>` +
    `<pattern id="${id}p" width="12" height="${mode === "project" ? 16 : 12}" patternUnits="userSpaceOnUse">${patternBody}</pattern>` +
    `<linearGradient id="${id}r" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff4f8b"/><stop offset=".33" stop-color="#ffc93d"/><stop offset=".66" stop-color="#4fc3ff"/><stop offset="1" stop-color="#b47cff"/></linearGradient>` +
    `</defs>${bodySvg}</svg>`
  );
}

export function segmentQuoteText(line: string): string {
  let index = 0;
  const segments = line.match(
    /[^，,；;：:！!？?。]+[，,；;：:！!？?。]*|[，,；;：:！!？?。]+/g,
  ) ?? [line];
  return segments
    .map(
      (seg) =>
        `<span class="pq__seg">${[...seg]
          .map((ch) => {
            const currentIndex = index;
            index += 1;
            return `<span class="pq__c" style="--i:${currentIndex}">${escapeCompanionHtml(ch)}</span>`;
          })
          .join("")}</span>`,
    )
    .join("");
}

function readSafeLocalStorage(win: Window): CompanionStorage | null {
  try {
    return win.localStorage;
  } catch {
    return null;
  }
}

type BurstParticle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  c: string;
  s: number;
  life: number;
  decay: number;
  shape: "balloon" | "spark" | "star" | "ribbon";
  ph: number;
};

type AmbientParticle = {
  x?: number;
  y?: number;
  r?: number;
  v?: number;
  sway?: number;
  vx?: number;
  vy?: number;
  ph?: number;
  sp?: number;
  hue?: number;
};

type SettingsModelInfo = {
  readonly id: string;
  readonly name: string;
  readonly thinkingLevels?: readonly string[];
  readonly temperatureSupported?: boolean;
  readonly maxTokens?: number;
};

type SettingsPayload = {
  readonly model: string;
  readonly thinking: string;
  readonly temperature: number | null;
  readonly maxTokens: number;
  readonly timeoutSeconds: number;
};

type SettingsStatusResponse = {
  readonly available?: boolean;
  readonly defaultModel?: string;
  readonly model?: string;
  readonly models?: readonly SettingsModelInfo[];
  readonly settings?: SettingsPayload;
};

export function createCompanionController(
  options: CompanionControllerOptions = {},
): CompanionController {
  const win = options.window ?? window;
  const doc = options.document ?? win.document;
  const root = doc.documentElement;
  const storage = options.storage === undefined ? readSafeLocalStorage(win) : options.storage;
  const nowFn = options.now ?? (() => Date.now());
  const perfNowFn = options.perfNow ?? (() => performance.now());
  const randomFn = options.random ?? Math.random;
  const loopIntervalMs = options.loopIntervalMs ?? 400;
  const sleepyAfterMs = options.sleepyAfterMs ?? COMPANION_SLEEPY_AFTER_MS;
  const focusMinutes = options.focusMinutes ?? COMPANION_FOCUS_MINUTES;
  const preview = options.preview === true;
  const warnLog = options.logger?.warn ?? ((msg: string, err?: unknown) => console.warn(msg, err));
  const errorLog =
    options.logger?.error ?? ((msg: string, err?: unknown) => console.error(msg, err));

  const prefs: CompanionPrefs = loadCompanionPrefs(storage);
  const savePrefs = (): void => {
    saveCompanionPrefs(storage, prefs);
  };

  const tuned = (key: string, fallback: number): number =>
    options.tuning?.num ? options.tuning.num(key, fallback) : fallback;
  const density = (n: number): number => Math.max(1, Math.round(n * tuned("effects.particles", 1)));
  const canvasRatio = (cap: number): number =>
    options.tuning?.pixelRatio
      ? options.tuning.pixelRatio(cap)
      : Math.min(cap, win.devicePixelRatio || 1);
  const isReducedMotion =
    options.isReducedMotion ??
    (() => Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)").matches));
  const isResting = (): boolean => Boolean(options.rest?.isResting?.());
  const isAway = (): boolean => Boolean(options.rest?.isAway?.());

  const rawMode = (): StartupHomeMode => {
    if (options.getMode) {
      return options.getMode();
    }
    const attr = root.getAttribute("data-laolao-mode");
    if (attr === "metre") {
      return "metre";
    }
    return isCompanionMode(attr) ? attr : "chat";
  };

  const currentMode = (): CompanionMode => {
    const m = rawMode();
    return isCompanionMode(m) ? m : "chat";
  };

  const createEl = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string | null,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (cls) {
      node.className = cls;
    }
    if (text !== undefined && text !== null) {
      node.textContent = text;
    }
    return node;
  };

  const disposers: Array<() => void> = [];
  const activeTimers = new Set<ReturnType<typeof win.setTimeout>>();

  const trackTimeout = (fn: () => void, ms: number): ReturnType<typeof win.setTimeout> => {
    const id = win.setTimeout(() => {
      activeTimers.delete(id);
      if (!destroyed) {
        fn();
      }
    }, ms);
    activeTimers.add(id);
    return id;
  };

  const clearTrackedTimeout = (id: ReturnType<typeof win.setTimeout> | null): void => {
    if (id === null) {
      return;
    }
    win.clearTimeout(id);
    activeTimers.delete(id);
  };

  const addListener = (
    target: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject,
    opts?: AddEventListenerOptions | boolean,
  ): void => {
    target.addEventListener(type, listener, opts);
    disposers.push(() => {
      target.removeEventListener(type, listener, opts);
    });
  };

  // Owned rig image cache (only created if caller did not provide custom rigFactory/rigWarmer)
  let ownedRigCache: BuddyRigImageCache | null = null;
  const ensureRigCache = (): BuddyRigImageCache => {
    if (!ownedRigCache) {
      ownedRigCache = createBuddyRigImageCache({ document: doc, window: win });
    }
    return ownedRigCache;
  };

  let started = false;
  let destroyed = false;
  let suspended = false;
  let loopTimer: ReturnType<typeof win.setInterval> | null = null;

  let buddy: HTMLDivElement | null = null;
  let figure: HTMLButtonElement | null = null;
  let imgA: HTMLImageElement | null = null;
  let imgB: HTMLImageElement | null = null;
  let bubble: HTMLDivElement | null = null;
  let menu: HTMLDivElement | null = null;
  let caption: HTMLDivElement | null = null;
  let focusTrack: HTMLSpanElement | null = null;
  let frontImg: HTMLImageElement | null = null;
  let rig: BuddyRigHandle | null = null;
  let menuResizeObserver: ResizeObserver | null = null;
  let bubbleResizeObserver: ResizeObserver | null = null;

  let state: CompanionState = "rest";
  let lastActivity = nowFn();
  let bubbleTimer: ReturnType<typeof win.setTimeout> | null = null;
  let liftTimer: ReturnType<typeof win.setTimeout> | null = null;
  let liftRaf = 0;
  let rigResumeTimer: ReturnType<typeof win.setTimeout> | null = null;
  let ambientTransitionTimer: ReturnType<typeof win.setTimeout> | null = null;
  let ambientTransitionPending = false;
  let menuPositionFrame = 0;
  let wasRunning = false;
  let happyUntil = 0;
  let focus: CompanionFocusState | null = null;
  let lastNarrated = "";
  let lastNarrateAt = 0;
  let imageVersion = 0;
  let requestVersion = 0;
  let previewState: CompanionState | "" = "";
  let previewUntil = 0;
  let rigTried = false;
  let firstMountAt: number | null = null;
  let settingsDialog: HTMLDialogElement | null = null;
  let settingsRequest = 0;
  let clarifyPrimary: (() => void) | null = null;
  let lookUpUntil = 0;
  let scrollSum = 0;
  let scrollPending = false;
  let scrollRaf = 0;
  let lookPending = false;
  let lookRaf = 0;
  let lookAt: [number, number] | null = null;

  const preloadedModes = new Set<CompanionMode>();
  const helperRequests = new Set<{ mode: CompanionMode }>();

  const helperRpc = async (
    method: string,
    params?: Record<string, unknown>,
    timeout = 10_000,
  ): Promise<unknown> => {
    if (!options.gwRequest) {
      throw new Error("设置服务暂时未连接，请稍后再试");
    }
    return options.gwRequest(method, params, timeout);
  };

  /* ── 模型请求 ─────────────────────────────────────────────────────────── */
  const demoExplain = (t: string): string =>
    `<strong>${escapeCompanionHtml(t)}</strong>，用大白话说：${
      /api/i.test(t)
        ? "一个程序留给别的程序用的入口，按约定的格式发请求，就能拿到数据或让它办事"
        : /token/i.test(t)
          ? "模型读写文字时切成的小块，块数决定花多少钱、一次能看多少内容"
          : "一个专门的工具或概念，碧琪会结合当前聊天讲给你"
    }。<div class="muted">样板演示回答，接上模型后会结合上下文现讲</div>`;

  const demoLegacyExplain = (t: string): string =>
    `<strong>${escapeCompanionHtml(t)}</strong>，用大白话说：${
      /api/i.test(t)
        ? "就像餐厅的点菜窗口——你按规矩递单子，后厨照单做菜，你不用进厨房"
        : /token/i.test(t)
          ? "模型读文字时用的「小积木块」，块数决定花多少钱、能记住多少"
          : "一个专门的工具或概念，碧琪会结合当前聊天讲给你"
    }。<div class="muted">样板演示回答，接上模型后会结合上下文现讲</div>`;

  const demoSummary = (): string =>
    '一句话：碧琪把这周学习排成每天不超过 50 分钟，周三只复习 15 分钟，周末空着。<div class="muted">样板演示回答</div>';

  type AskResult = {
    readonly html?: string;
    readonly text?: string;
    readonly clarify?: ClarifyResult;
    readonly error?: string;
  };

  const ask = async (
    kind: "explain" | "summary" | "clarify",
    payload: { text?: string; context?: string; project?: string },
  ): Promise<AskResult> => {
    const job = { mode: currentMode() };
    helperRequests.add(job);
    try {
      if (preview) {
        await new Promise<void>((resolve) => {
          trackTimeout(resolve, 650);
        });
        const txt = payload.text ?? "";
        if (kind === "clarify") {
          return job.mode === "unrestricted"
            ? {
                text: `${txt.replace(/[？?。]*$/, "")}。请给我具体建议，并说明需要注意的地方。`,
              }
            : { clarify: demoClarifyResult(txt) };
        }
        if (kind === "explain" && job.mode === "unrestricted") {
          return { html: demoLegacyExplain(txt) };
        }
        if (kind === "explain") {
          return { html: demoExplain(txt) };
        }
        return { html: demoSummary() };
      }
      if (options.gwRequest) {
        try {
          const raw = await options.gwRequest(
            "pinkie.companion.ask",
            { kind, mode: job.mode, ...payload },
            135_000,
          );
          const res = isRecord(raw) ? raw : {};
          if (kind === "clarify" && job.mode !== "unrestricted") {
            if (isRecord(res.clarify)) {
              return { clarify: res.clarify as unknown as ClarifyResult };
            }
            return {
              error: typeof res.error === "string" && res.error ? res.error : "没有整理结果",
            };
          }
          if (typeof res.text === "string" && res.text.trim()) {
            return {
              html: escapeCompanionHtml(res.text).replace(/\n/g, "<br>"),
              text: res.text,
            };
          }
          if (typeof res.error === "string" && res.error) {
            return { html: `碧琪这次没想出来：${escapeCompanionHtml(res.error)}` };
          }
        } catch (error: unknown) {
          const errMsg = error instanceof Error ? error.message : String(error ?? "");
          if (kind === "clarify" && job.mode !== "unrestricted") {
            return { error: errMsg };
          }
          if (!/unknown method|not found|invalid/i.test(errMsg)) {
            return {
              html: `碧琪这次没连上：${escapeCompanionHtml(
                formatZhCompanionError(error, "网关暂时没有回应，请稍后再试", warnLog),
              )}`,
            };
          }
        }
      }
      return { html: "小帮手还没连接独立模型，先保留你正在写的内容。" };
    } finally {
      helperRequests.delete(job);
    }
  };

  /* ── 起始页问候语让位 ─────────────────────────────────────────────────── */
  const liftHome = (): number => {
    const welcome = doc.querySelector(".laolao-startup-home .agent-chat__welcome");
    const current = Number.parseFloat(root.style.getPropertyValue("--laolao-home-lift")) || 0;
    const bubbleShown = Boolean(bubble?.classList.contains("is-shown"));
    const lift = computeHomeLift({
      startupHomeActive: root.dataset.laolaoStartupHome === "1",
      bubbleShown,
      currentLift: current,
      bubbleRect: bubbleShown && bubble ? bubble.getBoundingClientRect() : null,
      welcomeRect: welcome ? welcome.getBoundingClientRect() : null,
      homeRect: welcome?.closest(".laolao-startup-home")?.getBoundingClientRect() ?? null,
    });
    if (lift !== current) {
      root.style.setProperty("--laolao-home-lift", `${lift}px`);
    }
    return lift;
  };

  const liftHomeSoon = (): void => {
    if (destroyed) {
      return;
    }
    if (liftRaf) {
      win.cancelAnimationFrame(liftRaf);
    }
    liftRaf = win.requestAnimationFrame(() => {
      liftRaf = 0;
      if (!destroyed) {
        liftHome();
      }
    });
    clearTrackedTimeout(liftTimer);
    liftTimer = trackTimeout(() => {
      liftTimer = null;
      liftHome();
    }, 340);
  };

  /* ── 气泡 & 菜单 ─────────────────────────────────────────────────────── */
  const positionMenu = (): void => {
    if (!menu?.classList.contains("is-shown") || !figure?.isConnected) {
      return;
    }
    const v = win.visualViewport;
    const viewport: BuddyMenuViewport = {
      left: v?.offsetLeft ?? 0,
      top: v?.offsetTop ?? 0,
      width: v?.width ?? root.clientWidth,
      height: v?.height ?? root.clientHeight,
    };
    menu.style.width = `${Math.max(0, Math.min(228, viewport.width - 24))}px`;
    const headerBottom = doc.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0;
    const layout = computeBuddyMenuLayout(
      figure.getBoundingClientRect(),
      { width: menu.offsetWidth, height: menu.scrollHeight + 2 },
      viewport,
      headerBottom,
    );
    menu.style.left = `${layout.left}px`;
    menu.style.top = `${layout.top}px`;
    menu.style.width = `${layout.width}px`;
    menu.style.maxHeight = `${layout.maxHeight}px`;
    menu.dataset.placement = layout.placement;
  };

  const queueMenuPosition = (): void => {
    if (!menu?.classList.contains("is-shown") || menuPositionFrame || destroyed) {
      return;
    }
    menuPositionFrame = win.requestAnimationFrame(() => {
      menuPositionFrame = 0;
      if (!destroyed) {
        positionMenu();
      }
    });
  };

  const resetBubble = (): void => {
    bubble?.classList.remove("is-card", "is-quote");
    clarifyPrimary = null;
  };

  const hideBubble = (): void => {
    clearTrackedTimeout(bubbleTimer);
    bubbleTimer = null;
    clarifyPrimary = null;
    if (!bubble) {
      return;
    }
    bubble.classList.remove("is-shown");
    bubble.dataset.sticky = "";
    bubble.inert = true;
    liftHomeSoon();
  };

  const scheduleHide = (ms: number): void => {
    clearTrackedTimeout(bubbleTimer);
    bubbleTimer = trackTimeout(() => {
      bubbleTimer = null;
      hideBubble();
    }, ms);
  };

  const hideMenu = (): void => {
    if (!menu || !figure) {
      return;
    }
    menu.classList.remove("is-shown");
    menu.inert = true;
    figure.setAttribute("aria-expanded", "false");
    try {
      if (
        menu.hasAttribute("popover") &&
        typeof menu.hidePopover === "function" &&
        menu.matches(":popover-open")
      ) {
        menu.hidePopover();
      }
    } catch {
      // Ignore synthetic environments without full popover pseudo-class support.
    }
    if (menuPositionFrame) {
      win.cancelAnimationFrame(menuPositionFrame);
      menuPositionFrame = 0;
    }
  };

  const sayHtml = (
    html: string,
    { sticky = false, ms = 6000, close = sticky }: CompanionSayOptions = {},
  ): void => {
    if (!bubble) {
      return;
    }
    hideMenu();
    resetBubble();
    bubble.innerHTML = html;
    if (close) {
      const x = createEl("button", "pinkie-buddy__close");
      x.type = "button";
      x.setAttribute("aria-label", "收起");
      x.innerHTML = CLOSE_SVG;
      x.addEventListener("click", (event) => {
        event.stopPropagation();
        hideBubble();
      });
      bubble.append(x);
    }
    bubble.classList.toggle("has-close", close);
    bubble.dataset.sticky = sticky ? "1" : "";
    bubble.inert = false;
    bubble.classList.add("is-shown");
    clearTrackedTimeout(bubbleTimer);
    bubbleTimer = null;
    if (!sticky) {
      scheduleHide(ms);
    }
    liftHomeSoon();
  };

  const say = (text: string, opts?: CompanionSayOptions): void => {
    sayHtml(escapeCompanionHtml(text), opts);
  };

  /* ── 碧琪本体 + WebGL Rig ─────────────────────────────────────────────── */
  const resolveAssetUrl = (path: string): string => {
    try {
      return new URL(path, win.location.href).href;
    } catch {
      return path;
    }
  };

  const warmRig = (): void => {
    const m = currentMode();
    const urls = COMPANION_STATES.map((s) => resolveAssetUrl(companionArtPath(m, s)));
    if (options.rigWarmer) {
      options.rigWarmer(urls);
      return;
    }
    if (!options.rigFactory) {
      ensureRigCache().warm(urls);
    }
  };

  const isWindowsWebView = (): boolean =>
    root.dataset.pinkiePlatform === "windows" ||
    typeof (win as unknown as { chrome?: { webview?: unknown } }).chrome?.webview !== "undefined";

  const preload = (): void => {
    const m = currentMode();
    if (preloadedModes.has(m)) {
      return;
    }
    preloadedModes.add(m);
    if (isWindowsWebView()) {
      return;
    }
    if (typeof Image === "function") {
      for (const s of COMPANION_STATES) {
        const img = new Image();
        img.decoding = "async";
        img.src = companionArtPath(m, s);
      }
    }
    warmRig();
  };

  const showImage = (nextState: CompanionState, force = false): void => {
    const src = companionArtPath(currentMode(), nextState);
    void rig?.setImage(resolveAssetUrl(src));
    if (!frontImg || !imgA || !imgB) {
      return;
    }
    if (!force && frontImg.getAttribute("src") === src) {
      return;
    }
    const back = frontImg === imgA ? imgB : imgA;
    imageVersion += 1;
    const ticket = imageVersion;
    const swap = () => {
      if (ticket !== imageVersion || back.getAttribute("src") !== src || !frontImg) {
        return;
      }
      back.classList.add("is-front");
      frontImg.classList.remove("is-front");
      frontImg = back;
    };
    back.addEventListener("load", swap, { once: true });
    back.setAttribute("src", src);
    if (back.complete && back.naturalWidth) {
      swap();
    }
  };

  const nudge = (cls: "is-perk" | "is-boop"): void => {
    rig?.impulse(cls === "is-boop" ? "boop" : "perk");
    if (!buddy) {
      return;
    }
    buddy.classList.remove(cls);
    void buddy.offsetWidth;
    buddy.classList.add(cls);
    trackTimeout(() => {
      buddy?.classList.remove(cls);
    }, 700);
  };

  const setState = (next: CompanionState): void => {
    if (next === state) {
      return;
    }
    const from = state;
    state = next;
    if (buddy) {
      buddy.dataset.state = next;
    }
    showImage(next);
    rig?.setMood(next);
    if (next === "happy") {
      rig?.impulse("hop");
    }
    if (from === "sleepy" && next !== "sleepy" && rig && figure) {
      rig.impulse("wake");
      const r = figure.getBoundingClientRect();
      options.immersion?.floatMark?.(r.left + r.width * 0.32, r.top + r.height * 0.05, "sparkle");
    }
    if ((from === "rest" && (next === "typing" || next === "working")) || next === "happy") {
      nudge("is-perk");
    }
  };

  const pageSettled = (): boolean => {
    const startAt = firstMountAt ?? perfNowFn();
    const waited = perfNowFn() - startAt;
    if (waited > 8000) {
      return true;
    }
    return (
      waited > 1500 &&
      !doc.getElementById("laolao-splash") &&
      !root.hasAttribute("data-laolao-mode-pending")
    );
  };

  /** 轻量模式 (lib/lite-mode.ts): no WebGL rig and no ambient canvas while it is on. */
  const isLite = (): boolean => doc.documentElement.hasAttribute("data-pinkie-lite-mode");

  const dropRig = (): void => {
    if (rig) {
      const old = rig;
      rig = null;
      old.destroy();
    }
    buddy?.classList.remove("is-rig");
    rigTried = false;
  };

  const ensureRig = (): void => {
    if (rig || rigTried || !figure || !buddy || isLite()) {
      return;
    }
    if (firstMountAt === null) {
      firstMountAt = perfNowFn();
    }
    if (!pageSettled()) {
      return;
    }
    if (options.rigFactory) {
      const handle = options.rigFactory(figure);
      if (handle === undefined) {
        return;
      }
      rig = handle;
    } else {
      const cache = ensureRigCache();
      rig = attachBuddyRig(figure, {
        document: doc,
        window: win,
        getPixelRatio: canvasRatio,
        isResting,
        isReducedMotion,
        now: perfNowFn,
        random: randomFn,
        prepareImage: (src) => cache.prepare(src),
      });
    }
    rigTried = true;
    if (!rig) {
      return;
    }
    rig.onReady = () => {
      buddy?.classList.add("is-rig");
    };
    rig.onDead = () => {
      buddy?.classList.remove("is-rig");
      rig = null;
    };
    rig.setMood(state);
    if (frontImg?.src) {
      void rig.setImage(frontImg.src);
    }
    warmRig();
  };

  /* ── 发送 / 完成点缀 FX ──────────────────────────────────────────────── */
  const fx = (() => {
    let canvas: HTMLCanvasElement | null = null;
    let ctx: CanvasRenderingContext2D | null = null;
    let parts: BurstParticle[] = [];
    let raf = 0;
    let safetyTimer: ReturnType<typeof win.setTimeout> | null = null;
    let resizeBound = false;

    const fit = (): void => {
      if (!canvas || !ctx) {
        return;
      }
      const d = canvasRatio(isWindowsWebView() ? 1 : 2);
      canvas.width = win.innerWidth * d;
      canvas.height = win.innerHeight * d;
      ctx.setTransform(d, 0, 0, d, 0, 0);
    };

    const releaseCanvas = (): void => {
      if (raf) {
        win.cancelAnimationFrame(raf);
        raf = 0;
      }
      if (safetyTimer !== null) {
        win.clearTimeout(safetyTimer);
        safetyTimer = null;
      }
      parts = [];
      if (resizeBound) {
        resizeBound = false;
        win.removeEventListener("resize", fit);
      }
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
        canvas.remove();
        canvas = null;
      }
      ctx = null;
    };

    const ensure = (): boolean => {
      if (canvas && ctx) {
        return true;
      }
      canvas = createEl("canvas", "pinkie-burst");
      doc.body.append(canvas);
      ctx = canvas.getContext("2d");
      if (!ctx) {
        canvas.remove();
        canvas = null;
        return false;
      }
      fit();
      if (!resizeBound) {
        resizeBound = true;
        win.addEventListener("resize", fit, { passive: true });
      }
      return true;
    };

    const drawParticle = (p: BurstParticle): void => {
      if (!ctx) {
        return;
      }
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 1.4));
      ctx.fillStyle = p.c;
      ctx.strokeStyle = p.c;
      ctx.save();
      ctx.translate(p.x, p.y);
      if (p.shape === "balloon") {
        ctx.beginPath();
        ctx.ellipse(0, 0, p.s * 0.82, p.s, Math.sin(p.ph) * 0.15, 0, 6.29);
        ctx.fill();
        ctx.globalAlpha *= 0.6;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(0, p.s);
        ctx.quadraticCurveTo(3, p.s + 6, -1, p.s + 11);
        ctx.stroke();
        ctx.fillStyle = "rgba(255,255,255,.55)";
        ctx.beginPath();
        ctx.ellipse(-p.s * 0.3, -p.s * 0.35, p.s * 0.18, p.s * 0.28, -0.5, 0, 6.29);
        ctx.fill();
      } else if (p.shape === "ribbon") {
        ctx.rotate(p.rot);
        ctx.lineWidth = 2.2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(-p.s * 1.6, 0);
        ctx.bezierCurveTo(-p.s * 0.5, -p.s * 1.4, p.s * 0.5, p.s * 1.4, p.s * 1.6, 0);
        ctx.stroke();
      } else if (p.shape === "star") {
        ctx.rotate(p.rot);
        const r = p.s * 1.25;
        ctx.beginPath();
        for (let k = 0; k < 8; k += 1) {
          const rr = k % 2 ? r * 0.32 : r;
          const a = (k * Math.PI) / 4;
          ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.rotate(p.rot);
        ctx.fillRect(-p.s / 2, -p.s / 2, p.s, p.s);
        ctx.globalAlpha *= 0.7;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(-p.s * 1.4, 0);
        ctx.lineTo(p.s * 1.4, 0);
        ctx.moveTo(0, -p.s * 1.4);
        ctx.lineTo(0, p.s * 1.4);
        ctx.stroke();
      }
      ctx.restore();
    };

    const tick = (): void => {
      if (!ctx || destroyed) {
        raf = 0;
        return;
      }
      ctx.clearRect(0, 0, win.innerWidth, win.innerHeight);
      parts = parts.filter((p) => p.life > 0);
      for (const p of parts) {
        if (p.shape === "balloon") {
          p.vy = p.vy * 0.985 - 0.02;
          p.vx *= 0.985;
          p.ph += 0.05;
          p.x += Math.sin(p.ph) * 0.25;
        } else {
          p.vy += 0.07;
          p.vx *= 0.99;
        }
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        p.life -= p.decay;
        drawParticle(p);
      }
      ctx.globalAlpha = 1;
      if (parts.length > 0) {
        raf = win.requestAnimationFrame(tick);
      } else {
        releaseCanvas();
      }
    };

    const spawn = (x: number, y: number, kind: "send" | "done"): void => {
      if (destroyed || !ensure()) {
        return;
      }
      const m = currentMode();
      const colors = BURST_PALETTE[m];
      const shape = BURST_SHAPE[m];
      const isSend = kind === "send";
      const n = density(isSend ? 4 : 16);
      for (let i = 0; i < n; i += 1) {
        const spread = isSend ? 0.7 : 1.25;
        const ang = -Math.PI / 2 + (randomFn() - 0.5) * Math.PI * spread;
        const sp =
          (isSend ? 1.1 : 2.2) +
          randomFn() * (shape === "balloon" ? (isSend ? 0.6 : 1.2) : isSend ? 1.1 : 2.4);
        parts.push({
          x,
          y,
          vx: Math.cos(ang) * sp,
          vy: Math.sin(ang) * sp,
          rot: randomFn() * 6,
          vr: (randomFn() - 0.5) * 0.2,
          c: colors[i % colors.length] ?? "#ff8fbf",
          s:
            (shape === "balloon" ? 5 + randomFn() * 3 : 2.5 + randomFn() * 2.5) *
            (isSend ? 0.75 : 1),
          life: isSend ? 0.8 : 1,
          decay: (shape === "balloon" ? 0.007 : 0.013) * (isSend ? 1.6 : 1),
          shape,
          ph: randomFn() * 6,
        });
      }
      if (safetyTimer !== null) {
        win.clearTimeout(safetyTimer);
      }
      safetyTimer = win.setTimeout(releaseCanvas, 4_000);
      if (!raf) {
        raf = win.requestAnimationFrame(tick);
      }
    };

    const destroyFx = (): void => {
      releaseCanvas();
    };

    return { spawn, destroy: destroyFx };
  })();

  const burstFrom = (node: Element | null, kind: "send" | "done"): void => {
    if (isReducedMotion() || !node?.isConnected) {
      return;
    }
    const r = node.getBoundingClientRect();
    fx.spawn(r.left + r.width / 2, r.top + (kind === "send" ? r.height / 2 : r.height * 0.3), kind);
  };

  /* ── 氛围画布 ─────────────────────────────────────────────────────────── */
  const ambient = (() => {
    let canvas: HTMLCanvasElement | null = null;
    let ctx: CanvasRenderingContext2D | null = null;
    let raf = 0;
    let timer: ReturnType<typeof win.setTimeout> | 0 = 0;
    let last = 0;
    let flow = 1;
    let w = 0;
    let h = 0;
    let currentAmbientMode: CompanionMode | "" = "";
    let parts: AmbientParticle[] = [];
    const t0 = perfNowFn();
    let day = false;
    let ratio = 1;
    let layer: HTMLCanvasElement | null = null;
    let sizer: ResizeObserver | null = null;
    const sprites = new Map<string, HTMLCanvasElement>();

    const rnd = (a: number, b: number): number => a + randomFn() * (b - a);

    const glow = (key: string, inner: string, outer: string, size = 64): HTMLCanvasElement => {
      const existing = sprites.get(key);
      if (existing) {
        return existing;
      }
      const c = doc.createElement("canvas");
      c.width = size;
      c.height = size;
      const x = c.getContext("2d");
      if (x) {
        const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
        g.addColorStop(0, inner);
        g.addColorStop(1, outer);
        x.fillStyle = g;
        x.fillRect(0, 0, size, size);
      }
      sprites.set(key, c);
      return c;
    };

    const seed = (): void => {
      parts = [];
      const m = currentAmbientMode;
      if (m === "chat") {
        const n = density(7);
        for (let i = 0; i < n; i += 1) {
          parts.push({
            x: rnd(0, w),
            y: rnd(0, h),
            r: rnd(9, 16),
            v: rnd(6, 13),
            sway: rnd(0, 6.28),
            hue: [340, 50, 200, 280][i % 4],
          });
        }
      } else if (m === "thinking") {
        const n = density(26);
        for (let i = 0; i < n; i += 1) {
          parts.push({
            x: rnd(0, w),
            y: rnd(0, h),
            r: rnd(1.5, 4.5),
            vx: rnd(-4, 4),
            vy: rnd(-7, -2),
            ph: rnd(0, 6.28),
          });
        }
      } else if (m === "learning") {
        const n = density(34);
        for (let i = 0; i < n; i += 1) {
          parts.push({
            x: rnd(0, w * 0.75),
            y: rnd(0, h),
            r: rnd(1.2, 3.2),
            vx: rnd(2, 7),
            vy: rnd(-3, 3),
            ph: rnd(0, 6.28),
          });
        }
      } else if (m === "unrestricted") {
        for (let i = 0; i < 3; i += 1) {
          parts.push({ ph: rnd(0, 6.28), sp: rnd(0.05, 0.12), hue: [330, 270, 190][i] });
        }
      }
    };

    const isDay = (): boolean => !root.hasAttribute("data-pinkie-night");

    // 白天底色很浅，夜里那套近白色的光点看不见，换成深一点的同色系；夜间数值不动
    const bakeLayer = (d: number): void => {
      layer = null;
      ratio = d;
      day = isDay();
      const m = currentAmbientMode;
      if (m !== "learning" && m !== "project") {
        return;
      }
      layer = doc.createElement("canvas");
      const pad = m === "project" ? 36 : 0;
      layer.width = Math.round((w + pad) * d);
      layer.height = Math.round(h * d);
      const x = layer.getContext("2d");
      if (!x) {
        layer = null;
        return;
      }
      x.setTransform(d, 0, 0, d, 0, 0);
      if (m === "learning") {
        const sun = day ? "250,186,84" : "255,222,170";
        x.translate(w * 0.08, -h * 0.05);
        x.rotate(0.52);
        for (let i = 0; i < 3; i += 1) {
          const bx = i * w * 0.16;
          const bw = w * (0.09 + i * 0.03);
          const g = x.createLinearGradient(bx, 0, bx + bw, 0);
          const a = 1 - i * 0.22;
          g.addColorStop(0, `rgba(${sun},0)`);
          g.addColorStop(0.5, `rgba(${sun},${a})`);
          g.addColorStop(1, `rgba(${sun},0)`);
          x.fillStyle = g;
          x.fillRect(bx, 0, bw, h * 1.6);
        }
      } else {
        const grid = 36;
        x.strokeStyle = day ? "rgba(42,140,134,.15)" : "rgba(63,143,146,.07)";
        x.lineWidth = 1;
        x.beginPath();
        for (let gx = 0; gx < w + pad; gx += grid) {
          x.moveTo(gx, 0);
          x.lineTo(gx, h);
        }
        for (let gy = 0; gy < h; gy += grid) {
          x.moveTo(0, gy);
          x.lineTo(w + pad, gy);
        }
        x.stroke();
      }
    };

    const resize = (): void => {
      if (!canvas || !ctx) {
        return;
      }
      const r = canvas.parentElement?.getBoundingClientRect();
      if (!r) {
        return;
      }
      const soft =
        currentAmbientMode === "learning" ||
        currentAmbientMode === "thinking" ||
        currentAmbientMode === "unrestricted";
      const pick = options.tuning?.get?.("render.pixelRatio", "standard") ?? "standard";
      const isWindows = isWindowsWebView();
      const d =
        pick === "standard"
          ? soft || isWindows
            ? 1
            : Math.min(1.5, win.devicePixelRatio || 1)
          : canvasRatio(1.5);
      w = r.width;
      h = r.height;
      canvas.width = Math.round(w * d);
      canvas.height = Math.round(h * d);
      // Zero-size canvas guard (fix 5e0336da)
      if (!canvas.width || !canvas.height) {
        layer = null;
        parts = [];
        return;
      }
      ctx.setTransform(d, 0, 0, d, 0, 0);
      seed();
      bakeLayer(d);
    };

    const scheduleNext = (delayMs: number): void => {
      if (destroyed || !canvas || !ctx || raf || timer) {
        return;
      }
      timer = win.setTimeout(
        () => {
          timer = 0;
          if (!destroyed && canvas && ctx && !raf) {
            raf = win.requestAnimationFrame(draw);
          }
        },
        Math.max(1, Math.round(delayMs)),
      );
    };

    const draw = (now: number): void => {
      raf = 0;
      if (destroyed || !canvas || !ctx) {
        return;
      }
      const fps = Math.max(1, Math.min(12, tuned("effects.ambientFps", 12)));
      if (!canvas.width || !canvas.height) {
        scheduleNext(250);
        return;
      }
      const imm = options.immersion;
      const ptr = imm?.pointer && now - imm.pointer.t < 1500 ? imm.pointer : null;
      const boost =
        1 + (root.hasAttribute("data-pinkie-running") ? 0.7 : 0) + (imm?.energy ?? 0) * 0.9;
      flow += (boost - flow) * 0.06;
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)) * flow;
      last = now;
      const t = (now - t0) / 1000;
      const m = currentAmbientMode;

      const repel = (p: AmbientParticle, radius = 120, force = 60): void => {
        if (!ptr || p.x === undefined || p.y === undefined) {
          return;
        }
        const dx = p.x - ptr.x;
        const dy = p.y - ptr.y;
        const dist = Math.hypot(dx, dy);
        if (dist > radius || dist < 1) {
          return;
        }
        const k = ((1 - dist / radius) * force * dt) / dist;
        p.x += dx * k;
        p.y += dy * k;
      };

      if (day !== isDay()) {
        bakeLayer(ratio);
      }
      ctx.clearRect(0, 0, w, h);
      ctx.globalAlpha = 1;
      if (m === "chat") {
        for (const p of parts) {
          const radius = p.r ?? 12;
          p.y = (p.y ?? 0) - (p.v ?? 8) * dt;
          p.sway = (p.sway ?? 0) + dt * 0.8;
          repel(p, 140, 90);
          if (p.y < -40) {
            p.y = h + 30;
            p.x = rnd(0, w);
          }
          const x = (p.x ?? 0) + Math.sin(p.sway) * 10;
          const hue = p.hue ?? 340;
          ctx.globalAlpha = day ? 0.72 : 0.22;
          ctx.fillStyle = `hsl(${hue} 80% 75%)`;
          ctx.beginPath();
          const size = day ? radius * 1.3 : radius;
          ctx.ellipse(x, p.y, size * 0.82, size, 0, 0, 6.29);
          ctx.fill();
          ctx.globalAlpha = day ? 0.55 : 0.16;
          ctx.strokeStyle = `hsl(${hue} 40% 55%)`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x, p.y + size);
          ctx.quadraticCurveTo(x + 4, p.y + size + 12, x - 2, p.y + size + 24);
          ctx.stroke();
        }
      } else if (m === "thinking") {
        const dot = day
          ? glow("thinking-day", "rgba(145,90,190,1)", "rgba(165,120,215,0)")
          : glow("thinking", "rgba(255,250,255,1)", "rgba(200,170,240,0)");
        for (const p of parts) {
          p.x = (p.x ?? 0) + (p.vx ?? 0) * dt;
          p.y = (p.y ?? 0) + (p.vy ?? 0) * dt;
          p.ph = (p.ph ?? 0) + dt;
          repel(p);
          if (p.y < -10) {
            p.y = h + 10;
            p.x = rnd(0, w);
          }
          const r = (p.r ?? 2) * (day ? 6 : 4);
          ctx.globalAlpha = Math.min(1, (day ? 0.52 : 0.38) + 0.14 * Math.sin(p.ph));
          ctx.drawImage(dot, p.x - r, p.y - r, r * 2, r * 2);
        }
      } else if (m === "learning") {
        const breathe = 0.5 + 0.5 * Math.sin(t * 0.35);
        if (layer) {
          ctx.globalAlpha = day ? 0.3 + 0.08 * breathe : 0.07 + 0.03 * breathe;
          ctx.drawImage(layer, 0, 0, w, h);
        }
        const dot = day
          ? glow("learning-day", "rgba(226,146,40,1)", "rgba(240,176,80,0)")
          : glow("learning", "rgba(255,236,190,1)", "rgba(255,226,170,0)");
        for (const p of parts) {
          p.ph = (p.ph ?? 0) + dt * 0.6;
          p.x = (p.x ?? 0) + (p.vx ?? 0) * dt;
          p.y = (p.y ?? 0) + (p.vy ?? 0) * dt + Math.sin(p.ph) * 0.08;
          repel(p, 100, 45);
          if (p.x > w * 0.85) {
            p.x = rnd(-20, w * 0.2);
            p.y = rnd(0, h);
          }
          const r = (p.r ?? 2) * (day ? 4 : 3);
          ctx.globalAlpha = Math.max(0, 0.35 + 0.25 * Math.sin(p.ph * 1.7));
          ctx.drawImage(dot, p.x - r, p.y - r, r * 2, r * 2);
        }
      } else if (m === "project") {
        const grid = 36;
        if (layer) {
          ctx.globalAlpha = 1;
          ctx.drawImage(layer, ((t * 2) % grid) - grid, 0, w + grid, h);
        }
        const s = (t % 14) / 14;
        const sx = -w * 0.3 + s * w * 1.6;
        const sweep = glow("project-sweep", "rgba(140,220,220,.12)", "rgba(140,220,220,0)");
        ctx.globalAlpha = 1;
        ctx.drawImage(sweep, 0, 31, 64, 2, sx - 160, 0, 320, h);
      } else if (m === "unrestricted") {
        for (const p of parts) {
          p.ph = (p.ph ?? 0) + (p.sp ?? 0.08) * dt;
          const cx = w * (0.5 + 0.38 * Math.sin(p.ph));
          const cy = h * (0.25 + 0.18 * Math.cos(p.ph * 1.3));
          const r = Math.max(w, h) * 0.45;
          const hue = p.hue ?? 330;
          const blob = glow(
            `unrestricted-${hue}`,
            `hsla(${hue}, 90%, 78%, .16)`,
            `hsla(${hue}, 90%, 78%, 0)`,
            128,
          );
          ctx.globalAlpha = 1;
          ctx.drawImage(blob, cx - r, cy - r, r * 2, r * 2);
        }
      }
      ctx.globalAlpha = 1;
      const interval = 1000 / fps;
      scheduleNext(interval - Math.max(0, perfNowFn() - now));
    };

    const stop = (): void => {
      if (raf) {
        win.cancelAnimationFrame(raf);
        raf = 0;
      }
      if (timer) {
        win.clearTimeout(timer);
        timer = 0;
      }
    };

    const sync = (): void => {
      if (destroyed) {
        stop();
        return;
      }
      const card = doc.querySelector(".card.chat");
      const want = Boolean(
        !suspended &&
        !ambientTransitionPending &&
        prefs.ambient &&
        !isReducedMotion() &&
        !isLite() &&
        !doc.hidden &&
        card &&
        rawMode() !== "metre" &&
        !root.hasAttribute("data-laolao-mode-pending") &&
        !doc.getElementById("laolao-splash"),
      );
      if (!want) {
        stop();
        canvas?.classList.remove("is-on");
        if (canvas && (canvas.width || canvas.height)) {
          canvas.width = 0;
          canvas.height = 0;
          currentAmbientMode = "";
        }
        layer = null;
        sprites.clear();
        return;
      }
      // 没人在看（窗口在后台、很久没动）：停在当前这一帧，不消失；回来就接着动
      if (
        isAway() &&
        canvas &&
        canvas.parentElement === card &&
        currentAmbientMode === currentMode()
      ) {
        stop();
        return;
      }
      if (!canvas || canvas.parentElement !== card) {
        canvas?.remove();
        canvas = createEl("canvas", "pinkie-ambient");
        ctx = canvas.getContext("2d");
        card!.prepend(canvas);
        currentAmbientMode = "";
        // Fix a50ac279: disconnect previous ResizeObserver before recreating
        sizer?.disconnect();
        if (typeof ResizeObserver === "function") {
          sizer = new ResizeObserver(() => {
            if (canvas) {
              resize();
            }
          });
          sizer.observe(card!);
        }
      }
      if (currentAmbientMode !== currentMode()) {
        currentAmbientMode = currentMode();
        resize();
      }
      canvas.classList.add("is-on");
      if (!raf && !timer) {
        last = perfNowFn();
        raf = win.requestAnimationFrame(draw);
      }
    };

    const destroyAmbient = (): void => {
      stop();
      sizer?.disconnect();
      sizer = null;
      canvas?.remove();
      canvas = null;
      ctx = null;
      layer = null;
      parts = [];
      sprites.clear();
    };

    const onTuningChange = (keys: readonly string[]): void => {
      if (
        canvas &&
        keys.some((key) => key === "effects.particles" || key === "render.pixelRatio")
      ) {
        resize();
      }
    };

    return {
      sync,
      stop,
      isRunning: () => raf !== 0 || timer !== 0,
      onTuningChange,
      hide: () => {
        stop();
        canvas?.classList.remove("is-on");
      },
      destroy: destroyAmbient,
    };
  })();

  /* ── 随机一句 ─────────────────────────────────────────────────────────── */
  const quotes = (() => {
    const FIRST: readonly [number, number] = [15_000, 40_000];
    const GAP: readonly [number, number] = [40_000, 110_000];
    const RETRY_MS = 5 * 60_000;

    const loadJson = <T>(key: string, fallback: T): T => {
      if (!storage) {
        return fallback;
      }
      try {
        const raw = storage.getItem(key);
        if (!raw) {
          return fallback;
        }
        const parsed: unknown = JSON.parse(raw);
        return (parsed ?? fallback) as T;
      } catch {
        return fallback;
      }
    };

    const storeJson = (key: string, value: unknown): void => {
      try {
        storage?.setItem(key, JSON.stringify(value));
      } catch {
        // Ignore storage errors.
      }
    };

    const rawQueue = loadJson<unknown>(COMPANION_QUOTES_QUEUE_KEY, {});
    const queue: Record<string, string[]> = isRecord(rawQueue)
      ? (rawQueue as Record<string, string[]>)
      : {};
    const rawSeen = loadJson<unknown>(COMPANION_QUOTES_SEEN_KEY, []);
    const seen: string[] = Array.isArray(rawSeen)
      ? rawSeen.filter((item): item is string => typeof item === "string")
      : [];

    const rand = ([a, b]: readonly [number, number]): number => a + randomFn() * (b - a);

    let nextAt = nowFn() + rand(FIRST);
    let fetching: Promise<void> | null = null;
    let failedUntil = 0;
    let showing = false;
    let shapeId = 0;
    let boundBubble: HTMLDivElement | null = null;

    const refill = (m: CompanionMode): Promise<void> | null => {
      if (fetching || nowFn() < failedUntil) {
        return fetching;
      }
      if (preview) {
        queue[m] = [...COMPANION_DEMO_QUOTES].toSorted(() => randomFn() - 0.5);
        return null;
      }
      if (!options.gwRequest) {
        return null;
      }
      fetching = options
        .gwRequest(
          "pinkie.companion.ask",
          { kind: "quotes", mode: m, count: 6, avoid: seen.slice(-40) },
          60_000,
        )
        .then((raw) => {
          if (destroyed) {
            return;
          }
          const res = isRecord(raw) ? raw : {};
          const list = Array.isArray(res.quotes)
            ? res.quotes.filter((q): q is string => typeof q === "string" && Boolean(q.trim()))
            : [];
          if (list.length === 0) {
            throw new Error("empty");
          }
          queue[m] = [...(queue[m] ?? []), ...list].slice(-12);
          storeJson(COMPANION_QUOTES_QUEUE_KEY, queue);
        })
        .catch(() => {
          failedUntil = nowFn() + RETRY_MS;
        })
        .finally(() => {
          fetching = null;
        });
      return fetching;
    };

    const quiet = (): boolean =>
      Boolean(
        doc.visibilityState === "visible" &&
        !doc.hidden &&
        bubble &&
        !bubble.classList.contains("is-shown") &&
        menu &&
        !menu.classList.contains("is-shown") &&
        !settingsDialog?.open &&
        state !== "typing" &&
        state !== "sleepy" &&
        !doc.querySelector("dialog[open]") &&
        !root.hasAttribute("data-laolao-mode-pending"),
      );

    const drawShape = (cardEl: HTMLElement | null): void => {
      if (!cardEl || !figure || !bubble) {
        return;
      }
      const m = cardEl.dataset.m;
      if (!isCompanionMode(m)) {
        return;
      }
      const w = cardEl.offsetWidth;
      const h = cardEl.offsetHeight;
      if (!w || !h) {
        return;
      }
      const fr = figure.getBoundingClientRect();
      const br = bubble.getBoundingClientRect();
      const tailX = Math.round(Math.max(44, Math.min(w - 30, fr.left + fr.width * 0.3 - br.left)));
      shapeId += 1;
      const svg = renderQuoteSvgShape(m, w, h, `pq${shapeId}`, tailX);
      cardEl.querySelector(".pq__shape")?.remove();
      cardEl.insertAdjacentHTML("afterbegin", svg);
    };

    const speak = (): boolean => {
      if (!bubble) {
        return false;
      }
      const m = currentMode();
      if (!(queue[m] ?? []).length) {
        void refill(m);
      }
      const list = queue[m] ?? [];
      const line = list.shift();
      storeJson(COMPANION_QUOTES_QUEUE_KEY, queue);
      if (list.length < 2) {
        void refill(m);
      }
      if (!line) {
        return false;
      }
      seen.push(line);
      if (seen.length > 120) {
        seen.splice(0, seen.length - 120);
      }
      storeJson(COMPANION_QUOTES_SEEN_KEY, seen);
      const chars = [...line];
      const text = segmentQuoteText(line);
      sayHtml(
        `<div class="pq" data-m="${m}" style="--n:${chars.length};--fs:12px">` +
          `<span class="pq__deco" aria-hidden="true">${QUOTE_DECO[m]}</span>` +
          `<p class="pq__text" aria-label="${escapeCompanionHtml(line)}"><span aria-hidden="true">${text}</span></p>` +
          `<button class="pq__next" type="button" aria-label="换一句" title="换一句">${NEXT_QUOTE_SVG}</button></div>`,
        { ms: Math.min(12_000, 6500 + chars.length * 140) },
      );
      bubble.classList.add("is-quote");
      const cardEl = bubble.querySelector<HTMLElement>(".pq");
      drawShape(cardEl);
      void doc.fonts?.ready?.then(() => {
        if (!destroyed && cardEl?.isConnected) {
          drawShape(cardEl);
        }
      });
      rig?.impulse("perk");
      liftHomeSoon();
      return true;
    };

    const bind = (): void => {
      if (!bubble || boundBubble === bubble) {
        return;
      }
      boundBubble = bubble;
      bubble.addEventListener("click", (event) => {
        if (!bubble?.classList.contains("is-quote")) {
          return;
        }
        const cardEl = bubble.querySelector<HTMLElement>(".pq");
        if (!cardEl || cardEl.classList.contains("is-leaving")) {
          return;
        }
        event.stopPropagation();
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest(".pq__next")) {
          cardEl.classList.add("is-leaving", "is-swap");
          trackTimeout(() => {
            if ((queue[currentMode()] ?? []).length > 0) {
              speak();
            } else {
              void Promise.resolve(refill(currentMode())).finally(() => {
                if (!destroyed && !speak()) {
                  hideBubble();
                }
              });
            }
          }, 260);
          nextAt = nowFn() + rand(GAP);
          return;
        }
        cardEl.classList.add("is-leaving");
        const quoteMode = cardEl.dataset.m;
        burstFrom(cardEl, quoteMode === "chat" || quoteMode === "unrestricted" ? "done" : "send");
        rig?.impulse("boop");
        scheduleHide(520);
      });
    };

    const tick = (now: number = nowFn()): void => {
      if (bubble) {
        bind();
      }
      if (!prefs.quotes || showing || now < nextAt) {
        return;
      }
      if (!quiet()) {
        nextAt = now + 4000;
        return;
      }
      if (!(queue[currentMode()] ?? []).length) {
        showing = true;
        void Promise.resolve(refill(currentMode())).finally(() => {
          showing = false;
          if (!destroyed && quiet() && speak()) {
            nextAt = nowFn() + rand(GAP);
          } else {
            nextAt = nowFn() + 8000;
          }
        });
        nextAt = now + 60_000;
        return;
      }
      speak();
      nextAt = now + rand(GAP);
    };

    return {
      tick,
      reschedule: () => {
        nextAt = nowFn() + rand(GAP);
      },
      showSoon: () => {
        nextAt = nowFn() + 1500;
      },
      speak,
    };
  })();

  /* ── 功能：解释 / 总结 / 帮我说清楚 / 专注 / 进度播报 / 设置 ────────── */
  const latestReply = (): { text: string; group: Element | null } => {
    const groups = Array.from(
      doc.querySelectorAll(".chat-thread .chat-group.assistant:not(.chat-group--timeline-step)"),
    );
    for (let i = groups.length - 1; i >= 0; i -= 1) {
      const group = groups[i]!;
      const text = Array.from(group.querySelectorAll(".chat-text"))
        .map((node) => node.textContent ?? "")
        .join("\n")
        .trim();
      if (text) {
        return { text, group };
      }
    }
    return { text: "", group: null };
  };

  const explain = async (term: string): Promise<void> => {
    requestVersion += 1;
    const ticket = requestVersion;
    const originMode = currentMode();
    setState("working");
    sayHtml(`碧琪在想「${escapeCompanionHtml(term)}」怎么说最好懂 ${THINKING_DOTS_HTML}`, {
      sticky: true,
      close: false,
    });
    const res = await ask("explain", { text: term, context: latestReply().text.slice(0, 1200) });
    if (destroyed || ticket !== requestVersion || originMode !== currentMode()) {
      return;
    }
    happyUntil = nowFn() + 1800;
    setState("happy");
    sayHtml(res.html ?? "", { sticky: true });
  };

  const explainFlow = (): void => {
    const sel = String(win.getSelection?.() ?? "").trim();
    if (sel && sel.length <= 60) {
      void explain(sel);
      return;
    }
    const terms = pickCompanionTerms(latestReply().group);
    if (terms.length === 0) {
      say("在聊天里选中看不懂的词，碧琪就用大白话讲给你听。");
      return;
    }
    sayHtml('最新回复里这几个词可能不好懂，点一个：<div class="pinkie-buddy__chips"></div>', {
      sticky: true,
    });
    const box = bubble?.querySelector(".pinkie-buddy__chips");
    if (!box) {
      return;
    }
    for (const term of terms) {
      const chip = createEl("button", "pinkie-buddy__chip", term);
      chip.type = "button";
      chip.addEventListener("click", (event) => {
        event.stopPropagation();
        void explain(term);
      });
      box.append(chip);
    }
  };

  const summaryFlow = async (): Promise<void> => {
    const reply = latestReply().text;
    if (reply.length < 120) {
      say("最新这条回复本来就挺短的，碧琪就不画蛇添足啦。");
      return;
    }
    requestVersion += 1;
    const ticket = requestVersion;
    const originMode = currentMode();
    setState("working");
    sayHtml(`碧琪正在把它缩成一句话 ${THINKING_DOTS_HTML}`, { sticky: true, close: false });
    const res = await ask("summary", { text: reply.slice(0, 6000) });
    if (destroyed || ticket !== requestVersion || originMode !== currentMode()) {
      return;
    }
    happyUntil = nowFn() + 1800;
    setState("happy");
    sayHtml(res.html ?? "", { sticky: true });
  };

  const composer = (): HTMLTextAreaElement | null =>
    doc.querySelector<HTMLTextAreaElement>(".agent-chat__composer-combobox textarea");

  const putCaret = (ta: HTMLTextAreaElement, text: string): void => {
    const at = text.indexOf("……");
    ta.focus();
    if (at >= 0) {
      ta.setSelectionRange(at, at + 2);
    } else {
      ta.setSelectionRange(text.length, text.length);
    }
  };

  const fillComposer = (ta: HTMLTextAreaElement, text: string): void => {
    ta.value = text;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    putCaret(ta, text);
  };

  const recentContext = (): string => {
    const groups = Array.from(
      doc.querySelectorAll(".chat-thread .chat-group:not(.chat-group--timeline-step)"),
    )
      .filter((g) => g.classList.contains("user") || g.classList.contains("assistant"))
      .slice(-6)
      .toReversed();
    let left = 2400;
    const out: string[] = [];
    for (const g of groups) {
      const who = g.classList.contains("user") ? "用户" : "碧琪";
      const text = Array.from(g.querySelectorAll(".chat-text"))
        .map((node) => node.textContent ?? "")
        .join("\n")
        .replace(/\s+\n/g, "\n")
        .trim();
      if (!text || left <= 0) {
        continue;
      }
      const part = `${who}：${text.slice(0, Math.min(900, left))}`;
      out.push(part);
      left -= part.length;
    }
    return out.toReversed().join("\n");
  };

  const projectName = (): string => {
    const key =
      options.getSessionKey?.() ?? new URLSearchParams(win.location.search).get("session") ?? "";
    const projects = options.getProjects?.() ?? {};
    return (
      Object.entries(projects).find(([, keys]) => Array.isArray(keys) && keys.includes(key))?.[0] ??
      ""
    );
  };

  const renderCard = (buildBody: (box: HTMLDivElement) => void): void => {
    if (!bubble) {
      return;
    }
    hideMenu();
    bubble.textContent = "";
    clarifyPrimary = null;
    bubble.classList.remove("has-close", "is-quote");
    bubble.classList.add("is-card");
    const x = createEl("button", "pinkie-buddy__close");
    x.type = "button";
    x.setAttribute("aria-label", "关闭");
    x.innerHTML = CLOSE_SVG;
    x.addEventListener("click", (event) => {
      event.stopPropagation();
      requestVersion += 1;
      hideBubble();
      setState("rest");
    });
    bubble.append(x);
    buildBody(bubble);
    bubble.dataset.sticky = "1";
    bubble.inert = false;
    bubble.classList.add("is-shown");
    clearTrackedTimeout(bubbleTimer);
    bubbleTimer = null;
    liftHomeSoon();
  };

  const cardLine = (cls: string, text: string): HTMLDivElement =>
    createEl("div", `pinkie-clarify__${cls}`, text);

  const cardActions = (
    primaryLabel: string,
    onPrimary: () => void,
    ghostLabel?: string,
    onGhost?: () => void,
  ): { row: HTMLDivElement; send: HTMLButtonElement } => {
    const row = createEl("div", "pinkie-clarify__actions");
    const send = createEl("button", "pinkie-clarify__send");
    send.type = "button";
    send.append(doc.createTextNode(`${primaryLabel} `), createEl("kbd", "", "↵"));
    send.addEventListener("click", (event) => {
      event.stopPropagation();
      onPrimary();
    });
    clarifyPrimary = onPrimary;
    row.append(send);
    if (ghostLabel && onGhost) {
      const ghost = createEl("button", "pinkie-clarify__ghost", ghostLabel);
      ghost.type = "button";
      ghost.addEventListener("click", (event) => {
        event.stopPropagation();
        onGhost();
      });
      row.append(ghost);
    }
    return { row, send };
  };

  const staleComposer = (): void => {
    say("输入框里的内容已经变了，碧琪先保留你现在写的。", { sticky: true });
  };

  const changedSince = (ta: HTMLTextAreaElement | null, draft: string): boolean =>
    !ta || ta.value !== draft;

  const sendViaComposer = async (ta: HTMLTextAreaElement, text: string): Promise<void> => {
    fillComposer(ta, text);
    await new Promise<void>((resolve) => {
      trackTimeout(resolve, 80);
    });
    if (destroyed) {
      return;
    }
    const btn = doc.querySelector<HTMLButtonElement>(
      ".agent-chat__input .chat-send-btn:not(.chat-send-btn--stop)",
    );
    if (ta.value !== text) {
      staleComposer();
      return;
    }
    if (!btn || btn.disabled) {
      putCaret(ta, text);
      say("已经放进输入框了，按回车就能发。");
      return;
    }
    btn.click();
  };

  const legacyClarifyFlow = async (): Promise<void> => {
    const ta = composer();
    const draft = (ta?.value ?? "").trim();
    if (!draft) {
      say("先在输入框里随便写几句，碧琪帮你整理成更清楚的问题。");
      return;
    }
    requestVersion += 1;
    const ticket = requestVersion;
    const originMode = currentMode();
    setState("working");
    sayHtml(`碧琪在帮你理一理 ${THINKING_DOTS_HTML}`, { sticky: true, close: false });
    const res = await ask("clarify", { text: draft, context: latestReply().text.slice(0, 1200) });
    if (destroyed || ticket !== requestVersion || originMode !== currentMode()) {
      return;
    }
    setState("rest");
    if (res.text && ta) {
      const nextText = res.text;
      sayHtml(
        `这样问会更清楚：<div class="pinkie-buddy__quote">${escapeCompanionHtml(nextText)}</div>` +
          '<div class="pinkie-buddy__chips"><button class="pinkie-buddy__chip is-primary" type="button" data-use>用这个</button>' +
          '<button class="pinkie-buddy__chip" type="button" data-keep>保留原来的</button></div>',
        { sticky: true },
      );
      bubble?.querySelector("[data-use]")?.addEventListener("click", (event) => {
        event.stopPropagation();
        if (ta.value.trim() !== draft) {
          staleComposer();
          return;
        }
        ta.value = nextText;
        ta.dispatchEvent(new Event("input", { bubbles: true }));
        ta.focus();
        hideBubble();
      });
      bubble?.querySelector("[data-keep]")?.addEventListener("click", (event) => {
        event.stopPropagation();
        hideBubble();
      });
    } else {
      sayHtml(res.html || "碧琪这次没整理出来。", { sticky: true });
    }
  };

  const startersCard = (ta: HTMLTextAreaElement): void => {
    renderCard((box) => {
      box.append(cardLine("title", "想让碧琪帮你做点什么？"));
      const grid = createEl("div", "pinkie-clarify__starters");
      const m = currentMode();
      const starters = m === "unrestricted" ? COMPANION_STARTERS.chat : COMPANION_STARTERS[m];
      for (const [label, fill] of starters) {
        const b = createEl("button", "pinkie-clarify__starter");
        b.type = "button";
        b.append(
          createEl("span", "", label),
          createEl("small", "", fill.replace(/[：:]$/, "") + (fill.includes("……") ? "" : "……")),
        );
        b.addEventListener("click", (event) => {
          event.stopPropagation();
          hideBubble();
          if (ta.value.trim()) {
            say("输入框里已经有内容了，碧琪不覆盖。", { sticky: true });
            return;
          }
          fillComposer(ta, fill);
        });
        grid.append(b);
      }
      box.append(grid, cardLine("note", "说半句也行，碧琪会自己补全。"));
      grid.querySelector("button")?.focus({ preventScroll: true });
    });
  };

  const clarifyFlow = async (): Promise<void> => {
    const ta = composer();
    if (!ta) {
      say("先打开一段对话，碧琪再帮你说清楚。");
      return;
    }
    const draft = ta.value;
    if (!draft.trim()) {
      startersCard(ta);
      return;
    }
    requestVersion += 1;
    const ticket = requestVersion;
    const originMode = currentMode();
    setState("working");
    renderCard((box) => {
      const dots = createEl("span");
      dots.innerHTML = THINKING_DOTS_HTML;
      box.append(cardLine("wait", "碧琪在理一理"), dots);
    });
    bubble?.querySelector(".pinkie-buddy__dots")?.classList.add("pinkie-clarify__dots");

    const timeoutPromise = new Promise<AskResult>((resolve) => {
      trackTimeout(() => resolve({ error: "超时" }), 45_000);
    });
    const res = await Promise.race([
      ask("clarify", {
        text: draft,
        context: recentContext(),
        project: currentMode() === "project" ? projectName() : "",
      }),
      timeoutPromise,
    ]);
    if (destroyed || ticket !== requestVersion || originMode !== currentMode()) {
      return;
    }
    setState("rest");
    const c = res.clarify;
    if (!c || !c.understood) {
      renderCard((box) => {
        box.append(cardLine("title", "没理出来也没关系，直接发吧，碧琪会自己补全。"));
        const { row, send } = cardActions("直接发", () => {
          if (changedSince(ta, draft)) {
            staleComposer();
            return;
          }
          hideBubble();
          void sendViaComposer(ta, draft);
        });
        box.append(row);
        send.focus({ preventScroll: true });
      });
      return;
    }
    const picks = c.questions.map((q) => q.recommended);
    renderCard((box) => {
      box.append(cardLine("eyebrow", "碧琪听懂的是"));
      const said = cardLine("understood", `${c.understood} `);
      if (!c.ready) {
        const fix = createEl("button", "pinkie-clarify__fix", "不对");
        fix.type = "button";
        fix.addEventListener("click", (event) => {
          event.stopPropagation();
          hideBubble();
          putCaret(ta, ta.value);
        });
        said.append(fix);
      }
      box.append(said);

      c.questions.forEach((q, qi) => {
        const wrap = createEl("div", "pinkie-clarify__q");
        wrap.append(cardLine("qlabel", q.q));
        const chips = createEl("div", "pinkie-clarify__chips");
        chips.setAttribute("role", "radiogroup");
        chips.setAttribute("aria-label", q.q);
        const syncChips = () => {
          chips.querySelectorAll("button").forEach((b, bi) => {
            const on = bi === picks[qi];
            b.classList.toggle("is-on", on);
            b.setAttribute("aria-checked", String(on));
          });
        };
        q.options.forEach((opt, oi) => {
          const chip = createEl("button", "pinkie-clarify__chip", opt);
          chip.type = "button";
          chip.setAttribute("role", "radio");
          if (oi === q.recommended) {
            chip.append(createEl("span", "pinkie-clarify__rec", "推荐"));
          }
          chip.addEventListener("click", (event) => {
            event.stopPropagation();
            picks[qi] = oi;
            syncChips();
          });
          chips.append(chip);
        });
        syncChips();
        wrap.append(chips);
        box.append(wrap);
      });

      const defaults = c.defaults.join("，");
      if (c.ready) {
        box.append(
          cardLine(
            "note",
            `这句已经很清楚了，碧琪能直接开工。${defaults ? `会顺手：${defaults}。` : ""}`,
          ),
        );
      } else if (defaults) {
        box.append(cardLine("note", `其余碧琪按推荐来：${defaults}。`));
      }

      const composed = () => buildClarifyMessage(draft, c, picks);
      const { row, send } = c.ready
        ? cardActions(
            "直接发",
            () => {
              if (changedSince(ta, draft)) {
                staleComposer();
                return;
              }
              hideBubble();
              void sendViaComposer(ta, draft);
            },
            "我再补一句",
            () => {
              hideBubble();
              putCaret(ta, ta.value);
            },
          )
        : cardActions(
            "就这样发",
            () => {
              if (changedSince(ta, draft)) {
                staleComposer();
                return;
              }
              hideBubble();
              void sendViaComposer(ta, composed());
            },
            "放回输入框改改",
            () => {
              if (changedSince(ta, draft)) {
                staleComposer();
                return;
              }
              hideBubble();
              fillComposer(ta, composed());
            },
          );
      box.append(row);
      send.focus({ preventScroll: true });
    });
  };

  /* ── 专注计时 ─────────────────────────────────────────────────────────── */
  const startFocus = (): void => {
    const startMs = nowFn();
    focus = { start: startMs, end: startMs + focusMinutes * 60_000 };
    root.setAttribute("data-pinkie-focus", "");
    say(`好，接下来 ${focusMinutes} 分钟碧琪陪你专心，时间到了叫你休息。`);
  };

  const stopFocus = (done = false): void => {
    focus = null;
    root.removeAttribute("data-pinkie-focus");
    root.style.removeProperty("--pinkie-focus-progress");
    if (caption?.classList.contains("is-shown")) {
      caption.classList.remove("is-shown");
    }
    if (done) {
      happyUntil = nowFn() + 3000;
      setState("happy");
      burstFrom(figure, "done");
      say(`你专注了 ${focusMinutes} 分钟，超棒！起来伸个懒腰、看看远处、喝口水吧。`, {
        sticky: true,
      });
    }
  };

  const tickFocus = (): void => {
    if (!focus) {
      return;
    }
    const left = Math.max(0, focus.end - nowFn());
    const span = Math.max(1, focus.end - focus.start);
    root.style.setProperty("--pinkie-focus-progress", String(1 - left / span));
    const m = Math.floor(left / 60_000);
    const s = Math.floor(left / 1000) % 60;
    if (caption) {
      caption.textContent = `专注 ${m}:${String(s).padStart(2, "0")}`;
      caption.classList.add("is-shown");
    }
    if (left === 0) {
      stopFocus(true);
    }
  };

  /* ── 进度翻译（不调模型） ─────────────────────────────────────────────── */
  const narrate = (): void => {
    if (!prefs.narrate || focus || !caption) {
      return;
    }
    const rows = doc.querySelectorAll(".pinkie-process .chat-tool-msg-summary");
    const last = rows[rows.length - 1];
    const raw = last ? (last.textContent ?? "").replace(/\s+/g, " ").trim() : "";
    const now = nowFn();
    if (!raw || raw === lastNarrated || now - lastNarrateAt < 2500) {
      return;
    }
    lastNarrated = raw;
    lastNarrateAt = now;
    caption.textContent = translateProcessNarration(raw);
    caption.classList.add("is-shown");
  };

  /* ── 模型与参数设置弹窗 ──────────────────────────────────────────────── */
  const openSettings = async (): Promise<void> => {
    hideMenu();
    hideBubble();
    if (settingsDialog?.open) {
      settingsDialog.focus();
      return;
    }
    settingsDialog?.remove();
    const originMode = currentMode();
    settingsRequest += 1;
    const ticket = settingsRequest;

    const dialog = createEl("dialog", "pinkie-buddy-settings");
    settingsDialog = dialog;
    dialog.setAttribute("aria-labelledby", "pinkie-buddy-settings-title");

    const heading = createEl("div", "pinkie-buddy-settings__heading");
    const title = createEl("h2", "", `${COMPANION_MODE_LABELS[originMode]}小碧琪 · 模型与参数`);
    title.id = "pinkie-buddy-settings-title";
    const closeBtn = createEl("button", "pinkie-buddy-settings__close", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭模型设置");
    closeBtn.addEventListener("click", () => {
      dialog.close();
    });
    heading.append(title, closeBtn);

    const note = createEl(
      "p",
      "pinkie-buddy-settings__note",
      originMode === "unrestricted"
        ? "这组设置用于小碧琪的解释、总结和提问整理。"
        : "这组设置用于小碧琪的解释、总结和「帮我说清楚」。",
    );
    const form = createEl("form", "pinkie-buddy-settings__form");
    const fields = createEl("fieldset", "pinkie-buddy-settings__fields");
    fields.disabled = true;

    const addField = <T extends HTMLElement>(label: string, input: T, hint = ""): T => {
      const row = createEl("label", "pinkie-buddy-settings__field");
      row.append(createEl("span", "", label), input);
      if (hint) {
        row.append(createEl("small", "", hint));
      }
      fields.append(row);
      return input;
    };

    const modelSelect = addField("模型", createEl("select"));
    const thinkingSelect = addField("思考强度", createEl("select"));
    const temperatureInput = addField("随机程度", createEl("input"), "留空使用模型默认值");
    temperatureInput.type = "number";
    temperatureInput.min = "0";
    temperatureInput.max = "2";
    temperatureInput.step = "0.1";
    temperatureInput.placeholder = "默认";

    const maxTokensInput = addField("输出上限（Token）", createEl("input"));
    maxTokensInput.type = "number";
    maxTokensInput.min = "256";
    maxTokensInput.max = "32000";
    maxTokensInput.step = "1";
    maxTokensInput.required = true;

    const timeoutInput = addField("等待时间（秒）", createEl("input"));
    timeoutInput.type = "number";
    timeoutInput.min = "5";
    timeoutInput.max = "120";
    timeoutInput.step = "1";
    timeoutInput.required = true;

    const syncRow = createEl("label", "pinkie-buddy-settings__sync");
    const allModesInput = createEl("input");
    allModesInput.type = "checkbox";
    syncRow.append(allModesInput, createEl("span", "", "同步到所有模式"));

    const status = createEl("p", "pinkie-buddy-settings__status", "正在读取设置…");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");

    const actionRow = createEl("div", "pinkie-buddy-settings__actions");
    const testBtn = createEl("button", "pinkie-buddy-settings__button", "测试连接");
    const saveBtn = createEl("button", "pinkie-buddy-settings__button is-primary", "保存设置");
    testBtn.type = "button";
    saveBtn.type = "submit";
    testBtn.disabled = true;
    saveBtn.disabled = true;
    actionRow.append(testBtn, saveBtn);

    form.append(fields, syncRow, status, actionRow);
    dialog.append(heading, note, form);
    doc.body.append(dialog);
    dialog.addEventListener("close", () => {
      settingsRequest += 1;
      if (figure?.isConnected) {
        figure.focus();
      }
    });
    if (typeof dialog.showModal === "function") {
      dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }

    let catalog: readonly SettingsModelInfo[] = [];
    let data: SettingsStatusResponse | null = null;
    const isLive = (): boolean =>
      !destroyed &&
      settingsDialog === dialog &&
      dialog.open &&
      settingsRequest === ticket &&
      currentMode() === originMode;

    const showStatus = (message: string, isError = false): void => {
      status.textContent = message;
      status.classList.toggle("is-error", isError);
    };

    const THINKING_LABELS: Record<string, string> = {
      auto: "自动",
      low: "低",
      medium: "标准",
      high: "高",
    };

    const syncCapabilities = (): void => {
      const targetId = modelSelect.value || data?.defaultModel;
      const current = catalog.find((item) => item.id === targetId);
      const previous = thinkingSelect.value;
      const levels = current?.thinkingLevels ?? ["auto"];
      thinkingSelect.textContent = "";
      for (const level of levels) {
        const opt = createEl("option", "", THINKING_LABELS[level] ?? level);
        opt.value = level;
        thinkingSelect.append(opt);
      }
      thinkingSelect.value = levels.includes(previous) ? previous : "auto";
      thinkingSelect.disabled = levels.length === 1;
      temperatureInput.disabled = current?.temperatureSupported === false;
      if (temperatureInput.disabled) {
        temperatureInput.value = "";
      }
      maxTokensInput.max = String(Math.min(32_000, current?.maxTokens ?? 32_000));
    };

    const renderSettings = (result: SettingsStatusResponse): void => {
      data = result;
      catalog = Array.isArray(result.models) ? result.models : [];
      modelSelect.textContent = "";
      const fallback = createEl(
        "option",
        "",
        `默认 · ${result.defaultModel || result.model || "未配置"}`,
      );
      fallback.value = "";
      modelSelect.append(fallback);
      for (const item of catalog) {
        const opt = createEl("option", "", `${item.name} · ${item.id}`);
        opt.value = item.id;
        modelSelect.append(opt);
      }
      const value: SettingsPayload = result.settings ?? {
        model: "",
        thinking: "auto",
        temperature: null,
        maxTokens: 1600,
        timeoutSeconds: 25,
      };
      if (value.model && !catalog.some((item) => item.id === value.model)) {
        const missing = createEl("option", "", `${value.model}（暂时不可用）`);
        missing.value = value.model;
        modelSelect.append(missing);
      }
      modelSelect.value = value.model || "";
      syncCapabilities();
      thinkingSelect.value = Array.from(thinkingSelect.options).some(
        (o) => o.value === value.thinking,
      )
        ? value.thinking
        : "auto";
      temperatureInput.value = value.temperature == null ? "" : String(value.temperature);
      if (temperatureInput.disabled) {
        temperatureInput.value = "";
      }
      maxTokensInput.value = String(value.maxTokens);
      timeoutInput.value = String(value.timeoutSeconds);
      fields.disabled = false;
      testBtn.disabled = catalog.length === 0;
      saveBtn.disabled = catalog.length === 0;
      showStatus(
        result.available
          ? "设置会记住，切回这个模式时继续使用。"
          : "当前模型暂时不可用，请换一个模型后测试连接。",
        !result.available,
      );
    };

    const readValues = (): SettingsPayload => ({
      model: modelSelect.value,
      thinking: thinkingSelect.value || "auto",
      temperature: temperatureInput.value === "" ? null : Number(temperatureInput.value),
      maxTokens: Number(maxTokensInput.value),
      timeoutSeconds: Number(timeoutInput.value),
    });

    modelSelect.addEventListener("change", () => {
      syncCapabilities();
      showStatus("参数已修改，保存后生效。");
    });
    form.addEventListener("input", () => {
      showStatus("参数已修改，保存后生效。");
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!isLive()) {
        return;
      }
      void (async () => {
        const settings = readValues();
        const syncAll = allModesInput.checked;
        fields.disabled = true;
        allModesInput.disabled = true;
        testBtn.disabled = true;
        saveBtn.disabled = true;
        showStatus("正在保存…");
        try {
          const result = (await helperRpc("pinkie.companion.settings.set", {
            mode: originMode,
            settings,
            allModes: syncAll,
          })) as SettingsStatusResponse;
          if (isLive()) {
            renderSettings(result);
            showStatus(syncAll ? "已保存到所有模式。" : "已保存。下一次小碧琪回复会使用这组设置。");
          }
        } catch (error: unknown) {
          if (isLive()) {
            showStatus(formatZhCompanionError(error, "保存失败，请再试一次。", warnLog), true);
          }
        } finally {
          if (isLive()) {
            fields.disabled = false;
            allModesInput.disabled = false;
            testBtn.disabled = catalog.length === 0;
            saveBtn.disabled = catalog.length === 0;
          }
        }
      })();
    });

    testBtn.addEventListener("click", () => {
      if (!form.reportValidity() || !isLive()) {
        return;
      }
      void (async () => {
        const settings = readValues();
        const snapshot = JSON.stringify(settings);
        testBtn.disabled = true;
        saveBtn.disabled = true;
        showStatus("正在测试连接…");
        try {
          const result = (await helperRpc(
            "pinkie.companion.test",
            { mode: originMode, settings },
            135_000,
          )) as { latencyMs?: number };
          if (isLive()) {
            const latency = Math.max(0.1, (Number(result?.latencyMs) || 0) / 1000).toFixed(1);
            showStatus(
              JSON.stringify(readValues()) === snapshot
                ? `连接正常 · ${latency} 秒`
                : "参数已修改，请用当前设置重新测试。",
            );
          }
        } catch (error: unknown) {
          if (isLive()) {
            showStatus(
              formatZhCompanionError(error, "未连接成功，可以换模型或调整参数后再试。", warnLog),
              true,
            );
          }
        } finally {
          if (isLive()) {
            testBtn.disabled = catalog.length === 0;
            saveBtn.disabled = catalog.length === 0;
          }
        }
      })();
    });

    try {
      const result = (await helperRpc("pinkie.companion.status", {
        mode: originMode,
      })) as SettingsStatusResponse;
      if (isLive()) {
        if (!Array.isArray(result?.models)) {
          throw new Error("设置服务需要更新，重开 App 后再试。");
        }
        renderSettings(result);
        modelSelect.focus();
      }
    } catch (error: unknown) {
      if (isLive()) {
        showStatus(
          formatZhCompanionError(error, "暂时读不到设置，请稍后重新打开。", warnLog),
          true,
        );
      }
    }
  };

  /* ── 菜单 ─────────────────────────────────────────────────────────────── */
  const setPref = <K extends keyof CompanionPrefs>(key: K, value: CompanionPrefs[K]): void => {
    prefs[key] = value;
    savePrefs();
    if (key === "ambient") {
      ambient.sync();
    } else if (key === "quotes") {
      quotes.reschedule();
      if (prefs.quotes) {
        quotes.showSoon();
      } else if (bubble?.classList.contains("is-quote")) {
        hideBubble();
      }
    } else if (key === "narrate" && !prefs.narrate) {
      if (caption?.classList.contains("is-shown")) {
        caption.classList.remove("is-shown");
      }
    }
  };

  const toggleMenu = (focusFirst = false): void => {
    if (!menu || !figure) {
      return;
    }
    if (menu.classList.contains("is-shown")) {
      hideMenu();
      return;
    }
    hideBubble();
    menu.textContent = "";
    const addItem = (key: CompanionIconKey, label: string, fn: () => void, hint = ""): void => {
      const b = createEl("button", `pinkie-buddy__item ico--${key}`);
      b.type = "button";
      b.setAttribute("role", "menuitem");
      const ico = createEl("span", "pinkie-buddy__ico");
      ico.innerHTML = COMPANION_ICONS[key];
      b.append(ico, createEl("span", "pinkie-buddy__label", label));
      if (hint) {
        b.append(createEl("span", "pinkie-buddy__hint", hint));
      }
      b.addEventListener("click", (event) => {
        event.stopPropagation();
        hideMenu();
        fn();
      });
      menu!.append(b);
    };

    const m = currentMode();
    if (m !== "unrestricted") {
      addItem("clarify", "帮我说清楚", () => {
        void clarifyFlow();
      });
    }
    addItem("explain", "这是啥意思", explainFlow, "选中词也行");
    addItem("summary", "一句话总结", () => {
      void summaryFlow();
    });
    if (m === "unrestricted") {
      addItem("clarify", "帮我把问题问清楚", () => {
        void legacyClarifyFlow();
      });
    }
    addItem(
      "focus",
      focus ? "结束专注" : `专注 ${focusMinutes} 分钟`,
      focus ? () => stopFocus() : startFocus,
    );
    menu.append(createEl("div", "pinkie-buddy__sep"));
    addItem("ambient", prefs.ambient ? "关掉氛围" : "打开氛围", () => {
      setPref("ambient", !prefs.ambient);
    });
    addItem("quote", prefs.quotes ? "不说随机一句" : "随机说一句", () => {
      setPref("quotes", !prefs.quotes);
    });
    addItem("narrate", prefs.narrate ? "不播报进度" : "播报干活进度", () => {
      setPref("narrate", !prefs.narrate);
    });
    addItem(
      "settings",
      "模型与参数",
      () => {
        void openSettings();
      },
      "也可右键",
    );
    if (options.power) {
      const powerRef = options.power;
      addItem(
        "power",
        "进阶调节",
        () => {
          powerRef.open();
        },
        "特效 · 记录 · 渲染",
      );
    }

    if (menu.hasAttribute("popover") && typeof menu.showPopover === "function") {
      try {
        menu.showPopover();
      } catch {
        if (menu.parentElement !== doc.body) {
          doc.body.append(menu);
        }
      }
    } else if (menu.parentElement !== doc.body) {
      doc.body.append(menu);
    }
    menu.inert = false;
    figure.setAttribute("aria-expanded", "true");
    menu.classList.add("is-shown");
    positionMenu();
    if (focusFirst) {
      menu.querySelector("button")?.focus();
    }
  };

  /* ── 构建 DOM ─────────────────────────────────────────────────────────── */
  const build = (): void => {
    buddy = createEl("div", "pinkie-buddy");
    buddy.dataset.state = state;

    figure = createEl("button", "pinkie-buddy__figure");
    figure.type = "button";
    figure.setAttribute("aria-label", "碧琪小伙伴，点我打开小菜单");
    figure.setAttribute("aria-haspopup", "menu");
    figure.setAttribute("aria-expanded", "false");
    figure.setAttribute("aria-controls", "pinkie-buddy-menu");
    figure.title = "左键打开小菜单，右键设置模型与参数";

    imgA = createEl("img", "pinkie-buddy__img is-front");
    imgB = createEl("img", "pinkie-buddy__img");
    imgA.alt = "";
    imgB.alt = "";
    imgA.src = companionArtPath(currentMode(), state);
    frontImg = imgA;
    figure.append(imgA, imgB);

    caption = createEl("div", "pinkie-buddy__caption");
    bubble = createEl("div", "pinkie-buddy__bubble");
    bubble.setAttribute("role", "status");
    bubble.inert = true;

    menu = createEl("div", "pinkie-buddy__menu");
    menu.setAttribute("role", "menu");
    menu.id = "pinkie-buddy-menu";
    menu.inert = true;
    if (typeof menu.showPopover === "function") {
      menu.setAttribute("popover", "manual");
    }

    buddy.append(figure, caption, bubble, menu);

    figure.addEventListener("click", (event) => {
      event.stopPropagation();
      nudge("is-boop");
      toggleMenu(event.detail === 0);
    });
    figure.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void openSettings();
    });
    figure.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        if (!menu?.classList.contains("is-shown")) {
          toggleMenu();
        }
        const items = menu?.querySelectorAll<HTMLButtonElement>("button") ?? [];
        const target = items[event.key === "ArrowUp" ? items.length - 1 : 0];
        target?.focus();
        return;
      }
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        event.preventDefault();
        event.stopPropagation();
        void openSettings();
      }
    });

    bubble.addEventListener("keydown", (event) => {
      if (
        event.key !== "Enter" ||
        event.isComposing ||
        !bubble?.classList.contains("is-card") ||
        !clarifyPrimary
      ) {
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest(
          ".pinkie-clarify__ghost, .pinkie-clarify__fix, .pinkie-buddy__close, .pinkie-clarify__starter",
        )
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      clarifyPrimary();
    });
    bubble.addEventListener("mouseenter", () => {
      clearTrackedTimeout(bubbleTimer);
      bubbleTimer = null;
    });
    bubble.addEventListener("mouseleave", () => {
      if (!bubble?.dataset.sticky) {
        scheduleHide(4000);
      }
    });

    if (typeof ResizeObserver === "function") {
      menuResizeObserver = new ResizeObserver(queueMenuPosition);
      menuResizeObserver.observe(figure);
      menuResizeObserver.observe(menu);
      bubbleResizeObserver = new ResizeObserver(liftHomeSoon);
      bubbleResizeObserver.observe(bubble);
    }
  };

  /* ── 挂载、视线与状态循环 ────────────────────────────────────────────── */
  const isChatRunning = (): boolean => Boolean(doc.querySelector(".chat-send-btn--stop"));

  const lookUpAtThread = (): void => {
    if (!rig) {
      return;
    }
    const r = doc.querySelector(".chat-thread")?.getBoundingClientRect();
    if (!r) {
      return;
    }
    lookUpUntil = nowFn() + 1500;
    rig.attend(r.left + r.width * 0.45, r.bottom - 260, 1500);
    rig.impulse("pulse");
  };

  const gaze = (run: boolean, typing: boolean, ta: HTMLTextAreaElement | null): void => {
    if (!rig) {
      return;
    }
    if (nowFn() < lookUpUntil) {
      return;
    }
    if (run) {
      const bubbles = doc.querySelectorAll(".chat-thread .chat-group.assistant .chat-bubble");
      const r = bubbles[bubbles.length - 1]?.getBoundingClientRect();
      if (r && r.bottom > 0 && r.top < win.innerHeight) {
        rig.attend(
          r.left + Math.min(r.width * 0.4, 420),
          Math.min(r.bottom, win.innerHeight - 160) - 30,
        );
        return;
      }
    }
    if (typing && ta) {
      const r = ta.getBoundingClientRect();
      rig.attend(r.left + r.width * 0.3, r.top + r.height / 2);
      return;
    }
    rig.attend(null);
  };

  const onSend = (): void => {
    const ta = composer();
    if (isChatRunning() || !ta?.value.trim()) {
      return;
    }
    const btn = doc.querySelector(".agent-chat__input .chat-send-btn:not(.chat-send-btn--stop)");
    const box = doc.querySelector(".agent-chat__input");
    if (btn) {
      burstFrom(btn, "send");
    }
    lookUpAtThread();
    if (box) {
      box.classList.remove("is-sent");
      void (box as HTMLElement).offsetWidth;
      box.classList.add("is-sent");
      trackTimeout(() => {
        box.classList.remove("is-sent");
      }, 700);
    }
  };

  const mount = (): void => {
    if (destroyed) {
      return;
    }
    if (rawMode() === "metre") {
      if (buddy?.isConnected || menu?.isConnected) {
        requestVersion += 1;
        hideBubble();
        hideMenu();
        if (settingsDialog?.open) {
          settingsDialog.close();
        }
        if (buddy && menu) {
          buddy.append(menu);
        }
        buddy?.remove();
        focusTrack?.remove();
        if (rig) {
          const old = rig;
          rig = null;
          old.destroy();
        }
        buddy?.classList.remove("is-rig");
        rigTried = false;
      }
      return;
    }
    if (suspended) {
      return;
    }
    const shell = doc.querySelector<HTMLElement>(".agent-chat__composer-shell");
    if (!shell) {
      return;
    }
    if (!buddy) {
      build();
    }
    if (buddy && buddy.parentElement !== shell) {
      if (win.getComputedStyle(shell).position === "static") {
        shell.style.position = "relative";
      }
      shell.append(buddy);
      if (!focusTrack) {
        focusTrack = createEl("span", "pinkie-focus-track");
        focusTrack.setAttribute("aria-hidden", "true");
      }
      shell.append(focusTrack);
    }
    preload();
    ensureRig();

    const queueEl = doc.querySelector(".chat-queue");
    const qr = queueEl?.getBoundingClientRect();
    root.toggleAttribute("data-pinkie-queue", Boolean(qr?.height));

    const m = currentMode();
    if (buddy && buddy.dataset.mode !== m) {
      if (settingsDialog?.open) {
        settingsDialog.close();
      }
      buddy.dataset.mode = m;
      requestVersion += 1;
      hideBubble();
      hideMenu();
      showImage(state, true);
    }
  };

  const loop = (): void => {
    mount();
    if (!buddy?.isConnected) {
      return;
    }
    const now = nowFn();
    const run = isChatRunning();
    root.toggleAttribute(
      "data-pinkie-running",
      run || (preview && previewUntil > now && previewState === "working"),
    );
    if (wasRunning && !run) {
      happyUntil = now + 2200;
      lastNarrated = "";
      if (caption?.classList.contains("is-shown")) {
        caption.classList.remove("is-shown");
      }
      trackTimeout(() => {
        burstFrom(figure, "done");
      }, 120);
    }
    wasRunning = run;
    const ta = composer();
    const typing = Boolean(ta && doc.activeElement === ta && ta.value.trim());
    const m = currentMode();
    const helping = Array.from(helperRequests).some((job) => job.mode === m);
    if (run || typing || helping) {
      lastActivity = now;
    }
    let next: CompanionState = "rest";
    if (run || helping) {
      next = "working";
    } else if (now < happyUntil) {
      next = "happy";
    } else if (typing) {
      next = "typing";
    } else if (now - lastActivity > sleepyAfterMs && !focus) {
      next = "sleepy";
    }
    if (preview && previewUntil > now && previewState) {
      next = previewState;
    }
    setState(next);
    gaze(run, typing, ta);
    if (run) {
      narrate();
    } else if (!focus) {
      if (caption?.classList.contains("is-shown")) {
        caption.classList.remove("is-shown");
      }
    }
    tickFocus();
    quotes.tick(now);
  };

  const beat = (): void => {
    if (destroyed || suspended) {
      return;
    }
    try {
      loop();
      ambient.sync();
    } catch (error: unknown) {
      errorLog("[pinkie-buddy]", error);
    }
  };

  const bindGlobalListeners = (): void => {
    addListener(doc, "click", (event) => {
      const target = event.target instanceof Node ? event.target : null;
      if (buddy && menu && target && !buddy.contains(target) && !menu.contains(target)) {
        hideMenu();
      }
    });

    addListener(doc, "keydown", (rawEvent) => {
      const event = rawEvent as KeyboardEvent;
      const menuShown = Boolean(menu?.classList.contains("is-shown"));
      const bubbleShown = Boolean(bubble?.classList.contains("is-shown"));
      const target = event.target instanceof Node ? event.target : null;
      const ownsFocus = target && (buddy?.contains(target) || menu?.contains(target));
      if (event.key === "Escape" && (menuShown || bubbleShown)) {
        if (bubble?.classList.contains("is-card")) {
          requestVersion += 1;
          setState("rest");
        }
        hideMenu();
        hideBubble();
        if (ownsFocus) {
          event.preventDefault();
          if (figure?.isConnected) {
            figure.focus();
          }
        }
        return;
      }
      if (!menuShown || !buddy || !menu || (target && !ownsFocus)) {
        return;
      }
      if (event.key === "Tab") {
        hideMenu();
        figure?.focus();
        return;
      }
      const items = Array.from(menu.querySelectorAll<HTMLButtonElement>("button"));
      if (items.length === 0) {
        return;
      }
      let index = items.indexOf(doc.activeElement as HTMLButtonElement);
      if (event.key === "ArrowDown") {
        index = (index + 1) % items.length;
      } else if (event.key === "ArrowUp") {
        index = (index + items.length - 1) % items.length;
      } else if (event.key === "Home") {
        index = 0;
      } else if (event.key === "End") {
        index = items.length - 1;
      } else {
        return;
      }
      event.preventDefault();
      items[index]?.focus();
    });

    addListener(win, "resize", queueMenuPosition, { passive: true });
    addListener(win, "resize", liftHomeSoon, { passive: true });
    addListener(doc, "scroll", queueMenuPosition, { capture: true, passive: true });
    if (win.visualViewport) {
      addListener(win.visualViewport, "resize", queueMenuPosition, { passive: true });
      addListener(win.visualViewport, "scroll", queueMenuPosition, { passive: true });
    }

    addListener(
      doc,
      "click",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest(".agent-chat__input .chat-send-btn:not(.chat-send-btn--stop)")) {
          onSend();
        }
      },
      true,
    );

    addListener(
      doc,
      "keydown",
      (rawEvent) => {
        const event = rawEvent as KeyboardEvent;
        if (
          event.key !== "Enter" ||
          event.shiftKey ||
          event.altKey ||
          isImeComposingKeyEvent(event)
        ) {
          return;
        }
        const target = event.target instanceof Element ? event.target : null;
        const ta = target?.closest<HTMLTextAreaElement>(".agent-chat__composer-combobox textarea");
        if (ta && ta.value.trim()) {
          onSend();
        }
      },
      true,
    );

    addListener(
      doc,
      "input",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (rig && target?.closest(".agent-chat__composer-combobox textarea")) {
          rig.impulse("key");
        }
      },
      true,
    );

    addListener(
      doc,
      "pointermove",
      (rawEvent) => {
        const event = rawEvent as PointerEvent;
        if (!rig || event.pointerType === "touch") {
          return;
        }
        lookAt = [event.clientX, event.clientY];
        if (lookPending) {
          return;
        }
        lookPending = true;
        lookRaf = win.requestAnimationFrame(() => {
          lookPending = false;
          lookRaf = 0;
          if (!destroyed && state !== "sleepy" && lookAt) {
            rig?.look(lookAt[0], lookAt[1]);
          }
        });
      },
      { passive: true },
    );

    addListener(root, "pointerleave", () => {
      lookAt = null;
      rig?.look(null);
    });

    const bumpActivity = () => {
      lastActivity = nowFn();
    };
    addListener(win, "keydown", bumpActivity, { passive: true });
    addListener(win, "pointerdown", bumpActivity, { passive: true });
    addListener(win, "wheel", bumpActivity, { passive: true });

    addListener(
      doc,
      "wheel",
      (rawEvent) => {
        const event = rawEvent as WheelEvent;
        const target = event.target instanceof Element ? event.target : null;
        if (!rig || !target?.closest(".chat-thread")) {
          return;
        }
        scrollSum += event.deltaY;
        if (scrollPending) {
          return;
        }
        scrollPending = true;
        scrollRaf = win.requestAnimationFrame(() => {
          scrollPending = false;
          scrollRaf = 0;
          if (!destroyed) {
            rig?.impulse("scroll", scrollSum);
          }
          scrollSum = 0;
        });
      },
      { passive: true, capture: true },
    );

    addListener(win, "laolao:mode-transition-start", () => {
      ambientTransitionPending = true;
      clearTrackedTimeout(ambientTransitionTimer);
      ambientTransitionTimer = null;
      rig?.pause(true);
      clearTrackedTimeout(rigResumeTimer);
      rigResumeTimer = trackTimeout(() => {
        rigResumeTimer = null;
        ambientTransitionPending = false;
        rig?.pause(false);
        ambient.sync();
      }, 15_000);
      ambient.hide();
    });

    addListener(win, "laolao:mode-transition-finished", () => {
      clearTrackedTimeout(rigResumeTimer);
      rigResumeTimer = null;
      rig?.pause(false);
      clearTrackedTimeout(ambientTransitionTimer);
      ambientTransitionTimer = trackTimeout(() => {
        ambientTransitionTimer = null;
        ambientTransitionPending = false;
        ambient.sync();
      }, 300);
    });

    addListener(doc, "visibilitychange", () => {
      ambient.sync();
    });
    addListener(win, "pinkie:rest-change", () => {
      ambient.sync();
    });
    addListener(win, "pinkie:lite-change", () => {
      if (isLite()) {
        dropRig();
      } else if (!suspended) {
        ensureRig();
      }
      ambient.sync();
    });
    addListener(win, "laolao:modechange", () => {
      mount();
      ambient.sync();
    });
    addListener(win, "pinkie:tuning-change", (rawEvent) => {
      const detail = (rawEvent as CustomEvent<{ keys?: string[] }>).detail;
      const keys = Array.isArray(detail?.keys) ? detail.keys : [];
      // 小碧琪的画布只在建的时候量清晰度：改了就重建，不等下一次缩放窗口。
      if (rig && keys.includes("render.pixelRatio")) {
        dropRig();
        ensureRig();
      }
      ambient.onTuningChange(keys);
    });
    // 减少动效拨一下当场生效：动着的小碧琪和氛围画布立刻停，拨回来立刻接着动。
    addListener(win, "pinkie:motion-change", () => {
      if (isReducedMotion()) {
        dropRig();
      } else if (!suspended) {
        ensureRig();
      }
      ambient.sync();
    });

    if (preview) {
      addListener(win, "pinkie:preview-state", (rawEvent) => {
        const detail = (rawEvent as CustomEvent<unknown>).detail;
        if (typeof detail !== "string" || !COMPANION_STATES.includes(detail as CompanionState)) {
          return;
        }
        mount();
        previewState = detail as CompanionState;
        previewUntil = nowFn() + 10_000;
        setState(previewState);
        if (previewState === "happy") {
          burstFrom(figure, "done");
        }
      });
    }
  };

  /* ── 生命周期：start / suspend / resume / destroy ────────────────────── */
  const start = (): void => {
    if (started || destroyed) {
      return;
    }
    started = true;
    bindGlobalListeners();
    if (!suspended) {
      loopTimer = win.setInterval(beat, loopIntervalMs);
      beat();
    }
  };

  const suspend = (): void => {
    if (destroyed) {
      return;
    }
    suspended = true;
    if (loopTimer !== null) {
      win.clearInterval(loopTimer);
      loopTimer = null;
    }
    ambient.sync();
    if (rig) {
      const old = rig;
      rig = null;
      old.destroy();
    }
    buddy?.classList.remove("is-rig");
    rigTried = false;
  };

  const resume = (): void => {
    if (destroyed) {
      return;
    }
    suspended = false;
    if (started && loopTimer === null) {
      loopTimer = win.setInterval(beat, loopIntervalMs);
    }
    beat();
  };

  const destroy = (): void => {
    if (destroyed) {
      return;
    }
    destroyed = true;
    if (loopTimer !== null) {
      win.clearInterval(loopTimer);
      loopTimer = null;
    }
    for (const timer of activeTimers) {
      win.clearTimeout(timer);
    }
    activeTimers.clear();
    bubbleTimer = null;
    liftTimer = null;
    rigResumeTimer = null;
    ambientTransitionTimer = null;

    if (menuPositionFrame) {
      win.cancelAnimationFrame(menuPositionFrame);
      menuPositionFrame = 0;
    }
    if (liftRaf) {
      win.cancelAnimationFrame(liftRaf);
      liftRaf = 0;
    }
    if (scrollRaf) {
      win.cancelAnimationFrame(scrollRaf);
      scrollRaf = 0;
    }
    if (lookRaf) {
      win.cancelAnimationFrame(lookRaf);
      lookRaf = 0;
    }

    while (disposers.length > 0) {
      disposers.pop()?.();
    }

    menuResizeObserver?.disconnect();
    menuResizeObserver = null;
    bubbleResizeObserver?.disconnect();
    bubbleResizeObserver = null;

    if (rig) {
      const old = rig;
      rig = null;
      old.destroy();
    }
    ownedRigCache?.destroy();
    ownedRigCache = null;

    fx.destroy();
    ambient.destroy();

    if (settingsDialog?.open) {
      settingsDialog.close();
    }
    settingsDialog?.remove();
    settingsDialog = null;

    if (focus) {
      focus = null;
      root.removeAttribute("data-pinkie-focus");
      root.style.removeProperty("--pinkie-focus-progress");
    }
    root.removeAttribute("data-pinkie-running");
    root.removeAttribute("data-pinkie-queue");
    root.style.removeProperty("--laolao-home-lift");

    menu?.remove();
    focusTrack?.remove();
    buddy?.remove();
    buddy = null;
    figure = null;
    imgA = null;
    imgB = null;
    frontImg = null;
    bubble = null;
    menu = null;
    caption = null;
    focusTrack = null;
    clarifyPrimary = null;
  };

  const createAskSelectionAction = (): CompanionSelectionActionDescriptor => ({
    id: "ask",
    order: 2,
    when: ({ text, library, desk }) =>
      !destroyed &&
      rawMode() !== "metre" &&
      !desk &&
      (library ? text.length <= 20_000 : text.length <= 60),
    create: () => {
      const askChip = createEl("button", "pinkie-buddy-ask");
      const ico = createEl("span", "pinkie-buddy__ico");
      ico.innerHTML = COMPANION_ICONS.explain;
      askChip.append(ico, createEl("span", "", "问碧琪"));
      return askChip;
    },
    run: (selected) => {
      if (destroyed) {
        return;
      }
      if (selected.library && options.askLibrarySelection) {
        void options.askLibrarySelection(selected).catch((error: unknown) => {
          say(formatZhCompanionError(error, "碧琪这次没连上，请稍后再试", warnLog));
        });
        return;
      }
      void explain(selected.text);
    },
  });

  return {
    start,
    mount,
    beat,
    suspend,
    resume,
    destroy,
    getState: () => state,
    setState,
    getMode: currentMode,
    getPrefs: () => ({ ...prefs }),
    setPref,
    getFocusState: () => (focus ? { ...focus } : null),
    getRig: () => rig,
    isSuspended: () => suspended,
    say,
    sayHtml,
    hideBubble,
    toggleMenu,
    hideMenu,
    openSettings,
    explain,
    explainFlow,
    summaryFlow,
    clarifyFlow,
    legacyClarifyFlow,
    startFocus,
    stopFocus,
    narrate,
    burst: (kind) => burstFrom(figure, kind),
    onSend,
    liftHome,
    ambient: {
      sync: ambient.sync,
      stop: ambient.stop,
      isRunning: ambient.isRunning,
    },
    quotes,
    createAskSelectionAction,
  };
}

export { COMPANION_MODES };
