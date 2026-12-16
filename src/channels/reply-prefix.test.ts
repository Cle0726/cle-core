// Reply prefix tests cover prefix context mutation on model selection.
import { beforeEach, describe, expect, it, vi } from "vitest";

const identity = vi.hoisted(() => ({
  resolveAgentIdentity: vi.fn(),
  resolveEffectiveMessagesConfig: vi.fn(),
}));
vi.mock("../agents/identity.js", () => identity);

import { createReplyPrefixContext, createReplyPrefixOptions } from "./reply-prefix.js";

const params = { cfg: {} as never, agentId: "main", channel: "telegram", accountId: "acct" };

describe("reply-prefix", () => {
  beforeEach(() => {
    identity.resolveAgentIdentity.mockReset().mockReturnValue({ name: "  Quick  " });
    identity.resolveEffectiveMessagesConfig
      .mockReset()
      .mockReturnValue({ responsePrefix: "[{model}]" });
  });

  it("seeds identity name and resolves the response prefix for channel/account", () => {
    const bundle = createReplyPrefixContext(params);
    expect(bundle.prefixContext.identityName).toBe("Quick");
    expect(bundle.responsePrefix).toBe("[{model}]");
    expect(identity.resolveEffectiveMessagesConfig).toHaveBeenCalledWith({}, "main", {
      channel: "telegram",
      accountId: "acct",
    });
  });

  it("leaves identityName undefined without an identity", () => {
    identity.resolveAgentIdentity.mockReturnValue(undefined);
    expect(createReplyPrefixContext(params).prefixContext.identityName).toBeUndefined();
  });

  it("updates the shared context object when a model is selected", () => {
    const bundle = createReplyPrefixContext(params);
    const provider = bundle.responsePrefixContextProvider();
    bundle.onModelSelected({
      provider: "anthropic",
      model: "claude-sonnet-4-20250514",
      thinkLevel: "high",
    } as never);
    expect(provider).toBe(bundle.prefixContext);
    expect(provider.provider).toBe("anthropic");
    expect(provider.model).toBe("claude-sonnet-4");
    expect(provider.modelFull).toBe("anthropic/claude-sonnet-4-20250514");
    expect(provider.thinkingLevel).toBe("high");
  });

  it("defaults thinking level to off", () => {
    const bundle = createReplyPrefixContext(params);
    bundle.onModelSelected({ provider: "p", model: "m" } as never);
    expect(bundle.prefixContext.thinkingLevel).toBe("off");
  });

  it("createReplyPrefixOptions exposes only the dispatcher subset", () => {
    const options = createReplyPrefixOptions(params);
    expect(Object.keys(options).toSorted()).toEqual([
      "onModelSelected",
      "responsePrefix",
      "responsePrefixContextProvider",
    ]);
  });
});
