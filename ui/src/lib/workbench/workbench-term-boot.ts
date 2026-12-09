/**
 * K6-25 workbench-term boot: publishes the native per-session terminal logic
 * (`./terminal.ts`) under the legacy `window.Pinkie.workbench.term` slot.
 *
 * `laolao-workbench.js` reads `window.Pinkie?.workbench?.term` synchronously
 * when it evaluates (createContext / createSession / noticeForError / TEXT);
 * `laolao-metre-cmdout.js` reads `.plainText` from it. The native entry module
 * sits at the head fragment's native-assets slot, before both deferred
 * injections, so installing synchronously from `main.ts` is early enough.
 *
 * Non-destructive: a foreign `term` (the legacy injection already loaded) is
 * never overwritten. When native installs first, the legacy injection's own
 * `if (bench.term) return;` keeps it inert, and the no-op setter keeps any
 * late bare assignment silent instead of throwing.
 *
 * Source: ui/injections/laolao-workbench-term.js
 */
import {
  BUSY_MS,
  MAX_PER_WINDOW,
  PANEL_KEY,
  STORE_KEY,
  TEXT,
  cdCommand,
  createContext,
  createController,
  createRegistry,
  createSession,
  maskEnv,
  noticeForError,
  plainText,
  shellKind,
} from "./terminal.ts";

export const WORKBENCH_TERM = Object.freeze({
  STORE_KEY,
  PANEL_KEY,
  MAX_PER_WINDOW,
  BUSY_MS,
  TEXT,
  shellKind,
  cdCommand,
  maskEnv,
  plainText,
  createRegistry,
  createContext,
  createController,
  createSession,
  noticeForError,
});

const isObjectSlot = (value: unknown): value is Record<string, unknown> | null | undefined =>
  value === null || value === undefined || typeof value === "object";

/**
 * Returns true when the native `term` was installed, false when a foreign
 * value already owns `Pinkie.workbench.term` (or `Pinkie` / `Pinkie.workbench`
 * is not an object).
 */
export function installWorkbenchTerm(
  target: Record<string, unknown> = globalThis as Record<string, unknown>,
): boolean {
  const existingPinkie = target.Pinkie;
  if (!isObjectSlot(existingPinkie)) {
    return false;
  }
  const pinkie: Record<string, unknown> = existingPinkie ?? {};
  const existingBench = pinkie.workbench;
  if (!isObjectSlot(existingBench)) {
    return false;
  }
  const bench: Record<string, unknown> = existingBench ?? {};
  if (Object.hasOwn(bench, "term")) {
    return false;
  }
  if (pinkie !== existingPinkie) {
    target.Pinkie = pinkie;
  }
  if (bench !== existingBench) {
    pinkie.workbench = bench;
  }
  Object.defineProperty(bench, "term", {
    get: () => WORKBENCH_TERM,
    set: () => {},
    enumerable: true,
    configurable: false,
  });
  return true;
}
