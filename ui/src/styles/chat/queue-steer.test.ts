// @vitest-environment node
// K6: native styles for the `laolao-queue-steer.js` follow-up controls.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { auditSkinCssInvariants, checkCssBraceBalance } from "../../lib/skin/skin-catalog.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.resolve(here, "./queue-steer.css"), "utf8");
const entry = readFileSync(path.resolve(here, "../../styles.css"), "utf8");
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");

function declarationsFor(selector: string): string {
  const out: string[] = [];
  for (const match of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const header = (match[1] ?? "").replace(/\s+/g, " ").trim();
    if (header === selector) {
      out.push(match[2] ?? "");
    }
  }
  return out.join(";").replace(/\s+/g, " ");
}

describe("chat/queue-steer.css", () => {
  it("is wired into the stylesheet entry after the base chat styles", () => {
    const own = entry.indexOf('@import "./styles/chat/queue-steer.css";');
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
    expect(css).not.toMatch(/openclaw/i);
  });

  it("keeps the legacy toggle pill and its label source", () => {
    const toggle = declarationsFor(
      "html:not(#pk-queue-steer) .agent-chat__composer-actions .laolao-followup-mode-btn",
    );
    expect(toggle).toContain("height: 28px");
    expect(toggle).toContain("padding: 0 10px");
    expect(toggle).toContain("border-radius: 999px");
    expect(toggle).toContain(
      "background: color-mix(in srgb, var(--accent) 10%, rgba(255, 255, 255, 0.92))",
    );
    expect(toggle).toContain("order: -1");
    expect(declarationsFor(".laolao-followup-mode-btn::before")).toContain(
      "content: attr(data-pinkie-followup-label)",
    );
    expect(
      declarationsFor(
        'html:not(#pk-queue-steer) .agent-chat__composer-actions .laolao-followup-mode-btn[data-pinkie-followup-mode="queue"]',
      ),
    ).toContain("background: color-mix(in srgb, var(--accent) 20%, #fff)");
    const night =
      'html:not(#pk-queue-steer):is([data-pinkie-night], [data-theme-mode="dark"]) .agent-chat__composer-actions .laolao-followup-mode-btn';
    expect(declarationsFor(night)).toContain("color: color-mix(in srgb, var(--accent) 75%, #fff)");
    expect(declarationsFor(night)).toContain(
      "background: color-mix(in srgb, var(--accent) 22%, rgba(28, 22, 30, 0.92))",
    );
    // Equal specificity to the queue-state rule, so it must come after it.
    expect(rules.indexOf(":is([data-pinkie-night]")).toBeGreaterThan(
      rules.indexOf('[data-pinkie-followup-mode="queue"]'),
    );
  });

  it("draws the row label pill and hides it next to a native badge", () => {
    expect(declarationsFor(".chat-queue__item[data-pinkie-queue-label]::before")).toContain(
      "content: attr(data-pinkie-queue-label)",
    );
    expect(
      declarationsFor(
        'html:not([data-laolao-mode="metre"]) .chat-queue__item[data-pinkie-queue-label]:has(.chat-queue__badge)::before',
      ),
    ).toContain("display: none");
  });

  it("moves the companion off the queue rows (review #468 ②)", () => {
    const duck = declarationsFor("html .chat-queue ~ .agent-chat__composer-shell > .pinkie-buddy");
    expect(duck).toContain("opacity: 0");
    expect(duck).toContain("visibility: hidden");
  });

  it("centers the toggle toast on the toolbar row and gives it a night palette (review #468 ③)", () => {
    expect(
      declarationsFor("html:has(.agent-chat__input .laolao-followup-mode-btn) .laolao-toast"),
    ).toContain("bottom: 26px");
    const night = declarationsFor(
      'html:is([data-pinkie-night], [data-theme-mode="dark"]):has( .agent-chat__input .laolao-followup-mode-btn ) .laolao-toast',
    );
    expect(night).toContain(
      "background: color-mix(in srgb, var(--accent) 22%, rgba(28, 22, 30, 0.92))",
    );
    expect(night).toContain("color: color-mix(in srgb, var(--accent) 75%, #fff)");
  });

  it("keeps the toggle on the input row, off the model and effort controls", () => {
    const theme = readFileSync(path.resolve(here, "../skin-theme.css"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\s+/g, " ");
    // The generic "second row" rule carries more weight than a plain selector,
    // so the toggle needs the same id weight the send and stop buttons use.
    expect(theme).toContain(
      "button.laolao-followup-mode-btn:not(#__p1):not(#__p2):not(#__p3) { grid-row: 1; margin: 0 49px 0 0; }",
    );
    // queue-steer.css zeroes the margin with an id, so the room for the stop and
    // send keys has to be restated here or the toggle sits on top of them.
    expect(theme).toContain(
      ".agent-chat__input:has(button.chat-send-btn:not(.chat-send-btn--stop)) " +
        "button.laolao-followup-mode-btn:not(#__p1):not(#__p2):not(#__p3) { margin: 0 89px 0 0; }",
    );
  });
});
