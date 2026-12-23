/**
 * K6-20 buddy-rig boot: native replacement for super-pinkie
 * `ui/injections/laolao-buddy-rig.js` (the WebGL "活气" mesh that makes the
 * composer buddy breathe, blink, nod and hop).
 *
 * Publishes `window.__pinkieBuddyRig` with the legacy contract
 * `{ prepare, analyse, attach, warm, GRID_X, GRID_Y }`, which
 * `laolao-companion.js` (`attach` / `warm`) and `laolao-game-form-stage.js`
 * (`prepare`, reading `W` / `H` / `eyes` / `head` / `weights` / `mask` / `img`)
 * still call. One native image cache backs `prepare`, `warm` and every rig
 * `attach` creates, so each picture is analysed once, like the injection.
 *
 * Like the injection, the rig follows `window.PinkieTuning.pixelRatio(2)` when
 * present and pauses while `window.__pinkieRest.rest` is set; `attach` returns
 * null under reduced motion or without WebGL so callers keep the static image.
 *
 * Inert when the global is already owned (the legacy injection loaded first);
 * the injection itself returns early once this boot owns it, so exactly one
 * implementation is ever live. The property stays writable and configurable
 * (see #427): only the published object is frozen.
 */
import {
  analyseBuddyImage,
  attachBuddyRig,
  BUDDY_RIG_GRID_X,
  BUDDY_RIG_GRID_Y,
  createBuddyRigImageCache,
  type BuddyRigAnalysis,
  type BuddyRigHandle,
  type BuddyRigPreparedImage,
} from "./buddy-rig.ts";

export const BUDDY_RIG_KEY = "__pinkieBuddyRig";
/** Legacy rest-mode flag: `{ rest: boolean }` while the buddy naps. */
export const PINKIE_REST_KEY = "__pinkieRest";

/** Native analysis plus the legacy `W` / `H` size names. */
export type LegacyBuddyAnalysis = BuddyRigAnalysis & { readonly W: number; readonly H: number };
export type LegacyBuddyPreparedImage = BuddyRigPreparedImage & {
  readonly W: number;
  readonly H: number;
};

/** The `window.__pinkieBuddyRig` contract of `laolao-buddy-rig.js`. */
export interface BuddyRigGlobal {
  readonly prepare: (src: string) => Promise<LegacyBuddyPreparedImage>;
  readonly analyse: (img: HTMLImageElement) => LegacyBuddyAnalysis;
  readonly attach: (figure: HTMLElement) => BuddyRigHandle | null;
  readonly warm: (srcs: readonly string[]) => void;
  readonly GRID_X: number;
  readonly GRID_Y: number;
}

export interface BuddyRigBoot {
  readonly api: BuddyRigGlobal;
  /** Removes the global (if still ours) and drops the shared image cache. */
  dispose(): void;
}

/** Test seams; production uses the native defaults. */
export interface InstallBuddyRigOptions {
  readonly loadImage?: (src: string) => Promise<HTMLImageElement>;
  readonly analyse?: (img: HTMLImageElement) => BuddyRigAnalysis;
  readonly getWebGLContext?: (canvas: HTMLCanvasElement) => WebGLRenderingContext | null;
}

type RigTarget = Record<string, unknown> & {
  document?: Document;
  devicePixelRatio?: number;
  PinkieTuning?: { pixelRatio?: (cap: number) => number } | null;
};

function withLegacySize(analysis: BuddyRigAnalysis): LegacyBuddyAnalysis {
  return { ...analysis, W: analysis.width, H: analysis.height };
}

/** Installs the rig global. Returns the boot, or null (no document / already owned). */
export function installBuddyRig(
  target: RigTarget = globalThis as unknown as RigTarget,
  options: InstallBuddyRigOptions = {},
): BuddyRigBoot | null {
  const doc = target.document;
  if (
    !doc ||
    target[BUDDY_RIG_KEY] ||
    Array.from(doc.querySelectorAll<HTMLScriptElement>('script[src*="/laolao-buddy-rig.js"]')).some(
      (script) => script.type.toLowerCase() !== "application/x-pinkie-legacy",
    )
  ) {
    return null;
  }
  const win = target as unknown as Window;
  const analyseNative = options.analyse ?? ((img: HTMLImageElement) => analyseBuddyImage(img, doc));
  const analyse = (img: HTMLImageElement): LegacyBuddyAnalysis =>
    withLegacySize(analyseNative(img));
  const cache = createBuddyRigImageCache({
    document: doc,
    window: win,
    loadImage: options.loadImage,
    analyse,
  });
  // The cache spreads `analyse(img)` into each prepared image, so `W` / `H` ride along.
  const prepare = (src: string) => cache.prepare(src) as Promise<LegacyBuddyPreparedImage>;
  const getPixelRatio = (cap: number): number => {
    const tuned = target.PinkieTuning?.pixelRatio;
    return typeof tuned === "function" ? tuned(cap) : Math.min(cap, target.devicePixelRatio || 1);
  };
  const isResting = (): boolean =>
    Boolean((target[PINKIE_REST_KEY] as { rest?: unknown } | null | undefined)?.rest);

  const rigs = new Set<BuddyRigHandle>();
  let disposed = false;
  const api: BuddyRigGlobal = Object.freeze({
    prepare,
    analyse,
    attach: (figure: HTMLElement) => {
      if (disposed) {
        return null;
      }
      const rig = attachBuddyRig(figure, {
        document: doc,
        window: win,
        prepareImage: prepare,
        getPixelRatio,
        isResting,
        getWebGLContext: options.getWebGLContext,
      });
      if (rig) {
        const destroy = rig.destroy.bind(rig);
        rig.destroy = () => {
          rigs.delete(rig);
          destroy();
        };
        rigs.add(rig);
      }
      return rig;
    },
    warm: (srcs: readonly string[]) => {
      if (!disposed) {
        cache.warm(srcs);
      }
    },
    GRID_X: BUDDY_RIG_GRID_X,
    GRID_Y: BUDDY_RIG_GRID_Y,
  });
  Object.defineProperty(target, BUDDY_RIG_KEY, {
    value: api,
    writable: true,
    enumerable: true,
    configurable: true,
  });

  return {
    api,
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      rigs.forEach((rig) => rig.destroy());
      if (target[BUDDY_RIG_KEY] === api) {
        delete target[BUDDY_RIG_KEY];
      }
      cache.destroy();
    },
  };
}
