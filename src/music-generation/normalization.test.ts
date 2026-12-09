// Tests music generation override normalization against provider capabilities.
import { describe, expect, it } from "vitest";
import { resolveMusicGenerationOverrides } from "./normalization.js";
import type { MusicGenerationProvider } from "./types.js";

function createProvider(
  capabilities: MusicGenerationProvider["capabilities"],
): MusicGenerationProvider {
  return {
    id: "music-plugin",
    capabilities,
    async generateMusic() {
      throw new Error("not used");
    },
  };
}

describe("resolveMusicGenerationOverrides", () => {
  it("passes overrides through when the active mode has no capabilities", () => {
    const provider = createProvider({});
    const result = resolveMusicGenerationOverrides({
      provider,
      model: "m1",
      lyrics: "la la",
      instrumental: true,
      durationSeconds: 30,
      format: "mp3",
    });
    expect(result).toEqual({
      lyrics: "la la",
      instrumental: true,
      durationSeconds: 30,
      format: "mp3",
      ignoredOverrides: [],
    });
  });

  it("drops unsupported lyrics, instrumental, duration and format", () => {
    const provider = createProvider({ generate: {} });
    const result = resolveMusicGenerationOverrides({
      provider,
      model: "m1",
      lyrics: "words",
      instrumental: false,
      durationSeconds: 20,
      format: "wav",
    });
    expect(result.lyrics).toBeUndefined();
    expect(result.instrumental).toBeUndefined();
    expect(result.durationSeconds).toBeUndefined();
    expect(result.format).toBeUndefined();
    expect(result.normalization).toBeUndefined();
    expect(result.ignoredOverrides.map((entry) => entry.key)).toEqual([
      "lyrics",
      "instrumental",
      "durationSeconds",
      "format",
    ]);
  });

  it("ignores whitespace-only lyrics without recording an override", () => {
    const provider = createProvider({ generate: {} });
    const result = resolveMusicGenerationOverrides({
      provider,
      model: "m1",
      lyrics: "   ",
    });
    expect(result.ignoredOverrides).toEqual([]);
    expect(result.lyrics).toBe("   ");
  });

  it("lets per-model support override provider defaults", () => {
    const provider = createProvider({
      generate: {
        supportsLyrics: true,
        supportsLyricsByModel: { "no-lyrics": false },
        supportsInstrumental: false,
        supportsInstrumentalByModel: { "inst-ok": true },
      },
    });
    const denied = resolveMusicGenerationOverrides({
      provider,
      model: "no-lyrics",
      lyrics: "x",
      instrumental: true,
    });
    expect(denied.lyrics).toBeUndefined();
    expect(denied.instrumental).toBeUndefined();

    const allowed = resolveMusicGenerationOverrides({
      provider,
      model: "inst-ok",
      lyrics: "x",
      instrumental: true,
    });
    expect(allowed.lyrics).toBe("x");
    expect(allowed.instrumental).toBe(true);
    expect(allowed.ignoredOverrides).toEqual([]);
  });

  it("clamps duration to the provider max and records normalization", () => {
    const provider = createProvider({
      generate: { supportsDuration: true, maxDurationSeconds: 30 },
    });
    const result = resolveMusicGenerationOverrides({
      provider,
      model: "m1",
      durationSeconds: 120,
    });
    expect(result.durationSeconds).toBe(30);
    expect(result.normalization).toEqual({
      durationSeconds: { requested: 120, applied: 30 },
    });
  });

  it("does not record normalization when duration is already valid", () => {
    const provider = createProvider({
      generate: { supportsDuration: true, maxDurationSeconds: 30 },
    });
    const result = resolveMusicGenerationOverrides({
      provider,
      model: "m1",
      durationSeconds: 10,
    });
    expect(result.durationSeconds).toBe(10);
    expect(result.normalization).toBeUndefined();
  });

  it("validates format against per-model and provider format lists", () => {
    const provider = createProvider({
      generate: {
        supportsFormat: true,
        supportedFormats: ["mp3"],
        supportedFormatsByModel: { "wav-model": ["wav"] },
      },
    });
    expect(resolveMusicGenerationOverrides({ provider, model: "m1", format: "mp3" }).format).toBe(
      "mp3",
    );
    const rejected = resolveMusicGenerationOverrides({ provider, model: "m1", format: "wav" });
    expect(rejected.format).toBeUndefined();
    expect(rejected.ignoredOverrides).toEqual([{ key: "format", value: "wav" }]);
    expect(
      resolveMusicGenerationOverrides({ provider, model: "wav-model", format: "wav" }).format,
    ).toBe("wav");
  });

  it("accepts any format when supportsFormat is set and no list is declared", () => {
    const provider = createProvider({ generate: { supportsFormat: true } });
    const result = resolveMusicGenerationOverrides({ provider, model: "m1", format: "wav" });
    expect(result.format).toBe("wav");
    expect(result.ignoredOverrides).toEqual([]);
  });
});
