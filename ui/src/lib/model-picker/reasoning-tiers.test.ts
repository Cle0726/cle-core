// K6 model-picker part 1: nine-tier routes, descriptions, per-session storage, fallback level.
import { describe, expect, it } from "vitest";
import type { ModelLike } from "../../pages/chat/model-family-folding.ts";
import {
  ENHANCEMENT_KEY_PREFIX,
  TIER_CHOICE_KEY_PREFIX,
  carriedThinkingLevel,
  chosenTier,
  enhancementKey,
  fallbackThinkingLevel,
  normalizeMaterial,
  routeDescription,
  routeKind,
  saveTierChoice,
  selectedEnhancement,
  setEnhancement,
  tierChoice,
  tierChoiceKey,
} from "./reasoning-tiers.ts";

function memoryStorage(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

const throwing = {
  getItem: (): string | null => {
    throw new Error("denied");
  },
  setItem: () => {
    throw new Error("denied");
  },
  removeItem: () => {
    throw new Error("denied");
  },
};

function model(id: string, extra: Partial<ModelLike> = {}): ModelLike {
  return { provider: "mm", id, name: id, input: ["text"], ...extra };
}

const GROK = [
  model("grok-4.20-0309-non-reasoning"),
  model("grok-4.20-0309-reasoning", { reasoning: true }),
];

describe("storage keys", () => {
  it("keep the keys the composer and start page also read", () => {
    expect(ENHANCEMENT_KEY_PREFIX).toBe("laolao:reasoning-enhance:v1:");
    expect(TIER_CHOICE_KEY_PREFIX).toBe("pinkie:effort-choice:v1:");
    expect(enhancementKey("agent:main:main")).toBe("laolao:reasoning-enhance:v1:agent:main:main");
    expect(tierChoiceKey("s1")).toBe("pinkie:effort-choice:v1:s1");
  });
});

describe("normalizeMaterial", () => {
  it("maps provider spellings onto the nine tiers", () => {
    const cases: Array<[string, string]> = [
      ["none", "off"],
      ["Disabled", "off"],
      ["tiny", "minimal"],
      ["light", "low"],
      ["Standard", "medium"],
      ["strong", "high"],
      ["extra_high", "xhigh"],
      ["very high", "xhigh"],
      ["auto", "adaptive"],
      ["maximum", "max"],
      ["extreme", "ultra"],
    ];
    for (const [raw, tier] of cases) {
      expect(normalizeMaterial(raw, 0, 5)).toBe(tier);
    }
  });

  it("falls back by position without ever skipping to Ultra on a short slider", () => {
    expect(normalizeMaterial("", 0, 5)).toBe("off");
    expect(normalizeMaterial("?", 4, 5)).toBe("high");
    expect(normalizeMaterial("?", 9, 5)).toBe("high");
    expect(normalizeMaterial("?", 6, 7)).toBe("max");
    expect(normalizeMaterial("?", 8, 9)).toBe("ultra");
  });
});

describe("routeKind", () => {
  const natives = ["low", "medium", "high"];
  it("is native for offered levels, unknown values and routes without native levels", () => {
    expect(routeKind("medium", natives)).toBe("native");
    expect(routeKind("high", natives)).toBe("native");
    expect(routeKind("bogus", natives)).toBe("native");
    expect(routeKind("high", [])).toBe("native");
    expect(routeKind("xhigh", ["weird"])).toBe("native");
  });

  it("fills upward for enhanced tiers, adaptive and levels above the native top", () => {
    expect(routeKind("max", natives)).toBe("fill");
    expect(routeKind("ultra", [])).toBe("fill");
    expect(routeKind("adaptive", natives)).toBe("fill");
    expect(routeKind("xhigh", natives)).toBe("fill");
  });

  it("cuts down below the native bottom", () => {
    expect(routeKind("off", natives)).toBe("down");
    expect(routeKind("minimal", natives)).toBe("down");
  });
});

describe("routeDescription", () => {
  const natives = ["low", "medium", "high"];
  it("describes each route kind like the injection", () => {
    expect(routeDescription("high", natives)).toBe("当前模型原生支持这一档");
    expect(routeDescription("max", natives)).toMatch(/^碧琪替当前模型多做一步：2 份独立起草/);
    expect(routeDescription("ultra", natives)).toMatch(/最多打回 3 轮$/);
    expect(routeDescription("adaptive", natives)).toMatch(/^按每条消息判断/);
    expect(routeDescription("off", natives)).toMatch(/^当前模型最低只到 Low；/);
    expect(routeDescription("xhigh", natives)).toBe(
      "当前模型原生最高到 High；碧琪补 1 份独立起草 + 打开成品审稿，打回 1 轮（模拟）",
    );
  });

  it("names the top native level for High / Medium fills and the nearest level otherwise", () => {
    expect(routeDescription("high", ["low", "medium"])).toBe(
      "当前模型原生最高到 Medium；碧琪先替它拆清要求，交之前再逐条核一遍（模拟）",
    );
    expect(routeDescription("medium", ["off", "low"])).toBe(
      "当前模型原生最高到 Low；碧琪先替它拆清要求，动手的活先列验收清单（模拟）",
    );
    expect(routeDescription("low", ["off", "minimal"])).toBe(
      "当前模型没有这一档，按最接近的 Minimal 发送",
    );
  });

  it("drops the assistant's name in Metre", () => {
    expect(routeDescription("max", natives, true)).toMatch(/^替当前模型多做一步：/);
    expect(routeDescription("xhigh", natives, true)).not.toContain("碧琪");
    expect(routeDescription("xhigh", natives, true)).toContain("；补 1 份独立起草");
  });
});

describe("enhancement storage", () => {
  it("stores the enhanced tier per session and reads back only max / ultra", () => {
    const storage = memoryStorage();
    expect(setEnhancement(storage, "s1", "max")).toBe(true);
    expect(selectedEnhancement(storage, "s1")).toBe("max");
    expect(selectedEnhancement(storage, "s2")).toBe("");
    setEnhancement(storage, "s1", "high");
    expect(storage.data.get("laolao:reasoning-enhance:v1:s1")).toBe("high");
    expect(selectedEnhancement(storage, "s1")).toBe("");
  });

  it("clearing it also forgets the tier choice", () => {
    const storage = memoryStorage();
    setEnhancement(storage, "s1", "ultra");
    saveTierChoice(storage, "s1", { tier: "ultra" });
    expect(setEnhancement(storage, "s1", "")).toBe(true);
    expect(storage.data.size).toBe(0);
  });

  it("refuses without a session and reports a storage failure", () => {
    const storage = memoryStorage();
    expect(setEnhancement(storage, "", "max")).toBe(false);
    expect(selectedEnhancement(storage, "")).toBe("");
    expect(storage.data.size).toBe(0);
    expect(setEnhancement(throwing, "s1", "max")).toBe(false);
    expect(selectedEnhancement(throwing, "s1")).toBe("");
  });
});

describe("tier choice", () => {
  it("round-trips a valid tier and rejects unknown tiers or bad JSON", () => {
    const storage = memoryStorage();
    saveTierChoice(storage, "s1", { tier: "xhigh", model: "mm/a", backend: "high" });
    expect(tierChoice(storage, "s1")).toEqual({ tier: "xhigh", model: "mm/a", backend: "high" });
    storage.data.set(tierChoiceKey("s2"), JSON.stringify({ tier: "turbo" }));
    expect(tierChoice(storage, "s2")).toBeNull();
    storage.data.set(tierChoiceKey("s3"), "{");
    expect(tierChoice(storage, "s3")).toBeNull();
    expect(tierChoice(throwing, "s1")).toBeNull();
    saveTierChoice(storage, "s1", null);
    expect(tierChoice(storage, "s1")).toBeNull();
    expect(() => saveTierChoice(throwing, "s1", { tier: "high" })).not.toThrow();
  });

  it("does not save without a session", () => {
    const storage = memoryStorage();
    saveTierChoice(storage, "", { tier: "high" });
    expect(storage.data.size).toBe(0);
  });

  it("chosenTier holds only while the model and the wire level still match", () => {
    const storage = memoryStorage();
    saveTierChoice(storage, "s1", { tier: "xhigh", model: "mm/a", backend: "high" });
    const on = (selectedModel: string, thinkingLevel: string | null) => ({
      selectedModel,
      session: { thinkingLevel },
    });
    expect(chosenTier(storage, "s1", on("mm/a", "high"))).toBe("xhigh");
    expect(chosenTier(storage, "s1", on("mm/a", null))).toBe("xhigh");
    expect(chosenTier(storage, "s1", on("", "high"))).toBe("xhigh");
    expect(chosenTier(storage, "s1", on("mm/b", "high"))).toBe("");
    expect(chosenTier(storage, "s1", on("mm/a", "medium"))).toBe("");
    expect(chosenTier(storage, "s1", null)).toBe("xhigh");
    expect(chosenTier(storage, "none", on("mm/a", "high"))).toBe("");
  });

  it("chosenTier ignores the enhancement key (the injection reads it separately)", () => {
    const storage = memoryStorage();
    setEnhancement(storage, "s1", "max");
    expect(chosenTier(storage, "s1", null)).toBe("");
  });
});

describe("fallbackThinkingLevel / carriedThinkingLevel", () => {
  it("prefers the family endpoint's implied tier over the session level", () => {
    const state = {
      models: GROK,
      session: {
        modelProvider: "mm",
        model: "grok-4.20-0309-reasoning",
        thinkingLevel: "low",
      },
    };
    expect(fallbackThinkingLevel(state)).toBe("high");
  });

  it("falls back to the session level, its default, then the first native level", () => {
    const base = { models: [model("gpt-5.5")] };
    const session = { modelProvider: "mm", model: "gpt-5.5" };
    expect(
      fallbackThinkingLevel({
        ...base,
        session: { ...session, thinkingLevel: "medium", thinkingDefault: "low" },
      }),
    ).toBe("medium");
    expect(
      fallbackThinkingLevel({ ...base, session: { ...session, thinkingDefault: "low" } }),
    ).toBe("low");
    expect(
      fallbackThinkingLevel({
        ...base,
        session: { ...session, thinkingLevels: [{ id: "minimal" }], thinkingOptions: ["high"] },
      }),
    ).toBe("minimal");
    expect(
      fallbackThinkingLevel({ ...base, session: { ...session, thinkingOptions: ["high"] } }),
    ).toBe("high");
    expect(fallbackThinkingLevel({ ...base, session })).toBe("");
    expect(fallbackThinkingLevel({ ...base, session: null })).toBe("");
    expect(fallbackThinkingLevel(null)).toBe("");
  });

  it("does not carry a forced off from a model without native levels", () => {
    const base = { models: [model("gpt-5.5")] };
    const session = { modelProvider: "mm", model: "gpt-5.5", thinkingLevel: "off" };
    expect(carriedThinkingLevel({ ...base, session })).toBe("");
    expect(
      carriedThinkingLevel({ ...base, session: { ...session, thinkingLevels: ["off"] } }),
    ).toBe("");
    expect(
      carriedThinkingLevel({ ...base, session: { ...session, thinkingLevels: ["off", "low"] } }),
    ).toBe("off");
    expect(
      carriedThinkingLevel({ ...base, session: { ...session, thinkingLevel: "medium" } }),
    ).toBe("medium");
  });

  it("carries off chosen on a family's off endpoint", () => {
    expect(
      carriedThinkingLevel({
        models: GROK,
        session: { modelProvider: "mm", model: "grok-4.20-0309-non-reasoning" },
      }),
    ).toBe("off");
  });
});
