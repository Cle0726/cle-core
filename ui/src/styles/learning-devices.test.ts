// Static teaching diagram only: no renderer, device or event handlers.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "learning-devices.css"), "utf8");

describe("teaching diagram captions", () => {
  let style: HTMLStyleElement;
  let diagram: HTMLElement;

  beforeEach(() => {
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    diagram = document.createElement("section");
    diagram.className = "pld-memory";
    document.body.append(diagram);
  });

  afterEach(() => {
    diagram.remove();
    style.remove();
  });

  it("uses the darker daytime caption ink without making the diagram a container", () => {
    const card = getComputedStyle(diagram);
    expect(card.getPropertyValue("--pld-muted").trim()).toBe("#786079");
    expect(card.containerType).not.toBe("inline-size");
    for (const selector of [".pld-hint", ".pld-memory-row small", ".pld-memory-detail"]) {
      const rule = Array.from(style.sheet!.cssRules).find(
        (entry): entry is CSSStyleRule =>
          "selectorText" in entry && entry.selectorText === selector,
      );
      expect(rule?.style.color).toBe("var(--pld-muted)");
    }
  });

  it.each([
    ["data-theme-mode", "dark"],
    ["data-pinkie-night", ""],
  ])("keeps the separate night ink for %s", (attribute, value) => {
    const root = document.documentElement;
    const previous = root.getAttribute(attribute);
    try {
      root.setAttribute(attribute, value);
      expect(getComputedStyle(diagram).getPropertyValue("--pld-muted").trim()).toBe("#b4a0bc");
    } finally {
      if (previous === null) {
        root.removeAttribute(attribute);
      } else {
        root.setAttribute(attribute, previous);
      }
    }
  });
});
