/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it } from "vitest";
import "./metre-concert-art.ts";
import {
  CONCERT_CAT_COLS,
  CONCERT_CAT_ROWS,
  CONCERT_MARK_COLS,
  CONCERT_MARK_ROWS,
  type MetreConcertSkyline,
  buildHallLamps,
  buildHallSilhouette,
  buildHallWindows,
} from "./metre-concert-art.ts";

afterEach(() => {
  document.body.innerHTML = "";
});

async function mount(tag: string): Promise<{ container: HTMLDivElement; el: Element }> {
  const container = document.createElement("div");
  document.body.append(container);
  const el = document.createElement(tag);
  container.append(el);
  await (el as unknown as { updateComplete: Promise<unknown> }).updateComplete;
  return { container, el };
}

describe("metre-concert-mark", () => {
  it("renders a 13x11 viewBox with an accessible Chinese label", async () => {
    const { el } = await mount("metre-concert-mark");
    const svg = el.shadowRoot!.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe(`0 0 ${CONCERT_MARK_COLS} ${CONCERT_MARK_ROWS}`);
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe("Metre 像素标志");
  });

  it("renders at least one accent-colored baton-head cell distinct from the ink cells", async () => {
    const { el } = await mount("metre-concert-mark");
    const accentCells = el.shadowRoot!.querySelectorAll("rect.accent");
    expect(accentCells.length).toBeGreaterThan(0);
  });

  it("never emits !important in its stylesheet", () => {
    const styles = String((customElements.get("metre-concert-mark") as unknown as { styles: unknown }).styles);
    expect(styles).not.toContain("!important");
  });
});

describe("metre-concert-cat", () => {
  it("renders a 16x15 viewBox, hidden from assistive tech", async () => {
    const { el } = await mount("metre-concert-cat");
    const svg = el.shadowRoot!.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe(`0 0 ${CONCERT_CAT_COLS} ${CONCERT_CAT_ROWS}`);
    expect(svg.getAttribute("aria-hidden")).toBe("true");
  });

  it("renders exactly two eye-core cells (the cat's glowing eyes)", async () => {
    const { el } = await mount("metre-concert-cat");
    expect(el.shadowRoot!.querySelectorAll("rect.eye-core")).toHaveLength(2);
  });

  it("declares different light/dark body-color custom properties for the day/night baseline", () => {
    const styles = String((customElements.get("metre-concert-cat") as unknown as { styles: unknown }).styles);
    expect(styles).toContain("--metre-concert-cat-body: #1b1a18");
    expect(styles).toContain(':host-context([data-theme="dark"])');
    expect(styles).toContain("--metre-concert-cat-body: #0e0e10");
  });

  it("never emits !important in its stylesheet", () => {
    const styles = String((customElements.get("metre-concert-cat") as unknown as { styles: unknown }).styles);
    expect(styles).not.toContain("!important");
  });
});

describe("buildHallSilhouette", () => {
  it("produces a grid with the requested dimensions", () => {
    const grid = buildHallSilhouette(40, 9, 8);
    expect(grid).toHaveLength(9);
    for (const row of grid) {
      expect(row).toHaveLength(40);
    }
  });

  it("leaves the top row entirely empty (sky) for a repeating arch roofline", () => {
    const grid = buildHallSilhouette(40, 9, 8);
    expect(grid[0]!.every((cell) => cell === 0)).toBe(true);
  });

  it("fills the bottom row entirely (the silhouette's base) for every column", () => {
    const grid = buildHallSilhouette(40, 9, 8);
    expect(grid[grid.length - 1]!.every((cell) => cell !== 0)).toBe(true);
  });

  it("is deterministic for the same inputs", () => {
    expect(buildHallSilhouette(40, 9, 8)).toEqual(buildHallSilhouette(40, 9, 8));
  });
});

describe("buildHallWindows", () => {
  it("places window dots only within the grid bounds", () => {
    const windows = buildHallWindows(40, 9, 8);
    expect(windows.length).toBeGreaterThan(0);
    for (const cell of windows) {
      expect(cell.x).toBeGreaterThanOrEqual(0);
      expect(cell.x).toBeLessThan(40);
      expect(cell.y).toBeGreaterThanOrEqual(0);
      expect(cell.y).toBeLessThan(9);
    }
  });
});

describe("buildHallLamps", () => {
  it("places every lamp dot on the silhouette's base row", () => {
    const lamps = buildHallLamps(40, 9);
    expect(lamps.length).toBeGreaterThan(0);
    for (const cell of lamps) {
      expect(cell.y).toBe(8);
    }
  });
});

describe("metre-concert-skyline", () => {
  it("renders an SVG sized to the default cols/rows", async () => {
    const { el } = await mount("metre-concert-skyline");
    const svg = el.shadowRoot!.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 40 9");
  });

  it("renders at least one <rect> (no blank silhouette)", async () => {
    const { el } = await mount("metre-concert-skyline");
    const rects = el.shadowRoot!.querySelectorAll("rect");
    expect(rects.length).toBeGreaterThan(0);
  });

  it("respects custom cols/rows/arch-period attributes", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    render(
      html`<metre-concert-skyline cols="20" rows="5" arch-period="4"></metre-concert-skyline>`,
      container,
    );
    const el = container.querySelector("metre-concert-skyline") as MetreConcertSkyline;
    await el.updateComplete;
    const svg = el.shadowRoot!.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 20 5");
  });

  it("never emits !important in its stylesheet", () => {
    const styles = String((customElements.get("metre-concert-skyline") as unknown as { styles: unknown }).styles);
    expect(styles).not.toContain("!important");
  });

  it("never mentions a third-party brand name anywhere in its rendered output", async () => {
    const { el } = await mount("metre-concert-skyline");
    const text = el.shadowRoot!.textContent ?? "";
    for (const brand of ["Claude", "OpenAI", "ChatGPT", "Anthropic", "Gemini"]) {
      expect(text).not.toContain(brand);
    }
  });
});
