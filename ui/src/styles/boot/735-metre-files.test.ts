// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "735-metre-files.css"), "utf8");

describe("K6 735-metre-files boot stylesheet", () => {
  let style: HTMLStyleElement;
  let host: HTMLDivElement;
  let previousMode: string | null;
  let previousReduceMotion: string | null;

  beforeEach(() => {
    previousMode = document.documentElement.getAttribute("data-laolao-mode");
    previousReduceMotion = document.documentElement.getAttribute("data-pinkie-reduce-motion");
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    document.documentElement.removeAttribute("data-pinkie-reduce-motion");
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    host = document.createElement("div");
    document.body.append(host);
  });

  afterEach(() => {
    host.remove();
    style.remove();
    if (previousMode === null) {
      document.documentElement.removeAttribute("data-laolao-mode");
    } else {
      document.documentElement.setAttribute("data-laolao-mode", previousMode);
    }
    if (previousReduceMotion === null) {
      document.documentElement.removeAttribute("data-pinkie-reduce-motion");
    } else {
      document.documentElement.setAttribute("data-pinkie-reduce-motion", previousReduceMotion);
    }
  });

  it("styles the file row and chips in Metre mode and stays inert outside Metre", () => {
    const row = document.createElement("div");
    row.className = "pk-mfile-row";
    const chip = document.createElement("button");
    chip.className = "pk-mfile-chip";
    const text = document.createElement("span");
    text.className = "pk-mfile-chip__text";
    chip.append(text);
    row.append(chip);
    host.append(row);

    expect(getComputedStyle(row).display).toBe("flex");
    expect(getComputedStyle(chip).display).toBe("inline-flex");
    expect(getComputedStyle(chip).height).toBe("26px");
    expect(getComputedStyle(text).textOverflow).toBe("ellipsis");

    document.documentElement.setAttribute("data-laolao-mode", "chat");
    expect(getComputedStyle(row).display).not.toBe("flex");
    expect(getComputedStyle(chip).height).not.toBe("26px");
  });

  it("collapses the adjacent divider between file row and preview row in either order", () => {
    const prev = document.createElement("div");
    prev.className = "pk-mprev-row";
    const row = document.createElement("div");
    row.className = "pk-mfile-row";
    host.append(prev, row);

    expect(getComputedStyle(row).paddingTop).toBe("0px");
    expect(getComputedStyle(row).marginTop).toBe("2px");

    host.replaceChildren(row, prev);
    expect(getComputedStyle(prev).paddingTop).toBe("0px");
    expect(getComputedStyle(prev).marginTop).toBe("2px");
  });

  it("disables chip transitions when data-pinkie-reduce-motion is set", () => {
    const chip = document.createElement("button");
    chip.className = "pk-mfile-chip";
    host.append(chip);

    document.documentElement.setAttribute("data-pinkie-reduce-motion", "1");
    expect(getComputedStyle(chip).transition).toBe("none");
  });

  it("obeys UI red lines: no !important, no :host-context, no light-dark(), scoped to metre .pk-mfile-", () => {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(stripped).not.toContain("!important");
    expect(stripped).not.toContain(":host-context");
    expect(stripped).not.toContain("light-dark(");
    expect(stripped).not.toMatch(/\b(openclaw|claude|openai|anthropic|codex)\b/i);
  });
});
