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
  const dayScope =
    'html:not([data-laolao-plain-composer]):not([data-r2-off]):not([data-pinkie-night]):not([data-theme-mode="dark"]):not([data-theme="dark"]):not([data-laolao-mode="metre"]) .sidebar [data-k6-sidebar-native].laolao-session-manager';
  const contrast = [...nativeSheet.cssRules].filter(
    (rule): rule is CSSStyleRule =>
      rule instanceof CSSStyleRule &&
      rule.selectorText.replace(/\s+/g, "").startsWith(dayScope.replace(/\s+/g, "")) &&
      rule.style.getPropertyValue("color").trim() === "var(--sb-muted)",
  );
  expect(contrast).toHaveLength(2);
  const targets = [
    ".laolao-group__label",
    ".laolao-group__count",
    ".pinkie-session-date",
    ".pinkie-session-time",
  ];
  for (const target of targets) {
    expect(contrast.filter((rule) => rule.selectorText.includes(target))).toHaveLength(1);
  }
  for (const rule of contrast) {
    expect(rule.selectorText).not.toContain("#laolao-session-manager");
    expect(rule.style.opacity).toBe("1");
    expect(rule.style.getPropertyPriority("color")).toBe("");
    expect(rule.style.getPropertyPriority("opacity")).toBe("");
  }
});

it("keeps native day contrast out of the Product Metre ordinary-night fingerprint", () => {
  const nativeSheet = new CSSStyleSheet();
  nativeSheet.replaceSync(
    ["chat/sidebar.css", "metre-contrast.css"]
      .map((file) => readFileSync(join(import.meta.dirname, file), "utf8"))
      .join("\n"),
  );
  // Mirror the existing Product C7 fingerprint, including its broad substring matching.
  const ordinaryNight = [...nativeSheet.cssRules].filter((rule) => {
    if (!(rule instanceof CSSStyleRule)) {
      return false;
    }
    const selector = rule.selectorText;
    if (
      !/data-laolao-mode=["']?metre["']?/.test(selector) ||
      !/data-theme=["']?dark["']?/.test(selector)
    ) {
      return false;
    }
    return (
      (Boolean(rule.style.getPropertyValue("--sb-ink").trim()) &&
        Boolean(rule.style.getPropertyValue("--sb-ink-active").trim())) ||
      [
        ".pinkie-session-date",
        ".pinkie-session-time",
        ".laolao-group__label",
        ".laolao-group__count",
      ].every((name) => selector.includes(name))
    );
  });
  expect(ordinaryNight).toHaveLength(2);
});
