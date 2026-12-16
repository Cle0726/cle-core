// Tests music generation provider asset extraction and download helpers.
import { describe, expect, it } from "vitest";
import {
  downloadGeneratedMusicAsset,
  extractGeneratedMusicFileCandidates,
  generatedMusicAssetFromBase64,
} from "./provider-assets.js";

function fakeFetch(body: Uint8Array, headers: Record<string, string> = {}): typeof fetch {
  return (async () => new Response(body, { status: 200, headers })) as unknown as typeof fetch;
}

describe("extractGeneratedMusicFileCandidates", () => {
  it("returns nothing for non-record payloads", () => {
    expect(extractGeneratedMusicFileCandidates(undefined)).toEqual([]);
    expect(extractGeneratedMusicFileCandidates("x")).toEqual([]);
    expect(extractGeneratedMusicFileCandidates([])).toEqual([]);
  });

  it("reads string and object candidates from default keys", () => {
    expect(
      extractGeneratedMusicFileCandidates({
        audio: "  https://cdn.example/a.mp3  ",
        audio_file: {
          url: "https://cdn.example/b.wav",
          content_type: "audio/wav",
          file_name: "b.wav",
        },
      }),
    ).toEqual([
      { url: "https://cdn.example/a.mp3" },
      { url: "https://cdn.example/b.wav", mimeType: "audio/wav", fileName: "b.wav" },
    ]);
  });

  it("skips blank strings and objects without a url", () => {
    expect(
      extractGeneratedMusicFileCandidates({ audio: "   ", audio_file: { file_name: "x.mp3" } }),
    ).toEqual([]);
  });

  it("honors custom keys", () => {
    expect(
      extractGeneratedMusicFileCandidates({ audio: "https://a/x", song: "https://a/y" }, ["song"]),
    ).toEqual([{ url: "https://a/y" }]);
  });
});

describe("generatedMusicAssetFromBase64", () => {
  it("decodes the payload and names the file from the index and mime type", () => {
    const asset = generatedMusicAssetFromBase64({
      base64: Buffer.from("hello").toString("base64"),
      mimeType: "audio/mpeg",
      index: 1,
    });
    expect(asset.buffer.toString()).toBe("hello");
    expect(asset.mimeType).toBe("audio/mpeg");
    expect(asset.fileName).toBe("track-2.mp3");
  });

  it("uses an explicit file name and defaults the index to the first track", () => {
    expect(
      generatedMusicAssetFromBase64({ base64: "", mimeType: "audio/mpeg", fileName: "song.mp3" })
        .fileName,
    ).toBe("song.mp3");
    expect(generatedMusicAssetFromBase64({ base64: "", mimeType: "audio/mpeg" }).fileName).toBe(
      "track-1.mp3",
    );
  });

  it("falls back to mp3 for unknown mime types", () => {
    expect(
      generatedMusicAssetFromBase64({ base64: "", mimeType: "application/x-unknown-thing" })
        .fileName,
    ).toBe("track-1.mp3");
  });
});

describe("downloadGeneratedMusicAsset", () => {
  const base = {
    timeoutMs: 5000,
    provider: "music-plugin",
    requestFailedMessage: "download failed",
  };

  it("prefers the response content-type and records the source url", async () => {
    const asset = await downloadGeneratedMusicAsset({
      ...base,
      candidate: { url: "https://cdn.example/a", mimeType: "audio/wav" },
      fetchFn: fakeFetch(new Uint8Array([1, 2, 3]), { "content-type": "audio/mpeg; charset=x" }),
    });
    expect(asset.mimeType).toBe("audio/mpeg");
    expect(asset.buffer).toEqual(Buffer.from([1, 2, 3]));
    expect(asset.fileName).toBe("track-1.mp3");
    expect(asset.metadata).toEqual({ url: "https://cdn.example/a" });
  });

  it("ignores generic octet-stream types and uses the candidate mime type", async () => {
    const asset = await downloadGeneratedMusicAsset({
      ...base,
      candidate: { url: "https://cdn.example/a", mimeType: "audio/wav", fileName: "x.wav" },
      fetchFn: fakeFetch(new Uint8Array([1]), { "content-type": "application/octet-stream" }),
    });
    expect(asset.mimeType).toBe("audio/wav");
    expect(asset.fileName).toBe("x.wav");
  });

  it("defaults to audio/mpeg when no specific type is known", async () => {
    const asset = await downloadGeneratedMusicAsset({
      ...base,
      index: 2,
      candidate: { url: "https://cdn.example/a" },
      fetchFn: fakeFetch(new Uint8Array([1])),
    });
    expect(asset.mimeType).toBe("audio/mpeg");
    expect(asset.fileName).toBe("track-3.mp3");
  });

  it("rejects downloads larger than maxBytes", async () => {
    await expect(
      downloadGeneratedMusicAsset({
        ...base,
        maxBytes: 2,
        candidate: { url: "https://cdn.example/a" },
        fetchFn: fakeFetch(new Uint8Array([1, 2, 3, 4])),
      }),
    ).rejects.toThrow("music-plugin generated music download exceeds 2 bytes");
  });
});
