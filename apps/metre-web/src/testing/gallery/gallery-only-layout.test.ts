/* @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const galleryCss = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "gallery-page.css"), "utf8");

const lists = ["metre-sidebar-panel", "metre-ensemble-board"] as const;
const others = ["metre-timeline", "metre-approval-modal", "metre-command-palette", "metre-lock-gate"];

// Test the CSS cascade separately from gallery-page.test.ts's hidden/mounted
// contract. Keep just the real grid items, without opening any overlay.
function mountGrid(visible: readonly string[]) {
  const style = document.createElement("style");
  style.textContent = galleryCss;
  const grid = document.createElement("main");
  grid.className = "gallery-page";
  const sections = [lists[0], ...others, lists[1]].map((name) => {
    const section = document.createElement("section");
    section.className = "gallery-section";
    section.dataset.gallerySection = name;
    section.hidden = !visible.includes(name);
    grid.append(section);
    return section;
  });
  document.body.append(style, grid);
  return { grid, sections };
}

afterEach(() => document.body.replaceChildren());

describe("isolated gallery list previews", () => {
  it.each(lists)("uses all three tracks when only %s is visible", (name) => {
    const { sections } = mountGrid([name]);
    const target = sections.find((section) => !section.hidden)!;
    expect(getComputedStyle(target).gridColumn).toMatch(/^1\s*\/\s*-1$/);
    for (const section of sections) {
      if (section !== target) {
        expect(getComputedStyle(section).display).toBe("none");
      }
    }
  });

  it.each(others)("keeps the original placement for isolated %s", (name) => {
    const { sections } = mountGrid([name]);
    const style = getComputedStyle(sections.find((section) => !section.hidden)!);
    expect(style.display).toBe("flex");
    expect(style.gridColumn).not.toContain("/");
  });

  it("preserves three columns for the full gallery and for two visible lists", () => {
    const { grid, sections } = mountGrid([...lists, ...others]);
    expect(getComputedStyle(grid).gridTemplateColumns).toMatch(/^repeat\(3,/);
    for (const section of sections) {
      expect(getComputedStyle(section).gridColumn).not.toContain("/");
    }
    for (const section of sections) {
      section.hidden = others.includes(section.dataset.gallerySection!);
    }
    for (const section of sections.filter((item) => !item.hidden)) {
      expect(getComputedStyle(section).gridColumn).not.toContain("/");
    }
  });
});
