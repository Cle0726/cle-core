/**
 * K6 learning-explore boot: native replacement for super-pinkie
 * `ui/injections/laolao-learning-explore.js` (+ `.css`).
 *
 * The injection draws nothing by itself: it hands the learning cards a renderer for the
 * in-message labs (concept / logic / timing / sequence). The maths was already native
 * (`explore.ts`, #72); the figures, controls and render code are ported in
 * `explore-view.ts`. This boot wires it to the page: `document`, `ResizeObserver` (figures
 * redraw on width changes; without it they draw once, like the injection) and the page
 * `setInterval` / `clearInterval` for the sequence auto-play.
 *
 * Publishes `Pinkie.learning.explore` (`kinds`, `render`, `cleanup`, `fmt`, `wave`,
 * `CONCEPTS`, as the injection exposed them). `window.__pinkieLearningExplore` is only
 * read, never written: when it is already there (or the slot is taken) this boot is inert.
 * Page styles live in `styles/learning-explore.css` (imported from styles.css).
 */
import type { ResizeObserverLike } from "./devices-view.ts";
import { createExploreView, type ExploreViewApi } from "./explore-view.ts";

type AnyRecord = Record<string, unknown>;

export type LearningExploreBridge = ExploreViewApi & { dispose: () => void };

type LearningExploreTarget = AnyRecord & {
  document?: Document;
  ResizeObserver?: new (callback: ResizeObserverCallback) => ResizeObserverLike;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
};

const LEGACY_KEY = "__pinkieLearningExplore";

function asObject(value: unknown): AnyRecord | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  return value !== null && (typeof value === "object" || typeof value === "function")
    ? (value as AnyRecord)
    : null;
}

/** Installs the learning-explore renderer. Returns it, or null (no document / legacy owns it). */
export function installLearningExplore(
  target: LearningExploreTarget = globalThis as unknown as LearningExploreTarget,
): LearningExploreBridge | null {
  const doc = target.document;
  if (!doc) {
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
  if (learningIn && Object.hasOwn(learningIn, "explore")) {
    return null;
  }

  const Observer = target.ResizeObserver;
  const api = createExploreView({
    document: doc,
    createResizeObserver: (callback) =>
      typeof Observer === "function" ? new Observer(() => callback()) : null,
    setInterval: (fn, ms) =>
      (target.setInterval ?? globalThis.setInterval).call(target, fn, ms) as unknown,
    clearInterval: (handle) =>
      (target.clearInterval ?? globalThis.clearInterval).call(
        target,
        handle as ReturnType<typeof setInterval>,
      ),
  });

  const pinkie = pinkieIn ?? {};
  if (pinkie !== pinkieIn) {
    target.Pinkie = pinkie;
  }
  const learning = learningIn ?? {};
  if (learning !== learningIn) {
    pinkie.learning = learning;
  }
  const bridge: LearningExploreBridge = {
    ...api,
    dispose: () => {
      if (learning.explore === bridge) {
        delete learning.explore;
      }
    },
  };
  Object.defineProperty(learning, "explore", {
    value: bridge,
    enumerable: true,
    configurable: true,
  });
  return bridge;
}
