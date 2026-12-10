/**
 * K6: native boot for the study-game FX engine, replacing
 * `ui/injections/laolao-game-fx.js` (+ `.css`).
 *
 * The engine itself is the K6-22a port in `lib/study-game/fx.ts`; this file
 * only wires it to the page. It is published under the injection's existing
 * name `window.__pinkieGameFx` (read by the legacy settings card and the
 * study-desk game pages, which still live in injections) as a lazy,
 * write-ignoring accessor — no new global name:
 *
 * - Nothing is created until something reads the bridge, so a bare cle-core
 *   page gets no `<html data-pinkie-gamefx>`, no window listeners and no FX
 *   layer. In Pinkie mode the first reader (the settings card, a game page,
 *   or the legacy injection's own `if (window.__pinkieGameFx) return` guard)
 *   creates the engine, matching the injection's timing.
 * - cle-core's module runs before the deferred legacy scripts, so the legacy
 *   injection finds this bridge and returns. If something already owns the
 *   name, this stays inert.
 * - Signature motifs (`__pinkieGameSig`), GSAP and Three.js are resolved live,
 *   as the injection did; Three.js / addons load from the Pinkie bundle root
 *   and fall back to the engine's flat DOM mode when absent.
 */
import { createStudyGameFx } from "../../lib/study-game/fx.ts";
import type {
  GsapLike,
  StudyGameFxEngine,
  StudyGameFxOptions,
  StudyGameSigEngine,
  ThreeAddonsLike,
  ThreeLike,
} from "../../lib/study-game/types.ts";

const BRIDGE = "__pinkieGameFx";
const SIG_BRIDGE = "__pinkieGameSig";
const DESK_VENDORS = "__pinkieDeskVendors";
const READY_EVENT = "pinkie:gamefx-ready";
const THREE_FILE = "laolao-vendor-three.module.min.js";
const ADDONS_FILE = "laolao-vendor-three-addons.module.min.js";

/** The engine plus the injection's QA-only aliases used by tools/study-game. */
export type GameFxBridge = StudyGameFxEngine & {
  _forceTier: StudyGameFxEngine["forceTier"];
  _renderer: StudyGameFxEngine["getRenderer"];
  _kick: StudyGameFxEngine["kick"];
  _timeScale: StudyGameFxEngine["setTimeScale"];
};

export type GameFxTarget = {
  document?: Document;
  location?: { href: string };
  localStorage?: Storage;
  dispatchEvent?: (event: Event) => boolean;
  [key: string]: unknown;
};

export type GameFxBootOptions = {
  /** Engine factory (tests). Defaults to {@link createStudyGameFx}. */
  create?: (options: StudyGameFxOptions) => StudyGameFxEngine;
  /** Module loader for the vendored Three.js files (tests). */
  importModule?: (url: string) => Promise<unknown>;
};

let active: GameFxBridge | null = null;

/** The engine created by the native bridge, or null before first use / when inert. */
export function getGameFx(): GameFxBridge | null {
  return active;
}

function readStorage(target: GameFxTarget): Storage | undefined {
  try {
    return target.localStorage;
  } catch {
    return undefined;
  }
}

type DeskTimeline = { paused(): boolean; pause(): void; resume(): void };

/**
 * Publish `window.__pinkieGameFx`. Returns false (and changes nothing) when
 * there is no document or the name is already taken.
 */
export function installGameFx(
  target: GameFxTarget = globalThis as unknown as GameFxTarget,
  options: GameFxBootOptions = {},
): boolean {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, BRIDGE)) {
    return false;
  }
  const create = options.create ?? createStudyGameFx;
  const importModule =
    options.importModule ?? ((url: string) => import(/* @vite-ignore */ url) as Promise<unknown>);
  const base = new URL("/", target.location?.href ?? doc.baseURI).href;
  const loadVendor = <T>(file: string) =>
    importModule(base + file).then(
      (mod) => (mod as T) ?? null,
      () => null,
    );
  // The desk bundle restores the page's original GSAP after isolating its own.
  // Never borrow the page timeline or resume a replacement/previously paused one.
  let heldTimeline: DeskTimeline | undefined;
  const gsap: GsapLike = {
    globalTimeline: {
      pause: () => {
        if (heldTimeline || !doc.getElementById("pinkie-study-desk")) {
          return;
        }
        const vendors = target[DESK_VENDORS] as
          | { gsap?: { globalTimeline?: DeskTimeline } }
          | undefined;
        const timeline = vendors?.gsap?.globalTimeline;
        if (timeline?.paused() === false) {
          timeline.pause();
          heldTimeline = timeline;
        }
      },
      resume: () => {
        const timeline = heldTimeline;
        heldTimeline = undefined;
        timeline?.resume();
      },
    },
  };

  let bridge: GameFxBridge | null = null;
  const ensure = (): GameFxBridge => {
    if (bridge) {
      return bridge;
    }
    const engine = create({
      baseUrl: base,
      document: doc,
      window: target as unknown as Window,
      storage: readStorage(target),
      getSig: () => (target[SIG_BRIDGE] as StudyGameSigEngine | undefined) ?? null,
      gsap,
      loadThree: () => loadVendor<ThreeLike>(THREE_FILE),
      loadAddons: () => loadVendor<ThreeAddonsLike>(ADDONS_FILE),
      defaultShakeTarget: () =>
        doc.querySelector("#pinkie-study-desk .desk-content") ??
        doc.getElementById("pinkie-study-desk"),
    });
    bridge = {
      ...engine,
      _forceTier: engine.forceTier,
      _renderer: engine.getRenderer,
      _kick: engine.kick,
      _timeScale: engine.setTimeScale,
    };
    active = bridge;
    // Waiters such as the settings card listen for this; fire it outside the getter.
    queueMicrotask(() => target.dispatchEvent?.(new CustomEvent(READY_EVENT)));
    return bridge;
  };

  Object.defineProperty(target, BRIDGE, {
    configurable: false,
    enumerable: true,
    get: ensure,
    // Late `window.__pinkieGameFx = api` writes from the injection are ignored (#432).
    set: () => {},
  });
  return true;
}
