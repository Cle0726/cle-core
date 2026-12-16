import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = ["base.css", "chat-usage.css"]
  .map((file) => readFileSync(join(import.meta.dirname, file), "utf8"))
  .join("\n");

function rgb(value: string) {
  if (/^#[a-f\d]{6}$/i.test(value)) {
    return [1, 3, 5].map((index) => Number.parseInt(value.slice(index, index + 2), 16));
  }
  const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(value);
  if (!match) {
    throw new Error("Expected an opaque sRGB color, got " + value);
  }
  return match.slice(1).map(Number);
}

function inkColor(style: CSSStyleDeclaration) {
  // jsdom may preserve the original var() expression in computed colors.
  const token = /^var\((--[\w-]+),\s*(#[a-f\d]+)\)$/i.exec(style.color);
  return rgb(token ? style.getPropertyValue(token[1]).trim() || token[2] : style.color);
}

function luminance(channels: number[]) {
  const [r, g, b] = channels.map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function withLine(
  theme: string,
  check: (root: HTMLElement, style: () => CSSStyleDeclaration) => void,
) {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const root = doc.documentElement;
    root.dataset.theme = theme;
    root.dataset.themeMode = theme.endsWith("light") ? "light" : "dark";
    root.dataset.laolaoMode = "chat";
    const sheet = doc.createElement("style");
    sheet.textContent = css;
    doc.head.append(sheet);
    const line = doc.createElement("span");
    line.className = "pk-chat-usage-line";
    line.textContent = "1 / 2";
    doc.body.append(line);
    check(root, () => frame.contentWindow!.getComputedStyle(line));
  } finally {
    frame.remove();
  }
}

describe("static per-reply usage on the native page background", () => {
  it.each(["light", "openknot-light", "dash-light", "dark", "openknot", "dash"])(
    "meets small-text contrast at rest in %s",
    (theme) => {
      withLine(theme, (root, style) => {
        // Night mode can override the dark theme's muted color even without a custom token.
        const variants = root.dataset.themeMode === "dark" ? [false, true] : [false];
        for (const night of variants) {
          root.toggleAttribute("data-pinkie-night", night);
          const line = style();
          const ink = inkColor(line);
          // The footer sits on the page, outside the assistant bubble.
          const backdrop = rgb(line.getPropertyValue("--bg").trim());
          const opacity = Number(line.opacity);
          expect(opacity).toBeGreaterThan(0);
          expect(opacity).toBeLessThan(1);
          const fg = luminance(
            backdrop.map((channel, i) => channel + (ink[i] - channel) * opacity),
          );
          const bg = luminance(backdrop);
          const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
          expect.soft(ratio, night ? "night" : "native").toBeGreaterThanOrEqual(4.5);
        }
      });
    },
  );

  it("preserves native and night ink overrides and excludes Metre", () => {
    withLine("light", (root, style) => {
      root.style.setProperty("--muted", "#123456");
      root.style.setProperty("--n-muted", "#abcdef");
      expect(inkColor(style())).toEqual([18, 52, 86]);
      root.dataset.pinkieNight = "";
      expect(inkColor(style())).toEqual([171, 205, 239]);
      root.dataset.laolaoMode = "metre";
      expect(Number(style().opacity || "1")).toBe(1);
      delete root.dataset.pinkieNight;
      expect(Number(style().opacity || "1")).toBe(1);
    });
  });
});
