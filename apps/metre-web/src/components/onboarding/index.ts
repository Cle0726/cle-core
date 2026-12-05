// Barrel for the Metre onboarding card's pure logic modules and view.
// No DOM-only exports here beyond the Lit component itself; no third-party
// brand names.

export type { OnboardingPreferenceStore } from "./onboarding-prefs.js";
export {
  createMemoryOnboardingPreferenceStore,
  shouldShowOnboardingCard,
  dismissOnboardingCard,
} from "./onboarding-prefs.js";

export type { PromptChip, ChipNavKey } from "./prompt-chips.js";
export { isChipNavKey, nextChipIndex, resolveChipPrompt } from "./prompt-chips.js";

export type { CapabilityNote } from "./capability-bar.js";
export { DEFAULT_CAPABILITY_NOTES, findCapabilityNote } from "./capability-bar.js";

export type { PromptPickedEventDetail } from "./metre-onboarding-card.js";
export { MetreOnboardingCard } from "./metre-onboarding-card.js";
