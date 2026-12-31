import {
  MODE_HANDOFF_KEY,
  MODE_MENU_FX_LIFETIMES,
  SKIP_ENTRY_SPLASH_KEY,
  SKIP_ENTRY_SPLASH_PARAM,
  isModeFxReduced,
  resolveCurrentSessionKey,
  type ModeEntry,
} from "./mode-switcher-catalog.ts";

export interface TransitionOverlayState {
  overlay: HTMLElement;
  fx?: Record<string, unknown>;
  progress?: HTMLElement;
  fill?: HTMLElement;
  message?: HTMLElement;
  percentage?: HTMLElement;
  assets: Promise<unknown>;
}

export interface ModeSwitcherTransitionController {
  preloadTransitions: (modes: readonly ModeEntry[]) => Promise<void>;
  playModeTransition: (
    mode: ModeEntry,
    currentModeId: string,
  ) => Promise<TransitionOverlayState | null>;
  finishModeTransition: (
    mode: ModeEntry,
    ui: TransitionOverlayState,
    hooks: { onBeforeReveal: () => void; onComplete: () => void },
  ) => Promise<void>;
  navigateWithinApp: (next: URL) => "router" | "history";
  launchSelectionBurst: (sourceOption: Element | null, mode: ModeEntry) => void;
  ensureModeUnlocked: (mode: ModeEntry) => Promise<boolean>;
  releaseMetreExit: () => void;
  dispose: () => void;
}

type T = HTMLElement | undefined;
type SetProgress = (fill: T, percentage: T, progress: T, value: number) => void;
type ProgressAnimation = { cancel: () => void };
type MotionApi = {
  preload: (url: string) => Promise<unknown>;
  modeAssets: (modeId: string) => Promise<unknown>;
  frames: () => Promise<unknown>;
  reduced: () => boolean;
  enter: () => void;
  text: (node: T, text: string | undefined) => void;
  progress: SetProgress;
  updateProgress: SetProgress;
  animateProgress: (
    f: T,
    pc: T,
    pr: T,
    from: number,
    to: number,
    ms: number,
    easing: string,
  ) => ProgressAnimation | null;
  displayedProgress: (fill: T) => number | null | undefined;
  finishProgress: (fill: T, percentage: T, progress: T, ms: number) => Promise<unknown>;
  stable: (check: () => boolean, holdMs: number) => (now: number) => boolean;
  chatReady: (modeId: string) => boolean;
};
type ModeFx = {
  overlay?: HTMLElement;
  ready?: Promise<unknown>;
  covered?: Promise<unknown>;
  waiting?: (text: string) => void;
  abort?: () => void;
  finish?: () => Promise<unknown>;
};
type MetreExit = {
  covered?: Promise<unknown>;
  handoff?: Record<string, unknown>;
  release?: () => void;
};
type MetreApi = { play?: () => unknown; leave?: (modeId: string) => unknown };
type FxApi = {
  warm?: (id: string) => void;
  play?: (mode: ModeEntry, o: Record<string, unknown>) => unknown;
};
type Navigate = (route: string, options: { search: string }) => void;
type AppShell = Element & { navigate?: unknown; context?: { navigate?: unknown } };

const WAITING_TEXT = "模式小屋正在开门，稍等…";

const asObject = <O extends object>(value: unknown): O | null =>
  typeof value === "object" && value !== null ? (value as O) : null;
// Optional modules may be partly loaded, or their feature probe may throw on unusual graphics setups.
const attempt = <R>(fn: () => R): R | null => {
  try {
    return fn();
  } catch {
    return null;
  }
};
const settle = async (promise: Promise<unknown> | undefined) => {
  try {
    await promise;
  } catch {
    // Callers continue with the fallback path either way.
  }
};

export function createModeSwitcherTransition(options: {
  win: Window & Record<string, unknown>;
  doc: Document;
  closeMenu: () => void;
}): ModeSwitcherTransitionController {
  const { win, doc, closeMenu } = options;
  const timeouts = new Set<number>();
  const frames = new Set<number>();
  const lifetime = new AbortController();
  const transients = new Set<HTMLElement>();
  const ownTransient = (node: HTMLElement) => {
    transients.add(node);
    return () => {
      node.remove();
      transients.delete(node);
    };
  };
  const pendingFx = new Set<ModeFx>();
  const untilDisposed = async <Value, C>(
    promise: Promise<Value>,
    cancelled: C,
  ): Promise<Value | C> => {
    if (lifetime.signal.aborted) {
      return cancelled;
    }
    let cancel: () => void = () => undefined;
    const stopped = new Promise<C>((resolve) => {
      cancel = () => resolve(cancelled);
      lifetime.signal.addEventListener("abort", cancel, { once: true });
    });
    try {
      return await Promise.race([promise, stopped]);
    } finally {
      lifetime.signal.removeEventListener("abort", cancel);
    }
  };
  let disposed = false;
  let preloading = false;
  let metreExit: MetreExit | null = null;

  const later = (fn: () => void, ms: number) => {
    if (disposed) {
      return;
    }
    const id = win.setTimeout(() => {
      timeouts.delete(id);
      fn();
    }, ms);
    timeouts.add(id);
  };
  const nextFrame = (fn: () => void) => {
    if (disposed) {
      return;
    }
    const id = win.requestAnimationFrame(() => {
      frames.delete(id);
      fn();
    });
    frames.add(id);
  };
  const now = () => win.performance.now();

  const setProgress: SetProgress = (fill, percentage, progress, value) => {
    fill?.style.setProperty("transform", `scaleX(${value / 100})`);
    percentage?.replaceChildren(`${value}%`);
    progress?.setAttribute("aria-valuenow", String(value));
  };
  // Tests and partial builds may not load PinkieMotion; keep every call safe.
  const fallbackMotion: MotionApi = {
    preload: () => Promise.resolve(),
    modeAssets: () => Promise.resolve(),
    frames: () =>
      new Promise<void>((resolve) => {
        nextFrame(resolve);
      }),
    reduced: () => win.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
    enter: () => undefined,
    text: (node, text) => {
      if (node && text !== undefined && node.textContent !== text) {
        node.textContent = text;
      }
    },
    progress: setProgress,
    updateProgress: setProgress,
    animateProgress: () => null,
    displayedProgress: () => null,
    finishProgress: async (fill, percentage, progress) =>
      setProgress(fill, percentage, progress, 100),
    stable: (check, holdMs) => {
      let since: number | null = null;
      return (at) => {
        since = check() ? (since ?? at) : null;
        return since !== null && at - since >= holdMs;
      };
    },
    chatReady: () => true,
  };
  const motion = (): MotionApi => {
    const candidate = asObject<MotionApi>(win["PinkieMotion"]);
    return typeof candidate?.preload === "function" ? candidate : fallbackMotion;
  };
  const fxApi = () => asObject<FxApi>(win["PinkieModeTransitionFx"]);
  const metreApi = () => asObject<MetreApi>(win["PinkieMetreTransition"]);
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) => {
    const node = doc.createElement(tag);
    node.className = className;
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  };

  const preloadTransitions = async (modes: readonly ModeEntry[]) => {
    const root = doc.documentElement;
    const metre =
      root.getAttribute("data-laolao-mode") === "metre" ||
      root.hasAttribute("data-laolao-splash-metre");
    if (disposed || preloading || metre) {
      return;
    }
    preloading = true;
    // Windows WebView2: skip eager 5-mode WebGL + full-res PNG warm-up (~200MB);
    // hovering or clicking a mode still loads its transition assets on demand.
    const isWindowsWebView =
      root.dataset.pinkiePlatform === "windows" ||
      typeof (win as unknown as { chrome?: { webview?: unknown } }).chrome?.webview !== "undefined";
    if (isWindowsWebView) {
      return;
    }
    const m = motion();
    // All assets are local: pre-decode during the first idle window. PinkieMotion dedupes promises.
    const decorated = modes.filter((mode) => !mode.plain);
    decorated.forEach((mode) => fxApi()?.warm?.(mode.id));
    await Promise.all(decorated.map((mode) => m.preload(mode.transition)));
    if (!disposed) {
      await Promise.all(decorated.map((mode) => m.modeAssets(mode.id)));
    }
  };

  const coverWith = async (fx: ModeFx | null, assets: () => Promise<unknown>) => {
    if (!fx) {
      return null;
    }
    pendingFx.add(fx);
    try {
      // Do not touch the router while a corner can still show the old page.
      await untilDisposed(Promise.all([fx.ready, fx.covered]), null);
      return disposed
        ? null
        : { overlay: fx.overlay ?? doc.createElement("section"), fx, assets: assets() };
    } catch {
      if (pendingFx.delete(fx)) {
        fx.abort?.();
      }
      return null;
    }
  };

  const playModeTransition = async (
    mode: ModeEntry,
    currentModeId: string,
  ): Promise<TransitionOverlayState | null> => {
    if (disposed) {
      return null;
    }
    const m = motion();
    if (mode.plain) {
      // Metre's own pixel count-in cover. It declines under reduced motion; the stub lets finish wait without drawing.
      const own = await coverWith(
        attempt(() => asObject<ModeFx>(metreApi()?.play?.())),
        () => Promise.resolve(),
      );
      const stub: ModeFx = {
        waiting: () => undefined,
        abort: () => undefined,
        finish: () => Promise.resolve(),
      };
      return disposed
        ? null
        : (own ?? { overlay: doc.createElement("section"), fx: stub, assets: Promise.resolve() });
    }
    // Metre → 碧琪：先播 Metre 离场；目标模式原来的转场趁离场备贴图，到 handoff.hold 那一拍才起
    if (currentModeId === "metre") {
      metreExit = attempt(() => asObject<MetreExit>(metreApi()?.leave?.(mode.id)));
    }
    // The FX module declines without graphics acceleration or under reduced motion; the overlay below is the fallback.
    const handoffOptions = { onExit: () => motion().enter(), ...metreExit?.handoff };
    const fx = attempt(() => asObject<ModeFx>(fxApi()?.play?.(mode, handoffOptions)));
    const covered = await coverWith(fx, () => m.modeAssets(mode.id));
    if (covered) {
      return covered;
    }
    // 碧琪的图形转场放不了时：等 Metre 离场收空，再放原来的 overlay
    await untilDisposed(settle(metreExit?.covered), undefined);
    if (disposed) {
      return null;
    }
    return untilDisposed(
      new Promise<TransitionOverlayState>((resolve) => {
        const overlay = el("section", `laolao-mode-transition laolao-mode-transition--${mode.id}`);
        overlay.setAttribute("role", "status");
        overlay.setAttribute("aria-live", "polite");
        overlay.setAttribute("aria-label", `正在切换到${mode.label}`);
        overlay.style.setProperty("--laolao-mode-transition-image", `url("${mode.transition}")`);
        const progress = el("div", "laolao-mode-transition__progress");
        progress.setAttribute("role", "progressbar");
        progress.setAttribute("aria-valuemin", "0");
        progress.setAttribute("aria-valuemax", "100");
        progress.setAttribute("aria-valuenow", "8");
        const fill = el("span", "laolao-mode-transition__fill");
        const message = el("span", "laolao-mode-transition__message", mode.phrases[0] ?? "");
        const percentage = el("span", "laolao-mode-transition__percentage", "8%");
        progress.append(fill, message, percentage);
        const content = el("div", "laolao-mode-transition__content");
        content.append(
          el("p", "laolao-mode-transition__eyebrow", "碧琪的模式切换"),
          el("h2", "laolao-mode-transition__title", mode.label),
          progress,
        );
        overlay.append(
          el("div", "laolao-mode-transition__scene"),
          el("div", "laolao-mode-transition__sweep"),
          content,
        );
        doc.body.append(overlay);
        ownTransient(overlay);
        m.progress(fill, percentage, progress, 8);
        const assets = m.modeAssets(mode.id);
        // Keep the current page visible until the transition artwork is decoded.
        const decoded = m.preload(mode.transition);
        void settle(decoded).then(async () => {
          if (!disposed) {
            await m.frames();
          }
          if (!disposed) {
            overlay.classList.add("is-visible");
          }
        });

        let startedAt = now();
        // Assets are decoded in the background: show a concise handoff, then start the real route.
        const runDuration = m.reduced() ? 100 : 420;
        const tick = () => {
          const ratio = Math.min(1, (now() - startedAt) / runDuration);
          const phraseIndex = Math.min(
            mode.phrases.length - 1,
            Math.floor(ratio * mode.phrases.length),
          );
          m.progress(fill, percentage, progress, Math.min(68, Math.round(8 + ratio * 60)));
          m.text(message, mode.phrases[phraseIndex]);
          if (ratio < 1) {
            nextFrame(tick);
            return;
          }
          m.progress(fill, percentage, progress, 68);
          message.textContent = WAITING_TEXT;
          resolve({ overlay, progress, fill, message, percentage, assets });
        };
        // Start the timeline with the decoded scene, not with the network request.
        void settle(decoded).then(() => {
          startedAt = now();
          nextFrame(tick);
        });
      }),
      null,
    );
  };

  const navigateWithinApp = (next: URL): "router" | "history" => {
    const shell = doc.querySelector("openclaw-app-shell") as AppShell | null;
    for (const owner of [shell, shell?.context]) {
      if (owner && typeof owner.navigate === "function") {
        (owner.navigate as Navigate).call(owner, "chat", { search: next.search });
        return "router";
      }
    }
    // The router's history adapter listens for popstate; this keeps the document and gateway alive on older builds.
    win.history.pushState({}, "", `${next.pathname}${next.search}${next.hash}`);
    win.dispatchEvent(new PopStateEvent("popstate"));
    return "history";
  };

  const finishModeTransition: ModeSwitcherTransitionController["finishModeTransition"] = (
    mode,
    ui,
    hooks,
  ) =>
    untilDisposed(
      new Promise<void>((resolve) => {
        const m = motion();
        const fx = asObject<ModeFx>(ui.fx);
        const { fill, percentage, progress, message, overlay } = ui;
        const removeOverlay = ownTransient(overlay);
        const startedAt = now();
        let progressAnimation: ProgressAnimation | null = null;
        let completed = false;
        let fallbackStarted = false;
        let assetsReady = false;
        void ui.assets.then(() => {
          assetsReady = true;
        });
        if (fx) {
          fx.waiting?.(WAITING_TEXT);
        } else if (!m.reduced()) {
          progressAnimation = m.animateProgress(
            fill,
            percentage,
            progress,
            68,
            96,
            28 * 92,
            "linear",
          );
        }
        const destinationReady = m.stable(
          () =>
            assetsReady &&
            resolveCurrentSessionKey(win, doc) === mode.sessionKey &&
            m.chatReady(mode.id),
          140,
        );
        const cancelProgress = () => progressAnimation?.cancel();
        lifetime.signal.addEventListener("abort", cancelProgress, { once: true });
        const done = () => {
          lifetime.signal.removeEventListener("abort", cancelProgress);
          if (fx) {
            pendingFx.delete(fx);
            transients.delete(overlay);
          }
          if (!disposed) {
            hooks.onComplete();
          }
          resolve();
        };

        const complete = async () => {
          completed = true;
          // Paint the destination while the cover is still opaque; removing it first exposed the source mode.
          hooks.onBeforeReveal();
          if (!m.reduced()) {
            await m.frames();
          }
          if (disposed) {
            return;
          }
          if (fx) {
            await settle(fx.finish?.());
            done();
            return;
          }
          message?.replaceChildren(mode.readyPhrase);
          if (progressAnimation) {
            const visualValue = m.displayedProgress(fill) ?? 68;
            progressAnimation.cancel();
            progressAnimation = null;
            fill?.style.setProperty("transform", `scaleX(${visualValue / 100})`);
            m.updateProgress(fill, percentage, progress, visualValue);
          }
          await m.finishProgress(fill, percentage, progress, 160);
          const leave = () => {
            m.enter();
            overlay.classList.add("is-leaving");
            later(() => {
              removeOverlay();
              done();
            }, 240);
          };
          later(leave, m.reduced() ? 0 : 40);
        };

        const tick = () => {
          if (completed) {
            return;
          }
          const elapsed = now() - startedAt;
          const value = Math.min(96, Math.round(68 + elapsed / 92));
          if (!fx) {
            (progressAnimation ? m.updateProgress : m.progress)(fill, percentage, progress, value);
            m.text(message, elapsed < 1200 ? WAITING_TEXT : mode.phrases.at(-1));
          }
          if (destinationReady(now()) && elapsed >= 120) {
            void complete();
            return;
          }
          // Only if a future build hides its router internals: fall back to a normal reload instead of hanging.
          if (!fallbackStarted && elapsed >= 12000) {
            fallbackStarted = true;
            fx?.abort?.();
            win.sessionStorage.setItem(SKIP_ENTRY_SPLASH_KEY, "1");
            const handoff = { mode: mode.id, progress: value, startedAt: Date.now() };
            win.sessionStorage.setItem(MODE_HANDOFF_KEY, JSON.stringify(handoff));
            const fallbackUrl = new URL(win.location.href);
            fallbackUrl.searchParams.set("session", mode.sessionKey);
            fallbackUrl.searchParams.set(SKIP_ENTRY_SPLASH_PARAM, "1");
            win.location.assign(fallbackUrl.href);
            return;
          }
          nextFrame(tick);
        };
        nextFrame(tick);
      }),
      undefined,
    );

  // The menu is removed as soon as a switch starts; this short-lived ghost on body lets the portrait burst.
  const launchSelectionBurst = (sourceOption: Element | null, mode: ModeEntry) => {
    const bounds = sourceOption
      ?.querySelector(".laolao-mode-button__portrait")
      ?.getBoundingClientRect();
    if (isModeFxReduced(win) || mode.plain || !bounds?.width || !bounds.height) {
      return;
    }
    const burst = el("span", "laolao-mode-fx-burst");
    burst.dataset.mode = mode.id;
    burst.setAttribute("aria-hidden", "true");
    burst.style.setProperty("--laolao-mode-fx-x", `${Math.round(bounds.left)}px`);
    burst.style.setProperty("--laolao-mode-fx-y", `${Math.round(bounds.top)}px`);
    const avatar = doc.createElement("img");
    avatar.src = mode.avatar;
    avatar.alt = "";
    avatar.draggable = false;
    burst.append(avatar, ...Array.from({ length: 5 }, () => doc.createElement("i")));
    doc.body.append(burst);
    const clean = ownTransient(burst);
    burst.addEventListener("animationend", (event) => {
      if (event.target === avatar) {
        clean();
      }
    });
    nextFrame(() => burst.classList.add("is-playing"));
    later(clean, MODE_MENU_FX_LIFETIMES.burst);
  };

  const ensureModeUnlocked = async (mode: ModeEntry) => {
    const lock = asObject<{ ensureUnlocked?: () => unknown }>(win["__pinkieMetreLock"]);
    if (mode.id !== "metre" || typeof lock?.ensureUnlocked !== "function") {
      return true;
    }
    closeMenu();
    try {
      return Boolean(await lock.ensureUnlocked());
    } catch {
      return false;
    }
  };

  const releaseMetreExit = () => {
    const exit = metreExit;
    metreExit = null;
    attempt(() => exit?.release?.());
  };

  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    lifetime.abort();
    timeouts.forEach((id) => win.clearTimeout(id));
    frames.forEach((id) => win.cancelAnimationFrame(id));
    timeouts.clear();
    frames.clear();
    pendingFx.forEach((fx) => attempt(() => fx.abort?.()));
    pendingFx.clear();
    transients.forEach((node) => node.remove());
    transients.clear();
    releaseMetreExit();
  };

  return {
    preloadTransitions,
    playModeTransition,
    finishModeTransition,
    navigateWithinApp,
    launchSelectionBurst,
    ensureModeUnlocked,
    releaseMetreExit,
    dispose,
  };
}
