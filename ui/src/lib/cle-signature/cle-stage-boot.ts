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
import { CLE_MARK_SVG, CLE_MARK_SVG_DATA_URI } from "./mark-svg.ts";
import { CLE_SIGNATURE } from "./signature-geometry.ts";
import {
  createCleSpaceFactory,
  type CleSpaceFactoryOptions,
  type CleSpaceInstance,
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
    options?: { always?: boolean },
  ) => { disconnect?: () => void } | null | undefined;
}

function asObject(value: unknown): Record<string, unknown> | null | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  return typeof value === "object" ? (value as Record<string, unknown>) : null;
}

const PRODUCT_SPACE = "./laolao-cle-space.js";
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

type ProductSpaceModule = {
  CleSpace: new (host: HTMLElement, options: CleSpaceFactoryOptions) => CleSpaceInstance;
};

const importProductSpace = (url: string): Promise<ProductSpaceModule> =>
  import(/* @vite-ignore */ url);

/** Only import the old helper while the Product manifest actually ships it.
 * Both consumers then get the very same ESM constructor. With the helper
 * retired (or in standalone Core), share the native CleSpace constructor. */
export function createCleStageSpaceFactory(
  target: CleStageTarget,
  {
    loadThree = createCleStageThreeLoader(target),
    importSpace = importProductSpace,
    prepare,
  }: {
    loadThree?: ThreeLoader;
    importSpace?: typeof importProductSpace;
    prepare?: () => Promise<void>;
  } = {},
) {
  const createNative = createCleSpaceFactory(
    prepare
      ? async () => {
          await prepare();
          return await loadThree();
        }
      : loadThree,
  );
  return async (
    host: HTMLElement,
    options: CleSpaceFactoryOptions,
  ): Promise<CleSpaceInstance | null> => {
    const manifest = asObject(Reflect.get(target, "__pinkieAssetManifest"));
    if (
      target.THREE ||
      typeof Reflect.get(target, "__pinkieLoadThree") === "function" ||
      !manifest ||
      !Object.hasOwn(manifest, "laolao-cle-space.js")
    ) {
      return createNative(host, options);
    }
    const url = productAssetUrl(target, PRODUCT_SPACE);
    if (!url) {
      return null;
    }
    try {
      await prepare?.();
      const module = await importSpace(url.href);
      return new module.CleSpace(host, options);
    } catch {
      // No second renderer or unversioned helper on a failed Product import.
      return null;
    }
  };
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
      if (typeof fn === "function") {
        return fn(maxRatio);
      }
      return Math.min(target.devicePixelRatio || 1, maxRatio);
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
    createSpaceFactory: (loadThree?: ThreeLoader) =>
      createCleStageSpaceFactory(target, { loadThree }),
  });

  controller.start();

  const domWatch = asObject(pinkie.domWatch) as DomWatchLike | undefined;
  const watchHandle = domWatch?.watch?.(".chat-thread-inner", () => controller.schedule(), {
    always: true,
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
