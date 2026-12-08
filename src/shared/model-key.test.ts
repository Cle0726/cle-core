import { describe, expect, it } from "vitest";
import { modelKey } from "./model-key.js";

describe("modelKey", () => {
  it("joins provider and model", () => {
    expect(modelKey("openai", "gpt-5")).toBe("openai/gpt-5");
  });

  it("trims inputs", () => {
    expect(modelKey(" openai ", " gpt-5 ")).toBe("openai/gpt-5");
  });

  it("returns the other part when one side is empty", () => {
    expect(modelKey("", "gpt-5")).toBe("gpt-5");
    expect(modelKey("openai", "")).toBe("openai");
  });

  it("does not double-prefix a model that already carries the provider", () => {
    expect(modelKey("openai", "openai/gpt-5")).toBe("openai/gpt-5");
    expect(modelKey("OpenAI", "openai/gpt-5")).toBe("openai/gpt-5");
  });
});
