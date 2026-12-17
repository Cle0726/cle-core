/**
 * K6 game-practice-session boot: installs `window.Pinkie.practiceSession`
 * (`practice-session.ts`, ported from super-pinkie
 * `ui/injections/laolao-game-practice-session.js`).
 *
 * Coexistence: waits for DOMContentLoaded (or window load fallback; "complete"
 * decides immediately) so any legacy `<script defer>` injection runs first.
 * Stays 100% inert if `window.__pinkieGamePractice` or `window.Pinkie.practiceSession`
 * is already owned.
 */
import { createPracticeSession, type PracticeSessionApi } from "./practice-session.ts";

export type PracticeSessionTarget = Record<string, unknown> & {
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

/** Installs now. Returns null without a DOM or when practiceSession is already owned. */
export function startPracticeSession(
  target: PracticeSessionTarget = globalThis as unknown as PracticeSessionTarget,
): PracticeSessionApi | null {
  const doc = target.document;
  if (!doc?.documentElement) {
    return null;
  }
  if (Reflect.get(target, "__pinkieGamePractice")) {
    return null;
  }
  const pinkieIn = asObject(target.Pinkie);
  if (pinkieIn === null || pinkieIn?.practiceSession) {
    return null;
  }
  const api = createPracticeSession({
    doc,
    win: target as unknown as Window,
    localStorage: () => {
      try {
        return (target.localStorage as Storage | undefined) ?? null;
      } catch {
        return null;
      }
    },
    sessionStorage: () => {
      try {
        return (target.sessionStorage as Storage | undefined) ?? null;
      } catch {
        return null;
      }
    },
  });
  const pinkie = pinkieIn ?? {};
  if (!pinkieIn) {
    target.Pinkie = pinkie;
  }
  pinkie.practiceSession = api;
  return api;
}

/** Boot entry: defers until DOMContentLoaded/load unless `readyState === "complete"`. */
export function installPracticeSession(
  target: PracticeSessionTarget = globalThis as unknown as PracticeSessionTarget,
): void {
  const doc = target.document;
  if (!doc) {
    return;
  }
  if (doc.readyState === "complete") {
    startPracticeSession(target);
    return;
  }
  const start = () => {
    startPracticeSession(target);
  };
  doc.addEventListener("DOMContentLoaded", start, { once: true });
  target.addEventListener?.("load", start, { once: true });
}
