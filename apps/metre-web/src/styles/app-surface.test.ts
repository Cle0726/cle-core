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

  it("every custom-property reference is a --metre-* or --motion-* token", () => {
    const varRefs = [...appSurfaceCss.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)].map((m) => m[1]);
    expect(varRefs.length).toBeGreaterThan(0);
    for (const ref of varRefs) {
      expect(ref!.startsWith("--metre-") || ref!.startsWith("--motion-")).toBe(true);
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
