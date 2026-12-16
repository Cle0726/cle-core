// PNG encode tests cover pixel clipping and RGB/RGBA PNG structure.
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { encodePngRgb, encodePngRgba, fillPixel } from "./png-encode.js";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readChunks(png: Buffer): Array<{ type: string; data: Buffer }> {
  const chunks: Array<{ type: string; data: Buffer }> = [];
  let offset = 8;
  while (offset < png.length) {
    const len = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString("ascii");
    const data = png.subarray(offset + 8, offset + 8 + len);
    chunks.push({ type, data });
    offset += 12 + len;
  }
  return chunks;
}

describe("fillPixel", () => {
  it("writes RGBA at the width-strided position", () => {
    const buf = Buffer.alloc(2 * 2 * 4);
    fillPixel(buf, 1, 1, 2, 10, 20, 30, 40);
    expect([...buf.subarray(12, 16)]).toEqual([10, 20, 30, 40]);
  });

  it("defaults alpha to 255", () => {
    const buf = Buffer.alloc(4);
    fillPixel(buf, 0, 0, 1, 1, 2, 3);
    expect([...buf]).toEqual([1, 2, 3, 255]);
  });

  it.each([
    { x: -1, y: 0 },
    { x: 0, y: -1 },
    { x: 2, y: 0 },
    { x: 0, y: 2 },
  ])("ignores out-of-bounds ($x,$y)", ({ x, y }) => {
    const buf = Buffer.alloc(2 * 2 * 4);
    fillPixel(buf, x, y, 2, 9, 9, 9);
    expect([...buf].every((b) => b === 0)).toBe(true);
  });
});

describe("encodePngRgb / encodePngRgba", () => {
  it("emits signature, IHDR, IDAT, IEND for RGB", () => {
    const rgb = Buffer.from([255, 0, 0, 0, 255, 0]);
    const png = encodePngRgb(rgb, 2, 1);
    expect(png.subarray(0, 8)).toEqual(SIGNATURE);
    const chunks = readChunks(png);
    expect(chunks.map((c) => c.type)).toEqual(["IHDR", "IDAT", "IEND"]);
    const ihdr = chunks[0].data;
    expect(ihdr.readUInt32BE(0)).toBe(2);
    expect(ihdr.readUInt32BE(4)).toBe(1);
    expect(ihdr[8]).toBe(8);
    expect(ihdr[9]).toBe(2);
  });

  it("uses color type 6 for RGBA and round-trips scanlines", () => {
    const rgba = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const png = encodePngRgba(rgba, 2, 1);
    const chunks = readChunks(png);
    expect(chunks[0].data[9]).toBe(6);
    const raw = inflateSync(chunks[1].data);
    expect([...raw]).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("prefixes every row with filter byte 0", () => {
    const rgb = Buffer.from([1, 2, 3, 4, 5, 6]);
    const raw = inflateSync(readChunks(encodePngRgb(rgb, 1, 2))[1].data);
    expect([...raw]).toEqual([0, 1, 2, 3, 0, 4, 5, 6]);
  });

  it("ends with an empty IEND chunk", () => {
    const png = encodePngRgba(Buffer.alloc(4), 1, 1);
    const last = readChunks(png).at(-1);
    expect(last?.type).toBe("IEND");
    expect(last?.data.length).toBe(0);
  });
});
