import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "mode-menu-fx.css"), "utf8");
const entry = readFileSync(join(import.meta.dirname, "..", "styles.css"), "utf8");
const skin = readFileSync(
  join(import.meta.dirname, "..", "lib", "metre-skin", "metre-skin.ts"),
  "utf8",
);
// Comments dropped and whitespace collapsed, so selectors match however oxfmt wraps them.
const code = css
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\s+/g, " ")
  .replace(/\(\s+/g, "(")
  .replace(/\s+\)/g, ")");

/** Zero-specificity Metre scope every rule carries (metre-skin cannot disable a bundled sheet). */
const M = ':where(html:not([data-laolao-mode="metre"])) ';
const NIGHT = 'html[data-theme-mode="dark"]:where(:not([data-laolao-mode="metre"])) ';

/** Splits a selector list on its top-level commas only. */
function splitTop(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of list) {
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
    }
    if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current.trim());
  return parts;
}

/** Innermost rules: selector -> declarations (one entry per occurrence). */
function rules(source: string): Array<{ selector: string; body: string }> {
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selector: splitTop(match[1]).join(", "),
    body: match[2],
  }));
}

/** End index (exclusive) of the block whose `{` is at or after `from`, braces balanced. */
function blockEnd(source: string, from: number): number {
  let depth = 0;
  for (let i = source.indexOf("{", from); i < source.length; i += 1) {
    if (source[i] === "{") {
      depth += 1;
    } else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return i + 1;
      }
    }
  }
  throw new Error("unbalanced block");
}

/** Text of the first block opened by `prelude`. */
function block(prelude: string): string {
  const start = code.indexOf(`${prelude} {`);
  expect(start, prelude).toBeGreaterThanOrEqual(0);
  return code.slice(start, blockEnd(code, start));
}

/** `source` with every block whose prelude matches `opener` removed. */
function without(source: string, opener: RegExp): string {
  let out = source;
  for (let match = opener.exec(out); match; match = opener.exec(out)) {
    out = out.slice(0, match.index) + out.slice(blockEnd(out, match.index));
  }
  return out;
}

const KEYFRAMES = /@keyframes [\w-]+ \{/;
const MOTION_OK = /@media \(prefers-reduced-motion: no-preference\) \{/;
const REDUCE = "@media (prefers-reduced-motion: reduce)";
const scoped = (list: string) =>
  list
    .split(", ")
    .map((part) => M + part)
    .join(", ");
const REDUCE_ALL = scoped(
  ".laolao-mode-button__portrait, .laolao-mode-button__portrait *, .laolao-mode-fx-burst, .laolao-mode-fx-burst *",
);
const REDUCE_HIDE = scoped(
  ".laolao-mode-button__fx, .laolao-mode-button__fx-bubbles, .laolao-mode-button__fx-star, .laolao-mode-fx-burst",
);
const DAY_INK =
  'html:not([data-pinkie-night]):not([data-theme-mode="dark"]):not([data-laolao-mode="metre"]) :is(.laolao-mode-switcher, .laolao-mode-menu__option)';

function bodyOf(selector: string): string {
  const found = rules(code).find((rule) => rule.selector === selector);
  expect(found, selector).toBeDefined();
  return found?.body ?? "";
}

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

  it("scopes every rule away from Metre, which metre-skin used to get by disabling the <link>", () => {
    // The reason the scope exists: metre-skin switches the legacy sheet off in Metre.
    expect(skin).toMatch(/DECOR_STYLESHEET_PATTERN =[^;]*mode-menu-fx/);
    const outside = without(code, KEYFRAMES);
    const all = rules(outside).flatMap(({ selector }) => splitTop(selector));
    expect(all.length).toBeGreaterThan(80);
    const unscoped = all.filter(
      (part) =>
        part !== ":root" &&
        !part.startsWith(M) &&
        !/^html[^ ]*:where\(:not\(\[data-laolao-mode="metre"\]\)\) /.test(part) &&
        !part.startsWith(DAY_INK),
    );
    expect(unscoped).toEqual([]);
    // The scope adds no specificity, so the cascade against workbench.css etc. is unchanged.
    expect(code).not.toMatch(/(?<!:where\()html:not\(\[data-laolao-mode="metre"\]\) \./);
  });

  it("uses no !important: motion sits behind no-preference and the reduce block still resets it", () => {
    expect(code).not.toContain("!important");
    const outside = without(without(code, KEYFRAMES), MOTION_OK);
    const played = new Set(
      [...outside.matchAll(/animation(?:-name)?: ?([\w-]+)/g)].map((m) => m[1]),
    );
    expect(played).toEqual(new Set(["none"]));

    const reduce = Object.fromEntries(
      rules(block(REDUCE)).map(({ selector, body }) => [selector, body]),
    );
    for (const decl of ["animation: none", "transition: none", "translate: none", "scale: 1"]) {
      expect(reduce[REDUCE_ALL]).toContain(decl);
    }
    expect(reduce[REDUCE_ALL]).toMatch(/rotate: ?0deg/);
    expect(reduce[REDUCE_HIDE]).toContain("display: none");
    // The only static transition (halo opacity) has the same specificity and comes first.
    expect(code.indexOf("transition: opacity")).toBeGreaterThan(0);
    expect(code.indexOf(REDUCE)).toBeGreaterThan(code.lastIndexOf("transition: opacity"));
  });

  it("wins the portrait image fights by specificity", () => {
    // Leaving image: (0,2,1) like the injection's sizing intent, still below workbench.css headers.
    const leaving = bodyOf(
      `${M}.laolao-mode-button__portrait > img.laolao-mode-button__portrait-leaving`,
    );
    expect(leaving).toMatch(/position: ?absolute/);
    expect(leaving).toMatch(/z-index: ?3/);
    expect(leaving).toMatch(/width: ?30px/);
    expect(leaving).toMatch(/height: ?30px/);
    // Menu portrait stays flat against laolao-theme.css `.laolao-mode-menu__option:hover img` (0,2,1).
    const flat = bodyOf(
      `${M}.laolao-mode-menu__option .laolao-mode-button__portrait > img:not(.laolao-mode-button__portrait-leaving)`,
    );
    expect(flat.trim()).toMatch(/^transform: ?none;?$/);
    expect(
      bodyOf(`${M}.laolao-mode-button__portrait > img:not(.laolao-mode-button__portrait-leaving)`),
    ).toMatch(/transform: ?none/);
  });

  it("keeps the night halo and blend rules", () => {
    expect(bodyOf(`${NIGHT}.laolao-mode-button__halo`)).toMatch(/opacity: ?0?\.4\b/);
    expect(
      bodyOf(`${NIGHT}.laolao-mode-button__portrait.is-current .laolao-mode-button__halo`),
    ).toMatch(/opacity: ?0?\.86\b/);
    expect(
      bodyOf(
        `${NIGHT}.laolao-mode-button__portrait[data-mode="project"] .laolao-mode-button__fx::before`,
      ),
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
        `${M}.laolao-mode-button__portrait[data-mode="${mode}"], ${M}.laolao-mode-fx-burst[data-mode="${mode}"]`,
      );
    }
    expect(code).not.toContain(":host-context(");
    expect(code).not.toContain("light-dark(");
  });
});
