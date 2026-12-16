/**
 * K6 metre-suggest boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-suggest.js` (Metre「下一句建议」chips above the
 * composer after a reply finishes).
 *
 * Wires the typed `createMetreSuggest` module to the real document / window /
 * localStorage / requestAnimationFrame, attaches its listeners
 * (`pinkie:run-view`, `pinkie:session-selected`, `laolao:modechange`, `resize`,
 * capture `input`) and publishes `Pinkie.metreSuggest` with the injection's
 * frozen shape `{ pick, check, KEY }`. No timers, no observers, no `window.__*`
 * globals. Chip styles live in `styles/metre-suggest.css` (imported from
 * styles.css).
 *
 * Idempotent: when `Pinkie.metreSuggest` already exists (a legacy injection, or
 * an earlier install) it is reused and nothing is assigned or attached again.
 * The property is published writable, because the legacy injection (strict
 * mode) still does `window.Pinkie.metreSuggest = …` when it loads after this
 * boot; once it has taken the name over, the native chips stand down so the
 * row is never drawn twice.
 */
import { KEY, createMetreSuggest, type MetreSuggestStorage } from "./metre-suggest.ts";

export interface MetreSuggestBridge {
  readonly pick: (reply: unknown) => string[];
  readonly check: () => void;
  readonly KEY: string;
}

type MetreSuggestTarget = Record<string, unknown> & {
  document?: Document;
};

function storageOf(target: MetreSuggestTarget): MetreSuggestStorage | undefined {
  try {
    return (target.localStorage as MetreSuggestStorage | null | undefined) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Installs the metre-suggest bridge. Returns the bridge in use (an existing one is
 * reused), or null when there is no document or `Pinkie` cannot take it.
 */
export function installMetreSuggest(
  target: MetreSuggestTarget = globalThis as unknown as MetreSuggestTarget,
): MetreSuggestBridge | null {
  const doc = target.document;
  if (!doc) {
    return null;
  }
  const existing = target.Pinkie as Record<string, unknown> | null | undefined;
  if (existing !== null && existing !== undefined && typeof existing !== "object") {
    return null;
  }
  if (existing && Object.hasOwn(existing, "metreSuggest")) {
    const current = existing.metreSuggest;
    return current && typeof current === "object" ? (current as MetreSuggestBridge) : null;
  }
  if (existing && !Object.isExtensible(existing)) {
    return null;
  }
  const pinkie: Record<string, unknown> = existing ?? {};
  const raf =
    typeof target.requestAnimationFrame === "function"
      ? (target.requestAnimationFrame as (cb: FrameRequestCallback) => number).bind(target)
      : (cb: FrameRequestCallback): number => {
          cb(0);
          return 0;
        };
  let bridge: MetreSuggestBridge | null = null;
  const suggest = createMetreSuggest({
    doc,
    win: target as unknown as Window,
    storage: storageOf(target),
    requestAnimationFrame: raf,
    isMetre: () =>
      pinkie.metreSuggest === bridge &&
      doc.documentElement.getAttribute("data-laolao-mode") === "metre",
  });
  bridge = Object.freeze({
    pick: suggest.pick,
    check: suggest.check,
    KEY,
  });
  if (pinkie !== existing) {
    target.Pinkie = pinkie as never;
  }
  Object.defineProperty(pinkie, "metreSuggest", {
    value: bridge,
    enumerable: true,
    configurable: true,
    writable: true,
  });
  suggest.attach();
  return bridge;
}
