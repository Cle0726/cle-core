// @vitest-environment jsdom
// K6: native ports of laolao-motion-system.css and laolao-divider.css (no !important).
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(resolve(here, name), "utf8");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const importSpecifiers = (css: string) =>
  [...stripComments(css).matchAll(/@import\s+(?:url\(\s*)?["']([^"']+)["']/g)].map((m) => m[1]);

const PORTS = ["motion-system.css", "divider.css"] as const;
const BOOT_PORTS = {
  "motion-system.css": "boot/892-motion-system.css",
  "divider.css": "boot/893-divider.css",
} as const;

const divider = () => stripComments(read(BOOT_PORTS["divider.css"]));
const rootGuard = ':where(:not([data-laolao-mode="metre"]))';
const globalGuard = ':where(html:not([data-laolao-mode="metre"])) ';
const dividerWithoutGuards = () => divider().replaceAll(rootGuard, "").replaceAll(globalGuard, "");

/** Selectors of the rules that follow a `对齐 …` comment. */
function alignedSelectors(css: string): string[] {
  return [...css.matchAll(/\/\* 对齐 [^*]*\*\/\s*([^{]+)\{/g)].map((m) => m[1].trim());
}

// Split only top-level selector alternatives; nested :is/:where selectors
// may themselves contain commas and nested parentheses.
function selectorAlternatives(selector: string): string[] {
  const alternatives: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < selector.length; index += 1) {
    const char = selector[index];
    if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;
    } else if (char === "," && depth === 0) {
      alternatives.push(selector.slice(start, index));
      start = index + 1;
    }
  }
  alternatives.push(selector.slice(start));
  return alternatives;
}

describe("K6 motion-system / divider native ports", () => {
  const imports = importSpecifiers(read("../styles.css"));

  it("uses the existing stylesheet boot glob, motion-system before divider, without entrypoint imports", () => {
    const registry = read("../boot/registry.ts");
    expect(registry).toContain('import.meta.glob("../styles/boot/*.css", { eager: true })');
    expect(imports.filter((entry) => PORTS.some((name) => entry.endsWith(name)))).toEqual([]);
    expect(Object.values(BOOT_PORTS).toSorted()).toEqual(Object.values(BOOT_PORTS));
    expect(BOOT_PORTS[PORTS[0]]).toMatch(/^boot\/892-/);
    expect(BOOT_PORTS[PORTS[1]]).toMatch(/^boot\/893-/);
  });

  it.each(PORTS)("%s has no !important, :host-context() or ID specificity padding", (name) => {
    const css = stripComments(read(BOOT_PORTS[name]));
    expect(css.trim().length).toBeGreaterThan(0);
    expect(css).not.toMatch(/!important/i);
    expect(css).not.toContain(":host-context");
    expect(css).not.toMatch(/:not\(#/);
  });

  it.each(PORTS)("every aligned rule in %s is narrowed by :where(<legacy selector>)", (name) => {
    const selectors = alignedSelectors(read(BOOT_PORTS[name]));
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) {
      for (const alternative of selectorAlternatives(selector)) {
        expect(alternative, selector).toMatch(/:where\(/);
      }
    }
  });

  it("motion-system keeps the legacy tokens, keyframes and reduced-motion reset", () => {
    const css = stripComments(read(BOOT_PORTS["motion-system.css"]));
    for (const token of [
      "--motion-instant: 90ms",
      "--motion-fast: 160ms",
      "--motion-base: 220ms",
      "--motion-slow: 420ms",
      "--pinkie-motion-ease-out: cubic-bezier(.2, .78, .28, 1)",
      "--pinkie-motion-ease-standard: cubic-bezier(.4, 0, .2, 1)",
      "--pinkie-motion-ease-spring: cubic-bezier(.34, 1.32, .64, 1)",
    ]) {
      expect(css).toContain(token);
    }
    expect(css).toContain("@keyframes laolao-motion-pop-in");
    expect(css).toContain("@keyframes laolao-motion-page-in");
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*--motion-instant: 0\.01ms/,
    );
    expect(css).toContain("transform: translate3d(0, 1px, 0) scale(.97)");
  });

  it("does not override or read the shared base easings", () => {
    const motion = stripComments(read(BOOT_PORTS["motion-system.css"]));
    const names = (matches: Iterable<RegExpMatchArray>) => [...matches].map((match) => match[1]);
    const declarations = names(motion.matchAll(/(?:^|[;{])\s*(--[\w-]+)\s*:/g));
    const references = names(motion.matchAll(/\bvar\(\s*(--[\w-]+)/g));
    expect(declarations.filter((name) => name.startsWith("--ease-"))).toEqual([]);
    expect(references.filter((name) => name.startsWith("--ease-"))).toEqual([]);
    expect(declarations).toContain("--pinkie-motion-ease-standard");
    expect(motion).toContain("var(--pinkie-motion-ease-out)");
    expect(motion).toContain("var(--pinkie-motion-ease-spring)");
    expect(motion).toContain("var(--pinkie-motion-ease-standard)");
    expect(read("base.css")).toContain("--ease-out: cubic-bezier(0.16, 1, 0.3, 1)");
    expect(read("base.css")).toContain("--ease-in-out: cubic-bezier(0.4, 0, 0.2, 1)");
    expect(read("base.css")).toContain("--ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1)");
  });

  it("leaves external theme curve definitions alone in both skins", () => {
    const root = document.documentElement;
    const originalMode = root.getAttribute("data-laolao-mode");
    const style = document.createElement("style");
    style.textContent = read(BOOT_PORTS["motion-system.css"]);
    const outside = document.createElement("style");
    outside.textContent =
      ":root { --ease-in: ease-in; --ease-standard: linear; --ease-in-out: ease-in-out; }";
    document.head.append(style);
    const token = (element: Element, key: string) =>
      getComputedStyle(element).getPropertyValue(key).replace(/\s+/g, "");
    try {
      for (const mode of ["project", "metre"]) {
        root.setAttribute("data-laolao-mode", mode);
        expect(token(root, "--ease-in")).toBe("");
        expect(token(root, "--ease-standard")).toBe("");
        expect(token(root, "--ease-in-out")).toBe("");
        document.head.insertBefore(outside, style);
        expect(token(root, "--ease-in")).toBe("ease-in");
        expect(token(root, "--ease-standard")).toBe("linear");
        expect(token(root, "--ease-in-out")).toBe("ease-in-out");
        expect(token(root, "--pinkie-motion-ease-standard")).toBe("cubic-bezier(.4,0,.2,1)");
        outside.remove();
      }
    } finally {
      style.remove();
      outside.remove();
      if (originalMode === null) {
        root.removeAttribute("data-laolao-mode");
      } else {
        root.setAttribute("data-laolao-mode", originalMode);
      }
    }
  });

  it("divider keeps the day / night tokens, the ✦ separator and the user rule line", () => {
    const css = dividerWithoutGuards();
    expect(css).toMatch(/^html \{[^}]*--pv-accent: #e94f91/m);
    expect(css).toMatch(/^html\[data-pinkie-night\] \{[^}]*--pv-accent: #ff7fb3/m);
    expect(css).toContain('content: "✦"');
    expect(css).toContain("border-right: 3px solid var(--pv-accent)");
    expect(css).toMatch(/\.chat-group\.user:first-child::before[\s\S]*display: none/);
  });

  it("divider puts the assistant footer model chip before the hover-only timestamp (#702)", () => {
    const css = dividerWithoutGuards().replace(/\s+/g, " ");
    expect(css).toMatch(
      /html \.chat-group\.assistant \.chat-group-footer \.msg-meta__summary > \.chat-group-timestamp \{\s*order: 1;/,
    );
    expect(css).toMatch(
      /\.chat-group\.assistant \.chat-group-footer__meta > :is\(\.msg-meta__summary, \.msg-meta\):has\(\.msg-meta__model\) \{\s*order: -1;/,
    );
  });

  it("uses the native theme mode for night tokens before the legacy night marker exists", () => {
    const root = document.documentElement;
    const keys = ["data-laolao-mode", "data-theme-mode", "data-theme", "data-pinkie-night"];
    const original = keys.map((key) => root.getAttribute(key));
    const style = document.createElement("style");
    style.textContent = divider();
    document.head.append(style);
    const colors = () => {
      const computed = getComputedStyle(root);
      return ["--pv-accent", "--pv-user", "--pv-star"].map((key) =>
        computed.getPropertyValue(key).trim(),
      );
    };
    try {
      root.removeAttribute("data-pinkie-night");
      for (const mode of ["chat", "project", "thinking", "learning", "unrestricted"]) {
        root.setAttribute("data-laolao-mode", mode);
        root.setAttribute("data-theme-mode", "light");
        root.setAttribute("data-theme", "dark");
        expect(colors(), mode).toEqual(["#e94f91", "#8a2f5a", "#f07aae"]);
        root.setAttribute("data-theme-mode", "dark");
        expect(colors(), mode).toEqual(["#ff7fb3", "#ffc6dd", "#ff9cc6"]);
        root.removeAttribute("data-theme-mode");
        expect(colors(), mode).toEqual(["#ff7fb3", "#ffc6dd", "#ff9cc6"]);
      }
      root.setAttribute("data-laolao-mode", "metre");
      expect(colors()).toEqual(["", "", ""]);
    } finally {
      style.remove();
      keys.forEach((key, index) => {
        const value = original[index];
        if (value === null) {
          root.removeAttribute(key);
        } else {
          root.setAttribute(key, value);
        }
      });
    }
  });

  it("gates every divider selector with zero added specificity", () => {
    // A selector can span many lines after formatting. Check every complete
    // selector alternative, including nested media/container style rules.
    const rules = [...divider().matchAll(/([^{}]+)\{/g)]
      .map((match) => match[1].trim())
      .filter((header) => !header.startsWith("@"))
      .flatMap(selectorAlternatives)
      .map((selector) => selector.trim().replace(/\s+/g, " "));
    expect(rules.length).toBeGreaterThan(30);
    for (const rule of rules) {
      expect(
        rule.startsWith(`html${rootGuard}`) ||
          rule.startsWith(`:root${rootGuard}`) ||
          rule.startsWith(globalGuard),
        rule,
      ).toBe(true);
    }
  });

  it("restores the pre-divider layout entering Metre and the divider leaving it", () => {
    const root = document.documentElement;
    const originalMode = root.getAttribute("data-laolao-mode");
    const style = document.createElement("style");
    style.textContent = `${read(BOOT_PORTS["motion-system.css"])}\n${divider()}`;
    const thread = document.createElement("div");
    thread.className = "chat-thread-inner";
    const user = document.createElement("div");
    user.className = "chat-group user";
    const bubble = document.createElement("div");
    bubble.className = "chat-bubble";
    user.append(bubble);
    thread.append(user);
    document.body.append(thread);
    const snapshot = () => ({
      accent: getComputedStyle(root).getPropertyValue("--pv-accent").trim(),
      motion: getComputedStyle(root).getPropertyValue("--motion-fast").trim(),
      turnPosition: getComputedStyle(user).position,
      bubblePadding: getComputedStyle(bubble).padding,
    });
    const baseline = snapshot();
    document.head.append(style);
    try {
      root.setAttribute("data-laolao-mode", "project");
      const project = snapshot();
      expect(project.accent).toBe("#e94f91");
      expect(project.motion).toBe("160ms");
      expect(project.turnPosition).toBe("relative");
      expect(project.bubblePadding).toBe("2px 14px 2px 4px");
      root.setAttribute("data-laolao-mode", "metre");
      expect(snapshot()).toEqual({
        ...baseline,
        motion: project.motion,
      });
      root.setAttribute("data-laolao-mode", "project");
      expect(snapshot()).toEqual(project);
    } finally {
      style.remove();
      thread.remove();
      if (originalMode === null) {
        root.removeAttribute("data-laolao-mode");
      } else {
        root.setAttribute("data-laolao-mode", originalMode);
      }
    }
  });
});
