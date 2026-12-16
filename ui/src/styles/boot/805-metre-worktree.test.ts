// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sheet = new CSSStyleSheet();
sheet.replaceSync(readFileSync(join(import.meta.dirname, "805-metre-worktree.css"), "utf8"));
const row = 'html[data-laolao-mode="metre"] aside.sidebar .session-row-host';

function rule(selector: string) {
  for (const entry of sheet.cssRules) {
    if (entry instanceof CSSStyleRule && entry.selectorText.replace(/\s+/g, " ") === selector) {
      return entry.style;
    }
  }
  throw new Error(`Missing worktree style: ${selector}`);
}

describe("Metre sidebar worktree ink", () => {
  it("lets the native label beat the legacy .pk-ml-wt rule, with a fallback for older skins", () => {
    expect(rule(`${row} span.pk-ml-wt`).color).toBe("var(--metre-side-muted, var(--metre-muted))");
  });

  it("keeps the active row on the original text ink and opacity", () => {
    const active = rule(`${row}.sidebar-recent-session--active .pk-ml-wt`);
    expect(active.color).toBe("var(--metre-text)");
    expect(active.opacity).toBe("0.72");
  });

  it("retains the short-label cutoff and long-branch ellipsis", () => {
    expect(rule(`${row} .pk-ml-wt__text`).minWidth).toBe("6ch");
    expect(rule(`${row} .pk-ml-wt__branch`).textOverflow).toBe("ellipsis");
  });
});
