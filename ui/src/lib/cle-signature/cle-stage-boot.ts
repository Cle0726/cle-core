import { createCleSpaceFactory, type ThreeNamespace } from "./space.ts";
/**
 * K6 cle-stage boot: wires the C.le. signature stage (migrated in #70 from super-pinkie
 * `ui/injections/laolao-cle-stage.js` + `laolao-cle-space.js`) into the live Control UI.
 *
 * The behaviour lives in `stage-controller.ts` / `space.ts`; this file only supplies the
 * deps the injection read off `window`, each looked up on every use so a later legacy
 * helper still counts:
 * - tool kinds: `window.__pinkieToolKind` (`refine` / `ofCommand` / `ing` / `done` / `rowCallId`);
 * - tool labels: `window.__pinkieToolLabels`;
 * - image traces: `window.__pinkieToolImages.traces`;
 * - quiet hooks: `window.__pinkieQuiet` (`register` / `unregister` / `loadSignature`);
 * - pixel ratio: `window.PinkieTuning.pixelRatio`, else `min(cap, devicePixelRatio)`;
 * - reduced motion: `data-pinkie-reduce-motion`, `data-pinkie-lite`, `__pinkieMotion.reduce`
 *   or the media query (static signature only, as the injection);
 * - three.js: dynamic import of the injection site's `laolao-vendor-three.module.min.js`
 *   through `window.__pinkieAsset`, only when a run first needs the animated glyph;
 * - DOM watching: the shared `window.Pinkie.domWatch` observer on `.chat-thread-inner`
 *   (no private MutationObserver), re-attached by a 300 ms poll like the injection.
 *
 * Claims `window.__laolaoCleStage` (the injection's run-once guard, so a later legacy copy
 * stays inert) and publishes the read-only `window.__cleStage` debug bridge. Inert when a
 * legacy injection already owns the guard. Styles: `ui/src/styles/boot/659-cle-stage.css`.
 */
import {
  createCleStageController,
  type CleQuietController,
  type CleStageController,
  type CleToolKindRefiner,
  type CleToolTrace,
} from "./stage-controller.ts";

const LEGACY_KEY = "__laolaoCleStage";
const BRIDGE_KEY = "__cleStage";
const ASSET_HOOK = "__pinkieAsset";
const QUIET_KEY = "__pinkieQuiet";
const TOOL_KIND_KEY = "__pinkieToolKind";
const TOOL_LABELS_KEY = "__pinkieToolLabels";
const TOOL_IMAGES_KEY = "__pinkieToolImages";
const MOTION_KEY = "__pinkieMotion";
const THREAD_SELECTOR = ".chat-thread-inner";
const ATTACH_POLL_MS = 300;
/** Same file the injection's `laolao-cle-space.js` imported, served next to the injections. */
export const CLE_THREE_ASSET = "/laolao-vendor-three.module.min.js";

type WatchableObserverLike = {
  watch: (target: Node, options?: MutationObserverInit) => void;
  disconnect: () => void;
};

type DomWatchLike = {
  createObserver?: (callback: MutationCallback) => WatchableObserverLike;
  poll?: (handler: () => void, ms: number) => unknown;
};

export type CleStageTarget = Record<string, unknown> & {
  document?: Document;
  devicePixelRatio?: number;
  matchMedia?: (query: string) => MediaQueryList;
  addEventListener?: (type: string, listener: () => void) => void;
  Pinkie?: { domWatch?: DomWatchLike };
  PinkieTuning?: { pixelRatio?: (cap?: number) => number };
  __pinkieQuiet?: CleQuietController;
  __pinkieToolKind?: CleToolKindRefiner;
  __pinkieToolLabels?: Readonly<Record<string, string>>;
  __pinkieToolImages?: { traces?: Readonly<Record<string, CleToolTrace>> };
  __pinkieMotion?: { reduce?: boolean };
  __pinkieAsset?: (path: string) => unknown;
};

export interface CleStageBootOptions {
  /** Replaces the dynamic three.js import (tests, pr-shots). */
  loadThree?: () => Promise<ThreeNamespace | null> | ThreeNamespace | null;
}

/** `window.__pinkieToolKind`, method by method, resolved at call time. */
export function liveRefiner(target: CleStageTarget): CleToolKindRefiner {
  const pick = <K extends keyof CleToolKindRefiner>(key: K): CleToolKindRefiner[K] => {
    const tk = target[TOOL_KIND_KEY];
    const fn = tk?.[key];
    return typeof fn === "function" ? (fn.bind(tk) as CleToolKindRefiner[K]) : undefined;
  };
  return {
    get refine() {
      return pick("refine");
    },
    get ofCommand() {
      return pick("ofCommand");
    },
    get ing() {
      return pick("ing");
    },
    get done() {
      return pick("done");
    },
    get rowCallId() {
      return pick("rowCallId");
    },
  };
}

/** `window.__pinkieToolLabels` as a record read through on every key / lookup. */
export function liveLabels(target: CleStageTarget): Readonly<Record<string, string>> {
  const labels = (): Readonly<Record<string, string>> => {
    const value = target[TOOL_LABELS_KEY];
    return value && typeof value === "object" ? value : {};
  };
  return new Proxy({} as Record<string, string>, {
    get: (_t, key) => (typeof key === "string" ? labels()[key] : undefined),
    has: (_t, key) => typeof key === "string" && Object.hasOwn(labels(), key),
    ownKeys: () => Object.keys(labels()),
    getOwnPropertyDescriptor: (_t, key) =>
      typeof key === "string" && Object.hasOwn(labels(), key)
        ? { value: labels()[key], enumerable: true, configurable: true, writable: false }
        : undefined,
  });
}

/** `window.__pinkieQuiet`, resolved at call time (it belongs to another injection). */
function liveQuiet(target: CleStageTarget): CleQuietController {
  return {
    register: (id, hooks) => target[QUIET_KEY]?.register?.(id, hooks),
    unregister: (id) => target[QUIET_KEY]?.unregister?.(id),
    loadSignature: () => target[QUIET_KEY]?.loadSignature?.(),
  };
}

function resolveAsset(target: CleStageTarget, path: string): string {
  const rewrite = target[ASSET_HOOK];
  return typeof rewrite === "function" ? String(rewrite(path)) : path;
}

/** Installs and starts the C.le. stage. Returns null without a document or when legacy owns it. */
export function installCleStage(
  target: CleStageTarget = globalThis as unknown as CleStageTarget,
  options: CleStageBootOptions = {},
): CleStageController | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, LEGACY_KEY)) {
    return null;
  }
  Object.defineProperty(target, LEGACY_KEY, {
    value: true,
    writable: false,
    enumerable: true,
    configurable: true,
  });
  const win = target as unknown as Window;
  const root = doc.documentElement;
  const loadThree =
    options.loadThree ??
    (() =>
      import(/* @vite-ignore */ resolveAsset(target, CLE_THREE_ASSET)) as Promise<ThreeNamespace>);

  const controller = createCleStageController({
    doc,
    win,
    toolKindRefine: liveRefiner(target),
    toolLabels: liveLabels(target),
    toolImageTraces: () => target[TOOL_IMAGES_KEY]?.traces ?? null,
    quietController: liveQuiet(target),
    pixelRatio: (cap) => {
      const tuned = target.PinkieTuning?.pixelRatio;
      return typeof tuned === "function"
        ? tuned(cap)
        : Math.min(cap, Number(target.devicePixelRatio) || 1);
    },
    reducedMotion: () =>
      root.hasAttribute("data-pinkie-reduce-motion") ||
      root.hasAttribute("data-pinkie-lite") ||
      Boolean(target[MOTION_KEY]?.reduce) ||
      Boolean(target.matchMedia?.("(prefers-reduced-motion: reduce)").matches),
    spaceLoader: createCleSpaceFactory(loadThree),
  });

  Object.defineProperty(target, BRIDGE_KEY, {
    value: Object.freeze({
      get run() {
        return controller.run;
      },
      get steps() {
        return controller.steps;
      },
      get space() {
        return controller.space;
      },
      get args() {
        return controller.args;
      },
    }),
    writable: false,
    enumerable: true,
    configurable: true,
  });

  controller.start();

  // History re-renders swap cards inside the thread: rescan on its child / data-live changes.
  const domWatch = target.Pinkie?.domWatch;
  const observer = domWatch?.createObserver?.(() => controller.schedule()) ?? null;
  let host: Element | null = null;
  const attach = (): void => {
    if (controller.disposed) {
      return;
    }
    const next = doc.querySelector(THREAD_SELECTOR);
    if (next === host) {
      return;
    }
    observer?.disconnect();
    host = next;
    if (next) {
      observer?.watch(next, {
        childList: true,
        attributes: true,
        attributeFilter: ["data-live", "class"],
      });
    }
    controller.schedule();
  };
  const pollHandle = domWatch?.poll?.(attach, ATTACH_POLL_MS) as
    | { stop?: () => void }
    | null
    | undefined;
  attach();
  target.addEventListener?.("pagehide", () => observer?.disconnect());
  const disposeController = controller.dispose;
  controller.dispose = () => {
    if (typeof pollHandle?.stop === "function") {
      pollHandle.stop();
    }
    observer?.disconnect();
    host = null;
    disposeController();
  };
  return controller;
}
