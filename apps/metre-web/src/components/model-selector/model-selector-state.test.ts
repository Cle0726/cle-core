import { describe, expect, it } from "vitest";
import {
  buildModelSelectorGroups,
  describeModelCapability,
  FAVORITES_GROUP_ID,
  filterModelsByKeyword,
  flattenModelSelectorGroupIds,
  isFavoriteModel,
  modelMatchesKeyword,
  normalizeModelKeyword,
  stepModelSelection,
  toggleFavoriteModel,
  type ModelSelectorEntry,
} from "./model-selector-state.ts";

function makeEntry(overrides: Partial<ModelSelectorEntry> = {}): ModelSelectorEntry {
  return {
    id: "m1",
    displayName: "Model One",
    provider: "providerA",
    capabilities: [],
    contextWindowTokens: 100000,
    ...overrides,
  };
}

describe("describeModelCapability", () => {
  it("has a label for every tag", () => {
    expect(describeModelCapability("deep-thinking")).toBe("深度思考");
    expect(describeModelCapability("vision")).toBe("识图");
    expect(describeModelCapability("tool-calling")).toBe("工具调用");
    expect(describeModelCapability("large-context")).toBe("大上下文");
  });
});

describe("normalizeModelKeyword", () => {
  it("trims and lower-cases", () => {
    expect(normalizeModelKeyword("  Claude  ")).toBe("claude");
  });
});

describe("modelMatchesKeyword", () => {
  it("matches on display name case-insensitively", () => {
    expect(modelMatchesKeyword(makeEntry({ displayName: "Model One" }), "model")).toBe(true);
  });

  it("matches on provider", () => {
    expect(modelMatchesKeyword(makeEntry({ provider: "ProviderA" }), "providera")).toBe(true);
  });

  it("an empty keyword matches everything", () => {
    expect(modelMatchesKeyword(makeEntry(), "")).toBe(true);
  });

  it("does not match an unrelated keyword", () => {
    expect(modelMatchesKeyword(makeEntry({ displayName: "Model One", provider: "providerA" }), "zzz")).toBe(
      false,
    );
  });
});

describe("filterModelsByKeyword", () => {
  it("returns all entries for an empty keyword", () => {
    const entries = [makeEntry({ id: "a" }), makeEntry({ id: "b" })];
    expect(filterModelsByKeyword(entries, "")).toEqual(entries);
  });

  it("filters to matching entries only", () => {
    const entries = [
      makeEntry({ id: "a", displayName: "Alpha" }),
      makeEntry({ id: "b", displayName: "Beta" }),
    ];
    const result = filterModelsByKeyword(entries, "alp");
    expect(result.map((entry) => entry.id)).toEqual(["a"]);
  });
});

describe("isFavoriteModel / toggleFavoriteModel", () => {
  it("isFavoriteModel reports membership", () => {
    const favorites = new Set(["a"]);
    expect(isFavoriteModel(favorites, "a")).toBe(true);
    expect(isFavoriteModel(favorites, "b")).toBe(false);
  });

  it("toggleFavoriteModel adds an absent id without mutating the input", () => {
    const favorites = new Set<string>();
    const next = toggleFavoriteModel(favorites, "a");
    expect(favorites.has("a")).toBe(false);
    expect(next.has("a")).toBe(true);
  });

  it("toggleFavoriteModel removes a present id without mutating the input", () => {
    const favorites = new Set(["a"]);
    const next = toggleFavoriteModel(favorites, "a");
    expect(favorites.has("a")).toBe(true);
    expect(next.has("a")).toBe(false);
  });
});

describe("buildModelSelectorGroups", () => {
  it("groups entries by provider in first-seen order, with no favorites group when there are none", () => {
    const entries = [
      makeEntry({ id: "a", provider: "p1" }),
      makeEntry({ id: "b", provider: "p2" }),
      makeEntry({ id: "c", provider: "p1" }),
    ];
    const groups = buildModelSelectorGroups(entries, new Set());
    expect(groups.map((group) => group.id)).toEqual(["p1", "p2"]);
    expect(groups[0]?.entries.map((entry) => entry.id)).toEqual(["a", "c"]);
    expect(groups[1]?.entries.map((entry) => entry.id)).toEqual(["b"]);
  });

  it("prepends a favorites group containing favorited entries, without removing them from their provider group", () => {
    const entries = [
      makeEntry({ id: "a", provider: "p1" }),
      makeEntry({ id: "b", provider: "p2" }),
    ];
    const groups = buildModelSelectorGroups(entries, new Set(["b"]));
    expect(groups[0]?.id).toBe(FAVORITES_GROUP_ID);
    expect(groups[0]?.entries.map((entry) => entry.id)).toEqual(["b"]);
    expect(groups.find((group) => group.id === "p2")?.entries.map((entry) => entry.id)).toEqual(["b"]);
  });

  it("omits the favorites group entirely when no favorited entry survives the keyword filter", () => {
    const entries = [makeEntry({ id: "a", provider: "p1", displayName: "Alpha" })];
    const groups = buildModelSelectorGroups(entries, new Set(["a"]), "zzz");
    expect(groups).toEqual([]);
  });

  it("applies the keyword filter before grouping", () => {
    const entries = [
      makeEntry({ id: "a", provider: "p1", displayName: "Alpha" }),
      makeEntry({ id: "b", provider: "p1", displayName: "Beta" }),
    ];
    const groups = buildModelSelectorGroups(entries, new Set(), "alp");
    expect(groups).toHaveLength(1);
    expect(groups[0]?.entries.map((entry) => entry.id)).toEqual(["a"]);
  });
});

describe("flattenModelSelectorGroupIds", () => {
  it("flattens groups into one ordered id list", () => {
    const groups = buildModelSelectorGroups(
      [makeEntry({ id: "a", provider: "p1" }), makeEntry({ id: "b", provider: "p2" })],
      new Set(["b"]),
    );
    expect(flattenModelSelectorGroupIds(groups)).toEqual(["b", "a", "b"]);
  });

  it("returns an empty list for no groups", () => {
    expect(flattenModelSelectorGroupIds([])).toEqual([]);
  });
});

describe("stepModelSelection", () => {
  const ids = ["a", "b", "c"];

  it("returns null for an empty list", () => {
    expect(stepModelSelection([], "a", "next")).toBeNull();
  });

  it("steps to the next id", () => {
    expect(stepModelSelection(ids, "a", "next")).toBe("b");
  });

  it("steps to the previous id", () => {
    expect(stepModelSelection(ids, "b", "previous")).toBe("a");
  });

  it("wraps around forward past the last entry", () => {
    expect(stepModelSelection(ids, "c", "next")).toBe("a");
  });

  it("wraps around backward past the first entry", () => {
    expect(stepModelSelection(ids, "a", "previous")).toBe("c");
  });

  it("resolves a null current id to the first entry", () => {
    expect(stepModelSelection(ids, null, "next")).toBe("a");
  });

  it("resolves an unknown current id to the first entry", () => {
    expect(stepModelSelection(ids, "missing", "next")).toBe("a");
  });
});

it("visits every model in both directions when favorites also appear in provider groups", () => {
  const entries = ["a", "b", "c"].map((id) => makeEntry({ id, provider: "p" }));
  const groups = buildModelSelectorGroups(entries, new Set(["b"]));
  const visible = flattenModelSelectorGroupIds(groups);
  expect(visible).toEqual(["b", "a", "b", "c"]);
  for (const direction of ["next", "previous"] as const) {
    let current: string | null = "b";
    const visited = entries.map(() => {
      current = stepModelSelection(visible, current, direction);
      return current;
    });
    expect(visited).toEqual(direction === "next" ? ["a", "c", "b"] : ["c", "a", "b"]);
  }
});
