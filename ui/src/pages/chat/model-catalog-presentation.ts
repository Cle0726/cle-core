/**
 * K6-11 model catalog presentation: brand / group recognition, the "unnamed model"
 * filter, the grouped presentation order, recent models, and the catalog API that the
 * settings page and message actions read as `window.__laolaoModelPickerCatalog`.
 *
 * Ported 1:1 from `laolao-model-picker.js` (`modelGroup`, `idBrand`, `modelBrand`,
 * `unnamedModel`, `hiddenPickerModel`, `groupedPresentationModels`, `recentModels`,
 * `loadCatalog`). Pure apart from the injected storage / request.
 */
import { presentationModels, type ModelLike, type PresentedModel } from "./model-family-folding.ts";

export const MODEL_GROUP_ORDER = [
  "GPT",
  "Codex",
  "Gemini",
  "Gemma",
  "Claude",
  "Grok",
  "DeepSeek",
  "Qwen",
  "Kimi",
  "GLM",
  "MiniMax",
  "混元",
  "Mistral",
  "Llama",
  "豆包",
  "Perplexity",
  "MiMo",
  "StepFun",
  "WorkBuddy",
  "Antigravity",
  "其他模型",
] as const;

/** Brands the picker can filter by, in tab order. */
export const MODEL_SURFACE_BRANDS = [
  "gemini",
  "openai",
  "codex",
  "deepseek",
  "minimax",
  "grok",
  "crossmodel",
  "zai",
  "kimi",
  "doubao",
  "claude",
  "alibaba",
  "mistral",
  "ollama",
  "hunyuan",
  "perplexity",
  "groq",
  "mimo",
  "stepfun",
  "antigravity",
  "workbuddy",
] as const;

export const MODEL_BRAND_NAMES: Readonly<Record<string, string>> = {
  gemini: "Gemini",
  openai: "OpenAI",
  codex: "Codex",
  deepseek: "DeepSeek",
  minimax: "MiniMax",
  grok: "Grok",
  crossmodel: "其他",
  zai: "GLM",
  kimi: "Kimi",
  doubao: "豆包",
  claude: "Claude",
  alibaba: "Qwen",
  mistral: "Mistral",
  ollama: "Llama",
  hunyuan: "混元",
  perplexity: "Perplexity",
  groq: "Groq",
  mimo: "MiMo",
  stepfun: "StepFun",
  antigravity: "Antigravity",
  workbuddy: "WorkBuddy",
};

const MODEL_NAME_ORDER = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export const RECENT_MODELS_KEY = "pinkie:model-picker:recent:v1";

export function modelGroup(model: { id?: string | null }): string {
  const fullId = String(model.id || "").toLowerCase();
  const id = fullId.split("/").at(-1) ?? "";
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

/** Recognises which vendor a model id belongs to; "" for ids that name no model (auto, …). */
export function idBrand(id: string | null | undefined): string {
  const model =
    String(id || "")
      .toLowerCase()
      .split("/")
      .at(-1) ?? "";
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
  return "";
}

const PROVIDER_BRANDS: Readonly<Record<string, string>> = {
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
};

export function modelBrand(
  provider: string | null | undefined,
  id: string | null | undefined,
): string {
  const source = String(provider || "").toLowerCase();
  return (
    idBrand(id) ||
    (String(id || "")
      .toLowerCase()
      .startsWith("workbuddy/")
      ? "workbuddy"
      : "") ||
    (Object.hasOwn(PROVIDER_BRANDS, source) ? PROVIDER_BRANDS[source] : "") ||
    "crossmodel"
  );
}

/** A model whose id names no vendor (auto-discovered upstream entries) is not offered. */
export function unnamedModel(id: string | null | undefined): boolean {
  return !idBrand(id);
}

/**
 * Hidden from the picker: retired by the gateway, or unnamed — unless it is the one in use.
 * `selected` is the qualified ref (or bare id) currently selected.
 */
export function hiddenPickerModel(
  model:
    | { id?: string; provider?: string; available?: boolean; sources?: readonly string[] }
    | null
    | undefined,
  selected = "",
): boolean {
  return (
    model?.available === false ||
    (unnamedModel(model?.id) &&
      !(model?.sources ?? []).includes(selected) &&
      `${model?.provider || ""}/${model?.id || ""}` !== selected &&
      model?.id !== selected)
  );
}

/** Family-folded, de-duplicated catalog in brand order (the order the settings page also uses). */
export function groupedPresentationModels(
  models: readonly ModelLike[],
  selectedModel = "",
): PresentedModel[] {
  return presentationModels(models, selectedModel)
    .filter((model) => !hiddenPickerModel(model, selectedModel))
    .toSorted((left, right) => {
      const group =
        MODEL_GROUP_ORDER.indexOf(modelGroup(left) as (typeof MODEL_GROUP_ORDER)[number]) -
        MODEL_GROUP_ORDER.indexOf(modelGroup(right) as (typeof MODEL_GROUP_ORDER)[number]);
      return (
        group ||
        MODEL_NAME_ORDER.compare(left.name || left.id, right.name || right.id) ||
        MODEL_NAME_ORDER.compare(left.id, right.id)
      );
    });
}

/** "128k" / "1.5M" for a context window; "" when unknown. */
export function formatModelContext(value: unknown): string {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    return "";
  }
  return n >= 1_000_000 ? `${Number((n / 1_000_000).toFixed(1))}M` : `${Math.round(n / 1000)}k`;
}

type StorageLike = Pick<Storage, "getItem" | "setItem"> | null | undefined;

/** Most recently used model refs, newest first. */
export function recentModels(storage: StorageLike): string[] {
  try {
    const rows = JSON.parse(storage?.getItem(RECENT_MODELS_KEY) || "[]") as unknown;
    return Array.isArray(rows)
      ? rows.filter((value): value is string => typeof value === "string").slice(0, 64)
      : [];
  } catch {
    return [];
  }
}

/** Remembers a confirmed selection (at most 6 kept). */
export function rememberModel(storage: StorageLike, value: string): void {
  if (!value || value.length > 500 || !storage) {
    return;
  }
  try {
    storage.setItem(
      RECENT_MODELS_KEY,
      JSON.stringify(
        [value, ...recentModels(storage).filter((item) => item !== value)].slice(0, 6),
      ),
    );
  } catch {
    // Private browsing: the picker still works without a recent list.
  }
}

// ---------- catalog API (the `window.__laolaoModelPickerCatalog` contract) ----------

export type PickerCatalogRequest = (
  method: string,
  params?: Record<string, unknown>,
) => Promise<unknown>;

const CATALOG_TTL_MS = 300_000;

/**
 * Loads the gateway model catalog (`chat.metadata`), cached per agent for 5 minutes and
 * without retired entries. A failed load is not cached.
 */
export function createPickerCatalogLoader(
  getRequest: () => PickerCatalogRequest | null,
  now: () => number = Date.now,
) {
  const cache = new Map<string, { at: number; promise: Promise<ModelLike[]> }>();
  return (agentId = "main"): Promise<ModelLike[]> => {
    const request = getRequest();
    if (!request) {
      return Promise.reject(new Error("模型目录暂时不可用"));
    }
    const cached = cache.get(agentId);
    if (cached && now() - cached.at < CATALOG_TTL_MS) {
      return cached.promise;
    }
    const promise = request("chat.metadata", { ...(agentId ? { agentId } : {}), timeoutMs: 15_000 })
      .then((metadata) => {
        const models = (metadata as { models?: unknown } | null)?.models;
        return (Array.isArray(models) ? (models as ModelLike[]) : []).filter(
          (model) => model?.available !== false && model?.provider && model?.id,
        );
      })
      .catch((error: unknown) => {
        if (cache.get(agentId)?.promise === promise) {
          cache.delete(agentId);
        }
        throw error;
      });
    cache.set(agentId, { at: now(), promise });
    return promise;
  };
}

export const PICKER_CATALOG_GLOBAL_KEY = "__laolaoModelPickerCatalog";

/**
 * Publishes the frozen catalog API under the legacy global name for the consumers that
 * still read it (settings page, message actions, side-by-side). Returns false when a
 * catalog is already published (the injection, or an earlier install).
 */
export function installPickerCatalogGlobal(
  target: object,
  getRequest: () => PickerCatalogRequest | null,
): boolean {
  const holder = target as Record<string, unknown>;
  if (holder[PICKER_CATALOG_GLOBAL_KEY]) {
    return false;
  }
  const load = createPickerCatalogLoader(getRequest);
  holder[PICKER_CATALOG_GLOBAL_KEY] = Object.freeze({
    load,
    present: groupedPresentationModels,
    group: modelGroup,
    brand: modelBrand,
  });
  return true;
}
