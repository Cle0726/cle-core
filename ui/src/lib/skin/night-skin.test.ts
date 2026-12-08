// @vitest-environment node
// Control UI tests cover the native-DOM half of the legacy laolao-night.css (night-skin.css).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { auditSkinCssInvariants, checkCssBraceBalance } from "./skin-catalog.ts";

function resolveUiPath(relative: string): string {
  const fromRepoRoot = path.resolve(process.cwd(), "ui", relative);
  if (existsSync(fromRepoRoot)) {
    return fromRepoRoot;
  }
  const fromUiRoot = path.resolve(process.cwd(), relative);
  if (existsSync(fromUiRoot)) {
    return fromUiRoot;
  }
  throw new Error(`Could not resolve "${relative}" from cwd ${process.cwd()}`);
}

const css = readFileSync(resolveUiPath("src/styles/night-skin.css"), "utf8");
const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, "");

/** Splits a selector list on top-level commas (ignores commas inside `:is()` / `:not()`). */
function splitSelectorList(selector: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of selector) {
    if (ch === "(" || ch === "[") {
      depth += 1;
    } else if (ch === ")" || ch === "]") {
      depth -= 1;
    }
    if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) {
    parts.push(current.trim());
  }
  return parts;
}

const selectors = [...cssNoComments.matchAll(/([^{}]+)\{/g)].flatMap((match) =>
  splitSelectorList(match[1].trim()),
);

describe("night-skin.css", () => {
  it("carries the migrated native rules", () => {
    expect(selectors.length).toBeGreaterThanOrEqual(130);
  });

  it("has balanced braces", () => {
    expect(checkCssBraceBalance(css).balanced).toBe(true);
  });

  it("has no override flags, light-dark() or JS globals", () => {
    const audit = auditSkinCssInvariants(css);
    expect(audit.importantCount).toBe(0);
    expect(audit.lightDarkCount).toBe(0);
    expect(audit.forbiddenGlobalCount).toBe(0);
  });

  it("drops the legacy :not(#id) weight boosters", () => {
    expect(cssNoComments).not.toMatch(/:not\(#/);
  });

  it("scopes every selector to html[data-pinkie-night]", () => {
    const unscoped = selectors.filter((s) => !s.startsWith("html[data-pinkie-night]"));
    expect(unscoped).toEqual([]);
  });

  it("defines the night palette tokens on the root", () => {
    for (const token of ["--n-base", "--n-surface", "--n-ink", "--n-muted", "--n-line"]) {
      expect(cssNoComments).toMatch(new RegExp(`${token}\\s*:`));
    }
  });

  it("leaves rules for legacy-injection-only DOM in laolao-night.css", () => {
    for (const legacy of [
      ".laolao-learning-stage",
      ".laolao-learning-notes",
      ".laolao-memory-",
      "#pinkie-laser-",
      ".laolao-splash",
      ".laolao-mode-transition",
      ".pinkie-model-current",
      ".laolao-session-controls",
      ".laolao-context-viewer",
    ]) {
      expect(cssNoComments).not.toContain(legacy);
    }
  });

  // Option B: the night skin import is deferred to a separate cutover (see
  // ui/src/styles/skin-imports.test.ts), so styles.css must not pull it in yet.
  it("is not imported by ui/src/styles.css yet (deferred night cutover)", () => {
    const stylesCss = readFileSync(resolveUiPath("src/styles.css"), "utf8");
    expect(stylesCss).not.toContain("night-skin.css");
  });
});
