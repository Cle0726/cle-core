/**
 * Splash title letter-split and mode-handoff restore, ported from the
 * laolao-handoff-bootstrap splash pre-processor. Pure functions only: the
 * caller decides when (and whether) to invoke them, so importing this
 * module has no effect on its own.
 */

export interface SplitSplashTitleDeps {
  document: Document;
  matchMedia?: (query: string) => MediaQueryList;
}

/**
 * Splits the splash title into per-letter spans so the title's CSS
 * animation can stagger them. No-ops if the title is already split, the
 * title is empty, or the user prefers reduced motion.
 */
export function splitSplashTitleIntoLetters(deps: SplitSplashTitleDeps): void {
  const { document, matchMedia } = deps;
  const title = document
    .getElementById("laolao-splash")
    ?.querySelector<HTMLElement>(".laolao-splash__title");
  if (!title || title.children.length) {
    return;
  }
  if (matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    return;
  }

  const text = title.textContent?.trim();
  if (!text) {
    return;
  }

  title.setAttribute("aria-label", text);
  title.textContent = "";
  [...text].forEach((char, index) => {
    const letter = document.createElement("span");
    letter.setAttribute("aria-hidden", "true");
    letter.style.setProperty("--i", String(index));
    letter.textContent = char;
    title.append(letter);
  });
}

export type SplashHandoffMode =
  | "chat"
  | "project"
  | "thinking"
  | "learning"
  | "unrestricted"
  | "metre";

export interface SplashHandoffPayload {
  mode: SplashHandoffMode;
  progress?: number;
}

interface SplashHandoffDetails {
  label: string;
  waiting: string;
  plain?: boolean;
}

const HANDOFF_DETAILS: Record<SplashHandoffMode, SplashHandoffDetails> = {
  chat: { label: "唠嗑模式", waiting: "新聊天正在铺开彩带…" },
  project: { label: "项目模式", waiting: "项目档案正在摊开…" },
  thinking: { label: "想法模式", waiting: "灵感房间正在亮灯…" },
  learning: { label: "学习模式", waiting: "学习小屋正在亮灯…" },
  unrestricted: { label: "无限制模式", waiting: "彩虹力量正在接管房间…" },
  metre: { label: "Metre", waiting: "正在打开…", plain: true },
};

const HANDOFF_MODES = Object.keys(HANDOFF_DETAILS) as SplashHandoffMode[];
const HANDOFF_SESSION_KEY = "laolao:mode-handoff";

function isHandoffMode(value: unknown): value is SplashHandoffMode {
  return typeof value === "string" && HANDOFF_MODES.includes(value as SplashHandoffMode);
}

function readHandoffPayload(sessionStorage: Pick<Storage, "getItem">): SplashHandoffPayload | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(sessionStorage.getItem(HANDOFF_SESSION_KEY) ?? "null");
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") {
    return null;
  }
  const { mode } = parsed as { mode?: unknown };
  if (!isHandoffMode(mode)) {
    return null;
  }
  return parsed as SplashHandoffPayload;
}

export type AssetResolver = (path: string) => string;

export interface ProgressMotion {
  progress(
    fill: HTMLElement,
    percentage: HTMLElement,
    progressbar: Element | null,
    value: number,
  ): void;
}

export interface ApplySplashModeHandoffDeps {
  document: Document;
  sessionStorage: Pick<Storage, "getItem">;
  motion: ProgressMotion;
  resolveAsset?: AssetResolver;
}

/**
 * Restores a carried mode-switch progress bar on the splash screen from a
 * session-storage handoff payload, so a mode switch keeps its progress
 * across the document reload instead of restarting from zero.
 */
export function applySplashModeHandoff(deps: ApplySplashModeHandoffDeps): void {
  const { document, sessionStorage, motion, resolveAsset } = deps;
  const handoff = readHandoffPayload(sessionStorage);
  if (!handoff) {
    return;
  }

  const splash = document.getElementById("laolao-splash");
  const fill = document.getElementById("laolao-splash-fill");
  const message = document.getElementById("laolao-splash-message");
  const percentage = document.getElementById("laolao-splash-percentage");
  if (!splash || !fill || !message || !percentage) {
    return;
  }

  const progressbar = splash.querySelector('[role="progressbar"]');
  const details = HANDOFF_DETAILS[handoff.mode];
  const carriedProgress = Math.max(68, Math.min(96, Number(handoff.progress) || 68));

  splash.dataset.handoffBootstrapped = "1";
  splash.classList.add("is-mode-progress", `is-mode-progress--${handoff.mode}`);
  // Metre has no transition scene (batch 0); the splash keeps its own background.
  if (!details.plain) {
    const resolve = resolveAsset ?? ((path: string) => path);
    splash.style.setProperty(
      "--laolao-mode-progress-image",
      `url("${resolve(`/laolao-mode-transition-${handoff.mode}.png`)}")`,
    );
  }

  const eyebrow = splash.querySelector(".laolao-splash__eyebrow");
  const title = splash.querySelector(".laolao-splash__title");
  if (eyebrow) {
    eyebrow.textContent = details.plain ? "切换模式" : "碧琪的模式切换";
  }
  if (title) {
    title.removeAttribute("aria-label");
    title.textContent = details.label;
  }

  fill.style.transition = "none";
  motion.progress(fill, percentage, progressbar, carriedProgress);
  message.textContent = details.waiting;
}
