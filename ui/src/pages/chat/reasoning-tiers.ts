/**
 * K6-11 nine-tier reasoning slider: route kinds, tooltips and the per-session choice
 * storage. Ported 1:1 from `laolao-model-picker.js` (`routeKind`, `routeDescription`,
 * `tierChoice` / `selectedEnhancement` and friends).
 *
 * The nine visual tiers belong to Pinkie, not to a provider's effort enum: the tier the
 * user picked is stored separately from the (verified) wire parameter that is sent.
 * `pinkie:effort-choice:v1:<session>` and `laolao:reasoning-enhance:v1:<session>` are also
 * read by the composer (`sidebar-effort.ts`) and the start page, so the keys must not change.
 *
 * Pure: storage is passed in.
 */
import type { ModelCatalogEntry } from "../../api/types.ts";
import {
  EFFORT_LEVEL_LABELS,
  EFFORT_MATERIAL_RANK,
  EFFORT_MATERIALS,
  nativeTierFor,
  selectionFor,
  type ModelFamily,
  type ModelSelectionState,
} from "./model-family-folding.ts";
import {
  findCatalogEntryByRef,
  toModelLikes,
  type FamilySliderStop,
} from "./model-picker-family.ts";

export type RouteKind = "native" | "fill" | "down";

export const ENHANCEMENT_KEY_PREFIX = "laolao:reasoning-enhance:v1:";
export const TIER_CHOICE_KEY_PREFIX = "pinkie:effort-choice:v1:";

/** How a tier is carried out on the current route: natively, filled in upward, or cut down. */
export function routeKind(level: string, natives: readonly string[]): RouteKind {
  if (!EFFORT_MATERIAL_RANK.has(level)) {
    return "native";
  }
  if (level === "max" || level === "ultra") {
    return "fill";
  }
  const pool = natives.filter((value) => EFFORT_MATERIAL_RANK.has(value));
  if (!pool.length) {
    return "native";
  }
  if (pool.includes(level)) {
    return "native";
  }
  if (level === "adaptive") {
    return "fill";
  }
  const nearest = nativeTierFor(level, pool);
  return (EFFORT_MATERIAL_RANK.get(nearest) ?? 0) > (EFFORT_MATERIAL_RANK.get(level) ?? 0)
    ? "down"
    : "fill";
}

function routeDescriptionRaw(level: string, natives: readonly string[]): string {
  const pool = natives.filter((value) => EFFORT_MATERIAL_RANK.has(value) && value !== "adaptive");
  const top = pool.at(-1) || "off";
  const bottom = pool[0] || "off";
  const name = (value: string) => EFFORT_LEVEL_LABELS[value] || value;
  const kind = routeKind(level, natives);
  if (level === "max") {
    return "碧琪替当前模型多做一步：2 份独立起草（答题是两种解法，做东西是验收清单）+ 打开成品审稿，最多打回 2 轮";
  }
  if (level === "ultra") {
    return "碧琪替当前模型多做一步：3 份独立起草（各换一种做法）+ 打开成品审稿兼仲裁，最多打回 3 轮";
  }
  if (kind === "native") {
    return "当前模型原生支持这一档";
  }
  if (level === "adaptive") {
    return "按每条消息判断：动手的活和难题按 XHigh 做，写东西、做选择按 Medium 做，闲聊和一句话的问题按 Low 做（模拟）";
  }
  if (kind === "down") {
    return `当前模型最低只到 ${name(bottom)}；这一档让回答直接给结论、更快，动手的活仍做必要的一次验证（模拟）`;
  }
  if (level === "xhigh") {
    return `当前模型原生最高到 ${name(top)}；碧琪补 1 份独立起草 + 打开成品审稿，打回 1 轮（模拟）`;
  }
  // Mirrors DEPTH_LADDER in run-contract.mjs: Medium = understand first; High = that plus a
  // self-check before sending; below Medium nothing is added, the nearest native effort is used.
  if (level === "high") {
    return `当前模型原生最高到 ${name(top)}；碧琪先替它拆清要求，交之前再逐条核一遍（模拟）`;
  }
  if (level !== "medium") {
    return `当前模型没有这一档，按最接近的 ${name(nativeTierFor(level, pool))} 发送`;
  }
  return `当前模型原生最高到 ${name(top)}；碧琪先替它拆清要求，动手的活先列验收清单（模拟）`;
}

/** Tooltip text for a tier; the Metre skin drops the assistant's name. */
export function routeDescription(level: string, natives: readonly string[], metre = false): string {
  const text = routeDescriptionRaw(level, natives);
  return metre
    ? text.replace(/碧琪替当前模型多做一步/g, "替当前模型多做一步").replace(/碧琪/g, "")
    : text;
}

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

export type TierChoice = { tier: string; model?: string; backend?: string };

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem"> | null | undefined;

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/** `max` / `ultra` when the session runs an enhanced tier, else "". */
export function readEnhancement(storage: StorageLike, sessionKey: string): "" | "max" | "ultra" {
  if (!sessionKey || !storage) {
    return "";
  }
  const value = safe(() => storage.getItem(ENHANCEMENT_KEY_PREFIX + sessionKey), null);
  return value === "max" || value === "ultra" ? value : "";
}

export function writeEnhancement(storage: StorageLike, sessionKey: string, tier: string): void {
  if (!sessionKey || !storage) {
    return;
  }
  safe(() => {
    if (tier === "max" || tier === "ultra") {
      storage.setItem(ENHANCEMENT_KEY_PREFIX + sessionKey, tier);
    } else {
      storage.removeItem(ENHANCEMENT_KEY_PREFIX + sessionKey);
    }
  }, undefined);
}

export function readTierChoice(storage: StorageLike, sessionKey: string): TierChoice | null {
  if (!sessionKey || !storage) {
    return null;
  }
  const value = safe(
    () => JSON.parse(storage.getItem(TIER_CHOICE_KEY_PREFIX + sessionKey) || "null") as unknown,
    null,
  ) as TierChoice | null;
  return value && EFFORT_MATERIAL_RANK.has(value.tier) ? value : null;
}

export function writeTierChoice(
  storage: StorageLike,
  sessionKey: string,
  choice: TierChoice | null,
): void {
  if (!sessionKey || !storage) {
    return;
  }
  safe(() => {
    if (choice) {
      storage.setItem(TIER_CHOICE_KEY_PREFIX + sessionKey, JSON.stringify(choice));
    } else {
      storage.removeItem(TIER_CHOICE_KEY_PREFIX + sessionKey);
    }
  }, undefined);
}

/**
 * The tier the slider should show: an enhanced tier wins; otherwise the stored choice,
 * but only while it still matches the model and the wire level actually in effect.
 */
export function chosenTier(params: {
  storage: StorageLike;
  sessionKey: string;
  selectedModel: string;
  thinkingLevel: string;
}): string {
  const enhanced = readEnhancement(params.storage, params.sessionKey);
  if (enhanced) {
    return enhanced;
  }
  const choice = readTierChoice(params.storage, params.sessionKey);
  if (!choice) {
    return "";
  }
  if (params.selectedModel && choice.model && choice.model !== params.selectedModel) {
    return "";
  }
  if (params.thinkingLevel && choice.backend && choice.backend !== params.thinkingLevel) {
    return "";
  }
  return choice.tier;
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
  storage: StorageLike;
  sessionKey: string;
  /** Tier already chosen in the open picker (draft), if any. */
  draftTier?: string;
  metre?: boolean;
}): NineTierView {
  const natives = (params.familyStops ?? params.nativeStops).map((stop) => stop.value);
  const stops = nineTierStops();
  const stored = chosenTier({
    storage: params.storage,
    sessionKey: params.sessionKey,
    selectedModel: params.selectedModelValue,
    thinkingLevel: params.selectedThinkingValue,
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
  const sent = tier ? selectionFor(state, tier, natives).backend : "";
  const effective =
    (params.family
      ? params.family.implied[
          selectionFor(state, tier || "high", natives).model.replace(/^[^/]*\//, "")
        ]
      : "") || sent;
  return {
    stops,
    tier,
    explicit: params.draftTier != null || stored !== "",
    natives,
    routes,
    tooltip: tier
      ? tierTooltip({ tier, natives, sent: effective || sent, metre: params.metre })
      : "",
  };
}
