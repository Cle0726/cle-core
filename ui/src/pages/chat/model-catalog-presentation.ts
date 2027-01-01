// K6-11: picker-specific data adapters only. Share catalog ordering and caching with K6 #616;
// the legacy global is never installed just by importing this module.
import type { ModelCatalogEntry } from "../../api/types.ts";
import type { ApplicationRuntime } from "../../app/bootstrap.ts";
import { buildQualifiedChatModelValue } from "../../lib/chat/model-ref.ts";
import {
  createCatalogLoader,
  groupedPresentationModels,
  type CatalogRpc,
} from "../../lib/model-picker/catalog-order.ts";
import { modelBrand, modelGroup } from "./model-display.ts";
import type { ModelLike } from "./model-family-folding.ts";

const modelLikesCache = new WeakMap<readonly ModelCatalogEntry[], ModelLike[]>();
const catalogByRefCache = new WeakMap<
  readonly ModelCatalogEntry[],
  Map<string, ModelCatalogEntry>
>();

/** Catalog entries as the pure engine's `ModelLike`. */
export function toModelLikes(catalog: readonly ModelCatalogEntry[]): ModelLike[] {
  const cached = modelLikesCache.get(catalog);
  if (cached && cached.length === catalog.length) {
    return cached;
  }
  const built = catalog.map((entry) => {
    // Older catalog endpoints may include richer route metadata even though
    // the common UI catalog type contains only the shared fields. Preserve
    // the fields used by family folding (API boundaries and legal efforts).
    const route = entry as ModelCatalogEntry &
      Pick<ModelLike, "api" | "compat" | "thinkingDefault">;
    return {
      id: entry.id,
      provider: entry.provider,
      name: entry.name,
      available: entry.available,
      contextWindow: entry.contextWindow,
      reasoning: entry.reasoning,
      input: entry.input,
      api: typeof route.api === "string" ? route.api : undefined,
      compat: Array.isArray(route.compat?.supportedReasoningEfforts)
        ? {
            supportedReasoningEfforts: route.compat.supportedReasoningEfforts.filter(
              (value): value is string => typeof value === "string",
            ),
          }
        : undefined,
      thinkingDefault:
        typeof route.thinkingDefault === "string" ? route.thinkingDefault : undefined,
    };
  });
  modelLikesCache.set(catalog, built);
  return built;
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
  let index = catalogByRefCache.get(catalog);
  if (!index || index.size === 0 && catalog.length > 0) {
    index = new Map<string, ModelCatalogEntry>();
    for (const entry of catalog) {
      const key = qualified(entry).toLowerCase();
      if (!index.has(key)) {
        index.set(key, entry);
      }
    }
    catalogByRefCache.set(catalog, index);
  }
  return index.get(wanted);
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
const SIDEBAR_KEY = "__laolaoSidebar";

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
  let load = createPickerCatalogLoader(getRequest);
  const api = Object.freeze({
    load: (agentId = "main") => load(agentId),
    present: groupedPresentationModels,
    group: modelGroup,
    brand: modelBrand,
  });
  // A later legacy picker may take over with its own plain assignment. Keep
  // the existing slot writable; neither side has to patch the other's UI.
  holder[PICKER_CATALOG_GLOBAL_KEY] = api;
  const events = target as Partial<Pick<EventTarget, "addEventListener" | "removeEventListener">>;
  const invalidate = () => {
    if (holder[PICKER_CATALOG_GLOBAL_KEY] === api) {
      load = createPickerCatalogLoader(getRequest);
    } else {
      events.removeEventListener?.("pinkie:models-changed", invalidate);
    }
  };
  events.addEventListener?.("pinkie:models-changed", invalidate);
  return true;
}

/** Install the consumer API before the gateway connects, resolving its owner lazily on load. */
export function installPickerCatalogBoot(target: object = globalThis): boolean {
  const holder = target as Record<string, unknown>;
  return installPickerCatalogGlobal(target, () => {
    // Both the legacy sidebar and its native publication use this gateway
    // contract, including the 15-second timeout and the method receiver.
    const sidebar = holder[SIDEBAR_KEY] as { gwRequest?: PickerCatalogRequest } | undefined;
    const request = sidebar?.gwRequest;
    if (typeof request === "function") {
      return (method, params, timeoutMs) => request.call(sidebar, method, params, timeoutMs);
    }
    // The catalog can also be needed on a native settings route before the
    // sidebar exists. The app-shell gateway takes just method and params.
    const doc = holder.document as Document | undefined;
    const shell = doc?.querySelector<HTMLElement & { runtime?: ApplicationRuntime }>(
      "openclaw-app-shell",
    );
    const snapshot = shell?.runtime?.context.gateway.snapshot;
    const client = snapshot?.connected ? snapshot.client : null;
    if (!client) {
      return null;
    }
    return async (method, params, timeoutMs) => {
      const pending = client.request(method, params);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("gateway timeout")), timeoutMs);
      });
      try {
        return await Promise.race([pending, timeout]);
      } finally {
        clearTimeout(timer);
      }
    };
  });
}
