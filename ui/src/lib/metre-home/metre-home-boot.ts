/**
 * K6 metre-home boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-home.js` (Metre 空状态引导语 + 整页进场).
 *
 * The behaviour lives in `metre-home.ts` (K6 pure module, #279); this file only
 * supplies its deps the way the injection did and attaches it once:
 * - prompts: the typed `metre-prompts` data (the injection read
 *   `window.LaolaoMetrePrompts`, built from the same source);
 * - rpc: `window.__laolaoSidebar.gwRequest(method, params, 6000)`, read on
 *   every call, rejected as "offline" when the sidebar is not there yet;
 * - reduced motion: `data-pinkie-reduce-motion`, `window.__pinkieMotion.reduce`
 *   or the media query, as the injection;
 * - stage: `window.PinkieMetreStage` (stagefx), read on every call;
 * - DOM watching: the shared `window.Pinkie.domWatch` observer (no private
 *   MutationObserver).
 *
 * Publishes `window.__pinkieMetreHome` (the injection's run-once guard, so a
 * later legacy copy stays inert). Inert when a legacy injection owns it.
 */
import { METRE_PROMPTS_DATA } from "../metre-prompts/metre-prompts.ts";
import {
  createMetreHome,
  type MetreHome,
  type MetreHomeDeps,
  type MetreStage,
  type PromptsData,
} from "./metre-home.ts";

const LEGACY_KEY = "__pinkieMetreHome";
const SIDEBAR_KEY = "__laolaoSidebar";
const MOTION_KEY = "__pinkieMotion";
const RPC_TIMEOUT_MS = 6000;

type GwRequest = (
  method: string,
  params: Record<string, unknown>,
  timeoutMs?: number,
) => Promise<Record<string, unknown>>;

type DomWatchLike = {
  createObserver?: (callback: MutationCallback) => {
    watch: (t: Node, o?: MutationObserverInit) => void;
    disconnect: () => void;
  };
};

type MetreHomeTarget = Record<string, unknown> & {
  document?: Document;
  Pinkie?: { domWatch?: DomWatchLike };
  __laolaoSidebar?: { gwRequest?: GwRequest };
  __pinkieMotion?: { reduce?: boolean };
  PinkieMetreStage?: MetreStage;
};

let promptsCopy: PromptsData | null = null;
/** The typed prompt data, as the mutable shape `metre-home.ts` reads (copied once). */
function promptsData(): PromptsData {
  promptsCopy ??= {
    categories: METRE_PROMPTS_DATA.categories.map((category) => ({
      id: category.id,
      zh: category.zh,
      en: category.en,
      note: category.note,
      user: [...category.user],
      fable: [...category.fable],
    })),
  };
  return promptsCopy;
}

/** Installs and attaches the Metre home. Returns null without a document or when legacy owns it. */
export function installMetreHome(
  target: MetreHomeTarget = globalThis as unknown as MetreHomeTarget,
): MetreHome | null {
  const doc = target.document;
  // The legacy run-once guard tests truthiness, not mere property presence.
  // Empty placeholders can be claimed, but an installed owner or locked slot
  // must remain untouched (including a truthy inherited owner).
  if (
    !doc ||
    target[LEGACY_KEY] ||
    Object.getOwnPropertyDescriptor(target, LEGACY_KEY)?.configurable === false
  ) {
    return null;
  }
  const win = target as unknown as Window;
  const deps: MetreHomeDeps = {
    doc,
    win,
    getPromptsData: promptsData,
    rpc: (method, params) => {
      const request = target[SIDEBAR_KEY]?.gwRequest;
      return typeof request === "function"
        ? request(method, params, RPC_TIMEOUT_MS)
        : Promise.reject(new Error("offline"));
    },
    isReducedMotion: () =>
      doc.documentElement.hasAttribute("data-pinkie-reduce-motion") ||
      Boolean(target[MOTION_KEY]?.reduce) ||
      Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)").matches),
    get stage() {
      return target.PinkieMetreStage;
    },
    observeDom: (callback, root, options) => {
      const observer = target.Pinkie?.domWatch?.createObserver?.((records) => callback(records));
      if (!observer) {
        return null;
      }
      observer.watch(root, options);
      return observer;
    },
  };
  const home = createMetreHome(deps);
  Object.defineProperty(target, LEGACY_KEY, {
    value: home,
    writable: false,
    enumerable: true,
    configurable: true,
  });
  home.attach();
  return home;
}
