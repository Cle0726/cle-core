import { describe, expect, it } from "vitest";
import type { EngineMenuState } from "../components/engine-menu/engine-menu-state.js";
import {
  projectBuiltInModels,
  resolveBuiltInTurnModel,
  withBuiltInModels,
} from "./built-in-model-catalog.js";

function menu(overrides: Partial<EngineMenuState> = {}): EngineMenuState {
  return {
    engines: [
      { id: "built-in", label: "内置引擎", kind: "built-in", available: true, models: [] },
      {
        id: "codex",
        label: "外部引擎 1",
        kind: "external-adapter",
        available: true,
        models: [{ id: "gpt-5.4", label: "gpt-5.4" }],
      },
    ],
    selectedEngineId: "built-in",
    selectedModelId: null,
    ...overrides,
  };
}

describe("projectBuiltInModels", () => {
  it("maps models.list entries to provider-qualified ids, preferring alias then name", () => {
    expect(
      projectBuiltInModels({
        models: [
          { id: "gpt-4o", name: "GPT-4o", provider: "openai" },
          { id: "claude-opus-4-6", name: "Claude Opus", provider: "anthropic", alias: "opus" },
        ],
      }),
    ).toEqual([
      { id: "openai/gpt-4o", label: "GPT-4o" },
      { id: "anthropic/claude-opus-4-6", label: "opus" },
    ]);
  });

  it("drops unavailable, incomplete and duplicate entries, keeping order", () => {
    expect(
      projectBuiltInModels({
        models: [
          { id: "gpt-4o", name: "GPT-4o", provider: "openai" },
          { id: "grok-4", name: "Grok 4", provider: "xai", available: false },
          { id: "", name: "blank", provider: "openai" },
          { id: "no-provider", name: "x" },
          { id: "gpt-4o", name: "GPT-4o again", provider: "openai" },
          "not-an-object",
          { id: "gpt-4o-mini", name: "GPT-4o mini", provider: "openai", available: true },
        ],
      }),
    ).toEqual([
      { id: "openai/gpt-4o", label: "GPT-4o" },
      { id: "openai/gpt-4o-mini", label: "GPT-4o mini" },
    ]);
  });

  it("returns an empty list for any unrecognized result shape", () => {
    expect(projectBuiltInModels(undefined)).toEqual([]);
    expect(projectBuiltInModels(null)).toEqual([]);
    expect(projectBuiltInModels({})).toEqual([]);
    expect(projectBuiltInModels({ models: "nope" })).toEqual([]);
  });
});

describe("withBuiltInModels", () => {
  const models = [
    { id: "openai/gpt-4o", label: "GPT-4o" },
    { id: "openai/gpt-4o-mini", label: "GPT-4o mini" },
  ];

  it("fills only the built-in engine's model list", () => {
    const next = withBuiltInModels(menu(), models);
    expect(next.engines[0]!.models).toEqual(models);
    expect(next.engines[1]!.models).toEqual([{ id: "gpt-5.4", label: "gpt-5.4" }]);
  });

  it("keeps a built-in selection that is still offered and clears one that is gone", () => {
    expect(withBuiltInModels(menu({ selectedModelId: "openai/gpt-4o" }), models).selectedModelId).toBe(
      "openai/gpt-4o",
    );
    expect(withBuiltInModels(menu({ selectedModelId: "xai/grok-4" }), models).selectedModelId).toBeNull();
  });

  it("leaves an external-engine selection untouched", () => {
    const state = menu({ selectedEngineId: "codex", selectedModelId: "gpt-5.4" });
    expect(withBuiltInModels(state, models).selectedModelId).toBe("gpt-5.4");
  });

  it("returns the same reference when there is no built-in engine", () => {
    const state: EngineMenuState = { engines: [], selectedEngineId: null, selectedModelId: null };
    expect(withBuiltInModels(state, models)).toBe(state);
  });
});

describe("resolveBuiltInTurnModel", () => {
  const filled = withBuiltInModels(menu(), [{ id: "openai/gpt-4o", label: "GPT-4o" }]);

  it("returns the selected built-in model for chat.send", () => {
    expect(resolveBuiltInTurnModel({ ...filled, selectedModelId: "openai/gpt-4o" })).toBe("openai/gpt-4o");
  });

  it("returns undefined when nothing is picked, so the gateway default applies", () => {
    expect(resolveBuiltInTurnModel(filled)).toBeUndefined();
    expect(resolveBuiltInTurnModel(null)).toBeUndefined();
    expect(resolveBuiltInTurnModel(undefined)).toBeUndefined();
  });

  it("never leaks an external-engine model into chat.send", () => {
    expect(resolveBuiltInTurnModel({ ...filled, selectedEngineId: "codex", selectedModelId: "gpt-5.4" })).toBeUndefined();
  });

  it("ignores a selected id that the built-in engine does not offer", () => {
    expect(resolveBuiltInTurnModel({ ...filled, selectedModelId: "xai/grok-4" })).toBeUndefined();
  });
});
