// @vitest-environment jsdom
// K6-15d (#89, #175, #591): inspect detached CSSOM declarations only.
// No image, overlay, computed cascade or pixel measurements.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sheet = new CSSStyleSheet();
sheet.replaceSync(readFileSync(join(import.meta.dirname, "image-viewer.css"), "utf8"));

function compact(text: string): string {
  return text
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\( /g, "(")
    .replace(/ \)/g, ")")
    .replace(/ ?, ?/g, ", ");
}

function declarations(selector: string, property: string): string[] {
  return Array.from(sheet.cssRules).flatMap((rule) => {
    if (!(rule instanceof CSSStyleRule) || compact(rule.selectorText) !== selector) {
      return [];
    }
    const value = compact(rule.style.getPropertyValue(property));
    return value ? [value] : [];
  });
}

describe("image-viewer.css declaration bindings", () => {
  const viewer = ".laolao-image-viewer";
  const metre = 'html[data-laolao-mode="metre"]';

  it("binds the topbar offset to top on the direct child close button", () => {
    const close = `${viewer}__close`;
    expect(declarations(close, "position")).toStrictEqual(["fixed"]);
    expect(declarations(`${viewer} > ${close}`, "top")).toStrictEqual([
      "calc(var(--shell-topbar-height, 44px) + 12px)",
    ]);
  });

  it("bounds the image in both dimensions without cropping it", () => {
    const image = `${viewer}__image`;
    expect(declarations(image, "max-width")).toStrictEqual(["min(94vw, 1500px)"]);
    expect(declarations(image, "max-height")).toStrictEqual(["88vh"]);
    expect(declarations(image, "object-fit")).toStrictEqual(["contain"]);
  });

  it("binds the default Metre scrim to the text mix", () => {
    expect(declarations(`${metre} ${viewer}`, "background")).toStrictEqual([
      "color-mix(in srgb, var(--metre-text, var(--text-strong)) 48%, transparent)",
    ]);
  });

  it("binds the darker background mix to all three Metre night markers", () => {
    const night = ':is([data-pinkie-night], [data-theme="dark"], [data-theme-mode="dark"])';
    expect(declarations(`${metre}${night} ${viewer}`, "background")).toStrictEqual([
      "color-mix(in srgb, color-mix(in srgb, var(--metre-bg, var(--bg)) 60%, #000) 72%, transparent)",
    ]);
  });
});
