// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Check the real wrap selectors against an inert document, not the PR controller.
const sheet = new CSSStyleSheet();
sheet.replaceSync(readFileSync(join(import.meta.dirname, "metre-pr.css"), "utf8"));
const wraps = Array.from(sheet.cssRules).filter(
  (rule): rule is CSSStyleRule =>
    rule instanceof CSSStyleRule && rule.style.overflowWrap === "anywhere",
);

function allowsWrap(part: string, mode = "metre") {
  const doc = document.implementation.createHTMLDocument();
  doc.documentElement.dataset.laolaoMode = mode;
  doc.body.className = "pk-mpr";
  const node = doc.createElement("span");
  node.className = `pk-mpr__${part}`;
  doc.body.append(node);
  return wraps.some((rule) => node.matches(rule.selectorText));
}

describe("Native Metre review text reflow", () => {
  it.each(["msg", "meta", "ftext", "phase"])("breaks unspaced text in %s only in Metre", (part) => {
    expect(allowsWrap(part)).toBe(true);
    expect(allowsWrap(part, "classic")).toBe(false);
  });

  it("retains file wrapping without widening the rule to controls", () => {
    expect(allowsWrap("file")).toBe(true);
    for (const control of ["btn", "pick", "body", "step"]) {
      expect(allowsWrap(control)).toBe(false);
    }
  });
});
