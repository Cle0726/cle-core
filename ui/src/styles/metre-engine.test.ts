// @vitest-environment node
// K6 metre-engine: native styles moved from super-pinkie laolao-metre-engine.css.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { auditSkinCssInvariants, checkCssBraceBalance } from "../lib/skin/skin-catalog.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.resolve(here, "./metre-engine.css"), "utf8");
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");
const codeDir = path.resolve(here, "../lib/metre-engine");
const code = readdirSync(codeDir)
  .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
  .map((name) => readFileSync(path.join(codeDir, name), "utf8"))
  .join("\n");

// Modifiers the injection never styled either: hooks for code, not looks.
// pk-eng-card--setup: paintSetup finds the banner's setup card by it;
// pk-eng-chip--tree: marks the 新工作树 chip (styled by pk-eng-chip--plan).
const HOOK_ONLY = new Set(["pk-eng-card--setup", "pk-eng-chip--tree"]);

function declarationsFor(selector: string): string {
  const out: string[] = [];
  for (const match of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const header = (match[1] ?? "").replace(/\s+/g, " ").trim();
    if (header === selector) {
      out.push(match[2] ?? "");
    }
  }
  return out.join(";").replace(/\s+/g, " ");
}

describe("metre-engine.css", () => {
  it("has balanced braces and no forced overrides or :host-context()", () => {
    expect(checkCssBraceBalance(css).balanced).toBe(true);
    expect(auditSkinCssInvariants(css).importantCount).toBe(0);
    expect(css).not.toContain(":host-context(");
  });

  it("styles every modifier class the native engine code draws", () => {
    const modifiers = [...new Set(code.match(/pk-eng-[a-z0-9_]+--[a-z0-9-]+/g) ?? [])];
    expect(modifiers.length).toBeGreaterThan(0);
    const unstyled = modifiers.filter(
      (cls) => !HOOK_ONLY.has(cls) && !new RegExp(`\\.${cls}(?![a-z0-9_-])`).test(rules),
    );
    expect(unstyled).toEqual([]);
  });

  it("hides the closed changes drawer and lets it cover the stage below 860px", () => {
    expect(declarationsFor(".pk-eng-drawer[hidden]")).toContain("display: none");
    expect(declarationsFor(".pk-eng-drawer")).toContain("grid-column: 2");
    const from = rules.indexOf("@media (max-width: 860px)");
    expect(from).toBeGreaterThan(0);
    const narrow = rules.slice(from, rules.indexOf("@media", from + 1));
    expect(narrow).toMatch(
      /\.pk-eng-stage--drawer \.pk-eng-drawer \{[^}]*position: absolute;[^}]*inset: 0;/,
    );
    expect(narrow).toContain("grid-template-columns: minmax(0, 1fr) 0");
  });

  it("keeps the remove-account / remove-engine link in the warning colour", () => {
    expect(declarationsFor(".pk-eng-setup__link--warn")).toContain(
      "color: var(--metre-warn, #9a4a1f)",
    );
  });
});
