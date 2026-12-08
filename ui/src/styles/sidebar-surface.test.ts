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

// Rule body for an exact selector (whitespace-normalised), or null.
function ruleBody(selector: string): string | null {
  const norm = (value: string) => value.replace(/\s+/g, " ").trim();
  const want = norm(selector);
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const match of flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (norm(match[1]) === want) {
      return norm(match[2]);
    }
  }
  return null;
}

// Parity ledger against super-pinkie ui/injections/laolao-sidebar-surface.css.
// Every rule group of the injection lands in exactly one bucket; only the
// "native" bucket is painted here, the rest names who owns it.
const PARITY = {
  native: [
    "surface: shell-nav / sidebar mist / right-edge fade / flat chrome (K6-26 #155)",
    "rows: transparent rounded rows, active card + growing dot, sliding glow (K6-26 #155)",
    "footer + brand icons: icon-only, lift on hover (K6-26 #155)",
    "rows: hover fallback while no glow is mounted",
    "classic 'more' row: 33px indent, 13px ink label in normal case",
    "S1/S12: new session as a quiet 32px shortcut row, accent plus",
    "S1/S12: worktree twin hidden",
    "collapsed rail: 36px centred new-session icon, label hidden",
  ],
  ownedElsewhere: {
    "autohide slide-out / card / peek / edge handle": "sidebar-autohide (#494)",
    "grid-template-columns layout rewrite": "side-layout (#500)",
  },
  injectionDomOnly: [
    "#laolao-session-manager group heads / rows / fold / origin / away / workers / fade mask",
    ".laolao-session-controls search pill, managed buttons, .pinkie-sidebar-entry",
    ".pinkie-session-search-* dialog (S8)",
    ".pinkie-connection-status (S6)",
    "new-session ::after shortcut hint (data-pinkie-shortcut)",
    ".laolao-group__label small muted section caption",
  ],
  notApplicable: {
    "≤1100 drawer solid base (B11·S5)": "native --panel is opaque in every theme",
    "night --sb-status-* values": "no native consumer of --sb-status-* yet",
  },
} as const;

describe("sidebar surface parity with the legacy injection", () => {
  it("accounts for every injection rule group exactly once", () => {
    const all = [
      ...PARITY.native,
      ...Object.keys(PARITY.ownedElsewhere),
      ...PARITY.injectionDomOnly,
      ...Object.keys(PARITY.notApplicable),
    ];
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBe(18);
  });

  it("paints the new-session button as a quiet 32px shortcut row", () => {
    const body = ruleBody(".sidebar .sidebar-new-session:not(.sidebar-new-session--worktree)");
    expect(body).not.toBeNull();
    for (const decl of [
      "height: 32px",
      "min-height: 32px",
      "padding: 0 12px",
      "border-radius: 8px",
      "background: transparent",
      "box-shadow: none",
      "color: var(--sb-ink)",
      "font-weight: 400",
    ]) {
      expect(body).toContain(decl);
    }
  });

  it("keeps only the plus in the accent and turns it on hover", () => {
    const icon = ruleBody(".sidebar .sidebar-new-session .sidebar-new-session__icon");
    expect(icon).toContain("color: var(--accent)");
    // Size stays layout.css's 15px, as with the injection.
    expect(icon).not.toMatch(/\b(width|height|flex):/);
    expect(ruleBody(".sidebar .sidebar-new-session .sidebar-new-session__icon svg")).toBeNull();
    expect(
      ruleBody(".sidebar .sidebar-new-session:hover:not(:disabled) .sidebar-new-session__icon"),
    ).toContain("transform: rotate(90deg)");
  });

  it("hides the worktree twin", () => {
    expect(ruleBody(".sidebar .sidebar-new-session--worktree")).toBe("display: none;");
  });

  it("shrinks new session to a centred 36px icon on the collapsed rail", () => {
    const body = ruleBody(
      ".sidebar.sidebar--collapsed .sidebar-new-session:not(.sidebar-new-session--worktree)",
    );
    expect(body).toContain("width: 36px");
    expect(body).toContain("height: 36px");
    expect(body).toContain("justify-content: center");
    expect(
      ruleBody(
        ".sidebar.sidebar--collapsed .sidebar-new-session:not(.sidebar-new-session--worktree) > :not(.sidebar-new-session__icon)",
      ),
    ).toBe("display: none;");
  });

  it("keeps a hover tint on rows (not the active card) while no sliding glow is mounted", () => {
    expect(
      ruleBody(
        "html:not([data-sb-glide]) .sidebar :is( .sidebar-recent-session:not(.sidebar-recent-session--active), .nav-item, .laolao-classic-more ):hover",
      ),
    ).toBe("background: var(--sb-hover);");
  });

  it("indents the classic 'more' row and keeps its label at 13px ink in normal case", () => {
    expect(ruleBody(".sidebar .laolao-classic-more")).toBe("padding-left: 33px;");
    const body = ruleBody(".sidebar .laolao-classic-more .nav-section__label-text");
    for (const decl of [
      "font-size: 13px",
      "color: var(--sb-ink)",
      "letter-spacing: 0",
      "text-transform: none",
    ]) {
      expect(body).toContain(decl);
    }
  });

  it("does not caption bare section labels (the only native one is 'more')", () => {
    expect(ruleBody(".sidebar .nav-section__label-text")).toBeNull();
    expect(css).not.toMatch(/11\.5px/);
  });

  it("never styles injection-only DOM (that waits for the sidebar wiring)", () => {
    expect(css).not.toMatch(
      /#laolao-session-manager|pinkie-session-search|pinkie-connection-status|data-pinkie-shortcut/,
    );
  });
});
