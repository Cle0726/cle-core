// K6-11: picker-specific data adapters only. Share catalog ordering and caching with K6 #616;
// the legacy global is never installed just by importing this module.
import type { ModelCatalogEntry } from "../../api/types.ts";
import { buildQualifiedChatModelValue } from "../../lib/chat/model-ref.ts";
import {
  createCatalogLoader,
  groupedPresentationModels,
  type CatalogRpc,
} from "../../lib/model-picker/catalog-order.ts";
import { modelBrand, modelGroup } from "./model-display.ts";
import type { ModelLike } from "./model-family-folding.ts";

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

export function qualified(entry: { id: string; provider: string }): string {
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

export type PickerCatalogRequest = CatalogRpc;

/** The legacy entry accepts a request getter; the shared loader owns caching and timeout. */
export function createPickerCatalogLoader(
  getRequest: () => PickerCatalogRequest | null,
  now: () => number = Date.now,
) {
  const load = createCatalogLoader(now);
  return (agentId = "main"): Promise<ModelLike[]> => {
    const request = getRequest();
    if (!request) {
      return Promise.reject(new Error("模型目录暂时不可用"));
    }
    return load(request, agentId);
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
