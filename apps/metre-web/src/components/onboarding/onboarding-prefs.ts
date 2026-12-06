// Pure persistence boundary for the onboarding card's "don't show again" state
// (K8-3-FRONTEND-DESIGN.md components/onboarding/). No DOM, no gateway access,
// no third-party brand names.
//
// The host owns the real storage (e.g. a backend user preference, localStorage,
// or an in-memory default for a guest session) and injects it as an
// `OnboardingPreferenceStore`; this module only decides *whether* the card
// should be visible given that store's current state, and exposes the single
// mutation the card is allowed to perform (dismiss).

export interface OnboardingPreferenceStore {
  /** Whether the user has already dismissed the onboarding card for good. */
  isDismissed(): boolean;
  /** Persist the dismissed flag. Called with `true` only -- there is no UI to re-show it. */
  setDismissed(dismissed: boolean): void;
}

/**
 * An in-memory `OnboardingPreferenceStore` for tests and for a guest session
 * that has no backend-backed preference yet. Hosts with real persistence
 * (backend user prefs, localStorage, etc.) should implement the interface
 * directly rather than wrapping this.
 */
export function createMemoryOnboardingPreferenceStore(
  initialDismissed = false,
): OnboardingPreferenceStore {
  let dismissed = initialDismissed;
  return {
    isDismissed: () => dismissed,
    setDismissed: (next: boolean) => {
      dismissed = next;
    },
  };
}

/** Whether the onboarding card should currently be shown. */
export function shouldShowOnboardingCard(store: OnboardingPreferenceStore): boolean {
  return !store.isDismissed();
}

/** Marks the onboarding card dismissed so it never resurfaces for this user. */
export function dismissOnboardingCard(store: OnboardingPreferenceStore): void {
  store.setDismissed(true);
}
