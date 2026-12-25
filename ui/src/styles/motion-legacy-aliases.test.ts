// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(resolve(here, name), "utf8");
const aliasPath = "boot/891-motion-system-legacy-aliases.css";
const motionPath = "boot/892-motion-system.css";
const aliasCss = read(aliasPath);

describe("legacy mode effects easing bridge", () => {
  it("uses the auto-discovered boot CSS slot, without changing the native motion sheet", () => {
    expect(read("../boot/registry.ts")).toContain(
      'import.meta.glob("../styles/boot/*.css", { eager: true })',
    );
    expect(read("../styles.css")).not.toContain(aliasPath);
    expect([aliasPath, motionPath, "boot/893-divider.css"].toSorted()).toEqual([
      aliasPath,
      motionPath,
      "boot/893-divider.css",
    ]);
    expect(aliasCss).not.toMatch(/!important|light-dark\(/i);
    expect(read(motionPath)).not.toMatch(/(?:^|[;{])\s*--ease-[\w-]+\s*:/);
  });

  it("supplies all four legacy curves only on actual mode effect roots", () => {
    const style = document.createElement("style");
    style.textContent = aliasCss;
    const motion = document.createElement("style");
    motion.textContent = read(motionPath);
    const outside = document.createElement("style");
    outside.textContent =
      ":root { --ease-in: ease-in; --ease-standard: linear; --ease-in-out: ease-in-out; }";
    document.head.append(outside, style, motion);
    const host = document.createElement("div");
    document.body.append(host);
    const token = (element: Element, key: string) =>
      getComputedStyle(element).getPropertyValue(key).replace(/\s+/g, "");
    const root = document.documentElement;
    const originalMode = root.getAttribute("data-laolao-mode");
    try {
      for (const mode of ["project", "metre"]) {
        root.setAttribute("data-laolao-mode", mode);
        for (const className of [
          "laolao-mode-switcher",
          "laolao-mode-menu",
          "laolao-mode-button__portrait",
          "laolao-mode-fx-burst",
          "laolao-mode-transition--fx",
        ]) {
          host.className = className;
          expect(token(host, "--ease-out")).toBe("var(--pinkie-motion-ease-out)");
          expect(token(host, "--ease-in")).toBe("cubic-bezier(0.4,0,1,1)");
          expect(token(host, "--ease-standard")).toBe("var(--pinkie-motion-ease-standard)");
          expect(token(host, "--ease-spring")).toBe("var(--pinkie-motion-ease-spring)");
        }
        host.className = "unrelated-control";
        expect(token(host, "--ease-standard")).toBe("linear");
        expect(token(host, "--ease-in")).toBe("ease-in");
        expect(token(root, "--ease-in")).toBe("ease-in");
        expect(token(root, "--ease-standard")).toBe("linear");
        expect(token(root, "--ease-in-out")).toBe("ease-in-out");
        expect(token(root, "--pinkie-motion-ease-standard")).toBe("cubic-bezier(0.4,0,0.2,1)");
      }
    } finally {
      host.remove();
      style.remove();
      motion.remove();
      outside.remove();
      if (originalMode === null) {
        root.removeAttribute("data-laolao-mode");
      } else {
        root.setAttribute("data-laolao-mode", originalMode);
      }
    }
  });
});
