// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "726-metre-workspace.css"), "utf8");

// jsdom checks the cascade, not pixels. openMenu supplies a different inline top for each anchor.
describe("Metre sidebar filter menu", () => {
  let style: HTMLStyleElement;
  let panel: HTMLDivElement;
  let previousMode: string | null;

  beforeEach(() => {
    previousMode = document.documentElement.getAttribute("data-laolao-mode");
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    panel = document.createElement("div");
    panel.className = "pk-mw-filter-menu";
    panel.setAttribute("role", "menu");
    document.body.append(panel);
  });

  afterEach(() => {
    panel.remove();
    style.remove();
    if (previousMode === null) {
      document.documentElement.removeAttribute("data-laolao-mode");
    } else {
      document.documentElement.setAttribute("data-laolao-mode", previousMode);
    }
  });

  it.each(["76px", "186px"])("bounds the scrollport below the supplied %s anchor", (top) => {
    panel.style.top = top;
    const menu = getComputedStyle(panel);
    expect(menu.position).toBe("fixed");
    expect(menu.top).toBe(top);
    expect(menu.bottom).toBe("8px");
    expect(menu.overflowY).toBe("auto");
  });

  it("does not collapse the scrollport below one padded row near the bottom", () => {
    const minimum = getComputedStyle(panel).minHeight;
    expect(minimum).toContain("40px");
    expect(minimum).toContain("1.4em");
  });

  it("caps the panel at its content instead of filling a tall viewport", () => {
    expect(getComputedStyle(panel).maxHeight).toBe("max-content");
  });

  it("leaves non-Metre visibility alone", () => {
    document.documentElement.removeAttribute("data-laolao-mode");
    expect(getComputedStyle(panel).display).toBe("none");
  });
});
