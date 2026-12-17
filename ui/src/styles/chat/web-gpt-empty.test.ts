/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "web-gpt-collab.css"), "utf8");
// Only the old host's static empty-state declarations. No panel code or requests.
const legacy = `
  .laolao-web-gpt-panel__empty { color: #a58696; }
  .laolao-web-gpt-panel__empty strong { color: #795266; }
  .laolao-web-gpt-panel__empty span { max-width: 260px; font-size: 10.5px; line-height: 1.65; }
`;

// The light panel is translucent. Over black its channels reach their lower
// bounds, so this is the least contrast for the opaque dark text.
function luminanceOverBlack(color: string) {
  const channels = color.match(/[\d.]+/g)?.map(Number);
  if (!channels || channels.length < 3 || !color.startsWith("rgb")) {
    throw new Error(`Unexpected computed color: ${color}`);
  }
  const [red = 0, green = 0, blue = 0, alpha = 1] = channels;
  const linear = (channel: number) => {
    const x = (channel * alpha) / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

describe("collaboration activity empty state", () => {
  it.each(["native", "host first", "host last"])("keeps the explanation readable: %s", (order) => {
    const style = document.createElement("style");
    style.textContent =
      order === "native" ? css : order === "host first" ? legacy + css : css + legacy;
    const panel = document.createElement(order === "native" ? "div" : "aside");
    panel.className = "laolao-web-gpt-panel";
    const list = document.createElement(order === "native" ? "div" : "main");
    list.className = "laolao-web-gpt-panel__list";
    const empty = document.createElement("div");
    empty.className = "laolao-web-gpt-panel__empty";
    const heading = document.createElement("strong");
    heading.textContent = "还没有协作记录";
    const info = document.createElement("span");
    info.textContent = "发送后会在这里显示结果。";
    empty.append(heading, info);
    list.append(empty);
    panel.append(list);
    document.head.append(style);
    document.body.append(panel);
    try {
      const bg = luminanceOverBlack(getComputedStyle(panel).backgroundColor);
      const text = getComputedStyle(info);
      expect(text.color).toMatch(/^rgb\(/);
      expect(text.opacity).toBe("1");
      const ratio = (bg + 0.05) / (luminanceOverBlack(text.color) + 0.05);
      expect.soft(ratio).toBeGreaterThanOrEqual(4.5);
      expect(getComputedStyle(heading).color).toBe("rgb(121, 82, 102)");
      expect(text.maxWidth).toBe("260px");
      expect(text.fontSize).toBe("10.5px");

      // The native error branch writes arbitrary text to this same span.
      info.textContent = "SyntheticFailure".repeat(9);
      expect.soft(getComputedStyle(info).overflowWrap).toBe("anywhere");
      expect(getComputedStyle(info).whiteSpace).not.toMatch(/^(nowrap|pre)$/);
      panel.hidden = true;
      expect(getComputedStyle(panel).display).toBe("none");
    } finally {
      panel.remove();
      style.remove();
    }
  });
});
