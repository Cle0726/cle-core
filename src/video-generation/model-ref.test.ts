// Video generation model-ref tests cover provider/model parsing.
import { describe, expect, it } from "vitest";
import { parseVideoGenerationModelRef } from "./model-ref.js";

describe("parseVideoGenerationModelRef", () => {
  it("returns null for missing or blank refs", () => {
    expect(parseVideoGenerationModelRef(undefined)).toBeNull();
    expect(parseVideoGenerationModelRef("")).toBeNull();
    expect(parseVideoGenerationModelRef("   ")).toBeNull();
  });

  it("returns null when the provider or model segment is missing", () => {
    expect(parseVideoGenerationModelRef("openai")).toBeNull();
    expect(parseVideoGenerationModelRef("openai/")).toBeNull();
    expect(parseVideoGenerationModelRef("/sora-2")).toBeNull();
  });

  it("parses provider/model refs", () => {
    expect(parseVideoGenerationModelRef("openai/sora-2")).toEqual({
      provider: "openai",
      model: "sora-2",
    });
  });

  it("keeps additional slashes in the model segment", () => {
    expect(parseVideoGenerationModelRef("fal/fal-ai/kling-video")).toEqual({
      provider: "fal",
      model: "fal-ai/kling-video",
    });
  });
});
