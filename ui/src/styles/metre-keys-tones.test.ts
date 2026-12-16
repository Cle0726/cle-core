// @vitest-environment jsdom
// K6-26 (#226): detached declarations for a given tone, not the state
// source, computed colors, text metrics or the full cascade.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sheet = new CSSStyleSheet();
sheet.replaceSync(readFileSync(join(import.meta.dirname, "metre-keys.css"), "utf8"));

const segment = 'html[data-laolao-mode="metre"] .pk-bs__seg';
// null: leave the idle square fallback and the default OK text intact.
const bindings = {
  [segment]: {
    background: "var(--bs-chip)",
    color: "var(--bs-ink)",
    "white-space": "nowrap",
    "--bs-sq": null,
  },
  [`${segment} > i`]: { background: "var(--bs-sq, var(--bs-off))" },
  [`${segment}[data-tone="ok"]`]: { "--bs-sq": "var(--bs-ok)", color: null },
  [`${segment}[data-tone="run"]`]: { "--bs-sq": "var(--bs-run)", color: "var(--bs-run-t)" },
  [`${segment}[data-tone="wait"]`]: { "--bs-sq": "var(--bs-wait)", color: "var(--bs-wait-t)" },
  [`${segment}[data-tone="fail"]`]: {
    "--bs-sq": "var(--bs-fail)",
    color: "var(--bs-fail-t)",
    "border-color": "var(--bs-fail)",
  },
  [`${segment} > span`]: {
    "min-width": "0",
    overflow: "hidden",
    "text-overflow": "ellipsis",
    "line-height": "16px",
  },
};

function normalizeSelector(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, " ")
    .replace(/ ?> ?/g, " > ")
    .replaceAll("'", '"')
    .replace(/[=]([a-z]+)\]/g, '="$1"]');
}

describe("metre-keys.css segment tones", () => {
  for (const [selector, properties] of Object.entries(bindings)) {
    it(`binds the segment declarations directly to ${selector}`, () => {
      const styles = Array.from(sheet.cssRules).flatMap((rule) =>
        rule instanceof CSSStyleRule && normalizeSelector(rule.selectorText) === selector
          ? [rule.style]
          : [],
      );
      for (const [property, expected] of Object.entries(properties)) {
        const values = styles
          .map((style) =>
            style.getPropertyValue(property).trim().replace(/^0px$/, "0").replace(/,\s*/g, ", "),
          )
          .filter(Boolean);
        expect(values, property).toStrictEqual(expected === null ? [] : [expected]);
      }
    });
  }
});
