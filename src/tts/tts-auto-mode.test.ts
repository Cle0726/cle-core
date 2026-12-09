// TTS auto mode tests cover normalization of supported auto modes.
import { describe, expect, it } from "vitest";
import { normalizeTtsAutoMode, TTS_AUTO_MODES } from "./tts-auto-mode.js";

describe("normalizeTtsAutoMode", () => {
  it("accepts every supported mode", () => {
    for (const mode of TTS_AUTO_MODES) {
      expect(normalizeTtsAutoMode(mode)).toBe(mode);
    }
  });

  it("normalizes case and surrounding whitespace", () => {
    expect(normalizeTtsAutoMode(" ALWAYS ")).toBe("always");
    expect(normalizeTtsAutoMode("Tagged")).toBe("tagged");
  });

  it("rejects unknown and non-string values", () => {
    expect(normalizeTtsAutoMode("sometimes")).toBeUndefined();
    expect(normalizeTtsAutoMode("")).toBeUndefined();
    expect(normalizeTtsAutoMode(undefined)).toBeUndefined();
    expect(normalizeTtsAutoMode(true)).toBeUndefined();
    expect(normalizeTtsAutoMode(1)).toBeUndefined();
  });
});
