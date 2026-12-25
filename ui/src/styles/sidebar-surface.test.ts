// K6-26 surface skin guardrails: the lane rules are enforced as tests.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "sidebar-surface.css"), "utf8");
const classicCss = readFileSync(join(import.meta.dirname, "classic-shell.css"), "utf8").replace(
  /:where\(\s*(?::root)?\s*:not\(:has\(> head > link\[rel~="stylesheet"\]\[href\*="laolao-classic-shell\.css"\]\)\)\s*\)/g,
  "",
); // The coexistence predicate has zero specificity.
const layoutCss = readFileSync(join(import.meta.dirname, "layout.css"), "utf8");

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

  it("uses solid glass within the open narrow app drawer for contrast", () => {
    expect(css).toMatch(
      /@media\s*\(max-width:\s*1100px\)\s*\{\s*html:not\(\[data-laolao-plain-composer\]\):not\(\[data-r2-off\]\)\s+\.shell--nav-drawer-open\s*>\s*\.shell-nav\s+\.sidebar\s*\{\s*--glass:\s*var\(--glass-solid,\s*var\(--pk-solid\)\)/,
    );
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

// Every [selector, body] pair (whitespace-normalised, comments dropped).
function rules(source: string = css): Array<[string, string]> {
  const norm = (value: string) => value.replace(/\s+/g, " ").trim();
  const flat = source.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [norm(m[1]), norm(m[2])]);
}

// Specificity [ids, classes/attributes/pseudo-classes, types] for the selector
// shapes these stylesheets use: :not() / :has() / :is() count their argument.
function specificity(selector: string): [number, number, number] {
  let rest = selector;
  const total: [number, number, number] = [0, 0, 0];
  for (;;) {
    const m = /:(?:not|has|is)\(([^()]*)\)/.exec(rest);
    if (!m) {
      break;
    }
    const [a, b, c] = specificity(m[1]);
    total[0] += a;
    total[1] += b;
    total[2] += c;
    rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`;
  }
  rest = rest.replace(/\[[^\]]*\]/g, () => {
    total[1] += 1;
    return " ";
  });
  total[0] += (rest.match(/#[\w-]+/g) ?? []).length;
  total[1] += (rest.match(/\.[\w-]+|:[\w-]+/g) ?? []).length;
  total[2] += (rest.match(/(?:^|[\s>+~])[a-z][\w-]*/gi) ?? []).length;
  return total;
}

function compare(a: [number, number, number], b: [number, number, number]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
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
    "S1/S12: new session as a quiet 32px shortcut row, 16px accent plus",
    "S1/S12: worktree twin hidden",
    "collapsed rail: 36px centred new-session icon, label hidden",
    "desktop classic chat: 238px sidebar column at >=1101px",
  ],
  ownedElsewhere: {
    "autohide slide-out / card / peek / edge handle": "sidebar-autohide (#494)",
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
    // The injection sizes the plus box at 16px; layout.css alone gives 15px.
    for (const decl of ["width: 16px", "height: 16px", "flex: 0 0 16px"]) {
      expect(icon).toContain(decl);
    }
    expect(ruleBody(".sidebar .sidebar-new-session .sidebar-new-session__icon svg")).toBeNull();
    expect(
      ruleBody(".sidebar .sidebar-new-session:hover:not(:disabled) .sidebar-new-session__icon"),
    ).toContain("transform: rotate(90deg)");
  });

  it("lifts the sidebar mist above layout.css's light-theme sidebar background", () => {
    const mist = rules().find(
      ([selector, body]) => selector.includes(".sidebar,") && body.includes("backdrop-filter"),
    );
    expect(mist).toBeDefined();
    const [selector = "", body = ""] = mist ?? [];
    expect(body).toContain("backdrop-filter: blur(26px) saturate(1.15)");
    expect(body).toMatch(/background: linear-gradient\(180deg/);
    const lifted = selector
      .split(",")
      .map((part) => part.trim())
      .find((part) => part.startsWith("html"));
    expect(lifted).toBe("html:not([data-laolao-plain-composer]):not([data-r2-off]) .sidebar");
    const light = rules(layoutCss).find(
      ([sel, decls]) =>
        sel === ':root[data-theme-mode="light"] .sidebar' && decls.includes("background"),
    );
    expect(light).toBeDefined();
    expect(compare(specificity(lifted ?? ""), specificity(light?.[0] ?? ""))).toBeGreaterThan(0);
    // The base rule keeps only box resets, so the lift touches paint alone.
    expect(ruleBody(".sidebar")).not.toMatch(/background|backdrop-filter/);
  });

  it("puts -webkit-backdrop-filter before backdrop-filter so the build keeps both", () => {
    // The production CSS minifier folds the prefixed/unprefixed pair and keeps
    // only the last one; unprefixed-last is the order that survives in Chromium.
    for (const [selector, body] of rules()) {
      const decls = body.split(";").map((decl) => decl.trim().split(":")[0]);
      const prefixed = decls.indexOf("-webkit-backdrop-filter");
      const plain = decls.indexOf("backdrop-filter");
      if (prefixed === -1 && plain === -1) {
        continue;
      }
      expect(plain, selector).toBeGreaterThan(-1);
      if (prefixed !== -1) {
        expect(prefixed, selector).toBeLessThan(plain);
      }
    }
  });

  it("lifts the brand rule above classic-shell.css's brand rule", () => {
    const brand = rules().find(
      ([selector]) =>
        selector.includes("[data-laolao-classic-shell") &&
        selector.endsWith(".sidebar .sidebar-brand"),
    );
    expect(brand).toBeDefined();
    const [selector = "", body = ""] = brand ?? [];
    for (const decl of ["min-height: 50px", "padding: 0 2px", "gap: 8px"]) {
      expect(body).toContain(decl);
    }
    // Plain sidebars keep the low-specificity rule; the classic shell gets the lifted one.
    const parts = selector.split(",").map((part) => part.trim());
    expect(parts).toContain(".sidebar .sidebar-brand");
    const lifted = parts.find((part) => part.startsWith("html")) ?? "";
    expect(lifted).toMatch(/:not\(\s*\[data-pinkie-wb="on"\]\s*\)/);
    expect(lifted).toMatch(/:not\(\s*\[data-pk-wb-compact="1"\]\s*\)/);
    const classic = rules(classicCss).find(
      ([sel, decls]) => sel.endsWith(" .sidebar-brand") && decls.includes("min-height: 66px"),
    );
    expect(classic).toBeDefined();
    expect(specificity(classic?.[0] ?? "")).toEqual([0, 2, 1]);
    expect(compare(specificity(lifted), specificity(classic?.[0] ?? ""))).toBeGreaterThan(0);
  });

  it("keeps a 238px desktop column above classic-shell.css's 258px one", () => {
    const flat = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const media = /@media \(min-width: 1101px\) \{([\s\S]*?)\n\}/.exec(flat);
    expect(media).not.toBeNull();
    const rule = /([^{}]+)\{([^{}]*)\}/.exec(media?.[1] ?? "");
    expect(rule?.[2] ?? "").toContain("grid-template-columns: 238px minmax(0, 1fr)");
    const selector = (rule?.[1] ?? "").replace(/\s+/g, " ").trim();
    expect(selector).toMatch(/:not\(\s*:has\(> \.shell-nav \.sidebar\.sidebar--collapsed\)\s*\)/);
    expect(selector).toMatch(/:not\(\s*\[data-pinkie-sidebar-auto="1"\]\s*\)/);
    const classic258 = rules(classicCss).find(([, decls]) =>
      decls.includes("grid-template-columns: 258px"),
    );
    expect(classic258).toBeDefined();
    expect(specificity(classic258?.[0] ?? "")).toEqual([0, 7, 1]);
    expect(compare(specificity(selector), specificity(classic258?.[0] ?? ""))).toBeGreaterThan(0);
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
