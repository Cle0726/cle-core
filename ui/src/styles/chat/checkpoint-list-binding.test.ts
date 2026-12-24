// @vitest-environment jsdom
// K6-16 (#502, #665 via #780): detached list declarations only.
// No mounted dialog, file entries, computed layout or contrast claims.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sheet = new CSSStyleSheet();
sheet.replaceSync(readFileSync(join(import.meta.dirname, "checkpoint.css"), "utf8"));

const row = ".pinkie-ckpt-file";
const note = `.pinkie-ckpt-modal ${row}__note`;
const bindings = {
  ".pinkie-ckpt-groups": { display: "grid", "max-height": "min(46vh, 360px)", overflow: "auto" },
  [row]: { display: "flex", "min-width": "0" },
  [`.pinkie-ckpt-modal ${row}__path`]: {
    flex: "0 1 auto",
    "min-width": "0",
    overflow: "hidden",
    "text-overflow": "ellipsis",
    "white-space": "nowrap",
  },
  [note]: {
    flex: "0 0 auto",
    "margin-left": "auto",
    color: "rgb(118, 80, 100)",
  },
  [`html[data-pinkie-night] ${note}`]: { color: "rgb(196, 175, 187)" },
  [`html[data-laolao-mode="metre"] ${note}`]: { color: "var(--metre-muted, #77736b)" },
};

function normalize(value: string): string {
  return value
    .trim()
    .replace(/^0px$/, "0")
    .replace(/currentcolor/gi, "currentcolor");
}

describe("checkpoint.css list bindings", () => {
  for (const [selector, properties] of Object.entries(bindings)) {
    it(`binds the list declarations directly to ${selector}`, () => {
      const styles = Array.from(sheet.cssRules).flatMap((rule) =>
        rule instanceof CSSStyleRule && rule.selectorText.trim().replace(/\s+/g, " ") === selector
          ? [rule.style]
          : [],
      );
      for (const [property, expected] of Object.entries(properties)) {
        const values = styles
          .map((style) => normalize(style.getPropertyValue(property)))
          .filter(Boolean);
        expect(values, property).toStrictEqual([expected]);
      }
    });
  }
});
