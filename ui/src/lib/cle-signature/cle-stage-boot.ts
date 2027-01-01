/**
 * K6 cle-stage boot: installs the native C.le. work-process stage controller
 * (`stage-controller.ts`, `space.ts`, `ink.ts`, `classic.ts`, `forms.ts`,
 * `kit.ts`, `steps.ts`, `mark-svg.ts`), replacing super-pinkie
 * `ui/injections/laolao-cle-stage.js` and its helper family.
 *
 * Publishes the legacy `window.__cleStage` facade (`{ run, steps, space, args }`)
 * and `window.Pinkie.cleStage`. Defers until DOMContentLoaded (or window load
 * fallback; "complete" decides immediately) so any legacy `<script defer>`
 * injection runs first; when `__cleStage` or `Pinkie.cleStage` is already owned,
 * stays 100% inert.
 */
import { TOOL_LABELS } from "../../pages/chat/phrases.ts";
import { CLE_ANIMATION } from "./animation-api.ts";
import { CLE_MARK_SVG, CLE_MARK_SVG_DATA_URI } from "./mark-svg.ts";
import { CLE_SIGNATURE, prepareSignatureSamples } from "./signature-geometry.ts";
import {
  createCleSpaceFactory,
  resolveClePixelRatio,
  type ThreeLoader,
  type ThreeNamespace,
} from "./space.ts";
import {
  createCleStageController,
  type CleQuietController,
  type CleStageController,
  type CleToolKindRefineFn,
  type CleToolKindRefiner,
  type CleToolTrace,
} from "./stage-controller.ts";

export type CleStageTarget = Record<string, unknown> & {
  document?: Document;
  devicePixelRatio?: number;
  addEventListener?: (
    type: string,
    listener: () => void,
    options?: AddEventListenerOptions,
  ) => void;
};

export interface StartCleStageOptions {
  loadThree?: ThreeLoader;
  eagerLoadSpace?: boolean;
}

interface MotionBridgeLike {
  reduced?: () => boolean;
}

interface DomWatchLike {
  watch?: (
    selector: string,
    handler: () => void,
    options?: { always?: boolean; attributes?: boolean; characterData?: boolean },
  ) => { disconnect?: () => void } | null | undefined;
}

function asObject(value: unknown): Record<string, unknown> | null | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  return typeof value === "object" ? (value as Record<string, unknown>) : null;
}

const THREE_VENDOR = "./laolao-vendor-three.module.min.js";

function productAssetUrl(target: CleStageTarget, path: string): URL | null {
  try {
    const doc = target.document;
    if (!doc?.baseURI) {
      return null;
    }
    const base = new URL("/", doc.location?.href ?? doc.baseURI);
    const asset = Reflect.get(target, "__pinkieAsset");
    const url = new URL(typeof asset === "function" ? String(asset(path)) : path, base);
    return url.origin === base.origin &&
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      url.pathname === new URL(path, base).pathname
      ? url
      : null;
  } catch {
    return null;
  }
}

type ThreeImporter = (url: string) => Promise<ThreeNamespace>;
const importPackagedThree: ThreeImporter = async (url) =>
  (await import(/* @vite-ignore */ url)) as ThreeNamespace;

type ThreeCache = {
  host: Map<ThreeLoader, Promise<ThreeNamespace | null>>;
  vendor: Map<ThreeImporter, Map<string, Promise<ThreeNamespace | null>>>;
};
/** The legacy stage and Metre engine imported one content-hashed ESM module.
 * Share the native module load too, without sharing WebGL renderer instances.
 * The weak target scope keeps different page hosts and their overrides separate. */
const threeCaches = new WeakMap<CleStageTarget, ThreeCache>();

function cachedThree<K>(
  cache: Map<K, Promise<ThreeNamespace | null>>,
  key: K,
  load: ThreeLoader,
): Promise<ThreeNamespace | null> {
  const existing = cache.get(key);
  if (existing) {
    return existing;
  }
  const pending = Promise.resolve()
    .then(load)
    .catch(() => null)
    .then((module) => {
      if (!module && cache.get(key) === pending) {
        cache.delete(key);
      }
      return module ?? null;
    });
  cache.set(key, pending);
  return pending;
}

export function createCleStageThreeLoader(
  target: CleStageTarget,
  importThree: ThreeImporter = importPackagedThree,
): ThreeLoader {
  let cache = threeCaches.get(target);
  if (!cache) {
    cache = { host: new Map(), vendor: new Map() };
    threeCaches.set(target, cache);
  }
  const shared = cache;
  return async () => {
    const existing = Reflect.get(target, "THREE") as ThreeNamespace | undefined;
    if (existing) {
      return existing;
    }
    const loader = Reflect.get(target, "__pinkieLoadThree") as ThreeLoader | undefined;
    if (typeof loader === "function") {
      return await cachedThree(shared.host, loader, loader);
    }
    // Product's CleSpace statically imports a bare sibling. An asset stamp on
    // Three itself would create a second ESM namespace and renderer class.
    try {
      const url = productAssetUrl(target, THREE_VENDOR);
      if (!url) {
        return null;
      }
      url.search = "";
      url.hash = "";
      let urls = shared.vendor.get(importThree);
      if (!urls) {
        urls = new Map();
        shared.vendor.set(importThree, urls);
      }
      return await cachedThree(urls, url.href, () => importThree(url.href));
    } catch {
      return null;
    }
  };
}

/** Stage and Metre share the native constructor, regardless of an obsolete
 * Product manifest entry. A retained helper must not become a second loader.
 * Only the local Three vendor module (or explicit host bridge) is imported. */
export function createCleStageSpaceFactory(
  target: CleStageTarget,
  {
    loadThree = createCleStageThreeLoader(target),
    prepare,
  }: {
    loadThree?: ThreeLoader;
    prepare?: () => Promise<void>;
  } = {},
) {
  return createCleSpaceFactory(
    prepare
      ? async () => {
          await prepare();
          return await loadThree();
        }
      : loadThree,
  );
}

/** Installs now. Returns null without a DOM or when `__cleStage` / `Pinkie.cleStage` is already owned. */
export function startCleStage(
  target: CleStageTarget = globalThis as unknown as CleStageTarget,
  options: StartCleStageOptions = {},
): CleStageController | null {
  const doc = target.document;
  if (!doc?.documentElement) {
    return null;
  }
  if (Reflect.get(target, "__cleStage") || Reflect.get(target, "__laolaoCleStage")) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn === null || pinkieIn?.cleStage) {
    return null;
  }

  const win = target as unknown as Window;
  const quiet = Reflect.get(target, "__pinkieQuiet") as CleQuietController | undefined;
  const spaceLoader = createCleStageSpaceFactory(target, { loadThree: options.loadThree });

  const controller = createCleStageController({
    doc,
    win,
    storage: (() => {
      try {
        return (target.localStorage as Pick<Storage, "getItem" | "setItem"> | undefined) ?? null;
      } catch {
        return null;
      }
    })(),
    signature: CLE_SIGNATURE,
    getToolKindRefine: () =>
      Reflect.get(target, "__pinkieToolKind") as
        | CleToolKindRefiner
        | CleToolKindRefineFn
        | undefined,
    getToolLabels: () =>
      (Reflect.get(target, "__pinkieToolLabels") as Readonly<Record<string, string>> | undefined) ??
      TOOL_LABELS,
    toolImageTraces: () => {
      // The published bridge is session-scoped: an empty map is authoritative.
      // Only fall back when its traces are absent, never merge stale legacy IDs.
      const traces = asObject(Reflect.get(target, "__pinkieToolImages"))?.traces;
      return (
        ((asObject(traces) ?? asObject(Reflect.get(target, "__laolaoToolImageTraces"))) as
          | Readonly<Record<string, CleToolTrace>>
          | undefined) ?? null
      );
    },
    pixelRatio: (maxRatio) => {
      const fn = Reflect.get(target, "__pinkiePixelRatio") as ((max: number) => number) | undefined;
      return resolveClePixelRatio(typeof fn === "function" ? fn : undefined, target, maxRatio);
    },
    reducedMotion: () => {
      const motion = Reflect.get(target, "__pinkieMotion") as MotionBridgeLike | undefined;
      if (typeof motion?.reduced === "function") {
        return Boolean(motion.reduced());
      }
      return doc.documentElement.hasAttribute("data-pinkie-reduce-motion");
    },
    quietController: quiet ?? null,
    spaceLoader,
    isMetreMode: () => doc.documentElement.getAttribute("data-laolao-mode") === "metre",
    eagerLoadSpace: options.eagerLoadSpace ?? false,
  });

  const legacyFacade = {
    get run() {
      return controller.run;
    },
    get steps() {
      return controller.steps;
    },
    get space() {
      return controller.space;
    },
    args: controller.args,
  };
  // The original module checks this marker before attaching its listeners.
  Reflect.set(target, "__laolaoCleStage", true);
  Reflect.set(target, "__cleStage", legacyFacade);

  const pinkie = pinkieIn ?? {};
  if (!pinkieIn) {
    target.Pinkie = pinkie;
  }
  pinkie.cleStage = Object.freeze({
    controller,
    markSvg: CLE_MARK_SVG,
    markSvgDataUri: CLE_MARK_SVG_DATA_URI,
    animation: CLE_ANIMATION,
    createSpaceFactory: (loadThree?: ThreeLoader) =>
      createCleStageSpaceFactory(target, { loadThree }),
  });

  controller.start();

  // WebView2 can spend most of the first tool frame sampling the two ink
  // paths. Use spare time only; the normal synchronous path remains available.
  const windowsWebView =
    doc.documentElement.dataset.pinkiePlatform === "windows" ||
    (target as { chrome?: { webview?: unknown } }).chrome?.webview !== undefined;
  if (windowsWebView && typeof win.requestIdleCallback === "function") {
    const samples = prepareSignatureSamples(doc);
    const warm = (idle: IdleDeadline) => {
      if (controller.disposed || doc.hidden) {
        return;
      }
      const end = performance.now() + 4;
      try {
        while (idle.timeRemaining() > 1 && performance.now() < end) {
          if (samples.next().done) {
            return;
          }
        }
      } catch {
        // Detached SVG measurement is optional; measure on demand instead.
        return;
      }
      win.requestIdleCallback(warm);
    };
    win.requestIdleCallback(warm);
  }

  const domWatch = asObject(pinkie.domWatch) as DomWatchLike | undefined;
  const watchHandle = domWatch?.watch?.(".chat-thread-inner", () => controller.schedule(), {
    always: true,
    attributes: false,
    characterData: false,
  });
  if (watchHandle?.disconnect) {
    target.addEventListener?.("pagehide", () => watchHandle.disconnect?.(), { once: true });
  }

  return controller;
}

/** Boot entry: defers until DOMContentLoaded/load unless `readyState === "complete"`. */
export function installCleStage(
  target: CleStageTarget = globalThis as unknown as CleStageTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startCleStage(target);
    return;
  }
  const start = () => {
    startCleStage(target);
  };
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  target.addEventListener?.("load", start, { once: true });
}
