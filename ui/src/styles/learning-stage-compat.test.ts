// The three compatibility surfaces were stranded in an unimported aggregate sheet.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const imported = readFileSync(join(import.meta.dirname, "learning-stage.css"), "utf8");
const aggregate = readFileSync(join(import.meta.dirname, "learning-suite.css"), "utf8");

describe("learning-stage compatibility cards", () => {
  it.each(["due-banner", "radar", "packs"])(
    "moves the %s family to the live sheet once",
    (family) => {
      const base = `.laolao-learning-${family}`;
      expect(imported).toContain(`${base} {`);
      expect(imported).toContain(`${base}__`);
      expect(aggregate).not.toContain(base);
    },
  );

  it("retains the banner, dashboard and card state rules", () => {
    for (const selector of [
      ".laolao-learning-due-banner__count",
      ".laolao-learning-due-banner__go",
      ".laolao-learning-radar__wrong-item",
      ".laolao-learning-packs__tab.is-active",
      ".laolao-learning-packs__item:hover",
      ".laolao-learning-packs__item-title",
      ".laolao-learning-packs__tag.is-new",
    ]) {
      expect(imported).toContain(selector);
    }
    expect(imported).toContain('[data-theme-mode="dark"]');
    expect(imported).toContain('[data-theme="dark"]');
    expect(imported).not.toContain("[data-pinkie-night]");
    expect(imported).not.toMatch(/light-dark\(|!important/);
  });
});
