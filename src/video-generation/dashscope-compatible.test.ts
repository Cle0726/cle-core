// DashScope-compatible video helper tests cover pure request/response builders.
import { describe, expect, it } from "vitest";
import {
  buildDashscopeVideoGenerationInput,
  buildDashscopeVideoGenerationParameters,
  DEFAULT_VIDEO_RESOLUTION_TO_SIZE,
  extractDashscopeVideoUrls,
  resolveVideoGenerationReferenceUrls,
} from "./dashscope-compatible.js";

describe("buildDashscopeVideoGenerationInput", () => {
  it("sends only the prompt for text-to-video", () => {
    expect(
      buildDashscopeVideoGenerationInput({
        providerLabel: "Qwen",
        req: { prompt: "a cat" } as never,
      }),
    ).toEqual({ prompt: "a cat" });
  });

  it("uses img_url for a single reference image", () => {
    const input = buildDashscopeVideoGenerationInput({
      providerLabel: "Qwen",
      req: { prompt: "p", inputImages: [{ url: " https://x/a.png " }] } as never,
    });
    expect(input).toEqual({ prompt: "p", img_url: "https://x/a.png" });
  });

  it("uses reference_urls for videos or multiple references", () => {
    const input = buildDashscopeVideoGenerationInput({
      providerLabel: "Qwen",
      req: {
        prompt: "p",
        inputImages: [{ url: "https://x/a.png" }],
        inputVideos: [{ url: "https://x/b.mp4" }],
      } as never,
    });
    expect(input).toEqual({ prompt: "p", reference_urls: ["https://x/a.png", "https://x/b.mp4"] });
  });

  it("rejects buffer-only references with the provider label", () => {
    expect(() =>
      buildDashscopeVideoGenerationInput({
        providerLabel: "Alibaba",
        req: { prompt: "p", inputImages: [{ buffer: Buffer.from("x") }] } as never,
      }),
    ).toThrow("Alibaba video generation currently requires remote http(s) URLs");
  });
});

describe("resolveVideoGenerationReferenceUrls", () => {
  it("returns trimmed non-empty urls, images first", () => {
    expect(
      resolveVideoGenerationReferenceUrls(
        [{ url: " https://x/a.png" }, { url: "  " }, {}] as never,
        [{ url: "https://x/b.mp4 " }] as never,
      ),
    ).toEqual(["https://x/a.png", "https://x/b.mp4"]);
    expect(resolveVideoGenerationReferenceUrls(undefined, undefined)).toEqual([]);
  });
});

describe("buildDashscopeVideoGenerationParameters", () => {
  it("returns undefined when no parameters apply", () => {
    expect(buildDashscopeVideoGenerationParameters({ prompt: "p" } as never)).toBeUndefined();
  });

  it("maps resolution to size and prefers an explicit size", () => {
    expect(
      buildDashscopeVideoGenerationParameters({ prompt: "p", resolution: "720P" } as never),
    ).toEqual({ size: DEFAULT_VIDEO_RESOLUTION_TO_SIZE["720P"] });
    expect(
      buildDashscopeVideoGenerationParameters({
        prompt: "p",
        size: " 640*360 ",
        resolution: "720P",
      } as never),
    ).toEqual({ size: "640*360" });
  });

  it("supports a custom resolution map", () => {
    expect(
      buildDashscopeVideoGenerationParameters({ prompt: "p", resolution: "480P" } as never, {
        "480P": "1*1",
      }),
    ).toEqual({ size: "1*1" });
  });

  it("maps aspect ratio, duration, audio and watermark", () => {
    expect(
      buildDashscopeVideoGenerationParameters({
        prompt: "p",
        aspectRatio: " 16:9 ",
        durationSeconds: 4.6,
        audio: false,
        watermark: true,
      } as never),
    ).toEqual({ aspect_ratio: "16:9", duration: 5, enable_audio: false, watermark: true });
  });

  it("clamps duration to at least one second and skips non-finite values", () => {
    expect(
      buildDashscopeVideoGenerationParameters({ prompt: "p", durationSeconds: 0 } as never),
    ).toEqual({ duration: 1 });
    expect(
      buildDashscopeVideoGenerationParameters({
        prompt: "p",
        durationSeconds: Number.NaN,
      } as never),
    ).toBeUndefined();
  });
});

describe("extractDashscopeVideoUrls", () => {
  it("collects results and the top-level url without duplicates", () => {
    expect(
      extractDashscopeVideoUrls({
        output: {
          results: [{ video_url: "https://x/1.mp4" }, { video_url: "https://x/2.mp4" }, {}],
          video_url: "https://x/1.mp4",
        },
      }),
    ).toEqual(["https://x/1.mp4", "https://x/2.mp4"]);
  });

  it("returns an empty list for empty payloads and blank urls", () => {
    expect(extractDashscopeVideoUrls({})).toEqual([]);
    expect(extractDashscopeVideoUrls({ output: { video_url: "  " } })).toEqual([]);
  });
});
