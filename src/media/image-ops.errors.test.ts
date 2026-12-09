// Image operation error tests cover the unavailable-error class and its type guard.
import { RastermillUnavailableError } from "rastermill";
import { describe, expect, it } from "vitest";
import {
  ImageProcessorUnavailableError,
  isImageProcessorUnavailableError,
  MAX_IMAGE_INPUT_PIXELS,
  readImageMetadataFromHeader,
  readImageProbeFromHeader,
} from "./image-ops.js";

describe("ImageProcessorUnavailableError", () => {
  it("uses a default message and exposes code, name, operation", () => {
    const err = new ImageProcessorUnavailableError("resize");
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe("Image processor unavailable for resize");
    expect(err.code).toBe("IMAGE_PROCESSOR_UNAVAILABLE");
    expect(err.name).toBe("ImageProcessorUnavailableError");
    expect(err.operation).toBe("resize");
    expect(err.causes).toEqual([]);
  });

  it("keeps a custom message and uses the first Error cause as cause", () => {
    const first = new Error("first");
    const err = new ImageProcessorUnavailableError("op", "custom", ["str", first, new Error("2")]);
    expect(err.message).toBe("custom");
    expect(err.cause).toBe(first);
    expect(err.causes).toHaveLength(3);
  });

  it("has no cause when no cause is an Error", () => {
    const err = new ImageProcessorUnavailableError("op", undefined, ["x", 1]);
    expect(err.cause).toBeUndefined();
  });
});

describe("isImageProcessorUnavailableError", () => {
  it("accepts the OpenClaw error class", () => {
    expect(isImageProcessorUnavailableError(new ImageProcessorUnavailableError("op"))).toBe(true);
  });

  it("accepts the Rastermill unavailable error", () => {
    expect(isImageProcessorUnavailableError(new RastermillUnavailableError("op", "m", []))).toBe(
      true,
    );
  });

  it.each([new Error("x"), null, undefined, "str", 42, {}])("rejects %s", (value) => {
    expect(isImageProcessorUnavailableError(value)).toBe(false);
  });
});

describe("image header readers", () => {
  it("reads PNG dimensions from the header", () => {
    const buf = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
    buf.writeUInt32BE(13, 8);
    buf.write("IHDR", 12, "ascii");
    buf.writeUInt32BE(320, 16);
    buf.writeUInt32BE(200, 20);
    expect(readImageMetadataFromHeader(buf)).toEqual({ width: 320, height: 200 });
    expect(readImageProbeFromHeader(buf)).toMatchObject({ width: 320, height: 200 });
  });

  it("returns null for non-image bytes", () => {
    const junk = Buffer.from("not an image at all");
    expect(readImageMetadataFromHeader(junk)).toBeNull();
    expect(readImageProbeFromHeader(junk)).toBeNull();
  });

  it("exposes the input pixel cap", () => {
    expect(MAX_IMAGE_INPUT_PIXELS).toBe(25_000_000);
  });
});
