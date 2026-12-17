// These are cascade checks, not a layout engine. The grid, not the Markdown
// table inside it, must be the scroll ancestor of the sticky column headers.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ElFactory, normalize, tableOf } from "../../lib/rich-chart/rich-chart.ts";

const css = ["../chat/text.css", "../chat/rich.css", "814-rich-chart.css"]
  .map((name) => readFileSync(join(import.meta.dirname, name), "utf8"))
  .join("\n");

const el: ElFactory = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
};

describe("Metre chart table scroll containment", () => {
  const root = document.documentElement;
  let previousMode: string | null;
  let style: HTMLStyleElement;
  let host: HTMLElement;

  beforeEach(() => {
    previousMode = root.getAttribute("data-laolao-mode");
    root.setAttribute("data-laolao-mode", "metre");
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    host = el("div", "chat-text");
    document.body.append(host);
  });

  afterEach(() => {
    host.remove();
    style.remove();
    if (previousMode === null) {
      root.removeAttribute("data-laolao-mode");
    } else {
      root.setAttribute("data-laolao-mode", previousMode);
    }
  });

  function mount(seriesCount: number) {
    const labels = Array.from({ length: 24 }, (_, i) => String(i + 1));
    const grid = tableOf(
      normalize({
        labels,
        series: Array.from({ length: seriesCount }, (_, i) => ({
          name: "Series " + (i + 1),
          data: labels.map((label) => i + Number(label)),
        })),
      }),
      el,
    );
    const chart = el("div", "pk-chart is-table");
    const stage = el("div", "pk-chart__stage");
    stage.append(grid);
    chart.append(stage);
    host.append(chart);
    return { chart, stage, grid, table: grid.querySelector("table")! };
  }

  it("keeps the vertical scroller next to the sticky header, even on a narrow table", () => {
    const { grid, table } = mount(1);
    expect(getComputedStyle(grid).maxHeight).toBe("260px");
    expect(getComputedStyle(grid).overflow).toBe("auto");
    expect(getComputedStyle(table.querySelector("thead th")!).position).toBe("sticky");
    expect(getComputedStyle(table).overflowX).toBe("visible");
  });

  it("lets the stage shrink so wide RTL tables can scroll inside the grid", () => {
    host.dir = "rtl";
    const { stage } = mount(5);
    expect(getComputedStyle(stage).minWidth).toMatch(/^0(px)?$/);
  });

  it("leaves ordinary Markdown, plot mode and non-Metre tables alone", () => {
    const plain = el("table");
    host.append(plain);
    expect(getComputedStyle(plain).overflowX).toBe("auto");
    const { chart, stage, table } = mount(5);
    chart.classList.remove("is-table");
    expect(getComputedStyle(stage).height).toBe("260px");
    expect(getComputedStyle(table).overflowX).toBe("auto");
    root.setAttribute("data-laolao-mode", "pinkie");
    chart.classList.add("is-table");
    expect(getComputedStyle(stage).minWidth).not.toMatch(/^0(px)?$/);
    expect(getComputedStyle(table).overflowX).toBe("auto");
  });
});
