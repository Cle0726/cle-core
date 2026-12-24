import { expect, it } from "vitest";
import { paletteOf } from "../../lib/rich-chart/rich-chart.ts";
import richCss from "../chat/rich.css?raw";
import chartCss from "./814-rich-chart.css?raw";

it.each([
  ["chat", false, "rgb(255, 255, 255)"],
  ["chat", true, "rgb(27, 22, 34)"],
  ["metre", false, "rgb(255, 255, 255)"],
  ["metre", true, "rgb(27, 27, 26)"],
] as const)("chart shell uses its solid paper in %s (night: %s)", (mode, night, paper) => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  try {
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    const root = doc.documentElement;
    root.setAttribute("data-laolao-mode", mode);
    if (night) {
      root.setAttribute("data-pinkie-night", "");
      root.setAttribute("data-theme", "dark");
    }
    // The chart's shell must not borrow the surrounding translucent panel.
    root.style.setProperty("--pk-panel", "rgba(120, 80, 110, .12)");
    const style = doc.createElement("style");
    style.textContent = [richCss, chartCss].join("\n");
    doc.head.append(style);
    doc.body.innerHTML =
      '<div class="chat-text"><section class="pk-rich pk-rich--chart"><div class="pk-chart__grid"><table class="pk-chart__table"><thead><tr><th>Value</th></tr></thead></table></div></section></div>';
    const chart = doc.querySelector<HTMLElement>(".pk-rich--chart")!;
    const th = doc.querySelector<HTMLTableCellElement>("th")!;
    expect(win.getComputedStyle(th).backgroundColor).toBe(paper);
    expect(win.getComputedStyle(chart).backgroundColor).toBe(paper);
  } finally {
    frame.remove();
  }
});

it.each([
  ["chat", false, "rgba(255, 255, 255, 0.62)", "rgb(255, 255, 255)", "#2f7bff"],
  ["chat", true, "rgba(255, 255, 255, 0.035)", "rgb(27, 22, 34)", "#8ec0ff"],
  ["metre", false, "rgba(255, 255, 255, 0.62)", "rgb(255, 255, 255)", "#2f4bb0"],
  ["metre", true, "rgba(255, 255, 255, 0.035)", "rgb(27, 27, 26)", "#93a5ee"],
] as const)(
  "Product shell preserves the legacy panel while table and export keep solid paper in %s (night: %s)",
  (mode, night, panel, paper, firstColor) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      const win = frame.contentWindow!;
      const root = doc.documentElement;
      root.setAttribute("data-pinkie-native-glass", "1");
      root.setAttribute("data-laolao-mode", mode);
      if (night) {
        root.setAttribute("data-pinkie-night", "");
        root.setAttribute("data-theme", "dark");
      }
      const style = doc.createElement("style");
      style.textContent = [richCss, chartCss].join("\n");
      doc.head.append(style);
      doc.body.innerHTML =
        '<div class="chat-text"><section class="pk-rich pk-rich--chart"><div class="pk-chart__grid"><table class="pk-chart__table"><thead><tr><th>Value</th></tr></thead></table></div></section></div>';
      const chart = doc.querySelector<HTMLElement>(".pk-rich--chart")!;
      const th = doc.querySelector<HTMLTableCellElement>("th")!;
      const palette = paletteOf(chart);
      expect(palette.series[0]).toBe(firstColor);
      const exportPaper = doc.createElement("span");
      exportPaper.style.backgroundColor = palette.paper;
      doc.body.append(exportPaper);
      expect(win.getComputedStyle(exportPaper).backgroundColor).toBe(paper);
      expect(win.getComputedStyle(th).backgroundColor).toBe(paper);
      expect(win.getComputedStyle(chart).backgroundColor).toBe(panel);
    } finally {
      frame.remove();
    }
  },
);
