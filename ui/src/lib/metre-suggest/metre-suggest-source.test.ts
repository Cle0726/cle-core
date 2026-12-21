import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it.each(["metre-suggest.ts", "metre-suggest-boot.ts"])(
  "%s adds no timers, observers or private globals",
  (name) => {
    const source = readFileSync(join(import.meta.dirname, name), "utf8");
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code).not.toMatch(/setInterval|setTimeout|MutationObserver|ResizeObserver|window\.__/);
  },
);
