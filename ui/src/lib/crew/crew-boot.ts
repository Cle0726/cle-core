/**
 * K6 crew boot: native replacement for super-pinkie
 * `ui/injections/laolao-crew.js` (the "分头在忙" strip above the composer).
 *
 * Publishes `window.PinkieCrew = {render, summarize, clear}` (+ `Pinkie.crew`),
 * the contract `laolao-session-cards` calls with the session family it already
 * fetches (no requests, no polling, no observers here). Wires the typed
 * `createCrew` module to the real document / window; the reduced-motion flag is
 * read lazily from `window.__pinkieMotion.reduce` exactly like the injection.
 * Strip styles live in `styles/boot/010-crew.css` (auto-imported by boot/registry.ts). Inert when
 * a legacy injection already owns `window.PinkieCrew`.
 */
import { createCrew, type CrewApi } from "./crew.ts";

type CrewTarget = Record<string, unknown> & {
  document?: Document;
  setTimeout?: (handler: () => void, timeoutMs?: number) => number;
  clearTimeout?: (handle: number) => void;
  dispatchEvent?: (event: Event) => boolean;
};

const MOTION_KEY = "__pinkieMotion";

/** Installs the crew bridge. Returns it, or null (no document / legacy owns it). */
export function installPinkieCrew(
  target: CrewTarget = globalThis as unknown as CrewTarget,
): CrewApi | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, "PinkieCrew")) {
    return null;
  }
  const crew = createCrew({
    doc,
    win: target as unknown as Window,
    setTimeout: (handler, ms) => (target.setTimeout ?? setTimeout)(handler, ms) as number,
    clearTimeout: (handle) => (target.clearTimeout ?? clearTimeout)(handle),
    motion: {
      get reduce(): boolean {
        return Boolean((target[MOTION_KEY] as { reduce?: unknown } | undefined)?.reduce);
      },
    },
  });
  Object.defineProperty(target, "PinkieCrew", {
    value: crew,
    writable: false,
    enumerable: true,
    configurable: true,
  });
  const existing = target.Pinkie as Record<string, unknown> | null | undefined;
  if (existing === null || existing === undefined || typeof existing === "object") {
    const pinkie = existing ?? {};
    if (pinkie !== existing) {
      target.Pinkie = pinkie as never;
    }
    if (!Object.hasOwn(pinkie, "crew")) {
      Object.defineProperty(pinkie, "crew", { value: crew, enumerable: true, configurable: true });
    }
  }
  return crew;
}
