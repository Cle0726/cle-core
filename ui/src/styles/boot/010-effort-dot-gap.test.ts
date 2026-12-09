// The Metre tempo dot (.pinkie-effort-trigger::before: left 2px, 4px wide, drawn
// by a rule with five id :not()s) must sit at least 4px clear of the chip label.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "010-effort-dot-gap.css"), "utf8");
const body = css.replace(/\/\*[\s\S]*?\*\//g, "");
const DOT_LEFT = 2;
const DOT_WIDTH = 4;
const DOT_RULE_IDS = 5;

function rules(): Array<{ selector: string; decls: string }> {
  return [...body.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({
    selector: m[1].replace(/\s+/g, " ").trim(),
    decls: m[2],
  }));
}

describe("Metre effort chip dot gap", () => {
  it("has exactly one rule, scoped to the Metre composer effort chip", () => {
    const all = rules();
    expect(all).toHaveLength(1);
    expect(all[0].selector).toMatch(/^html\[data-laolao-mode="metre"\]/);
    expect(all[0].selector).toMatch(/ \.agent-chat__input \.pinkie-effort-trigger$/);
  });

  it("outranks the rule that draws the dot without !important", () => {
    expect(body).not.toMatch(/!important/);
    const ids = rules()[0].selector.match(/:not\(\s*#/g) ?? [];
    expect(ids.length).toBeGreaterThan(DOT_RULE_IDS);
  });

  it("starts the label at least 4px past the dot's right edge", () => {
    const pad = /padding-left:\s*(\d+(?:\.\d+)?)px/.exec(rules()[0].decls);
    expect(pad).not.toBeNull();
    expect(Number(pad![1]) - (DOT_LEFT + DOT_WIDTH)).toBeGreaterThanOrEqual(4);
  });

  it("only moves the label start, nothing else", () => {
    const props = rules()[0]
      .decls.split(";")
      .map((d) => d.split(":")[0].trim())
      .filter(Boolean);
    expect(props).toEqual(["padding-left"]);
  });
});
