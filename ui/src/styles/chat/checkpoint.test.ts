// @vitest-environment node
// K6: native styles for 「回到这一轮之前」 (was super-pinkie laolao-checkpoint.css).
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { auditSkinCssInvariants, checkCssBraceBalance } from "../../lib/skin/skin-catalog.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.resolve(here, "./checkpoint.css"), "utf8");
const boot = readFileSync(path.resolve(here, "../boot/832-checkpoint.css"), "utf8");
const registry = readFileSync(path.resolve(here, "../../boot/registry.ts"), "utf8");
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
  it("is wired through the N21 stylesheet registry", () => {
    expect(boot.trim()).toBe('@import "../chat/checkpoint.css";');
    expect(registry).toContain('import.meta.glob("../styles/boot/*.css", { eager: true })');
  });

  it("has balanced braces and no forced overrides, light-dark(), host-context selectors or JS globals", () => {
    expect(checkCssBraceBalance(css).balanced).toBe(true);
    const audit = auditSkinCssInvariants(css);
    expect(audit.importantCount).toBe(0);
    expect(audit.lightDarkCount).toBe(0);
    expect(audit.forbiddenGlobalCount).toBe(0);
    expect(audit.hasDarkThemeSelector).toBe(true);
    // Built from parts so the repo red-line scan does not flag this test file itself.
    const host = ":host";
    expect(css).not.toContain(`${host}-context(`);
  });

  it("keeps the legacy footer placement: last in the row, shown on hover / focus only", () => {
    const base = declarationsFor(".chat-group.assistant .chat-group-footer .pinkie-ckpt");
    expect(base).toMatch(/\border:\s*1\s*;/);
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
    // .laolao-modal + our class + the night attribute (0,3,1): outranks the shared
    // skin's later `html[data-theme-mode="dark"] .laolao-modal` (0,2,1), which
    // otherwise kept a light gradient card under Pinkie night.
    const night = declarationsFor("html[data-pinkie-night] .laolao-modal.pinkie-ckpt-modal");
    expect(night).toContain("background: #2a2027");
    expect(night).toContain("color-scheme: dark");
    expect(night).toContain("color: #f3e9ef");
    expect(declarationsFor("html[data-pinkie-night] .pinkie-ckpt-modal")).toBe("");
    expect(
      declarationsFor("html[data-pinkie-night] .pinkie-ckpt-modal .pinkie-ckpt-file__path"),
    ).toContain("background");
    expect(
      declarationsFor("html[data-pinkie-night] .pinkie-ckpt-modal .pinkie-ckpt-note"),
    ).toContain("#ff9bb8");
  });

  it("keeps the original opaque right-hand note palette in day and Pinkie night", () => {
    const base = declarationsFor(".pinkie-ckpt-modal .pinkie-ckpt-file__note");
    const night = declarationsFor(
      "html[data-pinkie-night] .pinkie-ckpt-modal .pinkie-ckpt-file__note",
    );
    expect(base).toContain("color: #765064");
    expect(night).toContain("color: #c4afbb");
    expect(base + night).not.toMatch(/opacity|color-mix|transparent/);
    // The opaque night card has a stronger selector than the shared skin, which
    // is what makes a fixed night shade safe even with the older skin present.
    expect(declarationsFor("html[data-pinkie-night] .laolao-modal.pinkie-ckpt-modal")).toContain(
      "background: #2a2027",
    );
    expect(
      declarationsFor('html[data-laolao-mode="metre"] .pinkie-ckpt-modal .pinkie-ckpt-file__note'),
    ).toContain("var(--metre-muted, #77736b)");
  });

  it("keeps the day palette inside the light card in dark theme mode (no light-on-light)", () => {
    // The shared .laolao-modal skin stays a light card under [data-theme-mode="dark"];
    // only Pinkie night darkens the box, so light text may only hang off that.
    expect(rules).not.toMatch(/data-theme-mode="dark"\][^{]*\.pinkie-ckpt/);
    const box = declarationsFor(".laolao-modal.pinkie-ckpt-modal");
    expect(box).toContain("color-scheme: light");
    expect(declarationsFor(".pinkie-ckpt-note")).toContain("color: var(--danger, #b34264)");
  });

  it("paints an opaque day card so the grey mask cannot dim the right-hand notes", () => {
    // The shared skin's card is translucent; over the mask the notes were 4.4-5.2:1.
    // (0,4,1) beats the skin's `html[data-theme-mode="dark"] .laolao-modal` (0,2,1).
    // Metre carries no data-pinkie-night, so the day card must exclude it explicitly.
    const daySelector =
      'html:not([data-pinkie-night]):not([data-laolao-mode="metre"]) .laolao-modal.pinkie-ckpt-modal';
    expect(rules).not.toMatch(
      /html:not\(\[data-pinkie-night\]\)\s+\.laolao-modal\.pinkie-ckpt-modal\s*\{/,
    );
    const day = declarationsFor(daySelector);
    expect(day).toContain("background: linear-gradient(145deg, #fffcfd, #fdf0f6)");
    expect(day).toContain("color: #603249");
    expect(day).not.toMatch(/rgba|transparent|hsla/);
    // Night keeps its own opaque card.
    expect(declarationsFor("html[data-pinkie-night] .laolao-modal.pinkie-ckpt-modal")).toContain(
      "background: #2a2027",
    );
  });

  it("keeps 「回到这一轮之前」 white text >= 4.5:1, hover included, outside Metre", () => {
    // The shared skin's #dc4e8b gradient (and lighter hover) left white at ~4.05:1.
    const selector =
      'html:not([data-laolao-mode="metre"]) .pinkie-ckpt-modal .laolao-modal__btn--danger, html:not([data-laolao-mode="metre"]) .pinkie-ckpt-modal .laolao-modal__btn--danger:hover';
    const btn = declarationsFor(selector);
    expect(btn).toContain("background: linear-gradient(135deg, #b34264, #9c2f52)");
    expect(btn).toContain("color: #fff");
  });

  it("tints the overwrite checkboxes for day and night instead of the UA grey", () => {
    expect(declarationsFor(".pinkie-ckpt-file__pick input")).toContain("accent-color: #b34264");
    expect(declarationsFor("html[data-pinkie-night] .pinkie-ckpt-file__pick input")).toContain(
      "accent-color: #ff9bb8",
    );
  });

  it("beats the shared skin's 360px width and centres the box in the dialog", () => {
    const box = declarationsFor(".laolao-modal.pinkie-ckpt-modal");
    expect(box).toContain("width: min(520px, calc(100vw - 48px))");
    expect(box).toContain("margin-inline: auto");
  });
});
