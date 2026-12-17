/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";
import baseCss from "./base.css?raw";
import componentsCss from "./components.css?raw";
import usageCss from "./usage.css?raw";

const FILTERS = ["Agent", "Channel", "Provider", "Model", "Tool"];
const LONG_PROVIDER = "verylongprovider".repeat(12);

function withUsageFilters(viewport: number, contentWidth: number, run: (doc: Document) => void) {
  const frame = document.createElement("iframe");
  frame.style.cssText = `display:block;width:${viewport}px;height:420px;border:0`;
  document.body.append(frame);

  try {
    const doc = frame.contentDocument!;
    const style = doc.createElement("style");
    style.textContent = [baseCss, componentsCss, usageCss].join("\n");
    doc.head.append(style);
    doc.body.innerHTML = `
      <main style="width:${contentWidth}px;padding:12px;margin-inline-start:auto">
        <div class="usage-page">
          <section class="card usage-header">
            <div class="usage-header-row">
              <details class="usage-export-menu">
                <summary>Export</summary>
                <div class="usage-export-popover">Export CSV</div>
              </details>
            </div>
            <div class="usage-query-section">
              <div class="usage-filter-row">
                ${FILTERS.map(
                  (filter) => `
                    <details class="usage-filter-select">
                      <summary><span>${filter}</span><span class="usage-filter-badge">All</span></summary>
                      <div class="usage-filter-popover">
                        <div class="usage-filter-actions">
                          <button class="btn btn--sm">Select All</button>
                          <button class="btn btn--sm">Clear</button>
                        </div>
                        <div class="usage-filter-options">
                          <label class="usage-filter-option">
                            <input type="checkbox">
                            <span>${filter === "Provider" ? LONG_PROVIDER : "Example"}</span>
                          </label>
                        </div>
                      </div>
                    </details>`,
                ).join("")}
              </div>
            </div>
          </section>
        </div>
      </main>`;
    run(doc);
  } finally {
    frame.remove();
  }
}

describe("usage filter popover layout", () => {
  it.each([
    [320, 320],
    [390, 390],
    [960, 390],
  ])("keeps menus inside the filter row at %dpx viewport, %dpx content", (viewport, width) => {
    withUsageFilters(viewport, width, (doc) => {
      const row = doc.querySelector(".usage-filter-row")!.getBoundingClientRect();
      for (const menu of doc.querySelectorAll<HTMLDetailsElement>("details.usage-filter-select")) {
        const trigger = menu.querySelector("summary")!;
        trigger.click();
        expect(menu.open).toBe(true);

        const panel = menu.querySelector(".usage-filter-popover")!.getBoundingClientRect();
        const label = menu.querySelector<HTMLElement>(".usage-filter-option span")!;
        const input = menu.querySelector("input")!;
        const checkbox = input.getBoundingClientRect();

        expect.soft(panel.left, trigger.textContent!).toBeGreaterThanOrEqual(row.left - 0.5);
        expect.soft(panel.right, trigger.textContent!).toBeLessThanOrEqual(row.right + 0.5);
        expect.soft(panel.top, trigger.textContent!).toBeGreaterThanOrEqual(row.bottom + 7.5);
        expect.soft(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
        expect.soft(doc.documentElement.scrollWidth).toBe(doc.documentElement.clientWidth);
        expect
          .soft(
            doc.elementFromPoint(checkbox.x + checkbox.width / 2, checkbox.y + checkbox.height / 2),
          )
          .toBe(input);
        input.focus();
        expect.soft(doc.activeElement).toBe(input);
        input.click();
        expect.soft(input.checked).toBe(true);
        trigger.click();
      }
      expect(doc.documentElement.scrollWidth).toBe(doc.documentElement.clientWidth);
    });
  });

  it("keeps wide filters aligned with their own triggers and does not move export", () => {
    withUsageFilters(1100, 1100, (doc) => {
      for (const menu of doc.querySelectorAll<HTMLDetailsElement>("details.usage-filter-select")) {
        const trigger = menu.querySelector("summary")!;
        trigger.click();
        const box = trigger.getBoundingClientRect();
        const panel = menu.querySelector(".usage-filter-popover")!.getBoundingClientRect();
        expect(panel.left).toBeCloseTo(box.left);
        expect(panel.top).toBeCloseTo(box.bottom + 8);
        expect(panel.width).toBe(320);
        trigger.click();
      }

      const exportMenu = doc.querySelector<HTMLDetailsElement>(".usage-export-menu")!;
      exportMenu.querySelector("summary")!.click();
      const panel = exportMenu.querySelector(".usage-export-popover")!.getBoundingClientRect();
      expect(panel.right).toBeCloseTo(exportMenu.getBoundingClientRect().right);
      expect(panel.width).toBe(220);
    });
  });
});
