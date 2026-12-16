// @vitest-environment jsdom
// K6-15 (#596): direct top-level bindings only. Do not mount the sheet or
// model inheritance, the full cascade, browser layout, or rendered colors.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sheet = new CSSStyleSheet();
sheet.replaceSync(readFileSync(join(import.meta.dirname, "metre-plan.css"), "utf8"));
const rules = Array.from(sheet.cssRules).filter(
  (rule): rule is CSSStyleRule => rule instanceof CSSStyleRule,
);

const cardBindings = [
  "--pk-fg: var(--metre-text, #1b1a18)",
  "--pk-mute: color-mix(in srgb, var(--metre-muted, #77736b) 88%, #000)",
  "--pk-faint: var(--metre-line-strong, #d3d0c8)",
  "--pk-panel: var(--metre-card, #ffffff)",
  "--pk-chip: var(--metre-hover, #efede8)",
  "--pk-hover: var(--metre-hover, #efede8)",
  "--pk-accent: var(--metre-cobalt, #2f4bb0)",
  "--pk-accent-ink: var(--metre-cobalt, #2f4bb0)",
  "--pk-on: var(--metre-cobalt-soft, rgba(47, 75, 176, 0.1))",
  "--pk-on-line: color-mix(in srgb, var(--metre-cobalt, #2f4bb0) 45%, transparent)",
  "--pk-good: var(--metre-cobalt, #2f4bb0)",
  "--pk-solid: var(--metre-card, #ffffff)",
  "--pk-shadow: 0 0 0 0 transparent",
  "border-radius: 10px",
  "font-family: var(--metre-sans, sans-serif)",
];
const nightMute = "--pk-mute: color-mix(in srgb, var(--metre-muted, #918d84) 86%, #fff)";

// Keep both matching mute declarations at night, even if their order changes.
function bindings(node: Element): string[] {
  const result: string[] = [];
  for (const rule of rules) {
    if (!node.matches(rule.selectorText)) {
      continue;
    }
    for (const key of Array.from(rule.style)) {
      if (key.startsWith("--pk-") || key === "border-radius" || key === "font-family") {
        const value = rule.style
          .getPropertyValue(key)
          .trim()
          .replace(/\s+/g, " ")
          .replace(/\s*,\s*/g, ", ")
          .replace(/#[\da-f]{3,8}\b/gi, (hex) => hex.toLowerCase());
        result.push(`${key}: ${value}`);
      }
    }
  }
  return result.toSorted();
}

const markers = [
  ["light", false],
  ["dark", false],
  ["light", true],
  ["dark", true],
] as const;

for (const mode of ["metre", "chat", "project", "thinking", "learning", "unrestricted"]) {
  describe(`metre-plan.css in ${mode}`, () => {
    for (const [theme, pinkieNight] of markers) {
      it(`binds the card, head and label for theme=${theme}, pinkie-night=${pinkieNight}`, () => {
        const doc = document.implementation.createHTMLDocument();
        const root = doc.documentElement;
        root.setAttribute("data-laolao-mode", mode);
        root.setAttribute("data-theme", theme);
        root.toggleAttribute("data-pinkie-night", pinkieNight);

        const card = doc.body.appendChild(doc.createElement("section"));
        card.className = "pk-plan";
        const head = card.appendChild(doc.createElement("button"));
        head.className = "pk-plan__head";
        const label = head.appendChild(doc.createElement("span"));
        label.className = "pk-plan__label";
        const other = doc.body.appendChild(doc.createElement("section"));
        other.className = "pk-plan-preview";

        const metre = mode === "metre";
        const night = theme === "dark" || pinkieNight;
        const expected = night ? [...cardBindings, nightMute] : cardBindings;
        expect(bindings(card), "card").toEqual(metre ? expected.toSorted() : []);
        expect(bindings(head), "head").toEqual(metre ? ["border-radius: 10px"] : []);
        expect(bindings(label), "label").toEqual(metre ? ["border-radius: 4px"] : []);
        expect(bindings(other), "non-card").toEqual([]);
      });
    }
  });
}
