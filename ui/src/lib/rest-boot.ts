/**
 * K6-18 rest boot: native replacement for super-pinkie
 * `ui/injections/laolao-rest.js` (打盹和自动减负). All decisions come from the
 * pure `pages/config/rest-state.ts`; this file only observes and applies.
 *
 * 打盹: window in the background 20s, or 5 min without input (30s in WebView2) -> `away`
 * (`html[data-pinkie-away]`; the ambience canvas stops redrawing). Away and
 * Pinkie idle for 30s after the last run -> `rest` (`html[data-pinkie-rest]`;
 * infinite CSS/Web animations and looping videos pause). Pointer, key, wheel,
 * touch, focus, visibility or a new run wakes everything at once. Splash /
 * mode transitions never doze; reduced motion and hidden tabs never doze.
 *
 * 自动减负: while the page is visible, focused and in use, frame gaps are
 * measured; three bad 5s windows step one rung down `EASE_LADDER`, 60 calm
 * seconds step back up (`PinkieTuning.setEase`, `html[data-pinkie-easing]`).
 * Only when 进阶调节 has auto on and the level is 标准.
 *
 * `data-pinkie-running` changes are seen through the shared dom-watch module
 * (the sanctioned observer entry point) so a run starting in the background
 * wakes the buddy at once; the 2s tick covers the rest.
 *
 * Contract kept for not-yet-migrated readers (`laolao-companion`,
 * `laolao-buddy-rig`, `laolao-power-settings`): `window.__pinkieRest`
 * `{ away, rest, level, wake(), inspect() }` plus the injection's debug hooks,
 * events `pinkie:rest-change {away, rest}` and `pinkie:ease-change {level}`,
 * and registration with `__pinkieQuiet` as "rest". Alias
 * `window.Pinkie.rest`. Inert when a legacy injection owns `__pinkieRest`.
 */
import {
  clampLevel,
  closeEaseWindow,
  decideRest,
  EASE_LADDER,
  isSlowFrame,
  nextRefreshMs,
  nextRunEndedAt,
  WINDOW_MS,
} from "../pages/config/rest-state.ts";
import { createObserver } from "./dom-watch/dom-watch.ts";

export const REST_CHANGE_EVENT = "pinkie:rest-change";
export const EASE_CHANGE_EVENT = "pinkie:ease-change";
export const REST_TICK_MS = 2_000;
export const EASE_NOTICE =
  "电脑有点吃力，碧琪先省一点力气，缓过来就恢复～ 不想让碧琪自己调，可以在「进阶调节」里关掉。";
const LEGACY_KEY = "__pinkieRest";
const MOTION_KEY = "__pinkieMotion";
const QUIET_KEY = "__pinkieQuiet";
const BUDDY_KEY = "__pinkieBuddy";
const WAKE_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;

export type RestInspect = {
  away: boolean;
  rest: boolean;
  level: number;
  running: boolean;
  pausedLoops: number;
  pausedVideos: number;
  refreshMs: number;
  auto: boolean;
};

export type RestBridge = {
  readonly away: boolean;
  readonly rest: boolean;
  readonly level: number;
  wake: () => void;
  inspect: () => RestInspect;
  _evaluate: () => void;
  _setLevel: (next: number) => void;
  _clock: { idleFor: number; blurredFor: number; runEndedFor: number };
};

type Handle = ReturnType<typeof setInterval>;

export type RestDeps = {
  now: () => number;
  setInterval: (fn: () => void, ms: number) => Handle;
  clearInterval: (handle: Handle) => void;
  requestAnimationFrame: (fn: (t: number) => void) => number;
  cancelAnimationFrame: (id: number) => void;
  /** Calls back whenever `data-pinkie-running` changes on the root. */
  watchRunning: (root: Element, callback: () => void) => void;
};

type Listener = (event: Event) => void;

type RestTarget = Record<string, unknown> & {
  document?: Document;
  addEventListener?: (type: string, listener: Listener, options?: AddEventListenerOptions) => void;
  dispatchEvent?: (event: Event) => boolean;
};

type TuningLike = { auto?: boolean; level?: string; setEase?: (next: unknown) => unknown };
type QuietLike = {
  quiet?: boolean;
  register?: (name: string, hooks: { suspend: () => void; resume: () => void }) => unknown;
};

const defaultDeps = (): RestDeps => ({
  now: () => performance.now(),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle),
  requestAnimationFrame: (fn) => requestAnimationFrame(fn),
  cancelAnimationFrame: (id) => cancelAnimationFrame(id),
  watchRunning: (root, callback) => {
    createObserver(() => callback()).observe(root, {
      attributes: true,
      attributeFilter: ["data-pinkie-running"],
    });
  },
});

/**
 * Installs the rest / auto-easing bridge. Returns it, or null when a legacy
 * `__pinkieRest` already exists or there is no document.
 */
export function installRest(
  target: RestTarget = globalThis as unknown as RestTarget,
  overrides: Partial<RestDeps> = {},
): RestBridge | null {
  const doc = target.document;
  if (!doc?.documentElement || Object.hasOwn(target, LEGACY_KEY)) {
    return null;
  }
  const deps: RestDeps = { ...defaultDeps(), ...overrides };
  const root = doc.documentElement;
  const clock = deps.now;
  const emit = (name: string, detail: unknown): void => {
    try {
      target.dispatchEvent?.(new CustomEvent(name, { detail }));
    } catch {
      // Ignore listener failures, like the injection.
    }
  };

  // ── 打盹 ──────────────────────────────────────────────────────────────
  let lastInput = clock();
  let blurredAt = doc.hasFocus() ? 0 : clock();
  let wasRunning = false;
  let runEndedAt = clock();
  let away = false;
  let rest = false;
  const pausedAnimations = new Set<Animation>();
  const pausedVideos = new Set<HTMLVideoElement>();

  const running = (): boolean => root.hasAttribute("data-pinkie-running");
  const loops = (): Animation[] => {
    if (typeof doc.getAnimations !== "function") {
      return [];
    }
    return doc.getAnimations().filter((animation) => {
      try {
        return (
          animation.playState === "running" &&
          animation.effect?.getComputedTiming?.().iterations === Infinity
        );
      } catch {
        return false;
      }
    });
  };
  const pauseLoops = (): void => {
    for (const animation of loops()) {
      try {
        animation.pause();
        pausedAnimations.add(animation);
      } catch {
        // Already finished or detached.
      }
    }
    for (const video of Array.from(doc.querySelectorAll("video"))) {
      if (!video.loop || video.paused || video.ended) {
        continue;
      }
      try {
        video.pause();
        pausedVideos.add(video);
      } catch {
        // Media element refused.
      }
    }
  };
  const resumeLoops = (): void => {
    for (const animation of pausedAnimations) {
      try {
        if (animation.playState === "paused") {
          animation.play();
        }
      } catch {
        // Detached animation.
      }
    }
    pausedAnimations.clear();
    for (const video of pausedVideos) {
      try {
        if (video.isConnected && video.paused) {
          void video.play()?.catch?.(() => undefined);
        }
      } catch {
        // Media element refused.
      }
    }
    pausedVideos.clear();
  };

  const apply = (nextAway: boolean, nextRest: boolean): void => {
    if (nextAway === away && nextRest === rest) {
      return;
    }
    const restChanged = nextRest !== rest;
    away = nextAway;
    rest = nextRest;
    root.toggleAttribute("data-pinkie-away", away);
    root.toggleAttribute("data-pinkie-rest", rest);
    if (restChanged) {
      if (rest) {
        pauseLoops();
      } else {
        resumeLoops();
      }
    }
    emit(REST_CHANGE_EVENT, { away, rest });
  };
  const evaluate = (): void => {
    const t = clock();
    const run = running();
    // 启动动画和切换模式的转场是完整的一段演出，中途不打盹。
    const staging =
      Boolean(doc.getElementById("laolao-splash")) || root.hasAttribute("data-laolao-mode-pending");
    runEndedAt = nextRunEndedAt(runEndedAt, t, wasRunning, run, staging);
    wasRunning = run;
    const motion = target[MOTION_KEY] as { reduce?: unknown } | undefined;
    const next = decideRest({
      now: t,
      lastInputAt: lastInput,
      windows:
        (root.dataset.pinkiePlatform === "windows" &&
          Boolean((target.chrome as { webview?: unknown } | undefined)?.webview)) ||
        (root.dataset.pinkiePlatform === "macos" &&
          Boolean((target.webkit as { messageHandlers?: unknown } | undefined)?.messageHandlers)),
      blurredAt,
      runEndedAt,
      running: run,
      hidden: doc.hidden,
      reducedMotion: Boolean(motion?.reduce),
      staging,
    });
    apply(next.away, next.rest);
    // 打盹期间新出现的循环动画也一起停下。
    if (rest) {
      pauseLoops();
    }
  };
  let kick = (): void => {};
  const wake = (): void => {
    lastInput = clock();
    if (doc.hasFocus()) {
      blurredAt = 0;
    }
    if (away || rest) {
      apply(false, false);
    }
    kick();
  };

  for (const type of WAKE_EVENTS) {
    target.addEventListener?.(type, wake, { passive: true, capture: true });
  }
  target.addEventListener?.("focus", () => {
    blurredAt = 0;
    wake();
  });
  target.addEventListener?.("blur", () => {
    blurredAt = clock();
  });
  doc.addEventListener("visibilitychange", () => {
    if (doc.hidden) {
      apply(false, false);
    } else {
      wake();
    }
  });
  // 碧琪开始干活：小碧琪和状态动画要动起来，哪怕窗口还在后台。
  deps.watchRunning(root, () => {
    evaluate();
    if (running()) {
      kick();
    }
  });
  let tickTimer: Handle | 0 = deps.setInterval(evaluate, REST_TICK_MS);

  // ── 自动减负 ──────────────────────────────────────────────────────────
  let level = 0;
  let badStreak = 0;
  let calmSince = clock();
  let told = false;
  let windowStart = 0;
  let frames = 0;
  let slow = 0;
  let lastFrame = 0;
  let probe = 0;
  let refresh = 16.7;

  const tuning = (): TuningLike | undefined => target.PinkieTuning as TuningLike | undefined;
  const allowed = (): boolean => {
    const t = tuning();
    return Boolean(t && t.auto && t.level === "standard");
  };
  const setLevel = (requested: number): void => {
    const next = clampLevel(requested);
    if (next === level) {
      return;
    }
    const rising = next > level;
    level = next;
    tuning()?.setEase?.(EASE_LADDER[level]);
    root.toggleAttribute("data-pinkie-easing", level > 0);
    emit(EASE_CHANGE_EVENT, { level });
    if (rising && !told) {
      told = true;
      try {
        (target[BUDDY_KEY] as { say?: (text: string) => void } | undefined)?.say?.(EASE_NOTICE);
      } catch {
        // Buddy not mounted.
      }
    }
  };
  const closeWindow = (t: number): void => {
    const result = closeEaseWindow({
      now: t,
      windowStart,
      frames,
      slowMs: slow,
      level,
      badStreak,
      calmSince,
      allowed: allowed(),
    });
    windowStart = result.windowStart;
    frames = result.frames;
    slow = result.slowMs;
    badStreak = result.badStreak;
    calmSince = result.calmSince;
    setLevel(result.level);
  };
  const PROBE_IDLE_MS = 3_000;
  const probeNeeded = (): boolean => running() || level > 0 || clock() - lastInput < PROBE_IDLE_MS;
  const measuring = (): boolean =>
    !doc.hidden &&
    !away &&
    doc.hasFocus() &&
    !(target[QUIET_KEY] as QuietLike | undefined)?.quiet &&
    probeNeeded();
  const frame = (t: number): void => {
    probe = 0;
    if (!measuring()) {
      lastFrame = 0;
      return;
    }
    if (lastFrame) {
      const gap = t - lastFrame;
      refresh = nextRefreshMs(gap, refresh);
      frames += 1;
      if (isSlowFrame(gap, refresh)) {
        slow += gap;
      }
      if (t - windowStart >= WINDOW_MS) {
        closeWindow(t);
      }
    } else {
      windowStart = t;
      frames = 0;
      slow = 0;
    }
    if (!allowed() && level === 0) {
      lastFrame = 0;
      return;
    }
    lastFrame = t;
    probe = deps.requestAnimationFrame(frame);
  };
  kick = (): void => {
    if (!probe && measuring()) {
      probe = deps.requestAnimationFrame(frame);
    }
  };
  target.addEventListener?.(REST_CHANGE_EVENT, kick);
  target.addEventListener?.("focus", kick);
  doc.addEventListener("visibilitychange", kick);
  target.addEventListener?.("pinkie:tuning-change", () => {
    if (!allowed() && level) {
      setLevel(0);
    } else if (allowed()) {
      kick();
    }
  });
  kick();
  // Metre 里没有要打盹的装饰，也不用量帧率：两样都停；离开 Metre 接着来。
  (target[QUIET_KEY] as QuietLike | undefined)?.register?.("rest", {
    suspend() {
      if (tickTimer) {
        deps.clearInterval(tickTimer);
      }
      tickTimer = 0;
      if (probe) {
        deps.cancelAnimationFrame(probe);
        probe = 0;
      }
      lastFrame = 0;
      apply(false, false);
      if (level) {
        setLevel(0);
      }
    },
    resume() {
      if (!tickTimer) {
        tickTimer = deps.setInterval(evaluate, REST_TICK_MS);
      }
      kick();
    },
  });

  const bridge: RestBridge = Object.freeze({
    get away() {
      return away;
    },
    get rest() {
      return rest;
    },
    get level() {
      return level;
    },
    wake,
    inspect: (): RestInspect => ({
      away,
      rest,
      level,
      running: running(),
      pausedLoops: pausedAnimations.size,
      pausedVideos: pausedVideos.size,
      refreshMs: Math.round(refresh * 10) / 10,
      auto: allowed(),
    }),
    // 测试和排查用：跳过等待直接算一次，或者直接给一个减负级别。
    _evaluate: evaluate,
    _setLevel: setLevel,
    _clock: {
      set idleFor(ms: number) {
        lastInput = clock() - ms;
      },
      set blurredFor(ms: number) {
        blurredAt = clock() - ms;
      },
      set runEndedFor(ms: number) {
        runEndedAt = clock() - ms;
      },
    } as RestBridge["_clock"],
  });
  Object.defineProperty(target, LEGACY_KEY, {
    value: bridge,
    writable: false,
    enumerable: true,
    configurable: true,
  });
  const existingPinkie = target.Pinkie;
  if (
    existingPinkie === null ||
    existingPinkie === undefined ||
    typeof existingPinkie === "object"
  ) {
    const pinkie = (existingPinkie as Record<string, unknown> | null) ?? {};
    if (pinkie !== existingPinkie) {
      target.Pinkie = pinkie;
    }
    if (!Object.hasOwn(pinkie, "rest")) {
      Object.defineProperty(pinkie, "rest", {
        value: bridge,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return bridge;
}
