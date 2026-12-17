/**
 * K6 game-progress boot: installs `window.Pinkie.studyProgress`
 * (`game-progress.ts`, ported from super-pinkie `ui/injections/laolao-game-progress.js`).
 *
 * Coexistence: defers until DOMContentLoaded (or window load fallback; "complete"
 * decides immediately) so any legacy `<script defer>` injection runs first. When
 * `window.Pinkie.studyProgress` is already owned, stays 100% inert.
 */
import {
  createStudyProgress,
  type StudyLectureLike,
  type StudyProgressApi,
} from "./game-progress.ts";

export type StudyProgressTarget = Record<string, unknown> & {
  document?: Document;
  addEventListener?: (
    type: string,
    listener: () => void,
    options?: AddEventListenerOptions,
  ) => void;
};

function asObject(value: unknown): Record<string, unknown> | null | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  return typeof value === "object" ? (value as Record<string, unknown>) : null;
}

/** Installs now. Returns null without a DOM or when `Pinkie.studyProgress` is already owned. */
export function startStudyProgress(
  target: StudyProgressTarget = globalThis as unknown as StudyProgressTarget,
): StudyProgressApi | null {
  const doc = target.document;
  if (!doc?.documentElement) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn === null || pinkieIn?.studyProgress) {
    return null;
  }
  const pinkie = pinkieIn ?? {};
  if (!pinkieIn) {
    target.Pinkie = pinkie;
  }
  const api = createStudyProgress({
    doc,
    win: target as unknown as Window,
    storage: () => {
      try {
        return (target.localStorage as Storage | undefined) ?? null;
      } catch {
        return null;
      }
    },
    getStudyLecture: () => {
      const candidate = pinkie.studyLecture as StudyLectureLike | undefined;
      return candidate && typeof candidate.lectureNode === "function" ? candidate : null;
    },
  });
  pinkie.studyProgress = api;
  return api;
}

/** Boot entry: defers until DOMContentLoaded/load unless `readyState === "complete"`. */
export function installStudyProgress(
  target: StudyProgressTarget = globalThis as unknown as StudyProgressTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startStudyProgress(target);
    return;
  }
  const start = () => {
    startStudyProgress(target);
  };
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  target.addEventListener?.("load", start, { once: true });
}
