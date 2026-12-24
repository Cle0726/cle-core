import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const base = readFileSync(join(import.meta.dirname, "../base.css"), "utf8");
const rich = readFileSync(join(import.meta.dirname, "rich.css"), "utf8");
// Packaged clients can load the old declaration on either side of the native sheet.
const legacy = "html:not(#p1):not(#p2):not(#p3) .chat-text .pk-math.is-error {color: #c2412d}";

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe("raw TeX after a failed formula render", () => {
  // grouped.css uses --bg in light mode and --card by default. Also check
  // representative assistant bubble samples over the pink and night wallpapers.
  it.each([
    { theme: "dark", mode: "", night: false },
    { theme: "openknot", mode: "dark", night: false },
    { theme: "dash", mode: "dark", night: true },
    { theme: "light", mode: "light", night: false },
    { theme: "openknot-light", mode: "light", night: false },
    { theme: "dash-light", mode: "light", night: false },
    { theme: "dark", mode: "", night: true },
  ])("keeps the error text readable in $theme (night: $night)", ({ theme, mode, night }) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const root = doc.documentElement;
      root.dataset.theme = theme;
      if (mode) {
        root.dataset.themeMode = mode;
      }
      root.toggleAttribute("data-pinkie-night", night);
      const sheet = doc.createElement("style");
      sheet.textContent = [base, ".chat-text { color: #123456 }", legacy, rich, legacy].join("\n");
      doc.head.append(sheet);
      doc.body.innerHTML = `
        <div class="chat-text">
          <span class="pk-math is-error" data-pk-done>\\frac{a}</span>
          <span class="pk-math pk-math--display is-error" data-pk-done>\\frac{a}</span>
          <div class="pk-math pk-math--block is-error" data-pk-done>\\frac{a}</div>
          <span class="pk-math is-error">\\frac{a}</span>
          <span class="pk-math" data-pk-done>b+1</span>
          <span class="is-error">Other error</span>
        </div>`;
      const computed = (el: Element) => frame.contentWindow!.getComputedStyle(el);
      const light = mode === "light";
      const native = computed(root)
        .getPropertyValue(light ? "--bg" : "--card")
        .trim();
      for (const node of doc.querySelectorAll(".pk-math.is-error")) {
        const { color, backgroundColor } = computed(node);
        expect(backgroundColor).toBe("rgba(0, 0, 0, 0)");
        expect(color).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
        const ink = luminance(color.slice(4, -1).split(", ").map(Number));
        for (const surface of [native, light ? "#efb7ce" : "#2a241e"]) {
          expect(surface).toMatch(/^#[\da-f]{6}$/i);
          const bg = luminance([1, 3, 5].map((i) => Number.parseInt(surface.slice(i, i + 2), 16)));
          const ratio = (Math.max(ink, bg) + 0.05) / (Math.min(ink, bg) + 0.05);
          expect(ratio, color + " on " + surface).toBeGreaterThanOrEqual(4.5);
        }
      }
      for (const node of doc.querySelectorAll(".chat-text > :not(.pk-math.is-error)")) {
        expect(computed(node).color).toBe("rgb(18, 52, 86)");
      }
    } finally {
      frame.remove();
    }
  });
});

describe("hidden capability fields", () => {
  it.each([false, true])("keeps hidden controls out of layout in night mode %s", (night) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      doc.documentElement.toggleAttribute("data-pinkie-night", night);
      const sheet = doc.createElement("style");
      sheet.textContent = [
        rich,
        "#laolao-user-settings .pk-cap { display: block; }",
        "#laolao-user-settings .pk-cap .pk-cap__when { display: grid; }",
      ].join("\n");
      doc.head.append(sheet);
      doc.body.innerHTML = `
        <div id="laolao-user-settings">
          <section id="cap-root" class="pk-cap" hidden>
            <div class="pk-cap__when">hidden section</div>
          </section>
          <section class="pk-cap">
            <div id="cap-hidden" class="pk-cap__when" hidden>hidden field</div>
            <div id="cap-visible" class="pk-cap__when">visible field</div>
          </section>
        </div>`;
      const display = (id: string) =>
        frame.contentWindow!.getComputedStyle(doc.getElementById(id)!).display;
      expect(display("cap-root")).toBe("none");
      expect(display("cap-hidden")).toBe("none");
      expect(display("cap-visible")).toBe("grid");
    } finally {
      frame.remove();
    }
  });
});
