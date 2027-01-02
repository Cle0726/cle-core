// Control UI bootstrap for the mode-switch transition FX, migrated from the
// legacy laolao-mode-transition-fx.js injection: the playback controller
// (`supported`, `warm`, `play`, `assetUrls`, `modes`), the overlay DOM, the
// shared-stage warm queue, and `installModeTransitionFx()`, which publishes
// the frozen API on `window.PinkieModeTransitionFx` for laolao-mode-switcher.js.
// When WebGL is missing, assets fail to load, or reduced motion is requested,
// `play()` returns null and the switcher falls back to its plain transition.
import {
  TRANSITION_MODES,
  TRANSITION_MODE_IDS,
  assetUrls,
  clamp,
  easeInOutCubic,
  easeInQuad,
  easeOutCubic,
  easeOutQuart,
  keys,
  lerp,
  makeParticles,
  smooth,
  type TransitionMode,
  type TransitionModeId,
  type TransitionMotionState,
} from "./mode-transition-fx.ts";
import { paintTransitionParticles } from "./mode-transition-particles.ts";
import {
  bindTransitionMode,
  createTransitionStage,
  stageTransitionMode,
  webglAvailable,
  withTimeout,
  type TransitionWebGLStage,
} from "./mode-transition-webgl.ts";

export interface TransitionPlayMode {
  id: string;
  label?: string;
  phrases?: readonly string[];
  transition?: string;
  readyPhrase?: string;
}

export interface TransitionPlayHooks {
  onReady?: () => void;
  onExit?: () => void;
  /** Optional cue from the outgoing Metre cover; textures may load before it. */
  hold?: Promise<void>;
  intro?: number;
}

export interface TransitionPlayHandle {
  overlay: HTMLElement;
  /** Resolves after the first native frame has been drawn into the mounted overlay. */
  ready: Promise<void>;
  /** Resolves only after the revealed overlay has had a frame to cover the old route. */
  covered: Promise<void>;
  done: Promise<void>;
  finish: () => Promise<void>;
  waiting: (text: string) => void;
  abort: () => void;
}

export interface PinkieModeTransitionFxApi {
  supported: (id: string) => boolean;
  warm: (id: string, opts?: { soon?: boolean }) => void;
  play: (mode: TransitionPlayMode, hooks?: TransitionPlayHooks) => TransitionPlayHandle | null;
  assetUrls: (id: TransitionModeId) => ReturnType<typeof assetUrls>;
  modes: readonly TransitionModeId[];
  /** The legacy VM/pure model inspection contract, not mutable runtime state. */
  _test: Readonly<{
    MODES: Readonly<Record<TransitionModeId, Readonly<TransitionMode>>>;
    makeParticles: typeof makeParticles;
    keys: typeof keys;
  }>;
}

export interface InstallModeTransitionFxOptions {
  win?: Window & Record<string, unknown>;
  doc?: Document;
}

export interface ModeTransitionFxBootHandle {
  publicApi: Readonly<PinkieModeTransitionFxApi>;
  dispose: () => void;
}

const FINISH = 380; // progress run-out once the destination is ready
const EXIT = 460; // exit duration
const PHRASE_EVERY = 600; // minimum time each phrase stays up
const COPY_DELAY = 200; // copy appears this long after the reveal starts
const EXPECTED_WAIT = 1500; // progress reaches 72% over this, then creeps
const LOAD_TIMEOUT = 2500;
const COVER_GRACE = 6000; // fall back if visible RAF never advances the reveal
const MAX_STEP = 40; // max animation time per frame: a stalled main thread pauses, never skips
const AFTER_SPLASH = 700; // wait after the splash clears before warming the stage
const SPLASH_FALLBACK = 15_000; // warm anyway if the splash never signals
const WAITING_TRACK = 15_000;

const STAR_TILT = -0.25;
const cloudOrigin = (view: TransitionView) => ({ x: view.w * 0.41, y: view.h * 0.33 });
const starOrigin = (view: TransitionView) => ({ x: view.w * 0.43, y: view.h * 0.37 });

interface TransitionView {
  w: number;
  h: number;
  glScale: number;
  fxScale: number;
}

interface TransitionFrameState extends TransitionMotionState {
  zoom: number;
  panX: number;
  fade: number;
  exit: number;
  blurChar: number;
  blurBg: number;
  haze: number;
}

interface RevealState {
  o: readonly [number, number];
  z: number;
  b: readonly [number, number, number];
  rimFade: number;
}

interface ProgressFrame {
  offset: number;
  scale: number;
  fill: string;
  surface: string;
  tip: string;
}

interface TransitionOverlayUi {
  overlay: HTMLElement;
  glCanvas: HTMLCanvasElement | null;
  fxCanvas: HTMLCanvasElement;
  content: HTMLElement;
  progress: HTMLElement;
  fill: HTMLElement;
  fillSurface: HTMLElement;
  tip: HTMLElement;
  litViewport: HTMLElement;
  lit: HTMLElement;
  messages: readonly HTMLElement[];
  percentage: HTMLElement;
}

interface LiveScene {
  stage: TransitionWebGLStage;
  canvas: HTMLCanvasElement;
  fx: CanvasRenderingContext2D;
  imageSize: { w: number; h: number };
}

type AssetHook = (path: string) => unknown;
type Callback = () => unknown;
interface QuietRegistry {
  register: (name: string, handlers: { suspend: () => void }) => unknown;
}

const isCallback = (value: unknown): value is Callback => typeof value === "function";
const isAssetHook = (value: unknown): value is AssetHook => typeof value === "function";
const isQuietRegistry = (value: unknown): value is QuietRegistry =>
  typeof value === "object" &&
  value !== null &&
  "register" in value &&
  typeof value.register === "function";
const isModeId = (id: string): id is TransitionModeId =>
  (TRANSITION_MODE_IDS as readonly string[]).includes(id);

const LEGACY_SCRIPT_SELECTOR = 'script[src*="/laolao-mode-transition-fx.js"]';
const SCRIPT_TYPE =
  /^(?:module|(?:application|text)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/i;
const failedLegacyScripts = new WeakSet<HTMLScriptElement>();
const legacyHandoffs = new WeakMap<Document, () => void>();

function isExecutableLegacyScript(script: HTMLScriptElement): boolean {
  const type = script.type.trim().split(";")[0].trim();
  return (
    (!type || SCRIPT_TYPE.test(type)) &&
    (type.toLowerCase() === "module" || !script.noModule) &&
    !failedLegacyScripts.has(script)
  );
}

function hasLegacyScript(doc: Document): boolean {
  return Array.from(doc.querySelectorAll<HTMLScriptElement>(LEGACY_SCRIPT_SELECTOR)).some(
    isExecutableLegacyScript,
  );
}

// A pending legacy script owns the page even before its deferred global is
// published. Only an actual resource error releases that tag. Give a loader
// one tick to insert a replacement before installing the native fallback.
function awaitLegacyOwner(win: Window & Record<string, unknown>, doc: Document): void {
  if (legacyHandoffs.has(doc)) {
    return;
  }
  let retry: number | undefined;
  const eventScript = (event: Event): HTMLScriptElement | undefined => {
    const tag = event.target as HTMLScriptElement | null;
    return tag?.ownerDocument === doc &&
      tag.matches?.(LEGACY_SCRIPT_SELECTOR) &&
      isExecutableLegacyScript(tag)
      ? tag
      : undefined;
  };
  const cancel = () => {
    doc.removeEventListener("load", onLoad, true);
    doc.removeEventListener("error", onError, true);
    if (retry !== undefined) {
      win.clearTimeout(retry);
      retry = undefined;
    }
    legacyHandoffs.delete(doc);
  };
  const onLoad = (event: Event) => {
    if (eventScript(event) && win["PinkieModeTransitionFx"]) {
      cancel();
    }
  };
  const onError = (event: Event) => {
    const tag = eventScript(event);
    if (!tag) {
      return;
    }
    failedLegacyScripts.add(tag);
    if (retry === undefined) {
      retry = win.setTimeout(() => {
        retry = undefined;
        if (win["PinkieModeTransitionFx"]) {
          cancel();
        } else if (!hasLegacyScript(doc)) {
          cancel();
          installModeTransitionFx({ win, doc });
        }
      }, 0);
    }
  };
  legacyHandoffs.set(doc, cancel);
  doc.addEventListener("load", onLoad, true);
  doc.addEventListener("error", onError, true);
}

// Expose a frozen copy of the legacy pure configuration seam, not the live
// stage's config objects. The data contains tuples and pure motion functions.
function frozenModel<T>(value: T): T {
  if (Array.isArray(value)) {
    return Object.freeze(value.map(frozenModel)) as T;
  }
  if (value && typeof value === "object") {
    return Object.freeze(
      Object.fromEntries(Object.entries(value).map(([key, item]) => [key, frozenModel(item)])),
    ) as T;
  }
  return value;
}

export function installModeTransitionFx(
  options: InstallModeTransitionFxOptions = {},
): ModeTransitionFxBootHandle | null {
  const win =
    options.win ??
    (typeof window === "undefined" ? undefined : (window as Window & Record<string, unknown>));
  if (!win) {
    return null;
  }
  const doc = options.doc ?? win.document;
  if (win["PinkieModeTransitionFx"]) {
    legacyHandoffs.get(doc)?.();
    return null;
  }
  if (hasLegacyScript(doc)) {
    awaitLegacyOwner(win, doc);
    return null;
  }
  legacyHandoffs.get(doc)?.();

  let disposed = false;
  const timers = new Set<number>();
  const later = (fn: () => void, ms: number): number => {
    const handle = win.setTimeout(() => {
      timers.delete(handle);
      fn();
    }, ms);
    timers.add(handle);
    return handle;
  };
  const cancelLater = (handle: number) => {
    if (handle) {
      win.clearTimeout(handle);
      timers.delete(handle);
    }
  };

  const asset = (path: string): string => {
    const hook = win["__pinkieAsset"];
    return isAssetHook(hook) ? String(hook(path)) : path;
  };

  // ---------- support / warm-up ----------
  const reduced = () =>
    typeof win.matchMedia === "function" &&
    win.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const optedOut = () => {
    try {
      return win.localStorage.getItem("laolao:mode-transition-fx") === "off";
    } catch {
      return false;
    }
  };
  const supported = (id: string): boolean =>
    isModeId(id) && !reduced() && webglAvailable(doc) && !optedOut();

  // One shared WebGL stage for the whole app: shaders compile once and each
  // mode's textures are uploaded during idle time after the splash.
  let stage: TransitionWebGLStage | null = null;
  const busyStages = new Set<TransitionWebGLStage>();
  const ensureStage = (): TransitionWebGLStage | null => {
    if (disposed) {
      return null;
    }
    if (stage && !stage.lost) {
      return stage;
    }
    stage = createTransitionStage(doc);
    return stage;
  };

  let idleGate: Promise<void> | null = null;
  let splashListener: (() => void) | null = null;
  const appIdle = (): Promise<void> =>
    (idleGate ??= new Promise<void>((resolve) => {
      let started = false;
      const go = () => {
        if (!started) {
          started = true;
          if (splashListener) {
            win.removeEventListener("laolao:splash-cleared", splashListener);
            splashListener = null;
          }
          later(resolve, AFTER_SPLASH);
        }
      };
      if (!doc.getElementById("laolao-splash")) {
        go();
      } else {
        splashListener = go;
        win.addEventListener("laolao:splash-cleared", go, { once: true });
      }
      later(go, SPLASH_FALLBACK);
    }));

  const warmQueue: TransitionModeId[] = [];
  const isMetre = () => doc.documentElement.getAttribute("data-laolao-mode") === "metre";
  const releaseWarmStage = () => {
    warmQueue.length = 0;
    if (!stage || busyStages.has(stage)) {
      return;
    }
    const idle = stage;
    stage = null;
    idle.dispose();
  };

  let unregisterQuiet: Callback | null = null;
  const quiet = win["__pinkieQuiet"];
  if (isQuietRegistry(quiet)) {
    const unregister = quiet.register("mode-transition-fx", { suspend: releaseWarmStage });
    if (isCallback(unregister)) {
      unregisterQuiet = unregister;
    }
  }

  // The current mode goes last (you cannot switch into it); `soon` (hover)
  // moves a mode to the front.
  let warming = false;
  const warm = (id: string, { soon = false }: { soon?: boolean } = {}): void => {
    if (disposed || isMetre() || !isModeId(id) || !supported(id) || stage?.cache.has(id)) {
      return;
    }
    const at = warmQueue.indexOf(id);
    if (at >= 0 && soon) {
      warmQueue.splice(at, 1);
    }
    if (at < 0 || soon) {
      if (soon) {
        warmQueue.unshift(id);
      } else {
        warmQueue.push(id);
      }
    }
    if (warming) {
      return;
    }
    warming = true;
    void (async () => {
      try {
        await appIdle();
        // dispose() empties the queue and ensureStage() returns null once disposed.
        while (warmQueue.length > 0 && !isMetre()) {
          const current = doc.documentElement.getAttribute("data-laolao-mode");
          const index = Math.max(
            0,
            warmQueue.findIndex((queued) => queued !== current),
          );
          const [next] = warmQueue.splice(index, 1);
          const target = ensureStage();
          if (!target || next === undefined) {
            break;
          }
          try {
            await stageTransitionMode(target, doc, next, asset);
          } catch {
            // Background warm-up is best-effort; play() retries on demand.
          }
        }
      } finally {
        warming = false;
      }
    })();
  };

  // ---------- overlay DOM ----------
  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className = "",
    attrs: Record<string, string> = {},
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) {
      node.className = className;
    }
    for (const [key, value] of Object.entries(attrs)) {
      node.setAttribute(key, value);
    }
    return node;
  };

  const buildOverlay = (id: TransitionModeId, label: string): TransitionOverlayUi => {
    const overlay = el(
      "section",
      `laolao-mode-transition laolao-mode-transition--fx laolao-mode-transition--${id}`,
      { role: "status", "aria-live": "polite", "aria-label": `正在切换到${label}` },
    );
    const veil = el("div", "laolao-mode-transition__veil");
    const content = el("div", "laolao-mode-transition__content");
    const eyebrow = el("p", "laolao-mode-transition__eyebrow");
    eyebrow.textContent = "碧琪的模式切换";
    const title = el("h2", "laolao-mode-transition__title", { "aria-label": label });
    [...label].forEach((char, i) => {
      const span = el("span", "", { "aria-hidden": "true" });
      span.style.setProperty("--i", String(i));
      span.textContent = char;
      title.append(span);
    });
    const progress = el("div", "laolao-mode-transition__progress", {
      role: "progressbar",
      "aria-valuemin": "0",
      "aria-valuemax": "100",
      "aria-valuenow": "8",
    });
    const fill = el("span", "laolao-mode-transition__fill laolao-mode-transition__fill-viewport");
    const fillSurface = el(
      "span",
      "laolao-mode-transition__fill laolao-mode-transition__fill-surface",
    );
    fillSurface.append(
      el("span", "laolao-mode-transition__gloss"),
      el("span", "laolao-mode-transition__dots"),
    );
    fill.append(fillSurface);
    const tip = el("span", "laolao-mode-transition__tip", { "aria-hidden": "true" });
    tip.append(el("i", "laolao-mode-transition__star"), el("i", "laolao-mode-transition__star"));
    const message = el("span", "laolao-mode-transition__message");
    const msg = el("span", "laolao-mode-transition__msg");
    message.append(msg);
    const litViewport = el("span", "laolao-mode-transition__message--lit-viewport", {
      "aria-hidden": "true",
    });
    const lit = el("span", "laolao-mode-transition__message laolao-mode-transition__message--lit");
    const litMsg = el("span", "laolao-mode-transition__msg");
    lit.append(litMsg);
    litViewport.append(lit);
    const percentage = el("span", "laolao-mode-transition__percentage");
    const flash = el("span", "laolao-mode-transition__flash", { "aria-hidden": "true" });
    progress.append(fill, tip, message, litViewport, percentage, flash);
    content.append(eyebrow, title, progress);
    const fxCanvas = el("canvas", "laolao-mode-transition__particles", { "aria-hidden": "true" });
    overlay.append(veil, content, fxCanvas);
    return {
      overlay,
      glCanvas: null,
      fxCanvas,
      content,
      progress,
      fill,
      fillSurface,
      tip,
      litViewport,
      lit,
      messages: [msg, litMsg],
      percentage,
    };
  };

  // ---------- one playback ----------
  const activePlays = new Set<() => void>();

  const play = (
    mode: TransitionPlayMode,
    hooks: TransitionPlayHooks = {},
  ): TransitionPlayHandle | null => {
    if (disposed || doc.hidden || !isModeId(mode.id) || !supported(mode.id)) {
      return null;
    }
    const id = mode.id;
    const m: TransitionMode = TRANSITION_MODES[id];
    const POP = m.pop;
    const REVEAL = m.reveal;
    const HOP = POP + m.hop;
    const COPY_IN = POP + COPY_DELAY;
    const ui = buildOverlay(id, mode.label ?? "");
    const parts = makeParticles(id);
    const view: TransitionView = { w: 1, h: 1, glScale: 1, fxScale: 1 };
    const phrases: readonly string[] = mode.phrases?.length ? mode.phrases : [""];
    const readyPhrase = mode.readyPhrase ?? "";
    const motion = win.matchMedia?.("(prefers-reduced-motion: reduce)");
    void hooks.hold?.catch(() => {});

    let live: LiveScene | null = null;
    let doneOrigin: { x: number; y: number } | null = null;
    let s: TransitionWebGLStage | null = null;
    let clock = Math.max(0, POP - (hooks.intro ?? POP));
    let lastNow = 0;
    let readyAt = Infinity;
    let readyProgress = 0.72;
    let exitAt = Infinity;
    let raf = 0;
    let phraseKey = "";
    let copyStep = 0;
    let waitingText = "";
    let finished = false;
    let destroyed = false;
    let drewFullReveal = false;
    let hasCoverage = false;
    let finishTimer = 0;
    let coverTimer = 0;
    let resolveReady!: () => void;
    let rejectReady!: (reason: unknown) => void;
    let resolveCovered!: () => void;
    let rejectCovered!: (reason: unknown) => void;
    let resolveFinished: () => void = () => {};
    const readyPromise = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    const coveredPromise = new Promise<void>((resolve, reject) => {
      resolveCovered = resolve;
      rejectCovered = reject;
    });
    // The legacy caller awaits ready, then covered. A failed entry may reject
    // both before the caller subscribes to the second, but both still reject.
    void readyPromise.catch(() => {});
    void coveredPromise.catch(() => {});
    const done = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });

    const resize = () => {
      doneOrigin = null;
      const rect = ui.overlay.getBoundingClientRect();
      view.w = Math.max(1, rect.width);
      view.h = Math.max(1, rect.height);
      // The track is sized by the viewport, not the text inside it. Measure
      // before the canvas/style writes rather than forcing layout each tick.
      progressBox = { w: ui.progress.clientWidth, h: ui.progress.clientHeight };
      const dpr = win.devicePixelRatio || 1;
      // The assets are only 1672px wide; a bigger canvas is not sharper, so cap it.
      view.glScale = Math.min(dpr, Math.max(1, 2000 / view.w), 2);
      view.fxScale = Math.min(dpr, 2);
      if (!ui.glCanvas) {
        return;
      }
      ui.glCanvas.width = Math.round(view.w * view.glScale);
      ui.glCanvas.height = Math.round(view.h * view.glScale);
      ui.fxCanvas.width = Math.round(view.w * view.fxScale);
      ui.fxCanvas.height = Math.round(view.h * view.fxScale);
      live?.stage.gl.viewport(0, 0, ui.glCanvas.width, ui.glCanvas.height);
    };

    // Progress: starts at 8% when the copy appears, approaches 72% while
    // waiting, then creeps; runs out over FINISH once the destination is ready.
    const waitingProgress = (t: number) => {
      const w = t - COPY_IN;
      if (w <= EXPECTED_WAIT) {
        return 0.08 + 0.64 * easeOutCubic(clamp(w / EXPECTED_WAIT));
      }
      return 0.72 + 0.22 * (1 - Math.exp(-(w - EXPECTED_WAIT) / 4000));
    };
    const progressAt = (t: number) =>
      t < readyAt
        ? waitingProgress(t)
        : lerp(readyProgress, 1, easeOutCubic(clamp((t - readyAt) / FINISH)));

    let progressAnimations: Animation[] = [];
    let progressBox = { w: 0, h: 0 };
    let compositorProgress = 0.08;
    let lateFrame = false;
    const fillScale = (p: number) => {
      const { w, h } = progressBox;
      return w > 0 ? (h + (w - h) * clamp(p)) / w : clamp(p);
    };
    let sampleProgress = () => compositorProgress;
    const valueFromTransform = (element: HTMLElement, fallback: number) => {
      let transform = "";
      try {
        transform = win.getComputedStyle(element).transform;
      } catch {
        // Detached element: fall back to the sampled progress.
      }
      const match = /^matrix(?:3d)?\(([^)]+)\)/.exec(transform);
      const scale = Number(match?.[1]?.split(",")[0] ?? Number.NaN);
      if (!Number.isFinite(scale)) {
        return fallback;
      }
      const min = progressBox.w > 0 ? progressBox.h / progressBox.w : 0.08;
      return clamp((scale - min) / (1 - min));
    };
    const frameAt = (offset: number, p: number): ProgressFrame => {
      const scale = fillScale(p);
      const filled = progressBox.h + (progressBox.w - progressBox.h) * p;
      return {
        offset,
        scale,
        fill: `scaleX(${scale})`,
        surface: `scaleX(${1 / Math.max(0.001, scale)})`,
        tip: `translateX(${filled}px)`,
      };
    };
    const progressTrack = (
      from: number,
      to: number,
      duration: number,
      easing: (x: number) => number = easeOutCubic,
      step = 32,
    ): ProgressFrame[] => {
      const times = [0];
      for (let t = step; t < duration; t += step) {
        times.push(t);
      }
      if (duration > 0) {
        times.push(duration);
      }
      return times.map((t) => {
        const ratio = duration ? t / duration : 1;
        return frameAt(ratio, lerp(from, to, easing(ratio)));
      });
    };
    const startProgressTracks = (
      frames: readonly ProgressFrame[],
      duration: number,
      waiting = false,
    ) => {
      const add = (element: HTMLElement, property: "fill" | "surface" | "tip") => {
        if (typeof element.animate !== "function") {
          return;
        }
        const keyframes = frames.map((frame) => ({
          offset: frame.offset,
          transform: frame[property],
        }));
        progressAnimations.push(
          element.animate(keyframes, { duration, easing: "linear", fill: "forwards" }),
        );
      };
      add(ui.fill, "fill");
      add(ui.fillSurface, "surface");
      add(ui.litViewport, "fill");
      add(ui.lit, "surface");
      add(ui.tip, "tip");
      // The fill uses linearly interpolated scaleX keyframes. After a stall
      // sample that exact track, not the paused scene clock or computed style
      // (which can force layout of the whole incoming conversation).
      sampleProgress = () => {
        const time = progressAnimations[0]?.currentTime;
        if (typeof time !== "number" || progressBox.w <= progressBox.h) {
          return compositorProgress;
        }
        const offset = clamp(time / duration);
        const end = frames.findIndex((frame) => frame.offset >= offset);
        const right = frames[end];
        const left = frames[end - 1];
        if (!right) {
          return compositorProgress;
        }
        const scale = left
          ? lerp(left.scale, right.scale, (offset - left.offset) / (right.offset - left.offset))
          : right.scale;
        const min = progressBox.h / progressBox.w;
        return clamp((scale - min) / (1 - min));
      };
      if (waiting && frames.length > 0) {
        compositorProgress = 0.08;
      }
    };
    // Write the first frame directly so it is on screen before the animations start.
    const applyFrame = (frame: ProgressFrame | undefined) => {
      if (!frame) {
        return;
      }
      ui.fill.style.transform = frame.fill;
      ui.fillSurface.style.transform = frame.surface;
      ui.litViewport.style.transform = frame.fill;
      ui.lit.style.transform = frame.surface;
      ui.tip.style.transform = frame.tip;
    };
    const startWaitingProgress = () => {
      if (!progressBox.w || typeof ui.fill.animate !== "function") {
        lastNow = win.performance.now();
        return false;
      }
      const times = [0];
      for (let t = 32; t < WAITING_TRACK; t += t < COPY_IN + EXPECTED_WAIT ? 32 : 160) {
        times.push(t);
      }
      times.push(WAITING_TRACK);
      const frames = times.map((t) => frameAt(t / WAITING_TRACK, waitingProgress(t)));
      applyFrame(frames[0]);
      lastNow = win.performance.now();
      startProgressTracks(frames, WAITING_TRACK, true);
      return progressAnimations.length > 0;
    };
    const finishProgressTracks = () => {
      if (progressAnimations.length === 0) {
        return;
      }
      const start = valueFromTransform(ui.fill, readyProgress);
      readyProgress = start;
      for (const animation of progressAnimations) {
        animation.cancel();
      }
      progressAnimations = [];
      const frames = progressTrack(start, 1, FINISH, easeOutCubic, 16);
      applyFrame(frames[0]);
      startProgressTracks(frames, FINISH);
      compositorProgress = start;
    };

    const revealAt = (t: number): RevealState => {
      const W = view.w * view.glScale;
      const H = view.h * view.glScale;
      const d = view.glScale;
      const k = clamp((t - POP) / REVEAL);
      const started = t >= POP;
      const far = (x: number, y: number) =>
        Math.max(
          Math.hypot(x, y),
          Math.hypot(W - x, y),
          Math.hypot(x, H - y),
          Math.hypot(W - x, H - y),
        );
      const rimFade = 1 - smooth(clamp((k - 0.7) / 0.3));
      if (m.revealType === 0) {
        return {
          o: [view.w * 0.3 * d, view.h * 0.58 * d],
          z: started ? easeOutQuart(k) * Math.hypot(W, H) * 1.05 : 0,
          b: [0, 0, 0],
          rimFade,
        };
      }
      if (m.revealType === 1) {
        const grid = 0.5 * (1 - smooth(clamp((t - POP - REVEAL * 0.55) / 700)));
        return {
          o: [0, H * 0.5],
          z: started ? easeOutCubic(k) * 1.25 : -1,
          b: [64 * d, far(0, H * 0.5), grid],
          rimFade,
        };
      }
      if (m.revealType === 2) {
        const c = cloudOrigin(view);
        const o = [c.x * d, (view.h - c.y) * d] as const;
        return {
          o,
          z: started ? 44 * d + easeOutQuart(k) * far(o[0], o[1]) * 1.02 : 0,
          b: [0, 0, 0],
          rimFade,
        };
      }
      if (m.revealType === 3) {
        const c = starOrigin(view);
        const o = [c.x * d, (view.h - c.y) * d] as const;
        const z = started
          ? 56 * d + (easeInOutCubic(k) * 0.7 + easeOutQuart(k) * 0.3) * far(o[0], o[1]) * 3
          : 0;
        return { o, z, b: [STAR_TILT * (1 - k) + Math.sin(t / 900) * 0.04, 0, 0], rimFade };
      }
      const ang = 0.32;
      const n = [Math.cos(ang), Math.sin(ang)] as const;
      const band = 58 * d;
      const total = W * n[0] + H * n[1] + band + 4;
      return {
        o: [0, 0],
        z: started ? easeInOutCubic(k) * total : -band - 10,
        b: [n[0], n[1], band],
        rimFade,
      };
    };

    const state = (t: number): TransitionFrameState => {
      const tRel = t - POP;
      const exit = clamp((t - exitAt) / EXIT);
      const zoom =
        tRel < 0
          ? 1.09
          : lerp(1.09, 1, easeOutCubic(clamp(tRel / 1500))) + 0.006 * Math.sin(t / 1400);
      const panX =
        tRel < 0
          ? 0.025
          : lerp(0.025, 0, easeOutCubic(clamp(tRel / 1500))) + 0.003 * Math.sin(t / 1700);
      // Focus pull: hazy first, Pinkie sharpens before the background; a slight
      // defocus on exit.
      const blurChar = Math.max(1 - smooth(clamp((t - (POP + 120)) / 620)), exit * 0.7);
      const blurBg = Math.max(1 - smooth(clamp((t - (POP + 260)) / 900)), exit * 0.8);
      const haze = Math.max(t < POP ? 1 : 1 - easeOutCubic(clamp(tRel / 820)), exit * 0.35);
      return {
        zoom: zoom + exit * 0.05,
        panX,
        ...m.motion(t, t - HOP, POP),
        fade: 1 - easeInQuad(exit),
        exit,
        blurChar,
        blurBg,
        haze,
      };
    };

    const render = (t: number) => {
      if (!live) {
        return;
      }
      const { gl, u } = live.stage;
      const uniform = (name: string) => u[name] ?? null;
      const { canvas, fx } = live;
      const fs = state(t);
      const rv = revealAt(t);
      gl.uniform2f(uniform("uRes"), canvas.width, canvas.height);
      gl.uniform1f(uniform("uPx"), view.glScale);
      gl.uniform1f(uniform("uTime"), t / 1000);
      gl.uniform1f(uniform("uZoom"), fs.zoom);
      gl.uniform2f(uniform("uPan"), fs.panX, 0);
      gl.uniform2f(uniform("uHopT"), 0, fs.ty);
      gl.uniform2f(uniform("uHopS"), fs.sx, fs.sy);
      gl.uniform1f(uniform("uRot"), fs.rot);
      gl.uniform1f(uniform("uFade"), fs.fade);
      gl.uniform1f(uniform("uWobble"), clamp((t - POP) / 600));
      gl.uniform1f(uniform("uBlurBg"), fs.blurBg);
      gl.uniform1f(uniform("uBlurChar"), fs.blurChar);
      gl.uniform1f(uniform("uHaze"), fs.haze);
      gl.uniform3f(uniform("uReveal"), rv.o[0], rv.o[1], rv.z);
      gl.uniform4f(uniform("uRevealB"), rv.b[0], rv.b[1], rv.b[2], m.shadow?.[4] ?? 0);
      gl.uniform1f(uniform("uRimFade"), rv.rimFade);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      fx.setTransform(view.fxScale, 0, 0, view.fxScale, 0, 0);
      fx.clearRect(0, 0, view.w, view.h);
      fx.globalAlpha = fs.fade;
      // Measure the progress-bar tip just once per completed burst (and
      // again after resize), matching its actual position in the overlay.
      if (t > readyAt + FINISH && !doneOrigin) {
        const bar = ui.progress.getBoundingClientRect();
        const box = ui.overlay.getBoundingClientRect();
        doneOrigin = { x: bar.right - box.left - 14, y: bar.top - box.top + bar.height / 2 };
      }
      paintTransitionParticles(id, {
        ctx: fx,
        w: view.w,
        h: view.h,
        t,
        hopT: HOP,
        readyAt: Number.isFinite(readyAt) ? readyAt + FINISH : null,
        anchor: m.anchor,
        particles: parts,
        imageSize: live.imageSize,
        motion: fs,
        doneOrigin,
      });
    };

    const setMessage = (text: string, ready = false) => {
      ui.progress.classList.toggle("is-done", ready);
      // Fresh text spans restart the same CSS animation without forcing a
      // synchronous layout between removing and re-adding the class.
      ui.messages = ui.messages.map((previous) => {
        const node = previous.classList.contains("is-swapping")
          ? el("span", "laolao-mode-transition__msg")
          : previous;
        node.textContent = text;
        node.classList.add("is-swapping");
        if (node !== previous) {
          previous.replaceWith(node);
        }
        return node;
      });
    };

    const syncDom = (t: number) => {
      if (copyStep === 0 && t >= COPY_IN) {
        ui.overlay.classList.add("is-copy-in");
        copyStep = 1;
      }
      const p = progressAt(t);
      const ready = t >= readyAt + FINISH;
      const visualProgress =
        progressAnimations.length > 0
          ? lateFrame
            ? sampleProgress()
            : Math.max(compositorProgress, p)
          : p;
      compositorProgress = Math.max(compositorProgress, visualProgress);
      const { w, h } = progressBox;
      const filled = h + (w - h) * visualProgress;
      if (progressAnimations.length > 0) {
        const scale = fillScale(visualProgress);
        // Keep the capsule's rounded end and the mode-specific gradient scale
        // aligned with the compositor-driven clip while the page is responsive.
        if (scale > 0) {
          ui.fill.style.borderRadius = `${(h / 2 / scale).toFixed(2)}px / ${(h / 2).toFixed(2)}px`;
        }
        const backgroundScale = id === "chat" || id === "thinking" || id === "learning" ? 180 : 100;
        ui.fillSurface.style.backgroundSize = `${(backgroundScale * scale).toFixed(2)}% 100%`;
      } else {
        // Older WebKit builds without Web Animations keep the pixel-perfect
        // width path as a compatibility fallback.
        ui.fill.style.width = `${filled.toFixed(1)}px`;
        ui.lit.style.clipPath = `inset(0 ${(w - filled).toFixed(1)}px 0 0)`;
        ui.tip.style.translate = `${filled.toFixed(1)}px 0`;
      }
      ui.progress.style.setProperty("--laolao-progress", visualProgress.toFixed(3));
      ui.progress.style.setProperty(
        "--laolao-progress-scale",
        fillScale(visualProgress).toFixed(5),
      );
      const value = String(Math.round(visualProgress * 100));
      if (ui.progress.getAttribute("aria-valuenow") !== value) {
        ui.progress.setAttribute("aria-valuenow", value);
      }
      const index = Math.floor(Math.max(0, t - COPY_IN) / PHRASE_EVERY);
      const key = ready
        ? "ready"
        : index >= phrases.length + 3 && waitingText
          ? "waiting"
          : String(Math.min(phrases.length - 1, index));
      if (key !== phraseKey) {
        phraseKey = key;
        if (key === "ready") {
          setMessage(readyPhrase, true);
        } else if (key === "waiting") {
          setMessage(waitingText);
        } else {
          setMessage(phrases[Number(key)] ?? "");
        }
      }
      if (t >= readyAt && exitAt === Infinity) {
        exitAt = Math.max(readyAt + FINISH + 300, HOP + 820, POP + REVEAL + 200);
      }
      if (t >= exitAt && copyStep === 1) {
        copyStep = 2;
        ui.overlay.classList.add("is-leaving");
        try {
          hooks.onExit?.();
        } catch {
          // Scene-entry hooks must not prevent our overlay from closing.
        }
      }
      lateFrame = false;
    };

    const cleanup = (reason: unknown = new Error("mode transition aborted")) => {
      if (destroyed) {
        return;
      }
      destroyed = true;
      activePlays.delete(cleanup);
      win.cancelAnimationFrame(raf);
      cancelLater(finishTimer);
      cancelLater(coverTimer);
      doc.removeEventListener("visibilitychange", onVisibility);
      motion?.removeEventListener?.("change", onMotionPreference);
      for (const animation of progressAnimations) {
        animation.cancel();
      }
      progressAnimations = [];
      win.removeEventListener("resize", resize);
      if (s) {
        // Drop the full-screen drawing buffer; the textures stay for next time.
        busyStages.delete(s);
        s.canvas.remove();
        s.canvas.width = 2;
        s.canvas.height = 2;
        try {
          if (s === stage && isMetre()) {
            releaseWarmStage();
          } else if (s !== stage) {
            s.dispose();
          }
        } catch {
          // Context already gone. The consumer still needs its fallback.
        }
      }
      live = null;
      ui.overlay.remove();
      rejectReady(reason);
      rejectCovered(reason);
      resolveFinished();
    };
    // Hidden tabs do not paint. Before coverage, explicitly let the established
    // fallback run instead of allowing navigation as though a frame was shown.
    const onVisibility = () => {
      if (doc.hidden && (finished || !hasCoverage)) {
        cleanup(new Error("mode transition hidden"));
      }
    };
    const onMotionPreference = () => {
      if (motion?.matches) {
        cleanup(new Error("mode transition reduced motion"));
      }
    };

    const tick = (now: number) => {
      if (destroyed) {
        return;
      }
      if (doc.hidden && !hasCoverage) {
        onVisibility();
        return;
      }
      if (motion?.matches) {
        onMotionPreference();
        return;
      }
      if (s?.lost || !ui.overlay.isConnected) {
        cleanup(new Error("mode transition overlay unavailable"));
        return;
      }
      // When the main thread is busy (e.g. rendering the destination), pause
      // and resume rather than skipping ahead.
      const elapsed = Math.max(0, now - lastNow);
      lateFrame = elapsed > MAX_STEP;
      clock += Math.min(elapsed, MAX_STEP);
      lastNow = now;
      const t = clock;
      try {
        syncDom(t);
        render(t);
      } catch (error) {
        cleanup(error);
        return;
      }
      // The prior RAF drew a fully revealed frame, and the browser has
      // crossed a paint opportunity since then. Do not resolve on mount,
      // on a timer, or from the RAF that first finishes drawing the reveal.
      if (!hasCoverage && drewFullReveal) {
        hasCoverage = true;
        cancelLater(coverTimer);
        resolveCovered();
      }
      drewFullReveal = t >= POP + REVEAL;
      if (t >= exitAt + EXIT) {
        cleanup();
        return;
      }
      raf = win.requestAnimationFrame(tick);
    };

    activePlays.add(cleanup);
    doc.addEventListener("visibilitychange", onVisibility);
    motion?.addEventListener?.("change", onMotionPreference);
    void (async () => {
      let target = ensureStage();
      // The shared stage is held by another playback (should not happen):
      // open a throwaway one.
      if (target && busyStages.has(target)) {
        target = createTransitionStage(doc);
      }
      if (!target) {
        throw new Error("webgl");
      }
      s = target;
      busyStages.add(target);
      const tex = await withTimeout(
        stageTransitionMode(target, doc, id, asset, true),
        LOAD_TIMEOUT,
        win,
      );
      if (hooks.hold && !destroyed) {
        await withTimeout(hooks.hold, COVER_GRACE, win);
      }
      if (destroyed || target.lost || doc.hidden || motion?.matches) {
        throw new Error("aborted");
      }
      const fx = ui.fxCanvas.getContext("2d");
      if (!fx) {
        throw new Error("canvas");
      }
      live = { stage: target, canvas: target.canvas, fx, imageSize: { w: 1, h: 1 } };
      ui.glCanvas = target.canvas;
      ui.overlay.prepend(target.canvas);
      doc.body.append(ui.overlay);
      resize();
      startWaitingProgress();
      live.imageSize = bindTransitionMode(target, tex, m);
      win.addEventListener("resize", resize);
      syncDom(clock);
      render(clock);
      raf = win.requestAnimationFrame(tick);
      coverTimer = later(
        () => cleanup(new Error("mode transition coverage timed out")),
        POP + REVEAL + COVER_GRACE,
      );
      resolveReady();
      try {
        hooks.onReady?.();
      } catch {
        // A failing hook must not tear down the transition.
      }
    })().catch(cleanup);

    return {
      overlay: ui.overlay,
      ready: readyPromise,
      covered: coveredPromise,
      done,
      // Destination ready: run out the progress, play the done burst, exit,
      // then remove the overlay.
      finish: () => {
        if (!finished && !destroyed) {
          finished = true;
          const t = clock;
          readyProgress = progressAnimations.length > 0 ? sampleProgress() : waitingProgress(t);
          readyAt = Math.max(t, COPY_IN);
          finishProgressTracks();
          // The animation clock stops while hidden; do not leave the overlay up.
          if (doc.hidden) {
            cleanup();
          } else {
            finishTimer = later(
              cleanup,
              Math.max(readyAt + FINISH + 300, HOP + 820) - t + EXIT + 1500,
            );
          }
        }
        return done;
      },
      waiting: (text: string) => {
        waitingText = text;
      },
      abort: cleanup,
    };
  };

  const publicApi: Readonly<PinkieModeTransitionFxApi> = Object.freeze({
    supported,
    warm,
    play,
    assetUrls: (id: TransitionModeId) => assetUrls(id, asset),
    modes: TRANSITION_MODE_IDS,
    _test: Object.freeze({ MODES: frozenModel(TRANSITION_MODES), makeParticles, keys }),
  });
  win["PinkieModeTransitionFx"] = publicApi;

  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    for (const abort of Array.from(activePlays)) {
      abort();
    }
    for (const handle of timers) {
      win.clearTimeout(handle);
    }
    timers.clear();
    if (splashListener) {
      win.removeEventListener("laolao:splash-cleared", splashListener);
      splashListener = null;
    }
    releaseWarmStage();
    if (unregisterQuiet) {
      unregisterQuiet();
      unregisterQuiet = null;
    }
    if (win["PinkieModeTransitionFx"] === publicApi) {
      delete win["PinkieModeTransitionFx"];
    }
  };

  return { publicApi, dispose };
}
