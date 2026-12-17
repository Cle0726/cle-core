/**
 * K6 game-exam-forms boot: installs `window.Pinkie.studyExam.forms`
 * (`exam-forms.ts`, ported from super-pinkie `ui/injections/laolao-game-exam-forms.js`).
 *
 * Coexistence: waits for DOMContentLoaded (or window load fallback; "complete"
 * decides immediately) so any legacy `<script defer>` injection runs first.
 * When `window.Pinkie.studyExam.forms` is already owned, stays 100% inert.
 */
import { createExamForms, type ExamFormsApi, type ExamFormsDeps } from "./exam-forms.ts";

export type ExamFormsFactory = (deps?: ExamFormsDeps) => ExamFormsApi;

export type ExamFormsTarget = Record<string, unknown> & {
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

/** Installs now. Returns null without a DOM or when `Pinkie.studyExam.forms` is already owned. */
export function startExamForms(
  target: ExamFormsTarget = globalThis as unknown as ExamFormsTarget,
): ExamFormsFactory | null {
  const doc = target.document;
  if (!doc?.documentElement) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  const examIn = asObject(pinkieIn?.studyExam);
  if (pinkieIn === null || examIn === null || examIn?.forms) {
    return null;
  }
  const factory: ExamFormsFactory = (deps) => createExamForms({ doc, ...deps });
  const pinkie = pinkieIn ?? {};
  const exam = examIn ?? {};
  if (!pinkieIn) {
    target.Pinkie = pinkie;
  }
  if (!examIn) {
    pinkie.studyExam = exam;
  }
  exam.forms = factory;
  return factory;
}

/** Boot entry: defers until DOMContentLoaded/load unless `readyState === "complete"`. */
export function installExamForms(
  target: ExamFormsTarget = globalThis as unknown as ExamFormsTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startExamForms(target);
    return;
  }
  const start = () => {
    startExamForms(target);
  };
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  target.addEventListener?.("load", start, { once: true });
}
