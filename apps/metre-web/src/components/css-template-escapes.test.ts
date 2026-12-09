// Guard for VP-EMPTY: inside a Lit css`` tagged template, a single backslash
// before a hex digit (the arrow glyph escape in metre-timeline was one) is an
// invalid template escape. The cooked string becomes undefined, Lit
// stringifies it to "undefined" and the component silently renders with no
// styles at all. CSS escapes in these templates must use a doubled backslash.
//
// The scanner is written without backslash literals on purpose so this file
// cannot itself be mangled by escaping.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const BACKSLASH = String.fromCharCode(92);
const BACKTICK = String.fromCharCode(96);
const OPEN = "css" + BACKTICK;
const HEX = /[0-9a-fA-F]/;

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(full);
    }
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [full] : [];
  });
}

/** Single-backslash hex escapes inside every css`...` template of `text`. */
export function findBadCssEscapes(text: string): string[] {
  const bad: string[] = [];
  let from = 0;
  for (;;) {
    const start = text.indexOf(OPEN, from);
    if (start < 0) {
      return bad;
    }
    let i = start + OPEN.length;
    while (i < text.length && text[i] !== BACKTICK) {
      if (text[i] !== BACKSLASH) {
        i += 1;
        continue;
      }
      let run = 0;
      while (text[i + run] === BACKSLASH) {
        run += 1;
      }
      const next = text[i + run] ?? "";
      if (run % 2 === 1 && HEX.test(next)) {
        bad.push(text.slice(i, i + run + 5));
      }
      i += run + 1;
    }
    from = i + 1;
  }
}

describe("metre-web css`` templates", () => {
  it("flags a single-backslash hex escape and accepts a doubled one", () => {
    const single = OPEN + 'a::before { content: "' + BACKSLASH + '2193"; }' + BACKTICK;
    const doubled = OPEN + 'a::before { content: "' + BACKSLASH + BACKSLASH + '2193"; }' + BACKTICK;
    expect(findBadCssEscapes(single)).toHaveLength(1);
    expect(findBadCssEscapes(doubled)).toEqual([]);
  });

  it("never contain a single-backslash hex escape in metre-web sources", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(srcRoot)) {
      for (const hit of findBadCssEscapes(fs.readFileSync(file, "utf8"))) {
        offenders.push(`${path.relative(srcRoot, file)}: ${hit}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
