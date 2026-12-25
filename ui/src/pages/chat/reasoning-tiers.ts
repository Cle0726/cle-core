// K6-11: translate the native picker draft into the nine-tier view. Tier semantics
// and per-session storage stay in #616's shared picker library.
import type { ModelCatalogEntry } from "../../api/types.ts";
import {
  chosenTier,
  routeDescription,
  routeKind,
  type RouteKind,
  type TierStorage,
} from "../../lib/model-picker/reasoning-tiers.ts";
import { findCatalogEntryByRef, toModelLikes } from "./model-catalog-presentation.ts";
import {
  EFFORT_LEVEL_LABELS,
  EFFORT_MATERIALS,
  selectionFor,
  type ModelFamily,
  type ModelSelectionState,
} from "./model-family-folding.ts";
import type { FamilySliderStop } from "./model-picker-family.ts";

/** The nine tiers in slider order, labelled like the legacy slider. */
export function nineTierStops(): Array<{ value: string; label: string }> {
  return EFFORT_MATERIALS.map((value) => ({ value, label: EFFORT_LEVEL_LABELS[value] ?? value }));
}

/** `aria-valuetext` / tooltip for a tier, including what is actually sent. */
export function tierTooltip(params: {
  tier: string;
  natives: readonly string[];
  /** Effort level the route really sends (the wire value or the endpoint's implied tier). */
  sent: string;
  metre?: boolean;
}): string {
  const name = EFFORT_LEVEL_LABELS[params.tier] || params.tier;
  const description = routeDescription(params.tier, params.natives, params.metre);
  const effective = EFFORT_LEVEL_LABELS[params.sent] || params.sent;
  const sentNote =
    params.natives.length && params.sent !== params.tier && !["max", "ultra"].includes(params.tier)
      ? `；实际发送 ${effective}`
      : "";
  return `${name}：${description}${params.natives.length ? sentNote : ""}`;
}

// ---------- nine-tier slider view model ----------

export type NineTierView = {
  stops: FamilySliderStop[];
  /** Tier the slider is on ("" when nothing was chosen and there is no default). */
  tier: string;
  /** True when the tier was picked (this session or earlier), not just the default. */
  explicit: boolean;
  /** Effort levels the current route offers directly (endpoint levels or native levels). */
  natives: string[];
  /** Actual backend options for the current endpoint, not the semantic family stops. */
  wireValues: string[];
  /** Route kind per stop value, for the marks on the slider. */
  routes: Record<string, RouteKind>;
  /** Tooltip / aria-valuetext of the current tier. */
  tooltip: string;
};

function selectionState(params: {
  catalog: readonly ModelCatalogEntry[];
  selectedModelValue: string;
  thinkingDefaultValue: string;
  selectedThinkingValue: string;
}): ModelSelectionState {
  const entry = findCatalogEntryByRef(params.catalog, params.selectedModelValue);
  return {
    models: toModelLikes(params.catalog),
    selectedModel: params.selectedModelValue,
    session: entry
      ? {
          model: entry.id,
          modelProvider: entry.provider,
          thinkingDefault: params.thinkingDefaultValue,
          thinkingLevel: params.selectedThinkingValue || null,
        }
      : null,
  };
}

/**
 * What a tier sends: the model it routes to (a family moves between endpoints) and the
 * thinking level the target route accepts (`nativeTierFor` rounds to the nearest native one).
 */
export function selectNineTier(params: {
  catalog: readonly ModelCatalogEntry[];
  selectedModelValue: string;
  thinkingDefaultValue: string;
  selectedThinkingValue: string;
  nativeValues: readonly string[];
  tier: string;
}): { model: string; thinking: string } {
  const state = selectionState(params);
  const picked = selectionFor(state, params.tier, params.nativeValues);
  return { model: picked.model || params.selectedModelValue, thinking: picked.backend };
}

export function resolveNineTier(params: {
  catalog: readonly ModelCatalogEntry[];
  selectedModelValue: string;
  selectedThinkingValue: string;
  thinkingDefaultValue: string;
  nativeStops: readonly FamilySliderStop[];
  familyStops: readonly FamilySliderStop[] | null;
  family: ModelFamily | null;
  storage: TierStorage;
  sessionKey: string;
  /** Tier already chosen in the open picker (draft), if any. */
  draftTier?: string;
  ignoreStoredTier?: boolean;
  metre?: boolean;
}): NineTierView {
  const natives = (params.familyStops ?? params.nativeStops).map((stop) => stop.value);
  // A fixed endpoint can support only "off" on the wire while the family
  // presents low/high as semantic route stops. Never pass visual tier values
  // to the backend's enum mapping.
  const wireValues = params.nativeStops.length
    ? params.nativeStops.map((stop) => stop.value)
    : ["off"];
  const stops = nineTierStops();
  const stored = params.ignoreStoredTier
    ? ""
    : chosenTier(params.storage, params.sessionKey, {
        selectedModel: params.selectedModelValue,
        session: { thinkingLevel: params.selectedThinkingValue },
      });
  const fallback =
    (params.family && params.familyStops
      ? (params.family.implied[
          findCatalogEntryByRef(params.catalog, params.selectedModelValue)?.id ?? ""
        ] ?? "")
      : "") ||
    params.selectedThinkingValue ||
    params.thinkingDefaultValue;
  const tier = params.draftTier ?? (stored || fallback);
  const routes: Record<string, RouteKind> = {};
  for (const stop of stops) {
    routes[stop.value] = routeKind(stop.value, natives);
  }
  const state = selectionState(params);
  const sent = tier ? selectionFor(state, tier, wireValues).backend : "";
  const effective =
    (params.family
      ? params.family.implied[
          selectionFor(state, tier || "high", wireValues).model.replace(/^[^/]*\//, "")
        ]
      : "") || sent;
  return {
    stops,
    tier,
    explicit: params.draftTier != null || stored !== "",
    natives,
    wireValues,
    routes,
    tooltip: tier
      ? tierTooltip({ tier, natives, sent: effective || sent, metre: params.metre })
      : "",
  };
}
