// Covers the model-option click wiring added in K6-11c: selecting a model now runs
// the ported `modelSelectionPatch` engine (model-family-folding.ts) so the
// workbuddy streaming override from the injection's click handler
// (`laolao-model-picker.js` around the model-option click) takes effect even
// though the TS picker has no family/grouping UI yet (so `family` is always
// "" and the family-routing branch of `modelSelectionPatch` stays inert).
import { describe, expect, it } from "vitest";
import type { ModelCatalogEntry } from "../../../api/types.ts";
import { applyChatModelOptionSelection } from "./chat-model-controls.ts";

function catalogEntry(overrides: Partial<ModelCatalogEntry> & { id: string }): ModelCatalogEntry {
  return {
    provider: "mm",
    name: overrides.id,
    ...overrides,
  };
}

describe("applyChatModelOptionSelection", () => {
  it("leaves an ordinary model selection and thinking value untouched", () => {
    const catalog = [catalogEntry({ id: "claude-sonnet", reasoning: true })];
    expect(
      applyChatModelOptionSelection({
        catalog,
        thinkingValue: "medium",
        value: "mm/claude-sonnet",
      }),
    ).toEqual({ model: "mm/claude-sonnet", thinkingValue: "medium" });
  });

  it("forces the workbuddy streaming thinking override when selecting a reasoning workbuddy model", () => {
    const catalog = [catalogEntry({ id: "workbuddy/deepseek-v4.1", reasoning: true })];
    expect(
      applyChatModelOptionSelection({
        catalog,
        thinkingValue: "",
        value: "mm/workbuddy/deepseek-v4.1",
      }),
    ).toEqual({ model: "mm/workbuddy/deepseek-v4.1", thinkingValue: "high" });
  });

  it("does not force the override for a non-reasoning workbuddy model", () => {
    const catalog = [catalogEntry({ id: "workbuddy/deepseek-v4.1", reasoning: false })];
    expect(
      applyChatModelOptionSelection({
        catalog,
        thinkingValue: "low",
        value: "mm/workbuddy/deepseek-v4.1",
      }),
    ).toEqual({ model: "mm/workbuddy/deepseek-v4.1", thinkingValue: "low" });
  });

  it("does not force the override for a non-workbuddy provider even if id starts with workbuddy/", () => {
    const catalog = [
      { ...catalogEntry({ id: "workbuddy/deepseek-v4.1", reasoning: true }), provider: "openai" },
    ];
    expect(
      applyChatModelOptionSelection({
        catalog,
        thinkingValue: "",
        value: "openai/workbuddy/deepseek-v4.1",
      }),
    ).toEqual({ model: "openai/workbuddy/deepseek-v4.1", thinkingValue: "" });
  });

  it("falls back to the raw value when the catalog has no matching entry", () => {
    expect(
      applyChatModelOptionSelection({ catalog: [], thinkingValue: "off", value: "mm/unknown" }),
    ).toEqual({ model: "mm/unknown", thinkingValue: "off" });
  });
});
