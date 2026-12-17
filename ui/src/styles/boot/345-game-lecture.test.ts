// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "345-game-lecture.css"), "utf8");

describe("K6 345-game-lecture boot stylesheet", () => {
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

  it("styles lecture layout and font-size controls inside #pinkie-study-desk", () => {
    const lecture = document.createElement("div");
    lecture.className = "pkp-lecture";
    const wlist = document.createElement("div");
    wlist.className = "pkp-wlist";
    const row = document.createElement("div");
    row.className = "pkp-wrow";
    const memo = document.createElement("span");
    memo.className = "pkp-memo";
    row.append(memo);
    wlist.append(row);
    lecture.append(wlist);

    const sizeBox = document.createElement("section");
    sizeBox.className = "desk-lecture-size";
    const controls = document.createElement("div");
    controls.className = "desk-lecture-size-controls";
    sizeBox.append(controls);
    desk.append(lecture, sizeBox);

    expect(getComputedStyle(lecture).display).toBe("grid");
    expect(getComputedStyle(wlist).display).toBe("flex");
    expect(getComputedStyle(memo).display).toBe("inline-flex");
    expect(getComputedStyle(sizeBox).display).toBe("grid");
    expect(getComputedStyle(controls).display).toBe("flex");
  });

  it("obeys UI red lines: no !important, no :host-context, no light-dark(), no third-party brands", () => {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(stripped).not.toContain("!important");
    expect(stripped).not.toContain(":host-context");
    expect(stripped).not.toContain("light-dark(");
    expect(stripped).not.toMatch(/\b(openclaw|claude|openai|anthropic|codex)\b/i);
  });
});
