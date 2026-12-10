/**
 * K6 metre-read boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-read.js` (Metre 「朗读这条回答」键).
 *
 * The behaviour lives in `metre-read.ts` (K6 pure module, #215); this file only
 * supplies its deps the way the injection did and starts it once:
 * - speech: `window.speechSynthesis` (read on every call) and
 *   `window.SpeechSynthesisUtterance` (no key when either is missing);
 * - frames: the window's requestAnimationFrame / cancelAnimationFrame;
 * - DOM watching: the shared `window.Pinkie.domWatch.watch` (no private
 *   MutationObserver).
 *
 * Publishes the instance as `window.Pinkie.metreRead` (the injection's
 * run-once guard, so a later legacy copy stays inert). Inert when a legacy
 * injection already owns it. Styles stay in super-pinkie's
 * laolao-metre-cite.css.
 */
import {
  createMetreRead,
  type MetreRead,
  type MetreReadDeps,
  type SpeechSynthesisLike,
  type SpeechSynthesisUtteranceCtor,
} from "./metre-read.ts";

type MetreReadTarget = Record<string, unknown> & {
  document?: Document;
  Pinkie?: unknown;
  speechSynthesis?: SpeechSynthesisLike | null;
  SpeechSynthesisUtterance?: unknown;
  requestAnimationFrame?: typeof requestAnimationFrame;
  cancelAnimationFrame?: typeof cancelAnimationFrame;
};

/** Installs and starts the read-aloud key. Returns null without a document or when legacy owns it. */
export function installMetreRead(
  target: MetreReadTarget = globalThis as unknown as MetreReadTarget,
): MetreRead | null {
  const doc = target.document;
  const existing = target.Pinkie;
  if (!doc || (existing !== null && existing !== undefined && typeof existing !== "object")) {
    return null;
  }
  const pinkie = (existing ?? {}) as Record<string, unknown> & {
    domWatch?: MetreReadDeps["domWatch"];
  };
  if (Object.hasOwn(pinkie, "metreRead")) {
    return null;
  }
  const Utterance =
    typeof target.SpeechSynthesisUtterance === "function"
      ? (target.SpeechSynthesisUtterance as SpeechSynthesisUtteranceCtor)
      : undefined;
  const raf = target.requestAnimationFrame ?? globalThis.requestAnimationFrame;
  const caf = target.cancelAnimationFrame ?? globalThis.cancelAnimationFrame;
  const read = createMetreRead({
    doc,
    win: target as unknown as Window,
    requestAnimationFrame: (callback) => raf(callback),
    cancelAnimationFrame: (handle) => caf(handle),
    speechSynthesis: () => target.speechSynthesis ?? null,
    SpeechSynthesisUtterance: Utterance,
    domWatch: pinkie.domWatch,
  });
  if (pinkie !== existing) {
    target.Pinkie = pinkie;
  }
  Object.defineProperty(pinkie, "metreRead", {
    value: read,
    enumerable: true,
    configurable: true,
  });
  read.start();
  return read;
}
