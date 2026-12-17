import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const styles = ["chat/rich.css", "workbench-notebook.css"]
  .map((file) => readFileSync(join(import.meta.dirname, file), "utf8"))
  .join("\n");
// In packaged builds the original one-class rules can arrive after the native sheet.
const legacy = `
  .pk-nb-sub, .pk-nb-count, .pk-nb-meta { color: var(--pk-mute); }
  .pk-nb-warn { color: #b4453c; }
`;

function composite(ink: string, background: number[]) {
  expect(ink).toMatch(/^rgba?\(/);
  const [r, g, b, alpha = 1] = ink.match(/[\d.]+/g)!.map(Number);
  return [r, g, b].map((v, i) => v * alpha + background[i] * (1 - alpha));
}

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe.each(["day", "night"])("workbench notebook captions (%s)", (theme) => {
  it.each(["sub", "count", "meta", "warn"])("keeps %s readable on the notebook panel", (key) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const night = theme === "night";
      doc.documentElement.toggleAttribute("data-pinkie-night", night);
      const sheet = doc.createElement("style");
      sheet.textContent = styles + "\n" + legacy;
      doc.head.append(sheet);
      const host = doc.createElement("div");
      host.className = "pk-nb-host";
      const caption = doc.createElement("span");
      caption.className = "pk-nb-" + key;
      host.append(caption);
      doc.body.append(host);

      const panel = frame.contentWindow!.getComputedStyle(host);
      const style = frame.contentWindow!.getComputedStyle(caption);
      // jsdom does not expand the day background shorthand or var() in color.
      const bg = night
        ? composite(panel.backgroundColor, [0, 0, 0])
        : composite(panel.getPropertyValue("--pk-panel"), [245, 245, 245]);
      const color = style.color.startsWith("var(--pk-mute")
        ? style.getPropertyValue("--pk-mute")
        : style.color;
      const text = luminance(composite(color, bg));
      const paper = luminance(bg);
      expect(
        (Math.max(text, paper) + 0.05) / (Math.min(text, paper) + 0.05),
      ).toBeGreaterThanOrEqual(4.5);
    } finally {
      frame.remove();
    }
  });
});
