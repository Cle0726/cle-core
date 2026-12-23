// @vitest-environment jsdom
// K6-27: the bundled skin's wallpaper tokens, not the product cascade or image pixels.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SKIN_MODES, SKIN_WALLPAPERS } from "./skin-catalog.ts";

const property = "--laolao-wallpaper-image";
const themes = ["light", "dark", "pinkie-night"] as const;
// The bundled CSS lives in /assets; resolve catalog names to Product's same-origin root.
const runtimeWallpaper = (skin: (typeof SKIN_MODES)[number]) =>
  "/" + SKIN_WALLPAPERS[skin].replace(/^\.\//, "");

// Parse without attaching the stylesheet. Only replay its top-level custom
// property on a blank document; no background, image or animation is applied.
function wallpaperRules(css: string): string {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  const rules: string[] = [];
  for (const rule of Array.from(sheet.cssRules)) {
    if (rule instanceof CSSStyleRule) {
      const value = rule.style.getPropertyValue(property);
      if (value) {
        rules.push(`${rule.selectorText} { ${property}: ${value}; }`);
      }
    }
  }
  return rules.join("\n");
}

function mismatches(css: string): string[] {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const view = frame.contentWindow;
    if (!view) {
      throw new Error("Missing blank document");
    }
    const doc = view.document;
    const root = doc.documentElement;
    const style = doc.createElement("style");
    style.textContent = wallpaperRules(css);
    doc.head.append(style);
    const failures: string[] = [];
    for (const theme of themes) {
      const mode = theme === "dark" ? "dark" : "light";
      root.setAttribute("data-theme", mode);
      root.setAttribute("data-theme-mode", mode);
      root.toggleAttribute("data-pinkie-night", theme === "pinkie-night");
      for (const skin of SKIN_MODES) {
        root.setAttribute("data-laolao-mode", skin);
        const path = runtimeWallpaper(skin);
        const expected = new Set([`url(${path})`, `url("${path}")`, `url('${path}')`]);
        for (const element of [root, doc.body]) {
          const actual = view.getComputedStyle(element).getPropertyValue(property).trim();
          if (!expected.has(actual)) {
            failures.push(`${theme}/${skin}/${element.localName}: ${actual || "unset"}`);
          }
        }
      }
    }
    return failures;
  } finally {
    frame.remove();
  }
}

describe("K6-27 wallpaper catalog and skin-theme.css", () => {
  it("matches the six root and body values in light and both night-marker fixtures", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const css = readFileSync(resolve(here, "../../styles/skin-theme.css"), "utf8");
    expect(mismatches(css)).toEqual([]);
  });

  const base = `html[data-theme] { ${property}: url(/laolao-wallpaper.png); }`;
  const byMode = SKIN_MODES.filter((mode) => mode !== "metre")
    .map(
      (mode) => `html[data-laolao-mode="${mode}"] { ${property}: url(${runtimeWallpaper(mode)}); }`,
    )
    .join("\n");

  it("ignores a commented base and detects the missing fallback only for Metre", () => {
    expect(mismatches(`/* ${base} */ ${byMode}`)).toEqual(
      themes.flatMap((theme) => [`${theme}/metre/html: unset`, `${theme}/metre/body: unset`]),
    );
  });

  it("distinguishes a crossed mode from overrides scoped to either night marker", () => {
    const failures = mismatches(`
      ${base}
      ${byMode}
      html[data-laolao-mode="project"] { ${property}: url(/laolao-wallpaper-learning.png); }
      html[data-theme-mode="dark"][data-laolao-mode="metre"] body { ${property}: none; }
      html[data-pinkie-night][data-laolao-mode="metre"] { ${property}: none; }
    `);
    expect(failures.map((row) => row.split(":")[0])).toEqual([
      "light/project/html",
      "light/project/body",
      "dark/project/html",
      "dark/project/body",
      "dark/metre/body",
      "pinkie-night/project/html",
      "pinkie-night/project/body",
      "pinkie-night/metre/html",
      "pinkie-night/metre/body",
    ]);
  });
});
