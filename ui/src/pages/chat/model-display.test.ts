// Control UI tests cover the pure model-name display helpers.
import { describe, expect, it } from "vitest";
import {
  MODEL_MATERIALS,
  baseModelKey,
  channelTag,
  cleanPresentationName,
  displayModelName,
  formatChatModelLabel,
  formatModelLabel,
  hiddenPickerModel,
  normalizeModelLabel,
  idBrand,
  isFamilyVariant,
  joinVersionDigits,
  modelBrand,
  modelFamilyLabel,
  modelGroup,
  modelName,
  modelOrigin,
  modelSourceLabel,
  repairModelName,
  shortModelName,
  splitModelTier,
  stripFamilySuffix,
  unnamedModel,
} from "./model-display.ts";

describe("joinVersionDigits", () => {
  it("merges adjacent one/two-digit segments into a dotted version", () => {
    expect(joinVersionDigits(["claude", "opus", "5", "5"])).toEqual(["claude", "opus", "5.5"]);
    expect(joinVersionDigits(["claude", "opus", "4", "7", "high"])).toEqual([
      "claude",
      "opus",
      "4.7",
      "high",
    ]);
    expect(joinVersionDigits(["gemini", "3", "1", "pro"])).toEqual(["gemini", "3.1", "pro"]);
  });

  it("leaves long numeric tails (dates) and non-adjacent digits alone", () => {
    expect(joinVersionDigits(["claude", "opus", "4", "20250514"])).toEqual([
      "claude",
      "opus",
      "4",
      "20250514",
    ]);
    expect(joinVersionDigits(["4", "x", "5"])).toEqual(["4", "x", "5"]);
    expect(joinVersionDigits([])).toEqual([]);
  });

  it("does not mutate the input array", () => {
    const parts = ["5", "5"];
    joinVersionDigits(parts);
    expect(parts).toEqual(["5", "5"]);
  });
});

describe("family suffix helpers", () => {
  it("recognizes endpoint-level effort suffixes", () => {
    for (const suffix of [
      "extra-low",
      "non-reasoning",
      "reasoning",
      "thinking",
      "tiered",
      "adaptive",
      "minimal",
      "xhigh",
      "high",
      "medium",
      "low",
      "off",
      "max",
      "ultra",
    ]) {
      expect(isFamilyVariant(`claude-opus-5-5-${suffix}`)).toBe(true);
    }
    expect(isFamilyVariant("claude-opus-5-5")).toBe(false);
    expect(isFamilyVariant("gemini-2.5-flash-lite")).toBe(false);
  });

  it("strips exactly one trailing effort suffix", () => {
    expect(stripFamilySuffix("claude-opus-5-5-high")).toBe("claude-opus-5-5");
    expect(stripFamilySuffix("grok-4.20-0309-non-reasoning")).toBe("grok-4.20-0309");
    expect(stripFamilySuffix("claude-opus-5-5")).toBe("claude-opus-5-5");
  });
});

describe("splitModelTier", () => {
  it("splits a known tier off the displayed label", () => {
    expect(splitModelTier("Gemini 2.5 Flash · Ultra")).toEqual({
      name: "Gemini 2.5 Flash",
      tier: "ultra",
    });
    expect(splitModelTier("Claude Opus 5.5 • low")).toEqual({
      name: "Claude Opus 5.5",
      tier: "low",
    });
    expect(splitModelTier("  GPT-6 Sol · HIGH  ")).toEqual({ name: "GPT-6 Sol", tier: "high" });
  });

  it("keeps unknown suffixes inside the name", () => {
    expect(splitModelTier("Claude Opus 5.5 · thinking")).toEqual({
      name: "Claude Opus 5.5 · thinking",
      tier: "",
    });
    expect(splitModelTier("GPT-6 Sol")).toEqual({ name: "GPT-6 Sol", tier: "" });
    expect(splitModelTier(null)).toEqual({ name: "", tier: "" });
    expect(splitModelTier(undefined)).toEqual({ name: "", tier: "" });
  });
});

describe("channelTag", () => {
  it("maps known channel prefixes to one-letter tags", () => {
    expect(channelTag("kiro/claude-opus-4-8")).toBe("K");
    expect(channelTag("github-copilot/gpt-6-sol")).toBe("C");
    expect(channelTag("claude-cli/claude-opus-4-8")).toBe("L");
    expect(channelTag("workbuddy/deepseek-v4-pro")).toBe("W");
  });

  it("leaves direct routes and empty ids untagged", () => {
    expect(channelTag("mm/gemini-3.6-flash-high")).toBe("");
    expect(channelTag("gpt-6-sol")).toBe("");
    expect(channelTag(null)).toBe("");
    expect(channelTag(undefined)).toBe("");
  });
});

describe("baseModelKey", () => {
  it("treats different route spellings of one model as equal", () => {
    const keys = [
      "claude-opus-4-6",
      "claude-opus-4-6-thinking",
      "claude-opus-4.6",
      "kiro/claude-opus-4_6",
    ].map(baseModelKey);
    expect(new Set(keys).size).toBe(1);
  });

  it("strips route, effort suffix and punctuation", () => {
    expect(baseModelKey("kiro/claude-opus-4-6-reasoning")).toBe("claudeopus46");
    expect(baseModelKey("grok-4.20-0309-non-reasoning")).toBe("grok4200309");
    expect(baseModelKey(null)).toBe("");
  });
});

describe("modelOrigin and modelSourceLabel", () => {
  it("treats the Antigravity providers as a source", () => {
    expect(modelOrigin({ provider: "antigravity", id: "claude-opus-4-8" })).toBe("antigravity");
    expect(modelOrigin({ provider: "TAB", id: "flash_lite_preview" })).toBe("antigravity");
    expect(modelOrigin({ provider: "mm", id: "claude-opus-5-5-high" })).toBe("antigravity");
    expect(modelOrigin({ provider: "mm", id: "claude-opus-5-5" })).toBe("");
    expect(modelOrigin({ provider: "mm", id: "claude-opus-5-5-extra-low" })).toBe("");
    expect(modelOrigin(null)).toBe("");
  });

  it("appends the source marker only for Antigravity and never doubles it", () => {
    expect(
      modelSourceLabel({ provider: "mm", id: "claude-sonnet-5-5-low" }, "Claude Sonnet 5.5"),
    ).toBe("Claude Sonnet 5.5 ·At");
    expect(modelSourceLabel({ provider: "mm", id: "claude-sonnet-5-5-low" }, "X ·At")).toBe(
      "X ·At",
    );
    expect(modelSourceLabel({ provider: "mm", id: "claude-opus-4-8" }, "Claude Opus 4.8")).toBe(
      "Claude Opus 4.8",
    );
  });
});

describe("cleanPresentationName", () => {
  it("removes channel names the upstream baked into the label", () => {
    expect(cleanPresentationName("Auto · kiro")).toBe("Auto");
    expect(cleanPresentationName("GPT-6 Sol · WB")).toBe("GPT-6 Sol");
    expect(cleanPresentationName("Claude Opus 4.8 · kiro · K")).toBe("Claude Opus 4.8");
    expect(cleanPresentationName("DeepSeek V4 Pro · Work Buddy")).toBe("DeepSeek V4 Pro");
    expect(cleanPresentationName("DeepSeek V4 Pro · workbuddy")).toBe("DeepSeek V4 Pro");
  });

  it("leaves clean names untouched", () => {
    expect(cleanPresentationName("Gemini 3.6 Flash")).toBe("Gemini 3.6 Flash");
    expect(cleanPresentationName("")).toBe("");
  });
});

describe("modelGroup", () => {
  it("groups by AI family", () => {
    const cases: Array<[string, string]> = [
      ["gpt-5.5", "GPT"],
      ["codex-auto-review", "Codex"],
      ["gemini-3.6-flash-high", "Gemini"],
      ["gemma-3-27b", "Gemma"],
      ["claude-sonnet-4-6", "Claude"],
      ["grok-4.7", "Grok"],
      ["deepseek-v4-pro", "DeepSeek"],
      ["qwen3-coder-next", "Qwen"],
      ["qwq-32b", "Qwen"],
      ["kimi-k3.1", "Kimi"],
      ["moonshot-v1", "Kimi"],
      ["glm-5.3", "GLM"],
      ["zai-anything", "GLM"],
      ["mistral-large", "Mistral"],
      ["llama-4", "Llama"],
      ["ollama-runner", "Llama"],
      ["minimax-m3", "MiniMax"],
      ["hunyuan-t1", "混元"],
      ["spark-x2.6", "讯飞星火"],
      ["hy4flash-free", "混元"],
      ["doubao-seed-2-1-pro", "豆包"],
      ["perplexity-sonar", "Perplexity"],
      ["mimo-v2.6-pro", "MiMo"],
      ["step-5-preview", "StepFun"],
      ["tab_flash_lite_preview", "Antigravity"],
      // A recognizable model id wins over the WorkBuddy route prefix.
      ["workbuddy/deepseek-v4-pro", "DeepSeek"],
      ["workbuddy/space-bunny", "WorkBuddy"],
      ["auto", "其他模型"],
      ["gpt", "其他模型"],
    ];
    for (const [id, group] of cases) {
      expect(modelGroup({ id })).toBe(group);
    }
    expect(modelGroup(null)).toBe("其他模型");
  });

  it("matches the recognized-brand list from the server sync rules", () => {
    const named = [
      "gpt-6-sol",
      "claude-cli/claude-opus-4-8",
      "workbuddy/glm-5.3",
      "workbuddy/hy4flash-free",
      "gemini-3.6-flash-high",
      "o4-mini",
      "qwen3-coder-next",
      "kimi-k3.1",
      "mimo-v2.6-pro",
      "step-5-preview",
      "workbuddy/space-bunny",
      "tab_flash_lite_preview",
      "grok-4.7",
      "deepseek-v4-pro",
      "minimax-m3",
      "codex-auto-review",
      "spark-x2.6",
      "spark-lite",
      "generalv3.5",
      "4.0Ultra",
      "typhoon-v2.5-30b-a3b-instruct",
      "phi-4",
      "vendor/subq-savant-1.4:free",
    ];
    const unnamed = [
      "smart",
      "openai",
      "plugsky-lite",
      "workbuddy/default-model",
      "workbuddy/auto",
      "auto",
      "github-copilot/copilot-search-a",
      "memory4-dream",
      "github-copilot/mai-code-1-flash-secondary",
      "future-model",
      "x",
    ];
    for (const id of named) {
      expect(idBrand(id)).not.toBe("");
      expect(unnamedModel(id)).toBe(false);
    }
    for (const id of unnamed) {
      expect(idBrand(id)).toBe("");
      expect(unnamedModel(id)).toBe(true);
    }
  });
});

describe("idBrand", () => {
  it("recognizes each brand from the id tail", () => {
    const cases: Array<[string, string]> = [
      ["gemini-2.5-flash", "gemini"],
      ["gemma-3", "gemini"],
      ["veo-3.1-generate-preview", "gemini"],
      ["claude-opus-4-8", "claude"],
      ["codex-auto-review", "codex"],
      ["gpt-5.6-sol", "openai"],
      ["o3-mini", "openai"],
      ["grok-4.6", "grok"],
      ["groq-fast", "groq"],
      ["deepseek-v4-pro", "deepseek"],
      ["mistral-large", "mistral"],
      ["kimi-k3.1", "kimi"],
      ["qwen3.8-max", "alibaba"],
      ["qwq-32b", "alibaba"],
      ["mimo-v2.6-pro", "mimo"],
      ["step-5-preview", "stepfun"],
      ["space-bunny", "workbuddy"],
      ["glm-5.3", "zai"],
      ["zai-anything", "zai"],
      ["llama-4", "ollama"],
      ["minimax-m3", "minimax"],
      ["doubao-seed-2-1-pro", "doubao"],
      ["perplexity-sonar", "perplexity"],
      ["hunyuan-t1", "hunyuan"],
      ["hy4flash-free", "hunyuan"],
      ["tab_flash_lite_preview", "antigravity"],
    ];
    for (const [id, brand] of cases) {
      expect(idBrand(id)).toBe(brand);
    }
  });

  it("reads the last route segment only", () => {
    expect(idBrand("workbuddy/glm-5.3")).toBe("zai");
    expect(idBrand("kiro/claude-opus-4-8")).toBe("claude");
    expect(idBrand(null)).toBe("");
  });
});

describe("modelBrand", () => {
  it("prefers the id brand, then the WorkBuddy route, then the provider", () => {
    expect(modelBrand("mm", "gemini-2.5-flash")).toBe("gemini");
    expect(modelBrand("mm", "claude-opus-4-6-thinking")).toBe("claude");
    expect(modelBrand("clekk", "gpt-5.6-sol")).toBe("openai");
    expect(modelBrand("mm", "grok-4.6")).toBe("grok");
    expect(modelBrand("mm", "tab_flash_lite_preview")).toBe("antigravity");
    expect(modelBrand("workbuddy", "workbuddy/auto")).toBe("workbuddy");
    // The provider fallback map has no WorkBuddy entry, so an unrecognized
    // bare id still falls through to crossmodel.
    expect(modelBrand("workbuddy", "some-future-model")).toBe("crossmodel");
    expect(modelBrand("anthropic", "auto")).toBe("claude");
    expect(modelBrand("google", "auto")).toBe("gemini");
    expect(modelBrand("xai", "auto")).toBe("grok");
    expect(modelBrand("unknown", "auto")).toBe("crossmodel");
    expect(modelBrand("", "")).toBe("crossmodel");
  });
});

describe("hiddenPickerModel", () => {
  it("hides unavailable rows", () => {
    expect(hiddenPickerModel({ id: "gpt-6-sol", available: false })).toBe(true);
  });

  it("hides unrecognized ids unless they are the current selection", () => {
    const row = { provider: "workbuddy", id: "auto", sources: ["workbuddy/auto"] };
    expect(hiddenPickerModel(row)).toBe(true);
    expect(hiddenPickerModel(row, "workbuddy/auto")).toBe(false);
    expect(hiddenPickerModel({ provider: "mm", id: "auto" }, "auto")).toBe(false);
    expect(hiddenPickerModel({ id: "gpt-6-sol" })).toBe(false);
  });
});

describe("formatModelLabel", () => {
  it("generates a title-cased name with version dots", () => {
    expect(formatModelLabel("claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(formatModelLabel("gpt-5.5")).toBe("Gpt 5.5");
    expect(formatModelLabel("gemini-3.1-pro")).toBe("Gemini 3.1 Pro");
    // Split on -/./_ then title-case each part (no brand-word map here).
    expect(formatModelLabel("MiniMax-M2.7-highspeed")).toBe("MiniMax M2 7 Highspeed");
    expect(formatModelLabel("claude-opus-4-20250514")).toBe("Claude Opus 4 20250514");
  });
});

describe("displayModelName", () => {
  const models = [
    {
      provider: "mm",
      id: "gpt-6-sol",
      name: "GPT-6 Sol",
      sources: ["mm/gpt-6-sol", "clekk/gpt-6-sol"],
    },
    { provider: "mm", id: "gemini-3.6-flash-tiered", name: "Gemini 3.6 Flash" },
  ];

  it("prefers the catalog display name", () => {
    expect(displayModelName("mm/gpt-6-sol", models)).toBe("GPT-6 Sol");
    expect(displayModelName("clekk/gpt-6-sol", models)).toBe("GPT-6 Sol");
    expect(displayModelName("gpt-6-sol", models)).toBe("GPT-6 Sol");
    expect(displayModelName("gemini-3.6-flash-tiered", models)).toBe("Gemini 3.6 Flash");
  });

  it("falls back to a generated name for unknown ids", () => {
    expect(displayModelName("mm/claude-opus-5-5", models)).toBe("Claude Opus 5.5");
    expect(displayModelName("anthropic/claude-sonnet-4-6", models)).toBe("Claude Sonnet 4.6");
  });

  it("resolves empty/default to the default entry or the generic fallback", () => {
    expect(displayModelName("", models)).toBe("由碧琪自动选择");
    expect(displayModelName("default", models)).toBe("由碧琪自动选择");
    expect(
      displayModelName("default", [
        { provider: "mm", id: "gpt-6-sol", name: "GPT-6 Sol", default: true },
      ]),
    ).toBe("GPT-6 Sol");
    expect(displayModelName("", [{ provider: "mm", id: "x", name: "X", isDefault: true }])).toBe(
      "X",
    );
    expect(
      displayModelName(undefined, [{ provider: "mm", id: "x", name: "X", primary: true }]),
    ).toBe("X");
  });
});

describe("shortModelName", () => {
  it("drops routes and endpoint suffixes, joining version digits", () => {
    expect(shortModelName("mm/gpt-6-sol")).toBe("GPT 6 Sol");
    expect(shortModelName("claude-opus-5-5-high")).toBe("Claude Opus 5.5 High");
    // A dotted version stays one segment; only hyphen-separated digit pairs
    // merge, exactly like the injection's `id.split("-")`.
    expect(shortModelName("gemini-2.5-flash-thinking")).toBe("Gemini 2.5 Flash");
    expect(shortModelName("gemini-3-6-flash-tiered")).toBe("Gemini 3.6 Flash");
    expect(shortModelName("gpt-6-sol-preview")).toBe("GPT 6 Sol");
    expect(shortModelName("glm-5.3")).toBe("GLM 5.3");
    expect(shortModelName("workbuddy/deepseek-v4.1-flash")).toBe("Deepseek V4.1 Flash");
    expect(shortModelName("")).toBe("");
    expect(shortModelName(null)).toBe("");
  });
});

describe("modelName (server formatter parity)", () => {
  it("keeps the version dot instead of splitting it into two words", () => {
    expect(modelName("claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(modelName("claude-opus-5-5-high")).toBe("Claude Opus 5.5 High");
    expect(modelName("claude-opus-4-7")).toBe("Claude Opus 4.7");
    expect(modelName("claude-sonnet-4-6-thinking")).toBe("Claude Sonnet 4.6 Thinking");
    // A long numeric tail (a date, not a two-part version) must not be merged.
    expect(modelName("claude-opus-4-20250514")).toBe("Claude Opus 4 20250514");
  });

  it("applies the GPT- prefix and brand words", () => {
    expect(modelName("gpt-6-sol")).toBe("GPT-6 Sol");
    expect(modelName("gpt-5.5")).toBe("GPT-5.5");
    expect(modelName("glm-5.3")).toBe("GLM 5.3");
    expect(modelName("zai/glm-5.3")).toBe("GLM 5.3 · Z.AI");
    expect(modelName("qwen3.8-max")).toBe("Qwen3.8 Max");
    expect(modelName("minimax-m3")).toBe("MiniMax M3");
    expect(modelName("workbuddy/hy4flash-free")).toBe("HY4FLASH Free");
  });

  it("adds the WorkBuddy route marker only for DeepSeek", () => {
    expect(modelName("workbuddy/deepseek-v4-pro")).toBe("DeepSeek V4 Pro · WB");
    expect(modelName("workbuddy/glm-5.3")).toBe("GLM 5.3");
    expect(modelName("claude-cli/claude-opus-4-8")).toBe("Claude Opus 4.8 · claude-cli");
    expect(modelName("openrouter/openai/gpt-6-luna")).toBe("GPT-6 Luna · openrouter/openai");
  });
});

describe("modelFamilyLabel", () => {
  it("uses the canonical name when it differs from its id", () => {
    expect(
      modelFamilyLabel("gemini-3.1-pro", {
        id: "gemini-3.1-pro-low",
        name: "Gemini 3.1 Pro Low",
      }),
    ).toBe("Gemini 3.1 Pro");
    expect(
      modelFamilyLabel("claude-opus-5-5", { id: "claude-opus-5-5", name: "Claude Opus 5.5 High" }),
    ).toBe("Claude Opus 5.5");
  });

  it("generates a name from the base id when the catalog name is just the id", () => {
    expect(
      modelFamilyLabel("gemini-3-6-flash", {
        id: "gemini-3-6-flash-tiered",
        name: "gemini-3-6-flash-tiered",
      }),
    ).toBe("Gemini 3.6 Flash");
    expect(modelFamilyLabel("grok-4.20-0309", { id: "grok-4.20-0309-reasoning" })).toBe(
      "Grok 4.20 0309",
    );
  });

  it("strips a leftover source marker and effort suffix", () => {
    expect(modelFamilyLabel("claude-sonnet-5-5", { id: "x", name: "Claude Sonnet 5.5 ·At" })).toBe(
      "Claude Sonnet 5.5",
    );
    expect(modelFamilyLabel("gpt-6-sol", { id: "x", name: "GPT-6 Sol extra-low" })).toBe(
      "GPT-6 Sol",
    );
  });

  it("mirrors the injection's empty-segment quirk", () => {
    expect(modelFamilyLabel("gpt--sol", { id: "gpt--sol", name: "gpt--sol" })).toBe(
      "Gpt undefined Sol",
    );
  });

  it("short-circuits to KNOWN_MODEL_FAMILIES fixed label even when canonical.name is customized", () => {
    expect(
      modelFamilyLabel("gemini-2.5-flash", {
        id: "gemini-2.5-flash",
        name: "Custom Upstream Name ·At High",
        provider: "mm",
      }),
    ).toBe("Gemini 2.5 Flash");
    expect(
      modelFamilyLabel(
        "gemini-3.6-flash",
        { id: "gemini-3.6-flash-tiered", name: "Renamed Tiered Variant" },
        { provider: "mm", ids: ["gemini-3.6-flash-low", "gemini-3.6-flash-tiered"] },
      ),
    ).toBe("Gemini 3.6 Flash");
    expect(
      modelFamilyLabel(
        "gemini-4-argon",
        { id: "gemini-4-argon-high", name: "Custom Argon High" },
        { provider: "mm", ids: ["gemini-4-argon", "gemini-4-argon-high"] },
      ),
    ).toBe("Gemini 4 Argon");
    // Explicit knownLabel bypasses cleanup regexes verbatim, matching `known?.label || ...`.
    expect(
      modelFamilyLabel(
        "any-base",
        { id: "any", name: "Ignored" },
        { knownLabel: "Fixed ·At High" },
      ),
    ).toBe("Fixed ·At High");
    // Different provider does not trigger the mm-only known table.
    expect(
      modelFamilyLabel("gemini-2.5-flash", {
        id: "gemini-2.5-flash",
        name: "Custom Upstream Name High",
        provider: "other",
      }),
    ).toBe("Custom Upstream Name");
  });
});

describe("repairModelName", () => {
  it("fixes a mojibake middle dot without touching a normal name", () => {
    expect(repairModelName("DeepSeek V4.1 Flash Â· WB")).toBe("DeepSeek V4.1 Flash · WB");
    expect(repairModelName("DeepSeek V4.1 Flash · WB")).toBe("DeepSeek V4.1 Flash · WB");
    expect(repairModelName("Claude Opus 5.5")).toBe("Claude Opus 5.5");
    expect(repairModelName(undefined)).toBeUndefined();
    expect(repairModelName(42)).toBe(42);
  });
});

describe("normalizeModelLabel", () => {
  it("joins spaced one/two-digit version numbers", () => {
    expect(normalizeModelLabel("Claude Opus 5 5")).toBe("Claude Opus 5.5");
    expect(normalizeModelLabel("Gemini 3 1 Pro")).toBe("Gemini 3.1 Pro");
  });

  it("drops a trailing eight-digit date unless keepDate", () => {
    expect(normalizeModelLabel("Claude Opus 4.6 20260514")).toBe("Claude Opus 4.6");
    expect(normalizeModelLabel("Claude Opus 4.6 20260514", true)).toBe("Claude Opus 4.6 20260514");
  });

  it("leaves labels without spaced versions or dates untouched", () => {
    expect(normalizeModelLabel("Claude Opus 5.5")).toBe("Claude Opus 5.5");
    expect(normalizeModelLabel("")).toBe("");
  });
});

describe("formatChatModelLabel", () => {
  it("turns a raw provider slug into a readable name instead of echoing the id", () => {
    // K5-2 walk-through: the Metre composer and picker showed `mm/aws-quick/claude-opus-…`.
    expect(formatChatModelLabel("mm/aws-quick/claude-opus-4-6-20260514")).toBe(
      "Claude Opus 4.6 · mm",
    );
    expect(formatChatModelLabel("anthropic/claude-opus-5-5")).toBe("Claude Opus 5.5 · anthropic");
  });

  it("joins version digits and drops an eight-digit date tail", () => {
    expect(formatChatModelLabel("claude-sonnet-4-5")).toBe("Claude Sonnet 4.5");
    expect(formatChatModelLabel("openai/gpt-5-5-20260514")).toBe("GPT-5.5 · openai");
  });

  it("repairs mojibake and normalizes spaced version digits", () => {
    expect(formatChatModelLabel("ClaudeÂ·Opus")).toBe("Claude·Opus");
    expect(formatChatModelLabel("anthropic/Claude Opus 5 5")).toBe("Claude Opus 5.5 · anthropic");
  });

  it("keeps empty values empty and title-cases a bare id", () => {
    expect(formatChatModelLabel("")).toBe("");
    expect(formatChatModelLabel(null)).toBe("");
    expect(formatChatModelLabel("auto")).toBe("Auto");
  });
});

describe("MODEL_MATERIALS", () => {
  it("keeps the upstream slider order", () => {
    expect(MODEL_MATERIALS).toEqual([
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
