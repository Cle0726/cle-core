/**
 * K6 game-exam-review boot: installs `window.Pinkie.studyExam.review`
 * (`exam-review.ts`, ported from super-pinkie `ui/injections/laolao-game-exam-review.js`).
 *
 * Coexistence: waits for DOMContentLoaded (or window load fallback; "complete"
 * decides immediately) so any legacy `<script defer>` injection runs first.
 * When `window.Pinkie.studyExam.review` is already owned, stays 100% inert.
 */
import { createExamReview, type ExamReviewApi, type ExamReviewDeps } from "./exam-review.ts";

export type ExamReviewFactory = (deps: ExamReviewDeps) => ExamReviewApi;

export type ExamReviewTarget = Record<string, unknown> & {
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

/** Installs now. Returns null without a DOM or when `Pinkie.studyExam.review` is already owned. */
export function startExamReview(
  target: ExamReviewTarget = globalThis as unknown as ExamReviewTarget,
): ExamReviewFactory | null {
  const doc = target.document;
  if (!doc?.documentElement) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  const examIn = asObject(pinkieIn?.studyExam);
  if (pinkieIn === null || examIn === null || examIn?.review) {
    return null;
  }
  const factory: ExamReviewFactory = (deps) => createExamReview({ doc, ...deps });
  const pinkie = pinkieIn ?? {};
  const exam = examIn ?? {};
  if (!pinkieIn) {
    target.Pinkie = pinkie;
  }
  if (!examIn) {
    pinkie.studyExam = exam;
  }
  exam.review = factory;
  return factory;
}

/** Boot entry: defers until DOMContentLoaded/load unless `readyState === "complete"`. */
export function installExamReview(
  target: ExamReviewTarget = globalThis as unknown as ExamReviewTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startExamReview(target);
    return;
  }
  const start = () => {
    startExamReview(target);
  };
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  target.addEventListener?.("load", start, { once: true });
}
