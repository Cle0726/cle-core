import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";

// PNG signature followed by the mandatory 13-byte IHDR chunk's length and type.
const PNG_IHDR = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

/** Track B has its own output directory and runs serially, just like its report.json. */
export function startShotManifest(out) {
  const index = path.join(out, "shots.jsonl");
  const rows = new Map();
  // Invalidate the previous run before any of its PNGs can be overwritten.
  writeFileSync(index, "");
  return {
    record(file, png) {
      // fullPage captures can be taller than the requested viewport.
      if (png.length < 33 || !png.subarray(0, PNG_IHDR.length).equals(PNG_IHDR)) {
        throw new Error(`Missing PNG header for ${file}`);
      }
      const width = png.readUInt32BE(16);
      const height = png.readUInt32BE(20);
      if (!width || !height) {
        throw new Error(`Empty PNG dimensions for ${file}`);
      }
      // A repeated CLI selection overwrites the same file, not a second artifact.
      rows.set(file, {
        name: path.basename(file, ".png"),
        file,
        os: process.platform,
        browser: "chromium",
        width,
        height,
        bytes: png.length,
        sha256: createHash("sha256").update(png).digest("hex"),
      });
    },
    finish() {
      const lines = Array.from(rows.values(), (row) => JSON.stringify(row) + "\n");
      writeFileSync(index, lines.join(""));
    },
  };
}
