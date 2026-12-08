// Setup security note tests cover title, confirm copy and the rendered guidance body.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { t } from "./i18n/index.js";
import {
  getSecurityConfirmMessage,
  getSecurityNoteMessage,
  getSecurityNoteTitle,
} from "./setup.security-note.js";

describe("setup security note", () => {
  let previousLocale: string | undefined;

  beforeEach(() => {
    previousLocale = process.env.OPENCLAW_LOCALE;
    process.env.OPENCLAW_LOCALE = "en";
  });

  afterEach(() => {
    if (previousLocale === undefined) {
      delete process.env.OPENCLAW_LOCALE;
    } else {
      process.env.OPENCLAW_LOCALE = previousLocale;
    }
  });

  it("returns the translated title and confirm message", () => {
    expect(getSecurityNoteTitle()).toBe(t("wizard.security.title"));
    expect(getSecurityConfirmMessage()).toBe(t("wizard.security.confirm"));
    expect(getSecurityNoteTitle()).not.toBe("wizard.security.title");
    expect(getSecurityConfirmMessage()).not.toBe("wizard.security.confirm");
  });

  it("renders every security section without leaving untranslated keys", () => {
    const message = getSecurityNoteMessage();
    expect(message).not.toMatch(/wizard\.security\./);
    for (const key of [
      "wizard.security.beta",
      "wizard.security.promptRisk",
      "wizard.security.notMultitenant",
      "wizard.security.hardeningRequired",
      "wizard.security.baselinePairing",
      "wizard.security.baselineStrongModel",
    ]) {
      expect(message).toContain(t(key));
    }
  });

  it("lists the recommended baseline as bullets and the audit commands", () => {
    const lines = getSecurityNoteMessage().split("\n");
    const bullets = lines.filter((line) => line.startsWith("- "));
    // six baseline bullets plus the docs link
    expect(bullets.length).toBe(7);
    expect(lines.some((line) => line.includes("security audit --deep"))).toBe(true);
    expect(lines.some((line) => line.includes("security audit --fix"))).toBe(true);
    expect(lines.at(-1)).toBe("- https://docs.openclaw.ai/gateway/security");
  });

  it("follows OPENCLAW_LOCALE for the title", () => {
    process.env.OPENCLAW_LOCALE = "zh-CN";
    expect(getSecurityNoteTitle()).toBe(t("wizard.security.title", undefined, { locale: "zh-CN" }));
  });
});
