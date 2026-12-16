import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Content-scanning contract over the raw CSS text -- mirrors
// contrast-contract.test.ts's approach: no DOM, no rendering. These classes
// are additive surface vocabulary not yet wired into any Shadow DOM Lit
// component, so this file verifies token discipline and the required
// structural rules directly against the stylesheet source.

const herePath = dirname(fileURLToPath(import.meta.url));
const appSurfaceCss = readFileSync(join(herePath, "app-surface.css"), "utf8");

const BRAND_WORDS = [
  "claude",
  "anthropic",
  "openai",
  "chatgpt",
  "gpt-",
  "gemini",
  "deepseek",
  "llama",
  "mistral",
  "cohere",
  "copilot",
  "antigravity",
];

// Only scan literal var() calls and declarations, not examples in strings or comments.
function cssCode(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (part) =>
    part.startsWith("/") ? " " : '""',
  );
}

function baseMetreTokens(source = readFileSync(join(herePath, "tokens.css"), "utf8")): Set<string> {
  const css = cssCode(source);
  const names = new Set<string>();
  // Gather direct declarations across top-level :root rules. Theme overrides
  // and nested @media rules alone cannot supply the default value.
  let depth = 0;
  let base = false;
  for (const [, text = "", delimiter] of css.matchAll(/([^{};]*)([{};])/g)) {
    if (delimiter === "{") {
      if (depth === 0) {
        // Mask escaped punctuation first: \) cannot end :is(), and \, cannot start a selector.
        let selectors = text.replace(/\\[\\(),]/g, "_");
        while (/\([^()]*\)/.test(selectors)) {
          selectors = selectors.replace(/\([^()]*\)/g, "");
        }
        base = /(?:^|,)\s*:root\s*(?:,|$)/i.test(selectors);
      }
      depth++;
      continue;
    }
    if (depth === 1 && base) {
      const name = /^\s*(--metre-[^\s:]+)\s*:\s*\S/.exec(text)?.[1];
      if (name) {
        names.add(name);
      }
    }
    if (delimiter === "}") {
      depth--;
    }
  }
  return names;
}

describe("app-surface.css token discipline", () => {
  it("contains zero !important declarations", () => {
    expect(appSurfaceCss).not.toMatch(/!important/);
  });

  it("declares zero bare hex color values -- every color flows through var(--metre-*)", () => {
    expect(appSurfaceCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("names no third-party AI brand", () => {
    const haystack = appSurfaceCss.toLowerCase();
    for (const word of BRAND_WORDS) {
      expect(haystack).not.toContain(word);
    }
  });

  it("keeps escaped selector punctuation distinct from a top-level :root", () => {
    const names = baseMetreTokens(String.raw`
      :is([data-glyph=\)], :root, .other)[data-preview] { --metre-preview: white; }
      .preview\,:root { --metre-local: white; }
      .path\\, :root { --metre-base: white; }
    `);
    expect([...names]).toEqual(["--metre-base"]);
  });

  it("every custom-property reference uses a base --metre-* token or --motion-*", () => {
    const refs = [...cssCode(appSurfaceCss).matchAll(/\bvar\(\s*(--[^\s,)]+)/gi)].map((m) => m[1]!);
    expect(refs.some((ref) => ref.startsWith("--metre-"))).toBe(true);
    const names = baseMetreTokens();
    for (const ref of new Set(refs)) {
      if (!ref.startsWith("--motion-")) {
        expect(names, "Missing base token in tokens.css: " + ref).toContain(ref);
      }
    }
  });
});

describe("app-surface.css covers the six K8-3 core surfaces", () => {
  it("styles the timeline turn card surface", () => {
    expect(appSurfaceCss).toMatch(/\.metre-surface-timeline-card\s*\{/);
  });

  it("styles the composer input box and chip surface", () => {
    expect(appSurfaceCss).toMatch(/\.metre-surface-composer-box\s*\{/);
    expect(appSurfaceCss).toMatch(/\.metre-surface-composer-chip\s*\{/);
  });

  it("pixel-perfectly centers the approval modal overlay", () => {
    expect(appSurfaceCss).toMatch(
      /\.metre-surface-approval-overlay\s*\{[^}]*inset:\s*0;[^}]*display:\s*grid;[^}]*place-items:\s*center;/s,
    );
  });

  it("styles the thin disconnect banner", () => {
    expect(appSurfaceCss).toMatch(/\.metre-surface-offline-banner\s*\{/);
  });

  it("styles the pinned-message bar", () => {
    expect(appSurfaceCss).toMatch(/\.metre-surface-pin-bar\s*\{/);
  });

  it("pixel-perfectly centers the lock-screen layout", () => {
    expect(appSurfaceCss).toMatch(
      /\.metre-surface-lock-screen\s*\{[^}]*inset:\s*0;[^}]*display:\s*grid;[^}]*place-items:\s*center;/s,
    );
  });
});

describe("app-surface.css focus-visible contract", () => {
  it("defines at least one high-contrast :focus-visible rule using the accent token", () => {
    expect(appSurfaceCss).toMatch(
      /:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--metre-accent\);/s,
    );
  });
});
