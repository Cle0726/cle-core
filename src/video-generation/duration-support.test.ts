// Video generation duration tests cover supported-duration resolution and snapping.
import { describe, expect, it } from "vitest";
import {
  normalizeVideoGenerationDuration,
  resolveVideoGenerationSupportedDurations,
} from "./duration-support.js";
import type { VideoGenerationProvider } from "./types.js";

function createProvider(
  capabilities: VideoGenerationProvider["capabilities"],
): VideoGenerationProvider {
  return {
    id: "video-plugin",
    capabilities,
    async generateVideo() {
      throw new Error("not used");
    },
  };
}

describe("video-generation duration support", () => {
  it("returns undefined without a provider or declared durations", () => {
    expect(resolveVideoGenerationSupportedDurations({})).toBeUndefined();
    expect(
      resolveVideoGenerationSupportedDurations({ provider: createProvider({ generate: {} }) }),
    ).toBeUndefined();
    expect(
      resolveVideoGenerationSupportedDurations({
        provider: createProvider({ generate: { supportedDurationSeconds: [] } }),
      }),
    ).toBeUndefined();
  });

  it("dedupes, rounds, filters and sorts declared durations", () => {
    const provider = createProvider({
      generate: { supportedDurationSeconds: [10, 5, 5, 0, -3, Number.NaN, 7.4] },
    });
    expect(resolveVideoGenerationSupportedDurations({ provider })).toEqual([5, 7, 10]);
  });

  it("returns undefined when every declared duration is invalid", () => {
    const provider = createProvider({ generate: { supportedDurationSeconds: [0, -1, 0.2] } });
    expect(resolveVideoGenerationSupportedDurations({ provider })).toBeUndefined();
  });

  it("prefers model-specific durations over provider-wide ones", () => {
    const provider = createProvider({
      generate: {
        supportedDurationSeconds: [5, 10],
        supportedDurationSecondsByModel: { "fast-model": [4, 8] },
      },
    });
    expect(resolveVideoGenerationSupportedDurations({ provider, model: "fast-model" })).toEqual([
      4, 8,
    ]);
    expect(resolveVideoGenerationSupportedDurations({ provider, model: "other" })).toEqual([5, 10]);
  });

  it("uses the mode implied by the input media", () => {
    const provider = createProvider({
      generate: { supportedDurationSeconds: [5] },
      imageToVideo: { enabled: true, supportedDurationSeconds: [6] },
    });
    expect(resolveVideoGenerationSupportedDurations({ provider })).toEqual([5]);
    expect(resolveVideoGenerationSupportedDurations({ provider, inputImageCount: 1 })).toEqual([6]);
  });

  it("ignores non-finite requested durations", () => {
    expect(normalizeVideoGenerationDuration({})).toBeUndefined();
    expect(normalizeVideoGenerationDuration({ durationSeconds: Number.NaN })).toBeUndefined();
    expect(
      normalizeVideoGenerationDuration({ durationSeconds: Number.POSITIVE_INFINITY }),
    ).toBeUndefined();
  });

  it("rounds and clamps to one second when no options are declared", () => {
    expect(normalizeVideoGenerationDuration({ durationSeconds: 4.6 })).toBe(5);
    expect(normalizeVideoGenerationDuration({ durationSeconds: 0.2 })).toBe(1);
    expect(normalizeVideoGenerationDuration({ durationSeconds: -5 })).toBe(1);
  });

  it("snaps to the nearest supported duration and prefers the longer on ties", () => {
    const provider = createProvider({ generate: { supportedDurationSeconds: [4, 8, 12] } });
    expect(normalizeVideoGenerationDuration({ provider, durationSeconds: 5 })).toBe(4);
    expect(normalizeVideoGenerationDuration({ provider, durationSeconds: 7 })).toBe(8);
    expect(normalizeVideoGenerationDuration({ provider, durationSeconds: 6 })).toBe(8);
    expect(normalizeVideoGenerationDuration({ provider, durationSeconds: 100 })).toBe(12);
    expect(normalizeVideoGenerationDuration({ provider, durationSeconds: 1 })).toBe(4);
  });
});
