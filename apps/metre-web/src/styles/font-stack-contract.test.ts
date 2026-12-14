/* @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// K8-3 §3.1: verify the declared fallback order, not installed fonts or rendered glyphs.
const stacks = [
  {
    token: "--metre-sans",
    names: ["PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC"],
    fallback: "sans-serif",
  },
  {
    token: "--metre-serif",
    names: ["Songti SC", "Noto Serif CJK SC", "Source Han Serif SC"],
    fallback: "serif",
  },
  {
    token: "--metre-mono",
    names: ["Cascadia Code", "Consolas"],
    fallback: "monospace",
  },
];

// jsdom leaves var() unresolved on font-family. Accept a fallback (even a
// nested var), but nothing after the outer call. Ignore quoted punctuation.
function bindsSans(font: string): boolean {
  const value = font
    .replace(/\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\\./g, (part) =>
      part.startsWith("/*") ? " " : "_",
    )
    .trim();
  if (/^var\(\s*(--[^\s,)]+)\s*[,)]/i.exec(value)?.[1] !== "--metre-sans") {
    return false;
  }
  let depth = 0;
  for (const match of value.matchAll(/[()]/g)) {
    depth += match[0] === "(" ? 1 : -1;
    if (depth === 0) {
      return match.index === value.length - 1;
    }
  }
  return false;
}

describe("Metre base typography", () => {
  const style = document.createElement("style");
  beforeAll(() => {
    const here = dirname(fileURLToPath(import.meta.url));
    style.textContent = readFileSync(join(here, "tokens.css"), "utf8");
    document.head.append(style);
  });
  afterAll(() => style.remove());

  it.each(stacks)(
    "keeps the platform fallbacks in order for $token",
    ({ token, names, fallback }) => {
      const elements =
        token === "--metre-sans"
          ? [document.documentElement, document.body]
          : [document.documentElement];
      for (const element of elements) {
        const probe = document.createElement("span").style;
        probe.fontFamily = getComputedStyle(element).getPropertyValue(token);
        const stack = probe.fontFamily
          .toLowerCase()
          .split(",")
          .map((part) => part.trim());

        // Named faces can be quoted. Generic families must remain unquoted keywords.
        expect(stack.pop()).toBe(fallback);
        if (token === "--metre-mono") {
          expect(stack.shift()).toBe("ui-monospace");
        }
        expect(stack.map((face) => face.replace(/^"(.+)"$/, "$1"))).toEqual(
          names.map((name) => name.toLowerCase()),
        );
      }
    },
  );

  it.each(["html", "body"])("binds %s text to the sans stack", (tag) => {
    const element = tag === "html" ? document.documentElement : document.body;
    expect(bindsSans(getComputedStyle(element).fontFamily)).toBe(true);
  });
});
