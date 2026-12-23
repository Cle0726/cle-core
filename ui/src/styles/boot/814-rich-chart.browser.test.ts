import { expect, it } from "vitest";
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
