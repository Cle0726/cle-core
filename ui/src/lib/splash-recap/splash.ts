/**
 * Entry splash controller, ported from the laolao-splash installer script.
 * The original mounted itself as a bootstrap script and reached for the DOM,
 * storage, and a handful of ambient animation helpers directly. Here the same
 * behaviour is split into pure, independently testable helpers plus a single
 * `createSplashController`, which performs its DOM/timer wiring only when a
 * host explicitly calls it — importing this module has no effect on its own.
 * Readiness is still driven by polling (`tick`, a `now()`-stamped elapsed
 * check) rather than a DOM mutation watcher, matching the source behaviour.
 * `dispose()` cancels any pending frame/timer work early.
 */

import { disposeSplashProgressOwnership } from "./splash-progress-ownership.ts";

export type SplashMode = "chat" | "project" | "thinking" | "learning" | "unrestricted" | "metre";

export const SPLASH_MODE_IDS: readonly SplashMode[] = [
  "chat",
  "project",
  "thinking",
  "learning",
  "unrestricted",
  "metre",
];

export interface SplashModeDetails {
  label: string;
  waiting: string;
  ready: string;
  plain?: boolean;
}

export const SPLASH_MODE_DETAILS: Record<SplashMode, SplashModeDetails> = {
  chat: { label: "唠嗑模式", waiting: "新聊天正在铺开彩带…", ready: "唠嗑小屋准备好啦！" },
  project: { label: "项目模式", waiting: "项目档案正在摊开…", ready: "项目工作台准备好啦！" },
  thinking: { label: "想法模式", waiting: "灵感房间正在亮灯…", ready: "想法小屋准备好啦！" },
  learning: { label: "学习模式", waiting: "学习小屋正在亮灯…", ready: "学习小屋准备好啦！" },
  unrestricted: {
    label: "无限制模式",
    waiting: "彩虹力量正在接管房间…",
    ready: "彩虹力量准备好啦！",
  },
  metre: { label: "Metre", waiting: "正在打开…", ready: "Metre", plain: true },
};

export function isSplashMode(value: unknown): value is SplashMode {
  return typeof value === "string" && (SPLASH_MODE_IDS as readonly string[]).includes(value);
}

export interface SplashModeHandoff {
  mode: SplashMode;
  progress?: number;
}

/** Safely decodes a carried mode-switch handoff payload, or null if absent/invalid. */
export function parseSplashModeHandoff(raw: string | null): SplashModeHandoff | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw ?? "null");
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") {
    return null;
  }
  const { mode } = parsed as { mode?: unknown };
  if (!isSplashMode(mode)) {
    return null;
  }
  return parsed as SplashModeHandoff;
}

/** The mode implied by a routed session id (`agent:<mode>:...`), or null when the session doesn't route one. */
export function resolveSessionRoutedMode(session: string): SplashMode | null {
  if (session.startsWith("agent:main:")) {
    return "chat";
  }
  const found = SPLASH_MODE_IDS.find((id) => session.startsWith(`agent:${id}:`));
  return found ?? null;
}

export interface ResolveSplashModeOptions {
  switching: boolean;
  handoffMode?: SplashMode;
  routedMode: SplashMode | null;
  storedMode: string | null;
}

/** Picks the active splash mode: a carried handoff mode wins while switching, else the routed session, else the last stored mode, else "chat". */
export function resolveSplashMode(options: ResolveSplashModeOptions): SplashMode {
  const { switching, handoffMode, routedMode, storedMode } = options;
  const selected = switching && handoffMode ? handoffMode : (routedMode ?? storedMode);
  return isSplashMode(selected) ? selected : "chat";
}

/** The starting progress percentage: resumes near where a mode switch left off, or a small seed value on a cold entry. */
export function computeInitialProgress(
  switching: boolean,
  handoffProgress: number | undefined,
): number {
  if (!switching) {
    return 8;
  }
  return Math.max(68, Math.min(96, Number(handoffProgress) || 68));
}

/** The minimum time the splash must stay up, so it never flashes away instantly on a fast connection. */
export function computeMinimumDurationMs(reducedMotion: boolean, switching: boolean): number {
  if (reducedMotion) {
    return 400;
  }
  return switching ? 700 : 2600;
}

/** The simulated progress percentage for an elapsed duration, capped just short of 100 until actual readiness lands it the rest of the way. */
export function computeProgressValue(
  elapsedMs: number,
  initial: number,
  switching: boolean,
): number {
  const cap = switching ? 96 : 94;
  const divisor = switching ? 92 : 28;
  return Math.min(cap, initial + elapsedMs / divisor);
}

export const SPLASH_PLAIN_PHRASES: readonly string[] = [
  "正在打开…",
  "正在连接…",
  "正在读取会话…",
  "正在准备界面…",
];

export const SPLASH_PARTY_PHRASES: readonly string[] = [
  "稍等，碧琪在给气球打气…",
  "卷胡子扶正中，千万别让它跑掉！",
  "纸屑正在排队进场，乖一点点！",
  "派对大炮预热中，别眨眼！",
  "最后检查：惊喜有没有藏好？",
];

export interface PhraseForElapsedOptions {
  elapsedMs: number;
  switching: boolean;
  plain: boolean;
  waitingPhrase: string;
}

/** The status line text to show for an elapsed duration: a stall notice past 8s, the handoff's waiting text while switching, else a rotating phrase. */
export function phraseForElapsed(options: PhraseForElapsedOptions): string {
  const { elapsedMs, switching, plain, waitingPhrase } = options;
  if (elapsedMs > 8000) {
    return plain ? "连接比平时慢，还在等…" : "连接比平时慢，碧琪还在等…";
  }
  if (switching) {
    return waitingPhrase;
  }
  const phrases = plain ? SPLASH_PLAIN_PHRASES : SPLASH_PARTY_PHRASES;
  return phrases[Math.min(phrases.length - 1, Math.floor(elapsedMs / 560))];
}

/** Whether the mounted app shell is present (current or legacy selector). */
export function isAppShellMounted(document: Document): boolean {
  return Boolean(document.querySelector("openclaw-app-shell, openclaw-app .shell"));
}

export interface IsChatSurfaceActiveOptions {
  switching: boolean;
  pathname: string;
  hasSessionParam: boolean;
  document: Document;
}

/** Whether the current navigation is landing on a chat surface rather than some other page. */
export function isChatSurfaceActive(options: IsChatSurfaceActiveOptions): boolean {
  const { switching, pathname, hasSessionParam, document } = options;
  return (
    switching ||
    /\/chat(?:\/|$)/.test(pathname) ||
    hasSessionParam ||
    Boolean(document.querySelector(".agent-chat__input"))
  );
}

export interface ResolveMountedReadyModeOptions {
  switching: boolean;
  mountedMode: string | null;
  fallbackMode: SplashMode;
}

/** The mode to check chat-readiness against: the shell's own mounted mode when not switching and valid, else the fallback computed up front. */
export function resolveMountedReadyMode(options: ResolveMountedReadyModeOptions): SplashMode {
  const { switching, mountedMode, fallbackMode } = options;
  return !switching && isSplashMode(mountedMode) ? mountedMode : fallbackMode;
}

/** A looser chat-surface readiness signal for when the composer selector hasn't matched yet but the page is clearly already usable. */
export function hasUsableChatFallbackContent(document: Document): boolean {
  return (
    Boolean(
      document.querySelector(
        ".sidebar-brand, .sidebar-recent-sessions, .dashboard-header, .agent-chat",
      ),
    ) && !document.querySelector(".login-gate, .chat-loading-skeleton")
  );
}

/** Readiness for a directly opened non-chat page: real content mounted and no login/loading gate. */
export function hasUsableNonChatContent(document: Document): boolean {
  return (
    Boolean(document.querySelector(".content > :not(:empty)")) &&
    !document.querySelector(".login-gate, .chat-loading-skeleton")
  );
}

/** Whether a real login form has mounted. */
export function isLoginGateMounted(document: Document): boolean {
  return Boolean(document.querySelector(".login-gate__form"));
}

/** Whether the mount-fallback error surface is visible. */
export function isMountFallbackVisible(document: Document): boolean {
  return Boolean(document.querySelector("#openclaw-mount-fallback:not([hidden])"));
}

export interface ComputeSplashReadyOptions {
  assetsReady: boolean;
  document: Document;
  switching: boolean;
  pathname: string;
  hasSessionParam: boolean;
  mountedMode: string | null;
  fallbackMode: SplashMode;
  chatReady: (mode: SplashMode) => boolean;
}

/** The combined readiness predicate: assets and shell first, then either chat-surface or generic-page readiness. */
export function computeSplashReady(options: ComputeSplashReadyOptions): boolean {
  const {
    assetsReady,
    document,
    switching,
    pathname,
    hasSessionParam,
    mountedMode,
    fallbackMode,
    chatReady,
  } = options;
  if (!assetsReady || !isAppShellMounted(document)) {
    return false;
  }
  if (isChatSurfaceActive({ switching, pathname, hasSessionParam, document })) {
    const readyMode = resolveMountedReadyMode({ switching, mountedMode, fallbackMode });
    if (chatReady(readyMode)) {
      return true;
    }
    return hasUsableChatFallbackContent(document);
  }
  return hasUsableNonChatContent(document);
}

// ---------------------------------------------------------------------------
// Controller: wires the above into live DOM/timer/storage access. Nothing
// runs until the host calls `createSplashController`; the returned
// `dispose()` cancels any pending frame or timer work early.
// ---------------------------------------------------------------------------

export interface SplashMotion {
  modeAssets(mode: SplashMode): Promise<unknown>;
  preload(path: string): Promise<unknown>;
  reduced(): boolean;
  stable(predicate: () => boolean, stableForMs: number): (now: number) => boolean;
  chatReady(mode: SplashMode): boolean;
  text(el: Element | null, text: string): void;
  progress(
    fill: HTMLElement,
    percentage: HTMLElement,
    progressbar: Element | null,
    value: number,
  ): void;
  finishProgress(
    fill: HTMLElement,
    percentage: HTMLElement,
    progressbar: Element | null,
  ): Promise<void>;
  enter(): void;
}

export interface SplashFxHandle {
  readonly active: boolean;
  readonly ready: Promise<unknown>;
  finish(): Promise<void>;
  abort(): void;
}

export interface SplashFxApi {
  play(options: { host: HTMLElement; onImpact: () => void }): SplashFxHandle | null | undefined;
}

export interface MetreBrand {
  mark(options: { title: string }): string;
}

export type SplashAssetResolver = (path: string) => string;

export interface SplashControllerWindow {
  location: {
    href: string;
    pathname: string;
    reload(): void;
  };
  history: {
    state: unknown;
    replaceState(data: unknown, unused: string, url?: string): void;
  };
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: AddEventListenerOptions | boolean,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: EventListenerOptions | boolean,
  ): void;
  dispatchEvent(event: Event): boolean;
  setTimeout(handler: () => void, timeoutMs?: number): number;
  clearTimeout(handle: number): void;
  requestAnimationFrame(callback: (time: number) => void): number;
  cancelAnimationFrame?(handle: number): void;
  requestIdleCallback?(callback: () => void, options?: { timeout?: number }): number;
}

export interface CreateSplashControllerOptions {
  document: Document;
  window: SplashControllerWindow;
  sessionStorage: Pick<Storage, "getItem" | "removeItem">;
  localStorage: Pick<Storage, "getItem">;
  motion: SplashMotion;
  splashFx?: SplashFxApi;
  metreBrand?: MetreBrand;
  resolveAsset?: SplashAssetResolver;
  now?: () => number;
}

export interface SplashController {
  dispose(): void;
}

/**
 * A docked companion is already inside a live App. Its parser-provided
 * overlay must be removed even if motion or storage has not initialized yet.
 * Keep the same markup and existing-owner guards as the full controller.
 */
export function takeDockedSplash(
  document: Document,
  win: SplashControllerWindow,
): SplashController | null {
  const splash = document.getElementById("laolao-splash");
  if (
    !splash ||
    splash.dataset.laolaoSplashController === "1" ||
    !document.getElementById("laolao-splash-fill") ||
    !document.getElementById("laolao-splash-message") ||
    !document.getElementById("laolao-splash-percentage") ||
    !win.location?.href
  ) {
    return null;
  }
  const url = new URL(win.location.href);
  if (url.searchParams.get("laolao-dock") !== "1") {
    return null;
  }
  splash.dataset.laolaoSplashController = "1";
  url.searchParams.delete("laolao-dock");
  win.history.replaceState(win.history.state, "", url.href);
  splash.remove();
  win.dispatchEvent(new CustomEvent("laolao:splash-cleared", { detail: { docked: true } }));
  return { dispose: () => undefined };
}

/**
 * Mounts the entry splash: resolves the active mode (session route, carried
 * handoff, or last stored mode), renders the metre variant when selected,
 * preloads its art, then polls (`requestAnimationFrame`) until the app is
 * ready or a fallback timeout elapses, before animating the splash away.
 * Returns null when the splash markup is missing or already controlled.
 */
export function createSplashController(
  options: CreateSplashControllerOptions,
): SplashController | null {
  const {
    document,
    window: win,
    sessionStorage,
    localStorage,
    motion,
    splashFx: splashFxApi,
    metreBrand,
    resolveAsset,
    now = () => performance.now(),
  } = options;

  const splash = document.getElementById("laolao-splash");
  const fill = document.getElementById("laolao-splash-fill");
  const message = document.getElementById("laolao-splash-message");
  const percentage = document.getElementById("laolao-splash-percentage");
  const progressbar = splash?.querySelector('[role="progressbar"]') ?? null;
  if (!splash || !fill || !message || !percentage) {
    return null;
  }

  // The installer mounts this controller once per document. A stale upgraded
  // document that still carries a second copy of the splash markup must
  // never create two timers or two recovery button rows.
  if (splash.dataset.laolaoSplashController === "1") {
    return null;
  }
  const docked = takeDockedSplash(document, win);
  if (docked) {
    return docked;
  }
  splash.dataset.laolaoSplashController = "1";

  const url = new URL(win.location.href);
  const switching =
    url.searchParams.get("laolao-switch") === "1" ||
    sessionStorage.getItem("laolao:skip-entry-splash") === "1";
  const handoff = parseSplashModeHandoff(sessionStorage.getItem("laolao:mode-handoff"));
  sessionStorage.removeItem("laolao:skip-entry-splash");
  sessionStorage.removeItem("laolao:mode-handoff");
  if (url.searchParams.has("laolao-switch")) {
    url.searchParams.delete("laolao-switch");
    win.history.replaceState(win.history.state, "", url.href);
  }

  const session = url.searchParams.get("session") ?? "";
  const routedMode = resolveSessionRoutedMode(session);
  const mode = resolveSplashMode({
    switching,
    handoffMode: handoff?.mode,
    routedMode,
    storedMode: localStorage.getItem("laolao:active-mode"),
  });
  const details = SPLASH_MODE_DETAILS[mode];

  const metre = mode === "metre";
  document.documentElement.toggleAttribute("data-laolao-splash-metre", metre);
  const clearMetreAttribute = () =>
    document.documentElement.removeAttribute("data-laolao-splash-metre");
  win.addEventListener("laolao:splash-cleared", clearMetreAttribute, { once: true });

  // Metre skips the party splash (balloons, motion, quips) for a pixel mark,
  // the "Metre" title, and a thin progress line (styled separately). The
  // pre-first-frame mode guess has already run by this point; this just
  // confirms it once the mode is computed exactly.
  if (metre) {
    splash.classList.add("is-metre");
    splash.setAttribute("aria-label", "Metre 正在启动");
    const mark = document.createElement("div");
    mark.className = "laolao-splash__metre-mark";
    mark.innerHTML = metreBrand?.mark({ title: "" }) ?? "";
    splash.querySelector(".laolao-splash__content")?.prepend(mark);
    const title = splash.querySelector(".laolao-splash__title");
    if (title) {
      title.textContent = "Metre";
    }
  }

  const resolve = resolveAsset ?? ((path: string) => path);
  const initial = computeInitialProgress(switching, handoff?.progress);
  if (switching) {
    splash.classList.add("is-mode-progress", `is-mode-progress--${mode}`);
    if (!details.plain) {
      splash.style.setProperty(
        "--laolao-mode-progress-image",
        `url("${resolve(`/laolao-mode-transition-${mode}.png`)}")`,
      );
    }
    if (!metre) {
      motion.text(
        splash.querySelector(".laolao-splash__eyebrow"),
        details.plain ? "切换模式" : "碧琪的模式切换",
      );
      motion.text(splash.querySelector(".laolao-splash__title"), details.label);
    }
  }

  // Decode both the scene and the destination wallpaper. Missing decorative
  // files settle too, so a failed image can never hold the user behind this
  // screen.
  let assetsReady = false;
  let completed = false;
  let disposed = false;
  // Both decorative loaders may fail synchronously or reject. Neither is
  // required for the static entry; wait for both to settle, as with a missing
  // image, without delaying the normal readiness/minimum-duration gate.
  void Promise.allSettled([
    Promise.resolve().then(() => motion.modeAssets(mode)),
    Promise.resolve().then(() =>
      metre
        ? true
        : motion.preload(
            resolve(switching ? `/laolao-mode-transition-${mode}.png` : "/laolao-splash.png"),
          ),
    ),
  ]).then(() => {
    if (!completed && !disposed) {
      assetsReady = true;
      splash.classList.add("is-art-ready");
    }
  });

  const started = now();
  const minimum = computeMinimumDurationMs(motion.reduced(), switching);

  let activeFx: SplashFxHandle | null = null;
  let fxEntered = false;
  const enterOnce = () => {
    if (!disposed && !fxEntered) {
      fxEntered = true;
      motion.enter();
    }
  };
  const abortFx = () => {
    const handle = activeFx;
    activeFx = null;
    handle?.abort();
  };
  const startFx = () => {
    if (completed || activeFx || switching || metre || motion.reduced()) {
      return;
    }
    let candidate: SplashFxHandle | null | undefined;
    try {
      candidate = splashFxApi?.play({ host: splash, onImpact: enterOnce });
    } catch {
      // An unavailable renderer must not interrupt the static first frame.
      return;
    }
    if (!candidate) {
      return;
    }
    activeFx = candidate;
    candidate.ready.catch(() => {
      if (activeFx === candidate) {
        abortFx();
      }
    });
  };

  const setProgress = (value: number, phrase: string) => {
    motion.progress(fill, percentage, progressbar, value);
    motion.text(message, phrase);
  };

  const ready = motion.stable(
    () =>
      computeSplashReady({
        assetsReady,
        document,
        switching,
        pathname: url.pathname,
        hasSessionParam: url.searchParams.has("session"),
        mountedMode: document.documentElement.getAttribute("data-laolao-mode"),
        fallbackMode: mode,
        chatReady: (readyMode) => motion.chatReady(readyMode),
      }),
    300,
  );
  const loginReady = motion.stable(() => isLoginGateMounted(document), 1800);

  let exitTimer: number | null = null;
  const clearSplash = () => {
    if (disposed) {
      return;
    }
    for (const video of splash.querySelectorAll("video")) {
      try {
        video.pause();
        video.removeAttribute("src");
        video.load();
      } catch {}
    }
    splash.style.removeProperty("--laolao-mode-progress-image");
    splash.remove();
    win.dispatchEvent(new CustomEvent("laolao:splash-cleared", { detail: { mode, switching } }));
  };
  const leave = async (success = true): Promise<void> => {
    if (completed) {
      return;
    }
    completed = true;
    if (success) {
      motion.text(message, switching ? details.ready : details.plain ? "马上就好" : "门要开啦！");
      if (activeFx?.active) {
        try {
          // Animated exit: fill progress and reveal; a renderer lost during
          // the exit falls through to the same static handoff as failed art.
          await activeFx.finish();
          if (!disposed) {
            enterOnce();
            clearSplash();
          }
          return;
        } catch {
          abortFx();
        }
      }
      abortFx();
      if (disposed) {
        return;
      }
      try {
        await motion.finishProgress(fill, percentage, progressbar);
      } catch {
        // Even a failed optional progress animation must uncover the app.
      }
    }
    abortFx();
    if (disposed) {
      return;
    }
    exitTimer = win.setTimeout(
      () => {
        if (disposed) {
          return;
        }
        if (success) {
          enterOnce();
        }
        splash.classList.add("is-leaving");
        exitTimer = win.setTimeout(clearSplash, motion.reduced() ? 0 : 560);
      },
      success && !motion.reduced() ? 160 : 0,
    );
  };

  const phrases = details.plain ? SPLASH_PLAIN_PHRASES : SPLASH_PARTY_PHRASES;
  let rafHandle: number | null = null;
  const tick = () => {
    if (completed) {
      return;
    }
    const tickNow = now();
    const elapsed = tickNow - started;
    const phrase = phraseForElapsed({
      elapsedMs: elapsed,
      switching,
      plain: Boolean(details.plain),
      waitingPhrase: details.waiting,
    });
    setProgress(computeProgressValue(elapsed, initial, switching), phrase);
    if (ready(tickNow) && elapsed >= minimum) {
      void leave();
      return;
    }
    // The shell is mounted but a future upstream DOM may not match one of the
    // readiness selectors above. Reveal the real page instead of leaving an
    // apparently dead loading screen over it forever.
    if (elapsed >= 6500 && isAppShellMounted(document)) {
      void leave(false);
      return;
    }
    // Real login/errors stay usable, but transient login mounts during a
    // handoff should never flash between the two scenes.
    if ((loginReady(tickNow) && elapsed >= 5000) || isMountFallbackVisible(document)) {
      void leave(false);
      return;
    }
    rafHandle = win.requestAnimationFrame(tick);
  };

  let recoveryTimeoutHandle: number | null = win.setTimeout(() => {
    if (completed) {
      return;
    }
    const actions = document.createElement("div");
    actions.className = "laolao-splash__recovery";
    const entries: Array<[string, () => void]> = [
      ["重新连接", () => win.location.reload()],
      ["查看当前页面", () => void leave(false)],
    ];
    for (const [label, action] of entries) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click", action);
      actions.append(button);
    }
    splash.querySelector(".laolao-splash__content")?.append(actions);
  }, 30000);

  setProgress(initial, switching ? details.waiting : phrases[0]);

  let fxKickoffTimeoutHandle: number | null = null;
  rafHandle = win.requestAnimationFrame(() => {
    fill.style.removeProperty("transition");
    rafHandle = win.requestAnimationFrame(tick);
    if (switching || motion.reduced()) {
      return;
    }
    if (win.requestIdleCallback) {
      win.requestIdleCallback(startFx, { timeout: 400 });
    } else {
      fxKickoffTimeoutHandle = win.setTimeout(startFx, 60);
    }
  });

  return {
    dispose() {
      completed = true;
      disposed = true;
      if (exitTimer !== null) {
        win.clearTimeout(exitTimer);
        exitTimer = null;
      }
      win.removeEventListener("laolao:splash-cleared", clearMetreAttribute);
      if (recoveryTimeoutHandle !== null) {
        win.clearTimeout(recoveryTimeoutHandle);
        recoveryTimeoutHandle = null;
      }
      if (fxKickoffTimeoutHandle !== null) {
        win.clearTimeout(fxKickoffTimeoutHandle);
        fxKickoffTimeoutHandle = null;
      }
      if (rafHandle !== null) {
        win.cancelAnimationFrame?.(rafHandle);
        rafHandle = null;
      }
      abortFx();
      disposeSplashProgressOwnership(splash);
    },
  };
}
