/**
 * Deterministic C.le. animation calculations for standalone renderer callers.
 * These factories own their own particles and queue; neither exposes the
 * live stage's renderer, current run, timers, or mutable controller state.
 */
import { FORM_OF, formOf } from "./forms.ts";
import { CleInk, TIME, type CleInkOptions, type CleInkSetOptions } from "./ink.ts";
import { ALPHA, STRIDE, buildSignature } from "./kit.ts";
import { CLE_STAGE_VERB } from "./stage-controller.ts";
import { createSteps, HOLD, liveKind, RESULT, RUSH } from "./steps.ts";

function createInk(options: CleInkOptions) {
  const ink = new CleInk(options);
  // Only this instance's arrays are exposed; no renderer or shared prototype
  // is published. The same native implementation drives every morph.
  return Object.freeze({
    get names() {
      return Object.freeze(ink.names);
    },
    count: ink.count,
    position: ink.position,
    look: ink.look,
    mixed: ink.mixed,
    get form() {
      return ink.form;
    },
    get goal() {
      return ink.goal;
    },
    get moving() {
      return ink.moving;
    },
    get fx() {
      return Object.freeze({ ...ink.fx });
    },
    set: (name: string, how?: CleInkSetOptions) => ink.set(name, how),
    step: (dt: number) => ink.step(dt),
  });
}

export const CLE_ANIMATION = Object.freeze({
  ALPHA,
  STRIDE,
  buildSignature,
  createInk,
  TIME,
  FORM_OF,
  formOf,
  VERB: CLE_STAGE_VERB,
  createSteps,
  liveKind,
  HOLD,
  RUSH,
  RESULT,
});
