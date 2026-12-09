// Media payload tests cover single-item and list field construction for outbound helpers.
import { describe, expect, it } from "vitest";
import { buildMediaPayload } from "./media-payload.js";

describe("buildMediaPayload", () => {
  it("returns undefined fields for an empty list", () => {
    expect(buildMediaPayload([])).toEqual({
      MediaPath: undefined,
      MediaType: undefined,
      MediaUrl: undefined,
      MediaPaths: undefined,
      MediaUrls: undefined,
      MediaTypes: undefined,
    });
  });

  it("maps a single item to single and list fields", () => {
    expect(buildMediaPayload([{ path: "/tmp/a.png", contentType: "image/png" }])).toEqual({
      MediaPath: "/tmp/a.png",
      MediaType: "image/png",
      MediaUrl: "/tmp/a.png",
      MediaPaths: ["/tmp/a.png"],
      MediaUrls: ["/tmp/a.png"],
      MediaTypes: ["image/png"],
    });
  });

  it("uses the first item for single fields", () => {
    const payload = buildMediaPayload([
      { path: "/tmp/a.png", contentType: "image/png" },
      { path: "/tmp/b.mp4", contentType: "video/mp4" },
    ]);
    expect(payload.MediaPath).toBe("/tmp/a.png");
    expect(payload.MediaPaths).toEqual(["/tmp/a.png", "/tmp/b.mp4"]);
    expect(payload.MediaTypes).toEqual(["image/png", "video/mp4"]);
  });

  it("drops blank content types by default", () => {
    const payload = buildMediaPayload([
      { path: "/tmp/a.bin" },
      { path: "/tmp/b.png", contentType: "image/png" },
    ]);
    expect(payload.MediaType).toBeUndefined();
    expect(payload.MediaTypes).toEqual(["image/png"]);
  });

  it("preserves type cardinality when requested", () => {
    const payload = buildMediaPayload(
      [{ path: "/tmp/a.bin" }, { path: "/tmp/b.png", contentType: "image/png" }],
      { preserveMediaTypeCardinality: true },
    );
    expect(payload.MediaTypes).toEqual(["", "image/png"]);
  });

  it("omits MediaTypes when no content types exist", () => {
    expect(buildMediaPayload([{ path: "/tmp/a.bin" }]).MediaTypes).toBeUndefined();
  });
});
