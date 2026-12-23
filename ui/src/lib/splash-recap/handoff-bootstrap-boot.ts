/**
 * K6 native boot for the splash pre-processor, replacing the inline
 * laolao-handoff-bootstrap.js. Importing this module has no effect on its
 * own: the caller invokes installHandoffBootstrap() once the splash markup
 * is in the document.
 */

import { applySplashModeHandoff, splitSplashTitleIntoLetters } from "./handoff-bootstrap.ts";
import type { AssetResolver, ProgressMotion } from "./handoff-bootstrap.ts";

export interface InstallHandoffBootstrapOptions {
  win?: Window & Record<string, unknown>;
  doc?: Document;
}

export interface HandoffBootstrapResult {
  readonly skipped: boolean;
  readonly splitAttempted: boolean;
  readonly handoffAttempted: boolean;
}

/**
 * Minimal progress painter used when PinkieMotion has not attached yet, so
 * early boot never fails on a missing motion helper.
 */
const FALLBACK_MOTION: ProgressMotion = {
  progress(fill, percentage, progressbar, value) {
    const clamped = Math.max(0, Math.min(100, Math.round(value)));
    // The full-width fill is scaled from its left edge, just like PinkieMotion.
    fill.style.transform = `scaleX(${clamped / 100})`;
    percentage.textContent = `${clamped}%`;
    progressbar?.setAttribute("aria-valuenow", String(clamped));
  },
};

function skippedResult(): HandoffBootstrapResult {
  return { skipped: true, splitAttempted: false, handoffAttempted: false };
}

/** Reading sessionStorage throws in some sandboxed or privacy-restricted contexts. */
function readSessionStorage(win: Window): Storage | null {
  try {
    return win.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Splits the splash title into letters and restores a carried mode-switch
 * progress bar. Skips when there is no window/document, or when the inline
 * legacy script (or a prior call) already bootstrapped this splash.
 */
export function installHandoffBootstrap(
  options: InstallHandoffBootstrapOptions = {},
): HandoffBootstrapResult {
  const win =
    options.win ??
    (typeof window !== "undefined"
      ? (window as unknown as Window & Record<string, unknown>)
      : undefined);
  const doc = options.doc ?? win?.document;
  if (!win || !doc) {
    return skippedResult();
  }

  const splash = doc.getElementById("laolao-splash");
  if (splash?.dataset.handoffBootstrapped === "1") {
    return skippedResult();
  }

  splitSplashTitleIntoLetters({
    document: doc,
    matchMedia: typeof win.matchMedia === "function" ? (q) => win.matchMedia(q) : undefined,
  });

  const storage = readSessionStorage(win);
  const motion = win.PinkieMotion as ProgressMotion | undefined;
  const resolvedMotion: ProgressMotion =
    motion && typeof motion.progress === "function" ? motion : FALLBACK_MOTION;
  const fn = win["__pinkieAsset"] as AssetResolver | undefined;

  if (storage) {
    applySplashModeHandoff({
      document: doc,
      sessionStorage: storage,
      motion: resolvedMotion,
      ...(typeof fn === "function" ? { resolveAsset: fn } : {}),
    });
  }

  return { skipped: false, splitAttempted: true, handoffAttempted: Boolean(storage) };
}
