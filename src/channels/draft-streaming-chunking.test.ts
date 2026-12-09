// Draft streaming chunking tests cover preview chunk threshold resolution.
import { describe, expect, it } from "vitest";
import { resolveChannelDraftStreamingChunking } from "./draft-streaming-chunking.js";

function cfgWith(channel: Record<string, unknown>) {
  return { channels: { telegram: channel } } as never;
}

describe("resolveChannelDraftStreamingChunking", () => {
  it("uses defaults when nothing is configured", () => {
    expect(
      resolveChannelDraftStreamingChunking(undefined, "telegram", null, { fallbackLimit: 4000 }),
    ).toEqual({ minChars: 200, maxChars: 800, breakPreference: "paragraph" });
  });

  it("caps maxChars at the provider text limit and keeps minChars <= maxChars", () => {
    const result = resolveChannelDraftStreamingChunking(undefined, "telegram", null, {
      fallbackLimit: 100,
    });
    expect(result.maxChars).toBe(100);
    expect(result.minChars).toBe(100);
  });

  it("reads channel-level draftChunk overrides", () => {
    const cfg = cfgWith({
      draftChunk: { minChars: 50, maxChars: 300, breakPreference: "sentence" },
    });
    expect(
      resolveChannelDraftStreamingChunking(cfg, "telegram", null, { fallbackLimit: 4000 }),
    ).toEqual({ minChars: 50, maxChars: 300, breakPreference: "sentence" });
  });

  it("prefers account-level overrides over channel-level ones", () => {
    const cfg = cfgWith({
      draftChunk: { minChars: 50, maxChars: 300, breakPreference: "sentence" },
      accounts: {
        work: { draftChunk: { minChars: 10, maxChars: 120, breakPreference: "newline" } },
      },
    });
    expect(
      resolveChannelDraftStreamingChunking(cfg, "telegram", "work", { fallbackLimit: 4000 }),
    ).toEqual({ minChars: 10, maxChars: 120, breakPreference: "newline" });
    expect(
      resolveChannelDraftStreamingChunking(cfg, "telegram", "other", { fallbackLimit: 4000 }),
    ).toEqual({ minChars: 50, maxChars: 300, breakPreference: "sentence" });
  });

  it("floors fractional values and clamps to at least 1", () => {
    const cfg = cfgWith({ draftChunk: { minChars: 5.9, maxChars: 20.7 } });
    expect(
      resolveChannelDraftStreamingChunking(cfg, "telegram", null, { fallbackLimit: 4000 }),
    ).toMatchObject({ minChars: 5, maxChars: 20 });
  });

  it("clamps minChars down to maxChars", () => {
    const cfg = cfgWith({ draftChunk: { minChars: 900, maxChars: 300 } });
    expect(
      resolveChannelDraftStreamingChunking(cfg, "telegram", null, { fallbackLimit: 4000 }),
    ).toMatchObject({ minChars: 300, maxChars: 300 });
  });

  it("falls back to paragraph for unknown break preferences", () => {
    const cfg = cfgWith({ draftChunk: { minChars: 10, maxChars: 50, breakPreference: "word" } });
    expect(
      resolveChannelDraftStreamingChunking(cfg, "telegram", null, { fallbackLimit: 4000 })
        .breakPreference,
    ).toBe("paragraph");
  });
});
