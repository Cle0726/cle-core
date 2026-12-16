// Copilot Proxy tests cover provider registration and the local-proxy auth flow.
import type { ProviderAuthContext } from "openclaw/plugin-sdk/plugin-entry";
import {
  createQueuedWizardPrompter,
  registerSingleProviderPlugin,
} from "openclaw/plugin-sdk/plugin-test-runtime";
import { describe, expect, it, vi } from "vitest";
import copilotProxyPlugin from "./index.js";

async function loadLocalAuthMethod() {
  const provider = await registerSingleProviderPlugin(copilotProxyPlugin);
  const method = provider.auth.find((entry) => entry.id === "local");
  if (!method) {
    throw new Error("copilot-proxy local auth method missing");
  }
  return { provider, method };
}

function createAuthContext(textValues: string[]) {
  const prompter = createQueuedWizardPrompter({ textValues });
  const ctx = {
    config: {},
    opts: {},
    env: {},
    agentDir: "/tmp/openclaw/agents/main",
    workspaceDir: "/tmp/openclaw/workspace",
    prompter,
    runtime: { log: vi.fn(), error: vi.fn(), exit: vi.fn() },
    isRemote: false,
    openUrl: vi.fn(),
    oauth: { createVpsAwareHandlers: vi.fn() },
  } as unknown as ProviderAuthContext;
  return { ctx, prompter };
}

describe("copilot-proxy provider plugin", () => {
  it("registers the provider with a single local auth method and wizard entry", async () => {
    const { provider, method } = await loadLocalAuthMethod();

    expect(provider.id).toBe("copilot-proxy");
    expect(provider.label).toBe("Copilot Proxy");
    expect(provider.auth).toHaveLength(1);
    expect(method.kind).toBe("custom");
    expect(provider.wizard?.setup?.choiceId).toBe("copilot-proxy");
    expect(provider.wizard?.setup?.methodId).toBe("local");
  });

  it("builds a config patch from the entered base URL and model ids", async () => {
    const { method } = await loadLocalAuthMethod();
    const { ctx } = createAuthContext([
      "http://localhost:4000/",
      "gpt-5.2, claude-sonnet-4.6\ngpt-5.2",
    ]);

    const result = await method.run(ctx);
    const providerConfig = result.configPatch?.models?.providers?.["copilot-proxy"];

    expect(providerConfig?.baseUrl).toBe("http://localhost:4000/v1");
    expect(providerConfig?.api).toBe("openai-completions");
    expect(providerConfig?.authHeader).toBe(false);
    expect(providerConfig?.models?.map((model) => model.id)).toEqual([
      "gpt-5.2",
      "claude-sonnet-4.6",
    ]);
    expect(result.defaultModel).toBe("copilot-proxy/gpt-5.2");
    expect(Object.keys(result.configPatch?.agents?.defaults?.models ?? {})).toEqual([
      "copilot-proxy/gpt-5.2",
      "copilot-proxy/claude-sonnet-4.6",
    ]);
    expect(result.profiles).toHaveLength(1);
    expect(result.profiles[0]?.profileId).toBe("copilot-proxy:local");
  });

  it("keeps an existing /v1 suffix and falls back to the default base URL when blank", async () => {
    const { method } = await loadLocalAuthMethod();

    const withSuffix = await method.run(
      createAuthContext(["http://127.0.0.1:3000/v1", "gpt-5-mini"]).ctx,
    );
    expect(withSuffix.configPatch?.models?.providers?.["copilot-proxy"]?.baseUrl).toBe(
      "http://127.0.0.1:3000/v1",
    );

    const blank = await method.run(createAuthContext(["   ", "gpt-5-mini"]).ctx);
    expect(blank.configPatch?.models?.providers?.["copilot-proxy"]?.baseUrl).toBe(
      "http://localhost:3000/v1",
    );
  });

  it("validates the base URL and requires at least one model id", async () => {
    const { method } = await loadLocalAuthMethod();
    const { ctx, prompter } = createAuthContext(["http://localhost:3000", "gpt-5-mini"]);

    await method.run(ctx);

    const textMock = vi.mocked(prompter.text);
    const urlOptions = textMock.mock.calls[0]?.[0];
    const modelOptions = textMock.mock.calls[1]?.[0];
    expect(urlOptions?.validate?.("not a url")).toBe("Enter a valid URL");
    expect(urlOptions?.validate?.("http://localhost:3000")).toBeUndefined();
    expect(modelOptions?.validate?.(" , \n ")).toBe("Enter at least one model id");
    expect(modelOptions?.validate?.("gpt-5.2")).toBeUndefined();
  });
});
