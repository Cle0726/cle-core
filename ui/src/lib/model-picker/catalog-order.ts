/**
 * K6 model-picker (part 1, data only): the picker's catalog order, the context-window
 * label, the recent-models list and the gateway catalog cache.
 *
 * Ported 1:1 from super-pinkie `ui/injections/laolao-model-picker.js`
 * (`MODEL_GROUP_ORDER`, `MODEL_NAME_ORDER`, `groupedPresentationModels`,
 * `formatModelContext`, `recentModels`, `rememberModel`, `loadCatalog`). Brand / group
 * recognition and the hidden-model rule are not copied: they already live in
 * `pages/chat/model-display.ts`, family folding in `pages/chat/model-family-folding.ts`.
 *
 * Pure: storage, the RPC and the clock are passed in. Wired into the picker by part 2.
 */
import { hiddenPickerModel, modelGroup } from "../../pages/chat/model-display.ts";
import {
  presentationModels,
  type ModelLike,
  type PresentedModel,
} from "../../pages/chat/model-family-folding.ts";

/** Group order of the picker list (and of the settings page, which reads the same order). */
export const MODEL_GROUP_ORDER: readonly string[] = Object.freeze([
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
  "讯飞星火",
  "Mistral",
  "Llama",
  "豆包",
  "Perplexity",
  "MiMo",
  "StepFun",
  "WorkBuddy",
  "Antigravity",
  "其他模型",
]);

const MODEL_NAME_ORDER = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * Family-folded, de-duplicated catalog without hidden models, in group order and then
 * by name and id (numeric-aware, so "GPT-5.10" sorts after "GPT-5.9").
 */
export function groupedPresentationModels(
  models: readonly ModelLike[],
  selectedModel = "",
): PresentedModel[] {
  // A hidden third-party route must not win deduplication over an official alias.
  const visible = models.filter((model) => !hiddenPickerModel(model, selectedModel));
  return presentationModels(visible, selectedModel).toSorted((left, right) => {
    const groupDifference =
      MODEL_GROUP_ORDER.indexOf(modelGroup(left)) - MODEL_GROUP_ORDER.indexOf(modelGroup(right));
    return (
      groupDifference ||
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

export const RECENT_MODELS_KEY = "pinkie:model-picker:recent:v1";

export type RecentStorage = Pick<Storage, "getItem" | "setItem"> | null | undefined;

/** Recently confirmed model refs, newest first. */
export function recentModels(storage: RecentStorage): string[] {
  try {
    const rows = JSON.parse(storage?.getItem(RECENT_MODELS_KEY) || "[]") as unknown;
    return Array.isArray(rows)
      ? rows.filter((value): value is string => typeof value === "string").slice(0, 64)
      : [];
  } catch {
    return [];
  }
}

/** Puts a confirmed selection first; at most 6 are kept. */
export function rememberModel(storage: RecentStorage, value: string): void {
  if (!value || value.length > 500) {
    return;
  }
  try {
    storage?.setItem(
      RECENT_MODELS_KEY,
      JSON.stringify(
        [value, ...recentModels(storage).filter((item) => item !== value)].slice(0, 6),
      ),
    );
  } catch {
    // Private browsing: the picker still works without a recent list.
  }
}

/** The gateway request the picker already uses (`__laolaoSidebar.gwRequest`'s shape). */
export type CatalogRpc = (
  method: string,
  params: Record<string, unknown>,
  timeoutMs: number,
) => Promise<unknown>;

export const CATALOG_TTL_MS = 300_000;
export const CATALOG_TIMEOUT_MS = 15_000;

/**
 * `chat.metadata` catalog per agent, cached for 5 minutes, without retired entries or
 * entries missing a provider / id. A failed load is dropped from the cache so the next
 * call retries.
 */
export function createCatalogLoader(now: () => number = Date.now) {
  const requests = new Map<string, { at: number; promise: Promise<ModelLike[]> }>();
  return function loadCatalog(rpc: CatalogRpc, agentId = ""): Promise<ModelLike[]> {
    const cached = requests.get(agentId);
    if (cached && now() - cached.at < CATALOG_TTL_MS) {
      return cached.promise;
    }
    const promise: Promise<ModelLike[]> = rpc(
      "chat.metadata",
      agentId ? { agentId } : {},
      CATALOG_TIMEOUT_MS,
    )
      .then((metadata) => {
        const models = (metadata as { models?: unknown } | null | undefined)?.models;
        return (Array.isArray(models) ? (models as ModelLike[]) : []).filter(
          (model) => model?.available !== false && model?.provider && model?.id,
        );
      })
      .catch((error: unknown) => {
        if (requests.get(agentId)?.promise === promise) {
          requests.delete(agentId);
        }
        throw error;
      });
    requests.set(agentId, { at: now(), promise });
    return promise;
  };
}
