import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it("keeps the PR page free of polling, observers, private globals and vendor names", () => {
  const source = readFileSync(join(import.meta.dirname, "metre-pr.ts"), "utf8");
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  expect(code).not.toMatch(
    /(?:setInterval|setTimeout|requestAnimationFrame)\s*(?:\?\.)?\s*\(|MutationObserver|ResizeObserver|IntersectionObserver/,
  );
  expect(code).not.toMatch(/window\.__/);
  expect(source).not.toMatch(/Claude|OpenClaw|Copilot/i);
});
