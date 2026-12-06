import { describe, expect, it, vi } from "vitest";
import {
  applyThemeAttributes,
  createThemeController,
  resolveThemeAttributes,
  type AttributeTarget,
  type MediaPreferenceSource,
  type ResolvedThemeAttributes,
} from "./theme-controller.js";

function makeMediaSource(overrides: Partial<{
  dark: boolean;
  highContrast: boolean;
  reducedMotion: boolean;
}> = {}): MediaPreferenceSource & { emit: () => void; listenerCount: () => number } {
  const listeners = new Set<() => void>();
  return {
    prefersDark: () => overrides.dark ?? false,
    prefersHighContrast: () => overrides.highContrast ?? false,
    prefersReducedMotion: () => overrides.reducedMotion ?? false,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit() {
      for (const listener of listeners) {
        listener();
      }
    },
    listenerCount() {
      return listeners.size;
    },
  };
}

function makeTarget(): AttributeTarget & { attrs: Record<string, string> } {
  const attrs: Record<string, string> = {};
  return {
    attrs,
    setAttribute(name: string, value: string) {
      attrs[name] = value;
    },
  };
}

describe("resolveThemeAttributes", () => {
  it("defaults every axis to the light/normal/non-reduced baseline with no mediaSource and all-system modes", () => {
    expect(resolveThemeAttributes()).toEqual({ theme: "light", contrast: "normal", reducedMotion: "0" });
  });

  it("honors explicit non-system modes regardless of mediaSource", () => {
    const mediaSource = makeMediaSource({ dark: false, highContrast: false, reducedMotion: false });
    const result = resolveThemeAttributes({
      themeMode: "dark",
      contrastMode: "high",
      motionMode: "reduced",
      mediaSource,
    });
    expect(result).toEqual({ theme: "dark", contrast: "high", reducedMotion: "1" });
  });

  it("defers each system-mode axis to the matching mediaSource preference", () => {
    const mediaSource = makeMediaSource({ dark: true, highContrast: true, reducedMotion: true });
    const result = resolveThemeAttributes({
      themeMode: "system",
      contrastMode: "system",
      motionMode: "system",
      mediaSource,
    });
    expect(result).toEqual({ theme: "dark", contrast: "high", reducedMotion: "1" });
  });

  it("resolves independently per axis — a dark system preference does not leak into contrast or motion", () => {
    const mediaSource = makeMediaSource({ dark: true, highContrast: false, reducedMotion: false });
    const result = resolveThemeAttributes({ mediaSource });
    expect(result).toEqual({ theme: "dark", contrast: "normal", reducedMotion: "0" });
  });

  it("treats a missing mediaSource under system mode as all preferences unset (safe defaults)", () => {
    expect(resolveThemeAttributes({ themeMode: "system", contrastMode: "system", motionMode: "system" })).toEqual({
      theme: "light",
      contrast: "normal",
      reducedMotion: "0",
    });
  });

  it("degrades a throwing mediaSource method to the safe default instead of throwing", () => {
    const mediaSource: MediaPreferenceSource = {
      prefersDark: () => {
        throw new Error("boom");
      },
      prefersHighContrast: () => {
        throw new Error("boom");
      },
      prefersReducedMotion: () => {
        throw new Error("boom");
      },
      subscribe: () => () => {},
    };
    expect(() => resolveThemeAttributes({ mediaSource })).not.toThrow();
    expect(resolveThemeAttributes({ mediaSource })).toEqual({ theme: "light", contrast: "normal", reducedMotion: "0" });
  });

  describe("scenarioOverride priority", () => {
    it("overrides theme to dark for a 'night' scenario even under an explicit light mode", () => {
      const result = resolveThemeAttributes({ themeMode: "light", scenarioOverride: { theme: "night" } });
      expect(result.theme).toBe("dark");
    });

    it("overrides theme to light for a 'day' scenario even under a system-dark preference", () => {
      const mediaSource = makeMediaSource({ dark: true });
      const result = resolveThemeAttributes({ themeMode: "system", mediaSource, scenarioOverride: { theme: "day" } });
      expect(result.theme).toBe("light");
    });

    it("overrides reducedMotion and highContrast independently of theme", () => {
      const result = resolveThemeAttributes({
        themeMode: "light",
        contrastMode: "normal",
        motionMode: "normal",
        scenarioOverride: { reducedMotion: true, highContrast: true },
      });
      expect(result).toEqual({ theme: "light", contrast: "high", reducedMotion: "1" });
    });

    it("leaves an axis not named in the override to resolve normally", () => {
      const mediaSource = makeMediaSource({ dark: true });
      const result = resolveThemeAttributes({
        themeMode: "system",
        mediaSource,
        scenarioOverride: { highContrast: true },
      });
      expect(result).toEqual({ theme: "dark", contrast: "high", reducedMotion: "0" });
    });

    it("an explicit false override value still wins over a true system preference", () => {
      const mediaSource = makeMediaSource({ reducedMotion: true, highContrast: true });
      const result = resolveThemeAttributes({
        mediaSource,
        scenarioOverride: { reducedMotion: false, highContrast: false },
      });
      expect(result).toEqual({ theme: "light", contrast: "normal", reducedMotion: "0" });
    });
  });

  it("is deterministic: two calls with the same options are deep-equal", () => {
    const mediaSource = makeMediaSource({ dark: true, highContrast: true, reducedMotion: true });
    const options = { themeMode: "system" as const, mediaSource };
    expect(resolveThemeAttributes(options)).toEqual(resolveThemeAttributes(options));
  });
});

describe("applyThemeAttributes", () => {
  it("writes all three data-* attributes with the literal expected values", () => {
    const target = makeTarget();
    const attrs: ResolvedThemeAttributes = { theme: "dark", contrast: "high", reducedMotion: "1" };
    applyThemeAttributes(target, attrs);
    expect(target.attrs).toEqual({
      "data-theme": "dark",
      "data-contrast": "high",
      "data-reduced-motion": "1",
    });
  });

  it("overwrites a previously set attribute rather than appending", () => {
    const target = makeTarget();
    applyThemeAttributes(target, { theme: "light", contrast: "normal", reducedMotion: "0" });
    applyThemeAttributes(target, { theme: "dark", contrast: "high", reducedMotion: "1" });
    expect(target.attrs["data-theme"]).toBe("dark");
  });
});

describe("createThemeController", () => {
  it("exposes the initial resolution via getAttributes()", () => {
    const controller = createThemeController({ themeMode: "dark" });
    expect(controller.getAttributes()).toEqual({ theme: "dark", contrast: "normal", reducedMotion: "0" });
    controller.dispose();
  });

  it("does not subscribe to the mediaSource when every axis is pinned (no system mode)", () => {
    const mediaSource = makeMediaSource();
    const controller = createThemeController({
      themeMode: "light",
      contrastMode: "normal",
      motionMode: "normal",
      mediaSource,
    });
    expect(mediaSource.listenerCount()).toBe(0);
    controller.dispose();
  });

  it("does not subscribe when a scenarioOverride pins the only system-mode axis", () => {
    const mediaSource = makeMediaSource();
    const controller = createThemeController({
      themeMode: "system",
      contrastMode: "normal",
      motionMode: "normal",
      mediaSource,
      scenarioOverride: { theme: "day" },
    });
    expect(mediaSource.listenerCount()).toBe(0);
    controller.dispose();
  });

  it("subscribes exactly once when at least one axis defers to the system preference", () => {
    const mediaSource = makeMediaSource();
    const controller = createThemeController({ themeMode: "system", mediaSource });
    expect(mediaSource.listenerCount()).toBe(1);
    controller.dispose();
  });

  it("re-resolves and notifies onChange listeners when the mediaSource fires", () => {
    const mediaSource = makeMediaSource({ dark: false });
    const controller = createThemeController({ themeMode: "system", mediaSource });
    const listener = vi.fn();
    controller.onChange(listener);

    mediaSource.prefersDark = () => true;
    mediaSource.emit();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ theme: "dark", contrast: "normal", reducedMotion: "0" });
    expect(controller.getAttributes()).toEqual({ theme: "dark", contrast: "normal", reducedMotion: "0" });
    controller.dispose();
  });

  it("stops notifying a listener after its onChange unsubscribe is called", () => {
    const mediaSource = makeMediaSource({ dark: false });
    const controller = createThemeController({ themeMode: "system", mediaSource });
    const listener = vi.fn();
    const unsubscribe = controller.onChange(listener);
    unsubscribe();

    mediaSource.prefersDark = () => true;
    mediaSource.emit();

    expect(listener).not.toHaveBeenCalled();
    controller.dispose();
  });

  it("dispose() unsubscribes from the mediaSource and clears listeners, leaving no leak", () => {
    const mediaSource = makeMediaSource({ dark: false });
    const controller = createThemeController({ themeMode: "system", mediaSource });
    const listener = vi.fn();
    controller.onChange(listener);

    controller.dispose();
    expect(mediaSource.listenerCount()).toBe(0);

    mediaSource.prefersDark = () => true;
    mediaSource.emit();
    expect(listener).not.toHaveBeenCalled();
  });

  it("dispose() is idempotent — calling it twice does not throw", () => {
    const mediaSource = makeMediaSource();
    const controller = createThemeController({ themeMode: "system", mediaSource });
    controller.dispose();
    expect(() => controller.dispose()).not.toThrow();
  });

  it("dispose() is safe to call when no subscription was ever registered", () => {
    const controller = createThemeController({ themeMode: "light", contrastMode: "normal", motionMode: "normal" });
    expect(() => controller.dispose()).not.toThrow();
  });

  it("a scenarioOverride continues to win after a live system-preference change on a different axis", () => {
    const mediaSource = makeMediaSource({ dark: false, highContrast: false });
    const controller = createThemeController({
      themeMode: "system",
      contrastMode: "system",
      mediaSource,
      scenarioOverride: { theme: "night" },
    });
    expect(controller.getAttributes().theme).toBe("dark");

    mediaSource.prefersHighContrast = () => true;
    mediaSource.emit();

    expect(controller.getAttributes()).toEqual({ theme: "dark", contrast: "high", reducedMotion: "0" });
    controller.dispose();
  });
});
