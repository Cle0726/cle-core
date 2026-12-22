// K6 Metre session board: laolao-metre-session-board.css now lives in
// session-board.css. These tests pin the port 1:1 and enforce the lane rules.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "session-board.css"), "utf8");
const styles = readFileSync(join(import.meta.dirname, "..", "..", "styles.css"), "utf8");

// Rules of super-pinkie ui/injections/laolao-metre-session-board.css (origin/main).
// The injection is deleted once K6 lands, so the test carries its own copy.
const LEGACY = `
[data-metre-board] .pk-sb-metre { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
[data-metre-board] .pk-sb-metre .pk-sb-sum { margin: 0; font: 400 14px/1.4 var(--metre-serif, Georgia, serif); color: var(--metre-text, #1F1E1D); }
[data-metre-board] .pk-sb-metre .pk-sb-list { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--metre-line, #E8E6DC); }
[data-metre-board] .pk-sb-metre .pk-sb-row {
  display: grid; grid-template-columns: 16px 48px minmax(0, 1fr) minmax(0, 1.2fr) 108px 64px 20px; grid-template-areas: none;
  align-items: center; column-gap: 10px; padding: 8px 4px; border-bottom: 1px solid var(--metre-line, #E8E6DC);
  border-radius: 0; cursor: pointer; outline: none; color: var(--metre-text, #1F1E1D); font-size: 13px;
}
[data-metre-board] .pk-sb-metre .pk-sb-row > * { grid-area: auto; }
[data-metre-board] .pk-sb-metre .pk-sb-row:hover { background: var(--metre-hover, #EFEDE8); }
[data-metre-board] .pk-sb-metre .pk-sb-row:focus-visible { box-shadow: inset 2px 0 0 var(--metre-accent, #96681C); background: var(--metre-hover, #EFEDE8); }
[data-metre-board] .pk-sb-metre .pk-sb-row[data-state="ask"] { box-shadow: inset 2px 0 0 var(--metre-accent, #96681C); background: none; }
[data-metre-board] .pk-sb-metre .pk-sb-row[data-offline="1"] { color: var(--metre-muted, #73726C); opacity: 1; }
[data-metre-board] .pk-sb-metre .pk-sb-row.is-child { margin-left: 0; padding-left: 24px; }
[data-metre-board] .pk-sb-metre .pk-sb-lamp { justify-self: center; width: 8px; height: 8px; background: var(--metre-line-strong, #D9D6CC); }
[data-metre-board] .pk-sb-metre .pk-sb-lamp[data-lit="1"] { background: var(--metre-accent, #96681C); }
[data-metre-board] .pk-sb-metre .pk-sb-mode { padding: 0; background: none; border-radius: 0; font: 500 10.5px/1 var(--metre-mono, ui-monospace, Consolas, monospace); letter-spacing: 0.08em; color: var(--metre-muted, #73726C); white-space: nowrap; }
[data-metre-board] .pk-sb-metre .pk-sb-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 400; }
[data-metre-board] .pk-sb-metre .pk-sb-doing { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--metre-muted, #73726C); }
[data-metre-board] .pk-sb-metre .pk-sb-row[data-state="ask"] .pk-sb-doing { color: var(--metre-accent, #96681C); font-weight: 400; }
[data-metre-board] .pk-sb-metre .pk-sb-time { font: 400 11.5px/1 var(--metre-mono, ui-monospace, Consolas, monospace); font-variant-numeric: tabular-nums; text-align: right; color: var(--metre-muted, #73726C); white-space: nowrap; }
[data-metre-board] .pk-sb-metre .pk-sb-use { display: block; width: 64px; height: 1px; border-radius: 0; overflow: visible; background: var(--metre-line-strong, #D9D6CC); }
[data-metre-board] .pk-sb-metre .pk-sb-use i { display: block; height: 3px; margin-top: -1px; border-radius: 0; background: var(--metre-text, #1F1E1D); }
[data-metre-board] .pk-sb-metre .pk-sb-use.is-over i { background: var(--metre-accent, #96681C); }
[data-metre-board] .pk-sb-metre .pk-sb-more { border: 0; background: none; padding: 0; color: var(--metre-muted, #73726C); font-size: 15px; cursor: pointer; }
[data-metre-board] .pk-sb-metre .pk-sb-more[aria-expanded="true"] { transform: rotate(90deg); }
[data-metre-board] .pk-sb-metre .pk-sb-kids { grid-column: 3 / -1; justify-self: start; border: 0; background: none; padding: 0; color: var(--metre-accent, #96681C); font-size: 12px; cursor: pointer; }
[data-metre-board] .pk-sb-metre .pk-sb-fold, [data-metre-board] .pk-sb-metre .pk-sb-kid-more { list-style: none; margin: 0; padding: 6px 4px 6px 30px; font-size: 12px; color: var(--metre-muted, #73726C); border-bottom: 1px solid var(--metre-line, #E8E6DC); }
[data-metre-board] .pk-sb-metre .pk-sb-fold button { border: 0; background: none; padding: 0; font: inherit; color: var(--metre-accent, #96681C); cursor: pointer; }
[data-metre-board] .pk-sb-metre .pk-sb-detail-row { list-style: none; margin: 0; padding: 6px 4px 10px 30px; border-bottom: 1px solid var(--metre-line, #E8E6DC); }
[data-metre-board] .pk-sb-metre .pk-sb-detail { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 12px; margin: 0; font-size: 12px; }
[data-metre-board] .pk-sb-metre .pk-sb-detail dt { color: var(--metre-muted, #73726C); }
[data-metre-board] .pk-sb-metre .pk-sb-detail dd { margin: 0; overflow-wrap: anywhere; }
[data-metre-board] .pk-sb-metre .pk-sb-sub { margin: 8px 0 0; font: 500 10.5px/1 var(--metre-mono, ui-monospace, Consolas, monospace); letter-spacing: 0.12em; color: var(--metre-muted, #73726C); }
[data-metre-board] .pk-sb-metre .pk-sb-offline { margin: 0; font-size: 12px; color: var(--metre-accent, #96681C); }
[data-metre-board] .pk-sb-metre .pk-sb-empty { flex-direction: row; align-items: center; gap: 10px; padding: 16px 0; color: var(--metre-muted, #73726C); font-size: 13px; }
[data-metre-board] .pk-sb-metre .pk-sb-empty p { margin: 0; }
@container metre-board (max-width: 720px) {
  [data-metre-board] .pk-sb-metre .pk-sb-row { grid-template-columns: 16px auto minmax(0, 1fr) auto 20px; }
  [data-metre-board] .pk-sb-metre .pk-sb-doing { grid-column: 3 / 5; grid-row: 2; }
  [data-metre-board] .pk-sb-metre .pk-sb-use { display: none; }
}
`;

const SCOPE = "[data-metre-board] .pk-sb-metre";
const NARROW = "@container metre-board (max-width: 720px)";

interface Rule {
  scope: string;
  selector: string;
  decls: Record<string, string>;
}

const normalize = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

// Flat rule list: at-rule heads become the scope of the rules nested in them.
function parseRules(source: string): Rule[] {
  const rules: Rule[] = [];
  const scopes: string[] = [];
  let current: Rule | null = null;
  let buf = "";
  const flushDecl = () => {
    const text = buf.trim();
    buf = "";
    if (!current || !text) {
      return;
    }
    const colon = text.indexOf(":");
    current.decls[text.slice(0, colon).trim()] = normalize(text.slice(colon + 1));
  };
  for (const ch of source.replace(/\/\*[\s\S]*?\*\//g, "")) {
    if (ch === "{") {
      const head = buf.trim().replace(/\s+/g, " ");
      buf = "";
      if (head.startsWith("@")) {
        scopes.push(head);
      } else {
        const selector = head
          .split(",")
          .map((part) => part.trim())
          .join(", ");
        current = { scope: scopes.join(" "), selector, decls: {} };
        rules.push(current);
      }
    } else if (ch === ";") {
      flushDecl();
    } else if (ch === "}") {
      if (current) {
        flushDecl();
        current = null;
      } else {
        buf = "";
        scopes.pop();
      }
    } else {
      buf += ch;
    }
  }
  return rules;
}

const byKey = (list: Rule[]) =>
  Object.fromEntries(list.map((rule) => [`${rule.scope}|${rule.selector}`, rule.decls]));

const rules = parseRules(css);
const metreRules = rules.filter((rule) => rule.selector.includes(".pk-sb-metre"));
const port = byKey(metreRules);
const legacy = byKey(parseRules(LEGACY));
const decls = (selector: string, scope = "") => port[`${scope}|${selector}`];

describe("session board stylesheet (Metre skin)", () => {
  it("is imported into the main stylesheet chain", () => {
    expect(styles).toMatch(/^@import "\.\/styles\/chat\/session-board\.css";$/m);
  });

  it("never uses !important or :host-context(, not even in comments", () => {
    expect(css).not.toContain("!important");
    expect(css).not.toContain(":host-context(");
  });

  it("scopes every Metre rule under [data-metre-board] .pk-sb-metre", () => {
    expect(metreRules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      if (
        !rule.selector.includes(".pk-sb-metre") &&
        !rule.selector.includes("[data-metre-board]")
      ) {
        continue;
      }
      for (const part of rule.selector.split(", ")) {
        expect(part === SCOPE || part.startsWith(`${SCOPE} `), part).toBe(true);
      }
    }
  });

  it("carries every rule of laolao-metre-session-board.css with the same declarations", () => {
    expect(Object.keys(legacy)).toHaveLength(36);
    expect(port).toEqual(legacy);
  });

  it("styles the fold and the hidden-children rows", () => {
    expect(decls(`${SCOPE} .pk-sb-fold, ${SCOPE} .pk-sb-kid-more`)).toEqual({
      "list-style": "none",
      margin: "0",
      padding: "6px 4px 6px 30px",
      "font-size": "12px",
      color: "var(--metre-muted, #73726c)",
      "border-bottom": "1px solid var(--metre-line, #e8e6dc)",
    });
    expect(decls(`${SCOPE} .pk-sb-fold button`)).toMatchObject({
      font: "inherit",
      color: "var(--metre-accent, #96681c)",
    });
  });

  it("lays rows out on the Metre grid", () => {
    expect(decls(`${SCOPE} .pk-sb-row`)).toEqual({
      display: "grid",
      "grid-template-columns": "16px 48px minmax(0, 1fr) minmax(0, 1.2fr) 108px 64px 20px",
      "grid-template-areas": "none",
      "align-items": "center",
      "column-gap": "10px",
      padding: "8px 4px",
      "border-bottom": "1px solid var(--metre-line, #e8e6dc)",
      "border-radius": "0",
      cursor: "pointer",
      outline: "none",
      color: "var(--metre-text, #1f1e1d)",
      "font-size": "13px",
    });
    expect(decls(`${SCOPE} .pk-sb-row > *`)).toEqual({ "grid-area": "auto" });
    expect(decls(`${SCOPE} .pk-sb-row.is-child`)).toEqual({
      "margin-left": "0",
      "padding-left": "24px",
    });
  });

  it("indents the detail row like the fold", () => {
    expect(decls(`${SCOPE} .pk-sb-detail-row`)).toEqual({
      "list-style": "none",
      margin: "0",
      padding: "6px 4px 10px 30px",
      "border-bottom": "1px solid var(--metre-line, #e8e6dc)",
    });
  });

  it("narrows the row inside a docked board (container query)", () => {
    expect(css).toContain(`${NARROW} {`);
    expect(decls(`${SCOPE} .pk-sb-row`, NARROW)).toEqual({
      "grid-template-columns": "16px auto minmax(0, 1fr) auto 20px",
    });
    expect(decls(`${SCOPE} .pk-sb-doing`, NARROW)).toEqual({
      "grid-column": "3 / 5",
      "grid-row": "2",
    });
    expect(decls(`${SCOPE} .pk-sb-use`, NARROW)).toEqual({ display: "none" });
  });
});

it("keeps the day panel opaque and leaves room for the top inset", () => {
  const panel = css.match(/(?:^|\n)\.pk-sb-panel \{([^}]*)\}/)?.[1];
  expect(panel).not.toMatch(/background:\s*var\(--pt-card/);
  expect(panel).toMatch(/background:\s*#[0-9a-f]{3,6}\b/i);
  expect(panel).toMatch(/top:\s*var\(--pk-sb-top,\s*12px\)/);
});
