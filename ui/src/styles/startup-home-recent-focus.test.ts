import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const styles = ["base.css", "startup-home.css"]
  .map((file) => readFileSync(join(import.meta.dirname, file), "utf8"))
  .join("\n");
// A packaged page may still load this older rule after the native sheet.
const legacy = ".laolao-startup-home__item:focus-visible { outline: none; }";

function luminance(hex: string) {
  expect(hex).toMatch(/^#[a-f\d]{6}$/i);
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe("startup home recent row focus", () => {
  it.each(["light", "openknot-light", "dash-light", "dark", "openknot", "dash"])(
    "keeps a visible focus ring inside the scrolling list in %s",
    (theme) => {
      const frame = document.createElement("iframe");
      document.body.append(frame);
      try {
        const doc = frame.contentDocument!;
        const root = doc.documentElement;
        root.dataset.theme = theme;
        root.dataset.themeMode = theme.endsWith("light") ? "light" : "dark";
        root.dataset.laolaoStartupReady = "1";
        const sheet = doc.createElement("style");
        sheet.textContent = styles + "\n" + legacy;
        doc.head.append(sheet);
        doc.body.innerHTML = `
          <section class="laolao-startup-home__recent">
            <h3>继续之前的工作</h3>
            <button class="laolao-startup-home__item" type="button">示例一</button>
            <button class="laolao-startup-home__item" type="button">示例二</button>
          </section>`;
        const [first, second] = doc.querySelectorAll("button");
        first.focus();
        expect(first.matches(":focus-visible")).toBe(true);
        const style = frame.contentWindow!.getComputedStyle(first);
        // jsdom resolves the shorthand without expanding its longhands.
        expect(style.outline.toLowerCase().split(/\s+/)).toEqual(
          expect.arrayContaining(["2px", "solid", "currentcolor"]),
        );
        expect(style.outlineOffset).toBe("-2px");
        expect(style.color).toBe("var(--text-strong)");
        const ring = luminance(style.getPropertyValue("--text-strong").trim());
        const page = luminance(style.getPropertyValue("--bg").trim());
        const contrast = (Math.max(ring, page) + 0.05) / (Math.min(ring, page) + 0.05);
        expect(contrast).toBeGreaterThanOrEqual(3);
        expect(frame.contentWindow!.getComputedStyle(second).outline).not.toContain("solid");
      } finally {
        frame.remove();
      }
    },
  );
});
