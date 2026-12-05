// Pure projection: persisted settings payload -> validated Metre settings state.
//
// K8-3 settings slice (apps/metre-web/src/components/settings/ only). No DOM,
// no gateway access, no third-party brand names. Covers exactly three
// preference groups per the K8-3 frontend design §3.2/§4 PR-5 gate: send-key
// preference, accessibility (high contrast / reduced motion), and the
// "new Metre" grayscale switch contract. The grayscale switch MUST default
// to off and MUST offer a one-click revert that never requires clearing any
// other preference -- both are enforced here, not just in the component.

export type SendKeyPreference = "enter" | "modifier-enter";

export interface MetreSettingsState {
  readonly sendKey: SendKeyPreference;
  readonly highContrast: boolean;
  readonly reducedMotion: boolean;
  /** The K8-5 "new Metre" grayscale switch. Strictly defaults to false. */
  readonly newMetreWebEnabled: boolean;
}

export const DEFAULT_METRE_SETTINGS: MetreSettingsState = Object.freeze({
  sendKey: "enter",
  highContrast: false,
  reducedMotion: false,
  newMetreWebEnabled: false,
});

export function isSendKeyPreference(value: unknown): value is SendKeyPreference {
  return value === "enter" || value === "modifier-enter";
}

/**
 * Validates an arbitrary persisted payload into a well-formed settings
 * state. Any missing or malformed field falls back to its default --
 * critically, `newMetreWebEnabled` only ever becomes `true` from an exact
 * boolean `true`; a truthy-but-wrong-typed value (e.g. the string "true",
 * or `1`, from a corrupted or hand-edited persisted payload) is treated as
 * off. This keeps the grayscale gate's "strictly defaults to OFF" promise
 * from being bypassable by a malformed value.
 */
export function parseMetreSettings(candidate: unknown): MetreSettingsState {
  if (typeof candidate !== "object" || candidate === null) {
    return DEFAULT_METRE_SETTINGS;
  }
  const record = candidate as Record<string, unknown>;
  return {
    sendKey: isSendKeyPreference(record.sendKey) ? record.sendKey : DEFAULT_METRE_SETTINGS.sendKey,
    highContrast:
      typeof record.highContrast === "boolean"
        ? record.highContrast
        : DEFAULT_METRE_SETTINGS.highContrast,
    reducedMotion:
      typeof record.reducedMotion === "boolean"
        ? record.reducedMotion
        : DEFAULT_METRE_SETTINGS.reducedMotion,
    newMetreWebEnabled: record.newMetreWebEnabled === true,
  };
}

export function withSendKey(
  state: MetreSettingsState,
  sendKey: SendKeyPreference,
): MetreSettingsState {
  return { ...state, sendKey };
}

export function withHighContrast(
  state: MetreSettingsState,
  highContrast: boolean,
): MetreSettingsState {
  return { ...state, highContrast };
}

export function withReducedMotion(
  state: MetreSettingsState,
  reducedMotion: boolean,
): MetreSettingsState {
  return { ...state, reducedMotion };
}

export function withNewMetreWebEnabled(
  state: MetreSettingsState,
  enabled: boolean,
): MetreSettingsState {
  return { ...state, newMetreWebEnabled: enabled };
}

/**
 * One-click revert: forces the new-Metre-web grayscale switch back off
 * while leaving every other preference (send key, contrast, motion)
 * untouched. This is the explicit "回退原界面" escape hatch required by the
 * K8-5 gate -- returning to the legacy interface must never cost the user
 * their unrelated preferences.
 */
export function revertToLegacyInterface(state: MetreSettingsState): MetreSettingsState {
  return withNewMetreWebEnabled(state, false);
}

export function serializeMetreSettings(state: MetreSettingsState): string {
  return JSON.stringify(state);
}
