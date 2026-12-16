// Video generation normalization tests cover override resolution against capabilities.
import { describe, expect, it } from "vitest";
import { resolveVideoGenerationOverrides } from "./normalization.js";
import type { VideoGenerationProvider } from "./types.js";

function createProvider(
  generate: NonNullable<VideoGenerationProvider["capabilities"]["generate"]>,
): VideoGenerationProvider {
  return {
    id: "video-plugin",
    capabilities: { generate },
    async generateVideo() {
      throw new Error("not used");
    },
  };
}

describe("resolveVideoGenerationOverrides", () => {
  it("passes overrides through when the provider declares no capabilities", () => {
    const result = resolveVideoGenerationOverrides({
      provider: createProvider({}),
      model: "m",
      audio: true,
      watermark: false,
    });
    expect(result.ignoredOverrides).toEqual(
      expect.arrayContaining([
        { key: "audio", value: true },
        { key: "watermark", value: false },
      ]),
    );
    expect(result.normalization).toBeUndefined();
  });

  it("drops unsupported audio and watermark flags and reports them", () => {
    const result = resolveVideoGenerationOverrides({
      provider: createProvider({ supportsAudio: false, supportsWatermark: false }),
      model: "m",
      audio: true,
      watermark: true,
    });
    expect(result.audio).toBeUndefined();
    expect(result.watermark).toBeUndefined();
    expect(result.ignoredOverrides).toEqual([
      { key: "audio", value: true },
      { key: "watermark", value: true },
    ]);
  });

  it("keeps supported audio and watermark flags", () => {
    const result = resolveVideoGenerationOverrides({
      provider: createProvider({ supportsAudio: true, supportsWatermark: true }),
      model: "m",
      audio: false,
      watermark: true,
    });
    expect(result.audio).toBe(false);
    expect(result.watermark).toBe(true);
    expect(result.ignoredOverrides).toEqual([]);
  });

  it("snaps resolution to the closest supported value and records it", () => {
    const result = resolveVideoGenerationOverrides({
      provider: createProvider({ supportsResolution: true, resolutions: ["480P", "720P"] }),
      model: "m",
      resolution: "1080P",
    });
    expect(result.resolution).toBe("720P");
    expect(result.normalization?.resolution).toEqual({ requested: "1080P", applied: "720P" });
  });

  it("ignores resolution when unsupported", () => {
    const result = resolveVideoGenerationOverrides({
      provider: createProvider({ supportsResolution: false }),
      model: "m",
      resolution: "720P",
    });
    expect(result.resolution).toBeUndefined();
    expect(result.ignoredOverrides).toEqual([{ key: "resolution", value: "720P" }]);
  });

  it("ignores size and aspect ratio when neither is supported", () => {
    const result = resolveVideoGenerationOverrides({
      provider: createProvider({}),
      model: "m",
      size: "1280x720",
      aspectRatio: "16:9",
    });
    expect(result.size).toBeUndefined();
    expect(result.aspectRatio).toBeUndefined();
    expect(result.ignoredOverrides).toEqual(
      expect.arrayContaining([
        { key: "size", value: "1280x720" },
        { key: "aspectRatio", value: "16:9" },
      ]),
    );
  });

  it("translates size to an aspect ratio when only aspect ratio is supported", () => {
    const result = resolveVideoGenerationOverrides({
      provider: createProvider({ supportsAspectRatio: true, aspectRatios: ["16:9", "9:16"] }),
      model: "m",
      size: "1280x720",
    });
    expect(result.size).toBeUndefined();
    expect(result.aspectRatio).toBe("16:9");
    expect(result.normalization?.aspectRatio).toEqual({ applied: "16:9", derivedFrom: "size" });
    expect(result.ignoredOverrides).toEqual([]);
  });

  it("snaps aspect ratio to the closest supported value", () => {
    const result = resolveVideoGenerationOverrides({
      provider: createProvider({ supportsAspectRatio: true, aspectRatios: ["16:9", "9:16"] }),
      model: "m",
      aspectRatio: "4:3",
    });
    expect(result.aspectRatio).toBe("16:9");
    expect(result.normalization?.aspectRatio).toEqual({ requested: "4:3", applied: "16:9" });
  });

  it("reports duration snapping with supported values", () => {
    const result = resolveVideoGenerationOverrides({
      provider: createProvider({ supportedDurationSeconds: [4, 8] }),
      model: "m",
      durationSeconds: 5,
    });
    expect(result.durationSeconds).toBe(4);
    expect(result.supportedDurationSeconds).toEqual([4, 8]);
    expect(result.normalization?.durationSeconds).toEqual({
      requested: 5,
      applied: 4,
      supportedValues: [4, 8],
    });
  });

  it("omits normalization when nothing changed", () => {
    const result = resolveVideoGenerationOverrides({
      provider: createProvider({ supportedDurationSeconds: [4, 8] }),
      model: "m",
      durationSeconds: 8,
    });
    expect(result.durationSeconds).toBe(8);
    expect(result.normalization).toBeUndefined();
  });
});
