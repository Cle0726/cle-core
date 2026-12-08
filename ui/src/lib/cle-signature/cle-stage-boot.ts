/**
 * K6 cle-stage boot: wires the C.le. signature step line (`cle-signature/`, migrated
 * by #70 from super-pinkie `laolao-cle-stage.js` + `laolao-cle-space.js` +
 * `laolao-cle-ink.js` + `laolao-cle-forms.js` + `laolao-cle-kit.js`) into the live
 * Control UI. Until now the module family had no production importer.
 *
 * Same live wiring as the injection:
 * - one shared guard, `window.__laolaoCleStage`: whichever side boots first owns
 *   the step line and the other stays inert (the injection checks
 *   `if (!window.__laolaoCleStage)`), so the two never run together;
 * - a mutation observer on `.chat-thread-inner` (`childList` + `data-live` /
 *   `class` attributes) re-attached by a 300 ms poll, both from the native
 *   dom-watch helpers, schedules the controller's scan;
 * - `__pinkieToolKind`, `__pinkieToolLabels`, `__pinkieToolImages` and
 *   `__pinkieQuiet` are read lazily on every use, never written, so providers
 *   that install later still apply;
 * - the WebGL signature loads three.js from the shell's vendor copy only when
 *   `__pinkieAsset` is present; otherwise only the static glyph is drawn (the
 *   controller already falls back to it when the loader yields null).
 *
 * Publishes the controller as `Pinkie.cleStage` and keeps the injection's
 * `window.__cleStage` debug view (`run` / `steps` / `space` / `args`). Styles live
 * in `styles/cle-stage.css` (imported from styles.css).
 */
import { createObserver, poll } from "../dom-watch/dom-watch.ts";
import { createCleSpaceFactory, type ThreeNamespace } from "./space.ts";
import {
  createCleStageController,
  type CleQuietController,
  type CleStageController,
  type CleToolKindRefiner,
  type CleToolTrace,
} from "./stage-controller.ts";

export const CLE_STAGE_GUARD_KEY = "__laolaoCleStage";
export const CLE_STAGE_DEBUG_KEY = "__cleStage";
export const CLE_STAGE_THREE_ASSET = "/laolao-vendor-three.module.min.js";
export const CLE_STAGE_ATTACH_MS = 300;
const THREAD_SELECTOR = ".chat-thread-inner";
const TOOL_KIND_KEY = "__pinkieToolKind";
const TOOL_LABELS_KEY = "__pinkieToolLabels";
const TOOL_IMAGES_KEY = "__pinkieToolImages";
const QUIET_KEY = "__pinkieQuiet";
const ASSET_KEY = "__pinkieAsset";

export type CleStageTarget = Record<string, unknown> & {
  document?: Document;
};

export interface CleStageBootDeps {
  /** Dynamic import used for the three.js vendor module (tests inject a fake). */
  importModule?: (url: string) => Promise<unknown>;
}

type AnyFn = (...args: never[]) => unknown;

function asObject(value: unknown): Record<string, unknown> | null | undefined {
  if (value === null || value === undefined) {
    return value;
  }
  return typeof value === "object" || typeof value === "function"
    ? (value as Record<string, unknown>)
    : null;
}

/** Refiner whose methods are looked up on `__pinkieToolKind` at call time; a missing
 * provider or method reads as undefined so the controller keeps its own fallback. */
export function createLazyToolKind(target: CleStageTarget): CleToolKindRefiner {
  const method = <T extends AnyFn>(name: string): T | undefined => {
    const provider = asObject(target[TOOL_KIND_KEY]);
    const fn = provider?.[name];
    return typeof fn === "function" ? ((fn as AnyFn).bind(provider) as T) : undefined;
  };
  return {
    get refine() {
      return method<NonNullable<CleToolKindRefiner["refine"]>>("refine");
    },
    get ofCommand() {
      return method<NonNullable<CleToolKindRefiner["ofCommand"]>>("ofCommand");
    },
    get ing() {
      return method<NonNullable<CleToolKindRefiner["ing"]>>("ing");
    },
    get done() {
      return method<NonNullable<CleToolKindRefiner["done"]>>("done");
    },
    get rowCallId() {
      return method<NonNullable<CleToolKindRefiner["rowCallId"]>>("rowCallId");
    },
  };
}

/** Read-only view of `__pinkieToolLabels` that follows later replacements. */
export function createLazyToolLabels(target: CleStageTarget): Readonly<Record<string, string>> {
  const source = (): Record<string, string> => {
    const labels = asObject(target[TOOL_LABELS_KEY]);
    return (labels ?? {}) as Record<string, string>;
  };
  const owns = (key: string | symbol): key is string =>
    typeof key === "string" && Object.hasOwn(source(), key);
  return new Proxy({} as Record<string, string>, {
    get: (_, key) => (owns(key) ? source()[key] : undefined),
    has: (_, key) => owns(key),
    ownKeys: () => Object.keys(source()),
    getOwnPropertyDescriptor: (_, key) =>
      owns(key)
        ? { value: source()[key], enumerable: true, configurable: true, writable: false }
        : undefined,
  });
}

export function createLazyQuiet(target: CleStageTarget): CleQuietController {
  const quiet = () => asObject(target[QUIET_KEY]);
  return {
    register: (id, hooks) => {
      const q = quiet();
      const register = q?.register;
      if (typeof register !== "function") {
        return undefined;
      }
      const unsub = (register as AnyFn as CleQuietController["register"]).call(q, id, hooks);
      return typeof unsub === "function" ? unsub : undefined;
    },
    loadSignature: () => {
      const q = quiet();
      const load = q?.loadSignature;
      return typeof load === "function"
        ? (load as AnyFn as () => Promise<void> | void).call(q)
        : undefined;
    },
  };
}

export function createThreeLoader(
  target: CleStageTarget,
  doc: Document,
  importModule: (url: string) => Promise<unknown>,
): () => Promise<ThreeNamespace | null> {
  return async () => {
    const asset = target[ASSET_KEY];
    if (typeof asset !== "function") {
      return null;
    }
    const raw = (asset as (path: string) => unknown)(CLE_STAGE_THREE_ASSET);
    if (typeof raw !== "string" || !raw) {
      return null;
    }
    const mod = await importModule(new URL(raw, doc.baseURI).href);
    return (asObject(mod) as ThreeNamespace | null | undefined) ?? null;
  };
}

const defaultImport = (url: string): Promise<unknown> => import(/* @vite-ignore */ url);

/** Boots the step line. Returns the controller, or null (no document / already owned). */
export function installCleStage(
  target: CleStageTarget = globalThis as unknown as CleStageTarget,
  deps: CleStageBootDeps = {},
): CleStageController | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn === null) {
    return null;
  }
  if (target[CLE_STAGE_GUARD_KEY] || pinkieIn?.cleStage) {
    return null;
  }
  target[CLE_STAGE_GUARD_KEY] = true;

  const win = target as unknown as Window;
  const controller = createCleStageController({
    doc,
    win,
    toolKindRefine: createLazyToolKind(target),
    toolLabels: createLazyToolLabels(target),
    toolImageTraces: () => {
      const traces = asObject(asObject(target[TOOL_IMAGES_KEY])?.traces);
      return (traces ?? null) as Readonly<Record<string, CleToolTrace>> | null;
    },
    quietController: createLazyQuiet(target),
    spaceLoader: createCleSpaceFactory(
      createThreeLoader(target, doc, deps.importModule ?? defaultImport),
    ),
  });

  const pinkie = pinkieIn ?? {};
  if (pinkie !== pinkieIn) {
    target.Pinkie = pinkie;
  }
  pinkie.cleStage = controller;
  target[CLE_STAGE_DEBUG_KEY] = {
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
  };

  controller.start();

  const observer = createObserver(() => controller.schedule());
  let host: Element | null = null;
  const attach = (): void => {
    const next = doc.querySelector(THREAD_SELECTOR);
    if (next === host) {
      return;
    }
    observer.disconnect();
    host = next;
    if (next) {
      observer.watch(next, {
        childList: true,
        attributes: true,
        attributeFilter: ["data-live", "class"],
      });
    }
    controller.schedule();
  };
  poll(attach, CLE_STAGE_ATTACH_MS);
  attach();
  const addListener = (target as { addEventListener?: Window["addEventListener"] })
    .addEventListener;
  addListener?.call(target, "pagehide", () => observer.disconnect());
  return controller;
}
