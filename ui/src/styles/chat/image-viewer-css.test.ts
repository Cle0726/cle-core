import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "image-viewer.css"), "utf8");
// Comments dropped and whitespace collapsed, so selectors match however oxfmt wraps them.
const code = css
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\s+/g, " ")
  .replace(/\(\s+/g, "(")
  .replace(/\s+\)/g, ")");

function ruleBody(selector: string): string {
  const start = code.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return code.slice(start, code.indexOf("}", start));
}

describe("image-viewer.css", () => {
  it("keeps the close button below the topbar so it never covers its buttons", () => {
    // Child selector outranks the bare `.laolao-image-viewer__close { top: 18px }` that the
    // runtime skin-theme.css and the legacy laolao-theme.css still ship.
    const body = ruleBody(".laolao-image-viewer > .laolao-image-viewer__close");
    expect(body).toMatch(/top:\s*calc\(var\(--shell-topbar-height,\s*44px\)\s*\+\s*12px\)/);
  });

  it("darkens the Metre night scrim from --metre-bg instead of washing it with --metre-text", () => {
    const body = ruleBody(
      'html[data-laolao-mode="metre"]:is([data-pinkie-night], [data-theme="dark"], [data-theme-mode="dark"]) .laolao-image-viewer',
    );
    expect(body).toContain("var(--metre-bg, var(--bg))");
    expect(body).not.toContain("--metre-text");
  });

  it("uses no forced overrides or host-context selectors", () => {
    expect(code).not.toMatch(/!important/);
    expect(code).not.toContain(":host-context(");
  });
});
