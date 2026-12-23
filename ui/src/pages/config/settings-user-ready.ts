import {
  authMode,
  configFromSnapshot,
  fastModeChanges,
  fastModeValue,
  guardPresentation,
  hasScopedToolOverrides,
  kernelCredit,
  matchingPreset,
  permissionValues,
  PRESET_CARDS,
  PRESET_MAP,
  presetChanges,
  remoteAccessEnabled,
  thinkingChanges,
  thinkingValue,
} from "./user-settings-rules.ts";

// Match the legacy script's read-only helper surface without asserting its
// settings page ownership. This is deliberately only pure config projections:
// it does not save settings, change permissions or call the native bridge.
const SETTINGS_USER_RULES = Object.freeze({
  presetMap: PRESET_MAP,
  presetCards: PRESET_CARDS,
  matchingPreset,
  permissionValues,
  hasScopedToolOverrides,
  remoteAccessEnabled,
  authMode,
  configFromSnapshot,
  presetChanges,
  thinkingValue,
  thinkingChanges,
  fastModeValue,
  fastModeChanges,
  guardPresentation,
  kernelCredit,
});

// The old settings card sets its ownership flag from a deferred script.
// Refresh mounted native rows once after deferred scripts have finished.
export function createSettingsUserReady() {
  const observers = new Set<() => void>();
  let installed = false;
  let ready = false;
  return {
    install(
      doc: Document,
      target: Record<string, unknown> | null = doc.defaultView as unknown as Record<
        string,
        unknown
      > | null,
    ) {
      if (installed) {
        return;
      }
      installed = true;
      const flush = () => {
        if (ready) {
          return;
        }
        ready = true;
        // Deferred injections had first refusal. Keep the alias writable to
        // allow a later legacy script to replace it, as it would on a stock page.
        if (
          target &&
          !target["__laolaoUserSettingsPageLoaded"] &&
          !Object.hasOwn(target, "__laolaoUserSettings")
        ) {
          target["__laolaoUserSettings"] = SETTINGS_USER_RULES;
        }
        for (const update of observers) {
          update();
        }
        observers.clear();
      };
      if (doc.readyState === "complete") {
        flush();
      } else {
        doc.addEventListener("DOMContentLoaded", flush, { once: true });
        // A late module can run between DOMContentLoaded and load.
        doc.defaultView?.addEventListener("load", flush, { once: true });
      }
    },
    observe(update: () => void) {
      if (!ready) {
        observers.add(update);
      }
      return () => observers.delete(update);
    },
  };
}

const readiness = createSettingsUserReady();
export const installSettingsUserReady = readiness.install;
export const observeSettingsUserReady = readiness.observe;
