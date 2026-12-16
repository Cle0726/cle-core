import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = ["base.css", "usage-capsule.css"]
  .map((file) => readFileSync(join(import.meta.dirname, file), "utf8"))
  .join("\n");

function rgb(value: string) {
  if (/^#[a-f\d]{6}$/i.test(value)) {
    return [1, 3, 5].map((i) => Number.parseInt(value.slice(i, i + 2), 16));
  }
  expect(value).toMatch(/^rgba?\([\d., ]+\)$/);
  return value
    .slice(value.indexOf("(") + 1, -1)
    .split(",")
    .map(Number);
}

function over(top: number[], base: number[], alpha = top[3] ?? 1) {
  return base.map((channel, i) => channel + (top[i] - channel) * alpha);
}

function luminance(channels: number[]) {
  const [r, g, b] = channels.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe("static usage totals on native headers", () => {
  it.each(["light", "openknot-light", "dash-light", "dark", "openknot", "dash"])(
    "keeps the counts and missing cache value readable in %s",
    (theme) => {
      const frame = document.createElement("iframe");
      document.body.append(frame);
      try {
        const doc = frame.contentDocument!;
        doc.documentElement.dataset.theme = theme;
        doc.documentElement.dataset.themeMode = theme.endsWith("light") ? "light" : "dark";
        const sheet = doc.createElement("style");
        sheet.textContent = css;
        doc.head.append(sheet);
        const computed = (el: Element) => frame.contentWindow!.getComputedStyle(el);

        for (const [header, surface] of [
          ["dashboard-header", "--bg"],
          ["chat-pane__header", "--panel"],
        ]) {
          const host = doc.createElement("div");
          host.className = header;
          doc.body.append(host);
          const row = doc.createElement("div");
          row.className = "laolao-usage";
          host.append(row);
          const backdrop = rgb(computed(host).getPropertyValue(surface).trim());
          const opacity = Number(computed(row).opacity);
          expect(opacity).toBe(0.88);
          for (const key of ["input", "output", "cacheRead", "cacheRead-na"]) {
            const chip = doc.createElement("span");
            chip.className = "laolao-usage__chip";
            chip.dataset.usageKey = key.split("-")[0];
            if (key === "cacheRead-na") {
              chip.classList.add("laolao-usage__chip--na");
            }
            row.append(chip);
            const style = computed(chip);
            // jsdom leaves a var() in the background shorthand unresolved.
            const token = /^var\((--[\w-]+)/.exec(style.background)?.[1];
            const fill = token ? style.getPropertyValue(token).trim() : style.backgroundColor;
            const tile = over(rgb(fill), backdrop);
            // Composite the entire group once, not its background and text separately.
            const bg = luminance(over(tile, backdrop, opacity));
            const fg = luminance(over(over(rgb(style.color), tile), backdrop, opacity));
            const ratio = (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
            expect.soft(ratio, header + "/" + key).toBeGreaterThanOrEqual(4.5);
          }
        }
      } finally {
        frame.remove();
      }
    },
  );
});
