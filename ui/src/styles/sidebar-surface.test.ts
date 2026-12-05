// K6-26 surface skin guardrails: the lane rules are enforced as tests.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "sidebar-surface.css"), "utf8");

describe("sidebar surface skin", () => {
  it("never uses !important (cle-core overrides by specificity)", () => {
    expect(css).not.toMatch(/!important/);
  });

  it("never uses light-dark() (cle-core theme model uses data-theme attributes)", () => {
    expect(css).not.toMatch(/light-dark\(/);
  });

  it("carries no brand word or explanatory copy", () => {
    expect(css).not.toMatch(/碧琪|碧琪模型|OpenClaw|C\.le\./);
  });

  it("defines the surface token scale", () => {
    for (const token of ["--sb-ink", "--sb-muted", "--sb-hover", "--sb-active"]) {
      expect(css).toContain(token);
    }
  });

  it("scopes rules to the app sidebar, not the chat-pane sidebar", () => {
    expect(css).toContain(".sidebar .sidebar-recent-session--active");
    expect(css).toContain(".sb-glide");
    // The chat workspace rail is a different surface; this file must not repaint it.
    expect(css).not.toMatch(/\.chat-workspace-rail\s*\{/);
  });

  it("keeps the active-row card and growing indicator from the injection", () => {
    expect(css).toMatch(/\.sidebar-recent-session::before/);
    expect(css).toMatch(/height:\s*14px/);
    expect(css).toMatch(/font-weight:\s*600/);
  });

  it("respects reduced motion", () => {
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
  });
});
