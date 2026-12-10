/**
 * K6-11 model-picker wiring helpers: bridge between the picker's provider-grouped
 * catalog options and the pure effort-family engine (`model-family-folding.ts`).
 *
 * Mirrors what the legacy `laolao-model-picker.js` did on top of the native picker:
 *   - fold endpoint-level effort variants (`gemini-3.6-flash-low|medium|high`) into
 *     one choice named after the family,
 *   - route a tier chosen on the reasoning slider to the endpoint that carries it,
 *   - let the slider span the endpoint levels even though each endpoint is fixed.
 *
 * Pure: no DOM, storage or globals.
 */
import type { ModelCatalogEntry } from "../../api/types.ts";
import { buildQualifiedChatModelValue } from "../../lib/chat/model-ref.ts";
import {
  EFFORT_LEVEL_LABELS,
  EFFORT_MATERIAL_RANK,
  modelFamily,
  type ModelFamily,
  type ModelLike,
} from "./model-family-folding.ts";

export type FamilyFoldableOption = { value: string; label: string; provider: string };

export type FoldedModelOption<T extends FamilyFoldableOption> = T & {
  /** Family this choice stands for; null for an ordinary model. */
  family: ModelFamily | null;
  /** Every qualified model ref that belongs to this choice (always includes `value`). */
  sources: string[];
};

export type FamilySliderStop = { value: string; label: string };

/** Catalog entries as the pure engine's `ModelLike`. */
export function toModelLikes(catalog: readonly ModelCatalogEntry[]): ModelLike[] {
  return catalog.map((entry) => ({
    id: entry.id,
    provider: entry.provider,
    name: entry.name,
    available: entry.available,
    contextWindow: entry.contextWindow,
    reasoning: entry.reasoning,
    input: entry.input,
  }));
}

function qualified(entry: { id: string; provider: string }): string {
  return buildQualifiedChatModelValue(entry.id, entry.provider);
}

/** The catalog entry a qualified ref (`provider/id`) points at, case-insensitively. */
export function findCatalogEntryByRef(
  catalog: readonly ModelCatalogEntry[],
  ref: string,
): ModelCatalogEntry | undefined {
  const wanted = ref.trim().toLowerCase();
  if (!wanted) {
    return undefined;
  }
  return catalog.find((entry) => qualified(entry).toLowerCase() === wanted);
}

/** Family of the model a qualified ref points at, or null. */
export function familyForModelRef(
  catalog: readonly ModelCatalogEntry[],
  ref: string,
): ModelFamily | null {
  const entry = findCatalogEntryByRef(catalog, ref);
  if (!entry) {
    return null;
  }
  const models = toModelLikes(catalog);
  const family = modelFamily(
    models.find((model) => model.provider === entry.provider && model.id === entry.id) ?? null,
    models,
  );
  return family;
}

/**
 * Folds family variants into one option each (the family's canonical endpoint,
 * named after the family). Ordinary options pass through unchanged, in order.
 * The default option (empty value) is never folded.
 */
export function foldChatModelOptions<T extends FamilyFoldableOption>(
  options: readonly T[],
  catalog: readonly ModelCatalogEntry[],
): Array<FoldedModelOption<T>> {
  const models = toModelLikes(catalog);
  const folded: Array<FoldedModelOption<T>> = [];
  const seen = new Set<string>();
  for (const option of options) {
    const entry = option.value ? findCatalogEntryByRef(catalog, option.value) : undefined;
    const model = entry
      ? models.find(
          (candidate) => candidate.provider === entry.provider && candidate.id === entry.id,
        )
      : undefined;
    const family = model ? modelFamily(model, models) : null;
    if (!family) {
      folded.push({ ...option, family: null, sources: [option.value] });
      continue;
    }
    const canonical = qualified({ id: family.canonical, provider: family.provider });
    if (seen.has(canonical)) {
      continue;
    }
    seen.add(canonical);
    folded.push({
      ...option,
      value: canonical,
      label: family.label,
      family,
      sources: family.ids.map((id) => qualified({ id, provider: family.provider })),
    });
  }
  return folded;
}

/** Index of the folded option a (possibly routed) model ref belongs to, or -1. */
export function findFoldedOptionIndex<T extends FamilyFoldableOption>(
  options: ReadonlyArray<FoldedModelOption<T>>,
  ref: string,
): number {
  const wanted = ref.trim().toLowerCase();
  return options.findIndex((option) =>
    option.sources.some((source) => source.toLowerCase() === wanted),
  );
}

function rank(value: string): number {
  return EFFORT_MATERIAL_RANK.get(value) ?? Number.MAX_SAFE_INTEGER;
}

/**
 * Slider stops for a family: the levels its endpoints carry, ordered by effort. When the
 * family also has a flexible endpoint (`-tiered`, or a reasoning endpoint with native
 * efforts) the current endpoint's native stops join in. Without one, every endpoint is
 * fixed, so the native levels would promise tiers nothing can deliver and are ignored.
 * A single stop (or none) adds nothing over the native slider, so null is returned.
 */
export function familySliderStops(
  family: ModelFamily | null,
  nativeStops: readonly FamilySliderStop[],
  labelFor: (level: string) => string = (level) => EFFORT_LEVEL_LABELS[level] ?? level,
): FamilySliderStop[] | null {
  if (!family) {
    return null;
  }
  const byValue = new Map<string, FamilySliderStop>();
  if (family.flexibleRoute) {
    for (const stop of nativeStops) {
      if (stop.value) {
        byValue.set(stop.value, stop);
      }
    }
  }
  for (const level of family.endpointLevels) {
    if (level === "adaptive" || byValue.has(level)) {
      continue;
    }
    byValue.set(level, { value: level, label: labelFor(level) });
  }
  const stops = [...byValue.values()].toSorted((a, b) => rank(a.value) - rank(b.value));
  return stops.length > 1 ? stops : null;
}

/**
 * The tier a family slider shows. A fixed endpoint (`foo-high`) carries its level in
 * the model itself, so that wins; a flexible endpoint falls back to the explicit
 * thinking level, then the session default.
 */
export function familyTierFor(params: {
  family: ModelFamily;
  catalog: readonly ModelCatalogEntry[];
  modelRef: string;
  thinkingValue: string;
  thinkingDefault: string;
}): string {
  const entry = findCatalogEntryByRef(params.catalog, params.modelRef);
  const implied = entry ? params.family.implied[entry.id] : undefined;
  if (implied && entry?.id !== params.family.flexibleRoute) {
    return implied;
  }
  return params.thinkingValue || params.thinkingDefault || "";
}
