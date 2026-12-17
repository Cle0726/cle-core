// Pure state: model grouping, keyword filtering, favorite pinning, and
// keyboard navigation for the model picker (K8-3 model-selector slice).
//
// apps/metre-web/src/components/model-selector/ only. No DOM, no gateway
// access. Every entry carries only a desensitized display name and a
// provider id supplied by the caller -- this module never hardcodes a
// third-party brand name or formats an API key; it only groups, filters,
// and orders whatever entries it is given.

export type ModelCapabilityTag = "deep-thinking" | "vision" | "tool-calling" | "large-context";

const CAPABILITY_LABELS: Readonly<Record<ModelCapabilityTag, string>> = Object.freeze({
  "deep-thinking": "深度思考",
  vision: "识图",
  "tool-calling": "工具调用",
  "large-context": "大上下文",
});

/** Human-readable label for a capability tag. */
export function describeModelCapability(tag: ModelCapabilityTag): string {
  return CAPABILITY_LABELS[tag];
}

export interface ModelSelectorEntry {
  readonly id: string;
  /** Already-desensitized display name; this module never reformats it. */
  readonly displayName: string;
  readonly provider: string;
  readonly capabilities: readonly ModelCapabilityTag[];
  readonly contextWindowTokens: number;
}

export interface ModelSelectorGroup {
  readonly id: string;
  readonly label: string;
  readonly entries: readonly ModelSelectorEntry[];
}

/** Synthetic group id for the pinned-favorites section, kept distinct from any real provider id. */
export const FAVORITES_GROUP_ID = "__favorites__";
const FAVORITES_GROUP_LABEL = "常用";

// ---- keyword filter ----

/** Lower-cases and trims a raw keyword query; ASCII-only folding (CJK labels have no case). */
export function normalizeModelKeyword(raw: string): string {
  return raw.trim().toLowerCase();
}

export function modelMatchesKeyword(entry: ModelSelectorEntry, normalizedKeyword: string): boolean {
  if (normalizedKeyword.length === 0) {
    return true;
  }
  return (
    entry.displayName.toLowerCase().includes(normalizedKeyword) ||
    entry.provider.toLowerCase().includes(normalizedKeyword)
  );
}

export function filterModelsByKeyword(
  entries: readonly ModelSelectorEntry[],
  rawKeyword: string,
): readonly ModelSelectorEntry[] {
  const normalized = normalizeModelKeyword(rawKeyword);
  if (normalized.length === 0) {
    return entries;
  }
  return entries.filter((entry) => modelMatchesKeyword(entry, normalized));
}

// ---- favorites ----

export function isFavoriteModel(favorites: ReadonlySet<string>, id: string): boolean {
  return favorites.has(id);
}

/** Returns a new favorites set with `id` toggled; never mutates the input. */
export function toggleFavoriteModel(favorites: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(favorites);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return next;
}

// ---- grouping ----

/**
 * Builds the picker's group list: a pinned "常用" group first (present only
 * when at least one favorited entry survives the keyword filter), followed
 * by one group per provider in first-seen order. A favorited entry still
 * appears in its provider's own group too -- the favorites group is a
 * shortcut, not a move.
 */
export function buildModelSelectorGroups(
  entries: readonly ModelSelectorEntry[],
  favorites: ReadonlySet<string>,
  rawKeyword = "",
): readonly ModelSelectorGroup[] {
  const visible = filterModelsByKeyword(entries, rawKeyword);
  const groups: ModelSelectorGroup[] = [];

  const favoriteEntries = visible.filter((entry) => favorites.has(entry.id));
  if (favoriteEntries.length > 0) {
    groups.push({ id: FAVORITES_GROUP_ID, label: FAVORITES_GROUP_LABEL, entries: favoriteEntries });
  }

  const providerOrder: string[] = [];
  const byProvider = new Map<string, ModelSelectorEntry[]>();
  for (const entry of visible) {
    if (!byProvider.has(entry.provider)) {
      byProvider.set(entry.provider, []);
      providerOrder.push(entry.provider);
    }
    byProvider.get(entry.provider)!.push(entry);
  }
  for (const provider of providerOrder) {
    groups.push({ id: provider, label: provider, entries: byProvider.get(provider)! });
  }

  return groups;
}

/** Flattens groups back into a single ordered id list, for keyboard navigation. */
export function flattenModelSelectorGroupIds(groups: readonly ModelSelectorGroup[]): readonly string[] {
  return groups.flatMap((group) => group.entries.map((entry) => entry.id));
}

// ---- keyboard navigation ----

export type ModelStepDirection = "next" | "previous";

/**
 * Resolves an arrow-key step to the neighboring model id in the currently
 * visible (post-filter, post-grouping) order, wrapping around both ends.
 * Returns null only when the visible list is empty. An unknown or absent
 * `currentId` resolves to the first entry, so navigation recovers
 * gracefully rather than getting stuck (same contract as the sidebar's
 * `stepSessionKey`).
 */
export function stepModelSelection(
  visibleIds: readonly string[],
  currentId: string | null,
  direction: ModelStepDirection,
): string | null {
  if (visibleIds.length === 0) {
    return null;
  }
  // Selection tracks a model id, not which copy of a favorite is highlighted.
  // Visit each id once, in first-visible order, so later rows stay reachable.
  const order = [...new Set(visibleIds)];
  const currentIndex = currentId === null ? -1 : order.indexOf(currentId);
  if (currentIndex === -1) {
    return order[0] ?? null;
  }
  const delta = direction === "next" ? 1 : -1;
  const nextIndex = (currentIndex + delta + order.length) % order.length;
  return order[nextIndex] ?? null;
}
