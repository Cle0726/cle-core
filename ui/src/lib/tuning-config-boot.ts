/**
 * K6-17 tuning boot: native replacement for super-pinkie
 * `ui/injections/laolao-tuning.js` (进阶调节 versioned config store).
 *
 * Publishes the store as `window.PinkieTuning` (legacy reading bridge used by
 * page-warmup, perf, process-card, resume, ink, … and by the 进阶调节 settings
 * page) and `window.Pinkie.tuning`. Persists to `localStorage["pinkie.tuning.v1"]`,
 * fires `pinkie:tuning-change` with the keys whose effective value changed, and
 * follows cross-tab `storage` events. The pure rules (clean / get precedence /
 * pixel ratio / override drop) come from `tuning-config.ts`; this file only adds
 * the stateful parts: the stored config, the 自动减负 "ease" overlay and the
 * event/storage plumbing. A foreign `PinkieTuning` (legacy injection) is never
 * overwritten.
 */
import {
  cleanTuningConfig,
  isValidTuningValue,
  tuningGet,
  tuningWithOverride,
  TUNING_DEFAULTS,
  TUNING_KEY,
  TUNING_LEVELS,
  TUNING_OPTIONS,
  TUNING_PRESETS,
  TUNING_SPEC,
  TUNING_VERSION,
  type TuningConfig,
  type TuningLevel,
} from "./tuning-config.ts";

type Value = number | string;

export type PinkieTuningApi = {
  readonly KEY: string;
  readonly VERSION: number;
  readonly LEVELS: readonly TuningLevel[];
  readonly DEFAULTS: Readonly<Record<string, Value>>;
  readonly OPTIONS: Readonly<Record<string, readonly Value[]>>;
  readonly PRESETS: typeof TUNING_PRESETS;
  get: (key: string, fallback?: Value) => Value | undefined;
  num: (key: string, fallback: number) => number;
  pixelRatio: (cap?: number) => number;
  snapshot: () => Record<string, Value | undefined>;
  readonly level: TuningLevel;
  readonly overrides: Record<string, Value>;
  readonly auto: boolean;
  readonly easing: Record<string, Value>;
  setAuto: (on: unknown) => void;
  setEase: (next: unknown) => string[];
  setLevel: (level: string) => void;
  set: (key: string, value: unknown) => boolean;
  reset: () => void;
};

type TuningTarget = Record<string, unknown> & {
  localStorage?: Storage;
  devicePixelRatio?: number;
  addEventListener?: (type: string, listener: (event: StorageEvent) => void) => void;
  dispatchEvent?: (event: Event) => boolean;
};

/**
 * Builds a tuning store bound to `target` (window in production). Pure of
 * globals apart from the injected target, so it is directly testable.
 */
export function createPinkieTuning(
  target: TuningTarget = globalThis as unknown as TuningTarget,
): PinkieTuningApi {
  const readStored = (): TuningConfig => {
    try {
      return cleanTuningConfig(JSON.parse(target.localStorage?.getItem(TUNING_KEY) || "null"));
    } catch {
      return cleanTuningConfig(null);
    }
  };
  let config = readStored();
  let ease: Record<string, Value> = {};

  const easeApplies = (key: string): boolean =>
    config.auto &&
    config.level === "standard" &&
    Object.hasOwn(ease, key) &&
    !Object.hasOwn(config.values, key);

  const get = (key: string, fallback?: Value): Value | undefined => {
    if (Object.hasOwn(config.values, key)) {
      return config.values[key];
    }
    if (easeApplies(key)) {
      return ease[key];
    }
    return tuningGet(config, key, fallback);
  };
  const snapshot = (): Record<string, Value | undefined> =>
    Object.fromEntries(TUNING_SPEC.map(([key, fallback]) => [key, get(key, fallback)]));

  const emit = (keys: string[]): void => {
    try {
      target.dispatchEvent?.(
        new CustomEvent("pinkie:tuning-change", { detail: { keys, level: config.level } }),
      );
    } catch {
      // Event dispatch must never break a settings write.
    }
  };
  const changedKeys = (before: Record<string, Value | undefined>): string[] => {
    const after = snapshot();
    return Object.keys(after).filter((key) => after[key] !== before[key]);
  };

  const save = (next: unknown): void => {
    const before = snapshot();
    config = cleanTuningConfig(next);
    try {
      if (config.level === "standard" && Object.keys(config.values).length === 0 && !config.auto) {
        target.localStorage?.removeItem(TUNING_KEY);
      } else {
        // 自动减负 is off by default; `auto` is written only when switched on.
        target.localStorage?.setItem(
          TUNING_KEY,
          JSON.stringify(
            config.auto
              ? config
              : { version: config.version, level: config.level, values: config.values },
          ),
        );
      }
    } catch {
      // Storage unavailable: keep the in-memory config.
    }
    emit(changedKeys(before));
  };

  target.addEventListener?.("storage", (event) => {
    if (event.key !== TUNING_KEY) {
      return;
    }
    const before = snapshot();
    config = readStored();
    emit(changedKeys(before));
  });

  return Object.freeze({
    KEY: TUNING_KEY,
    VERSION: TUNING_VERSION,
    LEVELS: TUNING_LEVELS,
    DEFAULTS: TUNING_DEFAULTS,
    OPTIONS: TUNING_OPTIONS,
    PRESETS: TUNING_PRESETS,
    get,
    num: (key: string, fallback: number): number => {
      const value = Number(get(key, fallback));
      return Number.isFinite(value) ? value : fallback;
    },
    pixelRatio: (cap = 2): number => {
      // Same answer on every machine for the same choice: only the screen's
      // density is an input.
      const device = Number(target.devicePixelRatio) || 1;
      const mode = get("render.pixelRatio", "standard");
      if (mode === "low") {
        return 1;
      }
      if (mode === "native") {
        return Math.max(1, device);
      }
      return Math.min(cap, device);
    },
    snapshot,
    get level(): TuningLevel {
      return config.level;
    },
    get overrides(): Record<string, Value> {
      return { ...config.values };
    },
    get auto(): boolean {
      return config.auto;
    },
    get easing(): Record<string, Value> {
      return Object.fromEntries(
        Object.keys(ease)
          .filter(easeApplies)
          .map((key) => [key, ease[key]]),
      );
    },
    setAuto: (on: unknown): void => {
      save({
        version: TUNING_VERSION,
        level: config.level,
        values: config.values,
        auto: Boolean(on),
      });
    },
    setEase: (next: unknown): string[] => {
      const before = snapshot();
      const cleaned: Record<string, Value> = {};
      const entries = next && typeof next === "object" ? Object.entries(next) : [];
      for (const [key, value] of entries) {
        if (!isValidTuningValue(key, value)) {
          continue;
        }
        const options = TUNING_OPTIONS[key];
        if (options.indexOf(value as Value) <= options.indexOf(TUNING_DEFAULTS[key])) {
          cleaned[key] = value as Value;
        }
      }
      ease = cleaned;
      const keys = changedKeys(before);
      if (keys.length > 0) {
        emit(keys);
      }
      return keys;
    },
    setLevel: (level: string): void => {
      if (!TUNING_LEVELS.includes(level as TuningLevel)) {
        return;
      }
      save({ version: TUNING_VERSION, level, values: {}, auto: config.auto });
    },
    set: (key: string, value: unknown): boolean => {
      const next = tuningWithOverride(config, key, value);
      if (!next) {
        return false;
      }
      save(next);
      return true;
    },
    reset: (): void => {
      save({ version: TUNING_VERSION, level: "standard", values: {}, auto: false });
    },
  });
}

/**
 * Installs the store on `window.PinkieTuning` (+ `Pinkie.tuning`). Returns the
 * API, or null when a legacy `PinkieTuning` already exists.
 */
export function installPinkieTuning(
  target: TuningTarget = globalThis as unknown as TuningTarget,
): PinkieTuningApi | null {
  if (Object.hasOwn(target, "PinkieTuning")) {
    return null;
  }
  const api = createPinkieTuning(target);
  Object.defineProperty(target, "PinkieTuning", {
    value: api,
    writable: false,
    enumerable: true,
    configurable: true,
  });
  const existingPinkie = target.Pinkie;
  if (
    existingPinkie === null ||
    existingPinkie === undefined ||
    typeof existingPinkie === "object"
  ) {
    const pinkie = (existingPinkie as Record<string, unknown> | null) ?? {};
    if (pinkie !== existingPinkie) {
      target.Pinkie = pinkie;
    }
    if (!Object.hasOwn(pinkie, "tuning")) {
      Object.defineProperty(pinkie, "tuning", { value: api, enumerable: true, configurable: true });
    }
  }
  return api;
}
