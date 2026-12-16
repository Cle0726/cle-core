// Tests transcripts config normalization defaults and bounds.
import { describe, expect, it } from "vitest";
import { resolveTranscriptsConfig } from "./config.js";

describe("resolveTranscriptsConfig", () => {
  it("returns defaults for non-object input", () => {
    for (const raw of [undefined, null, "x", 5]) {
      expect(resolveTranscriptsConfig(raw)).toEqual({
        enabled: false,
        maxUtterances: 2000,
        autoStart: [],
      });
    }
  });

  it("only enables when enabled is strictly true", () => {
    expect(resolveTranscriptsConfig({ enabled: true }).enabled).toBe(true);
    expect(resolveTranscriptsConfig({ enabled: "true" }).enabled).toBe(false);
  });

  it("clamps and floors maxUtterances", () => {
    expect(resolveTranscriptsConfig({ maxUtterances: 0 }).maxUtterances).toBe(1);
    expect(resolveTranscriptsConfig({ maxUtterances: -5 }).maxUtterances).toBe(1);
    expect(resolveTranscriptsConfig({ maxUtterances: 99_999 }).maxUtterances).toBe(10_000);
    expect(resolveTranscriptsConfig({ maxUtterances: 12.9 }).maxUtterances).toBe(12);
    expect(resolveTranscriptsConfig({ maxUtterances: Number.NaN }).maxUtterances).toBe(2000);
    expect(resolveTranscriptsConfig({ maxUtterances: "50" }).maxUtterances).toBe(2000);
  });

  it("ignores non-array autoStart", () => {
    expect(resolveTranscriptsConfig({ autoStart: {} }).autoStart).toEqual([]);
  });

  it("drops entries without providerId and trims fields", () => {
    const { autoStart } = resolveTranscriptsConfig({
      autoStart: [
        null,
        "bad",
        { title: "no provider" },
        { providerId: "   " },
        {
          providerId: " zoom ",
          sessionId: " s1 ",
          title: " T ",
          meetingUrl: " https://x.test/m ",
          channelId: "",
        },
      ],
    });
    expect(autoStart).toHaveLength(1);
    expect(autoStart[0]?.providerId).toBe("zoom");
    expect(autoStart[0]?.sessionId).toBe("s1");
    expect(autoStart[0]?.title).toBe("T");
    expect(autoStart[0]?.meetingUrl).toBe("https://x.test/m");
    expect(autoStart[0]?.channelId).toBeUndefined();
  });
});
