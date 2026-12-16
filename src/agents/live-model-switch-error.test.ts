import { describe, expect, it } from "vitest";
import { LiveSessionModelSwitchError } from "./live-model-switch-error.js";

describe("LiveSessionModelSwitchError", () => {
  it("is an Error with a descriptive name and message", () => {
    const err = new LiveSessionModelSwitchError({ provider: "openai", model: "gpt-5" });
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("LiveSessionModelSwitchError");
    expect(err.message).toBe("Live session model switch requested: openai/gpt-5");
  });

  it("carries the requested selection fields", () => {
    const err = new LiveSessionModelSwitchError({
      provider: "anthropic",
      model: "claude",
      agentRuntimeOverride: "codex",
      authProfileId: "work",
      authProfileIdSource: "user",
    });
    expect(err.provider).toBe("anthropic");
    expect(err.model).toBe("claude");
    expect(err.agentRuntimeOverride).toBe("codex");
    expect(err.authProfileId).toBe("work");
    expect(err.authProfileIdSource).toBe("user");
  });

  it("leaves optional fields undefined when omitted", () => {
    const err = new LiveSessionModelSwitchError({ provider: "p", model: "m" });
    expect(err.agentRuntimeOverride).toBeUndefined();
    expect(err.authProfileId).toBeUndefined();
    expect(err.authProfileIdSource).toBeUndefined();
  });
});
