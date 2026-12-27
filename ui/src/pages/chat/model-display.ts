// Pure model-name display helpers (K6-5 migration of the browser-side model
// name utilities). Every function here is deterministic, has no DOM access and
// no Node dependency, so the chat page and unit tests can share them.
//
// Sources, kept byte-for-byte in behavior:
//   - ui/injections/laolao-model-name-util.js        (joinVersionDigits)
//   - ui/injections/laolao-model-picker.js           (brand / channel / group,
//     presentation-name cleaning, dynamic-family label, splitModelTier)
//   - ui/injections/laolao-settings-user.js          (displayModelName fallback)
//   - ui/injections/laolao-deep-think.js             (shortModel)
//   - services/mode-architecture/model-sync.mjs      (modelName, same
//     joinVersionDigits rule the injection comment points at)
//   - services/mode-architecture/model-setup.mjs     (repairModelName)

export type ModelDisplayEntry = {
  available?: boolean;
  default?: boolean;
  id?: string | null;
  isDefault?: boolean;
  name?: string | null;
  primary?: boolean;
  provider?: string | null;
  sources?: readonly string[] | null;
};

/** Ranked reasoning levels; the picker's tier suffix parser and family suffix
 *  both use this vocabulary. Order matches the upstream slider. */
export const MODEL_MATERIALS = [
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

export type ModelMaterial = (typeof MODEL_MATERIALS)[number];

/** Endpoint-level effort suffix on a model id (`...-high`, `...-non-reasoning`). */
const FAMILY_SUFFIX =
  /-(extra-low|non-reasoning|reasoning|thinking|tiered|adaptive|minimal|xhigh|high|medium|low|off|max|ultra)$/;

/** Trailing channel tags shown on the model label, one letter each:
 *  K = Kiro, C = GitHub Copilot, L = Claude CLI, W = WorkBuddy. */
const CHANNEL_TAGS: Readonly<Record<string, string>> = Object.freeze({
  kiro: "K",
  "github-copilot": "C",
  "claude-cli": "L",
  workbuddy: "W",
});

/** Brand words used by the server-side `modelName` formatter. */
const MODEL_NAME_WORDS: Readonly<Record<string, string>> = Object.freeze({
  gpt: "GPT",
  glm: "GLM",
  deepseek: "DeepSeek",
  minimax: "MiniMax",
  kimi: "Kimi",
  qwen: "Qwen",
  zai: "Z.AI",
  workbuddy: "WorkBuddy",
});

/** Provider fallbacks for a brand mark when the id itself is unrecognized. */
const PROVIDER_BRANDS: Readonly<Record<string, string>> = Object.freeze({
  anthropic: "claude",
  openai: "openai",
  google: "gemini",
  xai: "grok",
  deepseek: "deepseek",
  mistral: "mistral",
  moonshot: "kimi",
  alibaba: "alibaba",
  zai: "zai",
  ollama: "ollama",
  groq: "groq",
  minimax: "minimax",
  doubao: "doubao",
});

/**
 * Join adjacent one/two-digit numeric segments into a dotted version number.
 * `["claude","opus","5","5"]` -> `["claude","opus","5.5"]`. Long numeric tails
 * (dates such as `20250514`) are left alone, exactly like the injection.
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

/** Whether the id ends in an effort suffix (`-high`, `-thinking`, ...). */
export function isFamilyVariant(id: string): boolean {
  return FAMILY_SUFFIX.test(id);
}

/** Strip a trailing effort suffix: `claude-opus-5-5-high` -> `claude-opus-5-5`. */
export function stripFamilySuffix(id: string): string {
  return id.replace(FAMILY_SUFFIX, "");
}

/**
 * Split a displayed "Model · Tier" label into its model name and tier key.
 * Unknown suffixes stay part of the name, matching the picker trigger.
 */
export function splitModelTier(text: string | null | undefined): { name: string; tier: string } {
  const match = /^(.*?)\s*[·•]\s*(off|minimal|low|medium|high|xhigh|adaptive|max|ultra)\s*$/i.exec(
    String(text || ""),
  );
  return match
    ? { name: match[1]!.trim(), tier: match[2]!.toLowerCase() }
    : { name: String(text || "").trim(), tier: "" };
}

/** One-letter channel tag for an id with a known channel prefix. */
export function channelTag(id: string | null | undefined): string {
  const prefix = String(id || "")
    .toLowerCase()
    .split("/")[0]!;
  return Object.hasOwn(CHANNEL_TAGS, prefix) ? CHANNEL_TAGS[prefix]! : "";
}

/**
 * Normalized identity key used to tell whether two routes expose the same
 * model: drop the channel prefix, the reasoning suffix and punctuation.
 */
export function baseModelKey(id: string | null | undefined): string {
  return String(id || "")
    .toLowerCase()
    .split("/")
    .at(-1)!
    .replace(/-(?:thinking|reasoning|tiered|adaptive|non-reasoning)$/i, "")
    .replace(/[.\s_-]+/g, "");
}

/**
 * Antigravity is a source, not a provider: the six fixed-effort Claude 5.5
 * endpoints served through `mm` are the Antigravity source shown to the user.
 */
export function modelOrigin(model: ModelDisplayEntry | null | undefined): "antigravity" | "" {
  const provider = String(model?.provider || "").toLowerCase();
  if (/^(?:antigravity|tab)$/.test(provider)) {
    return "antigravity";
  }
  return provider === "mm" &&
    /^claude-(?:sonnet|opus)-5-5-(?:low|medium|high)$/.test(model?.id || "")
    ? "antigravity"
    : "";
}

/** Append the source marker (` ·At`) only for Antigravity-served models. */
export function modelSourceLabel(
  model: ModelDisplayEntry | null | undefined,
  name: string,
): string {
  return modelOrigin(model) === "antigravity"
    ? String(name).replace(/\s*[·•]\s*At$/i, "") + " ·At"
    : name;
}

/**
 * Remove a channel name the upstream baked into the display name
 * (`Auto · kiro`, `GPT-6 Sol · WB`, `... · kiro · K`) before the picker adds
 * its own one-letter tag.
 */
export function cleanPresentationName(name: string | null | undefined): string {
  return String(name || "")
    .replace(/\s*[·•]\s*Work\s*Buddy\s*$/i, "")
    .replace(
      /\s*[·•]\s*(?:WB|kiro|github-copilot|claude-cli|workbuddy)(?:\s*[·•]\s*[A-Z])?\s*$/i,
      "",
    );
}

const SPARK_MODEL = /^spark(?:[-_.:]|$)|^generalv\d|^4\.0ultra$/;
/** An unfamiliar id is still a real model when it carries a version or size (`typhoon-v2.5`, `phi-4`). */
const VERSIONED_MODEL =
  /^[a-z][a-z0-9.]*(?:[-_][a-z0-9.]+)*?[-_][a-z]{0,2}\d+(?:\.\d+)*[a-z]?(?=[-_.:]|$)/;
const BACKUP_ROUTE = /[-_](?:secondary|internal|fallback)$/;

/** AI-family group used to order the picker list. */
export function modelGroup(model: ModelDisplayEntry | null | undefined): string {
  const fullId = String(model?.id || "").toLowerCase();
  const id = fullId.split("/").at(-1)!;
  if (/^gpt[-_.]/.test(id)) {
    return "GPT";
  }
  if (/^codex[-_.]/.test(id)) {
    return "Codex";
  }
  if (/^gemini[-_.]/.test(id)) {
    return "Gemini";
  }
  if (/^gemma[-_.]/.test(id)) {
    return "Gemma";
  }
  if (/^claude[-_.]/.test(id)) {
    return "Claude";
  }
  if (/^grok[-_.]/.test(id)) {
    return "Grok";
  }
  if (/^deepseek[-_.]/.test(id)) {
    return "DeepSeek";
  }
  if (/^(?:qwen|qwq)\d*[-_.]/.test(id)) {
    return "Qwen";
  }
  if (/^(?:kimi|moonshot)[-_.]/.test(id)) {
    return "Kimi";
  }
  if (/^(?:glm|zai)[-_.]/.test(id)) {
    return "GLM";
  }
  if (/^mistral[-_.]/.test(id)) {
    return "Mistral";
  }
  if (/^(?:llama|ollama)[-_.]/.test(id)) {
    return "Llama";
  }
  if (/^minimax(?:[-_.:]|$)/.test(id)) {
    return "MiniMax";
  }
  if (/^(?:hunyuan|hy\d+[a-z]*)(?:[-_.:]|$)/.test(id)) {
    return "混元";
  }
  if (SPARK_MODEL.test(id)) {
    return "讯飞星火";
  }
  if (/^doubao(?:[-_.:]|$)/.test(id)) {
    return "豆包";
  }
  if (/^perplexity(?:[-_.:]|$)/.test(id)) {
    return "Perplexity";
  }
  if (/^mimo[-_.]/.test(id)) {
    return "MiMo";
  }
  if (/^step[-_.]/.test(id)) {
    return "StepFun";
  }
  if (/^tab(?:[-_.:]|$)/.test(id)) {
    return "Antigravity";
  }
  if (fullId.startsWith("workbuddy/")) {
    return "WorkBuddy";
  }
  return "其他模型";
}

/**
 * Recognize the brand from the id alone. Unfamiliar ids with a version return
 * `"crossmodel"`; ids that name no model (`auto`, `copilot-search-a`,
 * `memory4-dream`, ...) return `""`.
 */
export function idBrand(id: string | null | undefined): string {
  const model = String(id || "")
    .toLowerCase()
    .split("/")
    .at(-1)!;
  if (/^(?:gemini|gemma|veo)(?:[-_.:]|$)/.test(model)) {
    return "gemini";
  }
  if (/^(?:claude)(?:[-_.:]|$)/.test(model)) {
    return "claude";
  }
  if (/^codex(?:[-_.:]|$)/.test(model)) {
    return "codex";
  }
  if (/^(?:gpt|o1|o3|o4)(?:[-_.:]|$)/.test(model)) {
    return "openai";
  }
  if (/^grok(?:[-_.:]|$)/.test(model)) {
    return "grok";
  }
  if (/^groq(?:[-_.:]|$)/.test(model)) {
    return "groq";
  }
  if (/^deepseek(?:[-_.:]|$)/.test(model)) {
    return "deepseek";
  }
  if (/^mistral(?:[-_.:]|$)/.test(model)) {
    return "mistral";
  }
  if (/^(?:kimi|moonshot)(?:[-_.:]|$)/.test(model)) {
    return "kimi";
  }
  if (/^(?:qwen|qwq)\d*(?:[-_.:]|$)/.test(model)) {
    return "alibaba";
  }
  if (/^mimo[-_.]/.test(model)) {
    return "mimo";
  }
  if (/^step[-_.]/.test(model)) {
    return "stepfun";
  }
  if (/^space-bunny(?:[-_.:]|$)/.test(model)) {
    return "workbuddy";
  }
  if (/^(?:glm|zai)(?:[-_.:]|$)/.test(model)) {
    return "zai";
  }
  if (/^(?:llama|ollama)(?:[-_.:]|$)/.test(model)) {
    return "ollama";
  }
  if (/^minimax(?:[-_.:]|$)/.test(model)) {
    return "minimax";
  }
  if (/^doubao(?:[-_.:]|$)/.test(model)) {
    return "doubao";
  }
  if (/^perplexity(?:[-_.:]|$)/.test(model)) {
    return "perplexity";
  }
  if (/^(?:hunyuan|hy\d+[a-z]*)(?:[-_.:]|$)/.test(model)) {
    return "hunyuan";
  }
  if (/^tab(?:[-_.:]|$)/.test(model)) {
    return "antigravity";
  }
  // Real models without an icon of their own.
  if (SPARK_MODEL.test(model) || (VERSIONED_MODEL.test(model) && !BACKUP_ROUTE.test(model))) {
    return "crossmodel";
  }
  return "";
}

/** Brand mark: id first, then the WorkBuddy route, then the provider. */
export function modelBrand(
  provider: string | null | undefined,
  id: string | null | undefined,
): string {
  const source = String(provider || "").toLowerCase();
  const own = idBrand(id);
  return (
    (own !== "crossmodel" && own) ||
    (String(id || "")
      .toLowerCase()
      .startsWith("workbuddy/")
      ? "workbuddy"
      : "") ||
    PROVIDER_BRANDS[source] ||
    "crossmodel"
  );
}

/** Brand recognition groups official routes; it only gates third-party discovery. */
export function unnamedModel(id: string | null | undefined, provider?: string | null): boolean {
  return !(provider === "official" && id) && !idBrand(id);
}

/**
 * Hide a catalog row when the gateway marks it unavailable, or when its id is
 * unrecognizable on a third-party provider and it is not currently selected.
 */
export function hiddenPickerModel(
  model: ModelDisplayEntry | null | undefined,
  selected = "",
): boolean {
  return (
    model?.available === false ||
    (unnamedModel(model?.id, model?.provider) &&
      !(model?.sources || []).includes(selected) &&
      `${model?.provider || ""}/${model?.id || ""}` !== selected &&
      model?.id !== selected)
  );
}

/**
 * Full display name generated from an id for the settings fallback:
 * `claude-opus-5-5` -> `Claude Opus 5.5`, `gpt-5.5` -> `Gpt 5.5`.
 * (No brand-word special casing here; that lives in `modelName`.)
 */
export function formatModelLabel(id: string): string {
  const parts = id.split(/[-_.]+/).filter(Boolean);
  return joinVersionDigits(parts)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * Settings-page label for a configured model value: prefer the catalog name,
 * otherwise generate a name from the id. `default`/empty resolve to the
 * default catalog entry or the generic fallback.
 */
export function displayModelName(
  value: string | null | undefined,
  models: readonly ModelDisplayEntry[],
): string {
  const normalized = String(value || "").trim();
  if (!normalized || normalized.toLowerCase() === "default") {
    const preferred = models.find(
      (model) => model.default === true || model.isDefault === true || model.primary === true,
    );
    return preferred?.name || "由碧琪自动选择";
  }
  const item = models.find(
    (model) =>
      model.sources?.includes(normalized) ||
      `${model.provider}/${model.id}` === normalized ||
      model.id === normalized ||
      model.id === normalized.split("/").at(-1),
  );
  if (item?.name) {
    return item.name;
  }
  const id = normalized.split("/").at(-1) ?? "";
  return formatModelLabel(id) || "由碧琪自动选择";
}

/**
 * Compact name for the work panel: drop the route, endpoint suffixes
 * (`tiered`/`thinking`/`preview`) and join version digits.
 * `gpt-6-sol` -> `GPT 6 Sol`, `claude-opus-5-5-high` -> `Claude Opus 5.5 High`.
 */
export function shortModelName(ref: string | null | undefined): string {
  const id = String(ref || "")
    .split("/")
    .pop()!
    .replace(/-(?:tiered|thinking|preview)$/i, "");
  return joinVersionDigits(id.split("-"))
    .map((part) =>
      /^(?:gpt|glm)$/i.test(part)
        ? part.toUpperCase()
        : part.charAt(0).toUpperCase() + part.slice(1),
    )
    .join(" ");
}

/**
 * Full catalog name, equivalent to `modelName` in
 * `services/mode-architecture/model-sync.mjs`: brand words, version dots,
 * `GPT-` prefix and the route suffix (` · WB` for WorkBuddy DeepSeek).
 */
export function modelName(id: string): string {
  const parts = id.split("/");
  const model = parts.pop() ?? "";
  const label = joinVersionDigits(model.split(/[-_]/))
    .map(
      (part) =>
        MODEL_NAME_WORDS[part.toLowerCase()] ||
        (/^hy\d/i.test(part)
          ? part.toUpperCase()
          : part
            ? part.charAt(0).toUpperCase() + part.slice(1)
            : part),
    )
    .join(" ")
    .replace(/^GPT (?=\d)/, "GPT-");
  const route = parts.map((part) => MODEL_NAME_WORDS[part.toLowerCase()] || part).join("/");
  if (route === "WorkBuddy") {
    return /^deepseek[-_]/i.test(model) ? `${label} · WB` : label;
  }
  return route ? `${label} · ${route}` : label;
}

/**
 * Known fixed effort families from `laolao-model-picker.js` (`MODEL_FAMILIES`).
 * When a folded effort family matches one of these entries (`provider` + any
 * variant id in `ids`), `dynamicFamily` short-circuits directly to `label`
 * before running the fallback name / cleanup regexes.
 */
export interface KnownModelFamily {
  readonly provider: string;
  readonly label: string;
  readonly ids: readonly string[];
}

export const KNOWN_MODEL_FAMILIES: readonly KnownModelFamily[] = Object.freeze([
  Object.freeze({
    provider: "mm",
    label: "Gemini 2.5 Flash",
    ids: Object.freeze(["gemini-2.5-flash", "gemini-2.5-flash-thinking"]),
  }),
  Object.freeze({
    provider: "mm",
    label: "Gemini 3.5 Flash",
    ids: Object.freeze(["gemini-3.5-flash-extra-low", "gemini-3.5-flash-low"]),
  }),
  Object.freeze({
    provider: "mm",
    label: "Gemini 3.6 Flash",
    ids: Object.freeze([
      "gemini-3.6-flash-high",
      "gemini-3.6-flash-low",
      "gemini-3.6-flash-medium",
      "gemini-3.6-flash-tiered",
    ]),
  }),
  Object.freeze({
    provider: "mm",
    label: "Gemini 3.8 Flash",
    ids: Object.freeze([
      "gemini-3.8-flash",
      "gemini-3.8-flash-high",
      "gemini-3.8-flash-low",
      "gemini-3.8-flash-medium",
      "gemini-3.8-flash-tiered",
    ]),
  }),
  Object.freeze({
    provider: "mm",
    label: "Gemini 4 Argon",
    ids: Object.freeze(["gemini-4-argon", "gemini-4-argon-high"]),
  }),
]);

/** Look up the hardcoded label for a known effort family (`laolao-model-picker.js:276`). */
export function knownModelFamilyLabel(
  provider: string | null | undefined,
  ids: readonly string[] | null | undefined,
): string | undefined {
  if (!provider || !ids?.length) {
    return undefined;
  }
  const hit = KNOWN_MODEL_FAMILIES.find(
    (entry) => entry.provider === provider && entry.ids.some((id) => ids.includes(id)),
  );
  return hit?.label;
}

export interface ModelFamilyLabelOptions {
  /** Pre-resolved known family label (`known?.label`), short-circuits directly. */
  knownLabel?: string | null;
  /** Provider name used to look up `KNOWN_MODEL_FAMILIES` when `knownLabel` is omitted. */
  provider?: string | null;
  /** Variant ids in the folded family (defaults to `[canonical.id, base]` when omitted). */
  ids?: readonly string[] | null;
}

/**
 * Label for a folded effort family (picker `dynamicFamily`, lines 276 & 282):
 * 1. If a known family matches (`options.knownLabel` or `KNOWN_MODEL_FAMILIES`
 *    for `options.provider` / `canonical.provider` and variant ids), return its
 *    fixed label verbatim without running the cleanup regexes (`known?.label || ...`).
 * 2. Otherwise use the canonical model name unless it is just its id, else
 *    generate one from the base id, then strip the source marker and any
 *    leftover effort suffix.
 */
export function modelFamilyLabel(
  base: string,
  canonical:
    | { id?: string | null; name?: string | null; provider?: string | null }
    | null
    | undefined,
  options?: ModelFamilyLabelOptions,
): string {
  const explicitKnown = options?.knownLabel || undefined;
  if (explicitKnown) {
    return explicitKnown;
  }
  const provider = options?.provider ?? canonical?.provider;
  const candidateIds =
    options?.ids ??
    [canonical?.id, base].filter((v): v is string => typeof v === "string" && v.length > 0);
  const tableKnown = knownModelFamilyLabel(provider, candidateIds);
  if (tableKnown) {
    return tableKnown;
  }
  const name = canonical?.name;
  const label =
    name && name !== canonical?.id
      ? name
      : // The `String(...)` wrapper mirrors the injection's `undefined + ""`
        // edge case for empty segments exactly.
        joinVersionDigits(base.split("-"))
          .map((part) => String(part[0]?.toUpperCase()) + part.slice(1))
          .join(" ");
  return String(label)
    .replace(/\s*[·•]\s*At$/i, "")
    .replace(
      /(?:[\s·_-]+)(?:extra[ -]low|non[ -]reasoning|reasoning|thinking|tiered|adaptive|minimal|xhigh|high|medium|low|off|max|ultra)$/i,
      "",
    )
    .trim();
}

/** Repair the mojibake middle dot (`Â·` -> `·`) left in stored model names. */
export function repairModelName<T>(name: T): T | string {
  return typeof name === "string" && name.includes("Â·") ? name.replaceAll("Â·", "·") : name;
}

/**
 * Normalize a display label the way `laolao-model-name-util.js` does: join
 * spaced one/two-digit version numbers (`5 5` -> `5.5`) and, unless
 * `keepDate`, drop a trailing eight-digit date. Labels that already contain
 * separators (dashes/dots) are ids and are left for `modelName` to format.
 */
export function normalizeModelLabel(label: string | null | undefined, keepDate = false): string {
  let value = String(label || "").replace(/(^|\s)(\d{1,2})\s+(\d{1,2})(?=\s|$|\s*·)/g, "$1$2.$3");
  if (!keepDate) {
    value = value.replace(/\s+\d{8}(?=\s*(?:·|$))/, "");
  }
  return value;
}

/**
 * Human name for a model reference, used where the UI otherwise echoes the
 * raw slug (message metadata, fallback labels). Runs the migration's
 * `repairModelName` + `modelName` rules; a provider route stays as the
 * trailing ` · provider` marker so two routes of one model remain distinct.
 */
export function formatChatModelLabel(ref: string | null | undefined): string {
  const repaired = String(repairModelName(ref) || "").trim();
  if (!repaired) {
    return "";
  }
  const separator = repaired.indexOf("/");
  const rawId = separator > 0 ? repaired.slice(separator + 1) : repaired;
  // Nested routes (`aws-quick/claude-…`) only keep the last segment as the id.
  const id = rawId.split("/").at(-1) ?? rawId;
  // A hyphenated eight-digit date is a build tag, not part of the name
  // (`claude-opus-4-6-20260514`), matching the injection's date-tail rule.
  const withoutDate = id.replace(/-?\d{8}(?=$|[-_])/, "");
  const label = modelName(normalizeModelLabel(withoutDate));
  const provider = separator > 0 ? repaired.slice(0, separator) : "";
  return provider ? `${label} · ${provider}` : label;
}
