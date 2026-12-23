import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (name: string) => readFileSync(join(import.meta.dirname, name), "utf8");

describe("K6 project composer and workbench parity", () => {
  it("keeps the two-line scope label limited to bound or errored projects at the medium chat width", () => {
    const css = read("skin-ui-subtraction.css");
    const rule = css.match(
      /@container pinkiechat \(min-width: 681px\) and \(max-width: 720px\) \{([\s\S]*?)\n\}/,
    )?.[1];
    expect(rule).toBeDefined();
    for (const excluded of [
      "data-laolao-plain-composer",
      'data-pinkie-wb="on"',
      'data-laolao-workspace-split="1"',
      'data-laolao-workspace-dock="1"',
      'data-laolao-browser-workspace="1"',
    ]) {
      expect(rule).toContain(`[${excluded}]`);
    }
    expect(rule).toMatch(
      /html\[data-laolao-mode="project"\]:not\([\s\S]*?\)\s*#laolao-project-scope:is\(\[data-bound="true"\], \[data-error="true"\]\)/,
    );
    for (const declaration of [
      "display: -webkit-box;",
      "-webkit-box-orient: vertical;",
      "-webkit-line-clamp: 2;",
      "white-space: normal;",
      "overflow-wrap: anywhere;",
    ]) {
      expect(rule).toContain(declaration);
    }
  });

  it("lets the search and replace rows shrink rather than pushing their buttons outside the rail", () => {
    expect(read("workbench.css")).toMatch(
      /\.pk-wb-search__fields\s*\{[^}]*display: grid;[^}]*grid-template-columns: minmax\(0, 1fr\);[^}]*min-width: 0;/,
    );
  });

  it("keeps the legacy mobile drawer's forced columns and named areas in sync without overriding them", () => {
    const css = read("skin-ui-subtraction.css");
    expect(css).toMatch(
      /@media \(max-width: 850px\) \{[\s\S]*?body\s+div\.shell\.shell--chat \{\s*grid-template-columns: minmax\(0, 1fr\);\s*grid-template-areas: "topbar" "content";/,
    );
    expect(css).toMatch(
      /:has\(\s*> head > link\[rel~="stylesheet"\]\[href\*="laolao-classic-shell.css"\]\s*\)\s*body\s+div\.shell\.shell--chat \{\s*grid-template-areas: "nav topbar" "nav content";\s*\}/,
    );
  });

  it("preserves day project chip ink and caret while leaving hover and other modes alone", () => {
    const css = read("boot/758-session-tools.css");
    expect(css).toContain(
      ':where(html[data-laolao-mode="project"]) .pinkie-chip--mode .pinkie-chip__caret { opacity:1 }',
    );
    expect(css).toContain(
      'html:not([data-pinkie-night]):not([data-theme="dark"]):not([data-laolao-mode="metre"]) .pinkie-chip--mode[data-value="default"]:not(.pinkie-baton):not(:hover):not(:focus-visible) { color:var(--pt-quiet) }',
    );
    expect(css).toContain(
      'html[data-laolao-mode="project"]:not([data-pinkie-night]):not([data-theme="dark"]) .pinkie-chip--mode[data-value="default"]:not(.pinkie-baton):not(:hover):not(:focus-visible) { color:var(--chat-text,var(--pt-quiet)) }',
    );
  });
});
