import { describe, expect, it } from "vitest";
import type { ModelCatalogEntry } from "../../api/types.ts";
import {
  chosenTier,
  routeDescription,
  routeKind,
  saveTierChoice,
  selectedEnhancement,
  setEnhancement,
  tierChoice,
} from "../../lib/model-picker/reasoning-tiers.ts";
import { nineTierStops, resolveNineTier, selectNineTier, tierTooltip } from "./reasoning-tiers.ts";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    data,
  };
}

describe("route kinds", () => {
  const natives = ["low", "medium", "high"];
  it("marks native, fill and down", () => {
    expect(routeKind("medium", natives)).toBe("native");
    expect(routeKind("xhigh", natives)).toBe("fill");
    expect(routeKind("max", natives)).toBe("fill");
    expect(routeKind("ultra", natives)).toBe("fill");
    expect(routeKind("adaptive", natives)).toBe("fill");
    expect(routeKind("off", natives)).toBe("down");
    expect(routeKind("minimal", natives)).toBe("down");
    expect(routeKind("high", [])).toBe("native");
    expect(routeKind("mystery", natives)).toBe("native");
  });

  it("describes a route and drops the assistant's name for Metre", () => {
    expect(routeDescription("medium", natives)).toBe("当前模型原生支持这一档");
    expect(routeDescription("xhigh", natives)).toContain("原生最高到 High");
    expect(routeDescription("off", natives)).toContain("最低只到 Low");
    expect(routeDescription("max", natives)).toContain("碧琪替当前模型多做一步");
    expect(routeDescription("max", natives, true)).not.toContain("碧琪");
    expect(routeDescription("max", natives, true)).toContain("替当前模型多做一步");
  });

  it("adds what is actually sent when it differs", () => {
    expect(tierTooltip({ tier: "xhigh", natives, sent: "high" })).toContain("；实际发送 High");
    expect(tierTooltip({ tier: "max", natives, sent: "high" })).not.toContain("实际发送");
    expect(tierTooltip({ tier: "medium", natives, sent: "medium" })).not.toContain("实际发送");
  });

  it("has nine stops in order", () => {
    expect(nineTierStops().map((s) => s.value)).toEqual([
      "off",
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh",
      "adaptive",
      "max",
      "ultra",
    ]);
  });
});

describe("tier storage", () => {
  it("round-trips the enhanced tier and the choice under the legacy keys", () => {
    const storage = memoryStorage();
    setEnhancement(storage, "s1", "max");
    saveTierChoice(storage, "s1", { tier: "max", model: "a/b", backend: "high" });
    expect(storage.data.get("laolao:reasoning-enhance:v1:s1")).toBe("max");
    expect(JSON.parse(storage.data.get("pinkie:effort-choice:v1:s1")!)).toEqual({
      tier: "max",
      model: "a/b",
      backend: "high",
    });
    expect(selectedEnhancement(storage, "s1")).toBe("max");
    expect(tierChoice(storage, "s1")?.tier).toBe("max");
    expect(setEnhancement(storage, "s1", "")).toBe(true);
    expect(tierChoice(storage, "s1")).toBeNull();
    expect(storage.data.size).toBe(0);
  });

  it("ignores junk and survives a throwing storage", () => {
    const storage = memoryStorage();
    storage.setItem("pinkie:effort-choice:v1:s", "{not json");
    storage.setItem("laolao:reasoning-enhance:v1:s", "weird");
    expect(tierChoice(storage, "s")).toBeNull();
    expect(selectedEnhancement(storage, "s")).toBe("");
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(selectedEnhancement(broken, "s")).toBe("");
    expect(setEnhancement(broken, "s", "max")).toBe(false);
    expect(tierChoice(null, "s")).toBeNull();
  });

  it("drops a stored choice once the model or the wire level changed", () => {
    const storage = memoryStorage();
    saveTierChoice(storage, "s", { tier: "xhigh", model: "a/b", backend: "high" });
    const state = { selectedModel: "a/b", session: { thinkingLevel: "high" } };
    expect(chosenTier(storage, "s", state)).toBe("xhigh");
    expect(chosenTier(storage, "s", { ...state, selectedModel: "a/c" })).toBe("");
    expect(chosenTier(storage, "s", { ...state, session: { thinkingLevel: "low" } })).toBe("");
    setEnhancement(storage, "s", "ultra");
    expect(selectedEnhancement(storage, "s")).toBe("ultra");
    expect(chosenTier(storage, "s", state)).toBe("xhigh");
    expect(chosenTier(storage, "s", { ...state, selectedModel: "a/c" })).toBe("");
  });
});

describe("nine tier view", () => {
  const catalog: ModelCatalogEntry[] = [
    { id: "plain", name: "Plain", provider: "acme", reasoning: true },
    { id: "foo-low", name: "Foo Low", provider: "acme", reasoning: true },
    { id: "foo-high", name: "Foo High", provider: "acme", reasoning: true },
  ];
  const native = [
    { value: "low", label: "Low" },
    { value: "medium", label: "Medium" },
    { value: "high", label: "High" },
  ];

  it("sends the nearest native level for a tier the model lacks", () => {
    expect(
      selectNineTier({
        catalog,
        selectedModelValue: "acme/plain",
        thinkingDefaultValue: "medium",
        selectedThinkingValue: "",
        nativeValues: ["low", "medium", "high"],
        tier: "xhigh",
      }),
    ).toEqual({ model: "acme/plain", thinking: "high" });
    expect(
      selectNineTier({
        catalog,
        selectedModelValue: "acme/plain",
        thinkingDefaultValue: "medium",
        selectedThinkingValue: "",
        nativeValues: ["low", "medium", "high"],
        tier: "ultra",
      }).thinking,
    ).toBe("high");
  });

  it("keeps family display stops separate from actual native wire levels", () => {
    const family = {
      provider: "acme",
      label: "Foo",
      canonical: "foo-low",
      ids: ["foo-low", "foo-high"],
      byLevel: { low: "foo-low", high: "foo-high", max: "foo-high", ultra: "foo-high" },
      implied: { "foo-low": "low", "foo-high": "high" },
      endpointLevels: ["low", "high"],
      flexibleRoute: "",
    };
    const view = resolveNineTier({
      catalog,
      selectedModelValue: "acme/foo-high",
      selectedThinkingValue: "",
      thinkingDefaultValue: "off",
      nativeStops: [],
      familyStops: [
        { value: "low", label: "Low" },
        { value: "high", label: "High" },
      ],
      family,
      storage: memoryStorage(),
      sessionKey: "s",
    });
    expect(view.natives).toEqual(["low", "high"]);
    expect(view.wireValues).toEqual(["off"]);
    expect(view.routes.high).toBe("native");
    expect(
      selectNineTier({
        catalog,
        selectedModelValue: "acme/foo-high",
        thinkingDefaultValue: "off",
        selectedThinkingValue: "",
        nativeValues: view.wireValues,
        tier: "high",
      }),
    ).toEqual({ model: "acme/foo-high", thinking: "off" });
  });

  it("honors capability metadata when routing to a flexible endpoint", () => {
    const models = [
      ...catalog,
      {
        id: "foo-thinking",
        name: "Foo Thinking",
        provider: "acme",
        reasoning: true,
        compat: { supportedReasoningEfforts: ["off", "medium", "high"] },
      },
    ];
    expect(
      selectNineTier({
        catalog: models,
        selectedModelValue: "acme/foo-low",
        thinkingDefaultValue: "",
        selectedThinkingValue: "",
        nativeValues: ["low", "high"],
        tier: "medium",
      }),
    ).toEqual({ model: "acme/foo-thinking", thinking: "medium" });
  });

  it("routes a family tier to the endpoint that carries it", () => {
    expect(
      selectNineTier({
        catalog,
        selectedModelValue: "acme/foo-low",
        thinkingDefaultValue: "",
        selectedThinkingValue: "",
        nativeValues: ["low", "high"],
        tier: "high",
      }),
    ).toEqual({ model: "acme/foo-high", thinking: "off" });
  });

  it("builds the slider view from the stored choice, the draft, or the default", () => {
    const storage = memoryStorage();
    const base = {
      catalog,
      selectedModelValue: "acme/plain",
      selectedThinkingValue: "",
      thinkingDefaultValue: "medium",
      nativeStops: native,
      familyStops: null,
      family: null,
      storage,
      sessionKey: "s",
    };
    setEnhancement(storage, "s", "ultra");
    saveTierChoice(storage, "s", { tier: "max", model: "acme/old", backend: "high" });
    const fresh = resolveNineTier(base);
    expect(fresh.tier).toBe("medium");
    expect(fresh.explicit).toBe(false);
    expect(fresh.stops).toHaveLength(9);
    expect(fresh.routes).toMatchObject({ low: "native", xhigh: "fill", off: "down", max: "fill" });
    saveTierChoice(storage, "s", { tier: "xhigh", model: "acme/plain", backend: "" });
    const stored = resolveNineTier(base);
    expect(stored.tier).toBe("xhigh");
    expect(stored.explicit).toBe(true);
    expect(stored.tooltip).toContain("实际发送 High");
    expect(resolveNineTier({ ...base, draftTier: "low" }).tier).toBe("low");
  });
});
