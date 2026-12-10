import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.resolve(here, "./metre-no-guide.css"), "utf8");
const flat = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
const SCOPE = 'html[data-laolao-mode="metre"]';

function rules(): Array<{ selector: string; body: string }> {
  return [...flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: m[1].trim(),
    body: m[2].trim(),
  }));
}

describe("metre-no-guide.css", () => {
  it("is imported from styles/boot/290-metre-no-guide.css, not styles.css", () => {
    expect(readFileSync(path.resolve(here, "boot/290-metre-no-guide.css"), "utf8")).toContain(
      '@import "../metre-no-guide.css";',
    );
    expect(readFileSync(path.resolve(here, "../styles.css"), "utf8")).not.toContain(
      "metre-no-guide.css",
    );
  });

  it("only applies in Metre mode and follows the K6 CSS rules", () => {
    const all = rules();
    expect(all.length).toBeGreaterThan(0);
    for (const { selector } of all) {
      expect(selector.startsWith(SCOPE), selector).toBe(true);
    }
    const banned = [
      ["!", "important"],
      ["light-dark", "\\("],
      [":host", "-context"],
    ];
    expect(flat).not.toMatch(new RegExp(banned.map((parts) => parts.join("")).join("|")));
  });

  it("hides the file panel empty-state sentence but keeps the open-folder button", () => {
    const rule = rules().find((r) => r.selector.includes(".pk-wb-empty"));
    expect(rule?.selector).toBe(`${SCOPE} .pk-wb-empty > p:has(+ .pk-wb-open-project)`);
    expect(rule?.body).toBe("display: none;");
    expect(flat).not.toMatch(/\.pk-wb-open-project\s*[,{]/);
  });

  it("keeps the composer model name from being squeezed to one letter", () => {
    const raise = `${SCOPE}:not(#_m1):not(#_m2):not(#_m3) .agent-chat__input`;
    const chip = rules().find((r) =>
      r.selector.endsWith(":is(.chat-controls__model, .chat-controls__inline-select-trigger)"),
    );
    expect(chip?.selector.startsWith(raise)).toBe(true);
    expect(chip?.body).toBe("min-width: auto;");
    const label = rules().find((r) => r.selector.endsWith(".chat-controls__inline-select-label"));
    expect(label?.selector.startsWith(raise)).toBe(true);
    expect(label?.body).toContain("flex: 0 0 auto;");
    expect(label?.body).toContain("max-width: 9em;");
  });
});
