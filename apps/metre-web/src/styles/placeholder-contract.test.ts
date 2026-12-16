import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Placeholders are muted text too. A field without its own ::placeholder rule
// paints the UA grey (#757575: 4.26:1 on --metre-bg by day, 3.97:1 at night)
// instead of --metre-muted, which the token contract in contrast-contract.test.ts
// already holds at >= 4.5:1 on every surface. So every class that carries a
// placeholder attribute must route its ::placeholder colour through the token.

const componentsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "components");

function componentFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      return componentFiles(full);
    }
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [full] : [];
  });
}

/**
 * The ::placeholder selector each field that carries placeholder="…" needs:
 * `.<class>::placeholder`, or `<tag>::placeholder` (under any ancestor, e.g.
 * `.search input::placeholder`) when the field has no class of its own.
 */
function placeholderSelectors(source: string): string[] {
  const selectors: string[] = [];
  for (const tag of source.matchAll(/<(input|textarea)\b[^>]*>/g)) {
    if (!/\splaceholder=/.test(tag[0])) {
      continue;
    }
    const cls = tag[0].match(/\sclass="([a-z0-9_-]+)/i);
    selectors.push(cls ? `\\.${cls[1]}` : `\\b${tag[1]}`);
  }
  return selectors;
}

const files = componentFiles(componentsDir)
  .map((file) => ({ file: relative(componentsDir, file), source: readFileSync(file, "utf8") }))
  .filter(({ source }) => placeholderSelectors(source).length > 0);

describe("metre-web placeholders use the muted token", () => {
  it("finds the fields it guards", () => {
    expect(files.map(({ file }) => file.replace(/\\/g, "/")).toSorted()).toEqual(
      expect.arrayContaining([
        "approval/metre-approval-modal.ts",
        "approval/metre-lock-gate.ts",
        "sidebar/metre-sidebar-panel.ts",
      ]),
    );
  });

  it.each(files)("$file: every placeholder field has ::placeholder { color: var(--metre-muted) }", ({ source }) => {
    for (const selector of placeholderSelectors(source)) {
      const rule = new RegExp(
        `${selector}::placeholder\\s*\\{[^}]*color:\\s*var\\(--metre-muted\\)`,
      );
      expect(source, `${selector}::placeholder`).toMatch(rule);
    }
  });
});
