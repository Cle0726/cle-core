// @vitest-environment jsdom
// K6-26 (#155, #727): detached sidebar declarations only, not session
// selection, animation, computed layout or the cascade across sheets.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sheet = new CSSStyleSheet();
sheet.replaceSync(readFileSync(join(import.meta.dirname, "sidebar-surface.css"), "utf8"));

const row = ".sidebar .sidebar-recent-session";
const active = `${row}--active`;
const bindings = {
  [active]: { background: "color-mix(in srgb, var(--panel) 86%, white)" },
  [`${row}::before`]: {
    content: '""',
    position: "absolute",
    left: "5px",
    top: "50%",
    width: "3px",
    height: "3px",
    "border-radius": "3px",
    background: "var(--accent)",
    opacity: "0",
  },
  [`${active}::before`]: { opacity: "1", height: "14px" },
  [`${active} .sidebar-recent-session__name`]: {
    "font-weight": "600",
    color: "var(--sb-ink-active, color-mix(in srgb, var(--accent) 45%, var(--text-strong)))",
  },
};

function normalize(value: string): string {
  return value.trim().replace(/^''$/, '""').replace(/\s+/g, " ").replace(/,\s*/g, ", ");
}

describe("sidebar-surface.css current row", () => {
  for (const [selector, properties] of Object.entries(bindings)) {
    it(`binds the row declarations directly to ${selector}`, () => {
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

it("restores native manager day contrast without targeting the legacy ID", () => {
  const nativeSheet = new CSSStyleSheet();
  nativeSheet.replaceSync(readFileSync(join(import.meta.dirname, "chat/sidebar.css"), "utf8"));
  const contrast = [...nativeSheet.cssRules].find(
    (rule) =>
      rule instanceof CSSStyleRule &&
      rule.selectorText.includes("[data-k6-sidebar-native].laolao-session-manager") &&
      rule.selectorText.includes(".laolao-group__label") &&
      rule.selectorText.includes(".pinkie-session-date"),
  );
  expect(contrast).toBeInstanceOf(CSSStyleRule);
  expect((contrast as CSSStyleRule).style.opacity).toBe("1");
  expect((contrast as CSSStyleRule).style.getPropertyPriority("opacity")).toBe("");
});
