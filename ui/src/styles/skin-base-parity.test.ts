import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// W4-Prep deliberately pins the four *unloaded* native copies to the exact
// Product main 32a8fef0e4ace911fc64f15ded288984db482570 blobs. The expected
// digests were computed by formatting independent source copies with the
// repository's oxfmt config, not from the native candidates. Ordered PostCSS
// rules/decls and normalized CSS tokens were compared with the originals.
// Chromium also parsed both with identical selectors, rule order, priorities
// and equivalent value tokens. A single altered value/selector/order fails
// the digest; changing a digest requires a new explicitly reviewed source
// reference, not a screenshot baseline refresh.
const reference = [
  {
    name: "metre",
    productBlob: "f8ef9f053155fc6d8eb19aaf01c2d006a6694389",
    formattedSha256: "bf3a94a5f0fec0abc9ff6f52250e4d222a4d2a34394e74f3532874e2b181a3e6",
    urlCount: 26,
    localUrls: [],
  },
  {
    name: "night",
    productBlob: "ff4618b333d8509c710c963cccb1cbbd48444104",
    formattedSha256: "a3d754cb2877951d2aa6e647e368620c5d5a73eef9c26e7967f004e9d89e397d",
    urlCount: 1,
    localUrls: [],
  },
  {
    name: "sidebar-surface",
    productBlob: "e1ba441c40648fa4e3341c7ac91714251e704a1a",
    formattedSha256: "f847ea6f6fca5468ef260dc15ebcece22b36dd3b2c3b92f8bc13250df34b1af0",
    urlCount: 1,
    localUrls: [],
  },
  {
    name: "platform-surface",
    productBlob: "23ac0e6264d874c810f684fd0a33a503b0744a3d",
    formattedSha256: "a39bba9cb28de7a386cb9bcb46d665d41ac5cfecc9b6b9b61e1a05a9828cacd4",
    urlCount: 1,
    // The existing Product-bundle same-origin font route remains unchanged.
    // The Core-alone font asset/import is a separate integration step.
    localUrls: ["/fonts/PinkieUI-NotoSansSC.woff2"],
  },
] as const;

const here = dirname(fileURLToPath(import.meta.url));
function read(name: string) {
  return readFileSync(join(here, `skin-${name}.css`), "utf8");
}
function urls(css: string): string[] {
  return [
    ...css.matchAll(/url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)]*))\s*\)/gi),
  ].map((match) => (match[1] ?? match[2] ?? match[3] ?? "").trim());
}

describe("K6 W4-Prep: pinned native base skin parity", () => {
  it.each(reference)(
    "$name preserves the entire formatted Product source ($productBlob)",
    (item) => {
      expect(createHash("sha256").update(read(item.name)).digest("hex")).toBe(item.formattedSha256);
    },
  );

  it.each(reference)("$name is offline and uses explicit theme selectors", (item) => {
    const css = read(item.name);
    expect(css).not.toMatch(/\blight-dark\s*\(/i);
    expect(css).not.toMatch(/@import\b/i);
    const assets = urls(css);
    expect(assets).toHaveLength(item.urlCount);
    // Embedded SVG data includes an XML namespace URI, not a network
    // resource. The only non-data url() is the original same-origin font.
    expect(assets.filter((url) => !url.startsWith("data:"))).toEqual(item.localUrls);
    expect(assets.some((url) => /^(?:https?:|\/\/)/i.test(url))).toBe(false);
  });

  it("keeps the preparation off the shared styles and app entry until the coordinated cutover", () => {
    const imports = readFileSync(join(here, "../styles.css"), "utf8");
    const entry = readFileSync(join(here, "../main.ts"), "utf8");
    for (const { name } of reference) {
      expect(imports).not.toContain(`skin-${name}.css`);
      expect(entry).not.toContain(`skin-${name}.css`);
    }
  });
});
