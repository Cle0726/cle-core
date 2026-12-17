// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "312-game-exam-review.css"), "utf8");

describe("K6 312-game-exam-review boot stylesheet", () => {
  let style: HTMLStyleElement;
  let desk: HTMLDivElement;

  beforeEach(() => {
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    desk = document.createElement("div");
    desk.id = "pinkie-study-desk";
    document.body.append(desk);
  });

  afterEach(() => {
    desk.remove();
    style.remove();
  });

  it("styles review filters, score cells, term-match grid, and writing form inside #pinkie-study-desk", () => {
    const filter = document.createElement("div");
    filter.className = "pke-rev-filter";
    const rightCell = document.createElement("button");
    rightCell.className = "pke-cell is-right";
    const wrongCell = document.createElement("button");
    wrongCell.className = "pke-cell is-wrong";
    const tm = document.createElement("div");
    tm.className = "pke-tm";
    const wr = document.createElement("div");
    wr.className = "pke-wr";
    desk.append(filter, rightCell, wrongCell, tm, wr);

    expect(getComputedStyle(filter).display).toBe("inline-flex");
    expect(getComputedStyle(rightCell).color).toBe("rgb(255, 255, 255)");
    expect(getComputedStyle(wrongCell).color).toBe("rgb(255, 255, 255)");
    expect(getComputedStyle(tm).display).toBe("grid");
    expect(getComputedStyle(wr).display).toBe("grid");
  });

  it("obeys UI red lines: no !important, no :host-context, no light-dark(), no third-party brands", () => {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(stripped).not.toContain("!important");
    expect(stripped).not.toContain(":host-context");
    expect(stripped).not.toContain("light-dark(");
    expect(stripped).not.toMatch(/\b(openclaw|claude|openai|anthropic|codex)\b/i);
  });
});
