/**
 * K6 metre-prefs boot: native replacement for super-pinkie
 * `ui/injections/laolao-metre-prefs.js` (the Metre「对话」/「技能」cards in the
 * Pinkie settings sheet, the G2 text size / leading variables, the I7 send-key
 * Enter intercept and the M8 pending auto-scroll hand-off).
 *
 * The legacy injection publishes no global, so the two cannot tell each other
 * apart by a bridge object. Per the 12-07 19:21 ruling (①) this boot raises
 * `window.__pinkieMetrePrefsNative = true` *before* attaching, and the legacy
 * injection returns at its first line when it sees the flag
 * (super-pinkie `win/kx4-metre-prefs-guard`). Already-flagged windows are left
 * alone, so the boot never attaches twice.
 *
 * Wires the typed `createMetrePrefs` module (#231) to the real window. Like the
 * injection, `Pinkie.domWatch.poll` and `Pinkie.metreSuggest.check` are looked
 * up when they are used, not frozen at install time.
 */
import { createMetrePrefs, type MetrePrefs } from "./metre-prefs.ts";

type PinkieLike = {
  domWatch?: { poll?: (handler: () => void, ms: number) => unknown };
  metreSuggest?: { check?: () => void };
};

type MetrePrefsTarget = Record<string, unknown> & {
  document?: Document;
  navigator?: { platform?: string | null } | null;
  Pinkie?: PinkieLike | null;
};

export const NATIVE_FLAG = "__pinkieMetrePrefsNative";

function readStorage(target: MetrePrefsTarget): Storage | null {
  try {
    return (target as unknown as Window).localStorage ?? null;
  } catch {
    return null;
  }
}

/** Installs and attaches the Metre prefs cards. Returns them, or null (no document / already flagged). */
export function installMetrePrefs(
  target: MetrePrefsTarget = globalThis as unknown as MetrePrefsTarget,
): MetrePrefs | null {
  const doc = target.document;
  if (!doc || Object.hasOwn(target, NATIVE_FLAG)) {
    return null;
  }
  // Flag first: the legacy injection checks it at its first line.
  Object.defineProperty(target, NATIVE_FLAG, {
    value: true,
    writable: false,
    enumerable: false,
    configurable: true,
  });
  const pinkie = (): PinkieLike | null | undefined => target.Pinkie;
  const prefs = createMetrePrefs({
    doc,
    win: target as unknown as Window,
    navigator: target.navigator ?? null,
    storage: readStorage(target),
    poll: (handler, ms) => {
      pinkie()?.domWatch?.poll?.(handler, ms);
    },
    metreSuggest: {
      check: () => pinkie()?.metreSuggest?.check?.(),
    },
  });
  prefs.attach();
  return prefs;
}
