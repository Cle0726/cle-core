// K6 model-picker part 1: catalog order, context label, recent models, catalog cache.
import { describe, expect, it, vi } from "vitest";
import type { ModelLike } from "../../pages/chat/model-family-folding.ts";
import {
  CATALOG_TIMEOUT_MS,
  CATALOG_TTL_MS,
  MODEL_GROUP_ORDER,
  RECENT_MODELS_KEY,
  createCatalogLoader,
  formatModelContext,
  groupedPresentationModels,
  recentModels,
  rememberModel,
} from "./catalog-order.ts";

function model(id: string, extra: Partial<ModelLike> = {}): ModelLike {
  return { provider: "mm", id, name: id, input: ["text"], contextWindow: 128_000, ...extra };
}

function memoryStorage(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe("groupedPresentationModels", () => {
  it("orders by brand group, then numeric-aware by name", () => {
    const shown = groupedPresentationModels([
      model("deepseek-v3"),
      model("claude-opus-4.6"),
      model("gpt-5.10"),
      model("gemini-3-pro"),
      model("gpt-5.9"),
    ]);
    expect(shown.map((entry) => entry.id)).toEqual([
      "gpt-5.9",
      "gpt-5.10",
      "gemini-3-pro",
      "claude-opus-4.6",
      "deepseek-v3",
    ]);
  });

  it("keeps the legacy group order", () => {
    expect(MODEL_GROUP_ORDER[0]).toBe("GPT");
    expect(MODEL_GROUP_ORDER.at(-1)).toBe("其他模型");
    expect(MODEL_GROUP_ORDER).toHaveLength(22);
    expect(MODEL_GROUP_ORDER.indexOf("Claude")).toBeLessThan(MODEL_GROUP_ORDER.indexOf("Grok"));
  });

  it("drops retired and unnamed models unless the unnamed one is selected", () => {
    const catalog = [model("gpt-5.5"), model("gpt-4o", { available: false }), model("auto")];
    expect(groupedPresentationModels(catalog).map((entry) => entry.id)).toEqual(["gpt-5.5"]);
    expect(groupedPresentationModels(catalog, "mm/auto").map((entry) => entry.id)).toEqual([
      "gpt-5.5",
      "auto",
    ]);
  });

  it("keeps official aliases even with a colliding third-party id", () => {
    const catalog = [
      model("vendor/orchid"),
      model("vendor/orchid", { provider: "official", name: "雪兰" }),
      model("official/vendor/orchid"),
      model("retired", { provider: "official", available: false }),
    ];
    for (const rows of [catalog, catalog.toReversed()]) {
      const shown = groupedPresentationModels(rows);
      expect(shown).toHaveLength(1);
      expect(shown[0]).toMatchObject({ provider: "official", id: "vendor/orchid", name: "雪兰" });
      expect(groupedPresentationModels(rows, "mm/vendor/orchid")[0]?.provider).toBe("mm");
    }
  });

  it("folds an effort family into one entry", () => {
    const shown = groupedPresentationModels([
      model("grok-4.20-0309-non-reasoning"),
      model("grok-4.20-0309-reasoning", { reasoning: true }),
    ]);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.family?.canonical).toBe("grok-4.20-0309-reasoning");
  });

  it("does not mutate the input", () => {
    const catalog = [model("gpt-5.10"), model("gpt-5.9")];
    groupedPresentationModels(catalog);
    expect(catalog.map((entry) => entry.id)).toEqual(["gpt-5.10", "gpt-5.9"]);
  });
});

describe("formatModelContext", () => {
  it("labels k / M windows and blanks unknown values", () => {
    expect(formatModelContext(128_000)).toBe("128k");
    expect(formatModelContext(200_000)).toBe("200k");
    expect(formatModelContext(1_000_000)).toBe("1M");
    expect(formatModelContext(1_500_000)).toBe("1.5M");
    expect(formatModelContext("2000000")).toBe("2M");
    for (const blank of [0, -1, Number.NaN, "", null, undefined, "abc"]) {
      expect(formatModelContext(blank)).toBe("");
    }
  });
});

describe("recent models", () => {
  it("keeps the newest first, without duplicates, at most 6", () => {
    const storage = memoryStorage();
    for (const ref of ["a/1", "a/2", "a/3", "a/4", "a/5", "a/6", "a/7", "a/3"]) {
      rememberModel(storage, ref);
    }
    expect(recentModels(storage)).toEqual(["a/3", "a/7", "a/6", "a/5", "a/4", "a/2"]);
    expect(JSON.parse(storage.data.get(RECENT_MODELS_KEY)!)).toHaveLength(6);
  });

  it("ignores empty and oversized refs", () => {
    const storage = memoryStorage();
    rememberModel(storage, "");
    rememberModel(storage, "x".repeat(501));
    expect(storage.data.size).toBe(0);
  });

  it("reads only string rows and survives bad JSON, missing or throwing storage", () => {
    expect(
      recentModels(memoryStorage({ [RECENT_MODELS_KEY]: JSON.stringify(["a/1", 2, null, "b/2"]) })),
    ).toEqual(["a/1", "b/2"]);
    expect(recentModels(memoryStorage({ [RECENT_MODELS_KEY]: "{not json" }))).toEqual([]);
    expect(recentModels(memoryStorage({ [RECENT_MODELS_KEY]: '{"a":1}' }))).toEqual([]);
    expect(recentModels(null)).toEqual([]);
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(recentModels(throwing)).toEqual([]);
    expect(() => rememberModel(throwing, "a/1")).not.toThrow();
    expect(() => rememberModel(undefined, "a/1")).not.toThrow();
  });
});

describe("createCatalogLoader", () => {
  it("asks chat.metadata per agent with the legacy timeout and filters unusable rows", async () => {
    const rpc = vi.fn(async () => ({
      models: [
        model("gpt-5.5"),
        model("gpt-4o", { available: false }),
        { provider: "", id: "no-provider" },
        { provider: "mm", id: "" },
        null,
      ],
    }));
    const load = createCatalogLoader(() => 0);
    expect((await load(rpc, "project")).map((entry) => entry.id)).toEqual(["gpt-5.5"]);
    expect(rpc).toHaveBeenLastCalledWith(
      "chat.metadata",
      { agentId: "project" },
      CATALOG_TIMEOUT_MS,
    );
    await load(rpc);
    expect(rpc).toHaveBeenLastCalledWith("chat.metadata", {}, 15_000);
  });

  it("returns [] when the reply has no model list", async () => {
    const load = createCatalogLoader(() => 0);
    expect(await load(async () => ({}), "a")).toEqual([]);
    expect(await load(async () => null, "b")).toEqual([]);
  });

  it("caches for 5 minutes per agent, then asks again", async () => {
    let clock = 1_000;
    const rpc = vi.fn(async () => ({ models: [model("gpt-5.5")] }));
    const load = createCatalogLoader(() => clock);
    const first = load(rpc, "main");
    expect(load(rpc, "main")).toBe(first);
    await first;
    clock += CATALOG_TTL_MS - 1;
    expect(load(rpc, "main")).toBe(first);
    expect(rpc).toHaveBeenCalledTimes(1);
    load(rpc, "other");
    expect(rpc).toHaveBeenCalledTimes(2);
    clock += 1;
    expect(load(rpc, "main")).not.toBe(first);
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  it("does not cache a failed load", async () => {
    const rpc = vi
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ models: [model("gpt-5.5")] });
    const load = createCatalogLoader(() => 0);
    await expect(load(rpc, "main")).rejects.toThrow("offline");
    expect((await load(rpc, "main")).map((entry) => entry.id)).toEqual(["gpt-5.5"]);
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
