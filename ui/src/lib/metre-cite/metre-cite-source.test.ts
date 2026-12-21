import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it.each([
  "metre-cite",
  "metre-cite-controller",
  "metre-cite-boot",
  "metre-read",
  "metre-read-boot",
])("%s uses shared observers and no new private window properties", (name) => {
  const folder = name.startsWith("metre-read") ? "metre-read" : "metre-cite";
  const source = readFileSync(join(import.meta.dirname, "..", folder, name + ".ts"), "utf8");
  expect(source).not.toMatch(/new\s+MutationObserver|setInterval\s*\(|window\.__\w+\s*=(?!=)/);
});

it("scopes citation and read-aloud styles to Metre", () => {
  const css = readFileSync(join(import.meta.dirname, "../../styles/metre-cite.css"), "utf8");
  expect(css.split("\n").length).toBeLessThanOrEqual(122);
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/[^{}]+(?=\{)/g) ?? [];
  expect(rules.length).toBeGreaterThan(0);
  for (const rule of rules) {
    if (!/^(?:@|from$|to$)/.test(rule.trim()))
      expect(rule).toContain('html[data-laolao-mode="metre"]');
  }
});
