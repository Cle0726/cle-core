import { describe, expect, it } from "vitest";
import { parseImageGenerationModelRef } from "./model-ref.js";

describe("parseImageGenerationModelRef", () => {
  it("splits provider/model on the first slash", () => {
    expect(parseImageGenerationModelRef("openai/gpt-image-1")).toEqual({
      provider: "openai",
      model: "gpt-image-1",
    });
    expect(parseImageGenerationModelRef("fal/family/pro")).toEqual({
      provider: "fal",
      model: "family/pro",
    });
  });

  it("trims surrounding whitespace", () => {
    expect(parseImageGenerationModelRef("  openai / gpt-image-1  ")).toEqual({
      provider: "openai",
      model: "gpt-image-1",
    });
  });

  it("returns null for undefined input", () => {
    expect(parseImageGenerationModelRef(undefined)).toBeNull();
  });

  it("returns null for refs without both provider and model", () => {
    expect(parseImageGenerationModelRef("")).toBeNull();
    expect(parseImageGenerationModelRef("gpt-image-1")).toBeNull();
    expect(parseImageGenerationModelRef("/gpt-image-1")).toBeNull();
    expect(parseImageGenerationModelRef("openai/")).toBeNull();
    expect(parseImageGenerationModelRef("openai/   ")).toBeNull();
  });
});
