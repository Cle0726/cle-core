/**
 * K6-17 motion boot: native replacement for super-pinkie
 * `ui/injections/laolao-motion.js` (shared low-cost motion primitives for
 * startup, the four modes and party entry).
 *
 * Publishes `window.PinkieMotion` (+ `window.Pinkie.motion`) with the exact
 * surface the not-yet-migrated splash / mode-switcher / page-warmup scripts
 * read: `progress`, `updateProgress`, `displayedProgress`, `animateProgress`,
 * `finishProgress`, `text`, `preload`, `stable`, `frames`, `reduced`,
 * `modeAssets`, `chatReady`, `enter`. The pure clamping / transform-scale
 * rules come from `motion-timing.ts`; this file adds the DOM, image cache and
 * Web Animations glue. Inert when a legacy `PinkieMotion` already exists.
 */
import { clampProgress, transformScalePercent } from "./motion-timing.ts";

type MotionRoot = Record<string, unknown> & {
  document: Document;
  Image: typeof Image;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  requestAnimationFrame: (callback: (now: number) => void) => number;
  getComputedStyle?: typeof getComputedStyle;
  matchMedia?: (query: string) => { matches: boolean };
};

type ProgressOptions = { visual?: boolean };

export type PinkieMotionApi = {
  progress: (
    fill: HTMLElement,
    label: Element | null,
    bar: Element | null,
    value: unknown,
    options?: ProgressOptions,
  ) => number;
  updateProgress: (
    fill: HTMLElement,
    label: Element | null,
    bar: Element | null,
    value: unknown,
  ) => number;
  displayedProgress: (fill: HTMLElement) => number | null;
  animateProgress: (
    fill: HTMLElement,
    label: Element | null,
    bar: Element | null,
    from: unknown,
    to: unknown,
    duration: number,
    curve?: string,
  ) => Animation | null;
  finishProgress: (
    fill: HTMLElement,
    label: Element | null,
    bar: Element | null,
    duration?: number,
  ) => Promise<void>;
  text: (node: Node | null | undefined, value: string) => void;
  preload: (source: string) => Promise<boolean>;
  stable: (check: () => boolean, duration?: number) => (now: number) => boolean;
  frames: () => Promise<unknown>;
  reduced: () => boolean;
  modeAssets: (id: string) => Promise<boolean[]>;
  chatReady: (id: string) => boolean;
  enter: () => void;
};

const ASSET_HOOK = "__pinkieAsset";
const PARSER_PROGRESS = Symbol.for("pinkie.motion.parser-progress.v1");
type ParserMotionState = {
  progressValues: WeakMap<object, number>;
  fxOwned: WeakSet<HTMLElement>;
  images: Map<string, Promise<boolean>>;
  enterTimer: ReturnType<typeof setTimeout> | null;
};

/** The parser runs in the page realm; avoid instanceof checks across iframes. */
function isParserMotionState(value: unknown): value is ParserMotionState {
  if (!value || typeof value !== "object") {
    return false;
  }
  const state = value as Partial<ParserMotionState>;
  const tag = (candidate: unknown) => Object.prototype.toString.call(candidate);
  return (
    tag(state.progressValues) === "[object WeakMap]" &&
    tag(state.fxOwned) === "[object WeakSet]" &&
    tag(state.images) === "[object Map]" &&
    (state.enterTimer === null || typeof state.enterTimer === "number")
  );
}

const clamp100 = (value: unknown): number => Math.max(0, Math.min(100, Number(value) || 0));

export function createPinkieMotion(
  root: MotionRoot = globalThis as unknown as MotionRoot,
  state: ParserMotionState = {
    progressValues: new WeakMap(),
    fxOwned: new WeakSet(),
    images: new Map(),
    enterTimer: null,
  },
): PinkieMotionApi {
  const { progressValues, fxOwned, images } = state;

  const text: PinkieMotionApi["text"] = (node, value) => {
    if (node && node.textContent !== value) {
      node.textContent = value;
    }
  };
  const reduced = (): boolean =>
    Boolean(root.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

  const updateProgress: PinkieMotionApi["updateProgress"] = (fill, label, bar, value) => {
    const previous = progressValues.get(fill) ?? -1;
    const next = Math.max(previous, clampProgress(value as number));
    if (next === previous) {
      return next;
    }
    progressValues.set(fill, next);
    text(label, `${next}%`);
    bar?.setAttribute("aria-valuenow", String(next));
    return next;
  };
  const progress: PinkieMotionApi["progress"] = (
    fill,
    label,
    bar,
    value,
    { visual = true } = {},
  ) => {
    const previous = progressValues.get(fill) ?? -1;
    const next = updateProgress(fill, label, bar, value);
    if (fill.matches(".laolao-splash--fx .laolao-splash__progress-fill")) {
      fxOwned.add(fill);
    } else if (visual && (fxOwned.delete(fill) || next !== previous)) {
      fill.style.transform = `scaleX(${next / 100})`;
    }
    return next;
  };
  const displayedProgress: PinkieMotionApi["displayedProgress"] = (fill) => {
    let transform = "";
    try {
      transform = root.getComputedStyle?.(fill)?.transform || "";
    } catch {
      // Detached or non-element nodes have no computed style.
    }
    if (!transform || transform === "none") {
      transform = fill?.style?.transform || "";
    }
    return transformScalePercent(transform);
  };
  const animateProgress: PinkieMotionApi["animateProgress"] = (
    fill,
    label,
    bar,
    from,
    to,
    duration,
    curve = "linear",
  ) => {
    if (!fill || typeof fill.animate !== "function" || reduced()) {
      return null;
    }
    const start = clamp100(from);
    const end = Math.max(start, Math.min(100, Number(to) || 0));
    const ease = curve === "easeOutQuad" ? (x: number) => 1 - (1 - x) ** 2 : (x: number) => x;
    const frameCount = curve === "linear" ? 2 : 25;
    const frames = Array.from({ length: frameCount }, (_unused, index) => {
      const ratio = index / (frameCount - 1);
      return { offset: ratio, transform: `scaleX(${(start + (end - start) * ease(ratio)) / 100})` };
    });
    fill.style.transition = "none";
    fill.style.transform = `scaleX(${start / 100})`;
    updateProgress(fill, label, bar, start);
    return fill.animate(frames, {
      duration: Math.max(1, duration),
      easing: "linear",
      fill: "forwards",
    });
  };

  const preload: PinkieMotionApi["preload"] = (source) => {
    const cached = images.get(source);
    if (cached) {
      return cached;
    }
    let image: HTMLImageElement | null = new root.Image();
    image.decoding = "async";
    const pending = new Promise<boolean>((resolve) => {
      let done = false;
      const onLoad = () => {
        const current = image;
        if (!current) {
          finish(false);
          return;
        }
        if (current.decode) {
          current.decode().then(
            () => finish(true),
            () => finish(current.naturalWidth > 0),
          );
        } else {
          finish(current.naturalWidth > 0);
        }
      };
      const onError = () => finish(false);
      const finish = (ok: boolean): void => {
        if (done) {
          return;
        }
        done = true;
        root.clearTimeout(timer);
        if (image) {
          image.removeEventListener?.("load", onLoad);
          image.removeEventListener?.("error", onError);
          // Release the HTMLImageElement once decoded so Chromium can evict
          // unused 6 MB RGBA bitmaps from renderer/GPU memory when offscreen.
          image = null;
        }
        if (!ok) {
          images.delete(source);
        }
        resolve(ok);
      };
      const timer = root.setTimeout(() => finish(false), 10_000);
      image.addEventListener("load", onLoad);
      image.addEventListener("error", onError);
      image.src = source;
    });
    images.set(source, pending);
    return pending;
  };

  const stable: PinkieMotionApi["stable"] = (check, duration = 240) => {
    let since: number | null = null;
    return (now) => {
      if (!check()) {
        since = null;
        return false;
      }
      if (since === null) {
        since = now;
      }
      return now - since >= duration;
    };
  };
  const frames: PinkieMotionApi["frames"] = () =>
    new Promise((resolve) => {
      root.requestAnimationFrame(() => root.requestAnimationFrame(resolve));
    });

  const finishProgress: PinkieMotionApi["finishProgress"] = (fill, label, bar, duration = 300) =>
    new Promise<void>((resolve) => {
      const start = Math.max(progressValues.get(fill) ?? 0, displayedProgress(fill) ?? 0);
      if (reduced()) {
        progress(fill, label, bar, 100);
        resolve();
        return;
      }
      const animation = animateProgress(fill, label, bar, start, 100, duration, "easeOutQuad");
      let started: number | undefined;
      const tick = (now: number): void => {
        started ??= now;
        const ratio = Math.min(1, (now - started) / Math.max(1, duration));
        const value = start + (100 - start) * (1 - (1 - ratio) ** 2);
        // With a running Web Animation the bar is already moving; only the
        // label/aria value follow. Without one, drive the transform ourselves.
        progress(fill, label, bar, value, { visual: !animation });
        if (ratio === 1) {
          resolve();
        } else {
          root.requestAnimationFrame(tick);
        }
      };
      root.requestAnimationFrame(tick);
    });

  // The shell may rewrite asset URLs through this hook (set by the native host).
  const asset = (path: string): string => {
    const rewrite = root[ASSET_HOOK];
    return typeof rewrite === "function" ? String((rewrite as (p: string) => unknown)(path)) : path;
  };
  // Metre has no scene, portrait or wallpaper of its own (batch 0 placeholder only).
  const modeAssets: PinkieMotionApi["modeAssets"] = (id) =>
    id === "metre"
      ? Promise.resolve([])
      : Promise.all(
          [
            `/laolao-mode-transition-${id}.png`,
            `/laolao-mode-${id}-hd.png`,
            id === "chat" ? "/laolao-wallpaper.png" : `/laolao-wallpaper-${id}.png`,
          ].map((path) => preload(asset(path))),
        );

  const chatReady: PinkieMotionApi["chatReady"] = (id) => {
    const doc = root.document;
    // A thread containing only the user's first message has no assistant
    // portrait yet. Its decoded mode-button portrait is a valid fallback.
    const avatar = (doc.querySelector(`[data-laolao-mode-avatar="${id}"]`) ||
      doc.querySelector(`.laolao-mode-switcher[data-mode="${id}"] img`)) as HTMLImageElement | null;
    const input =
      doc.querySelector(".agent-chat__composer-combobox textarea") ||
      doc.querySelector(".agent-chat__input") ||
      doc.querySelector('textarea[placeholder], [contenteditable="true"]');
    // Missing art is not a reason to block the whole app; if an image exists,
    // wait only while it is actually loading.
    const avatarReady = !avatar || avatar.complete !== false;
    const el = doc.documentElement;
    return (
      (el.getAttribute("data-laolao-mode") === id ||
        el.getAttribute("data-laolao-mode-pending") === id) &&
      Boolean(input) &&
      !doc.querySelector(".chat-loading-skeleton") &&
      avatarReady
    );
  };
  const enter: PinkieMotionApi["enter"] = () => {
    root.document.documentElement.setAttribute("data-laolao-mode-enter", "1");
    if (state.enterTimer !== null) {
      root.clearTimeout(state.enterTimer);
    }
    state.enterTimer = root.setTimeout(() => {
      state.enterTimer = null;
      root.document.documentElement.removeAttribute("data-laolao-mode-enter");
    }, 1250);
  };

  return Object.freeze({
    progress,
    updateProgress,
    displayedProgress,
    animateProgress,
    finishProgress,
    text,
    preload,
    stable,
    frames,
    reduced,
    modeAssets,
    chatReady,
    enter,
  });
}

/**
 * Installs `window.PinkieMotion` (+ `Pinkie.motion`). Returns the API, or null
 * when a legacy `PinkieMotion` already exists or there is no document.
 */
export function installPinkieMotion(
  target: Record<string, unknown> = globalThis as Record<string, unknown>,
): PinkieMotionApi | null {
  const doc = target.document as Document | undefined;
  if (!doc) {
    return null;
  }
  const early = target.PinkieMotion as
    | (Partial<PinkieMotionApi> & { [PARSER_PROGRESS]?: ParserMotionState | true })
    | undefined;
  const parserState = early?.[PARSER_PROGRESS];
  const sharedState = isParserMotionState(parserState) ? parserState : undefined;
  const parserOwned = parserState === true || sharedState !== undefined;
  if (Object.hasOwn(target, "PinkieMotion") && !parserOwned) {
    return null;
  }
  // Reuse the parser caches themselves, rather than replaying requests or
  // resetting progress for every non-splash bar. The older progress-only
  // marker is still accepted for compatibility with an already-loaded page.
  const full = createPinkieMotion(target as MotionRoot, sharedState);
  if (parserState === true) {
    const splash = doc.getElementById("laolao-splash");
    const fill = doc.getElementById("laolao-splash-fill");
    const label = doc.getElementById("laolao-splash-percentage");
    const bar = splash?.querySelector('[role="progressbar"]') ?? null;
    const carried = bar?.getAttribute("aria-valuenow") ?? label?.textContent?.replace(/%$/, "");
    if (fill && splash?.dataset.handoffBootstrapped === "1" && carried != null) {
      full.progress(fill, label, bar, carried);
    }
  }
  if (parserOwned && early) {
    delete early[PARSER_PROGRESS];
  }
  const api = parserOwned && early ? Object.assign(early, full) : full;
  Object.defineProperty(target, "PinkieMotion", {
    get: () => api,
    // A late legacy defer assignment must not throw in strict mode or replace
    // the stateful caches that the other native motion readers already use.
    set: () => {},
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
    if (!Object.hasOwn(pinkie, "motion")) {
      Object.defineProperty(pinkie, "motion", { value: api, enumerable: true, configurable: true });
    }
  }
  return api;
}
