import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = ["base.css", "chat/split-view.css", "learning-reminder.css"]
  .map((file) => readFileSync(join(import.meta.dirname, file), "utf8"))
  .join("\n");

function rgb(value: string) {
  if (/^#[\da-f]{6}$/i.test(value)) {
    return [1, 3, 5].map((i) => Number.parseInt(value.slice(i, i + 2), 16));
  }
  expect(value).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
  return value.slice(4, -1).split(", ").map(Number);
}

function luminance(channels: number[]) {
  const [r, g, b] = channels.map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe("learning header countdown", () => {
  it.each([
    ["default", "light"],
    ["default", "dark"],
    ["openknot-light", "light"],
    ["openknot", "dark"],
    ["dash-light", "light"],
    ["dash", "dark"],
    ["classic", "dark"],
  ])("keeps fresh and stale small text readable on %s / %s", (theme, mode) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const root = doc.documentElement;
      root.dataset.laolaoMode = "learning";
      root.dataset.laolaoClassicShell = "1";
      root.dataset.theme = theme;
      root.dataset.themeMode = mode;
      if (theme === "classic") {
        root.toggleAttribute("data-pinkie-night", true);
        const link = doc.createElement("link");
        link.rel = "stylesheet";
        link.href = "/laolao-classic-shell.css?v=fixture";
        doc.head.append(link);
      }
      const sheet = doc.createElement("style");
      sheet.textContent = css;
      doc.head.append(sheet);
      doc.body.innerHTML = `
        <div class="chat-pane__header pinkie-learning-reminder-host">
          <div class="pinkie-learning-reminder" id="pinkie-learning-reminder" role="status">
            <span class="pinkie-learning-reminder__exam" data-nearest="true">
              <span class="pinkie-learning-reminder__name">甲</span>
              <b class="pinkie-learning-reminder__days">3</b>
              <span class="pinkie-learning-reminder__unit">天</span>
            </span>
            <span class="pinkie-learning-reminder__exam" data-nearest="false">
              <b class="pinkie-learning-reminder__days">12</b>
            </span>
          </div>
        </div>`;
      const line = doc.getElementById("pinkie-learning-reminder")!;
      const computed = (element: Element) => frame.contentWindow!.getComputedStyle(element);
      // Classic rgba(255, 252, 253, .86) on black, rounded down per channel.
      const panel = theme === "classic" ? "#dbd8d9" : computed(root).getPropertyValue("--panel");
      const bg = rgb(panel);
      const [name, nearest, unit, other] = line.querySelectorAll(
        ".pinkie-learning-reminder__exam > *",
      );
      const measure = (stale: boolean) => {
        line.dataset.stale = String(stale);
        const opacity = Number(computed(line).opacity);
        return [nearest, name, unit, other].map((element) => {
          const style = computed(element);
          // jsdom preserves var() in computed color.
          const token = /^var\((--[\w-]+)/.exec(style.color);
          const ink = rgb(token ? style.getPropertyValue(token[1]) : style.color);
          const alpha =
            Number(style.opacity) * Number(computed(element.parentElement!).opacity) * opacity;
          const fg = ink.map((c, i) => bg[i] + (c - bg[i]) * alpha);
          const [a, b] = [luminance(fg), luminance(bg)].toSorted((x, y) => x - y);
          const ratio = (b + 0.05) / (a + 0.05);
          expect(ratio, element.className).toBeGreaterThanOrEqual(4.5);
          return { ratio, ink };
        });
      };
      const stale = measure(true);
      const fresh = measure(false);
      const [red, green, blue] = fresh[0].ink;
      expect(red).toBeGreaterThan(blue);
      expect(blue).toBeGreaterThan(green);
      expect(fresh[0].ink).not.toEqual(fresh[3].ink);
      for (const [index, sample] of stale.entries()) {
        expect(sample.ratio).toBeLessThan(fresh[index].ratio);
      }
    } finally {
      frame.remove();
    }
  });
});
