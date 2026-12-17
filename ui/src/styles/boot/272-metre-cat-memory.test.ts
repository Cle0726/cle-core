// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "272-metre-cat-memory.css"), "utf8");

describe("272-metre-cat-memory.css", () => {
  let style: HTMLStyleElement;
  let chip: HTMLButtonElement;
  let pop: HTMLDivElement;
  let banner: HTMLDivElement;

  beforeEach(() => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);

    chip = document.createElement("button");
    chip.className = "pk-metre-mem";
    pop = document.createElement("div");
    pop.className = "pk-metre-pop";
    banner = document.createElement("div");
    banner.className = "pk-metre-switch";
    document.body.append(chip, pop, banner);
  });

  afterEach(() => {
    document.body.replaceChildren();
    style.remove();
    document.documentElement.removeAttribute("data-laolao-mode");
    document.documentElement.removeAttribute("data-pinkie-reduce-motion");
  });

  it("respects style red lines (zero !important, zero :host-context, zero light-dark)", () => {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(stripped).not.toContain("!important");
    expect(stripped).not.toContain(":host-context");
    expect(stripped).not.toContain("light-dark(");
  });

  it("hides memory chip, popover, and switch banner outside Metre mode", () => {
    expect(getComputedStyle(pop).position).toBe("fixed");
    expect(getComputedStyle(banner).position).toBe("absolute");

    document.documentElement.setAttribute("data-laolao-mode", "chat");
    expect(getComputedStyle(chip).display).toBe("none");
    expect(getComputedStyle(pop).display).toBe("none");
    expect(getComputedStyle(banner).display).toBe("none");
  });

  it("disables flash animation and switch transition under data-pinkie-reduce-motion", () => {
    document.documentElement.setAttribute("data-pinkie-reduce-motion", "1");
    chip.classList.add("is-flash");
    expect(getComputedStyle(chip).animationName).toBe("none");
    expect(getComputedStyle(banner).transition).toBe("none");
  });
});
