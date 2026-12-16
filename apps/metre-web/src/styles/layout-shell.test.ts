// apps/metre-web/src/styles/layout-shell.test.ts
// Contract tests for layout-shell.css (K8-3-FRONTEND-DESIGN.md §3.2 L240-241 /
// §3.3 L248 / §5.2). Parses the literal CSS source -- no DOM, no jsdom -- so
// this stays a pure text/regex contract the same way styles/contrast-contract.test.ts
// does for tokens.css/motion.css.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "layout-shell.css"), "utf8");

describe("layout-shell.css: z-index ladder", () => {
  const expectedLadder: ReadonlyArray<[name: string, value: number]> = [
    ["--metre-z-content", 1],
    ["--metre-z-bar", 20],
    ["--metre-z-docked-sidebar", 40],
    ["--metre-z-narrow-overlay", 60],
    ["--metre-z-floating-menu", 120],
    ["--metre-z-approval-modal", 200],
    ["--metre-z-lock-curtain", 300],
  ];

  // Only the plain :root and layer rules in this sheet define the shared ladder.
  // Track enclosing blocks so a conditional rule cannot replace or override one.
  const literalSource = (style: string) =>
    style.replace(
      /\/\*[\s\S]*?\*\/|"(?:\\(?:\r\n|[\s\S])|[^"\\\r\n\f])*"|'(?:\\(?:\r\n|[\s\S])|[^'\\\r\n\f])*'/g,
      (token) => (token.startsWith("/*") ? " " : token.charAt(0).repeat(2)),
    );
  const source = literalSource(css);

  function declarations(selector: string, property: string, input = source) {
    const flags = property === "z-index" ? "gi" : "g";
    const pattern = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]*)`, flags);
    const stack: string[] = [];
    const values: string[] = [];
    for (const [, text = "", brace] of input.matchAll(/([^{}]*)([{}])/g)) {
      if (brace === "{") {
        stack.push(text.trim());
        continue;
      }
      // A selector list can override a layer too. Unrelated shared styles are fine.
      const group = stack.pop() ?? "";
      if (!group.split(",").some((item) => item.trim() === selector)) {
        continue;
      }
      for (const [, value = ""] of text.matchAll(pattern)) {
        expect(stack, `${selector} ${property} must be unconditional`).toHaveLength(0);
        expect(group, `${property} must be declared on ${selector} alone`).toBe(selector);
        values.push(value.trim());
      }
    }
    return values;
  }

  const exampleLayer = ".metre-layer-content { z-index: var(--metre-z-content); }";

  it("keeps an ordinary quoted opening brace out of the rule stack", () => {
    const input = literalSource('.example::before { content: "{"; }\n' + exampleLayer);
    expect(declarations(".metre-layer-content", "z-index", input)).toEqual([
      "var(--metre-z-content)",
    ]);
  });

  it("keeps a layer behind @media despite an ordinary quoted closing brace", () => {
    const input = literalSource(
      '@media print { .example::before { content: "}"; }\n' + exampleLayer + "\n}",
    );
    expect(() => declarations(".metre-layer-content", "z-index", input)).toThrow(
      "must be unconditional",
    );
  });

  it("does not count an ordinary quoted string as a z-index declaration", () => {
    const input = literalSource(
      '.metre-layer-content { --example: "; z-index: var(--metre-z-content);"; }',
    );
    expect(declarations(".metre-layer-content", "z-index", input)).toEqual([]);
  });

  it.each(expectedLadder)("declares %s: %d exactly once in :root", (name, value) => {
    expect(declarations(":root", name)).toEqual([String(value)]);
  });

  it("keeps the actual :root layer values strictly increasing", () => {
    const values = expectedLadder.map(([name]) => Number(declarations(":root", name)[0]));
    for (let i = 1; i < values.length; i += 1) {
      expect(values[i]).toBeGreaterThan(values[i - 1]!);
    }
  });

  it("binds each layer class to its own declared token, without overrides", () => {
    const layers = new Set(["content", "bar", "docked-sidebar", "floating-menu"]);
    for (const [, layer] of source.matchAll(/\.metre-layer-([a-z-]+)\s*\{/g)) {
      layers.add(layer!);
    }
    const tokens = expectedLadder.map(([name]) => name);
    for (const layer of layers) {
      const token = `--metre-z-${layer}`;
      expect(tokens).toContain(token);
      const values = declarations(`.metre-layer-${layer}`, "z-index");
      expect(values, layer).toEqual([
        expect.stringMatching(new RegExp(`^var\\(\\s*${token}\\s*\\)$`)),
      ]);
    }
  });
});

describe("layout-shell.css: split breakpoint & panel/chat minimums", () => {
  it("declares the 920px split breakpoint as a custom property, matching pane-split-store.ts's SPLIT_BREAKPOINT", () => {
    expect(css).toMatch(/--metre-split-breakpoint:\s*920px;/);
  });

  it("declares panel-min (400px), chat-min (520px), and panel-max (900px), matching pane-split-store.ts", () => {
    expect(css).toMatch(/--metre-panel-min:\s*400px;/);
    expect(css).toMatch(/--metre-chat-min:\s*520px;/);
    expect(css).toMatch(/--metre-panel-max:\s*900px;/);
  });

  it("gates the docked-mode min-width rules behind a >=920px media query", () => {
    const dockBlockMatch = css.match(
      /@media \(min-width:\s*920px\)\s*\{[\s\S]*?\n\}\n/,
    );
    expect(dockBlockMatch).not.toBeNull();
    const block = dockBlockMatch?.[0] ?? "";
    expect(block).toMatch(/\[data-split-mode="dock"\]\s*\.metre-shell-panel\s*\{[^}]*min-width:\s*var\(--metre-panel-min\);/);
    expect(block).toMatch(/\[data-split-mode="dock"\]\s*\.metre-shell-main\s*\{[^}]*min-width:\s*var\(--metre-chat-min\);/);
  });
});

describe("layout-shell.css: stage minimum height (1024\u00d7700 compact screens)", () => {
  it("declares a >=180px stage minimum height, matching the recap-bar's 52px-does-not-cover-stage contract", () => {
    expect(css).toMatch(/--metre-stage-min-h:\s*180px;/);
    expect(css).toMatch(/\.metre-shell-stage\s*\{[^}]*min-height:\s*var\(--metre-stage-min-h\);/);
  });
});

describe("layout-shell.css: narrow-screen overlay never covers the topbar (#834)", () => {
  it("positions the overlay panel's top edge via the shared --topbar-h token, never a hardcoded 0", () => {
    const overlayBlockMatch = css.match(
      /@media \(max-width:\s*919px\)\s*\{[\s\S]*?\n\}\n/,
    );
    expect(overlayBlockMatch).not.toBeNull();
    const block = overlayBlockMatch?.[0] ?? "";
    expect(block).toMatch(/\[data-split-mode="overlay"\]\s*\.metre-shell-panel\s*\{[^}]*top:\s*var\(--topbar-h,\s*0px\);/);
  });

  it("uses the narrow-overlay z-index variable for the overlay panel, matching the shared ladder", () => {
    const overlayBlockMatch = css.match(
      /@media \(max-width:\s*919px\)\s*\{[\s\S]*?\n\}\n/,
    );
    const block = overlayBlockMatch?.[0] ?? "";
    expect(block).toMatch(/z-index:\s*var\(--metre-z-narrow-overlay\);/);
  });

  it("the overlay breakpoint (max-width: 919px) is the exact complement of the dock breakpoint (min-width: 920px), with no gap or overlap", () => {
    expect(css).toMatch(/@media \(min-width:\s*920px\)/);
    expect(css).toMatch(/@media \(max-width:\s*919px\)/);
  });
});

describe("layout-shell.css: brand neutrality & no !important", () => {
  it("contains zero !important declarations", () => {
    expect(css).not.toMatch(/!important/);
  });

  it("contains no third-party brand names", () => {
    const lowered = css.toLowerCase();
    for (const brand of ["claude", "anthropic", "openai", "gpt", "gemini", "codex"]) {
      expect(lowered).not.toContain(brand);
    }
  });
});
