// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "845-game-practice-session.css"), "utf8");

describe("K6 845-game-practice-session boot stylesheet", () => {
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

  it("styles resume cards, module grid, and term-match cross-out inside #pinkie-study-desk", () => {
    const resume = document.createElement("section");
    resume.className = "pkp-resume";
    const modules = document.createElement("div");
    modules.className = "pkp-modules__row";
    const opts = document.createElement("div");
    opts.className = "pkq-opts";
    const opt = document.createElement("button");
    opt.className = "pkq-opt is-crossed";
    opts.append(opt);
    desk.append(resume, modules, opts);

    expect(getComputedStyle(resume).display).toBe("flex");
    expect(getComputedStyle(modules).display).toBe("grid");
    expect(getComputedStyle(opt).textDecoration).toContain("line-through");
  });

  it("obeys UI red lines: no !important, no :host-context, no light-dark(), no third-party brands", () => {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(stripped).not.toContain("!important");
    expect(stripped).not.toContain(":host-context");
    expect(stripped).not.toContain("light-dark(");
    expect(stripped).not.toMatch(/\b(openclaw|claude|openai|anthropic|codex)\b/i);
  });
});
