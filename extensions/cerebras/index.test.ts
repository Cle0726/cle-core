// Cerebras tests cover provider registration, catalog and onboarding config.
import { registerSingleProviderPlugin } from "openclaw/plugin-sdk/plugin-test-runtime";
import { describe, expect, it } from "vitest";
import { runSingleProviderCatalog } from "../test-support/provider-model-test-helpers.js";
import cerebrasPlugin from "./index.js";
import { buildCerebrasCatalogModels, CEREBRAS_BASE_URL } from "./models.js";
import { applyCerebrasConfig, CEREBRAS_DEFAULT_MODEL_REF } from "./onboard.js";
import { buildCerebrasProvider } from "./provider-catalog.js";

const EXPECTED_MODEL_IDS = [
  "zai-glm-4.7",
  "gpt-oss-120b",
  "qwen-3-235b-a22b-instruct-2507",
  "llama3.1-8b",
];

describe("cerebras provider plugin", () => {
  it("registers the Cerebras provider with an API key auth method", async () => {
    const provider = await registerSingleProviderPlugin(cerebrasPlugin);

    expect(provider.id).toBe("cerebras");
    expect(provider.label).toBe("Cerebras");
    expect(provider.auth).toHaveLength(1);
    expect(provider.auth?.[0]?.id).toBe("api-key");
  });

  it("builds the OpenAI-compatible model catalog from the manifest", async () => {
    const provider = await registerSingleProviderPlugin(cerebrasPlugin);
    const catalogProvider = await runSingleProviderCatalog(provider);

    expect(catalogProvider.api).toBe("openai-completions");
    expect(catalogProvider.baseUrl).toBe("https://api.cerebras.ai/v1");
    expect(catalogProvider.models?.map((model) => model.id)).toEqual(EXPECTED_MODEL_IDS);
  });

  it("keeps the static provider builder aligned with the manifest", () => {
    const providerConfig = buildCerebrasProvider();

    expect(providerConfig.baseUrl).toBe(CEREBRAS_BASE_URL);
    expect(providerConfig.api).toBe("openai-completions");
    expect(providerConfig.models.map((model) => model.id)).toEqual(EXPECTED_MODEL_IDS);
    expect(buildCerebrasCatalogModels().map((model) => model.id)).toEqual(EXPECTED_MODEL_IDS);
  });

  it("applies onboarding config with the default model and alias", () => {
    const config = applyCerebrasConfig({});

    expect(CEREBRAS_DEFAULT_MODEL_REF).toBe("cerebras/zai-glm-4.7");
    expect(config.models?.providers?.cerebras?.baseUrl).toBe(CEREBRAS_BASE_URL);
    expect(config.models?.providers?.cerebras?.api).toBe("openai-completions");
    expect(config.models?.providers?.cerebras?.models?.map((model) => model.id)).toEqual(
      EXPECTED_MODEL_IDS,
    );
    expect(config.agents?.defaults?.models?.[CEREBRAS_DEFAULT_MODEL_REF]?.alias).toBe(
      "Cerebras GLM 4.7",
    );
  });
});
