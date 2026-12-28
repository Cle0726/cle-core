// Control UI tests cover pure model effort-family folding and presentation.
import { describe, expect, it } from "vitest";
import {
  EFFORT_LEVEL_LABELS,
  EFFORT_MATERIAL_RANK,
  EFFORT_MATERIALS,
  FAMILY_SUFFIX,
  FIXED_MODEL_FAMILIES,
  baseModelKey,
  channelTag,
  familyTargetModel,
  joinVersionDigits,
  modelFamily,
  modelOrigin,
  modelSelectionPatch,
  modelSourceLabel,
  nativeTierFor,
  presentationModels,
  repairModelName,
  routedFamilyId,
  selectionFor,
  type ModelLike,
} from "./model-family-folding.ts";

function model(id: string, extra: Partial<ModelLike> = {}): ModelLike {
  return {
    provider: "mm",
    id,
    name: id,
    reasoning: false,
    input: ["text"],
    contextWindow: 128_000,
    ...extra,
  };
}

function state(models: readonly ModelLike[], modelId: string, extra = {}) {
  return {
    models,
    selectedModel: `mm/${modelId}`,
    session: { modelProvider: "mm", model: modelId, ...extra },
  };
}

describe("effort constants", () => {
  it("exposes the nine ordered visual materials and their ranks", () => {
    expect(EFFORT_MATERIALS).toEqual([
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
    expect(EFFORT_MATERIAL_RANK.get("off")).toBe(0);
    expect(EFFORT_MATERIAL_RANK.get("high")).toBe(4);
    expect(EFFORT_MATERIAL_RANK.get("ultra")).toBe(8);
    expect(EFFORT_MATERIAL_RANK.has("bogus")).toBe(false);
  });

  it("keeps the user-facing level labels", () => {
    expect(EFFORT_LEVEL_LABELS).toEqual({
      off: "关闭",
      minimal: "Minimal",
      low: "Low",
      medium: "Medium",
      high: "High",
      xhigh: "XHigh",
      adaptive: "Adaptive",
      max: "Max",
      ultra: "Ultra",
    });
  });

  it("declares the five fixed mm families with canonical ids and byLevel maps", () => {
    expect(FIXED_MODEL_FAMILIES.map((family) => family.canonical)).toEqual([
      "gemini-2.5-flash",
      "gemini-3.5-flash-low",
      "gemini-3.6-flash-tiered",
      "gemini-3.8-flash-tiered",
      "gemini-4-argon-high",
    ]);
    for (const family of FIXED_MODEL_FAMILIES) {
      expect(family.provider).toBe("mm");
      expect(family.ids.length).toBeGreaterThanOrEqual(2);
      expect(family.byLevel.off).toBeTruthy();
      expect(family.byLevel.max).toBeTruthy();
      expect(family.byLevel.ultra).toBe(family.byLevel.max);
    }
  });

  it("matches effort suffixes", () => {
    expect(FAMILY_SUFFIX.test("gemini-3.6-flash-tiered")).toBe(true);
    expect(FAMILY_SUFFIX.test("gemini-3.5-flash-extra-low")).toBe(true);
    expect(FAMILY_SUFFIX.test("gemini-3.8-flash")).toBe(false);
    expect("gemini-3.5-flash-extra-low".replace(FAMILY_SUFFIX, "")).toBe("gemini-3.5-flash");
  });
});

describe("joinVersionDigits", () => {
  it("merges adjacent one/two digit version segments", () => {
    expect(joinVersionDigits(["gemini", "2", "5", "flash"])).toEqual(["gemini", "2.5", "flash"]);
    expect(joinVersionDigits(["claude", "opus", "4", "6"])).toEqual(["claude", "opus", "4.6"]);
  });

  it("leaves long date tails and non-numeric parts alone", () => {
    expect(joinVersionDigits(["claude", "opus", "4", "20250514"])).toEqual([
      "claude",
      "opus",
      "4",
      "20250514",
    ]);
    expect(joinVersionDigits(["grok", "4.20", "0309"])).toEqual(["grok", "4.20", "0309"]);
  });
});

describe("nativeTierFor", () => {
  it("returns off when the route exposes no native effort", () => {
    for (const tier of ["off", "high", "adaptive", "ultra"]) {
      expect(nativeTierFor(tier, [])).toBe("off");
    }
    expect(nativeTierFor("high", ["bogus", "fast"])).toBe("off");
  });

  it("keeps an exact native match", () => {
    expect(nativeTierFor("high", ["low", "high"])).toBe("high");
    expect(nativeTierFor("off", ["off", "low", "high"])).toBe("off");
  });

  it("snaps to the nearest native rank with a deterministic tie-break", () => {
    expect(nativeTierFor("minimal", ["low", "medium", "high", "xhigh", "max"])).toBe("low");
    expect(nativeTierFor("ultra", ["low", "medium", "high", "xhigh", "max"])).toBe("max");
    expect(nativeTierFor("max", ["low", "medium", "high", "xhigh", "max"])).toBe("max");
    // tie between low(2) and medium(3) for minimal(1): equal distance, lower rank wins
    expect(nativeTierFor("minimal", ["low", "medium"])).toBe("low");
  });

  it("resolves adaptive through default, medium, first non-off, then first", () => {
    expect(nativeTierFor("adaptive", ["low", "medium", "high"], "high")).toBe("high");
    expect(nativeTierFor("adaptive", ["low", "medium", "high"])).toBe("medium");
    expect(nativeTierFor("adaptive", ["off", "low", "high"])).toBe("low");
    expect(nativeTierFor("adaptive", ["off"])).toBe("off");
  });

  it("always lands on a supported native value for every tier", () => {
    const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "adaptive", "max", "ultra"];
    for (const native of [
      ["high"],
      ["off"],
      ["low", "medium", "high", "xhigh", "max"],
      ["off", "low", "high"],
    ]) {
      for (const tier of levels) {
        expect(native).toContain(nativeTierFor(tier, native));
      }
    }
  });
});

describe("modelOrigin / modelSourceLabel", () => {
  it("treats antigravity, tab and fixed-effort mm Claude 5.5 as Antigravity", () => {
    expect(modelOrigin({ provider: "antigravity", id: "x" })).toBe("antigravity");
    expect(modelOrigin({ provider: "tab", id: "x" })).toBe("antigravity");
    expect(modelOrigin({ provider: "mm", id: "claude-sonnet-5-5-high" })).toBe("antigravity");
    expect(modelOrigin({ provider: "mm", id: "claude-opus-5-5-low" })).toBe("antigravity");
    expect(modelOrigin({ provider: "mm", id: "claude-sonnet-5-5" })).toBe("");
    expect(modelOrigin({ provider: "mm", id: "gemini-3.8-flash" })).toBe("");
  });

  it("appends a single ·At tag and does not duplicate it", () => {
    expect(modelSourceLabel({ provider: "tab", id: "x" }, "Gemini 3 Flash")).toBe(
      "Gemini 3 Flash ·At",
    );
    expect(modelSourceLabel({ provider: "tab", id: "x" }, "Gemini 3 Flash ·At")).toBe(
      "Gemini 3 Flash ·At",
    );
    expect(modelSourceLabel({ provider: "mm", id: "gemini-3.8-flash" }, "Gemini 3.8 Flash")).toBe(
      "Gemini 3.8 Flash",
    );
  });
});

describe("repairModelName", () => {
  it("repairs the mojibake middle dot and tolerates empty input", () => {
    expect(repairModelName("GeminiÂ·3 Flash")).toBe("Gemini·3 Flash");
    expect(repairModelName(undefined)).toBe("");
  });
});

describe("dynamicFamily", () => {
  it("folds a reasoning toggle pair into one slider family", () => {
    const models = [
      model("grok-4.20-0309-non-reasoning"),
      model("grok-4.20-0309-reasoning", { reasoning: true }),
    ];
    const family = modelFamily(models[1], models);
    expect(family).not.toBeNull();
    expect(family?.canonical).toBe("grok-4.20-0309-reasoning");
    expect(family?.ids).toEqual(["grok-4.20-0309-non-reasoning", "grok-4.20-0309-reasoning"]);
    expect(family?.byLevel).toMatchObject({
      off: "grok-4.20-0309-non-reasoning",
      high: "grok-4.20-0309-reasoning",
      max: "grok-4.20-0309-reasoning",
      ultra: "grok-4.20-0309-reasoning",
    });
    expect(family?.implied).toEqual({
      "grok-4.20-0309-non-reasoning": "off",
      "grok-4.20-0309-reasoning": "high",
    });
    expect(family?.endpointLevels).toEqual(["off", "high"]);
    expect(family?.flexibleRoute).toBe("");
    expect(family?.label).toBe("Grok 4.20 0309");
    expect(family?.dynamic).toBe(true);
  });

  it("never folds a single endpoint into a family", () => {
    expect(modelFamily(model("solo"), [model("solo")])).toBeNull();
  });

  it("keeps different modalities apart", () => {
    const models = [model("example-low"), model("example-high", { input: ["text", "image"] })];
    expect(modelFamily(models[0], models)).toBeNull();
  });

  it("merges when modalities only differ by ordering", () => {
    const models = [
      model("example-low", { input: ["text", "image"] }),
      model("example-high", { input: ["image", "text"] }),
    ];
    expect(modelFamily(models[0], models)).not.toBeNull();
  });

  it("keeps different API families apart", () => {
    const models = [
      model("example-low", { api: "chat" }),
      model("example-high", { api: "responses" }),
    ];
    expect(modelFamily(models[0], models)).toBeNull();
    const same = [model("example-low", { api: "chat" }), model("example-high", { api: "chat" })];
    expect(modelFamily(same[0], same)).not.toBeNull();
  });

  it("ignores unavailable variants", () => {
    const models = [model("example-low"), model("example-high", { available: false })];
    expect(modelFamily(models[0], models)).toBeNull();
  });

  it("prefers a tiered endpoint as the flexible route and maps max/ultra onto it", () => {
    const models = [
      model("example-flash-tiered", { name: "Example Flash Tiered", reasoning: true }),
      model("example-flash-low", { name: "Example Flash Low", reasoning: true }),
    ];
    const family = modelFamily(models[0], models);
    expect(family?.canonical).toBe("example-flash-tiered");
    expect(family?.flexibleRoute).toBe("example-flash-tiered");
    expect(family?.byLevel.max).toBe("example-flash-tiered");
    expect(family?.byLevel.ultra).toBe("example-flash-tiered");
    // label strips the effort suffix instead of rendering "Example Flash Tiered"
    expect(family?.label).toBe("Example Flash");
  });

  it("builds a readable label from the id when no name is available", () => {
    const models = [
      model("example-sonnet-5-5-low", { name: "example-sonnet-5-5-low" }),
      model("example-sonnet-5-5-high", { name: "example-sonnet-5-5-high" }),
    ];
    expect(modelFamily(models[0], models)?.label).toBe("Example Sonnet 5.5");
  });
});

describe("routedFamilyId", () => {
  it("uses the level map, then the flexible route, then the nearest endpoint", () => {
    const models = [
      model("gemini-3.6-flash-high", { reasoning: true }),
      model("gemini-3.6-flash-low", { reasoning: true }),
      model("gemini-3.6-flash-tiered", { reasoning: true }),
    ];
    const family = modelFamily(models[0], models)!;
    expect(routedFamilyId(family, "low")).toBe("gemini-3.6-flash-low");
    expect(routedFamilyId(family, "xhigh")).toBe("gemini-3.6-flash-tiered");
    expect(routedFamilyId(family, "unknown")).toBe("gemini-3.6-flash-tiered");
  });
});

describe("fixed families (5 short-circuits)", () => {
  it("Gemini 2.5 Flash folds the thinking endpoint onto the slider", () => {
    const models = [
      model("gemini-2.5-flash"),
      model("gemini-2.5-flash-thinking", { reasoning: true }),
      model("gemini-2.5-flash-lite", { reasoning: true }),
    ];
    const shown = presentationModels(models);
    expect(shown).toHaveLength(2);
    expect(shown[0].name).toBe("Gemini 2.5 Flash");
    expect(shown[1].name).toBe("gemini-2.5-flash-lite");
    const s = state(models, "gemini-2.5-flash-thinking");
    expect(familyTargetModel(s, "off")).toBe("mm/gemini-2.5-flash");
    expect(familyTargetModel(s, "high")).toBe("mm/gemini-2.5-flash-thinking");
  });

  it("Gemini 3.5 Flash routes extra-low to minimal and off", () => {
    const models = [model("gemini-3.5-flash-extra-low"), model("gemini-3.5-flash-low")];
    const shown = presentationModels(models);
    expect(shown).toHaveLength(1);
    expect(shown[0].name).toBe("Gemini 3.5 Flash");
    const s = state(models, "gemini-3.5-flash-low");
    expect(familyTargetModel(s, "off")).toBe("mm/gemini-3.5-flash-extra-low");
    expect(familyTargetModel(s, "minimal")).toBe("mm/gemini-3.5-flash-extra-low");
    expect(familyTargetModel(s, "low")).toBe("mm/gemini-3.5-flash-low");
    expect(familyTargetModel(s, "high")).toBe("mm/gemini-3.5-flash-low");
  });

  it("Gemini 3.6 Flash maps each level onto its endpoint", () => {
    const models = [
      model("gemini-3.6-flash-high", { reasoning: true }),
      model("gemini-3.6-flash-low", { reasoning: true }),
      model("gemini-3.6-flash-medium", { reasoning: true }),
      model("gemini-3.6-flash-tiered", { reasoning: true }),
    ];
    expect(presentationModels(models)).toHaveLength(1);
    const s = state(models, "gemini-3.6-flash-high");
    expect(familyTargetModel(s, "low")).toBe("mm/gemini-3.6-flash-low");
    expect(familyTargetModel(s, "medium")).toBe("mm/gemini-3.6-flash-medium");
    expect(familyTargetModel(s, "high")).toBe("mm/gemini-3.6-flash-high");
    expect(familyTargetModel(s, "ultra")).toBe("mm/gemini-3.6-flash-tiered");
  });

  it("Gemini 3.8 Flash keeps the unsuffixed base as canonical and routes off to tiered", () => {
    const models = [
      model("gemini-3.8-flash", { reasoning: true }),
      model("gemini-3.8-flash-high", { reasoning: true }),
      model("gemini-3.8-flash-low", { reasoning: true }),
      model("gemini-3.8-flash-medium", { reasoning: true }),
      model("gemini-3.8-flash-tiered", { reasoning: true }),
    ];
    const family = modelFamily(models[0], models);
    expect(family?.canonical).toBe("gemini-3.8-flash");
    expect(family?.byLevel.off).toBeUndefined();
    expect(family?.flexibleRoute).toBe("gemini-3.8-flash-tiered");
    expect(family?.label).toBe("Gemini 3.8 Flash");
    const s = state(models, "gemini-3.8-flash-tiered");
    expect(familyTargetModel(s, "off")).toBe("mm/gemini-3.8-flash-tiered");
    expect(familyTargetModel(s, "high")).toBe("mm/gemini-3.8-flash-high");
  });

  it("Gemini 4 Argon folds the unsuffixed base and the high endpoint", () => {
    const models = [
      model("gemini-4-argon", { reasoning: true }),
      model("gemini-4-argon-high", { reasoning: true }),
    ];
    const family = modelFamily(models[0], models);
    expect(family?.label).toBe("Gemini 4 Argon");
    expect(family?.byLevel.off).toBe("gemini-4-argon");
    expect(family?.byLevel.high).toBe("gemini-4-argon-high");
    const s = state(models, "gemini-4-argon");
    expect(familyTargetModel(s, "off")).toBe("mm/gemini-4-argon");
    expect(familyTargetModel(s, "medium")).toBe("mm/gemini-4-argon-high");
  });

  it("splits a fixed family when its modalities differ", () => {
    const models = [model("gemini-3.5-flash-extra-low"), model("gemini-3.5-flash-low")];
    models[1].input = ["text", "image"];
    expect(presentationModels(models)).toHaveLength(2);
  });
});

describe("familyTargetModel", () => {
  it("falls back to the canonical endpoint when the routed id is unavailable", () => {
    const models = [
      model("gemini-3.6-flash-high", { reasoning: true }),
      model("gemini-3.6-flash-low", { reasoning: true }),
      model("gemini-3.6-flash-tiered", { reasoning: true }),
    ];
    const s = state(models, "gemini-3.6-flash-high");
    expect(familyTargetModel(s, "medium")).toBe("mm/gemini-3.6-flash-tiered");
  });

  it("returns empty for a model without a family", () => {
    expect(familyTargetModel(state([model("solo")], "solo"), "high")).toBe("");
  });
});

describe("selectionFor", () => {
  it("uses the target endpoint's declared native efforts", () => {
    const models = [
      model("ex-low", { reasoning: true }),
      model("ex-high", { reasoning: true, compat: { supportedReasoningEfforts: ["low", "high"] } }),
    ];
    const s = {
      ...state(models, "ex-low"),
      session: { modelProvider: "mm", model: "ex-low", thinkingDefault: "high" },
    };
    // medium(3) ties between low(2) and high(4); the lower rank wins, which is
    // the already-selected endpoint, so its backend values are used verbatim.
    expect(selectionFor(s, "medium", ["low", "high"])).toEqual({
      model: "mm/ex-low",
      backend: "low",
    });
    // max maps to the enhanced high endpoint, whose declared efforts take over.
    expect(selectionFor(s, "max", ["low", "high"])).toEqual({
      model: "mm/ex-high",
      backend: "high",
    });
  });

  it("forces off for a fixed-effort suffix endpoint", () => {
    const models = [model("ex-non-reasoning"), model("ex-reasoning", { reasoning: true })];
    const s = {
      ...state(models, "ex-non-reasoning"),
      session: { modelProvider: "mm", model: "ex-non-reasoning" },
    };
    expect(selectionFor(s, "high", ["low", "high"])).toEqual({
      model: "mm/ex-reasoning",
      backend: "off",
    });
  });

  it("forces off for a non-reasoning target entry", () => {
    const models = [model("x-low"), model("x-high")];
    const s = { ...state(models, "x-low"), session: { modelProvider: "mm", model: "x-low" } };
    expect(selectionFor(s, "high", ["low", "high"])).toEqual({
      model: "mm/x-high",
      backend: "off",
    });
  });

  it("maps a 'none' declared effort to off", () => {
    const models = [
      model("y-low", { reasoning: true }),
      model("y-high", { reasoning: true, compat: { supportedReasoningEfforts: ["none", "low"] } }),
    ];
    const s = { ...state(models, "y-low"), session: { modelProvider: "mm", model: "y-low" } };
    expect(selectionFor(s, "high", ["low", "high"])).toEqual({
      model: "mm/y-high",
      backend: "low",
    });
  });

  it("falls back to the selected model's backend values when no family applies", () => {
    const models = [model("solo")];
    const s = { ...state(models, "solo"), session: { modelProvider: "mm", model: "solo" } };
    expect(selectionFor(s, "xhigh", ["off", "medium"])).toEqual({
      model: "mm/solo",
      backend: "medium",
    });
  });

  it("returns an empty model and off for an empty state", () => {
    expect(selectionFor({ models: [], selectedModel: "", session: null }, "high", [])).toEqual({
      model: "",
      backend: "off",
    });
  });
});

describe("modelSelectionPatch", () => {
  // Ported 1:1 from the injection's `modelSelectionPatch(value, family, models, level)`
  // (laolao-model-picker.js around the model-option click handler). `family` there is
  // just the truthy dataset string gating whether to re-resolve a dynamic family from
  // `selected`; the actual routing family is always recomputed via `modelFamily`.
  const models = [
    model("y-tiered", { reasoning: true, compat: { supportedReasoningEfforts: ["low", "high"] } }),
    model("y-low", { reasoning: true }),
    model("y-high", { reasoning: true }),
  ];

  it("routes a suffixed endpoint and forces thinkingLevel off (fixed effort baked into the endpoint)", () => {
    expect(modelSelectionPatch("mm/y-low", "mm/y-tiered", models, "")).toEqual({
      model: "mm/y-low",
      thinkingLevel: "off",
    });
  });

  it("passes an unmapped level through verbatim when it lands on the flexible/tiered endpoint", () => {
    expect(modelSelectionPatch("mm/y-tiered", "mm/y-tiered", models, "xhigh")).toEqual({
      model: "mm/y-tiered",
      thinkingLevel: "xhigh",
    });
  });

  it("normalizes max/ultra down to high on the flexible/tiered endpoint", () => {
    expect(modelSelectionPatch("mm/y-tiered", "mm/y-tiered", models, "max")).toEqual({
      model: "mm/y-tiered",
      thinkingLevel: "high",
    });
  });

  it("omits thinkingLevel entirely for a non-family selection", () => {
    expect(modelSelectionPatch("mm/solo", "", [model("solo")], "")).toEqual({
      model: "mm/solo",
    });
  });

  it("forces the workbuddy streaming override even without a family", () => {
    const workBuddyModels = [model("workbuddy/foo", { reasoning: true })];
    expect(modelSelectionPatch("mm/workbuddy/foo", "", workBuddyModels, "")).toEqual({
      model: "mm/workbuddy/foo",
      thinkingLevel: "high",
      reasoningLevel: "stream",
    });
  });

  it("returns a null model when value is empty and there is no fallback", () => {
    expect(modelSelectionPatch("", "", [], "")).toEqual({ model: null });
  });
});

describe("channelTag / baseModelKey", () => {
  it("maps the four channel prefixes to single letters", () => {
    expect(channelTag("kiro/x")).toBe("K");
    expect(channelTag("github-copilot/x")).toBe("C");
    expect(channelTag("claude-cli/x")).toBe("L");
    expect(channelTag("workbuddy/x")).toBe("W");
    expect(channelTag("mm/x")).toBe("");
    expect(channelTag("x")).toBe("");
  });

  it("normalizes provider prefixes, effort suffixes and punctuation", () => {
    for (const id of [
      "claude-opus-4-6",
      "claude-opus-4-6-thinking",
      "claude-opus-4-6-reasoning",
      "claude-opus-4-6-tiered",
      "claude-opus-4-6-adaptive",
      "claude-opus-4-6-non-reasoning",
      "kiro/claude-opus-4-6",
      "Claude.Opus-4_6",
    ]) {
      expect(baseModelKey(id)).toBe("claudeopus46");
    }
  });
});

describe("presentationModels", () => {
  it("folds effort variants into one row with all backing routes", () => {
    const models = [
      model("gemini-3.5-flash-extra-low"),
      model("gemini-3.5-flash-low"),
      model("gemini-3.6-flash-high", { reasoning: true }),
      model("gemini-3.6-flash-low", { reasoning: true }),
      model("gemini-3.6-flash-medium", { reasoning: true }),
      model("gemini-3.6-flash-tiered", { reasoning: true }),
      model("gemini-2.5-flash-thinking", { reasoning: true }),
      model("gemini-3-flash-agent"),
      model("gemini-3.1-flash-image"),
      model("grok-3-mini-fast"),
    ];
    const shown = presentationModels(models);
    expect(shown).toHaveLength(6);
    expect(shown.slice(0, 2).map((item) => item.name)).toEqual([
      "Gemini 3.5 Flash",
      "Gemini 3.6 Flash",
    ]);
    expect(shown[1].sources).toEqual([
      "mm/gemini-3.6-flash-high",
      "mm/gemini-3.6-flash-low",
      "mm/gemini-3.6-flash-medium",
      "mm/gemini-3.6-flash-tiered",
    ]);
  });

  it("uses the selected member as the representative row", () => {
    const models = [
      model("ex-low", { name: "Ex Low", contextWindow: 111 }),
      model("ex-high", { name: "Ex High", contextWindow: 999 }),
    ];
    const shown = presentationModels(models, "mm/ex-high");
    expect(shown).toHaveLength(1);
    expect(shown[0].id).toBe("ex-low");
    expect(shown[0].name).toBe("Ex");
    expect(shown[0].contextWindow).toBe(999);
  });

  it("merges identical ids across providers and prefers the clekk GPT/codex route", () => {
    const models = [
      { provider: "mm", id: "gpt-6-sol", name: "GPT 6 Sol" },
      { provider: "clekk", id: "gpt-6-sol", name: "GPT-6 Sol" },
      { provider: "mm", id: "gpt-5.5", name: "GPT 5.5" },
      { provider: "clekk", id: "gpt-5.5", name: "GPT-5.5" },
      { provider: "clekk", id: "codex-auto-review", name: "Codex Auto Review" },
      { provider: "mm", id: "gpt-6-sol-preview", name: "GPT-6 Sol", input: ["text"] },
    ];
    const shown = presentationModels(models, "mm/gpt-6-sol");
    expect(shown.map((item) => item.id)).toEqual([
      "gpt-6-sol",
      "gpt-5.5",
      "codex-auto-review",
      "gpt-6-sol-preview",
    ]);
    const sol = shown.find((item) => item.id === "gpt-6-sol")!;
    expect(sol.provider).toBe("clekk");
    expect(sol.sources).toEqual(["mm/gpt-6-sol", "clekk/gpt-6-sol"]);
    expect(sol.sources).toContain("mm/gpt-6-sol");
  });

  it("never folds the official service into the user's own route, and marks the official one", () => {
    const models = [
      { provider: "custom", id: "glm-5.2", name: "GLM 5.2" },
      { provider: "official", id: "glm-5.2", name: "GLM 5.2" },
      { provider: "official", id: "kimi-k3", name: "Kimi K3" },
    ];
    for (const selected of ["custom/glm-5.2", "official/glm-5.2"]) {
      const shown = presentationModels(models, selected);
      expect(shown.map((item) => [item.name, item.sources])).toEqual([
        ["GLM 5.2", ["custom/glm-5.2"]],
        ["GLM 5.2 · 官方", ["official/glm-5.2"]],
        ["Kimi K3", ["official/kimi-k3"]],
      ]);
    }
  });

  it("honors the selected source over the clekk weighting when it is the current route", () => {
    const models = [
      { provider: "mm", id: "gpt-6-sol", name: "GPT 6 Sol" },
      { provider: "clekk", id: "gpt-6-sol", name: "GPT-6 Sol" },
    ];
    // clekk GPT scores 200; mm is the selected source and adds 100 → clekk still wins
    expect(presentationModels(models, "mm/gpt-6-sol")[0].provider).toBe("clekk");
    const nonGpt = [
      { provider: "mm", id: "claude-x", name: "Claude X" },
      { provider: "clekk", id: "claude-x", name: "Claude X" },
    ];
    // no gpt/codex weight, so the selected mm route wins
    expect(presentationModels(nonGpt, "mm/claude-x")[0].provider).toBe("mm");
  });

  it("keeps distinct ids with the same display name apart", () => {
    const models = [
      { provider: "mm", id: "gpt-6-sol", name: "GPT-6 Sol" },
      { provider: "clekk", id: "gpt-6-sol-preview", name: "GPT-6 Sol", input: ["text"] },
    ];
    expect(presentationModels(models)).toHaveLength(2);
  });

  it("adds a single-letter channel suffix only when the same model is duplicated", () => {
    const duplicated = [
      { provider: "mm", id: "kiro/claude-opus-4-6", name: "Claude Opus 4.6" },
      { provider: "mm", id: "claude-opus-4-6", name: "Claude Opus 4.6" },
    ];
    expect(presentationModels(duplicated).map((item) => item.name)).toEqual([
      "Claude Opus 4.6 · K",
      "Claude Opus 4.6",
    ]);

    const threeChannels = [
      { provider: "mm", id: "kiro/claude-opus-4-6-thinking", name: "Claude Opus 4.6 · kiro" },
      { provider: "mm", id: "github-copilot/claude-opus-4-6", name: "Claude Opus 4.6" },
      { provider: "mm", id: "claude-opus-4-6", name: "Claude Opus 4.6" },
    ];
    expect(presentationModels(threeChannels).map((item) => item.name)).toEqual([
      "Claude Opus 4.6 · K",
      "Claude Opus 4.6 · C",
      "Claude Opus 4.6",
    ]);
  });

  it("keeps a uniquely routed model's name clean", () => {
    expect(
      presentationModels([{ provider: "kiro", id: "claude-unique", name: "Claude Unique" }])[0]
        .name,
    ).toBe("Claude Unique");
    expect(
      presentationModels([
        { provider: "mm", id: "workbuddy/glm-5.3", name: "GLM 5.3 · WorkBuddy" },
      ])[0].name,
    ).toBe("GLM 5.3");
  });

  it("strips an upstream channel name before adding the letter suffix", () => {
    const shown = presentationModels([
      { provider: "kiro", id: "claude-dup", name: "Claude Dup · kiro" },
      { provider: "mm", id: "claude-dup", name: "Claude Dup" },
    ]);
    expect(shown[0].name).toBe("Claude Dup");
  });

  it("does not merge Antigravity and direct routes sharing an id", () => {
    const shown = presentationModels([
      { provider: "tab", id: "tab_flash", name: "Gemini 3 Flash" },
      { provider: "mm", id: "tab_flash", name: "Gemini 3 Flash" },
    ]);
    expect(shown).toHaveLength(2);
    expect(shown[0].name).toBe("Gemini 3 Flash ·At");
    expect(shown[1].name).toBe("Gemini 3 Flash");
  });

  it("merges all Antigravity-backed routes but tags the label once", () => {
    const shown = presentationModels([
      { provider: "tab", id: "claude-opus-5-5-low", name: "Claude Opus 5.5" },
      { provider: "antigravity", id: "claude-opus-5-5-low", name: "Claude Opus 5.5" },
      { provider: "mm", id: "claude-opus-5-5-low", name: "Claude Opus 5.5" },
    ]);
    expect(shown).toHaveLength(1);
    expect(shown[0].name).toBe("Claude Opus 5.5 ·At");
    expect(shown[0].sources).toEqual([
      "tab/claude-opus-5-5-low",
      "antigravity/claude-opus-5-5-low",
      "mm/claude-opus-5-5-low",
    ]);
  });

  it("folds Antigravity fixed-effort Claude 5.5 siblings without absorbing the plain sibling", () => {
    const models = [
      model("claude-sonnet-5-5-high", { name: "Claude Sonnet 5.5 High" }),
      model("claude-sonnet-5-5-low", { name: "Claude Sonnet 5.5 Low" }),
      model("claude-sonnet-5-5", { name: "Claude Sonnet 5.5" }),
    ];
    const shown = presentationModels(models);
    expect(shown).toHaveLength(2);
    expect(shown[0].name).toBe("Claude Sonnet 5.5 ·At");
    expect(shown[1].name).toBe("Claude Sonnet 5.5");
  });

  it("excludes unavailable endpoints from a family", () => {
    const models = [
      model("example-low"),
      model("example-medium"),
      model("example-high", { available: false }),
    ];
    const shown = presentationModels(models);
    expect(shown).toHaveLength(1);
    expect(shown[0].sources).toEqual(["mm/example-low", "mm/example-medium"]);
    expect(familyTargetModel(state(models, "example-low"), "high")).toBe("mm/example-medium");
  });

  it("preserves rows without a family", () => {
    const shown = presentationModels([model("solo", { name: "Solo" })]);
    expect(shown).toEqual([
      expect.objectContaining({ id: "solo", name: "Solo", family: null, sources: ["mm/solo"] }),
    ]);
  });
});
