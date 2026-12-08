// Pure settings-snapshot resolution extracted from metre-app.ts (W0, K8-3
// dispatch 12-07): resolves the settings snapshot displayed in
// `<metre-settings-panel>`, preferring an in-flight local user edit/reset
// draft over the last host-supplied `model.settings`, falling back to
// `DEFAULT_METRE_SETTINGS` when neither exists.

import { DEFAULT_METRE_SETTINGS, type MetreSettingsState } from "./settings-store.js";

/** Resolves the settings snapshot displayed in `<metre-settings-panel>`: prefers
 * an in-flight local user edit/reset draft over the last host-supplied
 * `model.settings`, falling back to `DEFAULT_METRE_SETTINGS` when neither exists. */
export function resolveEffectiveSettings(
  modelSettings: MetreSettingsState | null | undefined,
  localDraft: MetreSettingsState | null,
): MetreSettingsState {
  return localDraft ?? modelSettings ?? DEFAULT_METRE_SETTINGS;
}
