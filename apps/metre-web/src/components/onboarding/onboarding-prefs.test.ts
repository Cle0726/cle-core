import { describe, expect, it } from "vitest";
import {
  createMemoryOnboardingPreferenceStore,
  dismissOnboardingCard,
  shouldShowOnboardingCard,
} from "./onboarding-prefs.js";

describe("createMemoryOnboardingPreferenceStore", () => {
  it("defaults to not dismissed", () => {
    const store = createMemoryOnboardingPreferenceStore();
    expect(store.isDismissed()).toBe(false);
  });

  it("honors an explicit initial dismissed state", () => {
    const store = createMemoryOnboardingPreferenceStore(true);
    expect(store.isDismissed()).toBe(true);
  });

  it("persists setDismissed across reads", () => {
    const store = createMemoryOnboardingPreferenceStore();
    store.setDismissed(true);
    expect(store.isDismissed()).toBe(true);
    store.setDismissed(false);
    expect(store.isDismissed()).toBe(false);
  });
});

describe("shouldShowOnboardingCard", () => {
  it("is true for a fresh, never-dismissed store", () => {
    const store = createMemoryOnboardingPreferenceStore();
    expect(shouldShowOnboardingCard(store)).toBe(true);
  });

  it("is false once the store reports dismissed", () => {
    const store = createMemoryOnboardingPreferenceStore(true);
    expect(shouldShowOnboardingCard(store)).toBe(false);
  });
});

describe("dismissOnboardingCard", () => {
  it("marks the store dismissed", () => {
    const store = createMemoryOnboardingPreferenceStore();
    dismissOnboardingCard(store);
    expect(store.isDismissed()).toBe(true);
    expect(shouldShowOnboardingCard(store)).toBe(false);
  });

  it("is idempotent when called twice", () => {
    const store = createMemoryOnboardingPreferenceStore();
    dismissOnboardingCard(store);
    dismissOnboardingCard(store);
    expect(store.isDismissed()).toBe(true);
  });
});
