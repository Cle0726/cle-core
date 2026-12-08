/**
 * K6 metre-library boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-library.js` (+ `.css`; R5 ③ — the library viewer's
 * 「在工作台打开」 strip and the read-only preview panel when the workbench
 * cannot open, Metre mode only).
 *
 * Starts `createMetreLibrary` (listens for `pinkie:art-viewer` on window) and
 * publishes `window.Pinkie.metreLibrary = Object.freeze({openInBench,
 * openPreview, closePanel, insideRoot})`, the same API the injection exposed.
 * The gateway request (`window.__laolaoSidebar.gwRequest`) and the workbench
 * (`window.__pinkieWorkbench`) are owned by other injections and are looked up
 * on every use, so load order does not matter. The styles live in
 * `ui/src/styles/boot/020-metre-library.css` (auto-imported by `boot/registry.ts`).
 *
 * Inert when a legacy injection already owns `Pinkie.metreLibrary` (and the
 * legacy injection, in turn, returns early once this one has published).
 */
import {
  createMetreLibrary,
  type GwRequest,
  type MetreLibrary,
  type PinkieWorkbench,
} from "./metre-library.ts";

type LibraryTarget = Record<string, unknown> & { document?: Document };

/** Globals owned by other legacy injections (read only, never written here). */
const SIDEBAR_KEY = "__laolaoSidebar";
const WORKBENCH_KEY = "__pinkieWorkbench";

export type PublishedMetreLibrary = Readonly<
  Pick<MetreLibrary, "openInBench" | "openPreview" | "closePanel" | "insideRoot">
>;

/** Installs the library strip / preview. Returns it, or null (no document / already owned). */
export function installMetreLibrary(
  target: LibraryTarget = globalThis as unknown as LibraryTarget,
): MetreLibrary | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  const existing = target.Pinkie as Record<string, unknown> | null | undefined;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  if (existing && Object.hasOwn(existing, "metreLibrary")) {
    return null;
  }
  const win = target as unknown as Window;
  const library = createMetreLibrary({
    doc,
    win,
    now: () => Date.now(),
    setTimeout: ((handler: TimerHandler, timeout?: number) =>
      win.setTimeout(handler, timeout)) as typeof setTimeout,
    clearTimeout: ((id?: number) => win.clearTimeout(id)) as typeof clearTimeout,
    requestAnimationFrame: (callback) => win.requestAnimationFrame(callback),
    cancelAnimationFrame: (id) => win.cancelAnimationFrame(id),
    // Getters: owned by other injections, resolved per use.
    get gwRequest() {
      return (target[SIDEBAR_KEY] as { gwRequest?: GwRequest } | undefined)?.gwRequest;
    },
    get workbench() {
      return target[WORKBENCH_KEY] as PinkieWorkbench | undefined;
    },
  });
  const pinkie = existing ?? {};
  if (pinkie !== existing) {
    target.Pinkie = pinkie as never;
  }
  const published: PublishedMetreLibrary = Object.freeze({
    openInBench: library.openInBench,
    openPreview: library.openPreview,
    closePanel: library.closePanel,
    insideRoot: library.insideRoot,
  });
  Object.defineProperty(pinkie, "metreLibrary", {
    value: published,
    enumerable: true,
    configurable: true,
  });
  library.start();
  return library;
}
