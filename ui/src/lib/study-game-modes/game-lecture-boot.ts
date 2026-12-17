/**
 * K6 game-lecture boot: installs `window.Pinkie.studyLecture`
 * (`game-lecture.ts`, ported from super-pinkie `ui/injections/laolao-game-lecture.js`).
 *
 * Coexistence: waits for DOMContentLoaded (or window load fallback; "complete"
 * decides immediately) so any legacy `<script defer>` injection runs first.
 * When `window.Pinkie.studyLecture` is already owned, stays 100% inert.
 */
import { createStudyLecture, type StudyLectureApi } from "./game-lecture.ts";

export type StudyLectureTarget = Record<string, unknown> & {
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

/** Installs now. Returns null without a DOM or when `Pinkie.studyLecture` is already owned. */
export function startStudyLecture(
  target: StudyLectureTarget = globalThis as unknown as StudyLectureTarget,
): StudyLectureApi | null {
  const doc = target.document;
  if (!doc?.documentElement) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn === null || pinkieIn?.studyLecture) {
    return null;
  }
  const api = createStudyLecture({
    doc,
    storage: () => {
      try {
        return (target.localStorage as Storage | undefined) ?? null;
      } catch {
        return null;
      }
    },
  });
  const pinkie = pinkieIn ?? {};
  if (!pinkieIn) {
    target.Pinkie = pinkie;
  }
  pinkie.studyLecture = api;
  return api;
}

/** Boot entry: defers until DOMContentLoaded/load unless `readyState === "complete"`. */
export function installStudyLecture(
  target: StudyLectureTarget = globalThis as unknown as StudyLectureTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startStudyLecture(target);
    return;
  }
  const start = () => {
    startStudyLecture(target);
  };
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  target.addEventListener?.("load", start, { once: true });
}
