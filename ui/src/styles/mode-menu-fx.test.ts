import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "mode-menu-fx.css"), "utf8");
const entry = readFileSync(join(import.meta.dirname, "..", "styles.css"), "utf8");
// Comments dropped and whitespace collapsed, so selectors match however oxfmt wraps them.
const code = css
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\s+/g, " ")
  .replace(/\(\s+/g, "(")
  .replace(/\s+\)/g, ")");

function normalizeSelector(selector: string): string {
  return selector
    .split(",")
    .map((part) => part.trim())
    .join(", ");
}

/** Innermost rules: selector -> declarations (one entry per occurrence). */
function rules(source: string): Array<{ selector: string; body: string }> {
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selector: normalizeSelector(match[1]),
    body: match[2],
  }));
}

/** Text of the first block opened by `prelude`, braces balanced. */
function block(prelude: string): string {
  const start = code.indexOf(`${prelude} {`);
  expect(start, prelude).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let i = code.indexOf("{", start); i < code.length; i += 1) {
    if (code[i] === "{") {
      depth += 1;
    } else if (code[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return code.slice(start, i + 1);
      }
    }
  }
  throw new Error(`unbalanced block: ${prelude}`);
}

function importantProps(source: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const { selector, body } of rules(source)) {
    for (const decl of body.split(";")) {
      if (decl.includes("!important")) {
        const prop = decl.split(":")[0].trim();
        found.set(selector, [...(found.get(selector) ?? []), prop]);
      }
    }
  }
  return found;
}

const REDUCE = "@media (prefers-reduced-motion: reduce)";
const REDUCE_ALL =
  ".laolao-mode-button__portrait, .laolao-mode-button__portrait *, .laolao-mode-fx-burst, .laolao-mode-fx-burst *";
const REDUCE_HIDE =
  ".laolao-mode-button__fx, .laolao-mode-button__fx-bubbles, .laolao-mode-button__fx-star, .laolao-mode-fx-burst";
const DAY_INK =
  'html:not([data-pinkie-night]):not([data-theme-mode="dark"]):not([data-laolao-mode="metre"]) :is(.laolao-mode-switcher, .laolao-mode-menu__option)';

describe("mode-menu-fx.css", () => {
  it("is imported by the styles entry", () => {
    expect(entry).toContain('@import "./styles/mode-menu-fx.css";');
  });

  it("defines every keyframes animation it plays", () => {
    const defined = new Set([...code.matchAll(/@keyframes ([\w-]+)/g)].map((m) => m[1]));
    const played = new Set([...code.matchAll(/animation(?:-name)?: ?([\w-]+)/g)].map((m) => m[1]));
    played.delete("none");
    expect(played.size).toBeGreaterThan(0);
    for (const name of played) {
      expect(defined, name).toContain(name);
    }
    expect(defined.size).toBe(26);
  });

  it("gives the legacy motion-system tokens a fallback", () => {
    // --motion-* / --ease-in / --ease-standard only exist in the legacy laolao-motion-system.css.
    expect(code).not.toMatch(/var\(--(?:motion-(?:fast|base|slow)|ease-in|ease-standard)\)/);
    expect(code).toContain("var(--motion-slow, 420ms)");
    expect(code).toContain("var(--motion-base, 220ms)");
    expect(code).toContain("var(--motion-fast, 160ms)");
  });

  it("keeps !important only where the injection needed it", () => {
    const found = importantProps(code);
    expect(Object.fromEntries(found)).toEqual({
      ".laolao-mode-button__portrait > img:not(.laolao-mode-button__portrait-leaving)": [
        "transform",
      ],
      ".laolao-mode-button__portrait-leaving": ["position", "z-index", "width", "height"],
      [REDUCE_ALL]: ["animation", "transition", "translate", "scale", "rotate"],
      [REDUCE_HIDE]: ["display"],
    });
    const reduce = importantProps(block(REDUCE));
    expect(reduce.get(REDUCE_ALL)).toHaveLength(5);
    expect(reduce.get(REDUCE_HIDE)).toEqual(["display"]);
  });

  it("keeps the night halo and blend rules", () => {
    const night = rules(code).filter(({ selector }) =>
      selector.startsWith('html[data-theme-mode="dark"]'),
    );
    const bodies = Object.fromEntries(night.map(({ selector, body }) => [selector, body.trim()]));
    expect(bodies['html[data-theme-mode="dark"] .laolao-mode-button__halo']).toMatch(
      /opacity: ?0?\.4\b/,
    );
    expect(
      bodies[
        'html[data-theme-mode="dark"] .laolao-mode-button__portrait.is-current .laolao-mode-button__halo'
      ],
    ).toMatch(/opacity: ?0?\.86\b/);
    expect(
      bodies[
        'html[data-theme-mode="dark"] .laolao-mode-button__portrait[data-mode="project"] .laolao-mode-button__fx::before'
      ],
    ).toMatch(/mix-blend-mode: ?screen/);
  });

  it("darkens the day mode-name ink only outside night and Metre", () => {
    const ink = Object.fromEntries(
      rules(code)
        .filter(({ selector }) => selector.startsWith(DAY_INK))
        .map(({ selector, body }) => [selector.slice(DAY_INK.length), body.trim()]),
    );
    expect(ink['[data-mode="chat"]']).toContain("--mode-button-ink: #a0456e");
    expect(ink['[data-mode="project"]']).toContain("--mode-button-ink: #336e6e");
    expect(ink['[data-mode="thinking"]']).toContain("--mode-button-ink: #875289");
  });

  it("colours all five modes and uses no host-context or light-dark()", () => {
    for (const mode of ["chat", "project", "thinking", "learning", "unrestricted"]) {
      expect(code).toContain(
        `.laolao-mode-button__portrait[data-mode="${mode}"], .laolao-mode-fx-burst[data-mode="${mode}"]`,
      );
    }
    expect(code).not.toContain(":host-context(");
    expect(code).not.toContain("light-dark(");
  });
});
