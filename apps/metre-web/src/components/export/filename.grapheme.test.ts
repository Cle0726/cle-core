import { expect, it } from "vitest";
import { sanitizeExportFilename } from "./filename.js";

it.each([
  ["👩‍💻", 78],
  ["e\u0301", 79],
  ["🇨🇳", 78],
] as const)("drops the whole %s cluster when it crosses the 80-unit boundary", (cluster, count) => {
  const prefix = "x".repeat(count);
  expect(sanitizeExportFilename(prefix + cluster, ".md")).toBe(prefix + ".md");
  const fits = "x".repeat(80 - cluster.length) + cluster;
  expect(sanitizeExportFilename(fits + "!", "json")).toBe(fits + ".json");
});

it("falls back if even the first grapheme exceeds the limit", () => {
  expect(sanitizeExportFilename("e" + "\u0301".repeat(80), "md")).toBe("session.md");
});
