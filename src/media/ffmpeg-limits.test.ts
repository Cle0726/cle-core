// FFmpeg limit tests pin the shared timeout and buffer constants.
import { describe, expect, it } from "vitest";
import {
  MEDIA_FFMPEG_MAX_AUDIO_DURATION_SECS,
  MEDIA_FFMPEG_MAX_BUFFER_BYTES,
  MEDIA_FFMPEG_TIMEOUT_MS,
  MEDIA_FFPROBE_TIMEOUT_MS,
} from "./ffmpeg-limits.js";

describe("ffmpeg limits", () => {
  it("caps child process output buffers at 10 MiB", () => {
    expect(MEDIA_FFMPEG_MAX_BUFFER_BYTES).toBe(10 * 1024 * 1024);
  });

  it("uses a short ffprobe timeout and a longer ffmpeg timeout", () => {
    expect(MEDIA_FFPROBE_TIMEOUT_MS).toBe(10_000);
    expect(MEDIA_FFMPEG_TIMEOUT_MS).toBe(45_000);
    expect(MEDIA_FFPROBE_TIMEOUT_MS).toBeLessThan(MEDIA_FFMPEG_TIMEOUT_MS);
  });

  it("limits audio duration to 20 minutes", () => {
    expect(MEDIA_FFMPEG_MAX_AUDIO_DURATION_SECS).toBe(1200);
  });
});
