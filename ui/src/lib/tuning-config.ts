/**
 * K6-17 tuning: pure versioned config engine migrated from super-pinkie
 * `ui/injections/laolao-tuning.js` (169 lines).
 *
 * The injection exposes `window.PinkieTuning` with a fixed SPEC of twelve
 * "saving" controls, three presets (saver/standard/max), per-key overrides,
 * and a pixel-ratio helper. All of the resolution math is pure; only the
 * localStorage read/write, storage listener and `window.PinkieTuning` bridge
 * stay with the injection. "standard" is empty on purpose so a machine the
 * user never tuned behaves exactly as each script's own fallback.
 *
 * No DOM reads/writes, no CSS, no window globals.
 */

export const TUNING_KEY = "pinkie.tuning.v1";
export const TUNING_VERSION = 1;
export const TUNING_LEVELS = ["saver", "standard", "max"] as const;
export type TuningLevel = (typeof TUNING_LEVELS)[number];

/** [key, default (today's hard-coded number), saver, max, allowed options] */
export const TUNING_SPEC: ReadonlyArray<
  readonly [string, number | string, number | string, number | string, readonly (number | string)[]]
> = Object.freeze([
  ["effects.ambientFps", 30, 20, 60, [20, 30, 60]],
  ["effects.particles", 1, 0.5, 2, [0.5, 1, 1.5, 2]],
  ["render.pixelRatio", "standard", "low", "native", ["low", "standard", "native"]],
  ["history.liveWindow", 512, 256, 2000, [256, 512, 1000, 2000]],
  ["history.pageSize", 128, 64, 500, [64, 128, 256, 500]],
  ["history.scanPages", 12, 6, 24, [6, 12, 24, 48]],
  ["history.maxChars", 240000, 120000, 500000, [120000, 240000, 500000]],
  ["process.maxCards", 80, 40, 300, [40, 80, 150, 300]],
  ["process.maxText", 32000, 4000, 50000, [4000, 8000, 32000, 50000]],
  ["warmup.idleRoutes", 3, 1, 6, [0, 1, 3, 6]],
  ["warmup.maxRoutes", 8, 4, 16, [4, 8, 16]],
  ["ink.scale", 1, 0.5, 3, [0.5, 1, 2, 3]],
] as const);

export const TUNING_DEFAULTS: Readonly<Record<string, number | string>> = Object.freeze(
  Object.fromEntries(TUNING_SPEC.map(([key, fallback]) => [key, fallback])),
);

export const TUNING_OPTIONS: Readonly<Record<string, readonly (number | string)[]>> = Object.freeze(
  Object.fromEntries(TUNING_SPEC.map((entry) => [entry[0], Object.freeze(entry[4].slice())])),
);

export const TUNING_PRESETS: Readonly<
  Record<TuningLevel, Readonly<Record<string, number | string>>>
> = Object.freeze({
  saver: Object.freeze(Object.fromEntries(TUNING_SPEC.map((entry) => [entry[0], entry[2]]))),
  standard: Object.freeze({}),
  max: Object.freeze(Object.fromEntries(TUNING_SPEC.map((entry) => [entry[0], entry[3]]))),
});

export type TuningConfig = {
  version: number;
  level: TuningLevel;
  auto: boolean;
  values: Record<string, number | string>;
};

/** Exact `valid()` semantics: known key with a listed option. */
export function isValidTuningValue(key: string, value: unknown): boolean {
  return (
    Object.hasOwn(TUNING_OPTIONS, key) && TUNING_OPTIONS[key].some((option) => option === value)
  );
}

/** Exact `clean()` semantics: reject bad configs, drop invalid overrides. */
export function cleanTuningConfig(raw: unknown): TuningConfig {
  const out: TuningConfig = { version: TUNING_VERSION, level: "standard", values: {}, auto: false };
  if (!raw || typeof raw !== "object") {
    return out;
  }
  const record = raw as Record<string, unknown>;
  if (record.version !== TUNING_VERSION) {
    return out;
  }
  if (TUNING_LEVELS.includes(record.level as TuningLevel)) {
    out.level = record.level as TuningLevel;
  }
  if (record.auto === true) {
    out.auto = true;
  }
  if (record.values && typeof record.values === "object") {
    for (const [key, value] of Object.entries(record.values as Record<string, unknown>)) {
      if (isValidTuningValue(key, value)) {
        out.values[key] = value as number | string;
      }
    }
  }
  return out;
}

/** Exact `get()` precedence: manual override -> level preset -> caller fallback -> default. */
export function tuningGet(
  config: TuningConfig,
  key: string,
  fallback?: number | string,
): number | string | undefined {
  if (Object.hasOwn(config.values, key)) {
    return config.values[key];
  }
  const preset = TUNING_PRESETS[config.level];
  if (preset && Object.hasOwn(preset, key)) {
    return preset[key];
  }
  if (fallback !== undefined) {
    return fallback;
  }
  return TUNING_DEFAULTS[key];
}

/** Exact `num()` semantics. */
export function tuningNum(config: TuningConfig, key: string, fallback: number): number {
  const value = Number(tuningGet(config, key, fallback));
  return Number.isFinite(value) ? value : fallback;
}

/** The level's own value for a key (preset entry, else default). */
export function tuningLevelValue(config: TuningConfig, key: string): number | string | undefined {
  const preset = TUNING_PRESETS[config.level];
  return preset && Object.hasOwn(preset, key) ? preset[key] : TUNING_DEFAULTS[key];
}

/**
 * Exact `pixelRatio()` semantics. "standard" caps at `cap`, "native" uses the
 * real device ratio, "low" draws at 1x.
 */
export function tuningPixelRatio(config: TuningConfig, devicePixelRatio: number, cap = 2): number {
  const device = Number(devicePixelRatio) || 1;
  const mode = tuningGet(config, "render.pixelRatio", "standard");
  if (mode === "low") {
    return 1;
  }
  if (mode === "native") {
    return Math.max(1, device);
  }
  return Math.min(cap, device);
}

/**
 * Result of a `set(key, value)` call: null when invalid, otherwise the next
 * config where picking the level's own value drops the override (matching the
 * injection's `set`).
 */
export function tuningWithOverride(
  config: TuningConfig,
  key: string,
  value: unknown,
): TuningConfig | null {
  if (!isValidTuningValue(key, value)) {
    return null;
  }
  const values = { ...config.values };
  if (value === tuningLevelValue(config, key)) {
    delete values[key];
  } else {
    values[key] = value as number | string;
  }
  return { version: TUNING_VERSION, level: config.level, values, auto: config.auto };
}
