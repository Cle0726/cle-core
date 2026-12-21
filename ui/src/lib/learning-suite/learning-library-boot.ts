/**
 * K6 learning-library boot: native replacement for super-pinkie
 * `ui/injections/laolao-learning-library.js` (+ `.css`).
 *
 * The injection is the learning bookshelf (drawer, search, web clipping, PDF / EPUB import by
 * picker or drag-and-drop) and the companion split reader (pdf.js canvas + text layer, EPUB
 * sections, quote highlighting, reading progress, chapter companion, selection actions), plus
 * the 「资料」 entry in the composer and `#learning-book=` links. `library.ts` (#72) was a
 * simplified rewrite (gateway HTML only, no pdf.js, no EPUB, no import); the injection is ported
 * section by section in `library-view.ts`, which reuses the pure helpers from `library.ts`.
 * This boot wires it to the page:
 *
 * - gateway `__laolaoSidebar.gwRequest` and study desk `__pinkieStudyDesk`, read on every call
 *   (never written);
 * - vendor modules `/laolao-vendor-pdf*.{js,mjs}` / `/laolao-vendor-epub.mjs` are still served by
 *   super-pinkie and loaded at runtime (like `laolao-vendor-fileicons/` in workbench-scm-ext),
 *   through `__pinkieAsset` when present;
 * - the 1.2 s reconcile tick goes to `__pinkieQuiet.interval` when it is there (suspended in
 *   Metre, as the injection did), else the shared `Pinkie.domWatch.poll`, else `setInterval`.
 *
 * Publishes `Pinkie.learning.library` (`shelf`, `open`, `closeReader`, `chooseFile`, `importFile`,
 * `saveSelection`, `askSelection`, `selectionSource`, `highlight`, `go`, `state`, as the injection
 * exposed them). `window.__pinkieLibrary` is only read, never written: when it is already there
 * (or the slot is taken) this boot is inert; it starts once every deferred script has run
 * (DOMContentLoaded / load) and steps aside on the next tick if the legacy injection turns up.
 * Page styles are not in cle-core yet: super-pinkie keeps loading laolao-learning-library.css
 * until laolao-theme.css is migrated (coordinator ruling (a), see the PR body).
 * The namespace slot is writable so a legacy script loaded later can still assign it.
 */
import { nativeGameHost } from "../study-desk/game-host.ts";
import { createLearningLibrary, type LearningLibraryApi } from "./library-view.ts";

type AnyRecord = Record<string, unknown>;
type Request = (method: string, params?: unknown, timeoutMs?: number) => Promise<unknown>;

export type LearningLibraryBridge = Omit<LearningLibraryApi, "start" | "stop"> & {
  dispose: () => void;
};

type LearningLibraryTarget = AnyRecord & {
  document?: Document;
  addEventListener?: Window["addEventListener"];
  removeEventListener?: Window["removeEventListener"];
  crypto?: { randomUUID?: () => string; subtle?: SubtleCrypto };
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
};

const LEGACY_KEY = "__pinkieLibrary";
const SIDEBAR_KEY = "__laolaoSidebar";
const STUDY_DESK_KEY = "__pinkieStudyDesk";
const ASSET_KEY = "__pinkieAsset";
const QUIET_KEY = "__pinkieQuiet";

function asObject(value: unknown): AnyRecord | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  return value !== null && (typeof value === "object" || typeof value === "function")
    ? (value as AnyRecord)
    : null;
}

/** Installs the learning bookshelf and reader. Returns the bridge, or null (no document / legacy owns it). */
export function installLearningLibrary(
  target: LearningLibraryTarget = globalThis as unknown as LearningLibraryTarget,
  importModule: (url: string) => Promise<unknown> = (url) => import(/* @vite-ignore */ url),
): LearningLibraryBridge | null {
  const doc = target.document;
  if (!doc || typeof target.addEventListener !== "function") {
    return null;
  }
  if (target[LEGACY_KEY]) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn === null) {
    return null;
  }
  const learningIn = pinkieIn ? asObject(pinkieIn.learning) : undefined;
  if (learningIn === null) {
    return null;
  }
  if (learningIn && Object.hasOwn(learningIn, "library")) {
    return null;
  }
  const pinkie = pinkieIn ?? {};
  if (pinkie !== pinkieIn) {
    target.Pinkie = pinkie;
  }
  const learning = learningIn ?? {};
  if (learning !== learningIn) {
    pinkie.learning = learning;
  }

  const timer = <K extends "setTimeout" | "clearTimeout" | "setInterval" | "clearInterval">(
    key: K,
  ) => (target[key] ?? globalThis[key]) as NonNullable<LearningLibraryTarget[K]>;
  let disposed = false;
  const api = createLearningLibrary({
    document: doc,
    window: target as unknown as Window,
    request: () => {
      const request = asObject(target[SIDEBAR_KEY])?.gwRequest;
      return typeof request === "function" ? (request as Request) : undefined;
    },
    studyDesk: () => asObject(nativeGameHost(target) ?? target[STUDY_DESK_KEY]) || undefined,
    asset: (path) => {
      const hook = target[ASSET_KEY];
      return typeof hook === "function" ? String((hook as (p: string) => unknown)(path)) : path;
    },
    importModule,
    uid: () => (target.crypto?.randomUUID ?? (() => crypto.randomUUID())).call(target.crypto),
    sha1: async (bytes) => {
      const subtle = target.crypto?.subtle ?? crypto.subtle;
      return new Uint8Array(await subtle.digest("SHA-1", bytes as BufferSource));
    },
    setTimeout: (fn, ms) => timer("setTimeout").call(target, fn, ms),
    clearTimeout: (handle) => timer("clearTimeout").call(target, handle),
    interval: (fn, ms) => {
      // The legacy injection showing up later owns the page: step aside on the next tick.
      const tick = (): void => {
        if (disposed) {
          return;
        }
        if (target[LEGACY_KEY]) {
          bridge.dispose();
          return;
        }
        fn();
      };
      const quiet = asObject(target[QUIET_KEY]);
      if (typeof quiet?.interval === "function") {
        // The quiet scheduler keeps no handle to clear; the tick turns itself off on dispose.
        (quiet.interval as (name: string, fn: () => void, ms: number) => unknown)(
          "learning-library",
          tick,
          ms,
        );
        return { stop: () => {} };
      }
      const poll = asObject(asObject(target.Pinkie)?.domWatch)?.poll;
      if (typeof poll === "function") {
        const handle = asObject((poll as (fn: () => void, ms: number) => unknown)(tick, ms));
        return { stop: () => (handle?.stop as (() => void) | undefined)?.() };
      }
      const id = timer("setInterval").call(target, tick, ms);
      return { stop: () => timer("clearInterval").call(target, id) };
    },
  });

  const begin = (): void => {
    doc.removeEventListener("DOMContentLoaded", begin);
    target.removeEventListener?.("load", begin);
    if (disposed) {
      return;
    }
    if (target[LEGACY_KEY]) {
      bridge.dispose();
      return;
    }
    api.start();
  };
  const bridge: LearningLibraryBridge = {
    shelf: () => api.shelf(),
    open: (id, anchor) => api.open(id, anchor),
    closeReader: () => api.closeReader(),
    chooseFile: () => api.chooseFile(),
    importFile: (file) => api.importFile(file),
    saveSelection: (selected) => api.saveSelection(selected),
    askSelection: (selected) => api.askSelection(selected),
    selectionSource: (selected) => api.selectionSource(selected),
    highlight: (quote) => api.highlight(quote),
    go: (location, quote, scroll) => api.go(location, quote, scroll),
    get state() {
      return api.state;
    },
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      doc.removeEventListener("DOMContentLoaded", begin);
      target.removeEventListener?.("load", begin);
      api.stop();
      if (learning.library === bridge) {
        delete learning.library;
      }
    },
  };
  Object.defineProperty(learning, "library", {
    value: bridge,
    enumerable: true,
    configurable: true,
    writable: true,
  });
  if (doc.readyState === "complete") {
    begin();
  } else {
    doc.addEventListener("DOMContentLoaded", begin);
    target.addEventListener("load", begin);
  }
  return bridge;
}
