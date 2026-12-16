// Tests music generation model ref parsing.
import { describe, expect, it } from "vitest";
import { parseMusicGenerationModelRef } from "./model-ref.js";

describe("parseMusicGenerationModelRef", () => {
  it("parses provider/model refs", () => {
    expect(parseMusicGenerationModelRef("acme/song-1")).toEqual({
      provider: "acme",
      model: "song-1",
    });
  });

  it("returns null for undefined input", () => {
    expect(parseMusicGenerationModelRef(undefined)).toBeNull();
  });

  it("returns null for refs missing a provider or model segment", () => {
    expect(parseMusicGenerationModelRef("")).toBeNull();
    expect(parseMusicGenerationModelRef("acme")).toBeNull();
    expect(parseMusicGenerationModelRef("acme/")).toBeNull();
    expect(parseMusicGenerationModelRef("/song-1")).toBeNull();
  });
});
