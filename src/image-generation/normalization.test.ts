import { describe, expect, it } from "vitest";
import { resolveImageGenerationOverrides } from "./normalization.js";
import type { ImageGenerationProvider } from "./types.js";

type Caps = ImageGenerationProvider["capabilities"];

function createProvider(caps: Partial<Caps> = {}): ImageGenerationProvider {
  return {
    id: "test",
    capabilities: {
      generate: {},
      edit: { enabled: true },
      ...caps,
    },
    async generateImage() {
      throw new Error("not used");
    },
  };
}

describe("resolveImageGenerationOverrides", () => {
  it("passes supported values through without normalization metadata", () => {
    const provider = createProvider({
      generate: { supportsSize: true, supportsAspectRatio: true, supportsResolution: true },
      geometry: {
        sizes: ["1024x1024"],
        aspectRatios: ["1:1"],
        resolutions: ["1K"],
      },
    });
    const result = resolveImageGenerationOverrides({
      provider,
      size: "1024x1024",
      aspectRatio: "1:1",
      resolution: "1K",
    });
    expect(result.size).toBe("1024x1024");
    expect(result.aspectRatio).toBe("1:1");
    expect(result.resolution).toBe("1K");
    expect(result.ignoredOverrides).toEqual([]);
    expect(result.normalization).toBeUndefined();
  });

  it("snaps an unsupported size to the closest supported size", () => {
    const provider = createProvider({
      generate: { supportsSize: true },
      geometry: { sizes: ["1024x1024", "1536x1024"] },
    });
    const result = resolveImageGenerationOverrides({ provider, size: "1500x1000" });
    expect(result.size).toBe("1536x1024");
    expect(result.normalization?.size).toEqual({
      requested: "1500x1000",
      applied: "1536x1024",
    });
  });

  it("prefers per-model geometry over provider-wide geometry", () => {
    const provider = createProvider({
      generate: { supportsSize: true },
      geometry: {
        sizes: ["1024x1024"],
        sizesByModel: { big: ["2048x2048"] },
      },
    });
    expect(
      resolveImageGenerationOverrides({ provider, model: "big", size: "1024x1024" }).size,
    ).toBe("2048x2048");
    expect(
      resolveImageGenerationOverrides({ provider, model: "other", size: "1024x1024" }).size,
    ).toBe("1024x1024");
  });

  it("translates size into aspect ratio when only aspect ratio is supported", () => {
    const provider = createProvider({
      generate: { supportsAspectRatio: true },
      geometry: { aspectRatios: ["1:1", "16:9"] },
    });
    const result = resolveImageGenerationOverrides({ provider, size: "1920x1080" });
    expect(result.size).toBeUndefined();
    expect(result.aspectRatio).toBe("16:9");
    expect(result.ignoredOverrides).toEqual([]);
    expect(result.normalization?.aspectRatio).toEqual({
      applied: "16:9",
      derivedFrom: "size",
    });
  });

  it("ignores size when neither size nor aspect ratio can be honored", () => {
    const provider = createProvider();
    const result = resolveImageGenerationOverrides({ provider, size: "1024x1024" });
    expect(result.size).toBeUndefined();
    expect(result.ignoredOverrides).toEqual([{ key: "size", value: "1024x1024" }]);
    expect(result.normalization).toBeUndefined();
  });

  it("derives a supported size from aspect ratio for size-only providers", () => {
    const provider = createProvider({
      generate: { supportsSize: true },
      geometry: { sizes: ["1024x1024", "1536x1024"] },
    });
    const result = resolveImageGenerationOverrides({ provider, aspectRatio: "3:2" });
    expect(result.size).toBe("1536x1024");
    expect(result.aspectRatio).toBeUndefined();
    expect(result.normalization?.size).toEqual({
      applied: "1536x1024",
      derivedFrom: "aspectRatio",
    });
  });

  it("ignores aspect ratio when the provider supports neither shape knob", () => {
    const result = resolveImageGenerationOverrides({
      provider: createProvider(),
      aspectRatio: "16:9",
    });
    expect(result.aspectRatio).toBeUndefined();
    expect(result.ignoredOverrides).toEqual([{ key: "aspectRatio", value: "16:9" }]);
  });

  it("snaps an unsupported aspect ratio to the closest supported one", () => {
    const provider = createProvider({
      generate: { supportsAspectRatio: true },
      geometry: { aspectRatios: ["1:1", "16:9"] },
    });
    const result = resolveImageGenerationOverrides({ provider, aspectRatio: "2:1" });
    expect(result.aspectRatio).toBe("16:9");
    expect(result.normalization?.aspectRatio).toEqual({
      requested: "2:1",
      applied: "16:9",
    });
  });

  it("snaps resolution to the closest supported value", () => {
    const provider = createProvider({
      generate: { supportsResolution: true },
      geometry: { resolutions: ["1K", "2K"] },
    });
    const result = resolveImageGenerationOverrides({ provider, resolution: "4K" });
    expect(result.resolution).toBe("2K");
    expect(result.normalization?.resolution).toEqual({
      requested: "4K",
      applied: "2K",
    });
  });

  it("ignores resolution when unsupported", () => {
    const result = resolveImageGenerationOverrides({
      provider: createProvider(),
      resolution: "2K",
    });
    expect(result.resolution).toBeUndefined();
    expect(result.ignoredOverrides).toEqual([{ key: "resolution", value: "2K" }]);
  });

  it("uses edit capabilities when input images are present", () => {
    const provider = createProvider({
      generate: { supportsSize: true },
      edit: { enabled: true },
      geometry: { sizes: ["1024x1024"] },
    });
    const inputImages = [{ buffer: Buffer.from("x"), mimeType: "image/png" }];
    const generated = resolveImageGenerationOverrides({ provider, size: "1024x1024" });
    const edited = resolveImageGenerationOverrides({
      provider,
      size: "1024x1024",
      inputImages,
    });
    expect(generated.size).toBe("1024x1024");
    expect(edited.size).toBeUndefined();
    expect(edited.ignoredOverrides).toEqual([{ key: "size", value: "1024x1024" }]);
  });

  it("drops quality, output format and background the provider does not list", () => {
    const provider = createProvider({
      output: { qualities: ["high"], formats: ["png"], backgrounds: ["opaque"] },
    });
    const kept = resolveImageGenerationOverrides({
      provider,
      quality: "high",
      outputFormat: "png",
      background: "opaque",
    });
    expect(kept.quality).toBe("high");
    expect(kept.outputFormat).toBe("png");
    expect(kept.background).toBe("opaque");
    expect(kept.ignoredOverrides).toEqual([]);

    const dropped = resolveImageGenerationOverrides({
      provider: createProvider(),
      quality: "high",
      outputFormat: "jpeg",
      background: "transparent",
    });
    expect(dropped.quality).toBeUndefined();
    expect(dropped.outputFormat).toBeUndefined();
    expect(dropped.background).toBeUndefined();
    expect(dropped.ignoredOverrides).toEqual([
      { key: "quality", value: "high" },
      { key: "outputFormat", value: "jpeg" },
      { key: "background", value: "transparent" },
    ]);
  });
});
