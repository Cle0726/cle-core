// Audio tag tests cover the [[audio_as_voice]] directive.
import { describe, expect, it } from "vitest";
import { parseAudioTag } from "./audio-tags.js";

describe("parseAudioTag", () => {
  it("detects and strips the voice tag", () => {
    const result = parseAudioTag("hello [[audio_as_voice]]");
    expect(result.hadTag).toBe(true);
    expect(result.audioAsVoice).toBe(true);
    expect(result.text).not.toContain("audio_as_voice");
  });

  it("defaults to file mode without a tag", () => {
    const result = parseAudioTag("plain text");
    expect(result).toEqual({ text: "plain text", audioAsVoice: false, hadTag: false });
  });

  it("handles undefined text", () => {
    const result = parseAudioTag(undefined);
    expect(result.hadTag).toBe(false);
    expect(result.audioAsVoice).toBe(false);
  });
});
