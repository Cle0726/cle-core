// Pure model effort-family folding and catalog presentation engine.
//
// Ported 1:1 from the Pinkie model-picker injection
// (`ui/injections/laolao-model-picker.js`, the `nativeTierFor` … `presentationModels`
// block). No DOM, CSS, storage, `window.__*` or Node dependencies live here: this
// module only maps a gateway model catalog into picker rows and routes a visual
// effort tier onto the endpoint the selected model family actually exposes.

export type ModelOriginLike = {
  provider?: string | null;
  id?: string | null;
};

export type ModelCompat = {
  supportedReasoningEfforts?: readonly string[] | null;
};

export type ModelLike = {
  id: string;
  provider: string;
  name?: string;
  available?: boolean;
  contextWindow?: number;
  reasoning?: boolean;
  input?: readonly string[];
  api?: string;
  compat?: ModelCompat | null;
  /** Session-level fallback carried onto a catalog entry by some callers; undefined for
   *  ordinary catalog models. Kept for 1:1 parity with the injection's `selected.thinkingDefault`
   *  read in `modelSelectionPatch`. */
  thinkingDefault?: string | null;
};

export type ModelSelectionPatch = {
  model: string | null;
  thinkingLevel?: string | null;
  reasoningLevel?: string;
};

export type ModelSession = {
  model?: string | null;
  modelProvider?: string | null;
  thinkingDefault?: string | null;
  thinkingLevel?: string | null;
};

export type ModelSelectionState = {
  models: readonly ModelLike[];
  session?: ModelSession | null;
  selectedModel?: string | null;
};

export type ModelFamily = {
  provider: string;
  label: string;
  canonical: string;
  ids: string[];
  byLevel: Record<string, string>;
  implied: Record<string, string>;
  endpointLevels: string[];
  flexibleRoute: string;
  dynamic?: boolean;
};

export type FixedModelFamily = {
  provider: string;
  label: string;
  canonical: string;
  ids: string[];
  byLevel: Record<string, string>;
  implied: Record<string, string>;
};

export type PresentedModel = ModelLike & {
  name: string;
  family: ModelFamily | null;
  sources: string[];
  /** Internal one-letter channel marker; retained so callers can reuse it. */
  _channel?: string;
};

/* The upstream slider is not always the same length. Some models expose only
   low/high, while others expose the full off -> ultra ladder. Never infer a
   material from a percentage: use the actual semantic value supplied by the
   model picker so "high" cannot accidentally receive a middle-step skin. */
export const EFFORT_MATERIALS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "adaptive",
  "max",
  "ultra",
] as const;

export type EffortMaterial = (typeof EFFORT_MATERIALS)[number];

export const EFFORT_MATERIAL_RANK: ReadonlyMap<string, number> = new Map(
  EFFORT_MATERIALS.map((name, index) => [name, index] as const),
);

export const EFFORT_LEVEL_LABELS: Readonly<Record<string, string>> = {
  off: "关闭",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "XHigh",
  adaptive: "Adaptive",
  max: "Max",
  ultra: "Ultra",
};

/* Fold endpoint-level effort variants into the existing reasoning slider.
   Lite, image, agent and fast endpoints remain distinct models. */
export const FIXED_MODEL_FAMILIES: readonly FixedModelFamily[] = [
  {
    provider: "mm",
    label: "Gemini 2.5 Flash",
    canonical: "gemini-2.5-flash",
    ids: ["gemini-2.5-flash", "gemini-2.5-flash-thinking"],
    byLevel: {
      off: "gemini-2.5-flash",
      minimal: "gemini-2.5-flash-thinking",
      low: "gemini-2.5-flash-thinking",
      medium: "gemini-2.5-flash-thinking",
      high: "gemini-2.5-flash-thinking",
      xhigh: "gemini-2.5-flash-thinking",
      adaptive: "gemini-2.5-flash-thinking",
      max: "gemini-2.5-flash-thinking",
      ultra: "gemini-2.5-flash-thinking",
    },
    implied: {},
  },
  {
    provider: "mm",
    label: "Gemini 3.5 Flash",
    canonical: "gemini-3.5-flash-low",
    ids: ["gemini-3.5-flash-extra-low", "gemini-3.5-flash-low"],
    byLevel: {
      off: "gemini-3.5-flash-extra-low",
      minimal: "gemini-3.5-flash-extra-low",
      low: "gemini-3.5-flash-low",
      medium: "gemini-3.5-flash-low",
      high: "gemini-3.5-flash-low",
      xhigh: "gemini-3.5-flash-low",
      adaptive: "gemini-3.5-flash-low",
      max: "gemini-3.5-flash-low",
      ultra: "gemini-3.5-flash-low",
    },
    implied: {
      "gemini-3.5-flash-extra-low": "minimal",
      "gemini-3.5-flash-low": "low",
    },
  },
  {
    provider: "mm",
    label: "Gemini 3.6 Flash",
    canonical: "gemini-3.6-flash-tiered",
    ids: [
      "gemini-3.6-flash-high",
      "gemini-3.6-flash-low",
      "gemini-3.6-flash-medium",
      "gemini-3.6-flash-tiered",
    ],
    byLevel: {
      off: "gemini-3.6-flash-tiered",
      minimal: "gemini-3.6-flash-tiered",
      low: "gemini-3.6-flash-low",
      medium: "gemini-3.6-flash-medium",
      high: "gemini-3.6-flash-high",
      xhigh: "gemini-3.6-flash-tiered",
      adaptive: "gemini-3.6-flash-tiered",
      max: "gemini-3.6-flash-tiered",
      ultra: "gemini-3.6-flash-tiered",
    },
    implied: {
      "gemini-3.6-flash-low": "low",
      "gemini-3.6-flash-medium": "medium",
      "gemini-3.6-flash-high": "high",
    },
  },
  {
    provider: "mm",
    label: "Gemini 3.8 Flash",
    canonical: "gemini-3.8-flash-tiered",
    ids: [
      "gemini-3.8-flash",
      "gemini-3.8-flash-high",
      "gemini-3.8-flash-low",
      "gemini-3.8-flash-medium",
      "gemini-3.8-flash-tiered",
    ],
    byLevel: {
      off: "gemini-3.8-flash-tiered",
      minimal: "gemini-3.8-flash-tiered",
      low: "gemini-3.8-flash-low",
      medium: "gemini-3.8-flash-medium",
      high: "gemini-3.8-flash-high",
      xhigh: "gemini-3.8-flash-tiered",
      adaptive: "gemini-3.8-flash-tiered",
      max: "gemini-3.8-flash-tiered",
      ultra: "gemini-3.8-flash-tiered",
    },
    implied: {
      "gemini-3.8-flash-low": "low",
      "gemini-3.8-flash-medium": "medium",
      "gemini-3.8-flash-high": "high",
    },
  },
  {
    provider: "mm",
    label: "Gemini 4 Argon",
    canonical: "gemini-4-argon-high",
    ids: ["gemini-4-argon", "gemini-4-argon-high"],
    byLevel: {
      off: "gemini-4-argon",
      minimal: "gemini-4-argon",
      low: "gemini-4-argon-high",
      medium: "gemini-4-argon-high",
      high: "gemini-4-argon-high",
      xhigh: "gemini-4-argon-high",
      adaptive: "gemini-4-argon-high",
      max: "gemini-4-argon-high",
      ultra: "gemini-4-argon-high",
    },
    implied: {
      "gemini-4-argon": "off",
      "gemini-4-argon-high": "high",
    },
  },
];

export const FAMILY_SUFFIX =
  /-(extra-low|non-reasoning|reasoning|thinking|tiered|adaptive|minimal|xhigh|high|medium|low|off|max|ultra)$/;

// The nine visual choices belong to Pinkie, not to a provider's effort enum.
// Keep the UI preference separate from the verified wire parameter.
export function nativeTierFor(tier: string, values: readonly string[], defaultLevel = ""): string {
  const native = values.filter((value) => EFFORT_MATERIAL_RANK.has(value));
  if (!native.length) {
    return "off";
  }
  if (native.includes(tier)) {
    return tier;
  }
  if (tier === "adaptive") {
    return native.includes(defaultLevel)
      ? defaultLevel
      : native.includes("medium")
        ? "medium"
        : native.find((value) => value !== "off") || native[0];
  }
  const target = EFFORT_MATERIAL_RANK.get(tier) ?? EFFORT_MATERIAL_RANK.get("high") ?? 4;
  const rank = (value: string): number => EFFORT_MATERIAL_RANK.get(value) ?? 0;
  return [...native].toSorted(
    (a, b) => Math.abs(rank(a) - target) - Math.abs(rank(b) - target) || rank(a) - rank(b),
  )[0];
}

// These six fixed-effort endpoints are the Antigravity source shown by the user.
// Their unsuffixed Claude 5.5 siblings are a different upstream source.
export function modelOrigin(model: ModelOriginLike | null | undefined): string {
  const provider = String(model?.provider || "").toLowerCase();
  if (/^(?:antigravity|tab)$/.test(provider)) {
    return "antigravity";
  }
  return provider === "mm" &&
    /^claude-(?:sonnet|opus)-5-5-(?:low|medium|high)$/.test(model?.id || "")
    ? "antigravity"
    : "";
}

export function modelSourceLabel(model: ModelOriginLike | null | undefined, name: string): string {
  return modelOrigin(model) === "antigravity"
    ? String(name).replace(/\s*[·•]\s*At$/i, "") + " ·At"
    : name;
}

/**
 * Merge adjacent one/two-digit version segments so "5-5" renders as "5.5".
 * Long numeric tails (dates such as claude-opus-4-20250514) stay untouched.
 * Inlined from `laolao-model-name-util.js` so this module stays self-contained.
 */
export function joinVersionDigits(parts: readonly string[]): string[] {
  const merged: string[] = [];
  for (const part of parts) {
    const prev = merged.at(-1);
    if (prev !== undefined && /^\d{1,2}$/.test(prev) && /^\d{1,2}$/.test(part)) {
      merged[merged.length - 1] = `${prev}.${part}`;
    } else {
      merged.push(part);
    }
  }
  return merged;
}

export function routedFamilyId(family: ModelFamily, level: string): string {
  if (family.byLevel[level]) {
    return family.byLevel[level];
  }
  if (family.flexibleRoute) {
    return family.flexibleRoute;
  }
  const ranked = family.endpointLevels.filter((value) => value !== "adaptive");
  const target = EFFORT_MATERIAL_RANK.get(level) ?? 4;
  const rank = (value: string): number => EFFORT_MATERIAL_RANK.get(value) ?? 0;
  const sorted = ranked.toSorted((a, b) => Math.abs(rank(a) - target) - Math.abs(rank(b) - target));
  return sorted[0] ? family.byLevel[sorted[0]] : family.canonical;
}

const dynamicFamilyBucketsCache = new WeakMap<
  readonly ModelLike[],
  { length: number; buckets: Map<string, ModelLike[]> }
>();

function dynamicFamilyBuckets(catalog: readonly ModelLike[]): Map<string, ModelLike[]> {
  const cached = dynamicFamilyBucketsCache.get(catalog);
  if (cached && cached.length === catalog.length) {
    return cached.buckets;
  }
  const buckets = new Map<string, ModelLike[]>();
  for (const entry of catalog) {
    if (entry.available === false) {
      continue;
    }
    const base = entry.id.replace(FAMILY_SUFFIX, "");
    const key = `${entry.provider}\0${modelOrigin(entry)}\0${base}`;
    const list = buckets.get(key);
    if (list) {
      list.push(entry);
    } else {
      buckets.set(key, [entry]);
    }
  }
  dynamicFamilyBucketsCache.set(catalog, { length: catalog.length, buckets });
  return buckets;
}

export function dynamicFamily(
  model: ModelLike | null | undefined,
  catalog: readonly ModelLike[] | null | undefined,
): ModelFamily | null {
  if (!model || !catalog?.length) {
    return null;
  }
  const base = model.id.replace(FAMILY_SUFFIX, "");
  const key = `${model.provider}\0${modelOrigin(model)}\0${base}`;
  const variants = dynamicFamilyBuckets(catalog).get(key) ?? [];
  if (variants.length < 2) {
    return null;
  }
  // Context length and reasoning flags can legitimately differ by effort
  // endpoint. Modalities and API families still delimit distinct models.
  const signatures = variants
    .filter((entry) => Array.isArray(entry.input))
    .map((entry) => JSON.stringify([...(entry.input ?? [])].toSorted()));
  if (
    new Set(signatures).size > 1 ||
    new Set(variants.map((entry) => entry.api).filter(Boolean)).size > 1
  ) {
    return null;
  }
  const canonicalModel =
    variants.find((entry) => entry.id === base) ||
    variants.find((entry) => entry.id === `${base}-tiered`) ||
    variants.find((entry) => entry.id === `${base}-reasoning` || entry.id === `${base}-thinking`) ||
    variants.find((entry) => entry.id === `${base}-low`) ||
    variants[0]!;
  const ids = variants.map((entry) => entry.id);
  const byLevel: Record<string, string> = {};
  const implied: Record<string, string> = {};
  let flexibleRoute = "";
  for (const entry of variants) {
    const suffix = entry.id === base ? "" : entry.id.slice(base.length + 1);
    if (EFFORT_MATERIAL_RANK.has(suffix) || suffix === "extra-low") {
      const level = suffix === "extra-low" ? "minimal" : suffix;
      byLevel[level] = entry.id;
      implied[entry.id] = level;
    }
    if (suffix === "non-reasoning") {
      byLevel.off = entry.id;
      implied[entry.id] = "off";
    }
    const nativeEfforts = entry.compat?.supportedReasoningEfforts?.length;
    if (/^(?:reasoning|thinking)$/.test(suffix) && !nativeEfforts) {
      byLevel.high ||= entry.id;
      implied[entry.id] = "high";
    }
    if (
      suffix === "tiered" ||
      (/^(?:reasoning|thinking)$/.test(suffix) && nativeEfforts) ||
      (!suffix && entry.reasoning !== false && nativeEfforts)
    ) {
      flexibleRoute ||= entry.id;
    }
    if (!suffix && entry.reasoning === false) {
      byLevel.off ||= entry.id;
    }
  }
  flexibleRoute =
    variants.find((entry) => entry.id === `${base}-tiered`)?.id ||
    variants.find(
      (entry) =>
        (entry.id === `${base}-reasoning` || entry.id === `${base}-thinking`) &&
        entry.compat?.supportedReasoningEfforts?.length,
    )?.id ||
    flexibleRoute;
  const known = FIXED_MODEL_FAMILIES.find(
    (entry) => entry.provider === model.provider && entry.ids.some((id) => ids.includes(id)),
  );
  if (known?.byLevel.off === base && ids.includes(base)) {
    byLevel.off ||= known.byLevel.off;
  }
  const endpointLevels = EFFORT_MATERIALS.filter((level) => Object.hasOwn(byLevel, level));
  const highest = [...endpointLevels]
    // oxlint-disable-next-line unicorn/prefer-array-find -- takes the last match; find() would take the first
    .filter((level) => !["off", "adaptive"].includes(level))
    .at(-1);
  const enhancedRoute =
    flexibleRoute || (highest === undefined ? undefined : byLevel[highest]) || canonicalModel.id;
  byLevel.max ||= enhancedRoute;
  byLevel.ultra ||= enhancedRoute;
  const generated = joinVersionDigits(base.split("-"))
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(" ");
  const labelSource =
    canonicalModel.name && canonicalModel.name !== canonicalModel.id
      ? canonicalModel.name
      : generated;
  const label =
    known?.label ||
    String(labelSource)
      .replace(/\s*[·•]\s*At$/i, "")
      .replace(
        /(?:[\s·_-]+)(?:extra[ -]low|non[ -]reasoning|reasoning|thinking|tiered|adaptive|minimal|xhigh|high|medium|low|off|max|ultra)$/i,
        "",
      )
      .trim();
  return {
    provider: model.provider,
    label: modelSourceLabel(model, label || base),
    canonical: canonicalModel.id,
    ids,
    byLevel,
    implied,
    endpointLevels,
    flexibleRoute,
    dynamic: true,
  };
}

export function modelFamily(
  model: ModelLike | null | undefined,
  catalog: readonly ModelLike[] | null | undefined,
): ModelFamily | null {
  return model && Array.isArray(catalog) ? dynamicFamily(model, catalog) : null;
}

/** The family of the model the session currently runs, or null. */
export function familyForSession(state: ModelSelectionState): ModelFamily | null {
  const session = state.session;
  if (!session?.model) {
    return null;
  }
  return modelFamily({ provider: session.modelProvider ?? "", id: session.model }, state.models);
}

export function familyTargetModel(state: ModelSelectionState, level: string): string {
  const family = familyForSession(state);
  if (!family) {
    return "";
  }
  const id = routedFamilyId(family, level);
  return state.models.some((model) => model.provider === family.provider && model.id === id)
    ? `${family.provider}/${id}`
    : `${family.provider}/${family.canonical}`;
}

export function selectionFor(
  state: ModelSelectionState,
  tier: string,
  backendValues: readonly string[],
): { model: string; backend: string } {
  const model = familyTargetModel(state, tier) || state.selectedModel || "";
  const entry = state.models.find((item) => `${item.provider}/${item.id}` === model);
  const declared = entry?.compat?.supportedReasoningEfforts?.map((value) =>
    value === "none" ? "off" : value,
  );
  const targetValues =
    model && state.selectedModel && model !== state.selectedModel
      ? declared?.length
        ? declared
        : entry?.reasoning === false || FAMILY_SUFFIX.test(entry?.id || "")
          ? ["off"]
          : backendValues
      : backendValues;
  return {
    model,
    backend: nativeTierFor(tier, targetValues, state.session?.thinkingDefault ?? ""),
  };
}

// Ported 1:1 from the injection's `modelSelectionPatch(value, family, models, level)`
// (laolao-model-picker.js, model-option click handler). `family` there is just the
// truthy dataset string gating whether to re-resolve a dynamic family from `selected`;
// the actual routing family is always recomputed via `modelFamily`. The workbuddy
// streaming override is additive to the family branch, not exclusive with it.
export function modelSelectionPatch(
  value: string,
  family: string | null | undefined,
  models: readonly ModelLike[] = [],
  level = "",
): ModelSelectionPatch {
  let selected = models.find((model) => `${model.provider}/${model.id}` === value);
  const routeFamily = family ? modelFamily(selected, models) : null;
  let thinkingLevel: string | undefined;
  if (routeFamily) {
    const id = routedFamilyId(
      routeFamily,
      level || routeFamily.implied[selected?.id ?? ""] || selected?.thinkingDefault || "high",
    );
    // oxlint-disable-next-line eslint/no-param-reassign -- intentional rewrite of the selected route value
    value = `${routeFamily.provider}/${id}`;
    selected =
      models.find((model) => model.provider === routeFamily.provider && model.id === id) ||
      selected;
    const requested = routeFamily.implied[id] || level || "high";
    const fixedEffort =
      FAMILY_SUFFIX.test(selected?.id ?? "") &&
      !selected?.compat?.supportedReasoningEfforts?.length;
    thinkingLevel =
      selected?.reasoning === false || fixedEffort
        ? "off"
        : ["max", "ultra"].includes(requested)
          ? "high"
          : requested;
  }
  const workBuddy =
    selected?.provider === "mm" &&
    selected?.id?.startsWith("workbuddy/") &&
    selected.reasoning === true;
  return {
    model: value || null,
    ...(family ? { thinkingLevel: routeFamily ? (thinkingLevel ?? null) : null } : {}),
    ...(workBuddy ? { thinkingLevel: "high", reasoningLevel: "stream" } : {}),
  };
}

// 渠道首字母：K = Kiro，C = GitHub Copilot，L = Claude CLI，W = WorkBuddy。
// 只在 id 明确带渠道前缀时才加，普通直连模型（Gemini / Grok / 官方 API）保持原名。
const CHANNEL_TAGS: Readonly<Record<string, string>> = {
  kiro: "K",
  "github-copilot": "C",
  "claude-cli": "L",
  workbuddy: "W",
};

export function channelTag(id: string | null | undefined): string {
  const prefix = String(id || "")
    .toLowerCase()
    .split("/")[0];
  return Object.hasOwn(CHANNEL_TAGS, prefix) ? CHANNEL_TAGS[prefix] : "";
}

// 判断"是不是同一个模型"用的归一化 key：不同渠道给的 ID 写法不同
// （claude-opus-4-6 / claude-opus-4-6-thinking / claude-opus-4 6），
// 去掉渠道前缀、思考档后缀和标点后比较，避免同一个模型被当成两个。
export function baseModelKey(id: string | null | undefined): string {
  return String(id || "")
    .toLowerCase()
    .split("/")
    .at(-1)!
    .replace(/-(?:thinking|reasoning|tiered|adaptive|non-reasoning)$/i, "")
    .replace(/[.\s_-]+/g, "");
}

export function repairModelName(name: string | null | undefined): string {
  return String(name || "").replace(/Â·/g, "·");
}

type NormalizedModel = ModelLike & { name: string; _channel: string };

export function presentationModels(
  models: readonly ModelLike[],
  selectedModel = "",
): PresentedModel[] {
  const normalized: NormalizedModel[] = models.map((model) => {
    // 上游常把渠道名直接写进模型名（"Auto · kiro"），先摘掉；
    // 之后统一用下面的一字母后缀表示渠道，避免"· kiro · K"这种重复。
    const name = repairModelName(model.name || model.id)
      .replace(/\s*[·•]\s*Work\s*Buddy\s*$/i, "")
      .replace(
        /\s*[·•]\s*(?:WB|kiro|github-copilot|claude-cli|workbuddy)(?:\s*[·•]\s*[A-Z])?\s*$/i,
        "",
      );
    // 渠道标记先存着不显示：只有同名模型真的出现多次时才挂后缀，
    // 名称本来就唯一的模型保持干净。
    return { ...model, name: modelSourceLabel(model, name), _channel: channelTag(model.id) };
  });
  const seenFamilies = new Set<string>();
  const folded: PresentedModel[] = normalized.flatMap((model): PresentedModel[] => {
    const family = modelFamily(model, normalized);
    if (!family) {
      return [{ ...model, family: null, sources: [`${model.provider}/${model.id}`] }];
    }
    const key = `${family.provider}/${family.canonical}`;
    if (seenFamilies.has(key)) {
      return [];
    }
    seenFamilies.add(key);
    const representative =
      normalized.find(
        (entry) =>
          entry.provider === family.provider &&
          family.ids.includes(entry.id) &&
          `${entry.provider}/${entry.id}` === selectedModel,
      ) ||
      normalized.find(
        (entry) => entry.provider === family.provider && entry.id === family.canonical,
      ) ||
      model;
    return [
      {
        ...representative,
        id: family.canonical,
        name: family.label,
        family,
        sources: family.ids.map((id) => `${family.provider}/${id}`),
      },
    ];
  });
  const byId = new Map<string, PresentedModel>();
  for (const model of folded) {
    // Provider names are routing details. The same model ID is one choice,
    // but keep every backing route so an existing session stays selected.
    // The official service never folds into the user's own providers: they are
    // billed separately, so both stay pickable.
    const official = model.provider === "official" ? "|official" : "";
    const key = model.id.toLowerCase() + "|" + modelOrigin(model) + official;
    const previous = byId.get(key);
    if (!previous) {
      byId.set(key, model);
      continue;
    }
    const sources = [...new Set([...previous.sources, ...model.sources])];
    const score = (entry: PresentedModel): number =>
      (/^(?:gpt|codex)[-_.]/i.test(entry.id) && entry.provider === "clekk" ? 200 : 0) +
      (entry.provider === selectedModel.slice(0, selectedModel.indexOf("/")) &&
      entry.sources.includes(selectedModel)
        ? 100
        : 0);
    byId.set(key, { ...(score(model) > score(previous) ? model : previous), sources });
  }
  const finalModels = [...byId.values()];
  // 判断"是否重复"要按模型 ID，不能按显示名：同一个 Claude Opus 4.6
  // 经渠道进来可能叫 "Claude Opus 4 6"、直连却叫 "Claude Opus 4.6"，
  // 名称不同但其实是同一个模型，按名字数会漏判。
  const modelKeys = new Map<string, number>();
  for (const model of finalModels) {
    const key = baseModelKey(model.id);
    modelKeys.set(key, (modelKeys.get(key) || 0) + 1);
  }
  // 官方和自己的同名（按 ID 或显示名）时，官方那一行补「· 官方」。
  const sameName = (model: PresentedModel) => [baseModelKey(model.id), baseModelKey(model.name)];
  const own = new Set(
    finalModels
      .filter((model) => model.provider !== "official" && model.available !== false)
      .flatMap(sameName),
  );
  // oxlint-disable-next-line oxc/no-map-spread -- row-level copy before tagging the channel label
  return finalModels.map((model) => {
    // oxlint-disable-next-line eslint/no-underscore-dangle -- catalog rows carry a _channel hint
    const channel = model._channel || channelTag(model.id);
    const key = baseModelKey(model.id);
    // 只有同一模型能从多个渠道拿到时，才用「· 首字母」区分来源；
    // 独一份的模型保持干净名字，不加后缀。
    const tagged =
      !channel || (modelKeys.get(key) || 0) < 2 ? model.name : `${model.name} · ${channel}`;
    const name =
      model.provider === "official" && sameName(model).some((value) => own.has(value))
        ? `${tagged} · 官方`
        : tagged;
    return name === model.name ? model : { ...model, name };
  });
}
