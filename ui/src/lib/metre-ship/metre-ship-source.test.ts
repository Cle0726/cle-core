import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it("keeps the changes panel free of merge calls, polling and private global writes", () => {
  const source = readFileSync(join(import.meta.dirname, "metre-ship.ts"), "utf8");
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  expect(code).not.toMatch(
    /(?:setInterval|setTimeout|requestAnimationFrame)\s*(?:\?\.)?\s*\(|MutationObserver/,
  );
  expect(code).not.toMatch(/\bwindow\s*\.\s*__[\w$]+\s*=(?!=)/);
  expect(code).not.toMatch(/(?:pr|ship)\.merge/);
});
