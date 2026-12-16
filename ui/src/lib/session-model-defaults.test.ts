// Control UI tests cover session-vs-default model comparison.
import { describe, expect, it } from "vitest";
import { sessionModelMatchesDefaults } from "./session-model-defaults.ts";

const defaults = {
  modelProvider: "anthropic",
  model: "opus",
  agentRuntime: { id: "pi" },
} as never;

describe("sessionModelMatchesDefaults", () => {
  it("matches when the session has no overrides", () => {
    expect(sessionModelMatchesDefaults(null, defaults)).toBe(true);
    expect(sessionModelMatchesDefaults(undefined, undefined)).toBe(true);
    expect(sessionModelMatchesDefaults({} as never, defaults)).toBe(true);
  });

  it("matches when provider, model and runtime equal the defaults", () => {
    const session = {
      modelProvider: "anthropic",
      model: "opus",
      agentRuntime: { id: "pi" },
    } as never;
    expect(sessionModelMatchesDefaults(session, defaults)).toBe(true);
  });

  it("does not match when provider or model differ", () => {
    expect(sessionModelMatchesDefaults({ modelProvider: "openai" } as never, defaults)).toBe(false);
    expect(sessionModelMatchesDefaults({ model: "sonnet" } as never, defaults)).toBe(false);
  });

  it("does not match a session provider when defaults are missing", () => {
    expect(sessionModelMatchesDefaults({ model: "opus" } as never, undefined)).toBe(false);
  });

  it("compares runtime ids only when both sides define one (trimmed)", () => {
    expect(sessionModelMatchesDefaults({ agentRuntime: { id: " pi " } } as never, defaults)).toBe(
      true,
    );
    expect(sessionModelMatchesDefaults({ agentRuntime: { id: "codex" } } as never, defaults)).toBe(
      false,
    );
    expect(
      sessionModelMatchesDefaults(
        { agentRuntime: { id: "codex" } } as never,
        { modelProvider: "anthropic" } as never,
      ),
    ).toBe(true);
    expect(sessionModelMatchesDefaults({ agentRuntime: { id: "  " } } as never, defaults)).toBe(
      true,
    );
  });
});
