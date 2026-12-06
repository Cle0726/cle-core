// Pure DI theme/contrast/reduced-motion resolution and attribute-application
// controller for K8-3 (apps/metre-web/src/styles). Resolves the three
// independent preference axes (theme, contrast, motion) into the literal
// `data-*` attribute values `tokens.css`/`motion.css` key off of, without
// ever touching `window`, `document`, or `matchMedia` directly — every
// system-preference read and every DOM write goes through an injected
// collaborator, so this module is fully testable with plain objects.
//
// Does not define or alter `tokens.css`, `motion.css`, the contrast
// contract, the layout shell, the app surface, or the existing
// theme-accessibility wiring — it is a new, independent resolution layer
// those can adopt later.

/** A theme axis setting: an explicit choice, or deferral to the system preference. */
export type ThemeMode = "light" | "dark" | "system";

/** A contrast axis setting: an explicit choice, or deferral to the system preference. */
export type ContrastMode = "normal" | "high" | "system";

/** A motion axis setting: an explicit choice, or deferral to the system preference. */
export type MotionMode = "normal" | "reduced" | "system";

/**
 * Injectable source for the three OS-level media-query preferences this
 * controller can defer to. The module itself never calls `matchMedia` —
 * a consumer wires a real `window.matchMedia`-backed implementation (or a
 * test double) and passes it in.
 */
export interface MediaPreferenceSource {
  prefersDark(): boolean;
  prefersHighContrast(): boolean;
  prefersReducedMotion(): boolean;
  /**
   * Registers a listener to be invoked whenever any of the three
   * preferences may have changed. Returns an unsubscribe function.
   */
  subscribe(listener: () => void): () => void;
}

/**
 * The highest-priority override a §5.3 capture scenario (via
 * `testing/scenario-loader.ts`'s `LoadScenarioOptions`) supplies — an
 * explicit theme/motion/contrast pinned for a screenshot, which must win
 * over both the mode settings and the system preference so captures stay
 * deterministic regardless of the capture machine's OS settings.
 */
export interface ScenarioThemeOverride {
  readonly theme?: "day" | "night";
  readonly reducedMotion?: boolean;
  readonly highContrast?: boolean;
}

/** The three resolved attribute values `tokens.css`/`motion.css`-style consumers key off of. */
export interface ResolvedThemeAttributes {
  readonly theme: "light" | "dark";
  readonly contrast: "normal" | "high";
  readonly reducedMotion: "0" | "1";
}

/** Minimal DI surface for {@link applyThemeAttributes} — satisfied by a real `HTMLElement`, or a plain test double. */
export interface AttributeTarget {
  setAttribute(name: string, value: string): void;
}

export interface ThemeControllerOptions {
  readonly themeMode?: ThemeMode;
  readonly contrastMode?: ContrastMode;
  readonly motionMode?: MotionMode;
  readonly mediaSource?: MediaPreferenceSource;
  readonly scenarioOverride?: ScenarioThemeOverride;
}

export interface ThemeController {
  /** The currently resolved attributes. Recomputed on every system-preference change when any axis is `"system"`. */
  getAttributes(): ResolvedThemeAttributes;
  /** Registers a listener invoked with the freshly resolved attributes whenever a subscribed media preference changes. Returns an unsubscribe function. */
  onChange(listener: (attrs: ResolvedThemeAttributes) => void): () => void;
  /** Unsubscribes from the media source (if subscribed) and clears all registered listeners. Idempotent. */
  dispose(): void;
}

function safeMediaRead(read: (() => boolean) | undefined): boolean {
  if (!read) {
    return false;
  }
  try {
    return read();
  } catch {
    // A misbehaving MediaPreferenceSource degrades to the safe default
    // (treat as "preference not set") rather than crashing resolution.
    return false;
  }
}

function resolveTheme(mode: ThemeMode, mediaSource: MediaPreferenceSource | undefined): "light" | "dark" {
  if (mode === "light") {
    return "light";
  }
  if (mode === "dark") {
    return "dark";
  }
  return safeMediaRead(mediaSource?.prefersDark.bind(mediaSource)) ? "dark" : "light";
}

function resolveContrast(mode: ContrastMode, mediaSource: MediaPreferenceSource | undefined): "normal" | "high" {
  if (mode === "high") {
    return "high";
  }
  if (mode === "normal") {
    return "normal";
  }
  return safeMediaRead(mediaSource?.prefersHighContrast.bind(mediaSource)) ? "high" : "normal";
}

function resolveMotion(mode: MotionMode, mediaSource: MediaPreferenceSource | undefined): "0" | "1" {
  if (mode === "reduced") {
    return "1";
  }
  if (mode === "normal") {
    return "0";
  }
  return safeMediaRead(mediaSource?.prefersReducedMotion.bind(mediaSource)) ? "1" : "0";
}

/**
 * Resolves the three independent axes into their final `data-*` attribute
 * values. A `scenarioOverride` field, when present, wins outright over the
 * corresponding mode/system resolution for that one axis — the other axes
 * (not named in the override) resolve normally. Pure: same options in,
 * same result out, no reads beyond the injected `mediaSource`.
 */
export function resolveThemeAttributes(options: ThemeControllerOptions = {}): ResolvedThemeAttributes {
  const { themeMode = "system", contrastMode = "system", motionMode = "system", mediaSource, scenarioOverride } =
    options;

  const theme: "light" | "dark" =
    scenarioOverride?.theme !== undefined
      ? scenarioOverride.theme === "night"
        ? "dark"
        : "light"
      : resolveTheme(themeMode, mediaSource);

  const contrast: "normal" | "high" =
    scenarioOverride?.highContrast !== undefined
      ? scenarioOverride.highContrast
        ? "high"
        : "normal"
      : resolveContrast(contrastMode, mediaSource);

  const reducedMotion: "0" | "1" =
    scenarioOverride?.reducedMotion !== undefined
      ? scenarioOverride.reducedMotion
        ? "1"
        : "0"
      : resolveMotion(motionMode, mediaSource);

  return { theme, contrast, reducedMotion };
}

/**
 * Writes the resolved attributes onto `target` as the literal
 * `data-theme` / `data-contrast` / `data-reduced-motion` strings
 * `tokens.css`/`motion.css`-style consumers expect. Pure DI — never
 * touches `document` itself.
 */
export function applyThemeAttributes(target: AttributeTarget, attrs: ResolvedThemeAttributes): void {
  target.setAttribute("data-theme", attrs.theme);
  target.setAttribute("data-contrast", attrs.contrast);
  target.setAttribute("data-reduced-motion", attrs.reducedMotion);
}

function usesSystemAxis(options: ThemeControllerOptions): boolean {
  const themeMode = options.themeMode ?? "system";
  const contrastMode = options.contrastMode ?? "system";
  const motionMode = options.motionMode ?? "system";
  // A scenario override on an axis takes that axis out of system deferral
  // regardless of its mode setting, so only an un-overridden "system" axis
  // needs a live media subscription.
  const themeIsSystem = themeMode === "system" && options.scenarioOverride?.theme === undefined;
  const contrastIsSystem = contrastMode === "system" && options.scenarioOverride?.highContrast === undefined;
  const motionIsSystem = motionMode === "system" && options.scenarioOverride?.reducedMotion === undefined;
  return themeIsSystem || contrastIsSystem || motionIsSystem;
}

/**
 * Creates a live controller around {@link resolveThemeAttributes}: tracks
 * the current resolution, and — only when at least one axis actually
 * defers to the system preference and a `mediaSource` was supplied —
 * subscribes to it so `onChange` listeners re-fire on a live preference
 * change. When every axis is pinned (explicit mode or scenario override),
 * no subscription is ever registered, so there is nothing for `dispose()`
 * to leak.
 */
export function createThemeController(options: ThemeControllerOptions = {}): ThemeController {
  let current = resolveThemeAttributes(options);
  const listeners = new Set<(attrs: ResolvedThemeAttributes) => void>();
  let disposed = false;

  let unsubscribeMedia: (() => void) | undefined;
  if (options.mediaSource && usesSystemAxis(options)) {
    unsubscribeMedia = options.mediaSource.subscribe(() => {
      if (disposed) {
        return;
      }
      current = resolveThemeAttributes(options);
      for (const listener of listeners) {
        listener(current);
      }
    });
  }

  return {
    getAttributes(): ResolvedThemeAttributes {
      return current;
    },
    onChange(listener: (attrs: ResolvedThemeAttributes) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      unsubscribeMedia?.();
      listeners.clear();
    },
  };
}
