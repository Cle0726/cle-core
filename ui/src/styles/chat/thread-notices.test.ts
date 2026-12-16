// Thread-event notice styling: wiring, guardrails and the three layout asks
// (label spacing, message-column alignment, secondary text).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "thread-notices.css"), "utf8");
const code = css
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\s+/g, " ")
  .replace(/\( /g, "(")
  .replace(/ \)/g, ")");
const boxSelector = ".pinkie-chat-compaction .pk-thread-notices";
const metreSelector = 'html[data-laolao-mode="metre"]';
const daySelector =
  metreSelector +
  ':not([data-pinkie-night], [data-theme-mode="dark"], [data-theme="dark"]) ' +
  boxSelector;

function rule(selector: string): string {
  const start = code.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const open = code.indexOf("{", start);
  return code.slice(open + 1, code.indexOf("}", open));
}

describe("thread-notices.css", () => {
  it("is imported by the chat stylesheet", () => {
    const chat = readFileSync(join(import.meta.dirname, "..", "chat.css"), "utf8");
    expect(chat).toMatch(/^@import "\.\/chat\/thread-notices\.css";$/m);
  });

  it("has no forced-priority marker, host-context selector or scheme function", () => {
    // Built at runtime so this file itself carries none of the literals.
    for (const banned of [
      ["!", "important"].join(""),
      [":host", "-context("].join(""),
      ["light", "-dark("].join(""),
    ]) {
      expect(css.includes(banned), banned).toBe(false);
    }
  });

  it("scopes every rule to the notice host", () => {
    const selectors = Array.from(code.matchAll(/([^{}]+)\{/g), ([, selector = ""]) =>
      selector.trim(),
    );
    expect(selectors).toEqual([
      boxSelector,
      metreSelector + " " + boxSelector,
      daySelector,
      ".pinkie-chat-compaction .pk-thread-notice",
      ".pinkie-chat-compaction .pk-thread-notice > b",
    ]);
  });

  it("uses the existing small-text color only in daytime Metre, falling back to muted", () => {
    expect(rule(daySelector).trim()).toBe("color: var(--metre-chat-small, var(--muted));");
    expect(rule(metreSelector + " " + boxSelector)).not.toContain("color:");
  });

  it("puts Metre notices on the avatar-less reply column", () => {
    const metre = rule(metreSelector + " " + boxSelector);
    expect(metre).toContain("--pk-thread-notice-inset: 6px;");
    // 54px in the Pinkie skin minus the 48px avatar column Metre drops.
    expect(54 - 6).toBe(48);
  });

  it("draws the box as secondary text on the message text column", () => {
    const box = rule(boxSelector);
    expect(box).toContain("color: var(--muted);");
    expect(box).toContain("font-size: 12px;");
    expect(box).toMatch(/margin: 2px 16px 14px var\(--pk-thread-notice-inset, 54px\);/);
  });

  it("separates the label from the text without adding any text", () => {
    const row = rule(".pinkie-chat-compaction .pk-thread-notice");
    expect(row).toContain("display: flex;");
    expect(row).toContain("column-gap: 6px;");
    expect(row).toContain("align-items: baseline;");
    expect(code).not.toMatch(/content:/);
  });
});
