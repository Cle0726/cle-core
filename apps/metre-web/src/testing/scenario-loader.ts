// Loads a §5.3 scenario fixture for the PR-5 track-B screenshot script
// (`tools/pr-shots/metre-web-suite.mjs`). Consumes the already-merged
// `./scenarios.ts` (fixture data) and `./frozen-clock.ts` (frozen instant)
// — it does not define new fixture data or a new clock.
//
// Pure TS module: no DOM, no gateway access, no `window`/`location`/
// `document` reads. `parseScenarioQuery` takes the query string as a plain
// argument instead of reading `location.search` itself, so every function
// here stays testable with a string literal and callable from a capture
// script in any environment.

import { FROZEN_TIME_MS } from "./frozen-clock.js";
import {
  SCENARIO_IDS,
  getScenario,
  type ScenarioFixture,
  type ScenarioId,
  type ScenarioTheme,
  type ScenarioViewport,
} from "./scenarios.js";

/** All reasons {@link parseScenarioQuery} can reject a query string. */
export type ScenarioQueryError =
  | "unknown-scenario"
  | "invalid-theme"
  | "invalid-reduced-motion"
  | "invalid-high-contrast";

export interface ScenarioQuerySuccess {
  readonly ok: true;
  /** `null` when the query string carries no `scenario` param at all — the expected production case, not an error. */
  readonly scenarioId: ScenarioId | null;
  readonly theme: ScenarioTheme;
  readonly reducedMotion: boolean;
  readonly highContrast: boolean;
  /** Raw `viewport` param value, if present, for {@link loadScenarioFixture} to match against the scenario's own viewport list. */
  readonly viewportHint: string | null;
}

export interface ScenarioQueryFailure {
  readonly ok: false;
  readonly error: ScenarioQueryError;
  /** The offending raw param value, for an actionable error message upstream. */
  readonly rawValue: string;
}

export type ScenarioQueryResult = ScenarioQuerySuccess | ScenarioQueryFailure;

/**
 * Parses the four §5.3 capture-script query params out of a URL query
 * string (with or without a leading `?`). Never throws: an unrecognized
 * `scenario` or an out-of-enum `theme`/`reducedMotion`/`highContrast` value
 * comes back as an explicit `{ ok: false }` result instead of an uncaught
 * exception, and an absent `scenario` param comes back as `scenarioId: null`
 * (the zero-overhead production default, not a failure).
 */
export function parseScenarioQuery(search: string): ScenarioQueryResult {
  const params = new URLSearchParams(search);

  const scenarioRaw = params.get("scenario");
  let scenarioId: ScenarioId | null = null;
  if (scenarioRaw !== null) {
    if (!isKnownScenarioId(scenarioRaw)) {
      return { ok: false, error: "unknown-scenario", rawValue: scenarioRaw };
    }
    scenarioId = scenarioRaw;
  }

  const themeRaw = params.get("theme");
  let theme: ScenarioTheme = "day";
  if (themeRaw !== null) {
    if (themeRaw !== "day" && themeRaw !== "night") {
      return { ok: false, error: "invalid-theme", rawValue: themeRaw };
    }
    theme = themeRaw;
  }

  const reducedMotionRaw = params.get("reducedMotion");
  let reducedMotion = false;
  if (reducedMotionRaw !== null) {
    if (reducedMotionRaw !== "0" && reducedMotionRaw !== "1") {
      return { ok: false, error: "invalid-reduced-motion", rawValue: reducedMotionRaw };
    }
    reducedMotion = reducedMotionRaw === "1";
  }

  const highContrastRaw = params.get("highContrast");
  let highContrast = false;
  if (highContrastRaw !== null) {
    if (highContrastRaw !== "0" && highContrastRaw !== "1") {
      return { ok: false, error: "invalid-high-contrast", rawValue: highContrastRaw };
    }
    highContrast = highContrastRaw === "1";
  }

  const viewportHint = params.get("viewport");

  return { ok: true, scenarioId, theme, reducedMotion, highContrast, viewportHint };
}

/** Options {@link loadScenarioFixture} falls back on when the caller omits them. */
export interface LoadScenarioOptions {
  readonly theme?: ScenarioTheme;
  readonly reducedMotion?: boolean;
  readonly highContrast?: boolean;
  /** A viewport `label` (e.g. `"1440x900"`) to select from the scenario's own viewport list; unmatched or omitted falls back to the scenario's first (widest) viewport. */
  readonly viewportHint?: string | null;
}

/** A fully resolved, render-ready snapshot for one scenario: its fixture plus the capture-script knobs needed to draw it. */
export interface ScenarioSnapshot {
  readonly fixture: ScenarioFixture;
  readonly theme: ScenarioTheme;
  readonly reducedMotion: boolean;
  readonly highContrast: boolean;
  readonly viewport: ScenarioViewport;
  /** Always {@link FROZEN_TIME_MS} — every snapshot is pinned to the same frozen instant, never `Date.now()`. */
  readonly frozenAtMs: number;
}

function resolveViewport(fixture: ScenarioFixture, hint: string | null): ScenarioViewport {
  if (hint !== null) {
    const matched = fixture.viewports.find((viewport) => viewport.label === hint);
    if (matched) {
      return matched;
    }
  }
  const first = fixture.viewports[0];
  if (first === undefined) {
    throw new Error(`scenario fixture ${fixture.id} has no viewports`);
  }
  return first;
}

/**
 * Resolves the named scenario into a complete, deterministic initial
 * snapshot: a fresh deep copy of its fixture (via `getScenario`) plus the
 * frozen timestamp, theme, motion/contrast toggles, and matched viewport.
 * Two calls with the same id and options are deep-equal — nothing here
 * reads wall-clock time, `window`, `location`, or `document`.
 */
export function loadScenarioFixture(
  scenarioId: ScenarioId,
  options: LoadScenarioOptions = {},
): ScenarioSnapshot {
  const fixture = getScenario(scenarioId);
  const viewport = resolveViewport(fixture, options.viewportHint ?? null);
  return {
    fixture,
    theme: options.theme ?? "day",
    reducedMotion: options.reducedMotion ?? false,
    highContrast: options.highContrast ?? false,
    viewport,
    frozenAtMs: FROZEN_TIME_MS,
  };
}

/** All 12 §5.3 scenario ids, in table order. */
export function listScenarioIds(): readonly ScenarioId[] {
  return SCENARIO_IDS;
}

/** Type-narrowing check for whether a raw string is one of the 12 known scenario ids. */
export function isKnownScenarioId(id: string): id is ScenarioId {
  return (SCENARIO_IDS as readonly string[]).includes(id);
}
