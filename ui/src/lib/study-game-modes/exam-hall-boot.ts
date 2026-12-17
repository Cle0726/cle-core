/**
 * K6 game-exam-hall boot: installs `window.Pinkie.studyExam.hall`
 * (`exam-hall.ts`, ported from super-pinkie `ui/injections/laolao-game-exam-hall.js`).
 *
 * Coexistence: waits for DOMContentLoaded (or window load fallback; "complete"
 * decides immediately) so any legacy `<script defer>` injection runs first.
 * When `window.Pinkie.studyExam.hall` is already owned, stays 100% inert.
 */
import { createExamHall, type ExamHallDeps, type ExamHallOpenFn } from "./exam-hall.ts";

export type ExamHallFactory = (deps: ExamHallDeps) => ExamHallOpenFn;

export type ExamHallTarget = Record<string, unknown> & {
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

/** Installs now. Returns null without a DOM or when `Pinkie.studyExam.hall` is already owned. */
export function startExamHall(
  target: ExamHallTarget = globalThis as unknown as ExamHallTarget,
): ExamHallFactory | null {
  const doc = target.document;
  if (!doc?.documentElement) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  const examIn = asObject(pinkieIn?.studyExam);
  if (pinkieIn === null || examIn === null || examIn?.hall) {
    return null;
  }
  const factory: ExamHallFactory = (deps) =>
    createExamHall({ doc, win: target as unknown as Window, ...deps });
  const pinkie = pinkieIn ?? {};
  const exam = examIn ?? {};
  if (!pinkieIn) {
    target.Pinkie = pinkie;
  }
  if (!examIn) {
    pinkie.studyExam = exam;
  }
  exam.hall = factory;
  return factory;
}

/** Boot entry: defers until DOMContentLoaded/load unless `readyState === "complete"`. */
export function installExamHall(
  target: ExamHallTarget = globalThis as unknown as ExamHallTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startExamHall(target);
    return;
  }
  const start = () => {
    startExamHall(target);
  };
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  target.addEventListener?.("load", start, { once: true });
}
