// @vitest-environment node
// K6: native styles for 「回到这一轮之前」 (was super-pinkie laolao-checkpoint.css).
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { auditSkinCssInvariants, checkCssBraceBalance } from "../../lib/skin/skin-catalog.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.resolve(here, "./checkpoint.css"), "utf8");
const entry = readFileSync(path.resolve(here, "../../styles.css"), "utf8");
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");

function declarationsFor(selector: string): string {
  const out: string[] = [];
  for (const match of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if ((match[1] ?? "").replace(/\s+/g, " ").trim() === selector) {
      out.push(match[2] ?? "");
    }
  }
  return out.join(";").replace(/\s+/g, " ");
}

describe("chat/checkpoint.css", () => {
  it("is wired into the stylesheet entry after the base chat styles", () => {
    const own = entry.indexOf('@import "./styles/chat/checkpoint.css";');
    expect(own).toBeGreaterThan(entry.indexOf('@import "./styles/chat.css";'));
  });

  it("has balanced braces and no forced overrides, light-dark(), :host-context() or JS globals", () => {
    expect(checkCssBraceBalance(css).balanced).toBe(true);
    const audit = auditSkinCssInvariants(css);
    expect(audit.importantCount).toBe(0);
    expect(audit.lightDarkCount).toBe(0);
    expect(audit.forbiddenGlobalCount).toBe(0);
    expect(audit.hasDarkThemeSelector).toBe(true);
    expect(css).not.toContain(":host-context(");
  });

  it("keeps the legacy footer placement: last in the row, shown on hover / focus only", () => {
    const base = declarationsFor(".chat-group.assistant .chat-group-footer .pinkie-ckpt");
    expect(base).toContain("order: 1");
    expect(base).toContain("opacity: 0");
    expect(base).toContain("pointer-events: none");
    expect(
      declarationsFor(
        ".chat-group.assistant:is(:hover, :focus-within) .chat-group-footer .pinkie-ckpt",
      ),
    ).toContain("opacity: 1");
    expect(declarationsFor(".pinkie-ckpt[data-busy] > .pinkie-ckpt__hint")).toContain(
      "display: inline",
    );
  });

  it("gives the box a zero-specificity fallback and a night palette", () => {
    expect(declarationsFor(":where(.pinkie-ckpt-modal)")).toContain("var(--bg-elevated");
    expect(declarationsFor("html[data-pinkie-night] .pinkie-ckpt-modal")).toContain(
      "background: #2a2027",
    );
    expect(
      declarationsFor(
        'html:is([data-pinkie-night], [data-theme-mode="dark"]) .pinkie-ckpt-modal .pinkie-ckpt-file__note',
      ),
    ).toContain("#c4afbb");
  });
});
