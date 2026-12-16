/* @vitest-environment jsdom */
import { render, type TemplateResult } from "lit";
import { describe, expect, it } from "vitest";
import { MetreConcertMark } from "../stage/metre-concert-art.ts";
import { iconModeMark } from "./metre-sidebar-icons.ts";

// K8-3: pin the product's ui/injections/laolao-metre-brand.js LOGO (17fe08c0)
// independently of both renderers. Matching counts would miss a shifted cell.
const mark = [
  "...##...##...",
  "...##...##...",
  "...##...##...",
  "..#..#.@@.#..",
  "..#..#.@@.#..",
  "..#..#.#..#..",
  "..#...#...#..",
  ".#....#....#.",
  ".#....#....#.",
  ".#....#....#.",
  "#############",
];

function cells(channel: "#" | "@") {
  return mark.flatMap((row, y) =>
    row.split("").flatMap((pixel, x) => (pixel === channel ? [{ x, y }] : [])),
  );
}

function renderMark(template: TemplateResult, label: string): SVGSVGElement {
  const host = document.createElement("div");
  render(template, host);
  const svg = host.querySelector("svg")!;
  expect(svg.getAttribute("viewBox")).toBe("0 0 13 11");
  expect(svg.getAttribute("role")).toBe("img");
  expect(svg.getAttribute("aria-label")).toBe(label);
  expect(svg.getAttribute("aria-hidden")).not.toBe("true");
  return svg;
}

describe("Metre pixel M: ink and pendulum cells", () => {
  it("keeps the sidebar's inset squares in the two original paths", () => {
    const svg = renderMark(iconModeMark(), "Metre");
    expect(svg.querySelectorAll("path")).toHaveLength(2);
    for (const [channel, selector] of [
      ["#", 'path[fill="currentColor"]'],
      ["@", "path.mode-logo__bob"],
    ] as const) {
      // Compare subpaths independently of paint order, including repeated cells.
      const commands = svg.querySelector(selector)?.getAttribute("d")?.split(/(?=M)/);
      const expected = cells(channel).map(
        ({ x, y }) => `M${x + 0.06} ${y + 0.06}h0.88v0.88h-0.88z`,
      );
      expect(commands?.toSorted(), selector).toEqual(expected.toSorted());
    }
  });

  it("keeps the standalone mark's full-cell rectangles on the same grid", () => {
    const svg = renderMark(new MetreConcertMark().render(), "Metre 像素标志");
    const pixels = Array.from(svg.querySelectorAll("rect"));
    expect(pixels).toHaveLength(cells("#").length + cells("@").length);
    for (const [channel, selector] of [
      ["#", 'rect[fill="currentColor"]'],
      ["@", "rect.accent"],
    ] as const) {
      const actual = pixels
        .filter((rect) => rect.matches(selector))
        .map((rect) => {
          expect(rect.getAttribute("width")).toBe("1");
          expect(rect.getAttribute("height")).toBe("1");
          return `${rect.getAttribute("x")},${rect.getAttribute("y")}`;
        });
      expect(actual.toSorted(), selector).toEqual(
        cells(channel)
          .map(({ x, y }) => `${x},${y}`)
          .toSorted(),
      );
    }
  });
});
