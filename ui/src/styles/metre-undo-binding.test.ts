// @vitest-environment jsdom
// K6-26 (#595 via #730): inspect top-level CSSOM declarations without
// mounting the sheet, activating controls, or inferring pixel geometry.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sheet = new CSSStyleSheet();
sheet.replaceSync(readFileSync(join(import.meta.dirname, "metre-undo.css"), "utf8"));

const toast = "html[data-laolao-mode=metre]:not(#_mu) .pinkie-archive-undo";
const button = `${toast} button`;
const bindings = {
  [toast]: {
    bottom: "176px",
    border: "1px solid var(--metre-line)",
    "border-radius": "6px",
    background: "var(--metre-surface)",
    color: "var(--metre-text)",
    "box-shadow": "var(--metre-pop-shadow)",
  },
  [button]: { "border-radius": "4px", color: "var(--metre-cobalt)" },
  [`${button}:hover`]: { background: "var(--metre-hover)" },
  [`${button}:disabled`]: { color: "var(--metre-muted)", cursor: "default" },
  [`${button}:focus-visible`]: {
    outline: "2px solid var(--metre-cobalt)",
    "outline-offset": "1px",
  },
};

function normalize(selector: string): string {
  return selector
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\[data-laolao-mode=(?:"metre"|'metre')\]/g, "[data-laolao-mode=metre]");
}

describe("metre-undo.css property bindings", () => {
  for (const [selector, properties] of Object.entries(bindings)) {
    it(`binds the expected declarations directly to ${selector}`, () => {
      const styles = Array.from(sheet.cssRules).flatMap((rule) =>
        rule instanceof CSSStyleRule && normalize(rule.selectorText) === selector
          ? [rule.style]
          : [],
      );
      for (const [property, expected] of Object.entries(properties)) {
        const values = styles.map((style) => style.getPropertyValue(property)).filter(Boolean);
        expect(values, property).toStrictEqual([expected]);
      }
    });
  }
});
