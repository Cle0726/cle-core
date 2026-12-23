import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// W4-Prep deliberately pins the four native copies to the exact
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
    // W4-Wire scopes every selector away from Metre (legacy link.disabled).
    // Reversing only the guard and reformatting reproduced the original
    // a3d754cb2877951d2aa6e647e368620c5d5a73eef9c26e7967f004e9d89e397d.
    formattedSha256: "0fe4bf88e21e53e0903810aebac6759c6d410d5e7109b92e03ae4c21499756b7",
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
      let css = read(item.name);
      if (item.name === "sidebar-surface") {
        // W4's managed-row variable bridge retains the original defaults and
        // normalizes only the two reviewed declaration values for source parity.
        const bridge = [
          ["var(--pinkie-managed-session-row-radius, 10px)", "10px"],
          ["var(--pinkie-managed-session-row-margin, 1px 0)", "1px 0"],
        ];
        for (const [nativeValue, productValue] of bridge) {
          expect(css.split(nativeValue)).toHaveLength(2);
          css = css.replace(nativeValue, productValue);
        }
      }
      expect(createHash("sha256").update(css).digest("hex")).toBe(item.formattedSha256);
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

  it("resolves migrated Product assets from the original same-origin root", () => {
    const theme = read("theme");
    const redesign = read("redesign");
    const workbench = readFileSync(join(here, "workbench.css"), "utf8");
    for (const css of [theme, redesign, workbench]) {
      const localUrls = urls(css).filter((url) => !url.startsWith("data:"));
      expect(localUrls.length).toBeGreaterThan(0);
      expect(localUrls.every((url) => url.startsWith("/") && !url.startsWith("//"))).toBe(true);
    }
    expect(workbench).toContain('@import url("/laolao-vendor-codicons/codicon.css?native=1");');
  });

  it("preserves compact managed rows without changing the default sidebar skin values", () => {
    const css = read("ui-subtraction");
    const managedRows = css.match(
      /#laolao-session-manager \.sidebar-recent-session \{([^}]+)\}/,
    )?.[1];
    expect(managedRows).toContain("--pinkie-managed-session-row-radius: 8px;");
    expect(managedRows).toContain("--pinkie-managed-session-row-margin: 0 5px;");
    expect(read("sidebar-surface")).toContain(
      "border-radius: var(--pinkie-managed-session-row-radius, 10px) !important;",
    );
    expect(read("sidebar-surface")).toContain(
      "margin: var(--pinkie-managed-session-row-margin, 1px 0) !important;",
    );
  });

  it("keeps the bundled night and redesign selectors inert in Metre", () => {
    expect(read("night")).toContain(
      'html:where(:not([data-laolao-mode="metre"]))[data-pinkie-night]:not(#_n) {',
    );
    expect(read("redesign")).toContain(':root:where(:not([data-laolao-mode="metre"])) {');
    expect(read("redesign")).toContain(
      ':where(html:not([data-laolao-mode="metre"])) .pinkie-ambient',
    );
    expect(read("redesign")).toContain("@keyframes ");
  });

  it("matches native light token specificity and removes only the classic content reservation", () => {
    const theme = read("theme");
    const subtraction = read("ui-subtraction");
    expect(theme).toContain('html[data-theme][data-theme-mode="light"] {');
    for (const mode of ["chat", "project", "thinking", "learning", "unrestricted"]) {
      expect(theme).toContain(`html[data-laolao-mode="${mode}"][data-theme-mode="light"] {`);
    }
    expect(subtraction).toMatch(
      /html\[data-laolao-classic-shell="1"\] \.shell\.shell--chat > main\.content \{[^}]*--laolao-classic-rail-width: 0px;[^}]*margin-right: 0;/,
    );
  });

  it("loads the eight prepared sheets once in the coordinated boot order", () => {
    const slots = [
      "001-skin-theme",
      "002-skin-ui-subtraction",
      "910-skin-sidebar-surface",
      "920-skin-redesign",
      "930-workbench",
      "940-skin-night",
      "950-skin-metre",
      "960-skin-platform-surface",
    ];
    const bootDir = join(here, "boot");
    const bootSheets = readdirSync(bootDir)
      .filter((name) => name.endsWith(".css"))
      .toSorted();
    const imports = readFileSync(join(here, "../styles.css"), "utf8");
    const entry = readFileSync(join(here, "../main.ts"), "utf8");
    const registry = readFileSync(join(here, "../boot/registry.ts"), "utf8");
    expect(registry).toContain('import.meta.glob("../styles/boot/*.css", { eager: true })');
    expect(bootSheets.filter((name) => slots.includes(name.slice(0, -4)))).toEqual(
      slots.map((slot) => `${slot}.css`),
    );
    for (const slot of slots) {
      const sheet = `${slot.slice(4)}.css`;
      expect(readFileSync(join(bootDir, `${slot}.css`), "utf8").trim()).toBe(
        `@import "../${sheet}";`,
      );
      expect(
        bootSheets.filter((name) =>
          readFileSync(join(bootDir, name), "utf8").includes(`../${sheet}`),
        ),
      ).toEqual([`${slot}.css`]);
      expect(imports).not.toContain(sheet);
      expect(entry).not.toContain(sheet);
      expect(readFileSync(join(here, sheet), "utf8")).not.toMatch(/\blight-dark\s*\(/i);
    }
  });
});
