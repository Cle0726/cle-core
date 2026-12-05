/**
 * K6-17 night: pure appearance resolver migrated from super-pinkie
 * `ui/injections/laolao-night.js` (67 lines).
 *
 * The injection applies `html[data-pinkie-night]` before first paint and
 * follows the native `data-theme-mode` attribute / saved settings / system
 * colour scheme. Only the decision rules are pure; the attribute write, the
 * MutationObserver and native messaging stay with the injection.
 *
 * No DOM reads/writes, no CSS, no window globals.
 */

export const NIGHT_SETTINGS_PREFIX = "openclaw.control.settings.v1";

export type ThemeMode = "dark" | "light" | "system";

const VALID_MODES = new Set<string>(["dark", "light", "system"]);

/**
 * Scans the injection's candidate settings keys in order and returns the first
 * valid `themeMode`, or "dark" (the factory default) when none is saved.
 */
export function readSavedThemeMode(
  keys: ReadonlyArray<string | null | undefined>,
  getItem: (key: string) => string | null,
): ThemeMode {
  for (const key of keys) {
    if (!key) {
      continue;
    }
    try {
      const parsed = JSON.parse(getItem(key) || "{}") as { themeMode?: unknown };
      if (typeof parsed.themeMode === "string" && VALID_MODES.has(parsed.themeMode)) {
        return parsed.themeMode as ThemeMode;
      }
    } catch {
      // Malformed JSON: keep scanning the next candidate.
    }
  }
  return "dark";
}

export type NightInput = {
  /** Native `data-theme-mode` attribute value, or null when absent. */
  nativeMode: string | null | undefined;
  savedMode: ThemeMode;
  systemDark: boolean;
};

/** Exact `resolve()` semantics from the injection. */
export function resolveNight(input: NightInput): boolean {
  if (input.nativeMode === "dark" || input.nativeMode === "light") {
    return input.nativeMode === "dark";
  }
  return input.savedMode === "dark" || (input.savedMode === "system" && input.systemDark);
}
