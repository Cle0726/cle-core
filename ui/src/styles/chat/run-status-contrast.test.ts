/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "run-status.css"), "utf8");

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// The glass is translucent. Check the actual stops over the least favorable
// backdrop: black behind dark daytime ink, white behind light nighttime ink.
function checkInk(ink: string, background: string, dark: boolean) {
  const sample = document.createElement("span").style;
  sample.color = ink;
  expect(sample.color).toMatch(/^rgb\(/);
  const fg = luminance(Array.from(sample.color.matchAll(/\d+/g), (match) => Number(match[0])));
  const stops = Array.from(background.matchAll(/rgba\(([^)]+)\)/g));
  expect(stops).toHaveLength(dark ? 1 : 2);
  for (const stop of stops) {
    const [r, g, b, alpha] = stop[1].split(",").map(Number);
    const bg = luminance([r, g, b].map((v) => v * alpha + (dark ? 255 : 0) * (1 - alpha)));
    const contrast = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    expect(contrast, ink + " on " + stop[0]).toBeGreaterThanOrEqual(4.5);
  }
}

describe("native slow, warning and completion status contrast", () => {
  it.each(["slow", "warn", "done"])("checks the applied text and metadata for %s", (tone) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const sheet = doc.createElement("style");
      sheet.textContent = css;
      doc.head.append(sheet);
      doc.body.className = "agent-chat__composer-shell";
      const host = doc.createElement("section");
      host.className = "pk-run pinkie-run-native is-shown";
      host.dataset.tone = tone;
      doc.body.append(host);
      const details = doc.createElement("div");
      details.className = "pinkie-run-native__details";
      host.append(details);
      const body = doc.createElement("div");
      body.className = "pk-run__body";
      details.append(body);
      const computed = (el: Element) => frame.contentWindow!.getComputedStyle(el);
      for (const [part, token] of [
        ["text", "--n-ink-strong"],
        ["meta", "--n-run-status-meta"],
      ]) {
        const line = doc.createElement("span");
        line.className = "pk-run__" + part;
        body.append(line);
        doc.documentElement.removeAttribute("data-pinkie-night");
        checkInk(computed(line).color, computed(body).backgroundImage, false);

        // jsdom keeps var() intact. Check both the theme token and its fallback.
        doc.documentElement.dataset.pinkieNight = "";
        const night = computed(line).color.match(/^var\((--[\w-]+),\s*(#[\da-f]{6})\)$/i);
        expect(night?.[1]).toBe(token);
        checkInk(night?.[2] ?? "", computed(body).backgroundColor, true);
      }
    } finally {
      frame.remove();
    }
  });
});

it("styles a legacy-owned fixed run bar even without the injection", () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const style = doc.createElement("style");
    style.textContent = css.replace(/^@import[^;]+;/gm, "");
    doc.head.append(style);
    doc.body.innerHTML =
      '<section class="pk-run is-shown" data-layout="bar"><div class="pk-run__body"><span class="pk-run__meta">已用 3 秒</span><button class="pk-run__btn">停下</button></div></section>';
    const computed = (selector: string) =>
      frame.contentWindow!.getComputedStyle(doc.querySelector(selector)!);
    expect(computed(".pk-run").height).toBe("34px");
    expect(computed(".pk-run__body").display).toBe("flex");
    expect(computed(".pk-run__meta").color).toBe("rgb(140, 90, 115)");
    expect(computed(".pk-run__btn").height).toBe("26px");
  } finally {
    frame.remove();
  }
});

it.each(["slow", "warn", "done"])(
  "keeps the retired fixed-bar sheet's %s state readable instead of restoring low-contrast legacy ink",
  (tone) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const sheet = doc.createElement("style");
      sheet.textContent = css.replace(/^@import[^;]+;/gm, "");
      doc.head.append(sheet);
      doc.body.innerHTML = `<section class="pk-run is-shown" data-layout="bar" data-tone="${tone}"><div class="pk-run__body"><span class="pk-run__text">运行状态</span></div></section>`;
      const computed = (selector: string) =>
        frame.contentWindow!.getComputedStyle(doc.querySelector(selector)!);
      const ink = computed(".pk-run__text").color;
      const background = computed(".pk-run__body").backgroundImage;
      expect(ink).toBe("rgb(131, 26, 74)");
      checkInk(ink, background, false);
      // Negative control: the exact old Product color does not meet the
      // same 4.5:1 threshold on the same actual translucent glass stops.
      expect(() => checkInk("#c2457c", background, false)).toThrow();
    } finally {
      frame.remove();
    }
  },
);
