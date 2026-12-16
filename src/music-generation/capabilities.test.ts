// Tests music generation capability matching and normalization.
import { describe, expect, it } from "vitest";
import {
  listSupportedMusicGenerationModes,
  resolveMusicGenerationMode,
  resolveMusicGenerationModeCapabilities,
} from "./capabilities.js";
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

describe("music-generation capabilities", () => {
  it("requires explicit edit capabilities before advertising edit mode", () => {
    const provider = createProvider({
      maxInputImages: 2,
    });

    expect(listSupportedMusicGenerationModes(provider)).toEqual(["generate"]);
  });

  it("prefers explicit edit capabilities for reference-image requests", () => {
    const provider = createProvider({
      supportsDuration: true,
      edit: {
        enabled: true,
        maxInputImages: 1,
        supportsDuration: false,
        supportsLyrics: true,
      },
    });

    expect(
      resolveMusicGenerationModeCapabilities({
        provider,
        inputImageCount: 1,
      }),
    ).toEqual({
      mode: "edit",
      capabilities: {
        enabled: true,
        maxInputImages: 1,
        supportsDuration: false,
        supportsLyrics: true,
      },
    });
  });

  it("detects generate vs edit mode from reference images", () => {
    expect(resolveMusicGenerationMode({ inputImageCount: 0 })).toBe("generate");
    expect(resolveMusicGenerationMode({ inputImageCount: 1 })).toBe("edit");
  });

  it("does not infer edit capabilities from aggregate fields", () => {
    const provider = createProvider({
      maxInputImages: 1,
    });

    expect(
      resolveMusicGenerationModeCapabilities({
        provider,
        inputImageCount: 1,
      }),
    ).toEqual({
      mode: "edit",
      capabilities: undefined,
    });
  });

  it("lists edit mode after generate when edit is enabled", () => {
    const provider = createProvider({ edit: { enabled: true } });
    expect(listSupportedMusicGenerationModes(provider)).toEqual(["generate", "edit"]);
  });

  it("does not advertise edit mode when edit is explicitly disabled", () => {
    const provider = createProvider({ edit: { enabled: false } });
    expect(listSupportedMusicGenerationModes(provider)).toEqual(["generate"]);
  });

  it("returns the generate block for prompt-only requests", () => {
    const provider = createProvider({ generate: { maxTracks: 2 }, edit: { enabled: true } });
    expect(resolveMusicGenerationModeCapabilities({ provider })).toEqual({
      mode: "generate",
      capabilities: { maxTracks: 2 },
    });
  });

  it("returns undefined capabilities when no provider is given", () => {
    expect(resolveMusicGenerationModeCapabilities({ inputImageCount: 1 })).toEqual({
      mode: "edit",
      capabilities: undefined,
    });
    expect(resolveMusicGenerationMode({})).toBe("generate");
  });
});
