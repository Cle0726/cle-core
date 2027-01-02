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
      if (item.name === "metre") {
        // The compact links must bypass only the three full-card layout rules.
        const full = ".pinkie-file-card:not(.pinkie-link-file)";
        for (const suffix of ["", "__icon", "__name"]) {
          const selector = full + (suffix ? " .pinkie-file-card" + suffix : "") + " {";
          expect(css.split(selector)).toHaveLength(2);
          css = css.replace(selector, ".pinkie-file-card" + suffix + " {");
        }
      }
      if (item.name === "sidebar-surface") {
        // 1754cddc deliberately split only the temporary peek-card radius
        // into a higher-specificity rule. Reconstruct the original block
        // exactly; the digest still guards every other declaration.
        const peekRadiusSplit = `  /* The temporary peek card keeps its own radius even under the later
     glass skin's high-specificity pinned-sidebar rule. Keep the other
     surface declarations at their existing precedence. */
  html[data-pinkie-sidebar-auto="1"][data-pinkie-sidebar-card="1"]:not(#_g1):not(#_g2)
    .shell--chat
    > .shell-nav
    .sidebar {
    border-radius: 18px !important;
  }
  html[data-pinkie-sidebar-auto="1"][data-pinkie-sidebar-card="1"]
    .shell--chat
    > .shell-nav
    .sidebar {
    overflow: hidden;`;
        expect(css.split(peekRadiusSplit)).toHaveLength(2);
        css = css.replace(
          peekRadiusSplit,
          `  html[data-pinkie-sidebar-auto="1"][data-pinkie-sidebar-card="1"]
    .shell--chat
    > .shell-nav
    .sidebar {
    border-radius: 18px !important;
    overflow: hidden;`,
        );
        // Wave 9A (2ba8b935) preserves the additional native new-session
        // glyph in collapsed mode. Reverse only that reviewed selector
        // extension to retain the independently pinned Product digest.
        const collapsedNativeGlyph = "> :not(.sidebar-new-session__icon, .pinkie-new-session-ic) {";
        expect(css.split(collapsedNativeGlyph)).toHaveLength(2);
        css = css.replace(collapsedNativeGlyph, "> :not(.sidebar-new-session__icon) {");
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
      if (item.name === "metre") {
        // Reverse only the measured compact send sizing bridge, preserving
        // the original source digest for every other selector/declaration.
        const sendBridge = `/* The shared theme's non-plain send/stop dimensions previously won over
 * Metre's declarations. Carry its dimensions through the existing priority
 * without changing the plain composer or adding override flags. */
html[data-laolao-mode="metre"]:not([data-laolao-plain-composer])
  .agent-chat__input
  button.chat-send-btn {
  --metre-composer-send-size: 34px;
  --metre-composer-send-min-width: 34px;
  --metre-composer-send-margin: 0 9px 0 0;
}
/* Metre has no follow-up queue, so the pane never carries the follow-up mode:
 * make room for the stop key whenever both keys are there, and keep the typed
 * text clear of the send key. */
html[data-laolao-mode="metre"]:not([data-laolao-plain-composer])
  .agent-chat__input:has(.chat-send-btn--stop)
  button.chat-send-btn:not(.chat-send-btn--stop) {
  --metre-composer-send-margin: 0 49px 0 0;
}
html[data-laolao-mode="metre"]:not(#_m1):not(#_m2):not([data-laolao-startup-home="1"])
  .agent-chat__input:has(.chat-send-btn--stop):has(button.chat-send-btn:not(.chat-send-btn--stop))
  .agent-chat__composer-combobox {
  --metre-composer-text-end: 96px;
}
`;
        expect(css.split(sendBridge)).toHaveLength(2);
        css = css.replace(sendBridge, "");
        const compactPadding = "padding: 12px var(--metre-composer-text-end, 52px) 12px 46px";
        expect(css.split(compactPadding)).toHaveLength(2);
        css = css.replace(compactPadding, "padding: 12px 52px 12px 46px");
        const declarations = [
          // Wave 9B uses the existing important declarations rather than
          // adding new overrides. Reverse only the measured backdrop bridge.
          [
            "background: var(--pk-metre-backdrop-solid-bg, var(--metre-side)) !important;",
            "background: var(--metre-side) !important;",
            1,
          ],
          [
            "background: var(--pk-metre-backdrop-topbar-bg, transparent) !important;",
            "background: transparent !important;",
            1,
          ],
          [
            "width: var(--metre-composer-send-size, 32px) !important;",
            "width: 32px !important;",
            2,
          ],
          [
            "min-width: var(--metre-composer-send-min-width, 0px) !important;",
            "min-width: 0 !important;",
            1,
          ],
          ["margin: var(--metre-composer-send-margin, 0) !important;", "margin: 0 !important;", 1],
        ] as const;
        for (const [nativeValue, productValue, count] of declarations) {
          expect(css.split(nativeValue)).toHaveLength(count + 1);
          css = css.replaceAll(nativeValue, productValue);
        }
      }
      if (item.name === "night") {
        // Wave 9B keeps the approved night fallback colors while CLE Stage
        // owns its own frame appearance. Reverse only those three values.
        const stageBridge = [
          [
            `background: var(
    --cle-stage-box-background,
    linear-gradient(160deg, rgba(40, 30, 46, 0.88), rgba(31, 24, 36, 0.8))
  ) !important;`,
            "background: linear-gradient(160deg, rgba(40, 30, 46, 0.88), rgba(31, 24, 36, 0.8)) !important;",
          ],
          [
            "border-color: var(--cle-stage-box-border, rgba(255, 255, 255, 0.07)) !important;",
            "border-color: rgba(255, 255, 255, 0.07) !important;",
          ],
          [
            "box-shadow: var(--cle-stage-box-shadow, 0 8px 22px rgba(0, 0, 0, 0.25)) !important;",
            "box-shadow: 0 8px 22px rgba(0, 0, 0, 0.25) !important;",
          ],
        ];
        for (const [nativeValue, productValue] of stageBridge) {
          expect(css.split(nativeValue)).toHaveLength(2);
          css = css.replace(nativeValue, productValue);
        }
        // The exact non-stop shadow bridge preserves the preceding Product
        // theme priority without changing the plain composer fallback.
        const nightShadowBridge = `  box-shadow: var(
    --pinkie-composer-send-shadow,
    0 4px 14px color-mix(in srgb, var(--accent) 30%, transparent)
  ) !important;`;
        expect(css.split(nightShadowBridge)).toHaveLength(2);
        css = css.replace(
          nightShadowBridge,
          "  box-shadow: 0 4px 14px color-mix(in srgb, var(--accent) 30%, transparent) !important;",
        );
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

  it("preserves the non-plain send shadow over the night default", () => {
    const send = read("theme").match(
      /button\.chat-send-btn\.chat-send-btn:not\(\.chat-send-btn--stop\):not\(#__p1\):not\(#__p2\) \{([^}]+)\}/,
    )?.[1];
    expect(send).toContain("--pinkie-composer-send-shadow:");
    expect(send).toContain("0 4px 12px color-mix(in srgb, var(--accent) 34%, transparent)");
    expect(send).toContain("inset 0 1px 0 rgba(255, 255, 255, 0.35)");
    expect(send).toContain("box-shadow: var(--pinkie-composer-send-shadow);");
    expect(read("night")).toMatch(
      /button\.chat-send-btn:not\(\.chat-send-btn--stop\) \{\s*box-shadow: var\([\s\S]*?--pinkie-composer-send-shadow,[\s\S]*?0 4px 14px color-mix\(in srgb, var\(--accent\) 30%, transparent\)/,
    );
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

  it("preserves the classic sidebar group's margin and compact mode identity gap", () => {
    expect(read("ui-subtraction")).toContain(
      ".laolao-group,\n#laolao-session-manager .laolao-group {\n  margin: 1px 0;\n}",
    );
    expect(read("theme")).toContain(
      '.sidebar-brand__identity,\nhtml[data-laolao-classic-shell="1"][data-laolao-classic-shell="1"] .sidebar-brand__identity,\n.topbar-brand {\n  gap: 0;\n}',
    );
  });

  it("keeps compact action margins while preserving the generic composer geometry", () => {
    const theme = read("theme");
    const actionGuard =
      ":where(\n    :not(.agent-chat__composer-actions :is(button, .chat-settings-chip, .agent-chat__input-btn))\n  )";
    expect(theme.split(actionGuard)).toHaveLength(3);
    expect(theme).toContain(`${actionGuard} {\n  margin: 0 1px;\n}`);
    expect(theme).toContain(
      "):not(.agent-chat__composer-controls):not(.agent-chat__composer-meta) {\n  grid-row: 2;\n  position: relative;\n}",
    );
    expect(read("ui-subtraction")).toContain(
      ".agent-chat__composer-actions :is(button, .chat-settings-chip, .agent-chat__input-btn) {\n  min-height: 28px;\n  margin: 0;\n}",
    );
  });

  it("preserves the narrow chat gutter in a single container-scoped rule", () => {
    const rule =
      "  html:not([data-laolao-plain-composer]) body .chat-main .agent-chat__composer-shell {\n    width: calc(100% - 24px);\n  }";
    const css = read("ui-subtraction");
    const narrow = css.indexOf("@container pinkiechat (max-width: 680px) {");
    expect(narrow).toBeGreaterThan(-1);
    const end = css.indexOf("\n}\n", narrow);
    expect(end).toBeGreaterThan(narrow);
    expect(css.slice(narrow, end)).toContain(rule);
    expect(css.split(rule)).toHaveLength(2);
  });

  it("keeps the Metre dock's enhanced model control compact without changing other modes", () => {
    const rule = `html[data-laolao-mode="metre"][data-metre-board="dock"]:not(#_pinkie-model-surface):not(
    #_pinkie-model-surface-override
  ):not(#_pinkie-model-night):not([data-laolao-plain-composer])
  .agent-chat__input
  .chat-composer-model-control
  > .chat-controls__model {
  width: auto;
  flex: 0 1 auto;
  justify-content: flex-start;
}`;
    expect(read("ui-subtraction").split(rule)).toHaveLength(2);
  });

  it("keeps the project scope label compact without changing narrow placement", () => {
    const css = read("ui-subtraction");
    expect(css).toMatch(
      /#laolao-project-scope,\nhtml \.agent-chat__input #laolao-project-scope \{[^}]*padding: 0 4px;[^}]*font-size: 11px;[^}]*color: var\(--muted-strong\);/,
    );
    expect(css).toContain(
      "html:not([data-laolao-plain-composer]) .agent-chat__input > div#laolao-project-scope:not([class]) {\n  margin: 0 auto 0 8px;\n}",
    );
    expect(css).toMatch(
      /@container pinkiechat \(max-width: 680px\)[\s\S]*?div#laolao-project-scope:not\(\[class\]\) \{[^}]*grid-row: 3;[^}]*margin-left: 7px;/,
    );
  });

  it("keeps composer status-stack off row 2 during compaction and hides top-bar usage capsules from overflowing tabs", () => {
    const theme = read("theme");
    expect(theme).toContain(
      ":not(.agent-chat__composer-footer):not(\n    .agent-chat__composer-status-stack\n  ),",
    );
    expect(theme).not.toContain(".laolao-usage:hover > .laolao-usage__chip");
    expect(theme).toContain(
      "html:not([data-laolao-plain-composer]) .dashboard-header > .laolao-usage,",
    );
    const compactCss = readFileSync(join(here, "boot/855-context-compact.css"), "utf8");
    expect(compactCss).toContain(".agent-chat__composer-status-stack:not(");
    expect(compactCss).toContain('content: "\\00b7";');
    const tabsCss = readFileSync(join(here, "chat/open-tabs.css"), "utf8");
    expect(tabsCss).toContain(
      ".dashboard-header:has(> .pinkie-tabs) > .laolao-usage,\n.chat-pane__header:has(> .pinkie-tabs) > .laolao-usage {\n  display: none;\n}",
    );
  });

  it("prevents non-Metre message buttons from blurring the entire chat compositor", () => {
    const theme = read("theme");
    const fallback = "var(--pinkie-control-backdrop-filter, blur(8px) saturate(1.08));";
    expect(theme.split(fallback)).toHaveLength(3);
    expect(theme).toContain(
      `  backdrop-filter: ${fallback}\n  -webkit-backdrop-filter: ${fallback}`,
    );
    expect(read("redesign")).toContain(`:where(html:not([data-laolao-mode="metre"]))
  .chat-thread
  :is(.btn, .chat-expand-btn, .chat-group-footer button) {
  --pinkie-control-backdrop-filter: none;
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}`);
  });

  // The counts are pinned to #1591. Residual cascade fixes must never add
  // priority flags, even in the parity sheets that inherited them from Product.
  it.each([
    ["skin-theme", 0],
    ["skin-ui-subtraction", 0],
    ["composer-extensions", 0],
    ["skin-sidebar-surface", 186],
    ["skin-night", 461],
    ["skin-metre", 2250],
    ["skin-platform-surface", 3],
    ["workbench", 0],
    ["skin-redesign", 0],
  ] as const)("%s never exceeds its inherited priority flag budget (%i)", (name, limit) => {
    const css = readFileSync(join(here, `${name}.css`), "utf8");
    expect(css.match(/!\s*important\b/gi)?.length ?? 0).toBeLessThanOrEqual(limit);
    expect(css).not.toMatch(/\blight-dark\s*\(/i);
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

  it("activates the original Metre stylesheet through the existing mode boot only", () => {
    const boot = readFileSync(join(here, "../boot/010-night-mode.ts"), "utf8");
    const loader = readFileSync(join(here, "../lib/skin/skin-metre-style-boot.ts"), "utf8");
    expect(boot).toContain(
      'import { installMetreSkinStyles } from "../lib/skin/skin-metre-style-boot.ts";',
    );
    expect(boot.split("installMetreSkinStyles();")).toHaveLength(2);
    expect(loader).toContain('import metreCss from "../../styles/skin-metre.css?inline";');
    expect(loader).toContain('setAttribute("data-cle-skin", "metre")');
  });

  it("loads the seven static sheets once in the coordinated boot order", () => {
    const slots = [
      "001-skin-theme",
      "002-skin-ui-subtraction",
      "910-skin-sidebar-surface",
      "920-skin-redesign",
      "930-workbench",
      "940-skin-night",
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
    // Metre is activated by the mode lifecycle rather than a static import:
    // its unscoped legacy rules must not leak into classic mode.
    expect(bootSheets).not.toContain("950-skin-metre.css");
    expect(
      bootSheets.filter((name) =>
        readFileSync(join(bootDir, name), "utf8").includes("skin-metre.css"),
      ),
    ).toEqual([]);
    expect(imports).not.toContain("skin-metre.css");
    expect(entry).not.toContain("skin-metre.css");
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
